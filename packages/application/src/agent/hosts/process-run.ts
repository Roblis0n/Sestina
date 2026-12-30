import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, rm, lstat } from "node:fs/promises";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { tmpdir } from "node:os";
import { Socket } from "node:net";
import { isAbsolute, join } from "node:path";
import { agentFail, kernelHash } from "@sestina/core";
import {
  isolatedHostEnvironment,
  type HostInstallation,
} from "./connection.js";
import { createHostLaunchPlan } from "./launch-plan.js";
import { HostJsonLines, type Wire } from "./protocol.js";
import { HostLifecycleSession, type HostWireTransport, type HostTurnResult } from "./lifecycle.js";
import type { HostRunIdentity, HostRunPort } from "./runtime-adapter.js";
import {
  hostExecutionIsolationIdentity,
  hostRuntimeAssetsIdentity,
  prepareHostExecutionCommand,
} from "./execution-isolation.js";
import {
  describeHostExecution,
  type HostCredentialLease,
  type HostExecutionConfigurationProvider,
} from "./execution-config.js";
import { hostAuthenticationRecipe } from "./authentication.js";
import { assertHostPublicOutput } from "./public-output.js";
import { HostConnectBroker } from "./connect-broker.js";
import { WindowsHostWire, WINDOWS_PI_SYSTEM_PROMPT } from "./windows-isolation.js";
import { WindowsFetchBroker } from "./windows-fetch-broker.js";
import { ManagedPiBridge } from "./managed-pi.js";
import type { RuntimeContext } from "../runtime-port.js";

export async function hostExecutableDigest(installation: HostInstallation) {
  const digest = createHash("sha256");
  // A Node launcher must bind its selected entry script as well as the Node binary.
  const files = [
    installation.executable,
    ...installation.args.filter((p) => isAbsolute(p) && /\.[cm]?js$/.test(p)),
  ];
  for (const file of files) {
    const stat = await lstat(file);
    if (!stat.isFile() && !stat.isSymbolicLink())
      agentFail("host_version_unsupported");
    const part = createHash("sha256");
    for await (const bytes of createReadStream(file))
      part.update(bytes as Buffer);
    digest.update(part.digest());
  }
  return digest.digest("hex");
}
export async function installationIdentity(
  installation: HostInstallation,
  provider?: HostExecutionConfigurationProvider,
): Promise<HostRunIdentity> {
  const product = installation.product;
  if (
    product === "chatgpt-desktop" ||
    product === "codex-app" ||
    !installation.version
  )
    agentFail("host_capability_missing");
  const plan = createHostLaunchPlan(
    product,
    installation.version,
    "<owned-workspace>",
  );
  const configuration = await describeHostExecution(installation, provider);
  const isolation = await hostExecutionIsolationIdentity();
  const assets = await hostRuntimeAssetsIdentity(
    installation,
    configuration.runtimeReadPaths,
  );
  return {
    schemaVersion: "1.0.0",
    product,
    version: installation.version,
    mode: "supervised_host",
    executableDigest: await hostExecutableDigest(installation),
    configDigest: kernelHash({
      configuration: plan.configDigest,
      processIsolation: isolation,
      executionConfiguration: configuration,
      authenticationRecipe: hostAuthenticationRecipe(
        product,
        installation.version,
        configuration,
      ),
      runtimeAssets: assets,
    }),
    credentialScope: isolation.kind === "windows_lpac_brokered_v1" && product === "pi-cli" && installation.version === "1.12.0" ? "sestina_parent_lease" : "isolated_host_owned",
    retention: "host_managed_unknown",
    ...(isolation.kind !== "unverified" && (isolation.kind !== "windows_lpac_brokered_v1" || (product === "pi-cli" && installation.version === "1.12.0"))
      ? {
          execution: {
            schemaVersion: isolation.kind === "windows_lpac_brokered_v1" ? "2.0.0" as const : "1.0.0" as const,
            boundary: isolation.kind,
            configurationId: configuration.configurationId,
            requestedModel: configuration.requestedModel,
            runtimeDigest: isolation.runtimeDigest,
            network: configuration.network,
            authentication: configuration.authentication,
          },
        }
      : {}),
  };
}

class ChildWire implements HostWireTransport {
  private listener: ((wire: Wire) => void) | undefined;
  private closeListener: ((code?: number | null) => void) | undefined;
  private readonly frames = new HostJsonLines();
  constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly credentialValue: () => string | undefined = () =>
      undefined,
  ) {
    child.stdout.on("data", (bytes: Buffer) => {
      try {
        for (const frame of this.frames.read(bytes)) {
          const forbiddenValue = this.credentialValue();
          if (
            forbiddenValue &&
            JSON.stringify(frame).includes(
              JSON.stringify(forbiddenValue).slice(1, -1),
            )
          )
            agentFail("host_secret_output_rejected");
          this.listener?.(frame);
        }
      } catch {
        this.child.kill();
        this.closeListener?.(null);
      }
    });
    child.stderr.resume();
    child.stdin.on("error", () => {
      this.child.kill();
      this.closeListener?.(null);
    });
    child.on("error", () => {
      this.closeListener?.(null);
    });
    child.on("close", (code) => {
      try {
        this.frames.end();
        this.closeListener?.(code);
      } catch {
        this.closeListener?.(null);
      }
    });
  }
  onMessage(listener: (wire: Wire) => void) {
    this.listener = listener;
  }
  onClose(listener: (code?: number | null) => void) {
    this.closeListener = listener;
  }
  write(wire: Wire) {
    if (
      this.child.killed ||
      this.child.stdin.destroyed ||
      this.child.stdin.writableEnded
    )
      agentFail("host_disconnected");
    const text = JSON.stringify(wire) + "\n";
    if (this.child.stdin.writableLength + Buffer.byteLength(text) > 1048576)
      agentFail("queue_limit_exceeded");
    this.child.stdin.write(text);
  }
  end() {
    if (!this.child.stdin.destroyed) this.child.stdin.end();
  }
  terminate() {
    if (!this.child.killed && this.child.exitCode === null) this.child.kill();
  }
}

/** Each run owns one new child/workspace. No account files or ambient credentials. */
export class ProcessHostRunConnection implements HostRunPort {
  private session: HostLifecycleSession | undefined;
  private child: ChildProcessWithoutNullStreams | undefined;
  private childClosed: Promise<void> | undefined;
  private closeObserved = false;
  private root: string | undefined;
  private stopped = false;
  private disposed = false;
  private broker: HostConnectBroker | undefined;
  private credential: HostCredentialLease | undefined;
  private credentialValue: string | undefined;
  private abortCredential: (() => void) | undefined;
  private bindingSignal: AbortSignal | undefined;
  private abortBinding: (() => void) | undefined;
  private windowsWire: WindowsHostWire | undefined;
  private windowsBroker: WindowsFetchBroker | undefined;
  constructor(
    private readonly installation: HostInstallation,
    readonly identity: HostRunIdentity,
    private readonly executionConfiguration?: HostExecutionConfigurationProvider,
  ) {}
  async start(
    prompt: string,
    beforeWrite: () => void,
    onSent: () => void,
    assertAuthorized: () => void = () => {
      /* Direct callers supply no project state. */
    },
    maximumOutputTokens = 4096,
    managed?: RuntimeContext,
  ) {
    try {
      return await this.startOwned(
        prompt,
        beforeWrite,
        onSent,
        assertAuthorized,
        maximumOutputTokens,
        managed,
      );
    } catch (error) {
      await this.dispose();
      throw error;
    }
  }
  private async startOwned(
    prompt: string,
    beforeWrite: () => void,
    onSent: () => void,
    assertAuthorized: () => void,
    maximumOutputTokens: number,
    managed?: RuntimeContext,
  ) {
    if (this.session || this.stopped || this.disposed)
      agentFail("illegal_transition");
    const configuration = await describeHostExecution(
      this.installation,
      this.executionConfiguration,
    );
    const current = await installationIdentity(
      this.installation,
      this.executionConfiguration,
    );
    if (kernelHash(current) !== kernelHash(this.identity))
      agentFail("configuration_changed");
    const execution = this.identity.execution;
    if (!execution) agentFail("host_execution_boundary_unverified");
    this.bindingSignal = this.executionConfiguration?.signalFor?.(
      this.installation,
      configuration,
    );
    this.abortBinding = () => {
      this.cancel();
      this.child?.kill("SIGKILL");
    };
    this.bindingSignal?.addEventListener("abort", this.abortBinding, {
      once: true,
    });
    const assertCurrent = () => {
      this.assertNotStopped();
      assertAuthorized();
      this.executionConfiguration?.assertCurrent(
        this.installation,
        configuration,
      );
      if (this.bindingSignal?.aborted || this.credential?.signal.aborted)
        agentFail("credential_binding_mismatch");
    };
    let dispatched = false;
    const dispatch = () => {
      assertCurrent();
      if (!dispatched) {
        beforeWrite();
        dispatched = true;
      }
    };
    const revalidate = async () => {
      assertCurrent();
      if (
        kernelHash(
          await installationIdentity(
            this.installation,
            this.executionConfiguration,
          ),
        ) !== kernelHash(this.identity)
      )
        agentFail("configuration_changed");
      assertCurrent();
    };
    this.root = await mkdtemp(join(tmpdir(), "sestina-host-run-"));
    if (execution.boundary === "windows_lpac_brokered_v1") {
      if (!execution.network || !execution.authentication || !configuration.requestedModel || !this.executionConfiguration)
        agentFail("host_authentication_required");
      this.credential = await this.executionConfiguration.acquire(execution.authentication, this.identity);
      this.credentialValue = this.credential.value;
      this.abortCredential = () => { this.cancel(); this.windowsWire?.terminate(); };
      this.credential.signal.addEventListener("abort", this.abortCredential, { once: true });
      assertCurrent();
      const plan = createHostLaunchPlan(this.installation.product, this.identity.version, this.root);
      plan.args.push(...hostAuthenticationRecipe(this.installation.product, this.identity.version, configuration).args,
        "--system-prompt", WINDOWS_PI_SYSTEM_PROMPT);
      const wire = this.windowsWire = new WindowsHostWire();
      const bridge = managed ? new ManagedPiBridge(managed, assertCurrent, value => { this.assertSafeOutput(value); }, () => { this.cancel(); wire.terminate(); }) : undefined;
      if (managed) {
        // 1.12.0 --no-tools excludes extension tools as well. The explicit
        // allowlist plus --no-builtin-tools admits only our registered tools.
        plan.args[plan.args.indexOf("--no-tools")] = "--no-builtin-tools";
        plan.args.push("--tools", managed.tools.scope().tools.join(","), "--extension", join(this.root, "pi-managed.mjs"));
      }
      const broker = this.windowsBroker = new WindowsFetchBroker({ execution, prompt, root: this.root, maximumOutputTokens,
        credential: () => this.credential?.value ?? "", assertCurrent,
        beforeSend: async () => { await revalidate(); if (!managed) dispatch(); }, onSent,
        managed: bridge,
        reply: frame => { wire.write(frame); },
      });
      wire.onTransport(frame => { if (frame.sestinaTransport === "managed-v1" && bridge) bridge.receive(frame, reply => { wire.write(reply); }); else broker.receive(frame); });
      const managedRun = managed?.tools.runs.assertFence(managed.tools.fence);
      const timeoutMs = managedRun?.scope.managedPi && managed
        ? Math.max(1, Date.parse(managed.tools.runs.repository.grant(managedRun.id, 1).createdAt) + Math.min(execution.network.maxDurationMs, managedRun.scope.managedPi.maxDurationMs) - Date.now())
        : execution.network.maxDurationMs;
      this.session = new HostLifecycleSession(this.installation.product, this.identity.version, wire, timeoutMs);
      // The task deadline includes snapshot preparation and any idle upstream
      // response; a per-request timeout must not restart its wall-clock budget.
      const deadline = managed ? setTimeout(() => { this.cancel(); wire.terminate(); }, timeoutMs) : undefined;
      let result: HostTurnResult;
      try {
        await wire.launch({ installation: this.installation, root: this.root, args: plan.args,
          model: configuration.requestedModel, origin: execution.network.origin,
          assetsDigest: await hostRuntimeAssetsIdentity(this.installation, configuration.runtimeReadPaths),
          runtimeDigest: execution.runtimeDigest, timeoutMs, beforeExecute: assertCurrent, managed: Boolean(managed) });
        await this.session.initialize(this.root);
        await revalidate();
        result = await this.session.turn(prompt, assertCurrent);
      } finally {
        clearTimeout(deadline);
        await broker.dispose();
        await wire.dispose();
        await bridge?.finish(broker.failureCode);
      }
      if (broker.failureCode) agentFail(broker.failureCode);
      this.assertSafeOutput(result.text);
      if (!broker.usageKnown) result.usage = result.usage.map(usage => ({ ...usage, tokens: null }));
      return broker.unknown ? { ...result, status: "unknown" as const, text: "" } : result;
    }
    const plan = createHostLaunchPlan(
      this.installation.product,
      this.identity.version,
      "/work",
    );
    const recipe = hostAuthenticationRecipe(
      this.installation.product,
      this.identity.version,
      configuration,
    );
    plan.args.push(...recipe.args);
    const env = { ...isolatedHostEnvironment("/work"), ...recipe.environment };
    if (execution.network) {
      this.broker = new HostConnectBroker(
        execution.network,
        assertCurrent,
        async () => {
          await revalidate();
          dispatch();
        },
      );
    }
    const command = await prepareHostExecutionCommand({
      installation: this.installation,
      args: plan.args,
      root: this.root,
      env,
      runtimeReadPaths: configuration.runtimeReadPaths,
      runtimeAssetsDigest: await hostRuntimeAssetsIdentity(
        this.installation,
        configuration.runtimeReadPaths,
      ),
      proxy: Boolean(execution.network),
      proxyChannels: execution.network?.maxConnections ?? 0,
      runtimeDigest: execution.runtimeDigest,
      timeoutMs: execution.network?.maxDurationMs ?? 300000,
      antigravityGemini:
        this.installation.product === "antigravity" &&
        execution.authentication?.variable === "GEMINI_API_KEY",
    });
    await revalidate();
    if (execution.authentication) {
      if (!this.executionConfiguration)
        agentFail("credential_binding_mismatch");
      this.credential = await this.executionConfiguration.acquire(
        execution.authentication,
        this.identity,
      );
      this.abortCredential = () => {
        this.cancel();
        void this.broker?.close();
        this.child?.kill("SIGKILL");
      };
      this.credential.signal.addEventListener("abort", this.abortCredential, {
        once: true,
      });
      assertCurrent();
      if (
        typeof this.credential.value !== "string" ||
        !this.credential.value.length ||
        Buffer.byteLength(this.credential.value) > 16384 ||
        /[\0\r\n]/.test(this.credential.value)
      )
        agentFail("credential_binding_mismatch");
      this.credentialValue = this.credential.value;
      env[execution.authentication.variable] = this.credential.value;
    }
    await revalidate();
    this.broker?.enable();
    const child = spawn(command.executable, command.args, {
      cwd: this.root,
      env,
      stdio: [
        "pipe",
        "pipe",
        "pipe",
        ...Array.from(
          { length: execution.network?.maxConnections ?? 0 },
          () => "pipe" as const,
        ),
      ],
      windowsHide: true,
    });
    this.child = child;
    if (this.broker) {
      const channels = child.stdio.slice(3);
      if (channels.some((channel) => !(channel instanceof Socket)))
        agentFail("host_execution_boundary_unavailable");
      this.broker.attach(channels as Socket[]);
    }
    this.childClosed = new Promise<void>((resolve) =>
      child.once("close", () => {
        this.closeObserved = true;
        resolve();
      }),
    );
    const wire = new ChildWire(child, () => this.credentialValue);
    this.session = new HostLifecycleSession(
      this.installation.product,
      this.identity.version,
      wire,
    );
    await this.session.initialize("/work", {
      requestedModel: configuration.requestedModel,
      codexApiKey:
        this.installation.product === "codex-cli"
          ? this.credential?.value
          : undefined,
      grokApiKey:
        this.installation.product === "grok-build" && Boolean(this.credential),
    });
    this.assertNotStopped();
    // Executable/config recheck after startup and before research bytes are sent.
    if (
      kernelHash(
        await installationIdentity(
          this.installation,
          this.executionConfiguration,
        ),
      ) !== kernelHash(this.identity)
    )
      agentFail("configuration_changed");
    const result = await this.session.turn(prompt, dispatch, onSent);
    try {
      this.assertSafeOutput(result.text);
    } catch {
      return { ...result, status: "failed" as const, text: "" };
    }
    // Measured usage survives a rejected output; only its public body is suppressed.
    return result;
  }
  assertSafeOutput(value: unknown) {
    assertHostPublicOutput(value, this.credentialValue);
  }
  private assertNotStopped() {
    if (this.stopped || this.disposed) agentFail("cancel_unconfirmed");
  }
  cancel() {
    this.stopped = true;
    void this.broker?.close();
    this.windowsBroker?.close();
    this.session?.cancel();
    return { status: "requested" as const };
  }
  async dispose() {
    this.disposed = true;
    await this.broker?.close();
    await this.windowsBroker?.dispose();
    this.session?.dispose();
    await this.windowsWire?.dispose();
    const wait = async () => {
      if (!this.childClosed || this.closeObserved) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          this.childClosed,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 3000);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };
    await wait();
    if (this.child && !this.closeObserved) {
      this.child.kill("SIGKILL");
      await wait();
    }
    // Do not delete a profile an unconfirmed live child could still recreate.
    if (this.child && !this.closeObserved)
      agentFail("host_cleanup_unconfirmed");
    if (this.abortBinding)
      this.bindingSignal?.removeEventListener("abort", this.abortBinding);
    if (this.credential) {
      if (this.abortCredential)
        this.credential.signal.removeEventListener(
          "abort",
          this.abortCredential,
        );
      const credential = this.credential;
      this.credential = undefined;
      await credential.release();
    }
    this.credentialValue = undefined;
    if (this.root) {
      try {
        await rm(this.root, {
          recursive: true,
          force: true,
          maxRetries: 3,
          retryDelay: 100,
        });
      } catch {
        agentFail("host_cleanup_failed");
      }
      this.root = undefined;
    }
  }
}
