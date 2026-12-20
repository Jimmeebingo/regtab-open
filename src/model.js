export const MAX_INPUT_BYTES = 200 * 1024;
export const MAX_TERMS = 50;
export const STATA_COEFFICIENT_HEADER = /^[^|\n]+\|\s*(?:Coef\.|Coefficient)\s+(?:Std\.\s*Err\.|Std\.\s*err\.)\s+([tz])\s+P>\|\1\|(\s+\[(?:95%?|95\.0%)\s+Conf\.\s+Interval\])?\s*$/im;
export const STATSMODELS_COEFFICIENT_HEADER = /^\s*(?:coef|Coef\.)\s+(?:std\s+err\.?|Std\.\s*Err\.)\s+([tz])\s+P>\|\1\|(\s+(?:\[0\.025\s+0\.975\]|\[95\.0%\s+Conf\.\s+Int\.\]))?\s*$/im;
export const R_COEFFICIENT_HEADER = /^\s*Estimate\s+Std\.\s+Error\s+([tz])\s+value\s+Pr\(>\|\1\|\)\s*$/m;

export function normalizeSourceText(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n');
}

export function inputByteSize(text) {
  return new TextEncoder().encode(text).length;
}

export function createNumericField(rawText, sourceLine, operator = '=') {
  const numericText = rawText.replace(/^[<>]=?|^=/, '').replace(/,/g, '');
  const value = Number(numericText);
  const mantissa = numericText.split(/[eE]/)[0];
  const decimalDigits = mantissa.includes('.') ? mantissa.split('.')[1].length : 0;

  return {
    rawText,
    value: Number.isFinite(value) ? value : null,
    operator,
    decimalDigits,
    precisionStatus: 'as-printed',
    sourceLineStart: sourceLine,
    sourceLineEnd: sourceLine,
  };
}

export function createModel(sourceText) {
  return {
    id: 'model-1',
    sourceFormat: 'stata-regress',
    modelName: '',
    dependentVariable: '',
    terms: [],
    statistics: [],
    metadata: {
      command: '',
      standardError: {
        kind: 'standard',
        label: 'Std. err.',
        rawText: '',
        sourceLine: null,
      },
      groups: [],
      statisticKind: 't',
    },
    diagnostics: [],
    sourceText,
    sourceLines: sourceText.split('\n'),
  };
}

export function addDiagnostic(model, code, severity, message, sourceLines = [], field = null) {
  model.diagnostics.push({ code, severity, message, sourceLines, field });
}

export function hasBlockingDiagnostics(model) {
  return !model || model.diagnostics.some((item) => item.severity === 'error');
}
