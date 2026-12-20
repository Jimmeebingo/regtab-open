import { detectSource } from '../src/detect.js';
import { createWordBlob, PRESET_WIDTHS } from '../src/export-docx.js';
import { createTablePngBlob, renderTableCanvas, PRESET_RATIOS } from '../src/export-image.js';
import { buildLatex, buildMarkdown } from '../src/export-text.js';
import { ALL_FIELDS, DEFAULT_FIELDS, buildFormattedTable, formatNumber, resolveSignificance } from '../src/format.js';
import { createModel, createNumericField, hasBlockingDiagnostics } from '../src/model.js';
import { createImagePreviewDialog, renderPreview } from '../src/preview.js';
import { PYTHON_SAMPLE, R_SAMPLE, STATA18_SAMPLE, STATA_SAMPLE } from '../src/sample.js';
import { parseRsummary } from '../src/r-summary.js';
import { parseStata } from '../src/stata.js';
import { sourceValueRange } from '../src/source-location.js';
import { parseStatsmodels } from '../src/statsmodels.js';
import { buildParseSummary, runParseFlow } from '../src/parse-flow.js';
import { switchView } from '../src/nav.js';
import { applyTheme, initTheme, toggleTheme } from '../src/theme.js';
import { addHistoryRecord, clearHistoryRecords, findHistoryRecord, getHistoryRecords, removeHistoryRecord } from '../src/history.js';
import { formatHistoryTime, renderHistoryView } from '../src/history-view.js';
import { initToast, showToast } from '../src/toast.js';

const STATA_LOGIT_SAMPLE = `. logit wage educ exper tenure

Number of obs      =        120
LR chi2(3)         =      27.18
Prob > chi2        =     0.0000
Pseudo R-squared   =     0.1842
Log likelihood     =   -198.4321

------------------------------------------------------------------------------
       wage | Coefficient  Std. err.      z    P>|z|     [95% conf. interval]
-------------+----------------------------------------------------------------
       educ |   1.482731   .421508     3.52   0.000     .6478451    2.317617
      exper |   .3271841   .0812934     4.03   0.000     .1661906    .4881776
     tenure |  -.0482137   .0276118    -1.75   0.083    -.1029083     .0064809
      _cons |  -3.128406   2.817334    -1.11   0.270    -8.707953    2.451141
------------------------------------------------------------------------------`;

const STATA_SURVIVAL_SAMPLE = `. stcox educ exper tenure, nohr

No. of observations =        120
No. of failures     =         45

------------------------------------------------------------------------------
        _t |      Coef.   Std. err.      z    P>|z|     [95% conf. interval]
-------------+----------------------------------------------------------------
       educ |   .4827310   .1215080     3.97   0.000     .2445600     .7209020
      exper |   .3271841   .0812934     4.03   0.000     .1671906     .4871776
     tenure |  -.0482137   .0276118    -1.75   0.083    -.1025800     .0061526
------------------------------------------------------------------------------`;

const PYTHON_GLM_SAMPLE = `                           GLM Regression Results
==============================================================================
Dep. Variable:                      y      No. Observations:                  120
Model:                            GLM    Df Residuals:                      116
Model Family:                Poisson    Df Model:                            3
Link Function:                    log    Pseudo R-squared:                  0.184
Covariance Type:            nonrobust
================================================================================
                   coef    std err          z      P>|z|      [0.025      0.975]
--------------------------------------------------------------------------------
const            0.1289      0.106      1.22      0.224      -0.079       0.337
x1              0.0856      0.007     11.77      0.000       0.071       0.100
x2              0.0214      0.005      4.40      0.000       0.012       0.031
x3              0.1903      0.039      4.85      0.000       0.113       0.267
================================================================================`;

const R_GLM_SAMPLE = `Call:
glm(formula = y ~ x1 + x2, family = binomial(link = "logit"), data = df)

Deviance Residuals:
    Min       1Q   Median       3Q      Max
-1.2345  -0.4567   0.0123   0.5678   1.8901

Coefficients:
            Estimate Std. Error z value Pr(>|z|)
(Intercept)  -3.12841    2.81733  -1.110   0.2695
x1            1.48273    0.42151   3.518 0.000639 ***
x2            0.32718    0.08129   4.025 9.65e-05 ***
---
Signif. codes:  0 '***' 0.001 '**' 0.01 '*' 0.05 '.' 0.1 ' ' 1

(Dispersion parameter for binomial family taken to be 1)

    Null deviance: 150.42  on 119  degrees of freedom
Residual deviance: 123.18  on 117  degrees of freedom
AIC: 245.32`;

const results = [];
let passCount = 0;

function fail(message) {
  throw new Error(message);
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) fail(`${message}：实际 ${JSON.stringify(actual)}，预期 ${JSON.stringify(expected)}`);
}

function assertTrue(condition, message) {
  if (!condition) fail(message);
}

function assertHasDiagnostic(model, code, severity = 'error') {
  assertTrue(model.diagnostics.some((item) => item.code === code && item.severity === severity), `缺少诊断 ${code}/${severity}`);
}

async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true, note: '' });
    passCount += 1;
  } catch (error) {
    results.push({ name, ok: false, note: error.message });
  }
}

function lineIndexOf(text, fragment) {
  return text.split('\n').findIndex((line) => line.includes(fragment)) + 1;
}

function withP(text, replacement) {
  return STATA_SAMPLE.replace('3.52   0.001', `3.52   ${replacement}`);
}

function withCoefficient(text, replacement) {
  return STATA_SAMPLE.replace('1.482731   .421508', replacement);
}

function sampleWithoutStats() {
  return STATA_SAMPLE.split('\n')
    .filter((line) => !/Number of obs|R-squared|Adj R-squared/.test(line))
    .join('\n');
}

function formattedWithNotes(model, options = {}) {
  return buildFormattedTable(model, {
    showSignificanceStars: true,
    showAutoNote: true,
    ...options,
  });
}

function manyTerms(count) {
  const lines = STATA_SAMPLE.split('\n');
  const headerIndex = lines.findIndex((line) => line.includes('| Coefficient'));
  const rows = Array.from({ length: count }, (_, index) => `       x${index} |    1.000000   .100000     10.00   0.001    .800000    1.200000`);
  return [...lines.slice(0, headerIndex + 1), ...rows, '------------------------------------------------------------------------------'].join('\n');
}

function termRow(sampleText, rawName) {
  const model = parseStata(sampleText);
  return model.terms.find((term) => term.rawName === rawName);
}

async function runTests() {
  await test('识别标准 Stata regress', () => {
    const detected = detectSource(STATA_SAMPLE);
    assertEqual(detected.id, 'stata-regress');
    assertTrue(detected.supported);
  });

  await test('正常样本解析出 4 个系数项', () => {
    const model = parseStata(STATA_SAMPLE);
    assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0, '不应有阻断错误');
    assertEqual(model.terms.length, 4);
    assertEqual(model.dependentVariable, 'wage');
    assertEqual(model.statistics.length, 3);
    assertEqual(model.statistics.find((item) => item.id === 'n').value.value, 120);
    assertEqual(model.statistics.find((item) => item.id === 'r2').value.value, 0.4128);
    assertEqual(model.statistics.find((item) => item.id === 'adj_r2').value.value, 0.3975);
    assertEqual(model.metadata.standardError.kind, 'standard');
  });

  await test('数字保留原文显示值和行号', () => {
    const model = parseStata(STATA_SAMPLE);
    const educ = model.terms.find((term) => term.rawName === 'educ');
    assertEqual(educ.coefficient.rawText, '1.482731');
    assertEqual(educ.coefficient.value, 1.482731);
    assertEqual(educ.standardError.rawText, '.421508');
    assertEqual(educ.standardError.value, 0.421508);
    assertEqual(educ.sourceLineStart, lineIndexOf(STATA_SAMPLE, 'educ |'));
    assertEqual(educ.pValue.decimalDigits, 3);
    assertEqual(educ.pValue.operator, '=');
  });

  await test('负数和负标准误符号保留', () => {
    const tenure = termRow(STATA_SAMPLE, 'tenure');
    assertEqual(tenure.coefficient.value, -0.0482137);
    assertEqual(tenure.coefficient.rawText, '-.0482137');
  });

  await test('科学计数法数字', () => {
    const text = withCoefficient(STATA_SAMPLE, '1.23e-4   .500000');
    const educ = termRow(text, 'educ');
    assertEqual(educ.coefficient.value, 0.000123);
    assertEqual(educ.coefficient.rawText, '1.23e-4');
  });

  await test('真实表头（Stata 18 风格）可解析', () => {
    const text = `. regress wage educ exper tenure

      Source |       SS           df       MS      Number of obs   =       120
-------------+----------------------------------   F(3, 116)       =     27.18
       Model |  1842.31562         3  614.105207   Prob > F        =    0.0000
    Residual |  2620.78319       116  22.5929585   R-squared       =    0.4128
-------------+----------------------------------   Adj R-squared   =    0.3975
       Total |  4463.09881       119  37.5041917   Root MSE        =    4.7532

------------------------------------------------------------------------------
        wage |      Coef.   Std. Err.      t    P>|t|     [95% Conf. Interval]
-------------+----------------------------------------------------------------
        educ |   1.482731   .421508     3.52   0.001     .6478451    2.317617
       exper |   .3271841   .0812934     4.03   0.000     .1661906    .4881776
      tenure |  -.0482137   .0276118    -1.75   0.083    -.1029083     .0064809
       _cons |  -3.128406   2.817334    -1.11   0.270    -8.707953    2.451141
------------------------------------------------------------------------------`;
    const model = parseStata(text);
    assertEqual(model.terms.length, 4);
    assertEqual(model.dependentVariable, 'wage');
    assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0, '不应有阻断诊断');
    assertEqual(model.statistics.find((item) => item.id === 'n').value.value, 120);
    assertEqual(model.statistics.find((item) => item.id === 'r2').value.value, 0.4128);
    assertEqual(model.statistics.find((item) => item.id === 'adj_r2').value.value, 0.3975);
  });

  await test('Stata Logit 的 Coef./Std. err./z 表可解析且不把伪 R² 当 R²', () => {
    const detected = detectSource(STATA_LOGIT_SAMPLE);
    assertEqual(detected.id, 'stata-regress');
    assertTrue(detected.supported);
    const model = parseStata(STATA_LOGIT_SAMPLE);
    assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0, '不应有阻断错误');
    assertEqual(model.terms.length, 4);
    assertEqual(model.metadata.statisticKind, 'z');
    assertEqual(model.terms.find((term) => term.rawName === 'educ').standardError.rawText, '.421508');
    assertEqual(model.statistics.find((item) => item.id === 'n').value.value, 120);
    assertEqual(model.statistics.filter((item) => item.id === 'r2').length, 0, 'Pseudo R-squared 不得当作 R²');
  });

  await test('Stata 生存模型 No. of observations 与 z 表可解析', () => {
    const model = parseStata(STATA_SURVIVAL_SAMPLE);
    assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0, '不应有阻断错误');
    assertEqual(model.terms.length, 3);
    assertEqual(model.metadata.command, 'stcox educ exper tenure, nohr');
    assertEqual(model.metadata.statisticKind, 'z');
    assertEqual(model.statistics.find((item) => item.id === 'n').value.value, 120);
    assertEqual(model.statistics.filter((item) => item.id === 'r2').length, 0, '原文没有 R²，不得补造');
  });

  await test('Stata 无置信区间列的四字段系数表可解析', () => {
    const text = STATA_SAMPLE
      .replace('Coefficient  Std. err.      t    P>|t|     [95% conf. interval]', 'Coefficient  Std. err.      t    P>|t|')
      .replace(/(\s+[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?){6}$/gm, (line) => line.trim().split(/\s+/).slice(0, 4).join('   '));
    const model = parseStata(text);
    assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0, '不应有阻断错误');
    assertEqual(model.terms.length, 4);
    assertEqual(model.terms.find((term) => term.rawName === 'educ').pValue.rawText, '0.001');
  });

  await test('Stata N 科学计数法按完整原文解析', () => {
    const text = STATA_SAMPLE.replace('Number of obs   =       120', 'Number of obs   =     1.2e+03');
    const model = parseStata(text);
    assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0, '不应有阻断错误');
    const n = model.statistics.find((item) => item.id === 'n');
    assertEqual(n.value.value, 1200);
    assertEqual(n.value.rawText, '1.2e+03');
  });

  await test('Stata 不等号 p 值不被格式化为普通小数', () => {
    const model = parseStata(withP(STATA_SAMPLE, '<0.001'));
    const educ = model.terms.find((term) => term.rawName === 'educ');
    assertEqual(educ.pValue.rawText, '<0.001');
    assertEqual(educ.pValue.operator, '<');
    [1, 3, 6].forEach((decimals) => {
      assertEqual(formatNumber(educ.pValue, decimals), '<0.001', `${decimals} 位小数时不等号丢失`);
    });
    const row = formattedWithNotes(model, {}).rows.find((item) => item.id === 'educ');
    assertEqual(row.pValue, '<0.001');
    assertEqual(row.stars, '***');
  });

  await test('小系数不得显示成 0', () => {
    const text = formatNumber(createNumericField('1.23e-4', 1), 3);
    assertTrue(text !== '0.000', `科学计数法系数被压成零：${text}`);
  });

  await test('不得补零伪造精度', () => {
    const text = formatNumber(createNumericField('0.42', 1), 3);
    assertTrue(text !== '0.420', `原值被补零：${text}`);
  });

  await test('p=0.000 判定为 p<0.01 且不宣称真实为零', () => {
    const significance = resolveSignificance(createNumericField('0.000', 1));
    assertEqual(significance.stars, '***');
    assertTrue(!significance.uncertain);
    const model = parseStata(STATA_SAMPLE);
    const formatted = formattedWithNotes(model, {});
    assertTrue(formatted.note.includes('不代表真实 p 值为零'));
  });

  await test('p=0.050 默认模式按打印值加一颗星', () => {
    const model = parseStata(withP(STATA_SAMPLE, '0.050'));
    const formatted = formattedWithNotes(model, {});
    const educ = formatted.rows.find((row) => row.id === 'educ');
    assertEqual(educ.stars, '*');
    assertTrue(!educ.uncertain);
    assertTrue(!model.diagnostics.some((item) => item.code === 'UNCERTAIN_SIGNIFICANCE' && item.field === 'educ'));
    assertTrue(formatted.note.includes('星号依据原文打印的 p 值'));
  });

  await test('默认关闭星号与自动表注，但保留手动表注', () => {
    const model = parseStata(STATA_SAMPLE);
    const formatted = buildFormattedTable(model, { note: '手动说明。' });
    const educ = formatted.rows.find((row) => row.id === 'educ');
    assertEqual(formatted.showSignificanceStars, false);
    assertEqual(formatted.showAutoNote, false);
    assertEqual(educ.stars, '');
    assertTrue(!educ.cells.join('').includes('***'), '系数单元格不应带星号');
    assertEqual(formatted.note, '手动说明。');
  });

  await test('开启星号后按模式加星并写入自动表注', () => {
    const model = parseStata(STATA_SAMPLE);
    const formatted = buildFormattedTable(model, {
      showSignificanceStars: true,
      showAutoNote: true,
    });
    const educ = formatted.rows.find((row) => row.id === 'educ');
    assertEqual(educ.stars, '***');
    assertTrue(formatted.note.includes('星号依据原文打印的 p 值'));
  });

  await test('关闭自动表注只移除自动说明，不影响星号与手动表注', () => {
    const model = parseStata(STATA_SAMPLE);
    const formatted = buildFormattedTable(model, {
      showSignificanceStars: true,
      showAutoNote: false,
      note: '手动说明。',
    });
    const educ = formatted.rows.find((row) => row.id === 'educ');
    assertEqual(educ.stars, '***');
    assertEqual(formatted.note, '手动说明。');
  });

  await test('关闭星号时不产生阈值精度提醒', () => {
    const model = parseStata(withP(STATA_SAMPLE, '0.010'));
    buildFormattedTable(model, {
      significanceMode: 'strict',
      showSignificanceStars: false,
      showAutoNote: true,
    });
    assertTrue(!model.diagnostics.some((item) => item.code === 'UNCERTAIN_SIGNIFICANCE'), '隐藏星号时不应添加星号精度提醒');
  });

  await test('p=0.049 加两颗星', () => {
    const significance = resolveSignificance(createNumericField('0.049', 1));
    assertEqual(significance.stars, '**');
    assertTrue(!significance.uncertain);
  });

  await test('p=0.100 默认模式按打印值不加星', () => {
    const significance = resolveSignificance(createNumericField('0.100', 1));
    assertEqual(significance.stars, '');
    assertTrue(!significance.uncertain);
  });

  await test('p=0.010 默认模式按打印值加两颗星', () => {
    const significance = resolveSignificance(createNumericField('0.010', 1));
    assertEqual(significance.stars, '**');
    assertTrue(!significance.uncertain);
  });

  await test('0.010 默认模式 → **', () => {
    const significance = resolveSignificance(createNumericField('0.010', 1), 'printed');
    assertEqual(significance.stars, '**');
    assertTrue(!significance.uncertain);
  });

  await test('0.010 严格模式 → 无星且提醒', () => {
    const significance = resolveSignificance(createNumericField('0.010', 1), 'strict');
    assertEqual(significance.stars, '');
    assertTrue(significance.uncertain);
    const model = parseStata(withP(STATA_SAMPLE, '0.010'));
    const formatted = formattedWithNotes(model, { significanceMode: 'strict' });
    assertEqual(formatted.rows.find((row) => row.id === 'educ').stars, '');
    assertTrue(formatted.note.includes('严格模式：仅当 p 值区间两端同级时才给星'));
    assertHasDiagnostic(model, 'UNCERTAIN_SIGNIFICANCE', 'warning');
  });

  await test('0.050 默认模式 → *', () => {
    const significance = resolveSignificance(createNumericField('0.050', 1), 'printed');
    assertEqual(significance.stars, '*');
    assertTrue(!significance.uncertain);
  });

  await test('0.050 严格模式 → 无星且提醒', () => {
    const significance = resolveSignificance(createNumericField('0.050', 1), 'strict');
    assertEqual(significance.stars, '');
    assertTrue(significance.uncertain);
  });

  await test('0.100 默认模式 → 无星', () => {
    const significance = resolveSignificance(createNumericField('0.100', 1), 'printed');
    assertEqual(significance.stars, '');
    assertTrue(!significance.uncertain);
  });

  await test('0.100 严格模式 → 无星且提醒', () => {
    const significance = resolveSignificance(createNumericField('0.100', 1), 'strict');
    assertEqual(significance.stars, '');
    assertTrue(significance.uncertain);
  });

  await test('缺失 N、R²、调整 R² 只提醒不阻断', () => {
    const model = parseStata(sampleWithoutStats());
    assertEqual(model.statistics.length, 0);
    assertEqual(model.diagnostics.filter((item) => item.code === 'MISSING_STATISTIC').length, 3);
    assertTrue(!hasBlockingDiagnostics(model), '缺失统计量不应阻断导出');
  });

  await test('空输入阻断', () => {
    const model = parseStata('   \n');
    assertHasDiagnostic(model, 'EMPTY_INPUT');
    assertTrue(hasBlockingDiagnostics(model));
  });

  await test('识别 R summary(lm) 输出', () => {
    const detected = detectSource(R_SAMPLE);
    assertEqual(detected.id, 'r-summary-lm');
    assertTrue(detected.supported);
  });

  await test('R 正常样本解析出 4 个系数项且不补造 N', () => {
    const model = parseRsummary(R_SAMPLE);
    assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0, '不应有阻断错误');
    assertEqual(model.terms.length, 4);
    assertEqual(model.dependentVariable, 'wage');
    assertEqual(model.statistics.length, 2);
    assertEqual(model.statistics.find((item) => item.id === 'r2').value.value, 0.4128);
    assertEqual(model.statistics.find((item) => item.id === 'adj_r2').value.value, 0.3975);
    assertEqual(model.statistics.filter((item) => item.id === 'n').length, 0, '原文没有 N，不得补造');
    assertTrue(model.diagnostics.some((item) => item.code === 'MISSING_STATISTIC' && item.field === 'n' && item.severity === 'warning'));
    assertEqual(model.metadata.standardError.kind, 'standard');
  });

  await test('R summary(glm) 的 z 系数表可解析且不补造 N/R²', () => {
    const detected = detectSource(R_GLM_SAMPLE);
    assertEqual(detected.id, 'r-summary-lm');
    assertTrue(detected.supported);
    const model = parseRsummary(R_GLM_SAMPLE);
    assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0, '不应有阻断错误');
    assertEqual(model.sourceFormat, 'r-summary-glm');
    assertEqual(model.dependentVariable, 'y');
    assertEqual(model.metadata.statisticKind, 'z');
    assertEqual(model.terms.length, 3);
    assertEqual(model.terms.find((term) => term.rawName === 'x1').standardError.rawText, '0.42151');
    assertEqual(model.statistics.filter((item) => item.id === 'n').length, 0, '原文没有 N，不得补造');
    assertEqual(model.statistics.filter((item) => item.id === 'r2').length, 0, '原文没有 R²，不得补造');
  });

  await test('R coxph 风险比表不会被误判为 lm/glm 系数表', () => {
    const text = `Call:
coxph(formula = Surv(time, status) ~ age + sex, data = df)

  n= 120, number of events= 45

             coef exp(coef) se(coef)     z Pr(>|z|)
age       0.4827     1.6205   0.1215 3.97 0.00007 ***
sex      -0.3272     0.7209   0.0813 4.03 0.00006 ***

         exp(coef) exp(-coef) lower .95 upper .95
age           1.6205     0.6171    1.2778     2.0554`;
    assertEqual(detectSource(text).supported, false);
  });

  await test('R 多数值列造成的歧义行必须阻断', () => {
    const text = R_GLM_SAMPLE.replace('x1            1.48273    0.42151   3.518 0.000639 ***', 'x1 0.1 0.01 10 0.001 0.08 0.12');
    const model = parseRsummary(text);
    assertHasDiagnostic(model, 'AMBIGUOUS_COEFFICIENT_ROW');
    assertTrue(hasBlockingDiagnostics(model));
    assertTrue(!model.terms.some((term) => term.rawName === 'x1 0.1 0.01'), '不得把多余数字并入变量名');
  });

  await test('R 星号列被剥离且系数原文保留', () => {
    const model = parseRsummary(R_SAMPLE);
    const educ = model.terms.find((term) => term.rawName === 'educ');
    assertEqual(educ.coefficient.rawText, '1.48273');
    assertEqual(educ.standardError.rawText, '0.42151');
    assertEqual(educ.tValue.rawText, '3.518');
    assertEqual(educ.pValue.rawText, '0.000639');
    assertEqual(educ.sourceLineStart, lineIndexOf(R_SAMPLE, '0.000639'));
    const tenure = model.terms.find((term) => term.rawName === 'tenure');
    assertEqual(tenure.coefficient.rawText, '-0.04821');
    assertEqual(tenure.pValue.rawText, '0.0834');
  });

  await test('R 的 p< 2e-16 两种空格写法都保留不等号并判为三星', () => {
    for (const pToken of ['< 2e-16', '<2e-16']) {
      const text = R_SAMPLE.replace('9.65e-05', pToken);
      const model = parseRsummary(text);
      assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0, `${pToken} 不应产生阻断错误`);
      const exper = model.terms.find((term) => term.rawName === 'exper');
      assertEqual(exper.pValue.rawText, pToken);
      assertEqual(exper.pValue.operator, '<');
      const formatted = formattedWithNotes(model, {});
      const row = formatted.rows.find((item) => item.id === 'exper');
      assertEqual(row.stars, '***');
      assertEqual(row.pValue, pToken);
      assertTrue(!row.uncertain);
    }
  });

  await test('R 多模型阻断', () => {
    const model = parseRsummary(`${R_SAMPLE}\n\n${R_SAMPLE}`);
    assertHasDiagnostic(model, 'MULTIPLE_MODELS');
    assertTrue(hasBlockingDiagnostics(model));
  });

  await test('R 缺 R² 只提醒不阻断', () => {
    const text = R_SAMPLE.replace(/Multiple R-squared:\s*0\.4128/, '').replace(/Adjusted R-squared:\s*0\.3975/, '');
    const model = parseRsummary(text);
    assertEqual(model.statistics.filter((item) => item.id === 'r2').length, 0);
    assertTrue(model.diagnostics.some((item) => item.code === 'MISSING_STATISTIC' && item.severity === 'warning'));
    assertTrue(!hasBlockingDiagnostics(model), '缺失 R² 不应阻断导出');
  });

  await test('R 系数行字段损坏阻断', () => {
    const text = R_SAMPLE.replace('0.42151', 'abc');
    assertHasDiagnostic(parseRsummary(text), 'INVALID_COEFFICIENT_NUMBER');
  });

  await test('R 非有限系数阻断', () => {
    const model = parseRsummary(R_SAMPLE.replace('1.48273', '1e999'));
    assertHasDiagnostic(model, 'INVALID_COEFFICIENT_NUMBER');
    assertTrue(hasBlockingDiagnostics(model));
    assertTrue(!model.terms.some((term) => term.rawName === 'educ'), '非有限系数不得进入表格');
  });

  await test('R 非有限 R² 阻断', () => {
    const model = parseRsummary(R_SAMPLE.replace('Multiple R-squared:  0.4128', 'Multiple R-squared:  1e999'));
    assertHasDiagnostic(model, 'INVALID_STATISTIC');
    assertTrue(hasBlockingDiagnostics(model));
    assertEqual(model.statistics.filter((item) => item.id === 'r2').length, 0, '无效 R² 不得进入统计量');
  });

  await test('R N 千分位只接受合法三位分组', () => {
    const model = parseRsummary(`Number of obs   = 1,2\n${R_SAMPLE}`);
    assertEqual(model.statistics.filter((item) => item.id === 'n').length, 0);
    assertTrue(!model.statistics.some((statistic) => statistic.value.value === 12), '1,2 不应被读成 12');
    const valid = parseRsummary(`Number of obs   = 1,234\n${R_SAMPLE}`);
    assertEqual(valid.statistics.find((item) => item.id === 'n').value.value, 1234);
  });

  await test('R 折行降级为提醒且不阻断', () => {
    const text = R_SAMPLE.replace(
      'educ         1.48273    0.42151   3.518 0.000639 ***',
      'educ\n                     0.42151   3.518 0.000639 ***',
    );
    const model = parseRsummary(text);
    assertTrue(model.diagnostics.some((item) => item.code === 'WRAPPED_COEFFICIENT_ROW' && item.severity === 'warning'));
    assertTrue(!hasBlockingDiagnostics(model));
    assertEqual(model.terms.length, 3);
  });

  await test('识别 Python statsmodels 摘要', () => {
    const detected = detectSource(PYTHON_SAMPLE);
    assertEqual(detected.id, 'python-statsmodels');
    assertTrue(detected.supported);
  });

  await test('statsmodels 正常样本解析出 4 个系数项', () => {
    const model = parseStatsmodels(PYTHON_SAMPLE);
    assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0, '不应有阻断错误');
    assertEqual(model.terms.length, 4);
    assertEqual(model.dependentVariable, 'lwage');
    assertEqual(model.statistics.find((item) => item.id === 'n').value.value, 526);
    assertEqual(model.statistics.find((item) => item.id === 'r2').value.value, 0.256);
    assertEqual(model.statistics.find((item) => item.id === 'adj_r2').value.value, 0.25);
    assertEqual(model.metadata.standardError.kind, 'standard');
    const educ = model.terms.find((term) => term.rawName === 'educ');
    assertEqual(educ.coefficient.rawText, '0.0856');
    assertEqual(educ.pValue.value, 0);
    assertEqual(educ.sourceLineStart, lineIndexOf(PYTHON_SAMPLE, '0.0856'));
  });

  await test('statsmodels 无截距模型保留未居中 R² 并在表格中提示不可直接比较', () => {
    const text = `OLS Regression Results
==============================================================================
Dep. Variable:                      y   R-squared (uncentered):                   0.321
Model:                            OLS   Adj. R-squared (uncentered):              0.318
No. Observations:                 400
Covariance Type:            nonrobust
==============================================================================
                 coef    std err          t      P>|t|      [0.025      0.975]
------------------------------------------------------------------------------
x1             0.9168      0.070     13.044      0.000       0.779       1.055
x2            -0.6316      0.125     -5.061      0.000      -0.877      -0.386
==============================================================================`;
    const model = parseStatsmodels(text);
    assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0, '不应有阻断错误');
    const r2 = model.statistics.find((item) => item.id === 'r2');
    const adjustedR2 = model.statistics.find((item) => item.id === 'adj_r2');
    assertEqual(r2.value.value, 0.321);
    assertEqual(adjustedR2.value.value, 0.318);
    assertEqual(r2.label, 'R²（未居中）');
    assertEqual(adjustedR2.label, '调整 R²（未居中）');
    const formatted = formattedWithNotes(model, { fields: ALL_FIELDS });
    assertTrue(formatted.columns.includes('R²（未居中）'));
    assertTrue(formatted.columns.includes('调整 R²（未居中）'));
    assertTrue(formatted.note.includes('不可直接比较'));
  });

  await test('statsmodels GLM/Poisson 标准摘要可解析且不把伪 R² 当 R²', () => {
    const detected = detectSource(PYTHON_GLM_SAMPLE);
    assertEqual(detected.id, 'python-statsmodels');
    assertTrue(detected.supported);
    const model = parseStatsmodels(PYTHON_GLM_SAMPLE);
    assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0, '不应有阻断错误');
    assertEqual(model.modelName, 'GLM y');
    assertEqual(model.metadata.statisticKind, 'z');
    assertEqual(model.terms.length, 4);
    assertEqual(model.statistics.find((item) => item.id === 'n').value.value, 120);
    assertEqual(model.statistics.filter((item) => item.id === 'r2').length, 0, 'Pseudo R-squared 不得当作 R²');
  });

  await test('statsmodels 无置信区间列的四字段系数表可解析', () => {
    const text = `OLS Regression Results
==============================================================================
Dep. Variable:                      y   R-squared:                       0.900
No. Observations:                 120   Adj. R-squared:                  0.890
================================================================================
                   coef    std err          t      P>|t|
--------------------------------------------------------------------------------
const            0.1289      0.106      1.22      0.224
x1              0.0856      0.007     11.77      0.000
x2              0.0214      0.005      4.40      0.000
================================================================================`;
    const model = parseStatsmodels(text);
    assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0, '不应有阻断错误');
    assertEqual(model.terms.length, 3);
    assertEqual(model.terms.find((term) => term.rawName === 'x1').pValue.rawText, '0.000');
    assertEqual(model.statistics.find((item) => item.id === 'r2').value.value, 0.9);
  });

  await test('statsmodels 多数值列造成的歧义行必须阻断', () => {
    const text = `OLS Regression Results
==============================================================================
Dep. Variable:                      y   R-squared:                       0.900
No. Observations:                 120   Adj. R-squared:                  0.890
================================================================================
                   coef    std err          t      P>|t|
--------------------------------------------------------------------------------
x 0.1 0.01 10 0.001 0.08 0.12
================================================================================`;
    const model = parseStatsmodels(text);
    assertHasDiagnostic(model, 'AMBIGUOUS_COEFFICIENT_ROW');
    assertTrue(hasBlockingDiagnostics(model));
    assertEqual(model.terms.length, 0, '不得把多余数字并入变量名');
  });

  await test('statsmodels N 科学计数法按完整原文解析', () => {
    const text = PYTHON_SAMPLE.replace('No. Observations:                 526', 'No. Observations:               5.26e+02');
    const model = parseStatsmodels(text);
    assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0, '不应有阻断错误');
    const n = model.statistics.find((item) => item.id === 'n');
    assertEqual(n.value.value, 526);
    assertEqual(n.value.rawText, '5.26e+02');
  });

  await test('statsmodels 多模型阻断', () => {
    const model = parseStatsmodels(`${PYTHON_SAMPLE}\n\n${PYTHON_SAMPLE}`);
    assertHasDiagnostic(model, 'MULTIPLE_MODELS');
    assertTrue(hasBlockingDiagnostics(model));
  });

  await test('statsmodels 系数行字段损坏阻断', () => {
    const text = PYTHON_SAMPLE.replace('0.0856', 'abc');
    assertHasDiagnostic(parseStatsmodels(text), 'INVALID_COEFFICIENT_NUMBER');
  });

  await test('statsmodels 非有限系数阻断', () => {
    const model = parseStatsmodels(PYTHON_SAMPLE.replace('0.0856', '1e999'));
    assertHasDiagnostic(model, 'INVALID_COEFFICIENT_NUMBER');
    assertTrue(hasBlockingDiagnostics(model));
    assertTrue(!model.terms.some((term) => term.rawName === 'educ'), '非有限系数不得进入表格');
  });

  await test('statsmodels 非有限 R² 阻断', () => {
    const model = parseStatsmodels(PYTHON_SAMPLE.replace(/R-squared:\s*0\.256/, 'R-squared:                       1e999'));
    assertHasDiagnostic(model, 'INVALID_STATISTIC');
    assertTrue(hasBlockingDiagnostics(model));
    assertEqual(model.statistics.filter((item) => item.id === 'r2').length, 0, '无效 R² 不得进入统计量');
  });

  await test('statsmodels N 千分位只接受合法三位分组', () => {
    const model = parseStatsmodels(PYTHON_SAMPLE.replace('No. Observations:                 526', 'No. Observations:                 1,2'));
    assertEqual(model.statistics.filter((item) => item.id === 'n').length, 0);
    assertTrue(!model.statistics.some((statistic) => statistic.value.value === 12), '1,2 不应被读成 12');
    const valid = parseStatsmodels(PYTHON_SAMPLE.replace('No. Observations:                 526', 'No. Observations:                 1,234'));
    assertEqual(valid.statistics.find((item) => item.id === 'n').value.value, 1234);
  });

  await test('statsmodels 折行降级为提醒且不阻断', () => {
    const text = PYTHON_SAMPLE.replace(
      'educ             0.0856      0.007     11.77      0.000       0.071       0.100',
      'educ\n                     0.0856      0.007     11.77      0.000       0.071       0.100',
    );
    const model = parseStatsmodels(text);
    assertTrue(model.diagnostics.some((item) => item.code === 'WRAPPED_COEFFICIENT_ROW' && item.severity === 'warning'));
    assertTrue(!hasBlockingDiagnostics(model));
    assertEqual(model.terms.length, 3);
  });

  await test('statsmodels 缺 R² 只提醒不阻断', () => {
    const text = PYTHON_SAMPLE.replace(/R-squared:\s*0\.256/, '').replace(/Adj\. R-squared:\s*0\.250/, '');
    const model = parseStatsmodels(text);
    assertEqual(model.statistics.filter((item) => item.id === 'n').length, 1);
    assertTrue(model.diagnostics.some((item) => item.code === 'MISSING_STATISTIC' && item.severity === 'warning'));
    assertTrue(!hasBlockingDiagnostics(model), '缺失 R² 不应阻断导出');
  });

  await test('statsmodels 缺系数表阻断', () => {
    const text = '                            OLS Regression Results\n==============================================================================\nDep. Variable:                      y   R-squared:                       0.900';
    const model = parseStatsmodels(text);
    assertHasDiagnostic(model, 'COEFFICIENT_TABLE_NOT_FOUND');
    assertTrue(hasBlockingDiagnostics(model));
  });

  await test('混合多个模型阻断', () => {
    const model = parseStata(`${STATA_SAMPLE}\n\n${STATA_SAMPLE}`);
    assertHasDiagnostic(model, 'MULTIPLE_MODELS');
    assertTrue(hasBlockingDiagnostics(model));
  });

  await test('omitted 行提醒且不阻断', () => {
    const text = STATA_SAMPLE.replace('     tenure |   -.0482137   .0276118    -1.75   0.083    -.1029083    .0064809', '     tenure |          0  (omitted)');
    const model = parseStata(text);
    assertHasDiagnostic(model, 'UNSUPPORTED_COEFFICIENT_ROW', 'warning');
    assertTrue(!hasBlockingDiagnostics(model), 'omitted 行不应阻断导出');
  });

  await test('截断变量名提醒且不阻断', () => {
    const text = STATA_SAMPLE.replace('      exper |', '  very_lo~n |');
    const model = parseStata(text);
    assertHasDiagnostic(model, 'TRUNCATED_VARIABLE', 'warning');
    assertTrue(!hasBlockingDiagnostics(model), '截断变量名不应阻断导出');
    assertTrue(model.terms.some((term) => term.rawName === 'very_lo~n'), '截断变量行应照常进表');
  });

  await test('系数行字段损坏阻断', () => {
    const text = withP(STATA_SAMPLE, '0.001x');
    assertHasDiagnostic(parseStata(text), 'INVALID_COEFFICIENT_NUMBER');
  });

  await test('Stata 非有限 p 值阻断', () => {
    const model = parseStata(withP(STATA_SAMPLE, '1e999'));
    assertHasDiagnostic(model, 'INVALID_COEFFICIENT_NUMBER');
    assertTrue(hasBlockingDiagnostics(model));
    assertTrue(!model.terms.some((term) => term.rawName === 'educ'), '非有限 p 值不得进入表格');
  });

  await test('Stata 无效 R² 阻断', () => {
    const model = parseStata(STATA_SAMPLE.replace(/R-squared\s*=\s*0\.4128/, 'R-squared         =    not-a-number'));
    assertHasDiagnostic(model, 'INVALID_STATISTIC');
    assertTrue(hasBlockingDiagnostics(model));
    assertEqual(model.statistics.filter((item) => item.id === 'r2').length, 0, '无效 R² 不得进入统计量');
  });

  await test('Stata N 千分位只接受合法三位分组', () => {
    const model = parseStata(STATA_SAMPLE.replace('Number of obs   =       120', 'Number of obs   =       1,2'));
    assertEqual(model.statistics.filter((item) => item.id === 'n').length, 0);
    assertTrue(!model.statistics.some((statistic) => statistic.value.value === 12), '1,2 不应被读成 12');
    const valid = parseStata(STATA_SAMPLE.replace('Number of obs   =       120', 'Number of obs   =       1,234'));
    assertEqual(valid.statistics.find((item) => item.id === 'n').value.value, 1234);
  });

  await test('重复变量标识阻断', () => {
    const text = STATA_SAMPLE.replace('      exper |', '       educ |');
    assertHasDiagnostic(parseStata(text), 'DUPLICATE_VARIABLE');
  });

  await test('超过 50 个系数项阻断', () => {
    const model = parseStata(manyTerms(51));
    assertHasDiagnostic(model, 'TOO_MANY_TERMS');
    assertTrue(model.diagnostics.find((item) => item.code === 'TOO_MANY_TERMS').message.includes('50'), '提示应写明上限 50');
    assertTrue(hasBlockingDiagnostics(model));
  });

  await test('超过 200 KB 阻断', () => {
    const text = STATA_SAMPLE + ' '.repeat(210 * 1024);
    assertHasDiagnostic(parseStata(text), 'INPUT_TOO_LARGE');
  });

  await test('Robust 标准误元信息保留', () => {
    const text = STATA_SAMPLE.replace('. regress wage educ exper tenure', '. regress wage educ exper tenure, vce(robust)');
    const model = parseStata(text);
    assertEqual(model.metadata.standardError.kind, 'robust');
    const formatted = formattedWithNotes(model, {});
    assertTrue(formatted.note.includes('Robust') || formatted.standardErrorLabel.includes('Robust'));
  });

  await test('N 千分位按整数解析', () => {
    const text = STATA_SAMPLE.replace('Number of obs   =       120', 'Number of obs   =     1,200');
    const model = parseStata(text);
    const n = model.statistics.find((item) => item.id === 'n');
    assertEqual(n.value.value, 1200);
    assertEqual(n.value.rawText, '1,200');
    assertTrue(!model.diagnostics.some((item) => item.code === 'INVALID_STATISTIC'));
    const table = formattedWithNotes(model, {});
    assertEqual(table.statistics.find((item) => item.id === 'n').value, '1200');
  });

  await test('稳健与聚类表注取自真实表格行而非日志路径', () => {
    const logHeader = '      name:  <unnamed>\n       log:  C:\\logs\\02-ols-robust.log\n  log type:  text\n opened on:  23 Nov 2026, 18:35:01\n\n';
    const robustText = `${logHeader}${STATA_SAMPLE.replace(
      '------------------------------------------------------------------------------\n       wage | Coefficient',
      '------------------------------------------------------------------------------\n             |               Robust\n       wage | Coefficient',
    )}`;
    const robustModel = parseStata(robustText);
    assertEqual(robustModel.metadata.standardError.kind, 'robust');
    assertEqual(robustModel.metadata.standardError.sourceLine, lineIndexOf(robustText, 'Robust'));
    const robustNote = formattedWithNotes(robustModel, {}).note;
    assertTrue(robustNote.includes('Robust std. err.'), '表注缺少 Robust');
    assertTrue(!robustNote.includes('.log'), '表注不应包含日志路径');

    const clusterText = STATA_SAMPLE.replace(
      '------------------------------------------------------------------------------\n       wage | Coefficient',
      '                                  (Std. err. adjusted for 80 clusters in firm)\n------------------------------------------------------------------------------\n             |               Robust\n       wage | Coefficient',
    );
    const clusterModel = parseStata(clusterText);
    assertEqual(clusterModel.metadata.standardError.kind, 'cluster');
    assertTrue(clusterModel.metadata.standardError.rawText.includes('80 clusters'));
    assertTrue(formattedWithNotes(clusterModel, {}).note.includes('Clustered std. err.'), '表注缺少 Clustered');
  });

  await test('分组标签行跳过并按变量=层级命名', () => {
    const text = `. regress y x i.region

      Source |       SS           df       MS      Number of obs   =     1,200
-------------+----------------------------------   F(3, 1196)      =    100.00
       Model |   50.0000000         3  16.6666667   R-squared       =    0.5000
    Residual |   50.0000000     1,196  .041806020   Adj R-squared   =    0.4980

------------------------------------------------------------------------------
           y | Coefficient  Std. err.      t    P>|t|     [95% conf. interval]
-------------+----------------------------------------------------------------
           x |   .5000000   .0500000    10.00   0.000     .4000000    .6000000
             |
      region |
          2  |   .1000000   .0200000     5.00   0.000     .0600000    .1400000
          3  |   .2000000   .0200000    10.00   0.000     .1600000    .2400000
             |
       _cons |   1.000000   .1000000    10.00   0.000     .8000000    1.200000
------------------------------------------------------------------------------`;
    const model = parseStata(text);
    assertEqual(model.diagnostics.filter((item) => item.severity === 'error').length, 0);
    assertTrue(!hasBlockingDiagnostics(model));
    assertEqual(model.terms.map((term) => term.rawName).join(','), 'x,region=2,region=3,_cons');
    const region2 = model.terms.find((term) => term.rawName === 'region=2');
    assertEqual(region2.coefficient.value, 0.1);
    assertEqual(region2.pValue.value, 0);
    const table = formattedWithNotes(model, {});
    assertTrue(table.rows.some((row) => row.displayName === 'region=2'));
    assertTrue(table.note.includes('分组变量 region 的基准组未在原文中给出'));
    assertEqual(table.statistics.find((item) => item.id === 'n').value, '1200');
  });

  await test('Stata 折行降级为提醒且不阻断', () => {
    const text = STATA_SAMPLE
      .replace('     tenure |   -.0482137   .0276118    -1.75   0.083    -.1029083    .0064809', '     tenure |   -.0482137   .0276118    -1.75   0.083')
      .replace('      _cons |', '                        -.1029083    .0064809\n      _cons |');
    const model = parseStata(text);
    assertEqual(model.diagnostics.filter((item) => item.code === 'WRAPPED_COEFFICIENT_ROW' && item.severity === 'warning').length, 2);
    assertTrue(!hasBlockingDiagnostics(model));
    assertEqual(model.terms.length, 3);
  });

  await test('长变量名加宽表格仍按分隔符切分', () => {
    const text = STATA_SAMPLE
      .replace('-------------+----------------------------------------------------------------', '----------------------+----------------------------------------------------------------')
      .replace(/^\s+exper \|.*$/m, 'education_years_completed |          0  (omitted)');
    const model = parseStata(text);
    assertTrue(!hasBlockingDiagnostics(model));
    assertEqual(model.terms.map((term) => term.rawName).join(','), 'educ,tenure,_cons');
    assertEqual(model.terms.find((term) => term.rawName === 'tenure').coefficient.value, -0.0482137);
    assertTrue(model.diagnostics.some((item) => item.code === 'UNSUPPORTED_COEFFICIENT_ROW' && item.severity === 'warning'));
  });

  await test('展示名称和小数位格式化', () => {
    const model = parseStata(STATA_SAMPLE);
    const displayNames = { educ: '受教育年限' };
    const formatted = formattedWithNotes(model, { title: '工资方程', decimals: 4, displayNames });
    assertEqual(formatted.title, '工资方程');
    const educ = formatted.rows.find((row) => row.id === 'educ');
    assertEqual(educ.displayName, '受教育年限');
    assertEqual(educ.coefficient, '1.4827');
    assertEqual(educ.pValue, '0.001');
    assertEqual(formatNumber(createNumericField('2.5', 1), 2), '2.5');
  });

  await test('LaTeX 导出为 booktabs 三线表', () => {
    const model = parseStata(STATA_SAMPLE);
    const data = formattedWithNotes(model, { title: '工资方程', decimals: 2, displayNames: { educ: '受教育年限' } });
    const latex = buildLatex(data);
    assertTrue(latex.includes('\\begin{tabular}{lccc}'), '缺少四列表格环境');
    assertTrue(latex.includes('\\toprule') && latex.includes('\\bottomrule'), '缺少顶线或底线');
    assertEqual((latex.match(/\\midrule/g) || []).length, 2, '中横线数量异常');
    assertTrue(latex.includes('受教育年限 & 1.48*** & 0.42 & 0.001'), '系数行内容异常');
    assertTrue(latex.includes('N = 120'), '统计行内容异常');
    assertTrue(latex.includes('\\caption{工资方程}'), '缺少表题');
    assertTrue(latex.includes('\\footnotesize'), '缺少表注');
  });

  await test('LaTeX 特殊字符转义', () => {
    const model = parseStata(STATA_SAMPLE);
    const data = formattedWithNotes(model, { displayNames: { educ: 'a_b & 50%' } });
    const latex = buildLatex(data);
    assertTrue(latex.includes('a\\_b \\& 50\\%'), '特殊字符未转义');
  });

  await test('Markdown 表格结构', () => {
    const model = parseStata(STATA_SAMPLE);
    const data = formattedWithNotes(model, { title: '工资方程', decimals: 2, displayNames: { educ: '受教育年限' } });
    const markdown = buildMarkdown(data);
    assertTrue(markdown.includes('**表：工资方程**'), '缺少表题');
    assertTrue(markdown.includes('| 变量 | 系数 | 标准误 | p 值 |'), '表头异常');
    assertTrue(markdown.includes('| --- | --- | --- | --- |'), '缺少分隔行');
    assertTrue(markdown.includes('| 受教育年限 | 1.48*** | 0.42 | 0.001 |'), '系数行异常');
    assertTrue(markdown.includes('| N = 120 |'), '统计行异常');
    assertTrue(markdown.includes('表注：'), '缺少表注');
  });

  await test('Markdown 管道符转义', () => {
    const model = parseStata(STATA_SAMPLE);
    const data = formattedWithNotes(model, { displayNames: { educ: 'a|b' } });
    assertTrue(buildMarkdown(data).includes('a\\|b'), '管道符未转义');
  });

  await test('Markdown 原始 HTML 与反斜杠转义', () => {
    const model = parseStata(STATA_SAMPLE);
    const data = formattedWithNotes(model, {
      displayNames: { educ: String.raw`a\|b` },
      note: '<img src=x onerror=alert(1)> & co',
    });
    const markdown = buildMarkdown(data);
    assertTrue(!markdown.includes('<img'), '原始 HTML 不得进入 Markdown');
    assertTrue(markdown.includes('&lt;img src=x onerror=alert(1)&gt; &amp; co'), 'HTML 未按实体转义');
    assertTrue(markdown.includes(String.raw`a\\\|b`), '反斜杠与管道符组合未正确转义');
  });

  await test('默认勾选仅显示系数、标准误、p 值与 N', () => {
    const data = formattedWithNotes(parseStata(STATA_SAMPLE), {});
    assertEqual(JSON.stringify(data.fields), JSON.stringify(DEFAULT_FIELDS));
    assertEqual(data.columns.join('|'), '变量|系数|标准误|p 值');
    assertEqual(data.columnKeys.join(','), 'term,coefficient,standardError,pValue');
    assertEqual(data.statistics.map((row) => row.id).join(','), 'n');
    assertEqual(data.rows[0].columnKeys.join(','), 'coefficient,standardError,pValue');
    assertEqual(data.rows[0].cells.length, 4);
    assertTrue(!data.note.includes('自定义列布局'));
  });

  await test('任意勾选组合保持列、单元格与来源一致', () => {
    const fields = { ...DEFAULT_FIELDS, coefficient: false, standardError: true, statistic: true, pValue: false, r2: true, adjR2: false, n: false };
    const data = formattedWithNotes(parseStata(STATA_SAMPLE), { fields, decimals: 3 });
    assertEqual(data.columns.join('|'), '变量|标准误|t 值|R²');
    assertEqual(data.columnKeys.join(','), 'term,standardError,statistic,r2');
    const educ = data.rows.find((row) => row.id === 'educ');
    assertEqual(educ.cells.join('|'), 'educ|0.422|3.52|0.413');
    assertEqual(educ.columnKeys.join(','), 'standardError,statistic,r2');
    assertEqual(educ.sources.length, educ.cells.length);
    assertEqual(educ.sources[3], lineIndexOf(STATA_SAMPLE, 'R-squared'));
    assertEqual(data.statistics.length, 0);
    assertEqual(data.rows[1].cells[3], '—');
    assertEqual(data.rows[1].sources[3], null);
  });

  await test('取消系数列时星号移到 p 值', () => {
    const data = formattedWithNotes(parseStata(STATA_SAMPLE), { fields: { ...DEFAULT_FIELDS, coefficient: false } });
    const educ = data.rows.find((row) => row.id === 'educ');
    assertEqual(data.columns.join('|'), '变量|标准误|p 值');
    assertEqual(educ.cells[2], '0.001***');
    assertEqual(educ.stars, '***');
  });

  await test('显式勾选原文缺失统计量时显示占位而不补造', () => {
    const text = R_SAMPLE.split('\n').filter((line) => !line.includes('Multiple R-squared')).join('\n');
    const data = formattedWithNotes(parseRsummary(text), { fields: ALL_FIELDS });
    assertEqual(data.rows[0].cells[5], '—');
    assertEqual(data.rows[0].cells[6], '—');
    assertEqual(data.rows[0].sources[5], null);
    assertEqual(data.rows[0].sources[6], null);
    assertEqual(data.statistics.length, 0);
  });

  await test('零系数时仅已勾选统计量保留为统计行', () => {
    const model = createModel('');
    model.statistics = [
      { id: 'n', label: 'N', value: createNumericField('120', 1) },
      { id: 'r2', label: 'R²', value: createNumericField('0.4128', 2) },
      { id: 'adj_r2', label: '调整 R²', value: createNumericField('0.3975', 2) },
    ];
    const fields = Object.fromEntries(Object.keys(DEFAULT_FIELDS).map((key) => [key, false]));
    fields.r2 = true;
    const data = formattedWithNotes(model, { fields });
    assertEqual(data.columns.join('|'), '变量|R²');
    assertEqual(data.statistics.map((row) => row.id).join(','), 'r2');
    assertEqual(data.statistics[0].cells.join('|'), 'R² = 0.413|');
  });

  await test('全部取消时表格契约仍完整且不生成统计行', () => {
    const fields = Object.fromEntries(Object.keys(DEFAULT_FIELDS).map((key) => [key, false]));
    const data = formattedWithNotes(parseStata(STATA_SAMPLE), { fields });
    assertEqual(data.columns.join('|'), '变量');
    assertEqual(data.columnKeys.join(','), 'term');
    assertEqual(data.statistics.length, 0);
    data.rows.forEach((row) => {
      assertEqual(row.cells.length, 1);
      assertEqual(row.sources.length, 1);
      assertEqual(row.columnKeys.length, 0);
    });
    assertTrue(buildLatex(data).includes('\\begin{tabular}{l}'));
    assertTrue(buildMarkdown(data).includes('| 变量 |'));
  });

  await test('自定义勾选在 DOCX、PNG、LaTeX 与 Markdown 中同步', async () => {
    const fields = { ...DEFAULT_FIELDS, coefficient: false, statistic: true, r2: true, adjR2: false };
    const data = formattedWithNotes(parseStata(STATA_SAMPLE), { fields, title: '勾选一致性' });
    assertEqual(data.columns.join('|'), '变量|标准误|t 值|P>|t||R²');
    const latex = buildLatex(data);
    const markdown = buildMarkdown(data);
    assertTrue(latex.includes('\\begin{tabular}{lcccc}'));
    markdown.split('\n').filter((line) => line.startsWith('| ')).slice(2).forEach((line) => {
      assertEqual(line.split('|').length - 2, 5, `Markdown 行列数异常：${line}`);
    });
    const blob = await createWordBlob(data);
    assertEqual(Array.from(new Uint8Array(await blob.slice(0, 4).arrayBuffer())).join(','), '80,75,3,4');
    const { canvas } = await renderTableCanvas(data, { scale: 1 });
    assertEqual(canvas.width, 800);
    assertTrue(canvas.height > 100);
  });

  await test('全选字段：中文表头、t 值列与常数项命名', () => {
    const model = parseStata(STATA_SAMPLE);
    const data = formattedWithNotes(model, { fields: ALL_FIELDS, decimals: 3 });
    assertEqual(data.fields.coefficient, true);
    assertEqual(data.columnKeys.join(','), 'term,coefficient,standardError,statistic,pValue,r2,adjR2');
    assertEqual(data.columns.join('|'), '变量|系数|标准误|t 值|P>|t||R²|调整 R²');
    const educ = data.rows.find((row) => row.id === 'educ');
    assertEqual(educ.cells[1], '1.483***');
    assertEqual(educ.cells[3], '3.52');
    assertEqual(educ.cells[4], '0.001');
    assertEqual(educ.cells[5], '0.413', 'R² 应取自原文字段');
    assertEqual(educ.cells[6], '0.398', '调整 R² 应取自原文字段');
    assertEqual(data.rows[1].cells[5], '—', 'R² 只占首行');
    assertEqual(data.rows.find((row) => row.id === '_cons').displayName, '常数项');
    assertEqual(data.statistics.map((row) => row.id).join(','), 'n', 'R² 已成列，不再重复统计行');
    assertTrue(data.note.includes('自定义列布局'));
    assertEqual(data.border, 'three-line', '边框默认应为三线表');
    const grid = formattedWithNotes(model, { fields: ALL_FIELDS, border: 'grid' });
    assertEqual(grid.border, 'grid');
    assertTrue(grid.note.includes('全框线网格'), '全框线网格应在表注说明');
  });

  await test('全选字段：statsmodels z 表头与缺失 R² 占位', () => {
    const logit = `                        Logit Regression Results
==============================================================================
Dep. Variable:                      y   No. Observations:                   80
Model:                          Logit   Df Residuals:                       78
==============================================================================
                 coef    std err          z      P>|z|      [0.025      0.975]
------------------------------------------------------------------------------
x1             0.5000      0.2000      2.500      0.012       0.108       0.892
const         -1.0000      0.3000     -3.333      0.001      -1.588      -0.412
==============================================================================`;
    const model = parseStatsmodels(logit);
    assertTrue(!hasBlockingDiagnostics(model));
    assertEqual(model.metadata.statisticKind, 'z');
    const data = formattedWithNotes(model, { fields: ALL_FIELDS });
    assertTrue(data.columns.includes('z 值') && data.columns.includes('P>|z|'), '表头未使用 z 口径');
    assertEqual(data.rows[0].cells[5], '—', '缺失 R² 应显示占位符');
    assertEqual(data.rows[0].cells[6], '—', '缺失调整 R² 应显示占位符');
    assertEqual(data.rows.find((row) => row.id === 'const').displayName, '常数项');
  });

  await test('全选字段在四种导出中保持同一列定义', async () => {
    const data = formattedWithNotes(parseStata(STATA_SAMPLE), { fields: ALL_FIELDS, border: 'grid', title: '样式一致性' });
    const latex = buildLatex(data);
    const markdown = buildMarkdown(data);
    assertTrue(latex.includes('\\begin{tabular}{|l|c|c|c|c|c|c|}'), 'LaTeX 列定义未同步为全框线网格');
    assertTrue(latex.includes('\\hline') && !latex.includes('\\toprule'), '全框线应使用 \\hline 网格线');
    const threeLine = buildLatex(formattedWithNotes(parseStata(STATA_SAMPLE), { fields: ALL_FIELDS }));
    assertTrue(threeLine.includes('\\toprule'), '三线表边框应保持 booktabs');
    markdown.split('\n').filter((line) => line.startsWith('| ')).slice(2).forEach((line) => {
      assertEqual(line.split('|').length - 2, 7, `Markdown 行列数异常：${line}`);
    });
    const blob = await createWordBlob(data);
    assertEqual(Array.from(new Uint8Array(await blob.slice(0, 4).arrayBuffer())).join(','), '80,75,3,4', 'DOCX 签名异常');
    const { canvas } = await renderTableCanvas(data, { scale: 1 });
    assertEqual(canvas.width, 800, 'PNG 画布宽度异常');
    const darkPixels = (target) => {
      const context = target.getContext('2d');
      let best = 0;
      [39, 40, 41].forEach((x) => {
        const pixels = context.getImageData(x, 0, 1, target.height).data;
        let count = 0;
        for (let index = 0; index < pixels.length; index += 4) if (pixels[index] < 200) count += 1;
        best = Math.max(best, count);
      });
      return best;
    };
    const classic = await renderTableCanvas(formattedWithNotes(parseStata(STATA_SAMPLE), {}), { scale: 1 });
    assertTrue(darkPixels(canvas) > 80, '全框线缺少竖线边框');
    assertTrue(darkPixels(canvas) > darkPixels(classic.canvas), '默认三线表不应绘制全框线');
  });

  await test('生成真实 DOCX 压缩包', async () => {
    const model = parseStata(STATA_SAMPLE);
    const blob = await createWordBlob(formattedWithNotes(model, { title: '测试表' }));
    assertTrue(blob.type.includes('officedocument') || blob.type === 'application/zip', 'DOCX 内容类型异常');
    const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    assertEqual(Array.from(head).join(','), '80,75,3,4', '缺少 ZIP 文件签名');
    assertTrue(blob.size > 4000, 'DOCX 体积异常');
  });

  await test('生成 3 倍分辨率 PNG 三线表', async () => {
    const model = parseStata(STATA_SAMPLE);
    const data = formattedWithNotes(model, { title: '图片测试' });
    const blob = await createTablePngBlob(data);
    assertEqual(blob.type, 'image/png');
    const head = new Uint8Array(await blob.slice(0, 24).arrayBuffer());
    assertEqual(Array.from(head.slice(0, 8)).join(','), '137,80,78,71,13,10,26,10', '缺少 PNG 签名');
    const view = new DataView(head.buffer);
    assertEqual(view.getUint32(16), 2400, '图片宽度应为 800×3');
    assertTrue(view.getUint32(20) > 900, `图片高度异常：${view.getUint32(20)}`);
    assertTrue(blob.size > 20000, `PNG 体积异常：${blob.size}`);
  });

  await test('图片预览与导出共用绘制逻辑：1 倍画布按 3 倍等比放大', async () => {
    const model = parseStata(STATA_SAMPLE);
    const data = formattedWithNotes(model, { title: '图片预览' });
    const preview = await renderTableCanvas(data, { scale: 1 });
    const exported = await renderTableCanvas(data, { scale: 3 });
    assertEqual(preview.canvas.width, 800, '预览画布宽度应为 800');
    assertEqual(exported.canvas.width, preview.canvas.width * 3, '导出宽度应为预览的 3 倍');
    assertEqual(exported.canvas.height, preview.canvas.height * 3, '导出高度应为预览的 3 倍');
  });

  await test('首屏输入框为空并显示粘贴要求，不自动载入示例', async () => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.src = '../index.html';
    document.body.append(frame);
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('首页加载超时')), 5000);
        frame.addEventListener('load', () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
      });
      const doc = frame.contentDocument;
      const input = doc.querySelector('#source-input');
      assertTrue(input, '缺少回归输出输入框');
      assertEqual(input.value, '', '首屏不应自动填入示例');
      assertEqual(doc.querySelector('#example-button'), null, '首屏不应提供加载示例按钮');
      assertEqual(doc.querySelector('#example-badge'), null, '移除示例后不应残留示例标记');
      assertEqual(doc.querySelector('#show-significance-stars').checked, false, '显著性星号应默认关闭');
      assertEqual(doc.querySelector('#show-auto-note').checked, false, '自动表注应默认关闭');
      assertEqual(doc.querySelector('#significance-strict').disabled, true, '星号关闭时严格模式应禁用');
      assertTrue(input.placeholder.includes('请粘贴完整的英文单模型回归输出'), '占位文字应说明粘贴完整单模型输出');
      ['Stata', 'statsmodels', 'R', 'Coef.', 'Estimate', 'Std. Err.'].forEach((fragment) => {
        assertTrue(input.placeholder.includes(fragment), `占位文字缺少 ${fragment}`);
      });
      assertTrue(doc.querySelector('#table-preview').textContent.includes('等待回归数据'), '首屏应显示空状态提示');
      const sourceEmpty = doc.querySelector('#source-empty');
      assertEqual(sourceEmpty.hidden, false, '首屏应显示粘贴引导');
      ['支持 Stata、Python statsmodels、R summary', 'Stata：从 . regress / . logit 等命令至系数表结束', 'Python statsmodels：从 OLS/GLM Regression Results 至系数表结束', 'R：从 Call: 至 Signif. codes 或残差信息结束', 'Coef./Estimate', 'Std. Err./Std. Error', 't/z 值和 p 值'].forEach((fragment) => {
        assertTrue(sourceEmpty.textContent.includes(fragment), `可见粘贴引导缺少 ${fragment}`);
      });
      assertEqual(doc.defaultView.getComputedStyle(sourceEmpty).display, 'grid', '粘贴引导应保持当前空白状态样式');
      assertEqual(doc.querySelector('#pa-text').textContent, '等待输入回归数据', '首屏解析状态应等待输入');
      assertEqual(doc.querySelector('#pa-time').textContent, '', '首屏不应显示解析耗时');
      const exportButtons = [...doc.querySelectorAll('.export-actions button')];
      assertEqual(exportButtons.length, 4, '应保留全部四种导出');
      assertTrue(exportButtons.every((button) => button.disabled), '未解析时四个导出按钮都应禁用');

      const source = doc.querySelector('#detected-source');
      const parse = doc.querySelector('#parse-button');
      const diagnostics = doc.querySelector('#diagnostics');
      const note = doc.querySelector('#table-note');
      const border = doc.querySelector('#table-border');
      const table = doc.querySelector('#table-preview');
      const exports = doc.querySelector('.export-actions');
      const png = doc.querySelector('#png-preview-details');
      const following = doc.defaultView.Node.DOCUMENT_POSITION_FOLLOWING;
      assertTrue(source.compareDocumentPosition(parse) & following, '来源识别应位于解析按钮上方');
      assertEqual(doc.querySelector('#diagnostics-details'), null, '查看诊断不应折叠');
      assertEqual(doc.querySelector('#diagnostics-heading')?.textContent, '查看诊断', '应保留查看诊断标题');
      assertEqual(diagnostics.closest('details'), null, '诊断列表应直接展示');
      assertEqual(doc.querySelector('#note-disclosure'), null, '补充表注不应折叠');
      assertEqual(note.closest('details'), null, '补充表注应直接展示');
      assertEqual(border.closest('fieldset'), doc.querySelector('.field-picker'), '边框选择应与统计量勾选同属表格内容区域');
      assertEqual(border.parentElement, doc.querySelector('.field-picker-body'), '边框选择应与表格内容和统计量勾选同一行');
      assertTrue(table.compareDocumentPosition(exports) & following, '导出按钮应位于表格下方');
      assertTrue(exports.compareDocumentPosition(png) & following, '导出按钮应位于图片预览上方');
      assertEqual(doc.querySelector('.preview-help').textContent.trim(), '点击变量名编辑 · 点击统计数值定位原文', '应提示编辑和定位两种操作');

      const viewExamples = doc.querySelector('#view-examples-button');
      const exampleDialog = doc.querySelector('#example-dialog');
      const exampleText = doc.querySelector('#example-text');
      const exampleCounter = doc.querySelector('#example-counter');
      assertEqual(viewExamples.closest('.input-hint'), doc.querySelector('.input-hint'), '查看示例应位于输入提示右侧区域');
      assertTrue(viewExamples.closest('.input-hint').contains(viewExamples), '查看示例应保留在输入提示内');
      viewExamples.click();
      assertEqual(exampleDialog.open, true, '点击查看示例应打开对话框');
      assertEqual(exampleText.textContent, STATA_SAMPLE, '示例弹窗初始应显示 Stata 输出');
      assertEqual(exampleCounter.textContent, '1 / 3', '示例计数应从 1 / 3 开始');
      assertEqual(doc.querySelector('.example-eyebrow'), null, '示例弹窗不应显示左上角蓝色小字');
      assertEqual(doc.defaultView.getComputedStyle(doc.querySelector('#example-dialog-title')).textAlign, 'center', '示例标题应与关闭按钮同行居中');
      assertEqual(exampleDialog.querySelector('.example-dialog-head').firstElementChild.querySelector('.image-dialog-close')?.getAttribute('aria-label'), '关闭示例', '关闭按钮应位于标题行左侧');
      assertEqual(doc.querySelector('.example-keyboard-hint'), null, '翻页按钮之间不应显示键盘提示');
      const exampleActions = exampleDialog.querySelector('.example-dialog-actions');
      assertEqual(doc.querySelector('#example-dialog-note').textContent, '示例仅用于展示输出结构', '示例说明应保持精简');
      assertEqual(exampleActions.children[1], doc.querySelector('#example-dialog-note'), '示例说明应位于左右翻页按钮中间');
      assertEqual(exampleActions.lastElementChild, doc.querySelector('#example-next'), '下一个按钮应保持在右下角');
      assertEqual(input.value, '', '打开示例不应自动填入主输入框');
      assertEqual(doc.querySelector('#example-tab-stata').getAttribute('aria-selected'), 'true', 'Stata 标签应默认选中');
      doc.querySelector('#example-tab-python').click();
      assertEqual(exampleText.textContent, PYTHON_SAMPLE, 'Python 标签应显示 statsmodels 输出');
      assertEqual(exampleCounter.textContent, '2 / 3', 'Python 示例计数应为 2 / 3');
      assertEqual(doc.querySelector('#example-panel').getAttribute('aria-labelledby'), 'example-tab-python', '示例面板应关联当前标签');
      assertEqual(doc.querySelector('#example-tab-python').tabIndex, 0, '当前标签应可键盘聚焦');
      assertEqual(doc.querySelector('#example-tab-stata').tabIndex, -1, '未选中标签应移出 Tab 顺序');
      doc.querySelector('#example-next').click();
      assertEqual(exampleText.textContent, R_SAMPLE, '下一个按钮应切换到 R 输出');
      assertEqual(exampleCounter.textContent, '3 / 3', 'R 示例计数应为 3 / 3');
      doc.querySelector('#example-next').click();
      assertEqual(exampleText.textContent, STATA_SAMPLE, '最后一个示例的下一个按钮应循环到 Stata');
      doc.querySelector('#example-prev').click();
      assertEqual(exampleText.textContent, R_SAMPLE, '第一个示例的上一个按钮应循环到 R');
      exampleDialog.dispatchEvent(new doc.defaultView.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
      assertEqual(exampleText.textContent, PYTHON_SAMPLE, '左方向键应切换到上一个示例');
      exampleDialog.dispatchEvent(new doc.defaultView.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      assertEqual(exampleText.textContent, R_SAMPLE, '右方向键应切换到下一个示例');
      doc.querySelector('.example-dialog .image-dialog-close').click();
      assertEqual(exampleDialog.open, false, '关闭按钮应关闭示例对话框');
      assertEqual(input.value, '', '浏览并关闭示例后主输入框仍应为空');
      viewExamples.click();
      assertEqual(exampleText.textContent, R_SAMPLE, '再次打开应保留上次浏览位置');
      exampleDialog.close();

      input.value = STATA_SAMPLE;
      input.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
      assertEqual(sourceEmpty.hidden, true, '手动输入后应隐藏空白粘贴引导');
      assertEqual(doc.querySelector('#clear-input-button').disabled, false, '手动输入后应启用清空按钮');
      assertEqual(parse.disabled, false, '手动输入后应启用解析按钮');
      assertTrue(exportButtons.every((button) => button.disabled), '手动输入后仍应等待解析');

      await new Promise((resolve, reject) => {
        const parseState = doc.querySelector('#parse-animation');
        const observer = new MutationObserver(() => {
          if (!parseState.classList.contains('is-done')) return;
          observer.disconnect();
          clearTimeout(timer);
          resolve();
        });
        const timer = setTimeout(() => {
          observer.disconnect();
          reject(new Error('手动解析超时'));
        }, 5000);
        observer.observe(parseState, { attributes: true, attributeFilter: ['class'] });
        parse.click();
      });
      assertTrue(exportButtons.every((button) => !button.disabled), '成功解析后应启用导出');
      assertTrue(Boolean(table.querySelector('.regression-table')), '成功解析后应显示预览表格');
      const editName = table.querySelector('button.preview-name');
      assertEqual(editName?.getAttribute('aria-label'), '编辑变量名 educ', '变量应有可发现的编辑入口');
      assertEqual(table.querySelector('tbody input'), null, '默认表格以可编辑文字按钮呈现');
      doc.querySelector('#clear-input-button').click();
      assertEqual(input.value, '', '清空后输入框应为空');
      assertEqual(doc.querySelector('#pa-text').textContent, '等待输入回归数据', '清空后应恢复等待输入');
      assertEqual(doc.querySelector('#pa-time').textContent, '', '清空后应移除旧解析耗时');
      assertEqual(sourceEmpty.hidden, false, '清空后应恢复空白粘贴引导');
      assertEqual(doc.querySelector('#png-preview-canvas').childElementCount, 0, '清空后应移除导出预览');
      assertTrue(exportButtons.every((button) => button.disabled), '清空后四个导出按钮都应禁用');
    } finally {
      frame.remove();
    }
  });

  await test('图片放大预览：打开对话框、渲染放大画布并在关闭后释放', async () => {
    const dialog = document.createElement('dialog');
    const title = document.createElement('h2');
    const content = document.createElement('div');
    dialog.append(title, content);
    document.body.append(dialog);
    try {
      const preview = createImagePreviewDialog({ dialog, content, title });
      const image = document.createElement('div');
      image.dataset.test = 'large-canvas';
      const opened = await preview.open({
        titleText: '图片预览：测试表',
        render: async () => image,
      });
      assertTrue(opened);
      assertEqual(dialog.open, true, '应打开原生对话框');
      assertEqual(title.textContent, '图片预览：测试表');
      assertTrue(content.contains(image), '放大画布应进入对话框');
      preview.close();
      assertEqual(dialog.open, false);
      assertEqual(content.children.length, 0, '关闭后应释放放大画布');
    } finally {
      dialog.remove();
    }
  });

  await test('图片放大预览：渲染失败时显示原因且不阻断关闭', async () => {
    const dialog = document.createElement('dialog');
    const title = document.createElement('h2');
    const content = document.createElement('div');
    dialog.append(title, content);
    document.body.append(dialog);
    try {
      const preview = createImagePreviewDialog({ dialog, content, title });
      const opened = await preview.open({
        titleText: '图片预览：失败测试',
        render: async () => { throw new Error('测试失败'); },
      });
      assertEqual(opened, false);
      assertEqual(dialog.open, true);
      assertTrue(content.textContent.includes('测试失败'), '应显示渲染失败原因');
      preview.close();
      assertEqual(dialog.open, false);
    } finally {
      dialog.remove();
    }
  });

  await test('图片预览随表注同步变化：表注变长画布增高', async () => {
    const model = parseStata(STATA_SAMPLE);
    const shortData = formattedWithNotes(model, { title: '图片预览' });
    const longData = formattedWithNotes(model, { title: '图片预览', note: '这是补充说明。'.repeat(40) });
    const short = await renderTableCanvas(shortData, { scale: 1 });
    const long = await renderTableCanvas(longData, { scale: 1 });
    assertEqual(short.canvas.width, long.canvas.width, '表注不应改变画布宽度');
    assertTrue(long.canvas.height > short.canvas.height, '表注变长后画布应增高');
  });

  await test('零系数按勾选保留原文已有统计量', () => {
    const model = createModel('');
    model.statistics = [
      { id: 'n', label: 'N', value: createNumericField('120', 1) },
      { id: 'r2', label: 'R²', value: createNumericField('0.4128', 2) },
      { id: 'adj_r2', label: '调整 R²', value: createNumericField('0.3975', 2) },
    ];
    const data = formattedWithNotes(model, { fields: ALL_FIELDS });
    assertEqual(data.rows.length, 0);
    assertEqual(data.statistics.map((row) => row.id).join(','), 'n,r2,adj_r2');
    assertEqual(data.statistics.find((row) => row.id === 'r2').cells[0], 'R² = 0.413');
    assertEqual(data.statistics.find((row) => row.id === 'adj_r2').cells[0], '调整 R² = 0.398');
  });

  await test('统计量行首格组合标签与值并保留原文定位', () => {
    const data = formattedWithNotes(parseStata(STATA_SAMPLE), { fields: ALL_FIELDS });
    const n = data.statistics.find((row) => row.id === 'n');
    assertEqual(n.cells.length, data.columns.length);
    assertEqual(n.cells[0], 'N = 120');
    assertTrue(n.cells.slice(1).every((text) => text === ''));
    assertEqual(n.sources[0], lineIndexOf(STATA_SAMPLE, 'Number of obs'));
    assertTrue(n.sources.slice(1).every((line) => line === null));
    const container = document.createElement('div');
    renderPreview(container, data, () => {});
    const row = container.querySelector('.statistic-row');
    assertEqual(row.children.length, 7);
    assertEqual(row.children[0].textContent, 'N = 120');
    assertEqual(row.children[1].textContent, '');
    assertTrue(row.children[0].querySelector('button')?.title.includes('定位到原文'));
  });

  await test('原文定位使用原始数字，并区分同一行的重复数值和统计字段', () => {
    const stata = parseStata(STATA_SAMPLE);
    const source = (model, lineNumber, location) => {
      const range = sourceValueRange(model, lineNumber, location);
      return range && model.sourceLines[lineNumber - 1].slice(range.start, range.end);
    };
    const educ = stata.terms.find((term) => term.id === 'educ');
    assertEqual(source(stata, educ.sourceLineStart, { termId: 'educ', field: 'standardError' }), '.421508');
    assertEqual(source(stata, educ.sourceLineStart, { termId: 'exper', field: 'coefficient' }), null);

    const repeated = STATA_SAMPLE.replace('.421508     3.52   0.001', '.421508     3.52   .421508');
    const duplicate = parseStata(repeated);
    const errorSpan = sourceValueRange(duplicate, educ.sourceLineStart, { termId: 'educ', field: 'standardError' });
    const pSpan = sourceValueRange(duplicate, educ.sourceLineStart, { termId: 'educ', field: 'pValue' });
    assertTrue(errorSpan.end < pSpan.start, '标准误和 p 值应定位到各自的原文列');
    assertEqual(source(duplicate, educ.sourceLineStart, { termId: 'educ', field: 'pValue' }), '.421508');

    const r = parseRsummary(R_SAMPLE);
    const r2 = r.statistics.find((item) => item.id === 'r2');
    assertEqual(source(r, r2.value.sourceLineStart, { statisticId: 'r2' }), '0.4128');
    assertEqual(source(r, r2.value.sourceLineStart, { statisticId: 'adj_r2' }), '0.3975');
    const python = parseStatsmodels(PYTHON_SAMPLE);
    const intercept = python.terms.find((term) => term.rawName === 'Intercept');
    assertEqual(source(python, intercept.sourceLineStart, { termId: intercept.id, field: 'pValue' }), '0.224');
  });

  await test('无统计行时 LaTeX 不输出多余中横线', () => {
    const noStats = formattedWithNotes(parseStata(sampleWithoutStats()), {});
    assertEqual(noStats.statistics.length, 0);
    assertEqual((buildLatex(noStats).match(/\\midrule/g) || []).length, 1);
    const rReport = formattedWithNotes(parseRsummary(R_SAMPLE), { fields: ALL_FIELDS });
    assertEqual(rReport.statistics.length, 0);
    assertEqual((buildLatex(rReport).match(/\\midrule/g) || []).length, 1);
    const grid = formattedWithNotes(parseStata(sampleWithoutStats()), { border: 'grid' });
    assertTrue(!buildLatex(grid).includes('\\midrule'));
  });

  await test('statsmodels 阻断 t/z 混配表头', () => {
    const logit = `                        Logit Regression Results
==============================================================================
Dep. Variable:                      y   No. Observations:                   80
Model:                          Logit   Df Residuals:                       78
==============================================================================
                 coef    std err          z      P>|z|      [0.025      0.975]
------------------------------------------------------------------------------
x1             0.5000      0.2000      2.500      0.012       0.108       0.892
const         -1.0000      0.3000     -3.333      0.001      -1.588      -0.412
==============================================================================`;
    const mixedT = logit.replace('z      P>|z|', 't      P>|z|');
    const mixedZ = logit.replace('z      P>|z|', 'z      P>|t|');
    [mixedT, mixedZ].forEach((text) => {
      const model = parseStatsmodels(text);
      assertTrue(hasBlockingDiagnostics(model));
      assertHasDiagnostic(model, 'COEFFICIENT_TABLE_NOT_FOUND');
    });
  });

  await test('PNG 长单元格换行且不越过相邻列', async () => {
    const edgeFor = (ratios, index) => {
      const total = ratios.reduce((sum, value) => sum + value, 0);
      return 40 + 720 * ratios.slice(0, index).reduce((sum, value) => sum + value, 0) / total;
    };
    const darkPixels = (canvas, left, right, centerY) => {
      const context = canvas.getContext('2d');
      let count = 0;
      for (let y = Math.floor(centerY - 4); y <= Math.ceil(centerY + 4); y += 1) {
        for (let x = Math.ceil(left + 12); x < Math.floor(right - 12); x += 1) {
          const pixel = context.getImageData(x, y, 1, 1).data;
          if (pixel[0] < 200 || pixel[1] < 200 || pixel[2] < 200) count += 1;
        }
      }
      return count;
    };
    const longName = 'a_very_long_variable_name_that_overflows_the_first_column_boundary';
    const classicShort = { title: '', note: '', border: 'grid', columns: ['变量', '系数', '标准误', 'p 值'], rows: [{ cells: ['x', '', '', ''] }], statistics: [] };
    const classicLong = { ...classicShort, rows: [{ cells: [longName, '', '', ''] }] };
    const short = await renderTableCanvas(classicShort, { scale: 1 });
    const long = await renderTableCanvas(classicLong, { scale: 1 });
    assertTrue(long.canvas.height > short.canvas.height, '长变量名应增加行高');
    const classicRowHeight = long.canvas.height - 163;
    assertEqual(darkPixels(long.canvas, edgeFor(PRESET_RATIOS[4], 1), edgeFor(PRESET_RATIOS[4], 2), 104 + classicRowHeight / 2), 0, '长变量名仍绘入系数列');

    const report = { title: '', note: '', border: 'grid', columns: ['变量', '系数', '标准误', 'z 值', 'P>|z|', 'R²', '调整 R²'], rows: [{ cells: ['x', '12345678901234567890', '', '', '', '', ''] }], statistics: [] };
    const reportCanvas = (await renderTableCanvas(report, { scale: 1 })).canvas;
    const reportRowHeight = reportCanvas.height - 163;
    assertTrue(reportRowHeight > 28, '超长数字应增加行高');
    assertEqual(darkPixels(reportCanvas, edgeFor(PRESET_RATIOS[7], 2), edgeFor(PRESET_RATIOS[7], 3), 104 + reportRowHeight / 2), 0, '超长数字仍绘入标准误列');
  });

  await test('表格行列数与来源数组契约完整', () => {
    const logitZ = PYTHON_SAMPLE.replace('t      P>|t|', 'z      P>|z|');
    const datasets = [
      formattedWithNotes(parseStata(STATA_SAMPLE), {}),
      formattedWithNotes(parseStata(STATA_SAMPLE), { fields: ALL_FIELDS }),
      formattedWithNotes(parseStatsmodels(PYTHON_SAMPLE), { fields: ALL_FIELDS }),
      formattedWithNotes(parseStatsmodels(logitZ), { fields: ALL_FIELDS }),
      formattedWithNotes(parseRsummary(R_SAMPLE), { fields: ALL_FIELDS }),
    ];
    datasets.forEach((data) => {
      [...data.rows, ...data.statistics].forEach((row) => {
        assertEqual(row.cells.length, data.columns.length, 'cells 列数异常');
        assertEqual(row.sources.length, data.columns.length, 'sources 列数异常');
      });
      data.rows.forEach((row) => {
        assertEqual(row.sources[0], row.sourceLine, '变量来源行异常');
        assertEqual(row.sources[1], row.sourceLine, '系数来源行异常');
      });
      data.statistics.forEach((row) => {
        assertEqual(row.sources[0], row.sourceLine, '统计量来源行异常');
        assertTrue(row.sources.slice(1).every((line) => line === null), '空白统计格不应有来源');
      });
    });
    const report = datasets[1];
    assertEqual(report.rows[0].sources[5], lineIndexOf(STATA_SAMPLE, 'R-squared'));
    assertEqual(report.rows[0].sources[6], lineIndexOf(STATA_SAMPLE, 'Adj R-squared'));
    assertEqual(report.rows[1].sources[5], null);
    assertEqual(report.rows[1].sources[6], null);
  });

  await test('DOCX 与 PNG 列宽预设保持一致', () => {
    assertEqual(JSON.stringify(PRESET_WIDTHS), JSON.stringify(PRESET_RATIOS));
  });

  await test('主题：applyTheme 切换 data-theme 并广播事件', () => {
    const host = document.createElement('div');
    let detail = null;
    host.addEventListener('regtab-theme-change', (event) => { detail = event.detail; });
    assertEqual(applyTheme(host, 'dark'), 'dark');
    assertEqual(host.dataset.theme, 'dark');
    assertEqual(detail && detail.theme, 'dark');
  });

  await test('主题：toggleTheme 往返切换且初始为浅色', () => {
    const host = document.createElement('div');
    initTheme(host);
    assertEqual(host.dataset.theme, 'light');
    assertEqual(toggleTheme(host), 'dark');
    assertEqual(toggleTheme(host), 'light');
  });

  await test('视图切换：只显示目标面板并标记当前菜单项', () => {
    const home = document.createElement('div');
    const guide = document.createElement('div');
    const indicator = document.createElement('span');
    const makeItem = (target) => {
      const button = document.createElement('button');
      button.dataset.viewTarget = target;
      return button;
    };
    const items = [makeItem('home'), makeItem('guide')];
    const active = switchView({ home, guide }, items, indicator, 'guide');
    assertEqual(home.hidden, true);
    assertEqual(guide.hidden, false);
    assertEqual(active, items[1]);
    assertEqual(items[0].classList.contains('is-active'), false);
    assertEqual(items[1].classList.contains('is-active'), true);
    assertEqual(items[1].getAttribute('aria-current'), 'page');
    assertEqual(indicator.style.left, `${items[1].offsetLeft}px`);
  });

  await test('视图切换：未知视图名时全部隐藏且无激活项', () => {
    const home = document.createElement('div');
    const item = document.createElement('button');
    item.dataset.viewTarget = 'home';
    const active = switchView({ home }, [item], null, 'nope');
    assertEqual(home.hidden, true);
    assertEqual(active, null);
  });

  await test('解析流程：按顺序执行全部步骤并收集结果', async () => {
    const order = [];
    const phases = [1, 2, 3].map((n) => ({
      label: `步骤${n}`,
      run: () => { order.push(n); return n * 10; },
    }));
    const steps = [];
    const outcome = await runParseFlow(phases, { onStep: (index, state) => steps.push([index, state]) });
    assertEqual(outcome.ok, true);
    assertEqual(order.join(','), '1,2,3');
    assertEqual(outcome.results.join(','), '10,20,30');
    assertTrue(typeof outcome.elapsedMs === 'number' && outcome.elapsedMs >= 0);
    assertEqual(steps[0].join('|'), '0|running');
    assertEqual(steps[1].join('|'), '0|done');
    assertEqual(steps[2].join('|'), '1|running');
    assertEqual(steps[5].join('|'), '2|done');
  });

  await test('解析流程：中间步骤抛错时标记失败步骤并保留前序结果', async () => {
    const boom = new Error('第 2 步崩溃');
    const phases = [
      { label: 'a', run: () => 'A' },
      { label: 'b', run: () => { throw boom; } },
      { label: 'c', run: () => 'C' },
    ];
    const steps = [];
    const outcome = await runParseFlow(phases, { onStep: (index, state) => steps.push([index, state]) });
    assertEqual(outcome.ok, false);
    assertEqual(outcome.error, boom);
    assertEqual(outcome.failedStepIndex, 1);
    assertEqual(outcome.results.join(','), 'A');
    assertEqual(steps.at(-1).join('|'), '1|failed');
  });

  await test('解析流程：汇总文案使用真实数值', () => {
    const text = buildParseSummary({ terms: 4, statistics: 3, warnings: 0, elapsedMs: 120 });
    assertEqual(text, '解析完成 · 4 个系数项 · 3 项统计信息 · 0 个提醒 · 0.12s');
  });

  await test('历史记录：新增记录插入队首且字段完整', () => {
    clearHistoryRecords();
    addHistoryRecord({ sourceLabel: 'Stata regress', title: '回归结果', termCount: 4, statisticCount: 3, warningsCount: 0, elapsedMs: 120, resultOk: true, resultMessage: '', sourceText: 'reg y x', settings: { decimals: '3' }, model: null });
    addHistoryRecord({ sourceLabel: 'R summary(lm)', title: '模型 A', termCount: 2, statisticCount: 1, warningsCount: 1, elapsedMs: 340, resultOk: false, resultMessage: '发现 1 个阻断问题，已禁止导出。', sourceText: 'lm()', settings: { decimals: '2' }, model: null });
    const records = getHistoryRecords();
    assertEqual(records.length, 2);
    assertEqual(records[0].sourceLabel, 'R summary(lm)');
    assertEqual(records[1].sourceLabel, 'Stata regress');
    assertEqual(records[0].warningsCount, 1);
    assertEqual(records[0].settings.decimals, '2');
    assertTrue(records[0].id !== records[1].id);
    assertTrue(records[0].time instanceof Date);
  });

  await test('历史记录：按 id 删除且不影响其他记录', () => {
    clearHistoryRecords();
    const a = addHistoryRecord({ sourceLabel: 'A', title: 't', termCount: 1, statisticCount: 1, warningsCount: 0, elapsedMs: 10, resultOk: true, resultMessage: '', sourceText: 'x', settings: {}, model: null });
    const b = addHistoryRecord({ sourceLabel: 'B', title: 't', termCount: 1, statisticCount: 1, warningsCount: 0, elapsedMs: 10, resultOk: true, resultMessage: '', sourceText: 'x', settings: {}, model: null });
    assertEqual(removeHistoryRecord(a.id), true);
    const records = getHistoryRecords();
    assertEqual(records.length, 1);
    assertEqual(records[0].id, b.id);
    assertEqual(removeHistoryRecord('h-不存在'), false);
  });

  await test('历史记录：清空后列表为空', () => {
    clearHistoryRecords();
    addHistoryRecord({ sourceLabel: 'A', title: 't', termCount: 1, statisticCount: 1, warningsCount: 0, elapsedMs: 10, resultOk: true, resultMessage: '', sourceText: 'x', settings: {}, model: null });
    clearHistoryRecords();
    assertEqual(getHistoryRecords().length, 0);
  });

  await test('历史记录：findHistoryRecord 找到或返回 null', () => {
    clearHistoryRecords();
    const record = addHistoryRecord({ sourceLabel: 'A', title: 't', termCount: 1, statisticCount: 1, warningsCount: 0, elapsedMs: 10, resultOk: true, resultMessage: '', sourceText: 'x', settings: {}, model: null });
    assertEqual(findHistoryRecord(record.id), record);
    assertEqual(findHistoryRecord('h-不存在'), null);
  });

  await test('历史视图：时间格式化为本地可读文本', () => {
    assertEqual(formatHistoryTime(new Date(2026, 10, 25, 9, 5, 3)), '2026-11-25 09:05:03');
  });

  await test('历史视图：渲染记录并响应重新打开、删除与清空', () => {
    clearHistoryRecords();
    addHistoryRecord({ sourceLabel: 'Stata regress', title: '回归结果', termCount: 4, statisticCount: 3, warningsCount: 0, elapsedMs: 120, resultOk: true, resultMessage: '', sourceText: 'x', settings: {}, model: null });
    addHistoryRecord({ sourceLabel: 'R summary(lm)', title: '模型 A', termCount: 2, statisticCount: 1, warningsCount: 1, elapsedMs: 200, resultOk: false, resultMessage: '发现 1 个阻断问题，已禁止导出。', sourceText: 'x', settings: {}, model: null });
    const listEl = document.createElement('ul');
    const emptyEl = document.createElement('p');
    const clearBtn = document.createElement('button');
    let reopened = null;
    let deleted = null;
    let cleared = false;
    renderHistoryView(listEl, emptyEl, clearBtn, {
      onReopen: (id) => { reopened = id; },
      onDelete: (id) => { deleted = id; },
      onClear: () => { cleared = true; },
    });
    assertEqual(listEl.children.length, 2);
    assertEqual(emptyEl.hidden, true);
    assertEqual(clearBtn.disabled, false);
    const buttons = listEl.querySelectorAll('button');
    buttons[0].click();
    assertEqual(reopened, getHistoryRecords()[0].id);
    buttons[1].click();
    assertEqual(deleted, getHistoryRecords()[0].id);
    clearBtn.click();
    assertEqual(cleared, true);
    clearHistoryRecords();
    renderHistoryView(listEl, emptyEl, clearBtn, { onReopen: () => {}, onDelete: () => {}, onClear: () => {} });
    assertEqual(listEl.children.length, 0);
    assertEqual(emptyEl.hidden, false);
    assertEqual(clearBtn.disabled, true);
  });

  await test('Toast：显示内容与样式类并自动隐藏', async () => {
    const el = document.createElement('div');
    initToast(el);
    showToast('已复制 LaTeX 代码', 'success', 30);
    assertEqual(el.textContent, '已复制 LaTeX 代码');
    assertTrue(el.className.includes('is-visible'));
    assertTrue(el.className.includes('kind-success'));
    await new Promise((resolve) => setTimeout(resolve, 90));
    assertEqual(el.className.includes('is-visible'), false);
  });

  const tbody = document.querySelector('#results tbody');
  results.forEach((result, index) => {
    const tr = document.createElement('tr');
    [String(index + 1), result.name, result.ok ? '通过' : '失败', result.note].forEach((text) => {
      const td = document.createElement('td');
      td.textContent = text;
      if (text === '通过') td.className = 'passed';
      if (text === '失败') td.className = 'failed';
      tr.append(td);
    });
    tbody.append(tr);
  });
  const failed = results.length - passCount;
  document.querySelector('#summary').textContent = `共 ${results.length} 项：通过 ${passCount}，失败 ${failed}`;
  document.querySelector('#summary').className = failed === 0 ? 'passed' : 'failed';
  window.regTabTestResults = { total: results.length, passed: passCount, failed, results };
}

runTests();
