import { expect, it } from "vitest";
import { mkdtemp, writeFile, access, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  installationIdentity,
  ProcessHostRunConnection,
  type HostInstallation,
  probeHost,
} from "@sestina/application";

it("owns and joins a confined child without allowing an outside witness or descendant", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-host-process-test-")),
    script = join(root, "synthetic-pi.cjs"),
    witness = join(root, "forbidden.txt");
  await writeFile(
    script,
    `
const fs=require('node:fs'),cp=require('node:child_process');
let outsideDenied=false;try{fs.writeFileSync(${JSON.stringify(witness)},'forbidden')}catch{outsideDenied=true}
const childDenied=Boolean(cp.spawnSync(process.execPath,['-e','process.exit(0)']).error);
fs.writeFileSync(process.env.HOME+'/owned-marker','synthetic');
const emit=v=>process.stdout.write(JSON.stringify(v)+'\\n');
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const v=JSON.parse(line);
if(v.type==='get_state')emit({type:'response',id:v.id,command:v.type,success:true,data:{sessionId:'synthetic-owned'}});
if(v.type==='prompt'){emit({type:'response',id:v.id,command:v.type,success:true});emit({type:'message_end',message:{role:'assistant',content:[{type:'text',text:JSON.stringify({outsideDenied,childDenied,home:process.env.HOME,marker:fs.readFileSync(process.env.HOME+'/owned-marker','utf8')})}],stopReason:'stop'}});emit({type:'agent_settled'});}
});
process.on('SIGTERM',()=>{});
setInterval(()=>fs.writeFileSync(process.env.HOME+'/owned-marker','synthetic'),20);
`,
  );
  const installation: HostInstallation = {
    product: "pi-cli",
    version: "0.99.1",
    executable: process.execPath,
    args: [script],
  };
  const connection = new ProcessHostRunConnection(
    installation,
    await installationIdentity(installation),
  );
  const observed = () => {
    /* Synthetic fixture has no project ledger. */
  };
  try {
    if (process.platform !== "linux") {
      await expect(
        connection.start("synthetic", observed, observed),
      ).rejects.toThrow();
      return;
    }
    const result = await connection.start("synthetic", observed, observed);
    expect(result.status).toBe("completed");
    expect(JSON.parse(result.text)).toEqual({
      outsideDenied: true,
      childDenied: true,
      home: "/work",
      marker: "synthetic",
    });
    await expect(access(witness)).rejects.toThrow();
    expect(connection.cancel()).toEqual({ status: "requested" });
    await connection.dispose();
    await expect(
      connection.start("no replay", observed, observed),
    ).rejects.toThrow("illegal_transition");
    await expect(access(witness)).rejects.toThrow();
  } finally {
    await connection.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

it("binds the actual entry script and refuses changed executables before spawn", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-host-digest-test-")),
    script = join(root, "host.cjs");
  await writeFile(script, "// synthetic host version A\n");
  const installation: HostInstallation = {
    product: "pi-cli",
    version: "0.99.1",
    executable: process.execPath,
    args: [script],
  };
  const connection = new ProcessHostRunConnection(
    installation,
    await installationIdentity(installation),
  );
  try {
    await writeFile(script, "throw Error('must never run changed entry');\n");
    await expect(
      connection.start(
        "never sent",
        () => {
          throw Error("must not dispatch");
        },
        () => {
          /* No synthetic observer. */
        },
      ),
    ).rejects.toThrow("configuration_changed");
  } finally {
    await connection.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

it("refuses an unknown metadata-probe wrapper before it can create a witness", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-failing-probe-test-")),
    script = join(root, "synthetic-host"),
    witness = join(root, "profile.txt");
  await writeFile(
    script,
    `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(witness)},process.env.HOME);process.exit(1);\n`,
    { mode: 0o700 },
  );
  try {
    await expect(probeHost("pi-cli", script)).rejects.toThrow();
    await expect(access(witness)).rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
