import { R_COEFFICIENT_HEADER, STATA_COEFFICIENT_HEADER, STATSMODELS_COEFFICIENT_HEADER } from './model.js';

export function detectSource(text) {
  if (STATA_COEFFICIENT_HEADER.test(text)) {
    return { id: 'stata-regress', label: 'Stata 标准英文系数表', supported: true };
  }
  if (R_COEFFICIENT_HEADER.test(text)) {
    return { id: 'r-summary-lm', label: 'R summary(lm/glm) 输出', supported: true };
  }
  if (STATSMODELS_COEFFICIENT_HEADER.test(text) && /Dep\. Variable:/.test(text)) {
    return { id: 'python-statsmodels', label: 'Python statsmodels 标准回归摘要', supported: true };
  }
  return { id: 'unknown', label: '无法识别的文本格式', supported: false };
}
