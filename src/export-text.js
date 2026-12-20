const LATEX_ESCAPES = {
  '\\': '\\textbackslash{}',
  '&': '\\&',
  '%': '\\%',
  '$': '\\$',
  '#': '\\#',
  '_': '\\_',
  '{': '\\{',
  '}': '\\}',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
};

function escapeLatex(text) {
  return String(text ?? '').replace(/[\\&%$#_{}~^]/g, (character) => LATEX_ESCAPES[character]);
}

function statisticCellLatex(text) {
  return escapeLatex(text).replace(/²/g, '$^2$');
}

export function buildLatex(tableData) {
  const statisticCellLines = tableData.statistics.map((statistic) => {
    const cells = statistic.cells.map(statisticCellLatex);
    return `    ${cells.join(' & ')} \\\\`;
  });

  if (tableData.border === 'grid') {
    const alignment = `|l|${'c|'.repeat(Math.max(0, tableData.columns.length - 1))}`;
    const lines = [
      '\\begin{table}[htbp]',
      '  \\centering',
      `  \\caption{${escapeLatex(tableData.title)}}`,
      `  \\begin{tabular}{${alignment}}`,
      '    \\hline',
      `    ${tableData.columns.map(escapeLatex).join(' & ')} \\\\`,
      '    \\hline',
    ];
    tableData.rows.forEach((row) => {
      lines.push(`    ${row.cells.map(escapeLatex).join(' & ')} \\\\`);
      lines.push('    \\hline');
    });
    statisticCellLines.forEach((line) => {
      lines.push(line);
      lines.push('    \\hline');
    });
    lines.push('  \\end{tabular}');
    lines.push(`  \\par\\smallskip{\\footnotesize ${escapeLatex(tableData.note)}}`);
    lines.push('\\end{table}');
    return lines.join('\n');
  }

  const alignment = `l${'c'.repeat(Math.max(0, tableData.columns.length - 1))}`;
  const lines = [
    '\\begin{table}[htbp]',
    '  \\centering',
    `  \\caption{${escapeLatex(tableData.title)}}`,
    `  \\begin{tabular}{${alignment}}`,
    '    \\toprule',
    `    ${tableData.columns.map(escapeLatex).join(' & ')} \\\\`,
    '    \\midrule',
  ];
  tableData.rows.forEach((row) => {
    lines.push(`    ${row.cells.map(escapeLatex).join(' & ')} \\\\`);
  });
  if (tableData.statistics.length > 0) lines.push('    \\midrule');
  statisticCellLines.forEach((line) => lines.push(line));
  lines.push('    \\bottomrule');
  lines.push('  \\end{tabular}');
  lines.push(`  \\par\\smallskip{\\footnotesize ${escapeLatex(tableData.note)}}`);
  lines.push('\\end{table}');
  return lines.join('\n');
}

function escapeMarkdown(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|');
}

export function buildMarkdown(tableData) {
  const lines = [
    `**表：${escapeMarkdown(tableData.title)}**`,
    '',
    `| ${tableData.columns.map(escapeMarkdown).join(' | ')} |`,
    `| ${tableData.columns.map(() => '---').join(' | ')} |`,
  ];
  tableData.rows.forEach((row) => {
    lines.push(`| ${row.cells.map(escapeMarkdown).join(' | ')} |`);
  });
  tableData.statistics.forEach((statistic) => {
    lines.push(`| ${statistic.cells.map(escapeMarkdown).join(' | ')} |`);
  });
  lines.push('');
  lines.push(`表注：${escapeMarkdown(tableData.note)}`);
  return lines.join('\n');
}