/**
 * RegTab 速贴板（widget）：粘贴 → 预览 → 导出。
 * 复用 src/ 的解析、格式化、预览与导出模块，不改动主站任何逻辑。
 */
import { detectSource } from '../src/detect.js';
import { parseStata } from '../src/stata.js';
import { parseStatsmodels } from '../src/statsmodels.js';
import { parseRsummary } from '../src/r-summary.js';
import { DEFAULT_FIELDS, buildFormattedTable } from '../src/format.js';
import { hasBlockingDiagnostics } from '../src/model.js';
import { renderPreview } from '../src/preview.js';
import { createTableInteraction } from '../src/table-interaction.js';
import { downloadWord } from '../src/export-docx.js';
import { downloadPng } from '../src/export-image.js';
import { buildLatex, buildMarkdown } from '../src/export-text.js';

const PARSERS = {
  'stata-regress': parseStata,
  'python-statsmodels': parseStatsmodels,
  'r-summary-lm': parseRsummary,
};

const elements = {
  input: document.querySelector('#widget-input'),
  status: document.querySelector('#widget-status'),
  preview: document.querySelector('#widget-preview'),
  exportToggle: document.querySelector('#widget-export-toggle'),
  exportMenu: document.querySelector('#widget-export-menu'),
  clipboard: document.querySelector('#widget-clipboard'),
  close: document.querySelector('#widget-close'),
};

let model = null;
let tableData = null;
let clipboardEnabled = false;

const interaction = createTableInteraction(elements.preview, {
  readName: (id) => model?.terms.find((term) => term.id === id)?.displayName,
  writeName(id, value) {
    const term = model?.terms.find((item) => item.id === id);
    if (!term) return value;
    term.displayName = value;
    refreshTable();
    return tableData?.rows.find((row) => row.id === id)?.displayName ?? value;
  },
});

function setStatus(text, tone = '') {
  elements.status.textContent = text;
  if (tone) elements.status.dataset.tone = tone;
  else delete elements.status.dataset.tone;
}

function setExportEnabled(enabled) {
  elements.exportToggle.disabled = !enabled;
  if (!enabled) closeMenu();
}

function closeMenu() {
  elements.exportMenu.hidden = true;
  elements.exportToggle.setAttribute('aria-expanded', 'false');
}

function refreshTable() {
  if (!tableData) return;
  renderPreview(elements.preview, tableData, () => {}, interaction);
}

function reset(message = '等待粘贴。') {
  model = null;
  tableData = null;
  elements.preview.replaceChildren(Object.assign(document.createElement('p'), {
    className: 'widget-empty',
    textContent: '粘贴输出后自动生成三线表。点击变量名可改名。',
  }));
  setExportEnabled(false);
  setStatus(message);
}

function parse(text) {
  const source = detectSource(text);
  if (!source.supported) {
    reset('未识别到支持的输出格式（Stata / statsmodels / R summary）。');
    elements.status.dataset.tone = 'error';
    return;
  }
  const parser = PARSERS[source.id];
  if (!parser) {
    reset(`暂不支持的来源：${source.label}`);
    return;
  }

  try {
    model = parser(text);
  } catch (error) {
    reset(`解析失败：${error.message}`);
    elements.status.dataset.tone = 'error';
    return;
  }

  if (hasBlockingDiagnostics(model)) {
    tableData = null;
    elements.preview.replaceChildren(Object.assign(document.createElement('p'), {
      className: 'widget-empty',
      textContent: '这次输入存在阻断级问题，不能导出。请检查原文是否完整。',
    }));
    setExportEnabled(false);
    const first = model.diagnostics?.find((item) => item.severity === 'error');
    setStatus(`已阻断：${first?.message ?? '原文存在无法确认的结构'}`, 'error');
    return;
  }

  tableData = buildFormattedTable(model, {
    fields: DEFAULT_FIELDS,
    decimals: 3,
    showSignificanceStars: false,
    showAutoNote: false,
  });
  // 速贴板没有表注输入框，给一条中性说明，保证预览/导出/图片三处口径一致
  if (!tableData.note) {
    tableData.note = '注：数字取自原文显示值；导出前请对照原始输出核对。';
  }
  refreshTable();
  setExportEnabled(tableData.rows.length > 0);
  setStatus(
    `${source.label} · ${tableData.rows.length} 个系数项 · ${tableData.statistics.length} 项统计信息`,
    'ok',
  );
}

let timer = 0;
elements.input.addEventListener('input', () => {
  window.clearTimeout(timer);
  const text = elements.input.value.trim();
  if (!text) {
    reset();
    return;
  }
  timer = window.setTimeout(() => parse(elements.input.value), 220);
});

elements.exportToggle.addEventListener('click', () => {
  if (elements.exportToggle.disabled) return;
  const open = elements.exportMenu.hidden;
  elements.exportMenu.hidden = !open;
  elements.exportToggle.setAttribute('aria-expanded', String(open));
});

document.addEventListener('click', (event) => {
  if (!elements.exportMenu.hidden && !event.target.closest('.widget-export')) closeMenu();
});

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    setStatus(`${label} 已复制到剪贴板。`, 'ok');
  } catch {
    setStatus(`${label} 复制失败，请检查浏览器权限。`, 'error');
  }
}

elements.exportMenu.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-format]');
  if (!button || !tableData) return;
  const format = button.dataset.format;
  closeMenu();
  try {
    if (format === 'docx') {
      await downloadWord(tableData);
      setStatus('Word 文件已生成，请打开核对。', 'ok');
    } else if (format === 'png') {
      await downloadPng(tableData);
      setStatus('PNG 图片已生成（3 倍分辨率）。', 'ok');
    } else if (format === 'latex') {
      await copyText(buildLatex(tableData), 'LaTeX');
    } else if (format === 'markdown') {
      await copyText(buildMarkdown(tableData), 'Markdown');
    }
  } catch (error) {
    setStatus(`导出失败：${error.message}`, 'error');
  }
});

elements.clipboard.addEventListener('click', async () => {
  clipboardEnabled = !clipboardEnabled;
  elements.clipboard.setAttribute('aria-pressed', String(clipboardEnabled));
  setStatus(clipboardEnabled ? '读剪贴板已开启：每次聚焦输入框时会读取。' : '读剪贴板已关闭。');
  if (clipboardEnabled) await pullClipboard();
});

async function pullClipboard() {
  if (!clipboardEnabled) return;
  try {
    const text = await navigator.clipboard.readText();
    if (text && text.trim()) {
      elements.input.value = text;
      parse(text);
    }
  } catch {
    setStatus('读取剪贴板被拒绝，请手动粘贴。', 'warn');
  }
}

elements.input.addEventListener('focus', () => {
  if (clipboardEnabled && !elements.input.value.trim()) pullClipboard();
});

async function hideWidget() {
  const tauri = globalThis.__TAURI__;
  const current = tauri?.window?.getCurrentWindow?.();
  if (current?.hide) {
    await current.hide();
    return true;
  }
  // 浏览器里没有可隐藏的窗口，退化为关闭（多数浏览器会忽略）
  try { window.close(); } catch { /* ignore */ }
  return false;
}

elements.close.addEventListener('click', () => { void hideWidget(); });

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && globalThis.__TAURI__) {
    event.preventDefault();
    void hideWidget();
  }
});

reset();