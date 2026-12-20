/** Widget 冒烟测试：粘贴 → 预览 → 改名 → 导出菜单。 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BASE = process.argv[2] ?? "http://127.0.0.1:8931";
const PORT = 9334;
const CHROME = process.env.CHROME_PATH ?? (process.platform === "win32" ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" : "chromium");
const PROFILE = path.join(os.tmpdir(), `regtab-widget-${Date.now()}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run",
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
  `${BASE}/widget/index.html`,
], { stdio: "ignore" });

async function target() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === "page" && t.url.includes("/widget/"));
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch { /* not ready */ }
    await sleep(500);
  }
  throw new Error("找不到 widget target");
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    let id = 1;
    ws.addEventListener("open", () => resolve({
      send(method, params = {}) {
        const mid = id++;
        ws.send(JSON.stringify({ id: mid, method, params }));
        return new Promise((res, rej) => {
          pending.set(mid, { res, rej });
          setTimeout(() => { if (pending.delete(mid)) rej(new Error(`timeout ${method}`)); }, 30000);
        });
      },
      close() { ws.close(); },
    }));
    ws.addEventListener("message", (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id);
        pending.delete(m.id);
        m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      }
    });
    ws.addEventListener("error", () => reject(new Error("ws error")));
  });
}

async function evaluate(cdp, expression) {
  const out = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? "page error");
  return out.result.value;
}

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
}

try {
  const cdp = await connect(await target());
  await cdp.send("Runtime.enable");
  await sleep(1200);

  // 1. 初始状态：导出禁用
  check("初始导出按钮禁用", await evaluate(cdp, `document.querySelector('#widget-export-toggle').disabled`));

  // 2. 粘贴 Stata 样本
  const sample = await (await fetch(`${BASE}/samples/01-ols-basic.log`)).text();
  await evaluate(cdp, `(() => {
    const ta = document.querySelector('#widget-input');
    ta.value = ${JSON.stringify(sample)};
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(1500);

  const afterPaste = await evaluate(cdp, `JSON.stringify({
    status: document.querySelector('#widget-status').textContent,
    tone: document.querySelector('#widget-status').dataset.tone || '',
    rows: document.querySelectorAll('#widget-preview tbody tr').length,
    disabled: document.querySelector('#widget-export-toggle').disabled,
    note: document.querySelector('#widget-preview .table-note')?.textContent ?? '',
  })`);
  const p = JSON.parse(afterPaste);
  check("粘贴后生成表格行", p.rows > 0, `rows=${p.rows}`);
  check("粘贴后状态为 ok", p.tone === "ok", p.status);
  check("粘贴后导出可用", p.disabled === false);
  check("渲染出表注", Boolean(p.note), p.note.slice(0, 60));

  // 3. 点变量名 → 出现可编辑输入
  const rename = await evaluate(cdp, `(() => {
    const cell = document.querySelector('#widget-preview tbody tr td:first-child');
    const btn = cell?.querySelector('button') ?? cell;
    btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const editing = document.querySelector('[data-preview-editing]');
    const input = document.querySelector('input');
    return JSON.stringify({
      editing: Boolean(editing),
      input: Boolean(input),
      focused: document.activeElement?.tagName ?? '',
    });
  })()`);
  const rn = JSON.parse(rename);
  check("点击变量名进入编辑态", rn.editing && rn.input, rename);

  // 4. 导出菜单
  const menu = await evaluate(cdp, `(() => {
    document.querySelector('#widget-export-toggle').click();
    const items = [...document.querySelectorAll('#widget-export-menu button[data-format]')];
    return JSON.stringify({ hidden: document.querySelector('#widget-export-menu').hidden,
      formats: items.map(i => i.dataset.format) });
  })()`);
  const m = JSON.parse(menu);
  check("导出菜单可展开", m.hidden === false);
  check("四种导出格式齐全", ["docx", "png", "latex", "markdown"].every((f) => m.formats.includes(f)), m.formats.join(","));

  // 5. 阻断样本：不可导出
  await evaluate(cdp, `(() => {
    const ta = document.querySelector('#widget-input');
    ta.value = 'not a regression table at all';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(1200);
  const blocked = await evaluate(cdp, `JSON.stringify({
    disabled: document.querySelector('#widget-export-toggle').disabled,
    tone: document.querySelector('#widget-status').dataset.tone || '',
    status: document.querySelector('#widget-status').textContent,
  })`);
  const b = JSON.parse(blocked);
  check("无法识别时禁用导出", b.disabled === true);
  check("无法识别时给出错误提示", b.tone === "error", b.status);

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? "  — " + r.detail : ""}`);
  console.log(`\n共 ${results.length} 项：通过 ${results.length - failed.length}，失败 ${failed.length}`);
  if (failed.length) process.exitCode = 1;

  await cdp.close();
} catch (err) {
  console.error("冒烟测试异常:", err.message);
  process.exitCode = 1;
} finally {
  chrome.kill();
  await sleep(600);
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch { /* ignore */ }
}