import {
  MAX_INPUT_BYTES,
  MAX_TERMS,
  STATSMODELS_COEFFICIENT_HEADER,
  addDiagnostic,
  createModel,
  createNumericField,
  inputByteSize,
  normalizeSourceText,
} from './model.js';

const NUMBER_TOKEN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const MODEL_TITLE = /^\s*(.+?)\s+Regression Results\s*$/i;
const TABLE_BORDER = /^\s*[=-]{10,}\s*$/;

function parseNumberToken(token, lineNumber) {
  if (!NUMBER_TOKEN.test(token)) return null;
  const field = createNumericField(token, lineNumber);
  return field.value === null ? null : field;
}

function findStatistic(model, lines, expression, id, label, integer = false, uncenteredLabel = null) {
  const matches = [];
  lines.forEach((line, index) => {
    const match = line.match(expression);
    if (match) matches.push({ rawText: match[1], lineNumber: index + 1 });
  });

  if (matches.length > 1) {
    addDiagnostic(model, 'MULTIPLE_MODEL_STATISTICS', 'error', `发现多个 ${label}，不能把多个模型合并为一张表。`, matches.map((item) => item.lineNumber), id);
    return;
  }
  if (matches.length === 0) {
    addDiagnostic(model, 'MISSING_STATISTIC', 'warning', `原文未提供 ${label}，表格中不会补造该项统计信息。`, [], id);
    return;
  }

  const { rawText, lineNumber } = matches[0];
  if (integer) {
    const value = Number(rawText.replace(/,/g, ''));
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
      addDiagnostic(model, 'INVALID_STATISTIC', 'error', `${label} 不是可靠的非负整数。`, [lineNumber], id);
      return;
    }
  }
  const field = createNumericField(rawText, lineNumber);
  if (field.value === null) {
    addDiagnostic(model, 'INVALID_STATISTIC', 'error', `${label} 不是可可靠读取的有限数字。`, [lineNumber], id);
    return;
  }
  const displayLabel = uncenteredLabel && /\(\s*uncentered\s*\)/i.test(lines[lineNumber - 1])
    ? uncenteredLabel
    : label;
  model.statistics.push({ id, label: displayLabel, value: field });
}

function parseStandardErrorMetadata(model, lines, headerIndex) {
  for (let index = 0; index < headerIndex; index += 1) {
    const match = lines[index].match(/Covariance Type:\s*(\w+)/);
    if (!match) continue;
    const kind = match[1].toLowerCase();
    if (kind.includes('cluster')) {
      model.metadata.standardError = { kind: 'cluster', label: 'Clustered std. err.', rawText: `Covariance Type: ${match[1]}`, sourceLine: index + 1 };
    } else if (kind !== 'nonrobust') {
      model.metadata.standardError = { kind: 'robust', label: 'Robust std. err.', rawText: `Covariance Type: ${match[1]}`, sourceLine: index + 1 };
    }
    return;
  }
}

export function parseStatsmodels(input) {
  const sourceText = normalizeSourceText(input);
  const model = createModel(sourceText);
  model.sourceFormat = 'python-statsmodels';
  const lines = model.sourceLines;

  if (!sourceText.trim()) {
    addDiagnostic(model, 'EMPTY_INPUT', 'error', '请先粘贴一份完整的 statsmodels 回归摘要。');
    return model;
  }
  if (inputByteSize(sourceText) > MAX_INPUT_BYTES) {
    addDiagnostic(model, 'INPUT_TOO_LARGE', 'error', '输入超过 200 KB，请只粘贴单个模型的完整输出。');
    return model;
  }

  const titleIndices = lines.flatMap((line, index) => MODEL_TITLE.test(line) ? [index] : []);
  const headerIndices = lines.flatMap((line, index) => STATSMODELS_COEFFICIENT_HEADER.test(line) ? [index] : []);
  if (titleIndices.length > 1 || headerIndices.length > 1) {
    addDiagnostic(model, 'MULTIPLE_MODELS', 'error', '检测到多个回归模型或重复系数表，当前版本一次只处理一个模型。', [...headerIndices, ...titleIndices].map((index) => index + 1));
    return model;
  }
  if (headerIndices.length === 0) {
    addDiagnostic(model, 'COEFFICIENT_TABLE_NOT_FOUND', 'error', '未找到 statsmodels 系数表头（coef / std err / t 或 z / P>|t| 或 P>|z|）。');
    return model;
  }

  const headerIndex = headerIndices[0];
  const headerMatch = lines[headerIndex].match(STATSMODELS_COEFFICIENT_HEADER);
  const expectedValueCount = headerMatch[2] ? 6 : 4;
  model.metadata.statisticKind = headerMatch[1].toLowerCase();
  const beforeHeader = lines.slice(0, headerIndex);
  const depMatch = beforeHeader.join('\n').match(/Dep\. Variable:\s*(\S+)/);
  const titleMatch = titleIndices.length === 1 ? lines[titleIndices[0]].match(MODEL_TITLE) : null;
  model.dependentVariable = depMatch?.[1] ?? '';
  const title = titleMatch ? titleMatch[1] : 'statsmodels';
  model.modelName = `${title} ${model.dependentVariable}`.trim();
  if (!model.dependentVariable) {
    addDiagnostic(model, 'MISSING_DEPENDENT_VARIABLE', 'error', '未识别到 Dep. Variable（因变量），无法可靠生成表头。');
  }

  parseStandardErrorMetadata(model, lines, headerIndex);

  let tableEnded = false;
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    const lineNumber = index + 1;
    if (TABLE_BORDER.test(line)) {
      if (/=/.test(line)) {
        tableEnded = true;
        break;
      }
      continue;
    }
    if (!line.trim()) continue;

    const tokens = line.trim().split(/\s+/);
    if (tokens.length < expectedValueCount + 1) {
      addDiagnostic(model, 'WRAPPED_COEFFICIENT_ROW', 'warning', `检测到疑似折行的系数内容「${line.trim()}」，已跳过该行；建议加宽输出窗口后重新复制。`, [lineNumber]);
      continue;
    }

    const numericTokens = tokens.slice(-expectedValueCount);
    const nameTokens = tokens.slice(0, -expectedValueCount);
    if (nameTokens.some((token) => NUMBER_TOKEN.test(token))) {
      addDiagnostic(model, 'AMBIGUOUS_COEFFICIENT_ROW', 'error', `系数行「${line.trim()}」的变量名区域含独立数字，无法可靠区分变量名与数值列，已停止导出。`, [lineNumber]);
      continue;
    }
    const fields = numericTokens.slice(0, 4).map((token) => parseNumberToken(token, lineNumber));
    if (fields.some((field) => field === null) || !numericTokens.every((token) => NUMBER_TOKEN.test(token))) {
      addDiagnostic(model, 'INVALID_COEFFICIENT_NUMBER', 'error', '系数、标准误、t/z 值或 p 值不是可可靠读取的数字。', [lineNumber]);
      continue;
    }
    const [coefficient, standardError, tValue, pValue] = fields;
    if (pValue.value < 0 || pValue.value > 1 || standardError.value < 0) {
      addDiagnostic(model, 'OUT_OF_RANGE_NUMBER', 'error', 'p 值或标准误超出有效范围。', [lineNumber]);
      continue;
    }

    const rawName = nameTokens.join(' ');
    model.terms.push({
      id: rawName,
      rawName,
      displayName: rawName,
      coefficient,
      standardError,
      tValue,
      pValue,
      sourceLineStart: lineNumber,
      sourceLineEnd: lineNumber,
    });
    if (model.terms.length > MAX_TERMS) {
      addDiagnostic(model, 'TOO_MANY_TERMS', 'error', `系数行超过 ${MAX_TERMS} 个，当前版本不处理该模型。`, [lineNumber]);
      break;
    }
  }

  if (!tableEnded && model.terms.length <= MAX_TERMS) {
    addDiagnostic(model, 'INCOMPLETE_TABLE', 'error', '未找到系数表结束分隔线，输入可能不完整。');
  }
  if (model.terms.length === 0) {
    addDiagnostic(model, 'NO_COEFFICIENTS', 'error', '没有读取到可核对的系数行。');
  }

  const seen = new Map();
  model.terms.forEach((term) => {
    if (seen.has(term.id)) {
      addDiagnostic(model, 'DUPLICATE_VARIABLE', 'error', `变量标识 ${term.id} 重复，无法可靠消歧。`, [seen.get(term.id), term.sourceLineStart], term.id);
    } else {
      seen.set(term.id, term.sourceLineStart);
    }
  });

  findStatistic(model, beforeHeader, /No\. Observations\s*:\s*([+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?=\s|$)/i, 'n', 'N', true);
  findStatistic(model, beforeHeader, /^(?:Dep\. Variable:.*?)?\s*R-squared(?:\s*\(uncentered\))?\s*:\s*([^\s]+)/im, 'r2', 'R²', false, 'R²（未居中）');
  findStatistic(model, beforeHeader, /Adj\. R-squared(?:\s*\(uncentered\))?\s*:\s*([^\s]+)/i, 'adj_r2', '调整 R²', false, '调整 R²（未居中）');

  return model;
}