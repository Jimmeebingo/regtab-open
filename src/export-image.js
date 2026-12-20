const LOGICAL_WIDTH = 800;
const MARGIN_X = 40;
const TOP_PAD = 32;
const BOTTOM_PAD = 28;
const TITLE_SIZE = 20;
const BODY_SIZE = 14;
const NOTE_SIZE = 11;
const HEADER_HEIGHT = 30;
const ROW_HEIGHT = 28;
const CELL_PAD_X = 8;
const CELL_LINE_HEIGHT = 18;
const STATS_GAP = 8;
const TITLE_HEIGHT = 26;
const TITLE_GAP = 16;
const NOTE_GAP = 16;
const NOTE_LINE_HEIGHT = 15;
export const PRESET_RATIOS = {
  4: [3400, 2100, 2100, 2038],
  7: [2800, 1200, 1200, 1000, 1200, 1119, 1119],
};

function columnRatios(count) {
  if (PRESET_RATIOS[count]) return PRESET_RATIOS[count];
  const rest = (9638 - 3400) / Math.max(1, count - 1);
  return [3400, ...Array(Math.max(0, count - 1)).fill(rest)];
}
const FONT_STACK = "'Times New Roman', 'SimSun', '宋体', serif";
const DEFAULT_SCALE = 3;
const INK = '#111111';
const NOTE_INK = '#333333';
const GRID_PAD_X = 7;

function setFont(context, size, bold = false) {
  context.font = `${bold ? 'bold ' : ''}${size}px ${FONT_STACK}`;
}

function wrapText(context, text, maxWidth) {
  const lines = [];
  String(text ?? '').split('\n').forEach((paragraph) => {
    let line = '';
    const flush = () => {
      lines.push(line.trimEnd());
      line = '';
    };
    for (const character of paragraph) {
      if (character === ' ') {
        if (line) line += character;
        continue;
      }
      const candidate = line + character;
      if (context.measureText(candidate).width <= maxWidth || !line.trim()) {
        line = candidate;
      } else {
        flush();
        line = character;
      }
    }
    flush();
  });
  const nonEmpty = lines.filter((line) => line.trim());
  return nonEmpty.length > 0 ? nonEmpty : [''];
}

function columnGeometry(count) {
  const ratios = columnRatios(count);
  const contentWidth = LOGICAL_WIDTH - MARGIN_X * 2;
  const total = ratios.reduce((sum, value) => sum + value, 0);
  const edges = [MARGIN_X];
  ratios.forEach((ratio) => {
    edges.push(edges[edges.length - 1] + (contentWidth * ratio) / total);
  });
  return edges;
}

function centeredX(edges, index) {
  return (edges[index] + edges[index + 1]) / 2;
}

function measureCellRow(context, cells, edges, grid, minHeight) {
  const lines = cells.map((text, index) => {
    const leftPad = index === 0 ? (grid ? GRID_PAD_X : 0) : CELL_PAD_X;
    const maxWidth = Math.max(1, edges[index + 1] - edges[index] - leftPad - CELL_PAD_X);
    return wrapText(context, text, maxWidth);
  });
  const lineCount = Math.max(...lines.map((cellLines) => cellLines.length));
  return { lines, height: Math.max(minHeight, lineCount * CELL_LINE_HEIGHT + 10) };
}

function drawCellRow(context, layout, y, edges, leftX) {
  layout.lines.forEach((lines, index) => {
    const alignment = index === 0 ? 'left' : 'center';
    const x = index === 0 ? leftX : centeredX(edges, index);
    const blockHeight = lines.length * CELL_LINE_HEIGHT;
    const firstY = y + (layout.height - blockHeight) / 2 + CELL_LINE_HEIGHT / 2;
    context.textAlign = alignment;
    lines.forEach((line, lineIndex) => {
      context.fillText(line, x, firstY + lineIndex * CELL_LINE_HEIGHT);
    });
  });
}

export async function renderTableCanvas(tableData, options = {}) {
  const scale = Math.min(4, Math.max(1, Number(options.scale ?? DEFAULT_SCALE))) || DEFAULT_SCALE;
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const measureCanvas = document.createElement('canvas');
  const measure = measureCanvas.getContext('2d');
  if (!measure) throw new Error('当前浏览器不支持 Canvas，无法生成图片。');

  setFont(measure, NOTE_SIZE);
  const noteLines = wrapText(measure, tableData.note, LOGICAL_WIDTH - MARGIN_X * 2);
  setFont(measure, TITLE_SIZE, true);
  const titleLines = wrapText(measure, tableData.title, LOGICAL_WIDTH - MARGIN_X * 2);

  const grid = tableData.border === 'grid';
  const statsGap = grid ? 0 : STATS_GAP;
  const leftX = grid ? MARGIN_X + GRID_PAD_X : MARGIN_X;
  const edges = columnGeometry(tableData.columns.length);
  setFont(measure, BODY_SIZE, true);
  const headerLayout = measureCellRow(measure, tableData.columns, edges, grid, HEADER_HEIGHT);
  setFont(measure, BODY_SIZE);
  const termLayouts = tableData.rows.map((row) => measureCellRow(measure, row.cells, edges, grid, ROW_HEIGHT));
  const statisticLayouts = tableData.statistics.map((row) => measureCellRow(measure, row.cells, edges, grid, ROW_HEIGHT));
  const termsHeight = termLayouts.reduce((sum, layout) => sum + layout.height, 0);
  const statsHeight = statisticLayouts.reduce((sum, layout) => sum + layout.height, 0);
  const statsBlock = statsHeight > 0 ? statsGap + statsHeight : 0;
  const tableHeight = headerLayout.height + termsHeight + statsBlock;
  const titleBlock = titleLines.length * TITLE_HEIGHT + TITLE_GAP;
  const noteBlock = NOTE_GAP + noteLines.length * NOTE_LINE_HEIGHT;
  const logicalHeight = Math.ceil(TOP_PAD + titleBlock + tableHeight + noteBlock + BOTTOM_PAD);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(LOGICAL_WIDTH * scale);
  canvas.height = Math.round(logicalHeight * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('当前浏览器不支持 Canvas，无法生成图片。');
  context.scale(scale, scale);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, LOGICAL_WIDTH, logicalHeight);
  context.fillStyle = INK;
  context.textBaseline = 'middle';

  let y = TOP_PAD;

  setFont(context, TITLE_SIZE, true);
  context.textAlign = 'center';
  titleLines.forEach((line) => {
    context.fillText(line, LOGICAL_WIDTH / 2, y + TITLE_HEIGHT / 2);
    y += TITLE_HEIGHT;
  });
  y += TITLE_GAP;

  const tableTop = y;
  const boundaries = [tableTop];
  setFont(context, BODY_SIZE, true);
  drawCellRow(context, headerLayout, y, edges, leftX);
  y += headerLayout.height;
  boundaries.push(y);

  setFont(context, BODY_SIZE);
  termLayouts.forEach((layout) => {
    drawCellRow(context, layout, y, edges, leftX);
    y += layout.height;
    boundaries.push(y);
  });

  if (statisticLayouts.length > 0) y += statsGap;
  statisticLayouts.forEach((layout) => {
    drawCellRow(context, layout, y, edges, leftX);
    y += layout.height;
    boundaries.push(y);
  });

  context.strokeStyle = INK;
  if (grid) {
    context.lineWidth = 1;
    context.beginPath();
    edges.forEach((x) => {
      context.moveTo(x, tableTop);
      context.lineTo(x, y);
    });
    boundaries.forEach((lineY) => {
      context.moveTo(MARGIN_X, lineY);
      context.lineTo(LOGICAL_WIDTH - MARGIN_X, lineY);
    });
    context.stroke();
  } else {
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(MARGIN_X, tableTop);
    context.lineTo(LOGICAL_WIDTH - MARGIN_X, tableTop);
    context.stroke();

    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(MARGIN_X, tableTop + headerLayout.height);
    context.lineTo(LOGICAL_WIDTH - MARGIN_X, tableTop + headerLayout.height);
    context.stroke();

    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(MARGIN_X, y);
    context.lineTo(LOGICAL_WIDTH - MARGIN_X, y);
    context.stroke();
  }

  y += NOTE_GAP;
  context.fillStyle = NOTE_INK;
  setFont(context, NOTE_SIZE);
  context.textAlign = 'left';
  noteLines.forEach((line) => {
    context.fillText(line, MARGIN_X, y + NOTE_LINE_HEIGHT / 2);
    y += NOTE_LINE_HEIGHT;
  });

  return { canvas, logicalHeight };
}

export async function createTablePngBlob(tableData, options = {}) {
  const { canvas } = await renderTableCanvas(tableData, options);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('图片生成失败，浏览器未返回 PNG 数据。'));
    }, 'image/png');
  });
}

export async function downloadPng(tableData, options = {}) {
  const blob = await createTablePngBlob(tableData, options);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const safeTitle = tableData.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'RegTab回归结果';
  anchor.href = url;
  anchor.download = `${safeTitle}.png`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}