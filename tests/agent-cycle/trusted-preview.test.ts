import { expect, it } from "vitest";
import { confirmationCopy } from "../../apps/desktop/src/native-copy.js";
it("W04 exposes actual Kernel content, full tail differences and control characters as text", () => {
  const statement =
    "B actual decision " +
    "long ".repeat(2000) +
    "TAIL\u202e<script>alert(1)</script>";
  const result = confirmationCopy(
    {
      action: "commit",
      projectId: "synthetic",
      bindingHash: "bound",
      snapshot: {
        read: {
          review: {
            id: "r",
            version: 2,
            effectDraft: {
              effectKind: "create_decision",
              payload: {
                kind: "create_decision",
                statement,
                scope: { kind: "project" },
              },
              preview: {
                objects: [{ before: { statement: "A" }, after: { statement } }],
              },
            },
          },
        },
      },
    },
    "en",
  );
  expect(result.detail).toContain("Review version: 2");
  expect(result.detail).toContain("B actual decision");
  expect(result.detail).toContain("TAIL");
  expect(result.detail).not.toContain("\u202e");
  expect(result.detail).toContain("U+202E");
  expect(result.detail).toContain('"before"');
});
it("W04 discloses the exact full endpoint and request inside the trusted view", () => {
  const result = confirmationCopy(
    {
      action: "start_attempt",
      projectId: "synthetic",
      bindingHash: "b",
      snapshot: {
        read: { review: { version: 4 } },
        manifest: {
          provider: {
            origin: "https://example.test",
            endpoint: "https://example.test/tenant-b/chat/completions",
            credentialBinding: "nonsecret-version",
            model: "m",
          },
          exactRequestBody: '{"text":"actual approved content"}',
          exactRequestBytes: 34,
        },
      },
    },
    "zh",
  );
  expect(result.detail).toContain("审议记录版本：4");
  expect(result.detail).toContain("/tenant-b/chat/completions");
  expect(result.detail).toContain("actual approved content");
  expect(result.detail).toContain("nonsecret-version");
});
