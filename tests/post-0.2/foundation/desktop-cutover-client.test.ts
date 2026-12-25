import { afterEach, expect, it, vi } from "vitest";
import { ResearchRoomApi } from "../../../apps/research-room/client/src/api/desktop-client.js";
import { ResearchRoomApi as BrowserResearchRoomApi } from "../../../apps/research-room/client/src/api/client.js";
import { decodeKernelSession } from "../../../packages/application-ports/src/index.js";

afterEach(() => vi.unstubAllGlobals());
it("the installed client never falls back to an HTTP research service when its bridge is absent", async () => {
  vi.stubGlobal("window", {});
  const outbound = vi.fn().mockRejectedValue(new Error("unexpected HTTP"));
  vi.stubGlobal("fetch", outbound);
  await expect(new ResearchRoomApi().status()).rejects.toMatchObject({
    code: "offline",
  });
  expect(outbound).not.toHaveBeenCalled();
});
it("the installed client does not expose the old generic or Room/Pilot writing surface", () => {
  const client = new ResearchRoomApi();
  for (const name of [
    "prepareReview",
    "commitReview",
    "createClosedExternalAppPilot",
    "createDeliberationRoom",
    "prepareResearchRoomReview",
  ])
    expect(Reflect.get(client, name), name).toBeUndefined();
});

const projectId = "rprj_00000000000000000000000000";
const projectSession = {
  projectId,
  projectTitle: "Synthetic research",
  sessionGeneration: 7,
  automaticSend: false,
  readOnly: false,
};
const appStatus = {
  localOnly: true,
  telemetry: false,
  projectOpen: false,
  recoveryRequired: false,
  directoryPickerAvailable: true,
  languagePreference: "en",
  sessionToken: "session",
};

it("uses direct desktop commands and rejects results from a closed session", async () => {
  let finish!: (reply: { ok: true; value: unknown }) => void;
  const workspace = vi.fn(() => new Promise<{ ok: true; value: unknown }>((resolve) => {
    finish = resolve;
  }));
  const open = vi.fn(() => Promise.resolve({ ok: true, value: { ...projectSession, schema: 25 } }));
  const closeProject = vi.fn(() => Promise.resolve({ ok: true, value: {} }));
  vi.stubGlobal("window", {
    sestinaDesktop: {
      methods: {
        status: () => Promise.resolve({ ok: true, value: appStatus }),
        open,
        closeProject,
      },
      commands: { workspace },
    },
  });
  const outbound = vi.fn();
  vi.stubGlobal("fetch", outbound);
  const client = new ResearchRoomApi();
  await client.status();
  expect(await client.kernelOpen("synthetic", true)).toMatchObject({ projectTitle: "Synthetic research" });
  expect(open).toHaveBeenCalledWith({ projectPath: "synthetic", readOnly: true });
  const pending = client.kernel(projectId, "workspace", { query: "find" }, (value) => value);
  expect(workspace).toHaveBeenCalledWith({
    action: "workspace",
    projectId,
    query: "find",
    sessionGeneration: 7,
  });
  await client.kernelClose();
  finish({ ok: true, value: {} });
  await expect(pending).rejects.toMatchObject({ code: "session_changed" });
  expect(outbound).not.toHaveBeenCalled();
});

it("keeps browser requests on HTTP and retains structured service errors", async () => {
  const responses = [
    { ok: true, value: appStatus },
    { ok: true, value: { ...projectSession, schema: 25 } },
    { ok: false, error: { code: "stale_revision", message: "stale", staleReasons: ["source_changed"] } },
  ];
  const paths: string[] = [];
  const fetch = vi.fn((path: string) => {
    paths.push(path);
    return Promise.resolve({ json: () => Promise.resolve(responses.shift()) });
  });
  vi.stubGlobal("fetch", fetch);
  const client = new BrowserResearchRoomApi();
  await client.status();
  await client.kernelOpen("synthetic");
  await expect(client.kernel(projectId, "workspace", {}, (value) => value)).rejects.toMatchObject({
    code: "stale_revision",
    reasons: ["source_changed"],
  });
  expect(paths).toEqual([
    "/api/status",
    "/api/kernel/open",
    "/api/kernel/reviews",
  ]);
});

it("decodes an optional bounded project title", () => {
  expect(decodeKernelSession(projectSession).projectTitle).toBe("Synthetic research");
  expect(decodeKernelSession({ ...projectSession, projectTitle: undefined }).projectTitle).toBeUndefined();
  expect(() => decodeKernelSession({ ...projectSession, projectTitle: 7 })).toThrow("invalid_payload");
  expect(() => decodeKernelSession({ ...projectSession, projectTitle: "x".repeat(1_048_577) })).toThrow("invalid_payload");
});
