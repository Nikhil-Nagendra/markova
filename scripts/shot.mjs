// Design preview: screenshots of the dev server in headless Chromium.
// Usage: CHROME=/path/to/chromium node scripts/shot.mjs <url> <out.png> [width] [height] [js-to-run-before]
import { spawn } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [url, out, w = "1280", h = "840", pre = ""] = process.argv.slice(2);
const chrome = process.env.CHROME;
if (!chrome || !url || !out) {
  console.error("Set CHROME and pass <url> <out.png>");
  process.exit(1);
}
const port = 9300 + Math.floor(Math.random() * 500);
const proc = spawn(chrome, [
  "--headless=new",
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "pl-shot-"))}`,
  `--window-size=${w},${h}`,
  "--hide-scrollbars",
  "--use-mock-keychain",
  "--force-device-scale-factor=2",
  "about:blank",
], { detached: true, stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 150 && !target; i++) {
  await sleep(200);
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    target = list.find((t) => t.type === "page");
    if (!target && i > 10) target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
  } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
const logs = [];
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  } else if (msg.method === "Runtime.consoleAPICalled" || msg.method === "Runtime.exceptionThrown") {
    logs.push(JSON.stringify(msg.params).slice(0, 400));
  }
};
const send = (method, params = {}) =>
  new Promise((r) => {
    const i = ++id;
    pending.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: +w, height: +h, deviceScaleFactor: 2, mobile: false });
if (process.env.INIT) await send("Page.addScriptToEvaluateOnNewDocument", { source: process.env.INIT });
await send("Page.navigate", { url });
await sleep(2500);
if (pre) {
  const res = await send("Runtime.evaluate", { expression: pre, awaitPromise: true });
  if (res.result?.exceptionDetails) logs.push("pre: " + JSON.stringify(res.result.exceptionDetails).slice(0, 400));
  await sleep(1500);
}
if (process.env.EVAL_OUT) {
  const res = await send("Runtime.evaluate", { expression: process.env.EVAL_JS, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) logs.push("eval: " + JSON.stringify(res.result.exceptionDetails).slice(0, 800));
  writeFileSync(process.env.EVAL_OUT, String(res.result?.result?.value ?? ""));
}
const shot = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(out, Buffer.from(shot.result.data, "base64"));
if (logs.length) console.log(logs.join("\n"));
ws.close();
try { process.kill(-proc.pid, "SIGKILL"); } catch { proc.kill("SIGKILL"); }
process.exit(0);
