import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { once } from "node:events";

const root = resolve(import.meta.dirname, "../..");
const runId = new Date().toISOString().replace(/[:.]/g, "-");
const area = resolve(join(root, `.tmp/agent-cycle/manuscript-pdf-pipeline-smoke-${runId}`));
const profile = join(area, "profile");
const bundlePath = join(area, "manuscript-pdf.cjs");
const mainPath = join(area, "main.cjs");
const reportPath = join(area, "report.json");
const pdfPath = join(area, "valid-text.pdf");
const requireRoot = createRequire(join(root, "package.json"));
const requireDesktop = createRequire(join(root, "apps/desktop/package.json"));
const { build } = requireRoot("esbuild");

await mkdir(area, { recursive: false });
await mkdir(profile, { recursive: true });
await build({
  entryPoints: [join(root, "apps/desktop/src/manuscript-pdf.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  outfile: bundlePath,
  external: ["electron"],
});

const mainSource = String.raw`
const fs = require("node:fs");
const crypto = require("node:crypto");
const { app, BrowserWindow, protocol, session } = require("electron");

protocol.registerSchemesAsPrivileged([{
  scheme: "sestina",
  privileges: { standard: true, secure: true, supportFetchAPI: true },
}]);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");
app.on("window-all-closed", () => {});

const bundlePath = ${JSON.stringify(bundlePath)};
const reportPath = ${JSON.stringify(reportPath)};
const pdfPath = ${JSON.stringify(pdfPath)};
const report = { status: "running", scenarios: [], windowsCreated: 0, windowsClosed: 0, windowsOpenAtEnd: null, webRequestUrls: [], protocolRequests: [], protocolResponses: [], loadFailures: [], rendererFailures: [] };

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve, reject) => { timer = setTimeout(() => reject(Error("smoke_timeout")), ms); }),
  ]).finally(() => clearTimeout(timer));
}
function sha256(bytes) { return crypto.createHash("sha256").update(bytes).digest("hex"); }

app.whenReady().then(async () => {
  try {
    const { printFrozenManuscriptPdf, createElectronManuscriptPrintHost } = require(bundlePath);
    const printSession = session.fromPartition("sestina-manuscript-print-smoke");
    const ownedWindows = [];
    const beforeRequest = printSession.webRequest.onBeforeRequest.bind(printSession.webRequest);
    printSession.webRequest.onBeforeRequest = (filter, listener) => beforeRequest(filter, typeof listener === "function"
      ? (details, callback) => { report.webRequestUrls.push(details.url); listener(details, callback); }
      : listener);
    const handleProtocol = printSession.protocol.handle.bind(printSession.protocol);
    printSession.protocol.handle = (scheme, handler) => handleProtocol(scheme, async request => {
      report.protocolRequests.push(request.url);
      const response = await handler(request);
      report.protocolResponses.push({ status: response.status, url: request.url });
      return response;
    });

    async function runScenario(name, html, expectedError, cancelDuringLoad = false) {
      const details = {
        name,
        expectedError,
        error: null,
        loadCalls: 0,
        readyCalls: 0,
        printCalls: 0,
        disposeCalls: 0,
        navigationStarted: false,
        windowClosed: false,
        pdfBytes: null,
      };
      const controller = new AbortController();
      let owned;
      const createHost = () => {
        const host = createElectronManuscriptPrintHost(options => {
          const window = new BrowserWindow(options);
          const closed = new Promise(resolve => window.once("closed", resolve));
          owned = { window, closed };
          ownedWindows.push(owned);
          report.windowsCreated++;
          window.once("closed", () => { report.windowsClosed++; });
          window.webContents.on("did-fail-load", (_event, code, description, url, mainFrame) => report.loadFailures.push({ code, description, url, mainFrame }));
          window.webContents.on("render-process-gone", (_event, details) => report.rendererFailures.push(details));
          return window;
        }, printSession);
        return {
          async load(value) {
            details.loadCalls++;
            if (!cancelDuringLoad) return host.load(value);
            const navigationStarted = new Promise((resolve, reject) => {
              const timer = setTimeout(() => reject(Error("navigation_start_timeout")), 8000);
              owned.window.webContents.once("did-start-loading", () => {
                clearTimeout(timer);
                details.navigationStarted = true;
                resolve();
              });
            });
            const loading = host.load(value);
            await navigationStarted;
            if (loading && typeof loading.catch === "function") loading.catch(() => {});
            controller.abort();
            return loading;
          },
          async ready() { details.readyCalls++; return host.ready(); },
          async print() { details.printCalls++; return host.print(); },
          dispose() { details.disposeCalls++; host.dispose(); },
        };
      };

      try {
        const bytes = await printFrozenManuscriptPdf(html, controller.signal, createHost, 15_000);
        details.pdfBytes = bytes.byteLength;
        if (name === "valid-text") {
          fs.writeFileSync(pdfPath, Buffer.from(bytes));
          details.pdfSha256 = sha256(bytes);
        }
      } catch (error) {
        details.error = error instanceof Error ? error.message : String(error);
      }
      if (!owned) throw Error(name + ": print host did not create its owned window");
      const closed = await withTimeout(owned.closed.then(() => true), 8000).catch(() => false);
      details.windowClosed = closed;
      if (!closed) throw Error(name + ": owned print window remained open after dispose");
      if (details.error !== expectedError) {
        throw Error(name + ": expected " + String(expectedError) + " but received " + String(details.error));
      }
      if (details.disposeCalls !== 1) throw Error(name + ": expected exactly one dispose call");
      if (cancelDuringLoad && (!details.navigationStarted || details.readyCalls !== 0 || details.printCalls !== 0)) {
        throw Error(name + ": cancellation did not stop the pipeline during navigation before readiness/print");
      }
      if (expectedError && details.pdfBytes !== null) throw Error(name + ": failed resource produced PDF bytes");
      report.scenarios.push(details);
    }

    await runScenario(
      "valid-text",
      "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><style>body{font:12pt 'Times New Roman',SimSun,serif}</style></head><body>PDF_PIPELINE_SMOKE_TEXT 中文研究与数值图形</body></html>",
      null,
    );
    await runScenario(
      "corrupt-data-png",
      "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"></head><body>PDF_PIPELINE_BAD_IMAGE<img src=\"data:image/png;base64,AAAA\"></body></html>",
      "pdf_image_decode_failed",
    );
    await runScenario(
      "external-image",
      "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"></head><body>PDF_PIPELINE_EXTERNAL_IMAGE<img src=\"https://example.invalid/blocked.png\"></body></html>",
      "pdf_resource_missing",
    );
    await runScenario(
      "cancel-during-load",
      "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"></head><body>PDF_PIPELINE_CANCEL_DURING_LOAD</body></html>",
      "export_cancelled",
      true,
    );

    report.windowsOpenAtEnd = BrowserWindow.getAllWindows().length;
    if (report.windowsCreated !== report.windowsClosed || report.windowsOpenAtEnd !== 0) {
      throw Error("owned print windows did not all close: " + JSON.stringify({ created: report.windowsCreated, closed: report.windowsClosed, open: report.windowsOpenAtEnd }));
    }
    if (!fs.existsSync(pdfPath) || fs.statSync(pdfPath).size < 20) throw Error("valid PDF output was not retained");
    report.status = "complete";
  } catch (error) {
    report.error = error instanceof Error ? error.stack : String(error);
    report.windowsOpenAtEnd = BrowserWindow.getAllWindows().length;
  } finally {
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
    app.exit(report.status === "complete" ? 0 : 1);
  }
});
`;
await writeFile(mainPath, mainSource, "utf8");
await writeFile(join(area, "package.json"), JSON.stringify({
  name: "sestina-manuscript-pdf-pipeline-smoke",
  version: "1.0.0",
  private: true,
  main: "main.cjs",
}), "utf8");

const electronPath = requireDesktop("electron");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electronPath, [area, `--user-data-dir=${profile}`], {
  cwd: root,
  windowsHide: true,
  env,
  stdio: ["ignore", "pipe", "pipe"],
});
const electronPid = child.pid;
const electronSpawnedAt = new Date().toISOString();
let stdout = "";
let stderr = "";
child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
const timeout = setTimeout(() => child.kill(), 90_000);
const [exitCode, signal] = await once(child, "close");
clearTimeout(timeout);
const report = JSON.parse(await readFile(reportPath, "utf8"));
report.electronExitCode = exitCode;
report.electronSignal = signal;
report.electronPid = electronPid;
report.electronParentPid = process.pid;
report.electronSpawnedAt = electronSpawnedAt;
report.pdfPath = pdfPath;
report.pdfBytes = await readFile(pdfPath).then(bytes => bytes.length, () => 0);
report.pdfSha256 = report.pdfBytes ? createHash("sha256").update(await readFile(pdfPath)).digest("hex") : null;
report.area = area;
report.stdoutTail = stdout.slice(-4000);
report.stderrTail = stderr.slice(-12000);
await writeFile(reportPath, JSON.stringify(report, null, 2), "utf8");
assert.equal(exitCode, 0, `Isolated Electron PDF smoke exited ${exitCode} (${signal}).\n${stderr}\n${stdout}`);
assert.equal(report.status, "complete", JSON.stringify(report, null, 2));
assert.equal(report.pdfBytes > 20, true);
assert.equal(report.windowsCreated, 4);
assert.equal(report.windowsClosed, 4);
assert.equal(report.windowsOpenAtEnd, 0);
process.stdout.write(`${reportPath}\n`);
