import { detectSource } from './detect.js';
import {
  STATA_COEFFICIENT_HEADER,
  MAX_INPUT_BYTES,
  MAX_TERMS,
  addDiagnostic,
  createModel,
  createNumericField,
  inputByteSize,
  normalizeSourceText,
} from './model.js';

const NUMBER_TOKEN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const TABLE_SEPARATOR = /^\s*-{5,}\+\s*-{5,}\s*$|^\s*-{10,}\s*$/;
const MODEL_COMMAND = /^\s*\.\s+(?:regress|logit|logistic|probit|ivregress|xtreg|areg|poisson|nbreg|stcox|streg|cloglog|clogit|hetprob|tobit|truncreg|intreg|heckman|glm|binreg|fracreg)\b/i;

function parseNumberToken(token, lineNumber) {
  const match = token.match(/^([<>]=?|=)?(.+)$/);
  const operator = match?.[1] ?? '=';
  const numericText = match?.[2] ?? token;
  if (!NUMBER_TOKEN.test(numericText)) return null;
  const field = createNumericField(token, lineNumber, operator);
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

function isLogMetadataLine(line) {
  return /^\s*(?:name|log|log type|opened on|closed on)\s*:/i.test(line) || /[A-Za-z]:\\/.test(line);
}

function parseStandardErrorMetadata(model, lines, headerIndex) {
  const candidates = lines.slice(0, headerIndex)
    .map((line, index) => ({ line, lineNumber: index + 1 }))
    .filter(({ line }) => !isLogMetadataLine(line));

  const clusterLine = candidates.find(({ line }) => /adjusted for \d+ clusters?/i.test(line));
  if (clusterLine) {
    model.metadata.standardError = {
      kind: 'cluster',
      label: 'Clustered std. err.',
      rawText: clusterLine.line.trim().replace(/^\(/, '').replace(/\)$/, ''),
      sourceLine: clusterLine.lineNumber,
    };
    return;
  }

  const robustRow = candidates.find(({ line }) => /^\s*\|\s*Robust\s*$/i.test(line));
  if (robustRow) {
    model.metadata.standardError = {
      kind: 'robust',
      label: 'Robust std. err.',
      rawText: 'Robust',
      sourceLine: robustRow.lineNumber,
    };
    return;
  }

  const fallback = candidates.find(({ line }) => /\bcluster(?:ed)?\b/i.test(line))
    ?? candidates.find(({ line }) => /\bRobust\b/i.test(line));
  if (fallback) {
    const clustered = /\bcluster(?:ed)?\b/i.test(fallback.line);
    model.metadata.standardError = {
      kind: clustered ? 'cluster' : 'robust',
      label: clustered ? 'Clustered std. err.' : 'Robust std. err.',
      rawText: fallback.line.trim(),
      sourceLine: fallback.lineNumber,
    };
  }
}

export function parseStata(input) {
  const sourceText = normalizeSourceText(input);
  const model = createModel(sourceText);
  const lines = model.sourceLines;

  if (!sourceText.trim()) {
    addDiagnostic(model, 'EMPTY_INPUT', 'error', '请先粘贴一份完整的 Stata 单方程英文系数表。');
    return model;
  }
  if (inputByteSize(sourceText) > MAX_INPUT_BYTES) {
    addDiagnostic(model, 'INPUT_TOO_LARGE', 'error', '输入超过 200 KB，请只粘贴单个模型的完整输出。');
    return model;
  }

  const detected = detectSource(sourceText);
  if (!detected.supported) {
    addDiagnostic(model, 'UNSUPPORTED_FORMAT', 'error', `当前仅支持标准英文 Stata 单方程系数表；识别结果：${detected.label}。`);
    return model;
  }

  const headerIndices = lines.flatMap((line, index) => STATA_COEFFICIENT_HEADER.test(line) ? [index] : []);
  const commandIndices = lines.flatMap((line, index) => MODEL_COMMAND.test(line) ? [index] : []);
  if (headerIndices.length !== 1 || commandIndices.length > 1) {
    addDiagnostic(model, 'MULTIPLE_MODELS', 'error', '检测到多个回归模型或重复系数表，当前版本一次只处理一个模型。', [...headerIndices, ...commandIndices].map((index) => index + 1));
    return model;
  }

  const headerIndex = headerIndices[0];
  const headerMatch = lines[headerIndex].match(STATA_COEFFICIENT_HEADER);
  const expectedValueCount = headerMatch[2] ? 6 : 4;
  model.metadata.statisticKind = headerMatch[1].toLowerCase();
  const headerParts = lines[headerIndex].split('|');
  model.dependentVariable = headerParts[0].trim();
  model.modelName = `Stata ${model.dependentVariable}`;
  if (commandIndices.length === 1) {
    model.metadata.command = lines[commandIndices[0]].trim().replace(/^\.\s*/, '');
    model.modelName = model.metadata.command;
  }
  if (!model.dependentVariable || model.dependentVariable.includes('~')) {
    addDiagnostic(model, 'TRUNCATED_DEPENDENT_VARIABLE', 'error', '因变量名缺失或被 Stata 截断，无法可靠识别。', [headerIndex + 1], 'dependentVariable');
  }

  parseStandardErrorMetadata(model, lines, headerIndex);

  let tableEnded = false;
  let activeGroup = null;
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    const lineNumber = index + 1;
    if (TABLE_SEPARATOR.test(line)) {
      if (model.terms.length > 0) {
        tableEnded = true;
        break;
      }
      continue;
    }
    if (!line.trim()) continue;
    if (!line.includes('|')) {
      if (/\d/.test(line) && model.terms.length > 0) {
        addDiagnostic(model, 'WRAPPED_COEFFICIENT_ROW', 'warning', `检测到疑似折行的系数内容「${line.trim()}」，已跳过该行；建议加宽输出窗口后重新复制。`, [lineNumber]);
      } else {
        addDiagnostic(model, 'UNEXPECTED_TABLE_CONTENT', 'error', '系数表中出现无法识别的换行或附加内容，已停止正常导出。', [lineNumber]);
      }
      continue;
    }

    const [rawNamePart, valuesPart] = line.split('|');
    const rawName = rawNamePart.trim();
    const values = valuesPart.trim().split(/\s+/).filter(Boolean);

    if (values.length === 0) {
      if (rawName) {
        let group = model.metadata.groups.find((item) => item.name === rawName);
        if (!group) {
          group = { name: rawName, baseSeen: false };
          model.metadata.groups.push(group);
        }
        activeGroup = group;
      }
      continue;
    }
    if (/\b(?:omitted|base)\b/.test(valuesPart) || !rawName) {
      if (activeGroup && /\b(?:omitted|base)\b/.test(valuesPart)) activeGroup.baseSeen = true;
      addDiagnostic(model, 'UNSUPPORTED_COEFFICIENT_ROW', 'warning', `变量 ${rawName || '（空名称）'} 是 omitted、base 或空名称行，已跳过，不猜测其数值。`, [lineNumber], rawName || null);
      continue;
    }
    if (/~/.test(rawName) || rawName.includes('...')) {
      addDiagnostic(model, 'TRUNCATED_VARIABLE', 'warning', `变量名 ${rawName} 含有 Stata 截断标记，按原文名显示，建议核对变量全名。`, [lineNumber], rawName);
    }
    if (values.length !== expectedValueCount) {
      addDiagnostic(model, 'WRAPPED_COEFFICIENT_ROW', 'warning', `变量 ${rawName} 的系数行识别到 ${values.length} 个数值字段，表头要求 ${expectedValueCount} 个，疑似折行，已跳过该行；建议加宽输出窗口后重新复制。`, [lineNumber], rawName);
      continue;
    }

    const fields = values.slice(0, 4).map((token) => parseNumberToken(token, lineNumber));
    if (fields.some((field) => field === null)) {
      addDiagnostic(model, 'INVALID_COEFFICIENT_NUMBER', 'error', `变量 ${rawName} 的系数、标准误、t 值或 p 值不是可可靠读取的数字。`, [lineNumber], rawName);
      continue;
    }
    const [coefficient, standardError, tValue, pValue] = fields;
    if (pValue.value < 0 || pValue.value > 1 || standardError.value < 0) {
      addDiagnostic(model, 'OUT_OF_RANGE_NUMBER', 'error', `变量 ${rawName} 的 p 值或标准误超出有效范围。`, [lineNumber], rawName);
      continue;
    }

    const grouped = activeGroup !== null && /^\d+$/.test(rawName);
    const termName = grouped ? `${activeGroup.name}=${rawName}` : rawName;
    if (!grouped) activeGroup = null;
    model.terms.push({
      id: termName,
      rawName: termName,
      displayName: termName,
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

  findStatistic(model, lines.slice(0, headerIndex), /(?:Number of obs|No\. of observations)\s*=\s*([+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?=\s|$)/i, 'n', 'N', true);
  findStatistic(model, lines.slice(0, headerIndex), /^(?!.*(?:Pseudo|Adj)\s+R-squared).*?\bR-squared\s*=\s*([^\s]+)/im, 'r2', 'R²');
  findStatistic(model, lines.slice(0, headerIndex), /^(?!.*Pseudo).*?\bAdj R-squared\s*=\s*([^\s]+)/im, 'adj_r2', '调整 R²');

  return model;
}
