import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import {
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { agentFail, kernelHash } from "@sestina/core";
import type { HostInstallation } from "./connection.js";
import { windowsHostIsolationIdentity, windowsHostSnapshot } from "./windows-isolation.js";

const TOOLS = {
  unshare: "/usr/bin/unshare",
  bwrap: "/usr/bin/bwrap",
  python: "/usr/bin/python3",
};
export const HOST_EXECUTION_PROFILE = Object.freeze({
  version: "linux_brokered_v1",
  platform: "linux/x64",
  temporaryBytes: 67_108_864,
  maxOpenFiles: 64,
  maxFileBytes: 8_388_608,
  maxWallMs: 300_000,
  processCreation: "denied_after_host_exec",
  network: "empty_namespace_broker_only",
});

/** Thread creation is needed by Node/Bun/Rust; new processes and namespaces are not. */
export function hostExecutionSeccompFilter(): Buffer {
  const instructions: [number, number, number, number][] = [
    [0x20, 0, 0, 4],
    [0x15, 1, 0, 0xc000003e],
    [0x06, 0, 0, 0x80000000],
    [0x20, 0, 0, 0],
    [0x35, 0, 1, 0x40000000],
    [0x06, 0, 0, 0x80000000],
    // clone3 must return ENOSYS so runtimes may use the inspected clone ABI.
    [0x15, 0, 1, 435],
    [0x06, 0, 0, 0x00050026],
    [0x15, 0, 5, 56],
    [0x20, 0, 0, 16],
    [0x45, 0, 2, 0x00010000],
    [0x45, 1, 0, 0x7e020000],
    [0x06, 0, 0, 0x7fff0000],
    [0x06, 0, 0, 0x00050001],
    // Read-only isolation facts and per-thread names only.
    [0x15, 0, 7, 157],
    [0x20, 0, 0, 16],
    [0x15, 4, 0, 21],
    [0x15, 3, 0, 39],
    [0x15, 2, 0, 15],
    [0x15, 1, 0, 16],
    [0x06, 0, 0, 0x00050001],
    [0x06, 0, 0, 0x7fff0000],
  ];
  const allow = [
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
    21, 23, 24, 25, 26, 27, 28, 32, 33, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44,
    45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 59, 60, 61, 62, 63, 72, 73, 74,
    75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 95, 96,
    97, 98, 99, 100, 102, 104, 107, 108, 110, 111, 115, 118, 120, 121, 124, 125,
    131, 137, 138, 140, 143, 145, 146, 147, 148, 158, 160, 186, 202, 204, 217,
    218, 219, 228, 229, 230, 231, 232, 233, 234, 235, 247, 257, 258, 261, 262,
    263, 264, 265, 266, 267, 268, 269, 270, 271, 273, 280, 281, 283, 284, 285,
    286, 287, 288, 289, 290, 291, 292, 293, 294, 295, 296, 299, 302, 306, 307,
    309, 316, 318, 319, 332, 334, 436, 439, 441, 449, 452,
  ];
  for (const call of allow)
    instructions.push([0x15, 0, 1, call], [0x06, 0, 0, 0x7fff0000]);
  instructions.push([0x06, 0, 0, 0x00050001]);
  const data = Buffer.alloc(instructions.length * 8);
  instructions.forEach(([code, jt, jf, k], index) => {
    data.writeUInt16LE(code, index * 8);
    data[index * 8 + 2] = jt;
    data[index * 8 + 3] = jf;
    data.writeUInt32LE(k, index * 8 + 4);
  });
  return data;
}

// This trusted launcher runs inside the namespaces. It starts no persistent service.
// Its optional TCP relay can reach ONLY the parent-owned Unix CONNECT broker.
const NAMESPACE_BOOTSTRAP =
  "import fcntl,os,socket,struct,sys;s=socket.socket();fcntl.ioctl(s,0x8914,struct.pack('16sH14x',b'lo',1));s.close();os.execv(sys.argv[1],sys.argv[1:])";
const SUPERVISOR = `import ctypes, json, os, queue, resource, select, signal, socket, subprocess, sys, threading
config=json.load(open('/sestina/launch.json'))
os.closerange(3+config.get('proxyChannels',0),1024)
resource.setrlimit(resource.RLIMIT_CORE,(0,0))
resource.setrlimit(resource.RLIMIT_NOFILE,(64,64))
class Filter(ctypes.Structure):
    _fields_=[('code',ctypes.c_ushort),('jt',ctypes.c_ubyte),('jf',ctypes.c_ubyte),('k',ctypes.c_uint)]
class Program(ctypes.Structure):
    _fields_=[('len',ctypes.c_ushort),('filter',ctypes.POINTER(Filter))]
data=open('/sestina/filter.bpf','rb').read()
filters=(Filter*(len(data)//8)).from_buffer_copy(data)
program=Program(len(filters),filters)
libc=ctypes.CDLL(None,use_errno=True)
if libc.prctl(4,0,0,0,0)!=0:sys.exit(126)
def restrict():
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))
    resource.setrlimit(resource.RLIMIT_NOFILE,(64,64))
    resource.setrlimit(resource.RLIMIT_FSIZE,(8388608,8388608))
    resource.setrlimit(resource.RLIMIT_CPU,(300,300))
    if libc.prctl(38,1,0,0,0)!=0 or libc.prctl(22,2,ctypes.byref(program),0,0)!=0: os._exit(126)
for directory in ['codex','pi','claude','xdg','data','cache','appdata','local','sessions']:
    os.mkdir('/work/'+directory,0o700)
if config.get('antigravityGemini'):
    os.makedirs('/work/.gemini/antigravity-cli',mode=0o700)
    with open('/work/.gemini/antigravity-cli/settings.json','w') as settings: json.dump({'modelProvider':'gemini','enableTelemetry':False},settings)
if config.get('proxy'):
    channels=queue.Queue()
    for fd in range(3,3+config['proxyChannels']):channels.put(fd)
    listener=socket.socket();listener.bind(('127.0.0.1',0));listener.listen(8)
    url='http://127.0.0.1:'+str(listener.getsockname()[1])
    for name in ['HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy']:os.environ[name]=url
    os.environ['NO_PROXY']='';os.environ['no_proxy']=''
    def relay(client):
        try:fd=channels.get_nowait()
        except queue.Empty:client.close();return
        upstream=socket.socket(fileno=fd)
        try:
            client.settimeout(5);upstream.settimeout(5)
            while True:
                readable,_,_=select.select([client,upstream],[],[],5)
                for source in readable:
                    chunk=source.recv(32768)
                    if not chunk:return
                    (upstream if source is client else client).sendall(chunk)
        except (OSError,ValueError):pass
        finally:client.close();upstream.close()
    def accept():
        while True:
            client,_=listener.accept()
            if threading.active_count()>16:client.close();continue
            threading.Thread(target=relay,args=(client,),daemon=True).start()
    threading.Thread(target=accept,daemon=True).start()
# Popen forks before applying the child-only seccomp profile. Shell is never used.
child=subprocess.Popen(config['command'],stdin=sys.stdin.buffer,stdout=sys.stdout.buffer,stderr=sys.stderr.buffer,env=os.environ.copy(),close_fds=True,preexec_fn=restrict)
def stop(*_):
    child.kill()
    try:child.wait(timeout=2)
    except subprocess.TimeoutExpired:pass
    os._exit(125)
signal.signal(signal.SIGTERM,stop)
signal.signal(signal.SIGINT,stop)
try:sys.exit(child.wait(timeout=config['timeoutMs']/1000))
except subprocess.TimeoutExpired:stop()
`;
const PROBE = `import ctypes,errno,json,os,socket,subprocess
checks={}
checks['no_home']=os.environ.get('HOME')=='/work' and not os.path.exists('/proc')
checks['no_host_tmp']=not os.path.exists(__HOST_ROOT__+'/launch.json')
with open('/work/probe','w') as out:out.write('owned')
checks['own_write']=open('/work/probe').read()=='owned'
try:
    with open('/dev/sestina-probe-canary','x') as out:out.write('x')
    checks['readonly_dev']=False
except OSError as error:checks['readonly_dev']=error.errno==errno.EROFS
else:os.unlink('/dev/sestina-probe-canary')
with open('/dev/null','wb') as out:out.write(b'x')
with open('/dev/urandom','rb') as source:checks['devices_usable']=len(source.read(16))==16
try:
    with open('/sestina/launch.json','w') as out:out.write('forbidden')
    checks['readonly_mount']=False
except OSError:checks['readonly_mount']=True
try:
    subprocess.run(['/usr/bin/python3','-c','pass'],check=True)
    checks['no_process']=False
except OSError:checks['no_process']=True
s=socket.socket();s.settimeout(0.2)
try:s.connect(('192.0.2.1',443));checks['no_direct_network']=False
except OSError:checks['no_direct_network']=True
finally:s.close()
libc=ctypes.CDLL(None)
checks['no_new_privs']=libc.prctl(39,0,0,0,0)==1
checks['seccomp']=libc.prctl(21,0,0,0,0)==2
print(json.dumps(checks))
`;

export async function hostExecutionIsolationIdentity() {
  if (process.platform === "win32") return windowsHostIsolationIdentity();
  if (process.platform !== "linux" || process.arch !== "x64")
    return { kind: "unverified" as const, runtimeDigest: null };
  try {
    const tools: Record<string, string> = {};
    for (const [name, path] of Object.entries(TOOLS)) {
      const actual = await realpath(path),
        stat = await lstat(actual);
      if (
        !stat.isFile() ||
        (stat.mode & 0o022) !== 0 ||
        stat.uid === process.getuid?.()
      )
        agentFail("host_isolation_runtime_untrusted");
      tools[name] = createHash("sha256")
        .update(await readFile(actual))
        .digest("hex");
    }
    return {
      kind: "linux_brokered_v1" as const,
      runtimeDigest: kernelHash({
        tools,
        profile: HOST_EXECUTION_PROFILE,
        supervisor: SUPERVISOR,
        namespaceBootstrap: NAMESPACE_BOOTSTRAP,
        probe: PROBE,
        filter: hostExecutionSeccompFilter().toString("hex"),
      }),
    };
  } catch {
    return { kind: "unverified" as const, runtimeDigest: null };
  }
}

/** Bounded byte inventory: user-writable entry files are snapshotted, never live-mounted. */
async function runtimeAssets(
  installation: HostInstallation,
  runtimeReadPaths: string[],
  snapshotRoot?: string,
) {
  if (
    installation.args.length > 1 ||
    installation.args.some((a) => !isAbsolute(a) || !/[.][cm]?js$/.test(a))
  )
    agentFail("host_runtime_paths_rejected");
  const values = [
    ...new Set([
      installation.executable,
      ...installation.args,
      ...(installation.runtimeReadPaths ?? []),
      ...runtimeReadPaths,
    ]),
  ];
  if (
    values.length > 8192 ||
    runtimeReadPaths.length > 16 ||
    (installation.runtimeReadPaths?.length ?? 0) > 8190
  )
    agentFail("host_runtime_paths_rejected");
  const visited = new Set<string>();
  const inventory: { path: string; digest: string }[] = [];
  let bytes = 0,
    files = 0;
  const visit = async (
    source: string,
    destination: string,
    snapshot: string | undefined,
    systemOwned: boolean,
  ): Promise<void> => {
    if (visited.has(destination)) return;
    visited.add(destination);
    const stat = await lstat(source);
    if (
      stat.isSymbolicLink() ||
      (!stat.isDirectory() && !stat.isFile()) ||
      (systemOwned &&
        ((stat.mode & 0o022) !== 0 || stat.uid === process.getuid?.()))
    )
      agentFail("host_runtime_paths_rejected");
    if (stat.isDirectory()) {
      if (snapshot) await mkdir(snapshot, { recursive: true, mode: 0o700 });
      const names = (await readdir(source)).sort();
      for (const name of names)
        await visit(
          join(source, name),
          join(destination, name),
          snapshot ? join(snapshot, name) : undefined,
          systemOwned,
        );
      return;
    }
    if (++files > 8192 || (bytes += stat.size) > 536870912)
      agentFail("host_runtime_assets_too_large");
    const handle = await open(source, "r");
    let data: Buffer;
    try {
      const before = await handle.stat();
      if (
        before.ino !== stat.ino ||
        before.dev !== stat.dev ||
        before.size !== stat.size
      )
        agentFail("configuration_changed");
      data = await handle.readFile();
      const after = await handle.stat();
      if (
        after.ino !== before.ino ||
        after.dev !== before.dev ||
        after.size !== before.size ||
        after.mtimeMs !== before.mtimeMs ||
        after.ctimeMs !== before.ctimeMs ||
        data.length !== before.size
      )
        agentFail("configuration_changed");
    } finally {
      await handle.close();
    }
    inventory.push({
      path: destination,
      digest: createHash("sha256").update(data).digest("hex"),
    });
    if (snapshot) {
      await mkdir(dirname(snapshot), { recursive: true, mode: 0o700 });
      await writeFile(snapshot, data, {
        mode: stat.mode & 0o111 ? 0o500 : 0o400,
        flag: "wx",
      });
    }
  };
  for (const value of values) {
    if (
      !isAbsolute(value) ||
      value.includes("\0") ||
      value.split("/").includes("..")
    )
      agentFail("host_runtime_paths_rejected");
    const actual = await realpath(value),
      stat = await lstat(actual);
    if (
      installation.runtimeReadPaths?.includes(value) &&
      (actual !== value || !stat.isFile())
    )
      agentFail("host_runtime_paths_rejected");
    if (
      stat.isDirectory() &&
      !/^\/(?:opt|usr\/local\/lib|usr\/lib)\/.+/.test(actual)
    )
      agentFail("host_runtime_paths_rejected");
    if (
      /\/(?:[.]sestina|[.]codex|[.]claude|[.]pi|[.]gemini|home|root)(?:\/|$)/.test(
        actual,
      ) &&
      stat.isDirectory()
    )
      agentFail("host_runtime_paths_rejected");
    const snapshot = snapshotRoot ? join(snapshotRoot, value) : undefined;
    await visit(actual, value, snapshot, stat.isDirectory());
    if (actual !== value) {
      inventory.push({ path: `alias:${value}`, digest: kernelHash(actual) });
      await visit(
        actual,
        actual,
        snapshotRoot ? join(snapshotRoot, actual) : undefined,
        stat.isDirectory(),
      );
    }
  }
  return { digest: kernelHash(inventory) };
}
export async function hostRuntimeAssetsIdentity(
  installation: HostInstallation,
  runtimeReadPaths: string[],
) {
  if (process.platform === "win32" && (await windowsHostIsolationIdentity()).kind === "windows_lpac_brokered_v1") {
    if (runtimeReadPaths.length) agentFail("host_runtime_paths_rejected");
    return (await windowsHostSnapshot(installation)).digest;
  }
  return (await runtimeAssets(installation, runtimeReadPaths)).digest;
}

export async function prepareHostExecutionCommand(input: {
  installation: HostInstallation;
  args: string[];
  root: string;
  env: NodeJS.ProcessEnv;
  runtimeReadPaths: string[];
  runtimeAssetsDigest: string;
  proxy: boolean;
  proxyChannels?: number;
  runtimeDigest: string;
  timeoutMs: number;
  antigravityGemini?: boolean;
}) {
  const identity = await hostExecutionIsolationIdentity();
  if (
    identity.kind !== "linux_brokered_v1" ||
    identity.runtimeDigest !== input.runtimeDigest
  )
    agentFail("host_execution_boundary_unavailable");
  await mkdir(join(input.root, "runtime"), { mode: 0o700 });
  const assets = await runtimeAssets(
    input.installation,
    input.runtimeReadPaths,
    join(input.root, "runtime"),
  );
  if (assets.digest !== input.runtimeAssetsDigest)
    agentFail("configuration_changed");
  const configuration = {
    command: [
      `/runtime${input.installation.executable}`,
      ...input.installation.args.map((arg) => `/runtime${arg}`),
      ...input.args,
    ],
    proxy: input.proxy,
    proxyChannels: input.proxy ? (input.proxyChannels ?? 1) : 0,
    timeoutMs: input.timeoutMs,
    antigravityGemini: input.antigravityGemini ?? false,
  };
  await writeFile(join(input.root, "supervisor.py"), SUPERVISOR, {
    mode: 0o400,
  });
  await writeFile(
    join(input.root, "filter.bpf"),
    hostExecutionSeccompFilter(),
    { mode: 0o400 },
  );
  const args = [
    "--user",
    "--map-root-user",
    "--mount",
    "--pid",
    "--fork",
    "--kill-child",
    "--mount-proc",
    "--net",
    TOOLS.python,
    "-I",
    "-c",
    NAMESPACE_BOOTSTRAP,
    TOOLS.bwrap,
    "--unshare-all",
    "--share-net",
    "--die-with-parent",
    "--new-session",
    "--cap-drop",
    "ALL",
    "--ro-bind",
    "/usr/lib",
    "/usr/lib",
    "--ro-bind",
    "/lib",
    "/lib",
    "--ro-bind-try",
    "/lib64",
    "/lib64",
    "--ro-bind",
    TOOLS.python,
    TOOLS.python,
    "--ro-bind-try",
    "/etc/ssl/certs",
    "/etc/ssl/certs",
    "--dev",
    "/dev",
    // --remount-ro / is nonrecursive; seal the separate /dev tmpfs too.
    "--remount-ro",
    "/dev",
    "--size",
    String(HOST_EXECUTION_PROFILE.temporaryBytes),
    "--tmpfs",
    "/work",
    "--ro-bind",
    input.root,
    "/sestina",
  ];
  args.push("--ro-bind", join(input.root, "runtime"), "/runtime");
  args.push(
    "--remount-ro",
    "/",
    "--chdir",
    "/work",
    "--",
    TOOLS.python,
    "-I",
    "-B",
    "/sestina/supervisor.py",
  );
  // A fresh real positive/negative probe uses the exact launcher/filter/profile before any secret acquisition.
  await writeFile(
    join(input.root, "probe.py"),
    PROBE.replace("__HOST_ROOT__", JSON.stringify(input.root)),
    { mode: 0o400 },
  );
  await writeFile(
    join(input.root, "launch.json"),
    JSON.stringify({
      ...configuration,
      command: [TOOLS.python, "-I", "-B", "/sestina/probe.py"],
      proxy: false,
      proxyChannels: 0,
      antigravityGemini: false,
    }),
    { mode: 0o600 },
  );
  await new Promise<void>((resolve, reject) => {
    const child = spawn(TOOLS.unshare, args, {
      cwd: input.root,
      env: input.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let text = "",
      failed = false;
    const timer = setTimeout(() => {
      failed = true;
      child.kill("SIGKILL");
    }, 10000);
    child.stdout.on("data", (b: Buffer) => {
      text += b.toString("utf8");
      if (text.length > 4096) {
        failed = true;
        child.kill("SIGKILL");
      }
    });
    child.stderr.resume();
    child.once("error", () => {
      failed = true;
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      try {
        const checks = JSON.parse(text) as Record<string, unknown>;
        if (
          failed ||
          code !== 0 ||
          Object.keys(checks).length !== 10 ||
          !Object.values(checks).every((v) => v === true)
        )
          throw Error();
        resolve();
      } catch {
        reject(Error("host_execution_boundary_unavailable"));
      }
    });
  });
  await writeFile(
    join(input.root, "launch.json"),
    JSON.stringify(configuration),
    { mode: 0o400 },
  );
  return { executable: TOOLS.unshare, args };
}
