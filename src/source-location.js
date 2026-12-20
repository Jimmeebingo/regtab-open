// Resolve a display cell back to its original printed token. A line remains usable
// for navigation when the expected source span cannot be matched exactly.
export function sourceValueRange(model, lineNumber, location) {
  const line = model.sourceLines[lineNumber - 1];
  if (!line || !location) return null;
  const { termId, field } = location;
  const statisticId = location.statisticId ?? ({ r2: 'r2', adjR2: 'adj_r2' })[field];
  if (statisticId) {
    const statistic = model.statistics.find((item) => item.id === statisticId);
    if (statistic?.value.sourceLineStart !== lineNumber) return null;
    const label = {
      n: /\b(?:Number of obs|No\. of observations|No\. Observations)\s*[:=]\s*/i,
      r2: /\b(?:Multiple\s+)?R-squared(?:\s*\(uncentered\))?\s*[:=]\s*/i,
      adj_r2: /\b(?:Adj\.?|Adjusted)\s+R-squared(?:\s*\(uncentered\))?\s*[:=]\s*/i,
    }[statisticId];
    const match = label?.exec(line);
    return match ? printedRange(line, match.index + match[0].length, statistic.value.rawText) : null;
  }

  const term = model.terms.find((item) => item.id === termId);
  if (term?.sourceLineStart !== lineNumber) return null;
  const columns = [
    ['coefficient', term.coefficient],
    ['standardError', term.standardError],
    ['statistic', term.tValue],
    ['pValue', term.pValue],
  ];
  let offset;
  if (model.sourceFormat === 'stata-regress') {
    offset = line.indexOf('|') + 1;
    if (!offset) return null;
  } else {
    const labelLength = term.rawName.trim().split(/\s+/).length;
    const lastNameToken = [...line.matchAll(/\S+/g)][labelLength - 1];
    if (!lastNameToken) return null;
    offset = lastNameToken.index + lastNameToken[0].length;
  }
  for (const [key, numeric] of columns) {
    const next = line.slice(offset).search(/\S/);
    if (next < 0 || !numeric) return null;
    const range = printedRange(line, offset + next, numeric.rawText);
    if (!range) return null;
    if (key === field) return range;
    offset = range.end;
  }
  return null;
}

function printedRange(line, start, printed) {
  const end = start + printed.length;
  if (!line.startsWith(printed, start) || (end < line.length && !/^(?:\s|,(?=\s|$))/.test(line.slice(end)))) return null;
  return { start, end };
}
