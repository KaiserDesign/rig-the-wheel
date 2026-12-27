// The hidden browser the page tests share: opens it, and gives each person their own tab.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { WebSocket } from "ws";

if (!/^https?:\/\//.test(process.argv[2] || "")) { console.error("Say which copy to test, for example http://127.0.0.1:8795. The test makes accounts and wheels there."); process.exit(1); }
const port = new URL(process.argv[2]).port;
const exe = [process.env.BROWSER, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(p => p && existsSync(p));
assert.ok(exe, "No Edge or Chrome found. Set BROWSER to its path.");
const dir = mkdtempSync(join(tmpdir(), "wheel-page-"));
// Edge would otherwise sign itself in to the Windows account and copy that person's browser data into the test's folder.
const alone = ["--disable-sync", "--disable-features=msImplicitSignin", "--allow-browser-signin=false", "--disable-extensions"];
const browser = spawn(exe, [...alone, "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--mute-audio", "about:blank"], { stdio: "ignore" });
export const wait = (ms) => new Promise(r => setTimeout(r, ms));
let ok = 0;
export const pass = (what) => { ok++; console.log("ok  " + what); };

// The browser writes its own address into its folder once it is up.
let address;
for (let i = 0; !address && i < 60; i++) { await wait(200); try { const [p, path] = readFileSync(join(dir, "DevToolsActivePort"), "utf8").split("\n"); if (path) address = `ws://127.0.0.1:${p}${path}`; } catch {} }
if (!address) { browser.kill(); throw new Error("The browser didn't start."); }
const cdp = new WebSocket(address), open = new Map();
export const errors = [];
await new Promise(r => cdp.on("open", r));
let n = 0;
cdp.on("message", (d) => {
  const m = JSON.parse(d);
  if (m.id) { const [yes, no] = open.get(m.id); open.delete(m.id); m.error ? no(new Error(m.error.message)) : yes(m.result); }
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
const tell = (method, params = {}, sessionId) => new Promise((yes, no) => { open.set(++n, [yes, no]); cdp.send(JSON.stringify({ id: n, method, params, sessionId })); });

export class Tab {
  static async at(host, width) {
    const t = new Tab(), { targetId } = await tell("Target.createTarget", { url: "about:blank" });
    t.id = (await tell("Target.attachToTarget", { targetId, flatten: true })).sessionId; t.base = `http://${host}.localhost:${port}`;
    await tell("Runtime.enable", {}, t.id); await tell("Emulation.setFocusEmulationEnabled", { enabled: true }, t.id);      // or the browser stops drawing the page after a while
    await tell("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false }, t.id);
    return t;
  }
  go(path) { return tell("Page.navigate", { url: this.base + path }, this.id).then(() => wait(1200)); }
  async run(js) {
    const r = await tell("Runtime.evaluate", { expression: `(async () => { const seen = (e) => e.checkVisibility() && !e.closest("[hidden]"); const button = (t) => [...(document.querySelector("dialog[open]") || document).querySelectorAll("button")].find(b => seen(b) && b.textContent.trim().startsWith(t)); ${js} })()`, awaitPromise: true, returnByValue: true }, this.id);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || "script failed");
    return r.result.value;
  }
  async press(text) { assert.ok(await this.run(`const b = button(${JSON.stringify(text)}); if (!b || b.disabled) return false; b.click(); return true;`), `no working button "${text}" on ${this.base}`); await wait(500); }
  has(text) { return this.run(`return !!button(${JSON.stringify(text)});`); }
  // A real mouse: down at one place, up at another (or the same).
  async mouse(x, y, x2 = x, y2 = y) { const at = (type, x, y) => tell("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }, this.id); await at("mousePressed", x, y); if (x !== x2 || y !== y2) await at("mouseMoved", x2, y2); await at("mouseReleased", x2, y2); await wait(250); }
  says(text) { return this.run(`return document.body.innerText.includes(${JSON.stringify(text)});`); }
  async add(text, link) { await this.run(`const f = document.querySelector("form.compose"), l = f.querySelector("[name=link]"); f.querySelector("[name=text]").value = ${JSON.stringify(text)}; l.value = ${JSON.stringify(link || "")}; f.requestSubmit(); return 1;`); await wait(400); }
  front() { return tell("Page.bringToFront", {}, this.id).then(() => wait(150)); }      // a tab behind another one does not animate
  size(width) { return this.front().then(() => tell("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false }, this.id)).then(() => wait(300)); }      // in front, because a hidden tab is not told its new size
  fits() { return this.run("return document.documentElement.scrollWidth <= innerWidth;"); }
  // Waits for a button or a sentence, up to eight seconds. `place` looks at placeholders too.
  async until(text, place) { for (let i = 0; i < 40; i++) { if (await this.has(text) || await this.says(text) || (place && await this.run(`return !!document.querySelector('[placeholder=${JSON.stringify(text)}]');`))) return; await wait(200); } assert.fail(`never saw "${text}" on ${this.base}`); }
  async type(o, first) { await first?.(); await this.run(`const d = document.querySelector("dialog"); for (const [k, v] of Object.entries(${JSON.stringify(o)})) d.querySelector("[name=" + k + "]").value = v; d.querySelector("form").requestSubmit(); return 1;`); await wait(300); }
  post(path, body) { return this.run(`return fetch("/api/${path}", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify(body))} }).then(r => r.json());`); }
  get(path) { return this.run(`return fetch("/api/${path}").then(r => r.json());`); }
  async shot(name) { if (process.env.SHOTS) await this.front(); if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, name + ".png"), Buffer.from((await tell("Page.captureScreenshot", {}, this.id)).data, "base64")); }
}
export async function finish() {
  if (!process.exitCode) console.log(`\n${ok} checks passed`);
  const gone = new Promise(r => browser.once("exit", r));
  await Promise.race([tell("Browser.close").catch(() => {}), wait(2000)]); cdp.terminate();
  await Promise.race([gone, wait(5000).then(() => browser.kill())]);
  let signedIn = false; try { signedIn = /"account_info":\[\{/.test(readFileSync(join(dir, "Default", "Preferences"), "utf8")); } catch {}
  if (signedIn) { console.error("FAILED: the test browser signed in to someone's account."); process.exitCode = 1; }
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { console.error("FAILED: the test browser's folder is still there: " + dir); process.exitCode = 1; }
  process.exit();
}
