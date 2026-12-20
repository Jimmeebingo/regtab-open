import { detectSource } from './detect.js';
import { downloadWord } from './export-docx.js';
import { downloadPng, renderTableCanvas } from './export-image.js';
import { buildLatex, buildMarkdown } from './export-text.js';
import { DEFAULT_FIELDS, buildFormattedTable } from './format.js';
import { hasBlockingDiagnostics, MAX_INPUT_BYTES, normalizeSourceText } from './model.js';
import { addHistoryRecord, clearHistoryRecords, findHistoryRecord, removeHistoryRecord } from './history.js';
import { renderHistoryView } from './history-view.js';
import { placeIndicator, switchView } from './nav.js';
import { createParseAnimation } from './parse-animation.js';
import { runParseFlow } from './parse-flow.js';
import { createImagePreviewDialog, renderPreview } from './preview.js';
import { sourceValueRange } from './source-location.js';
import { createTableInteraction } from './table-interaction.js';
import { PYTHON_SAMPLE, R_SAMPLE, STATA_SAMPLE } from './sample.js';
import { parseRsummary } from './r-summary.js';
import { parseStata } from './stata.js';
import { parseStatsmodels } from './statsmodels.js';
import { initTheme, toggleTheme } from './theme.js';
import { clearToast, initToast, showToast } from './toast.js';
import { canAnimate, initAmbience, initEditor, initFaqIndex, initGuideReveal, renderGuideExample, showCopied } from './ui.js';

const elements = {
  input: document.querySelector('#source-input'),
  sourceEmpty: document.querySelector('#source-empty'),
  viewExamples: document.querySelector('#view-examples-button'),
  exampleDialog: document.querySelector('#example-dialog'),
  exampleTabs: [...document.querySelectorAll('[data-example-source]')],
  examplePanel: document.querySelector('#example-panel'),
  exampleTitle: document.querySelector('#example-title'),
  exampleCounter: document.querySelector('#example-counter'),
  exampleText: document.querySelector('#example-text'),
  examplePrev: document.querySelector('#example-prev'),
  exampleNext: document.querySelector('#example-next'),
  clearInput: document.querySelector('#clear-input-button'),
  parse: document.querySelector('#parse-button'),
  export: document.querySelector('#export-button'),
  exportImage: document.querySelector('#export-image-button'),
  exportLatex: document.querySelector('#export-latex-button'),
  exportMarkdown: document.querySelector('#export-markdown-button'),
  detected: document.querySelector('#detected-source'),
  editorLabel: document.querySelector('#editor-source-label'),
  diagnostics: document.querySelector('#diagnostics'),
  preview: document.querySelector('#table-preview'),
  status: document.querySelector('#status'),
  title: document.querySelector('#table-title'),
  decimals: document.querySelector('#decimal-places'),
  fieldInputs: [...document.querySelectorAll('[data-table-field]')],
  fieldAvailability: document.querySelector('#field-availability'),
  border: document.querySelector('#table-border'),
  strictMode: document.querySelector('#significance-strict'),
  showStars: document.querySelector('#show-significance-stars'),
  showAutoNote: document.querySelector('#show-auto-note'),
  note: document.querySelector('#table-note'),
  sourceLine: document.querySelector('#source-line-output'),
  pngPreview: document.querySelector('#png-preview-details'),
  pngPreviewBody: document.querySelector('#png-preview-body'),
  emptyPreview: document.querySelector('#table-empty-template'),
  pngPreviewCanvas: document.querySelector('#png-preview-canvas'),
  pngDialog: document.querySelector('#png-preview-dialog'),
  pngDialogTitle: document.querySelector('#png-preview-dialog-title'),
  pngDialogCanvas: document.querySelector('#png-preview-dialog-canvas'),
  themeToggle: document.querySelector('#theme-toggle'),
};

let model = null;
let parseFailed = false;
let parseRunning = false;
let sourceRevision = 0;
let dropRequest = 0;
let exampleIndex = 0;
let fieldPreferences = { ...DEFAULT_FIELDS };
const editor = initEditor(elements.input);
const tableInteraction = createTableInteraction(elements.preview, {
  readName: (id) => model?.terms.find((term) => term.id === id)?.displayName,
  writeName(id, value) {
    const term = model?.terms.find((item) => item.id === id);
    if (!term) return value;
    term.displayName = value;
    schedulePngPreview();
    return currentTableData().rows.find((row) => row.id === id)?.displayName ?? value;
  },
});
const exportButtons = [elements.export, elements.exportImage, elements.exportLatex, elements.exportMarkdown];
const NO_FIELDS_MESSAGE = '请至少选择一个数据列或统计信息后再导出。';
const defaultFieldHelp = elements.fieldAvailability.textContent;
const examples = [
  { title: 'Stata · regress OLS', text: STATA_SAMPLE },
  { title: 'Python · statsmodels OLS', text: PYTHON_SAMPLE },
  { title: 'R · summary(lm)', text: R_SAMPLE },
];

function renderExample(index) {
  exampleIndex = (index + examples.length) % examples.length;
  const example = examples[exampleIndex];
  elements.exampleTitle.textContent = example.title;
  elements.exampleCounter.textContent = `${exampleIndex + 1} / ${examples.length}`;
  elements.exampleText.textContent = example.text;
  elements.exampleText.parentElement.scrollTop = 0;
  elements.exampleTabs.forEach((tab, tabIndex) => {
    const selected = tabIndex === exampleIndex;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected) elements.examplePanel.setAttribute('aria-labelledby', tab.id);
  });
}

function selectedFields() {
  return Object.fromEntries(elements.fieldInputs.map((input) => [input.dataset.tableField, input.checked]));
}

function setFieldSelection(fields = DEFAULT_FIELDS) {
  fieldPreferences = Object.fromEntries(Object.keys(DEFAULT_FIELDS).map((key) => [key, fields?.[key] ?? DEFAULT_FIELDS[key]]));
  elements.fieldInputs.forEach((input) => {
    input.checked = fieldPreferences[input.dataset.tableField];
  });
}

function syncSignificanceControls() {
  const disabled = !elements.showStars.checked;
  elements.strictMode.disabled = disabled;
  elements.strictMode.closest('.strict-option').classList.toggle('is-disabled', disabled);
}

function hasSelectedFields() {
  return elements.fieldInputs.some((input) => input.checked);
}

function hasValidModel() {
  return Boolean(model?.terms.length && !hasBlockingDiagnostics(model));
}

function exportsBlocked() {
  return parseRunning || parseFailed || !hasValidModel() || !hasSelectedFields();
}

function setStatus(message, kind = '') {
  elements.status.textContent = message;
  elements.status.dataset.kind = kind;
}

function currentTableData() {
  if (!model) return null;
  const displayNames = Object.fromEntries(model.terms.map((term) => [term.id, term.displayName]));
  return buildFormattedTable(model, {
    title: elements.title.value,
    decimals: Number(elements.decimals.value),
    note: elements.note.value,
    displayNames,
    fields: selectedFields(),
    border: elements.border.value,
    significanceMode: elements.strictMode.checked ? 'strict' : 'printed',
    showSignificanceStars: elements.showStars.checked,
    showAutoNote: elements.showAutoNote.checked,
  });
}

function locateSource(lineNumber, location) {
  if (!model) return;
  elements.sourceLine.textContent = `原文第 ${lineNumber} 行：${model.sourceLines[lineNumber - 1] ?? ''}`;
  if (elements.input.value !== model.sourceText) return;
  const start = model.sourceLines.slice(0, lineNumber - 1).reduce((sum, line) => sum + line.length + 1, 0);
  const line = model.sourceLines[lineNumber - 1] ?? '';
  const range = sourceValueRange(model, lineNumber, location);
  const selection = { start: start + (range?.start ?? 0), end: start + (range?.end ?? line.length) };
  elements.input.focus({ preventScroll: true });
  elements.input.setSelectionRange(selection.start, selection.end);
  elements.input.scrollIntoView({ block: 'nearest', behavior: canAnimate() ? 'smooth' : 'instant' });
  editor.highlightLine(lineNumber, line, range, selection);
}

function isPrintedValueBoundary(diagnostic) {
  if (diagnostic.code !== 'UNCERTAIN_SIGNIFICANCE' || !diagnostic.field) return false;
  const term = model?.terms.find((item) => item.id === diagnostic.field);
  return term?.pValue.operator === '=';
}

function renderDiagnostics() {
  elements.diagnostics.replaceChildren();
  if (!model) return;
  const visible = model.diagnostics.filter((item) => {
    if (!elements.showStars.checked && item.code === 'UNCERTAIN_SIGNIFICANCE') return false;
    return elements.strictMode.checked || !isPrintedValueBoundary(item);
  });
  if (visible.length === 0) {
    const item = document.createElement('li');
    item.className = 'diagnostic info';
    item.textContent = '未发现结构或数字异常。';
    elements.diagnostics.append(item);
    return;
  }

  visible.forEach((diagnostic) => {
    const item = document.createElement('li');
    item.className = `diagnostic ${diagnostic.severity}`;
    const label = diagnostic.severity === 'error' ? '阻断' : diagnostic.severity === 'warning' ? '提醒' : '说明';
    item.textContent = `[${label}] ${diagnostic.message}`;
    if (diagnostic.sourceLines.length > 0) {
      const lines = document.createElement('span');
      lines.textContent = `（原文第 ${diagnostic.sourceLines.join('、')} 行）`;
      item.append(lines);
    }
    elements.diagnostics.append(item);
  });
}

const pngPreviewState = { timer: 0, token: 0 };

const pngDialog = createImagePreviewDialog({
  dialog: elements.pngDialog,
  content: elements.pngDialogCanvas,
  title: elements.pngDialogTitle,
});
elements.pngDialog.querySelector('.image-dialog-close').addEventListener('click', (event) => {
  event.preventDefault();
  pngDialog.close();
});

async function renderPngPreview() {
  if (exportsBlocked()) return;
  const data = currentTableData();
  const token = ++pngPreviewState.token;
  try {
    const { canvas } = await renderTableCanvas(data, { scale: 1 });
    if (token !== pngPreviewState.token) return;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `导出图片预览：${data.title}，${data.rows.length} 个系数项；最终以导出文件为准。`);
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'png-preview-trigger';
    trigger.title = '点击放大图片预览';
    trigger.setAttribute('aria-label', `放大图片预览：${data.title}，${data.rows.length} 个系数项`);
    trigger.append(canvas);
    trigger.addEventListener('click', () => {
      const current = currentTableData();
      pngDialog.open({
        titleText: current.title ? `图片预览：${current.title}` : '图片预览',
        render: async () => {
          const { canvas: large } = await renderTableCanvas(current, { scale: 2 });
          large.setAttribute('role', 'img');
          large.setAttribute('aria-label', `放大图片预览：${current.title}，${current.rows.length} 个系数项`);
          return large;
        },
      });
    });
    elements.pngPreviewCanvas.replaceChildren(trigger);
  } catch (error) {
    if (token !== pngPreviewState.token) return;
    const message = document.createElement('p');
    message.className = 'png-preview-note';
    message.textContent = `图片预览生成失败：${error.message}`;
    elements.pngPreviewCanvas.replaceChildren(message);
  }
}

function clearPngPreview() {
  window.clearTimeout(pngPreviewState.timer);
  pngPreviewState.token += 1;
  elements.pngPreviewBody.hidden = true;
  elements.pngPreviewCanvas.replaceChildren();
  pngDialog.close();
}

function schedulePngPreview() {
  if (exportsBlocked()) {
    clearPngPreview();
    return;
  }
  elements.pngPreviewBody.hidden = false;
  if (!elements.pngPreview.open) return;
  window.clearTimeout(pngPreviewState.timer);
  pngPreviewState.timer = window.setTimeout(renderPngPreview, 150);
}

function setExportDisabled(disabled) {
  exportButtons.forEach((button) => { button.disabled = disabled; });
}

function syncFieldAvailability() {
  const availableIds = new Set(model?.statistics.map((statistic) => statistic.id) ?? []);
  const availability = {
    r2: availableIds.has('r2'),
    adjR2: availableIds.has('adj_r2'),
    n: availableIds.has('n'),
  };
  const unavailableLabels = [];
  elements.fieldInputs.forEach((input) => {
    const key = input.dataset.tableField;
    if (!(key in availability)) return;
    input.disabled = Boolean(model && !availability[key]);
    input.checked = !input.disabled && fieldPreferences[key];
    if (input.disabled) {
      unavailableLabels.push(input.parentElement.textContent.trim());
    }
  });
  if (!model) {
    elements.fieldAvailability.textContent = defaultFieldHelp;
    return;
  }
  elements.fieldAvailability.textContent = unavailableLabels.length > 0
    ? `原文未提供 ${unavailableLabels.join('、')}，对应选项已停用；其余项目可按需勾选。`
    : '原文统计信息均可选择；取消不需要的项目即可同步更新预览和全部导出。';
}

function refreshPreview() {
  tableInteraction.reset();
  elements.preview.classList.remove('fade-in');
  void elements.preview.offsetWidth;
  elements.preview.classList.add('fade-in');
  if (!hasValidModel()) {
    elements.preview.replaceChildren(elements.emptyPreview.content.cloneNode(true));
  } else {
    renderPreview(elements.preview, currentTableData(), locateSource, tableInteraction);
  }
  renderDiagnostics();
  setExportDisabled(exportsBlocked());
  schedulePngPreview();
}

const animation = createParseAnimation(document.getElementById('parse-animation'));
function syncSourceControls() {
  const hasText = Boolean(elements.input.value.trim());
  elements.sourceEmpty.hidden = Boolean(elements.input.value);
  elements.input.setAttribute('aria-describedby', elements.sourceEmpty.hidden ? 'editor-limit' : 'source-empty editor-limit');
  elements.clearInput.disabled = !elements.input.value;
  elements.parse.disabled = parseRunning || !hasText;
  if (parseRunning) elements.parse.setAttribute('aria-busy', 'true');
  else elements.parse.removeAttribute('aria-busy');
  elements.parse.querySelector('span').textContent = parseRunning ? '正在解析…' : '解析并生成表格';
}

function invalidateSourceResult() {
  sourceRevision += 1;
  const hadModel = Boolean(model);
  model = null;
  parseRunning = false;
  parseFailed = false;
  syncSourceControls();
  const waiting = elements.input.value.trim() ? '已输入，等待解析' : undefined;
  animation.reset(waiting);
  elements.detected.dataset.state = 'idle';
  setSourceLabel('尚未解析');
  elements.sourceLine.textContent = '';
  setStatus('');
  clearToast();
  exportButtons.forEach((button) => button.classList.remove('is-copied'));
  if (hadModel) {
    syncFieldAvailability();
    refreshPreview();
  } else {
    clearPngPreview();
    setExportDisabled(true);
  }
}

function replaceSource(text) {
  elements.input.value = normalizeSourceText(text);
  editor.sync();
  invalidateSourceResult();
}

function requestParse() {
  if (parseRunning || !elements.input.value.trim()) return;
  if (model) invalidateSourceResult();
  runParseInput();
}

function captureHistoryRecord(outcome, detected, errors, warnings) {
  addHistoryRecord({
    sourceLabel: detected.label,
    title: elements.title.value,
    termCount: model.terms.length,
    statisticCount: model.statistics.length,
    warningsCount: warnings,
    elapsedMs: outcome.elapsedMs,
    resultOk: errors === 0,
    resultMessage: errors > 0 ? `发现 ${errors} 个阻断问题，已禁止导出。` : '',
    sourceText: model.sourceText,
    settings: {
      decimals: elements.decimals.value,
      note: elements.note.value,
      fields: selectedFields(),
      border: elements.border.value,
      strict: elements.strictMode.checked,
      showStars: elements.showStars.checked,
      showAutoNote: elements.showAutoNote.checked,
    },
    model,
  });
}

async function runParseInput() {
  const revision = ++sourceRevision;
  const text = normalizeSourceText(elements.input.value);
  parseRunning = true;
  parseFailed = false;
  syncSourceControls();
  elements.detected.dataset.state = 'running';
  setExportDisabled(true);
  setStatus('');
  animation.reset();
  animation.start();
  let detected = null;
  let nextModel = null;
  try {
    const outcome = await runParseFlow([
      { label: '读取回归输出', run: () => {
        if (revision !== sourceRevision) return;
        elements.input.value = text;
        editor.sync();
      } },
      { label: '识别统计软件与模型类型', run: () => {
        detected = detectSource(text);
        if (revision === sourceRevision) setSourceLabel(detected.label);
        return detected;
      } },
      { label: '提取回归系数与统计信息', run: () => { nextModel = detected.id === 'python-statsmodels' ? parseStatsmodels(text) : detected.id === 'r-summary-lm' ? parseRsummary(text) : parseStata(text); return nextModel; } },
      { label: '校验数据及显著性标记', run: () => nextModel.diagnostics.filter((item) => item.severity === 'error').length },
      { label: '生成标准学术三线表', run: () => {
        if (revision !== sourceRevision) return;
        model = nextModel;
        syncFieldAvailability();
        refreshPreview();
      } },
    ], { onStep: (index, state) => {
      if (revision === sourceRevision) animation.markStep(index, state);
    } });

    if (revision !== sourceRevision) return;
    if (outcome.ok) {
      const errors = outcome.results[3];
      const warnings = model.diagnostics.filter((item) => item.severity === 'warning').length;
      if (errors > 0) {
        const firstError = model.diagnostics.find((item) => item.severity === 'error');
        animation.fail({ failedStepIndex: 3, message: firstError ? firstError.message : '发现阻断问题' });
        elements.detected.dataset.state = 'failed';
        setStatus(`发现 ${errors} 个阻断问题，已禁止导出。`, 'error');
        captureHistoryRecord(outcome, detected, errors, warnings);
      } else {
        animation.finish({ elapsedMs: outcome.elapsedMs, terms: model.terms.length, statistics: model.statistics.length, warnings });
        elements.detected.dataset.state = 'done';
        if (!hasSelectedFields()) setStatus(NO_FIELDS_MESSAGE, 'error');
        captureHistoryRecord(outcome, detected, 0, warnings);
      }
    } else {
      animation.fail({ failedStepIndex: outcome.failedStepIndex, message: outcome.error.message });
      parseFailed = true;
      elements.detected.dataset.state = 'failed';
      setStatus(`解析失败：${outcome.error.message}`, 'error');
    }
  } finally {
    if (revision === sourceRevision) {
      parseRunning = false;
      syncSourceControls();
      setExportDisabled(exportsBlocked());
      schedulePngPreview();
      if (!viewPanels.history.hidden) refreshHistoryView();
    }
  }
}

function setSourceLabel(label) {
  elements.detected.textContent = `来源识别：${label}`;
  const software = label.startsWith('Stata') ? 'Stata' : label.startsWith('Python') ? 'Python statsmodels' : label.startsWith('R ') ? 'R' : '';
  elements.editorLabel.textContent = software ? `${software} 回归输出原文` : '回归输出原文';
}

elements.parse.addEventListener('click', requestParse);

elements.viewExamples.addEventListener('click', () => {
  renderExample(exampleIndex);
  elements.exampleDialog.showModal();
});

elements.exampleTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => renderExample(index));
});

elements.examplePrev.addEventListener('click', () => renderExample(exampleIndex - 1));
elements.exampleNext.addEventListener('click', () => renderExample(exampleIndex + 1));
elements.exampleDialog.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    renderExample(exampleIndex + (event.key === 'ArrowRight' ? 1 : -1));
  }
});

elements.clearInput.addEventListener('click', () => {
  setFieldSelection();
  elements.title.value = elements.title.defaultValue;
  elements.decimals.value = elements.decimals.defaultValue;
  elements.note.value = elements.note.defaultValue;
  elements.border.selectedIndex = 0;
  elements.strictMode.checked = elements.strictMode.defaultChecked;
  elements.showStars.checked = elements.showStars.defaultChecked;
  elements.showAutoNote.checked = elements.showAutoNote.defaultChecked;
  syncSignificanceControls();
  replaceSource('');
  elements.input.focus({ preventScroll: true });
});

const sourceEditor = elements.input.closest('.editor');
sourceEditor.addEventListener('dragover', (event) => {
  if (event.dataTransfer.types.includes('Files')) event.preventDefault();
});
sourceEditor.addEventListener('drop', async (event) => {
  const files = event.dataTransfer.files;
  if (!files.length) return;
  event.preventDefault();
  const request = ++dropRequest;
  const revision = sourceRevision;
  const file = files[0];
  if (files.length !== 1 || file.size > MAX_INPUT_BYTES) {
    setStatus('请拖入一份不超过 200 KB 的文本文件。', 'error');
    return;
  }
  try {
    const text = await file.text();
    if (request !== dropRequest || revision !== sourceRevision) return;
    if (!text.trim() || text.includes('\0')) {
      setStatus('文件没有可读取的纯文本，请检查文件内容。', 'error');
      return;
    }
    replaceSource(text);
    elements.input.focus({ preventScroll: true });
  } catch {
    if (request === dropRequest && revision === sourceRevision) setStatus('无法读取文本文件。', 'error');
  }
});

elements.export.addEventListener('click', async () => {
  if (exportsBlocked()) return;
  const revision = sourceRevision;
  elements.export.disabled = true;
  try {
    await downloadWord(currentTableData());
    if (revision !== sourceRevision) return;
    setStatus('Word 文件已生成。请打开文件核对表格、数字和表注。', 'success');
    showToast('Word 文件已生成', 'success');
  } catch (error) {
    if (revision === sourceRevision) setStatus(`Word 生成失败：${error.message}`, 'error');
  } finally {
    setExportDisabled(exportsBlocked());
  }
});

elements.exportImage.addEventListener('click', async () => {
  if (exportsBlocked()) return;
  const revision = sourceRevision;
  elements.exportImage.disabled = true;
  try {
    await downloadPng(currentTableData());
    if (revision !== sourceRevision) return;
    setStatus('PNG 图片已生成（3 倍分辨率），可直接插入实验报告或 PDF。请核对图片中的数字。', 'success');
    showToast('PNG 图片已生成', 'success');
  } catch (error) {
    if (revision === sourceRevision) setStatus(`图片生成失败：${error.message}`, 'error');
  } finally {
    setExportDisabled(exportsBlocked());
  }
});

function downloadText(text, filename, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

async function copyText(button, text, label, filename, mime) {
  const revision = sourceRevision;
  try {
    await navigator.clipboard.writeText(text);
    if (revision !== sourceRevision) return;
    showCopied(button);
    showToast(`${label}已复制到剪贴板。`);
  } catch {
    if (revision !== sourceRevision) return;
    const holder = document.createElement('textarea');
    holder.value = text;
    holder.setAttribute('readonly', '');
    holder.className = 'sr-only';
    document.body.append(holder);
    holder.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    } finally {
      holder.remove();
      button.focus({ preventScroll: true });
    }
    if (copied) {
      showCopied(button);
      setStatus(`${label}已复制到剪贴板。`, 'success');
    } else {
      downloadText(text, filename, mime);
      setStatus(`浏览器未授予剪贴板权限，已下载 ${filename}。`, 'success');
    }
  }
}

elements.exportLatex.addEventListener('click', () => {
  if (exportsBlocked()) return;
  copyText(elements.exportLatex, buildLatex(currentTableData()), 'LaTeX 代码', 'regtab-table.tex', 'text/x-tex');
});

elements.exportMarkdown.addEventListener('click', () => {
  if (exportsBlocked()) return;
  copyText(elements.exportMarkdown, buildMarkdown(currentTableData()), 'Markdown 表格', 'regtab-table.md', 'text/markdown');
});

[elements.title, elements.note].forEach((element) => element.addEventListener('input', refreshPreview));
elements.input.addEventListener('input', invalidateSourceResult);
elements.strictMode.addEventListener('change', refreshPreview);
elements.showStars.addEventListener('change', () => {
  syncSignificanceControls();
  refreshPreview();
});
elements.showAutoNote.addEventListener('change', refreshPreview);
elements.fieldInputs.forEach((input) => input.addEventListener('change', () => {
  fieldPreferences = selectedFields();
  refreshPreview();
  if (!hasSelectedFields()) {
    setStatus(NO_FIELDS_MESSAGE, 'error');
  } else if (elements.status.textContent === NO_FIELDS_MESSAGE) {
    setStatus('已更新表格内容，预览与全部导出同步生效。', 'success');
  }
}));
elements.border.addEventListener('change', refreshPreview);
elements.pngPreview.addEventListener('toggle', () => {
  if (!elements.pngPreview.open) return;
  window.clearTimeout(pngPreviewState.timer);
  renderPngPreview();
});
elements.decimals.addEventListener('change', () => {
  const value = Math.max(0, Math.min(6, Number(elements.decimals.value) || 0));
  elements.decimals.value = String(value);
  refreshPreview();
});

initTheme(document.documentElement);
initAmbience();
initGuideReveal();
initFaqIndex();
initToast(document.getElementById('toast'));

const viewPanels = {
  home: document.getElementById('view-home'),
  guide: document.getElementById('view-guide'),
  faq: document.getElementById('view-faq'),
  history: document.getElementById('view-history'),
};
const navItems = [...document.querySelectorAll('.nav-item')];
const navIndicator = document.querySelector('.nav-indicator');

const historyElements = {
  list: document.getElementById('history-list'),
  empty: document.getElementById('history-empty'),
  clear: document.getElementById('history-clear'),
  count: document.getElementById('history-count'),
  reopenCount: document.getElementById('history-reopen-count'),
  confirm: document.getElementById('history-confirm'),
};

function reopenHistoryRecord(id) {
  const record = findHistoryRecord(id);
  if (!record || !record.model) return;
  replaceSource(record.sourceText);
  elements.title.value = record.title;
  elements.decimals.value = record.settings.decimals;
  elements.note.value = record.settings.note;
  setFieldSelection(record.settings.fields);
  elements.border.value = record.settings.border;
  elements.strictMode.checked = record.settings.strict;
  elements.showStars.checked = record.settings.showStars ?? false;
  elements.showAutoNote.checked = record.settings.showAutoNote ?? false;
  syncSignificanceControls();
  parseFailed = false;
  model = record.model;
  syncFieldAvailability();
  setSourceLabel(record.sourceLabel);
  elements.detected.dataset.state = record.resultOk ? 'done' : 'failed';
  elements.sourceLine.textContent = '';
  navigateTo('home');
  refreshPreview();
  animation.reset();
  if (record.resultOk) {
    animation.finish({ elapsedMs: record.elapsedMs, terms: record.termCount, statistics: record.statisticCount, warnings: record.warningsCount });
    setStatus('已从历史记录恢复该次解析结果。', 'success');
  } else {
    animation.fail({ failedStepIndex: 3, message: record.resultMessage });
    setStatus(record.resultMessage, 'error');
  }
}

function refreshHistoryView() {
  renderHistoryView(historyElements.list, historyElements.empty, historyElements.clear, {
    onReopen: reopenHistoryRecord,
    onDelete: deleteHistoryCard,
    onClear: () => {
      historyElements.confirm.returnValue = '';
      historyElements.confirm.showModal();
    },
    count: historyElements.count,
    reopenCount: historyElements.reopenCount,
  });
}

async function deleteHistoryCard(id, card) {
  if (card.inert) return;
  const focusAfterDelete = card.contains(document.activeElement);
  card.inert = true;
  if (canAnimate()) {
    await card.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-2px)' }], {
      duration: 160,
      easing: 'ease-out',
      fill: 'forwards',
    }).finished.catch(() => {});
  }

  const oldCards = [...historyElements.list.children];
  const oldPositions = new Map(oldCards.map((item) => [item.dataset.recordId, item.getBoundingClientRect().top]));
  const nextId = (card.nextElementSibling ?? card.previousElementSibling)?.dataset.recordId;
  removeHistoryRecord(id);
  refreshHistoryView();

  const newCards = [...historyElements.list.children];
  if (canAnimate() && !viewPanels.history.hidden) {
    newCards.forEach((item) => {
      const oldTop = oldPositions.get(item.dataset.recordId);
      const distance = oldTop - item.getBoundingClientRect().top;
      if (distance) item.animate([{ translate: `0 ${distance}px` }, { translate: '0 0' }], { duration: 245, easing: 'ease-out' });
    });
  }
  if (focusAfterDelete && !viewPanels.history.hidden && document.activeElement === document.body) {
    const next = newCards.find((item) => item.dataset.recordId === nextId);
    (next?.querySelector('button') ?? navItems.find((item) => item.dataset.viewTarget === 'history')).focus();
  }
  showToast('已删除记录');
}

historyElements.confirm.addEventListener('close', () => {
  if (historyElements.confirm.returnValue !== 'clear') return;
  clearHistoryRecords();
  refreshHistoryView();
  navItems.find((item) => item.dataset.viewTarget === 'history').focus();
  showToast('已清空历史记录');
});

let activeView;
let guideReady = false;

function navigateTo(name) {
  if (name !== activeView) {
    if (name !== 'home') tableInteraction.reset();
    switchView(viewPanels, navItems, navIndicator, name);
    window.scrollTo({ top: 0, behavior: 'instant' });
    activeView = name;
  }
  if (name === 'home') schedulePngPreview();
  if (name === 'history') refreshHistoryView();
  if (name === 'guide' && !guideReady) {
    const example = parseStata(STATA_SAMPLE);
    const formatted = buildFormattedTable(example, {
      title: '回归结果',
      decimals: 3,
      showSignificanceStars: true,
      showAutoNote: true,
    });
    renderGuideExample(STATA_SAMPLE, detectSource(STATA_SAMPLE).label, formatted);
    guideReady = true;
  }
}

navItems.forEach((item) => item.addEventListener('click', () => navigateTo(item.dataset.viewTarget)));
document.querySelector('.nav-brand').addEventListener('click', () => navigateTo('home'));
window.addEventListener('resize', () => {
  const active = navItems.find((item) => item.classList.contains('is-active'));
  if (active) placeIndicator(navIndicator, active);
});

let themeTransition;
elements.themeToggle.addEventListener('click', () => {
  const apply = () => {
    const next = toggleTheme(document.documentElement);
    elements.themeToggle.setAttribute('aria-pressed', String(next === 'dark'));
    showToast(next === 'dark' ? '已切换深色模式' : '已切换浅色模式');
  };
  if (document.startViewTransition && canAnimate()) {
    themeTransition?.skipTransition();
    themeTransition = document.startViewTransition(apply);
  } else {
    apply();
  }
});

navigateTo('home');
requestAnimationFrame(() => requestAnimationFrame(() => {
  const active = navItems.find((item) => item.classList.contains('is-active'));
  if (active) placeIndicator(navIndicator, active);
}));

elements.input.value = '';
editor.sync();
syncSourceControls();
syncSignificanceControls();
refreshPreview();
