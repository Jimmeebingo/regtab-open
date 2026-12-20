/**
 * 无头测试运行器：启动 Chrome，通过 CDP 等待 tests/run-tests.html 跑完，取回结果。
 * 用法：node tools/run-tests-headless.mjs [baseUrl]
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BASE = process.argv[2] ?? "http://127.0.0.1:8931";
const PAGE = `${BASE}/tests/run-tests.html`;
const PORT = 9333;
const CHROME = process.env.CHROME_PATH ?? (process.platform === "win32" ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" : "chromium");
const PROFILE = path.join(os.tmpdir(), `regtab-cdp-${Date.now()}`);

const chrome = spawn(CHROME, [
  "--headless=new",
  "--disable-gpu",
  "--no-sandbox",
  "--no-first-run",
  "--disable-extensions",
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${PROFILE}`,
  PAGE,
], { stdio: "ignore", detached: false });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findTarget() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page" && t.url.includes("run-tests"));
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      /* chrome 还没起来 */
    }
    await sleep(500);
  }
  throw new Error("找不到测试页 target");
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    let nextId = 1;
    ws.addEventListener("open", () => {
      resolve({
        send(method, params = {}) {
          const id = nextId++;
          ws.send(JSON.stringify({ id, method, params }));
          return new Promise((res, rej) => {
            pending.set(id, { res, rej });
            setTimeout(() => {
              if (pending.has(id)) {
                pending.delete(id);
                rej(new Error(`CDP 超时: ${method}`));
              }
            }, 30000);
          });
        },
        close() { ws.close(); },
      });
    });
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(JSON.stringify(msg.error)));
        else res(msg.result);
      }
    });
    ws.addEventListener("error", () => reject(new Error("WS 连接失败")));
  });
}

async function evaluate(cdp, expression) {
  const out = await cdp.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (out.exceptionDetails) {
    throw new Error(out.exceptionDetails.exception?.description ?? "页面内异常");
  }
  return out.result.value;
}

try {
  const wsUrl = await findTarget();
  const cdp = await connect(wsUrl);
  await cdp.send("Runtime.enable");

  // 等 #summary 不再显示「运行中」
  let summary = "";
  for (let i = 0; i < 240; i += 1) {
    summary = await evaluate(cdp, `document.getElementById('summary')?.textContent ?? ''`);
    if (summary && !summary.includes("运行中")) break;
    await sleep(500);
  }

  const detail = await evaluate(cdp, `(() => {
    const rows = [...document.querySelectorAll('#results tbody tr')];
    const failed = rows.filter(r => r.className.includes('failed'));
    return JSON.stringify({
      summary: document.getElementById('summary')?.textContent ?? '',
      total: rows.length,
      failed: failed.length,
      failedRows: failed.slice(0, 12).map(r => r.textContent.replace(/\\s+/g, ' ').trim().slice(0, 220)),
      global: typeof window.regTabTestResults === 'undefined' ? null
              : { total: window.regTabTestResults.total,
                  passed: window.regTabTestResults.passed,
                  failed: window.regTabTestResults.failed },
    });
  })()`);

  console.log(detail);
  const result = JSON.parse(detail);
  if (!result.total || result.failed || !result.global || result.global.failed) process.exitCode = 1;
  cdp.close();
} catch (err) {
  console.error("运行失败:", err.message);
  process.exitCode = 1;
} finally {
  chrome.kill();
  await sleep(800);
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch { /* ignore */ }
}