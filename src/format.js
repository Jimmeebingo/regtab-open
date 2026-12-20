import { addDiagnostic } from './model.js';

const SIGNIFICANCE_NOTE = {
  printed: '星号依据原文打印的 p 值（* p<0.10，** p<0.05，*** p<0.01）。',
  strict: '严格模式：仅当 p 值区间两端同级时才给星，落在阈值上的不加星。',
};

export const DEFAULT_FIELDS = Object.freeze({
  coefficient: true,
  standardError: true,
  statistic: false,
  pValue: true,
  r2: false,
  adjR2: false,
  n: true,
});

export const ALL_FIELDS = Object.freeze({
  coefficient: true,
  standardError: true,
  statistic: true,
  pValue: true,
  r2: true,
  adjR2: true,
  n: true,
});

function starsForExactValue(value) {
  if (value < 0.01) return '***';
  if (value < 0.05) return '**';
  if (value < 0.1) return '*';
  return '';
}

export function resolveSignificance(pValue, mode = 'printed') {
  if (!pValue || pValue.value === null) return { stars: '', uncertain: true };
  const value = pValue.value;

  if (pValue.operator === '=') {
    if (mode !== 'strict') {
      return { stars: starsForExactValue(value), uncertain: false };
    }
    const halfStep = 0.5 * (10 ** -pValue.decimalDigits);
    const lower = Math.max(0, value - halfStep - Number.EPSILON);
    const upper = Math.min(1, value + halfStep + Number.EPSILON);
    const lowerStars = starsForExactValue(lower);
    const upperStars = starsForExactValue(upper);
    return lowerStars === upperStars
      ? { stars: lowerStars, uncertain: false }
      : { stars: '', uncertain: true };
  }

  if (pValue.operator.startsWith('<') && value <= 0.01) {
    return { stars: '***', uncertain: false };
  }
  if (pValue.operator.startsWith('>') && value >= 0.1) {
    return { stars: '', uncertain: false };
  }
  return { stars: '', uncertain: true };
}

export function formatNumber(field, decimals) {
  if (!field || field.value === null) return '—';
  if (field.operator !== '=') return field.rawText;
  if (/[eE]/.test(field.rawText)) return field.rawText;
  if (decimals > field.decimalDigits) return field.rawText;
  const text = field.value.toFixed(decimals);
  if (field.value !== 0 && Number(text) === 0) return field.rawText;
  return text;
}

const CONSTANT_NAMES = new Set(['_cons', 'const', '(intercept)']);

function reportName(term, displayName) {
  if (displayName !== term.rawName) return displayName;
  return CONSTANT_NAMES.has(term.rawName.toLowerCase()) ? '常数项' : displayName;
}

function statisticText(statistic, decimals) {
  return statistic ? formatNumber(statistic.value, decimals) : '—';
}

function statisticSource(statistic) {
  return statistic ? statistic.value.sourceLineStart : null;
}

function normalizeFields(fields) {
  return Object.fromEntries(Object.keys(DEFAULT_FIELDS).map((key) => [key, fields?.[key] === true]));
}

export function buildFormattedTable(model, options = {}) {
  const decimals = Math.max(0, Math.min(6, Number(options.decimals ?? 3)));
  const significanceMode = options.significanceMode === 'strict' ? 'strict' : 'printed';
  const showSignificanceStars = options.showSignificanceStars === true;
  const showAutoNote = options.showAutoNote === true;
  const fields = normalizeFields(options.fields ?? DEFAULT_FIELDS);
  const border = options.border === 'grid' ? 'grid' : 'three-line';
  const statisticKind = model.metadata.statisticKind === 'z' ? 'z' : 't';
  const detailedLayout = fields.statistic || fields.r2 || fields.adjR2;
  const uncertainTerms = [];
  const byId = Object.fromEntries(model.statistics.map((statistic) => [statistic.id, statistic]));
  const r2 = byId.r2 ?? null;
  const adjustedR2 = byId.adj_r2 ?? null;
  const columnLabels = {
    coefficient: '系数',
    standardError: '标准误',
    statistic: `${statisticKind} 值`,
    pValue: fields.statistic ? `P>|${statisticKind}|` : 'p 值',
    r2: r2?.label ?? 'R²',
    adjR2: adjustedR2?.label ?? '调整 R²',
  };
  const selectedColumnKeys = Object.keys(columnLabels).filter((key) => fields[key]);
  const columns = ['变量', ...selectedColumnKeys.map((key) => columnLabels[key])];

  const rows = model.terms.map((term, rowIndex) => {
    const significance = showSignificanceStars
      ? resolveSignificance(term.pValue, significanceMode)
      : { stars: '', uncertain: false };
    if (showSignificanceStars && significance.uncertain) {
      uncertainTerms.push(term);
      if (!model.diagnostics.some((item) => item.code === 'UNCERTAIN_SIGNIFICANCE' && item.field === term.id)) {
        addDiagnostic(model, 'UNCERTAIN_SIGNIFICANCE', 'warning', `${term.rawName} 的 p 值 ${term.pValue.rawText} 处于星号阈值边界或精度不足，未自动加星。`, [term.sourceLineStart], term.id);
      }
    }
    const rawDisplayName = options.displayNames?.[term.id] ?? term.displayName;
    const displayName = detailedLayout ? reportName(term, rawDisplayName) : rawDisplayName;
    const coefficient = formatNumber(term.coefficient, decimals);
    const standardError = formatNumber(term.standardError, decimals);
    const pValue = formatNumber(term.pValue, decimals);
    const tValue = formatNumber(term.tValue, decimals);
    const columnValues = {
      coefficient: { text: `${coefficient}${significance.stars}`, source: term.sourceLineStart },
      standardError: { text: standardError, source: term.sourceLineStart },
      statistic: { text: tValue, source: term.sourceLineStart },
      pValue: {
        text: fields.coefficient ? pValue : `${pValue}${significance.stars}`,
        source: term.sourceLineStart,
      },
      r2: {
        text: rowIndex === 0 ? statisticText(r2, decimals) : '—',
        source: rowIndex === 0 ? statisticSource(r2) : null,
      },
      adjR2: {
        text: rowIndex === 0 ? statisticText(adjustedR2, decimals) : '—',
        source: rowIndex === 0 ? statisticSource(adjustedR2) : null,
      },
    };
    return {
      type: 'term',
      id: term.id,
      rawName: term.rawName,
      displayName,
      coefficient,
      standardError,
      tValue,
      pValue,
      stars: significance.stars,
      uncertain: significance.uncertain,
      sourceLine: term.sourceLineStart,
      cells: [displayName, ...selectedColumnKeys.map((key) => columnValues[key].text)],
      sources: [term.sourceLineStart, ...selectedColumnKeys.map((key) => columnValues[key].source)],
      columnKeys: selectedColumnKeys,
      columnLabels: Object.fromEntries(selectedColumnKeys.map((key) => [key, columnLabels[key]])),
    };
  });

  const selectedStatisticIds = model.statistics
    .map((statistic) => statistic.id)
    .filter((id) => {
      if (id === 'n') return fields.n;
      if (id === 'r2') return fields.r2 && rows.length === 0;
      if (id === 'adj_r2') return fields.adjR2 && rows.length === 0;
      return false;
    });

  const statistics = model.statistics
    .filter((statistic) => selectedStatisticIds.includes(statistic.id))
    .map((statistic) => {
      const value = formatNumber(statistic.value, statistic.id === 'n' ? 0 : decimals);
      return {
        type: 'statistic',
        id: statistic.id,
        label: statistic.label,
        value,
        sourceLine: statistic.value.sourceLineStart,
        cells: [`${statistic.label} = ${value}`, ...Array.from({ length: columns.length - 1 }, () => '')],
        sources: [statistic.value.sourceLineStart, ...Array.from({ length: columns.length - 1 }, () => null)],
      };
    });

  const noteParts = [];
  if (options.note?.trim()) noteParts.push(options.note.trim());
  if (showAutoNote) {
    (model.metadata.groups ?? [])
      .filter((group) => !group.baseSeen)
      .forEach((group) => {
        noteParts.push(`分组变量 ${group.name} 的基准组未在原文中给出。`);
      });
    if (model.metadata.standardError.kind !== 'standard') {
      const { label, rawText } = model.metadata.standardError;
      const detail = rawText && !/^robust$/i.test(rawText) ? `（${rawText}）` : '';
      noteParts.push(`标准误信息沿用原文：${label}${detail}`);
    }
    if (showSignificanceStars) {
      noteParts.push(SIGNIFICANCE_NOTE[significanceMode]);
      if (uncertainTerms.length > 0) {
        noteParts.push(`以下变量因原文 p 值精度无法确定星号等级而未加星：${uncertainTerms.map((term) => term.rawName).join('、')}。`);
      }
    }
    if (model.terms.some((term) => term.pValue.value === 0)) {
      noteParts.push('p=0.000 是原文显示值，不代表真实 p 值为零。');
    }
    if (r2?.label.includes('未居中') || adjustedR2?.label.includes('未居中')) {
      noteParts.push('R² 为原文未居中 R²，与含截距模型的 R² 不可直接比较。');
    }
    if (detailedLayout) {
      noteParts.push(`自定义列布局：${statisticKind} 值、R² 与调整 R² 按勾选显示，数值取自原文对应列或统计量，原文缺失处显示为 —。`);
    }
    if (border === 'grid') {
      noteParts.push('表格边框为全框线网格。');
    }
    noteParts.push('小数位仅用于排版，不恢复原文已经丢失的精度。');
    const skippedCount = model.diagnostics.filter((item) =>
      item.code === 'UNSUPPORTED_COEFFICIENT_ROW').length;
    if (skippedCount > 0) {
      noteParts.push(`已跳过 ${skippedCount} 行无法可靠读取的系数行。`);
    }
  }

  return {
    title: options.title?.trim() || '回归结果',
    fields,
    border,
    showSignificanceStars,
    showAutoNote,
    columns,
    columnKeys: ['term', ...selectedColumnKeys],
    rows,
    statistics,
    note: noteParts.join(' '),
    dependentVariable: model.dependentVariable,
    standardErrorLabel: model.metadata.standardError.label,
  };
}