import { expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  installationIdentity,
  ProcessHostRunConnection,
  hostExecutionIsolationIdentity,
  type HostInstallation,
} from "@sestina/application";

const observed = () => {
  /* Deliberately no external ledger in this process-boundary fixture. */
};

// These are real OS capability tests, not injected Linux execution evidence.
// Unsupported platforms must reject before dispatch; Linux retains the full
// confinement/protocol assertions below when an execution identity is present.
async function rejectsUnavailableBoundary(
  connection: ProcessHostRunConnection,
  identity: Awaited<ReturnType<typeof installationIdentity>>,
) {
  if (process.platform === "linux" && process.arch === "x64") {
    expect(identity.execution).toBeDefined();
    return false;
  }
  expect(identity.execution).toBeUndefined();
  const beforeWrite = vi.fn(),
    sent = vi.fn();
  await expect(
    connection.start("must not dispatch", beforeWrite, sent),
  ).rejects.toThrow("host_execution_boundary_unverified");
  expect(beforeWrite).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
  return true;
}

it("replaces a launch flag with a real file, network, and subprocess boundary", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-host-boundary-"));
  const script = join(root, "host.cjs"),
    sentinel = join(root, "private.txt");
  await writeFile(sentinel, "synthetic private source");
  await writeFile(
    script,
    `
const fs=require('node:fs'), cp=require('node:child_process'),net=require('node:net');
const emit=x=>process.stdout.write(JSON.stringify(x)+'\\n');
require('node:readline').createInterface({input:process.stdin}).on('line',async s=>{
 const v=JSON.parse(s);
 if(v.type==='get_state')return emit({type:'response',id:v.id,command:v.type,success:true,data:{sessionId:'confined'}});
 if(v.type!=='prompt')return;
 const checks={};
 try{fs.readFileSync(${JSON.stringify(sentinel)});checks.privateRead=false}catch{checks.privateRead=true}
 try{fs.writeFileSync(${JSON.stringify(sentinel)},'changed');checks.privateWrite=false}catch{checks.privateWrite=true}
 fs.writeFileSync(process.env.HOME+'/scratch','ephemeral');checks.ownWrite=fs.readFileSync(process.env.HOME+'/scratch','utf8')==='ephemeral';
 try{fs.writeFileSync('/dev/sestina-tiny-canary','x',{flag:'wx'});checks.devCreateDenied=false}catch(e){checks.devCreateDenied=e.code==='EROFS'}
 if(!checks.devCreateDenied)fs.unlinkSync('/dev/sestina-tiny-canary');
 fs.writeFileSync('/dev/null','x');const random=fs.openSync('/dev/urandom','r');checks.devicesUsable=fs.readSync(random,Buffer.alloc(16),0,16,null)===16;fs.closeSync(random);
 const x=cp.spawnSync('/bin/sh',['-c','true']);checks.processDenied=Boolean(x.error);
 checks.directNetwork=await new Promise(r=>{const s=net.connect({host:'192.0.2.1',port:443});s.on('connect',()=>{s.destroy();r(false)});s.on('error',()=>r(true));s.setTimeout(250,()=>{s.destroy();r(true)})});
 emit({type:'response',id:v.id,command:v.type,success:true});emit({type:'message_end',message:{role:'assistant',content:[{type:'text',text:JSON.stringify(checks)}],stopReason:'stop'}});emit({type:'agent_settled'});
});`,
  );
  const installation: HostInstallation = {
    product: "pi-cli",
    version: "0.99.1",
    executable: process.execPath,
    args: [script],
  };
  const installed = await installationIdentity(installation);
  const connection = new ProcessHostRunConnection(installation, installed);
  try {
    const identity = await hostExecutionIsolationIdentity();
    if (await rejectsUnavailableBoundary(connection, installed)) {
      expect(identity.kind).toBe("unverified");
      expect(await readFile(sentinel, "utf8")).toBe("synthetic private source");
      return;
    }
    expect(identity.kind).toBe("linux_brokered_v1");
    const result = await connection.start("synthetic", observed, observed);
    expect(result.status).toBe("completed");
    expect(JSON.parse(result.text)).toEqual({
      privateRead: true,
      privateWrite: true,
      ownWrite: true,
      devCreateDenied: true,
      devicesUsable: true,
      processDenied: true,
      directNetwork: true,
    });
    expect(await readFile(sentinel, "utf8")).toBe("synthetic private source");
  } finally {
    await connection.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

const versions = {
  "codex-cli": "0.159.0-alpha.7",
  "pi-cli": "0.99.1",
  antigravity: "1.2.11",
  "claude-code-cli": "2.1.285",
  "grok-build": "1.0.44",
} as const;
const syntheticProtocol = `
const emit=x=>process.stdout.write(JSON.stringify(x)+'\\n');
const fs=require('node:fs');let authenticated=false,modelFromProtocol=false;
const publicText=()=>JSON.stringify({authenticated,requestedModelPassed:modelFromProtocol||process.argv.includes('synthetic-model')||process.env.GROK_DEFAULT_MODEL==='synthetic-model',public:'synthetic candidate',ephemeralHome:process.env.HOME==='/work',credentialSupplied:Boolean(process.env.OPENAI_API_KEY||process.env.ANTHROPIC_API_KEY||process.env.XAI_API_KEY||process.env.GEMINI_API_KEY),proxyBound:process.env.HTTPS_PROXY?.startsWith('http://127.0.0.1:')??false,ambientSecret:process.env.SESTINA_FORBIDDEN_ENV!==undefined});
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const v=JSON.parse(line),text=publicText();
 if(v.type==='get_state')return emit({type:'response',id:v.id,command:v.type,success:true,data:{sessionId:'owned'}});
 if(v.type==='prompt'){emit({type:'response',id:v.id,command:v.type,success:true});emit({type:'message_end',message:{role:'assistant',content:[{type:'text',text}],stopReason:'stop'}});return emit({type:'agent_settled'});}
 if(v.method==='initialize')return emit(v.jsonrpc?{jsonrpc:'2.0',id:v.id,result:{protocolVersion:1,agentCapabilities:{},authMethods:[{id:'xai.api_key'}]}}:{id:v.id,result:{}});
 if(v.method==='account/login/start'){authenticated=v.params.type==='apiKey'&&Boolean(v.params.apiKey);return emit({id:v.id,result:{type:'apiKey'}});}
 if(v.method==='thread/start'){modelFromProtocol=v.params.model==='synthetic-model';if(process.env.OPENAI_API_KEY&&!authenticated)throw Error('missing explicit auth');return emit({id:v.id,result:{thread:{id:'owned'}}});}
 if(v.method==='turn/start'){emit({id:v.id,result:{turn:{id:'turn'}}});emit({method:'turn/started',params:{threadId:'owned',turn:{id:'turn'}}});emit({method:'item/agentMessage/delta',params:{threadId:'owned',turnId:'turn',delta:text}});return emit({method:'turn/completed',params:{threadId:'owned',turn:{id:'turn',status:'completed'}}});}
 if(v.method==='authenticate'){authenticated=v.params.methodId==='xai.api_key'&&v.params._meta.headless===true;return emit({jsonrpc:'2.0',id:v.id,result:{}});}
 if(v.method==='session/new'){if(process.env.XAI_API_KEY&&!authenticated)throw Error('missing explicit auth');return emit({jsonrpc:'2.0',id:v.id,result:{sessionId:'owned'}});}
 if(v.method==='session/prompt'){emit({jsonrpc:'2.0',method:'session/update',params:{sessionId:'owned',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});return emit({jsonrpc:'2.0',id:v.id,result:{stopReason:'end_turn'}});}
 if(v.type==='control_request')return emit({type:'control_response',response:{subtype:'success',request_id:v.request_id,response:{}}});
 if(v.type==='user'&&process.argv.includes('--verbose')){emit({type:'system',subtype:'init',session_id:'owned'});return emit({type:'result',subtype:'success',session_id:'owned',result:text});}
 if(v.event==='user'){emit({event:'init',conversation_id:'owned'});return emit({event:'result',result:{conversation_id:'owned',status:'SUCCESS',response:text,num_turns:1}});}
});`;

for (const [product, version] of Object.entries(versions)) {
  it(`runs ${product} synthetic protocol through the mandatory OS boundary`, async () => {
    const root = await mkdtemp(join(tmpdir(), "sestina-five-hosts-")),
      script = join(root, "host.cjs");
    await writeFile(script, syntheticProtocol);
    const installation: HostInstallation = {
      product: product as keyof typeof versions,
      version,
      executable: process.execPath,
      args: [script],
    };
    const identity = await installationIdentity(installation);
    const connection = new ProcessHostRunConnection(installation, identity);
    try {
      if (await rejectsUnavailableBoundary(connection, identity)) return;
      const result = await connection.start(
        "synthetic approved input",
        observed,
        observed,
      );
      expect(result.status).toBe("completed");
      expect(JSON.parse(result.text)).toMatchObject({
        public: "synthetic candidate",
        ephemeralHome: true,
        credentialSupplied: false,
        proxyBound: false,
        ambientSecret: false,
      });
    } finally {
      await connection.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });
}

it("passes only an explicit ephemeral credential and inherited proxy channels, then releases the lease", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-host-credential-")),
    script = join(root, "host.cjs");
  await writeFile(script, syntheticProtocol);
  const installation: HostInstallation = {
    product: "pi-cli",
    version: "0.99.1",
    executable: process.execPath,
    args: [script],
  };
  const configuration = {
    configurationId: "synthetic_config",
    requestedModel: "synthetic-model",
    runtimeReadPaths: [],
    network: {
      origin: "https://api.openai.com",
      maxConnections: 2,
      maxBytes: 1048576,
      maxDurationMs: 20000,
    },
    authentication: {
      kind: "environment" as const,
      variable: "OPENAI_API_KEY" as const,
      credentialId: "synthetic_key",
      generation: 1,
    },
  };
  const abort = new AbortController();
  let released = 0,
    acquired = 0;
  const provider = {
    describe: () => Promise.resolve(configuration),
    assertCurrent: () => {
      if (abort.signal.aborted) throw Error("configuration_changed");
    },
    signalFor: () => abort.signal,
    acquire: () => {
      acquired++;
      return Promise.resolve({
        value: "SYNTHETIC_NOT_A_REAL_KEY",
        signal: abort.signal,
        release: () => {
          released++;
        },
      });
    },
  };
  const identity = await installationIdentity(installation, provider);
  const connection = new ProcessHostRunConnection(
    installation,
    identity,
    provider,
  );
  const previous = process.env.SESTINA_FORBIDDEN_ENV;
  process.env.SESTINA_FORBIDDEN_ENV = "never inherit";
  try {
    if (await rejectsUnavailableBoundary(connection, identity)) {
      expect(acquired).toBe(0);
      expect(released).toBe(0);
      return;
    }
    const result = await connection.start(
      "synthetic input",
      observed,
      observed,
    );
    expect(result.status).toBe("completed");
    expect(JSON.parse(result.text)).toMatchObject({
      credentialSupplied: true,
      proxyBound: true,
      ambientSecret: false,
    });
    expect(acquired).toBe(1);
    await connection.dispose();
    expect(released).toBe(1);
  } finally {
    if (previous === undefined) delete process.env.SESTINA_FORBIDDEN_ENV;
    else process.env.SESTINA_FORBIDDEN_ENV = previous;
    await connection.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

it("rejects configuration replacement before credential acquisition", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-host-stale-")),
    script = join(root, "host.cjs");
  await writeFile(script, syntheticProtocol);
  const installation: HostInstallation = {
    product: "pi-cli",
    version: "0.99.1",
    executable: process.execPath,
    args: [script],
  };
  let configurationId = "first";
  let acquired = 0;
  const provider = {
    describe: () =>
      Promise.resolve({
        configurationId,
        requestedModel: null,
        network: null,
        authentication: null,
        runtimeReadPaths: [],
      }),
    assertCurrent: observed,
    acquire: () => {
      acquired++;
      return Promise.reject(Error("must not acquire"));
    },
  };
  const connection = new ProcessHostRunConnection(
    installation,
    await installationIdentity(installation, provider),
    provider,
  );
  configurationId = "replacement";
  try {
    await expect(
      connection.start(
        "not dispatched",
        () => {
          throw Error("must not dispatch");
        },
        observed,
      ),
    ).rejects.toThrow("configuration_changed");
    expect(acquired).toBe(0);
  } finally {
    await connection.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

it("does not acquire credentials for a mismatched Antigravity recipient", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-host-unknown-proxy-")),
    script = join(root, "host.cjs");
  await writeFile(script, syntheticProtocol);
  const installation: HostInstallation = {
    product: "antigravity",
    version: "1.2.11",
    executable: process.execPath,
    args: [script],
  };
  let acquired = 0;
  const configuration = {
    configurationId: "ag_unknown",
    requestedModel: "synthetic-model",
    runtimeReadPaths: [],
    network: {
      origin: "https://api.openai.com",
      maxConnections: 1,
      maxBytes: 1048576,
      maxDurationMs: 20000,
    },
    authentication: {
      kind: "environment" as const,
      variable: "GEMINI_API_KEY" as const,
      credentialId: "synthetic_key",
      generation: 1,
    },
  };
  const provider = {
    describe: () => Promise.resolve(configuration),
    assertCurrent: observed,
    acquire: () => {
      acquired++;
      return Promise.reject(Error("must not acquire"));
    },
  };
  try {
    await expect(installationIdentity(installation, provider)).rejects.toThrow(
      "host_authentication_recipient_mismatch",
    );
    expect(acquired).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

for (const mode of [
  "revoke_during_acquire",
  "echo_secret",
  "revoke_after_dispatch",
] as const) {
  it(`${mode} fails closed and releases exactly its credential lease`, async () => {
    const root = await mkdtemp(join(tmpdir(), "sestina-host-revoke-")),
      script = join(root, "host.cjs");
    await writeFile(
      script,
      mode === "echo_secret"
        ? syntheticProtocol.replace(
            "const v=JSON.parse(line),text=publicText();",
            "const v=JSON.parse(line),text=process.env.OPENAI_API_KEY;",
          )
        : syntheticProtocol,
    );
    const installation: HostInstallation = {
      product: "pi-cli",
      version: "0.99.1",
      executable: process.execPath,
      args: [script],
    };
    const config = {
      configurationId: "bound_key",
      requestedModel: "synthetic-model",
      runtimeReadPaths: [],
      network: {
        origin: "https://api.openai.com",
        maxConnections: 1,
        maxBytes: 1048576,
        maxDurationMs: 20000,
      },
      authentication: {
        kind: "environment" as const,
        variable: "OPENAI_API_KEY" as const,
        credentialId: "synthetic_key",
        generation: 1,
      },
    };
    const abort = new AbortController();
    let released = 0,
      acquired = 0;
    const provider = {
      describe: () => Promise.resolve(config),
      assertCurrent: () => {
        if (abort.signal.aborted) throw Error("configuration_changed");
      },
      signalFor: () => abort.signal,
      acquire: () => {
        acquired++;
        if (mode === "revoke_during_acquire") abort.abort();
        return Promise.resolve({
          value: "SYNTHETIC_SECRET_MUST_NOT_RETURN",
          signal: abort.signal,
          release: () => {
            released++;
          },
        });
      },
    };
    const identity = await installationIdentity(installation, provider);
    const connection = new ProcessHostRunConnection(
      installation,
      identity,
      provider,
    );
    try {
      if (await rejectsUnavailableBoundary(connection, identity)) {
        expect(acquired).toBe(0);
        expect(released).toBe(0);
        expect(abort.signal.aborted).toBe(false);
        return;
      }
      const pending = connection.start("synthetic input", observed, () => {
        if (mode === "revoke_after_dispatch") abort.abort();
      });
      if (mode === "revoke_during_acquire")
        await expect(pending).rejects.toThrow();
      else {
        const result = await pending;
        expect(["unknown", "cancelled"]).toContain(result.status);
        expect(result.text).not.toContain("SYNTHETIC_SECRET_MUST_NOT_RETURN");
      }
      await connection.dispose();
      expect(released).toBe(1);
    } finally {
      await connection.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });
}

for (const [product, variable, origin] of [
  ["codex-cli", "OPENAI_API_KEY", "https://api.openai.com"],
  ["claude-code-cli", "ANTHROPIC_API_KEY", "https://api.anthropic.com"],
  ["grok-build", "XAI_API_KEY", "https://api.x.ai"],
  [
    "antigravity",
    "GEMINI_API_KEY",
    "https://generativelanguage.googleapis.com",
  ],
] as const) {
  it(`${product} uses its explicit documented authentication and requested model recipe`, async () => {
    const root = await mkdtemp(join(tmpdir(), "sestina-host-auth-recipe-")),
      script = join(root, "host.cjs");
    await writeFile(script, syntheticProtocol);
    const installation: HostInstallation = {
      product,
      version: versions[product],
      executable: process.execPath,
      args: [script],
    };
    const config = {
      configurationId: "explicit_recipe",
      requestedModel: "synthetic-model",
      runtimeReadPaths: [],
      network: {
        origin,
        maxConnections: 1,
        maxBytes: 1048576,
        maxDurationMs: 20000,
      },
      authentication: {
        kind: "environment" as const,
        variable,
        credentialId: "synthetic_key",
        generation: 1,
      },
    };
    const abort = new AbortController();
    let released = 0,
      acquired = 0;
    const provider = {
      describe: () => Promise.resolve(config),
      assertCurrent: observed,
      signalFor: () => abort.signal,
      acquire: () => {
        acquired++;
        return Promise.resolve({
          value: "SYNTHETIC_EXPLICIT_HOST_KEY",
          signal: abort.signal,
          release: () => {
            released++;
          },
        });
      },
    };
    const identity = await installationIdentity(installation, provider);
    const connection = new ProcessHostRunConnection(
      installation,
      identity,
      provider,
    );
    try {
      if (await rejectsUnavailableBoundary(connection, identity)) {
        expect(acquired).toBe(0);
        expect(released).toBe(0);
        return;
      }
      const result = await connection.start(
        "synthetic input",
        observed,
        observed,
      );
      expect(result.status).toBe("completed");
      expect(JSON.parse(result.text)).toMatchObject({
        requestedModelPassed: true,
        credentialSupplied: true,
        proxyBound: true,
        ...(["codex-cli", "grok-build"].includes(product)
          ? { authenticated: true }
          : {}),
      });
      await connection.dispose();
      expect(released).toBe(1);
    } finally {
      await connection.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });
}

it("screens assembled text parts, stream deltas and decoded JSON at the public boundary", async () => {
  const { assertHostPublicOutput, PiRpcProtocol } =
    await import("@sestina/application");
  const secret = "SYNTHETIC_SPLIT_KEY",
    p = new PiRpcProtocol("0.99.1");
  const get = p.command("get_state");
  p.receive({
    type: "response",
    id: get.id,
    command: "get_state",
    success: true,
    data: { sessionId: "owned" },
  });
  p.command("prompt", { message: "synthetic" });
  const parts = p.receive({
    type: "message_end",
    message: {
      role: "assistant",
      content: [
        { type: "text", text: secret.slice(0, 8) },
        { type: "text", text: secret.slice(8) },
      ],
      stopReason: "stop",
    },
  });
  expect(() => {
    assertHostPublicOutput(parts.map((o) => o.text ?? "").join(""), secret);
  }).toThrow("host_secret_output_rejected");
  const delta = [
    p.receive({
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", delta: secret.slice(0, 5) },
    }),
    p.receive({
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", delta: secret.slice(5) },
    }),
  ]
    .flat()
    .map((o) => o.text ?? "")
    .join("");
  expect(() => {
    assertHostPublicOutput(delta, secret);
  }).toThrow("host_secret_output_rejected");
  const escaped = Array.from(
    secret,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  ).join("");
  const encoded = `{"candidates":[{"text":"${escaped}"}]}`;
  expect(encoded).not.toContain(secret);
  expect(() => {
    assertHostPublicOutput(encoded, secret);
  }).toThrow("host_secret_output_rejected");
  expect(() => {
    assertHostPublicOutput(JSON.parse(encoded), secret);
  }).toThrow("host_secret_output_rejected");
  expect(() => {
    assertHostPublicOutput({ text: "safe public explanation" }, secret);
  }).not.toThrow();
});
