import {
  MAX_INPUT_BYTES,
  MAX_TERMS,
  R_COEFFICIENT_HEADER,
  addDiagnostic,
  createModel,
  createNumericField,
  inputByteSize,
  normalizeSourceText,
} from './model.js';

const NUMBER_TOKEN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const RELATIONAL_TOKEN = /^[<>]=?$/;
const SIGNIFICANCE_MARKERS = new Set(['***', '**', '*', '.']);
const TABLE_END = /^\s*-{3,}\s*$|^Signif\. codes|^Residual standard error:|^Multiple R-squared:|^F-statistic:/;

function mergeRelationalTokens(tokens, line) {
  const merged = [];
  for (let index = 0; index < tokens.length; index += 1) {
    if (RELATIONAL_TOKEN.test(tokens[index]) && index + 1 < tokens.length) {
      const parts = [tokens[index], tokens[index + 1]].map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const match = line.match(new RegExp(`${parts[0]}\\s*${parts[1]}`));
      merged.push(match ? match[0] : tokens[index] + tokens[index + 1]);
      index += 1;
    } else {
      merged.push(tokens[index]);
    }
  }
  return merged;
}

function parseNumberToken(token, lineNumber) {
  const match = token.match(/^([<>]=?|=)?(.+)$/);
  const operator = match?.[1] ?? '=';
  const numericText = (match?.[2] ?? token).trim();
  if (!NUMBER_TOKEN.test(numericText)) return null;
  const field = createNumericField(token.trim(), lineNumber, operator);
  return field.value === null ? null : field;
}

function findStatistic(model, lines, expression, id, label, integer = false) {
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
  model.statistics.push({ id, label, value: field });
}

export function parseRsummary(input) {
  const sourceText = normalizeSourceText(input);
  const model = createModel(sourceText);
  model.sourceFormat = 'r-summary-lm';
  const lines = model.sourceLines;

  if (!sourceText.trim()) {
    addDiagnostic(model, 'EMPTY_INPUT', 'error', '请先粘贴一份完整的 R summary(lm/glm(...)) 输出。');
    return model;
  }
  if (inputByteSize(sourceText) > MAX_INPUT_BYTES) {
    addDiagnostic(model, 'INPUT_TOO_LARGE', 'error', '输入超过 200 KB，请只粘贴单个模型的完整输出。');
    return model;
  }

  const headerIndices = lines.flatMap((line, index) => R_COEFFICIENT_HEADER.test(line) ? [index] : []);
  const callIndices = lines.flatMap((line, index) => /^\s*Call:/.test(line) ? [index] : []);
  if (headerIndices.length === 0) {
    addDiagnostic(model, 'COEFFICIENT_TABLE_NOT_FOUND', 'error', '未找到 R 系数表头（Estimate / Std. Error / t 或 z value / Pr(>|t|) 或 Pr(>|z|)）。');
    return model;
  }
  if (headerIndices.length !== 1 || callIndices.length > 1) {
    addDiagnostic(model, 'MULTIPLE_MODELS', 'error', '检测到多个回归模型或重复系数表，当前版本一次只处理一个模型。', [...headerIndices, ...callIndices].map((index) => index + 1));
    return model;
  }

  const headerIndex = headerIndices[0];
  const headerMatch = lines[headerIndex].match(R_COEFFICIENT_HEADER);
  model.metadata.statisticKind = headerMatch[1].toLowerCase();
  const callMatch = lines.slice(0, headerIndex).join('\n').match(/\b(lm|glm)\(\s*(?:formula\s*=\s*)?([^,)\n]+?)\s*~/i);
  const depMatch = callMatch?.[2] ?? '';
  model.sourceFormat = callMatch?.[1].toLowerCase() === 'glm' ? 'r-summary-glm' : 'r-summary-lm';
  model.dependentVariable = depMatch;
  model.modelName = depMatch ? `${callMatch[1].toLowerCase()} ${depMatch}` : callMatch?.[1].toLowerCase() ?? 'R';

  let tableEnded = false;
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    const lineNumber = index + 1;
    if (!line.trim()) continue;
    if (TABLE_END.test(line)) {
      tableEnded = true;
      break;
    }

    const tokens = mergeRelationalTokens(line.trim().split(/\s+/), line);
    if (SIGNIFICANCE_MARKERS.has(tokens[tokens.length - 1])) tokens.pop();
    if (tokens.length < 5) {
      addDiagnostic(model, 'WRAPPED_COEFFICIENT_ROW', 'warning', `检测到疑似折行的系数内容「${tokens.join(' ') || '（空名称）'}」，已跳过该行；建议加宽输出窗口后重新复制。`, [lineNumber]);
      continue;
    }

    const nameTokens = tokens.slice(0, -4);
    if (nameTokens.some((token) => NUMBER_TOKEN.test(token))) {
      addDiagnostic(model, 'AMBIGUOUS_COEFFICIENT_ROW', 'error', `系数行「${line.trim()}」的变量名区域含独立数字，无法可靠区分变量名与数值列，已停止导出。`, [lineNumber]);
      continue;
    }
    const fields = tokens.slice(-4).map((token) => parseNumberToken(token, lineNumber));
    if (fields.some((field) => field === null)) {
      addDiagnostic(model, 'INVALID_COEFFICIENT_NUMBER', 'error', `变量 ${nameTokens.join(' ')} 的系数、标准误、t/z 值或 p 值不是可可靠读取的数字。`, [lineNumber]);
      continue;
    }
    const [coefficient, standardError, tValue, pValue] = fields;
    if (pValue.value < 0 || pValue.value > 1 || standardError.value < 0) {
      addDiagnostic(model, 'OUT_OF_RANGE_NUMBER', 'error', `变量 ${nameTokens.join(' ')} 的 p 值或标准误超出有效范围。`, [lineNumber]);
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
    addDiagnostic(model, 'INCOMPLETE_TABLE', 'error', '未找到系数表结束标记（--- 或 Signif. codes），输入可能不完整。');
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

  findStatistic(model, lines, /Number of obs\s*=\s*([+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?=\s|$)/, 'n', 'N', true);
  findStatistic(model, lines, /Multiple R-squared:\s*([\d.eE+-]+)/, 'r2', 'R²');
  findStatistic(model, lines, /Adjusted R-squared:\s*([\d.eE+-]+)/, 'adj_r2', '调整 R²');

  return model;
}