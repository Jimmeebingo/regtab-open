let docxPromise = null;

async function requireDocx() {
  if (window.docx) return window.docx;
  if (!docxPromise) {
    docxPromise = import('../vendor/docx-9.5.1.umd.js').then(() => {
      if (!window.docx) throw new Error('Word 导出组件加载失败。');
      return window.docx;
    });
  }
  return docxPromise;
}

const BODY_FONT = { ascii: 'Times New Roman', hAnsi: 'Times New Roman', eastAsia: '宋体' };
const CONTENT_WIDTH = 9638;
export const PRESET_WIDTHS = {
  4: [3400, 2100, 2100, 2038],
  7: [2800, 1200, 1200, 1000, 1200, 1119, 1119],
};

function columnWidths(count) {
  if (PRESET_WIDTHS[count]) return PRESET_WIDTHS[count];
  const rest = Math.floor((CONTENT_WIDTH - 3400) / Math.max(1, count - 1));
  return [3400, ...Array(Math.max(0, count - 1)).fill(rest)];
}

function cellParagraph(docx, text, options = {}) {
  return new docx.Paragraph({
    alignment: options.alignment ?? docx.AlignmentType.CENTER,
    spacing: { before: 40, after: 40 },
    children: [new docx.TextRun({
      text: String(text),
      bold: options.bold ?? false,
      font: options.font ?? BODY_FONT,
      size: options.size ?? 22,
    })],
  });
}

function makeCell(docx, text, options = {}) {
  return new docx.TableCell({
    width: options.width ? { size: options.width, type: docx.WidthType.DXA } : undefined,
    margins: { top: 60, bottom: 60, left: options.padLeft ?? 80, right: 80 },
    borders: options.header ? {
      bottom: { style: docx.BorderStyle.SINGLE, size: 6, color: '000000' },
    } : undefined,
    children: [cellParagraph(docx, text, options)],
  });
}

function buildDocument(docx, tableData) {
  const noBorder = { style: docx.BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const widths = columnWidths(tableData.columns.length);
  const firstColumnPad = tableData.border === 'grid' ? 160 : 80;

  const header = new docx.TableRow({
    tableHeader: true,
    cantSplit: true,
    children: tableData.columns.map((column, index) => makeCell(docx, column, {
      header: true,
      bold: true,
      width: widths[index],
      padLeft: index === 0 ? firstColumnPad : 80,
      alignment: index === 0 ? docx.AlignmentType.LEFT : docx.AlignmentType.CENTER,
    })),
  });

  const termRows = tableData.rows.map((row) => new docx.TableRow({
    cantSplit: true,
    children: row.cells.map((text, index) => makeCell(docx, text, {
      width: widths[index],
      padLeft: index === 0 ? firstColumnPad : 80,
      alignment: index === 0 ? docx.AlignmentType.LEFT : docx.AlignmentType.CENTER,
    })),
  }));

  const statisticRows = tableData.statistics.map((row) => new docx.TableRow({
    cantSplit: true,
    children: row.cells.map((text, index) => makeCell(docx, text, {
      width: widths[index],
      padLeft: index === 0 ? firstColumnPad : 80,
      alignment: index === 0 ? docx.AlignmentType.LEFT : docx.AlignmentType.CENTER,
    })),
  }));

  const line = { style: docx.BorderStyle.SINGLE, size: 6, color: '000000' };
  const borders = tableData.border === 'grid'
    ? { top: line, bottom: line, left: line, right: line, insideHorizontal: line, insideVertical: line }
    : {
      top: { style: docx.BorderStyle.SINGLE, size: 12, color: '000000' },
      bottom: { style: docx.BorderStyle.SINGLE, size: 12, color: '000000' },
      left: noBorder,
      right: noBorder,
      insideHorizontal: noBorder,
      insideVertical: noBorder,
    };

  const table = new docx.Table({
    width: { size: CONTENT_WIDTH, type: docx.WidthType.DXA },
    columnWidths: widths,
    borders,
    rows: [header, ...termRows, ...statisticRows],
  });

  return new docx.Document({
    creator: 'RegTab',
    title: tableData.title,
    description: '由本地浏览器中的 Stata regress 文本整理生成',
    styles: {
      default: {
        document: { run: { font: BODY_FONT, size: 22 } },
      },
    },
    sections: [{
      properties: {
        page: {
          size: { width: 11906, height: 16838 },
          margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 },
        },
      },
      children: [
        new docx.Paragraph({
          alignment: docx.AlignmentType.CENTER,
          spacing: { after: 240 },
          children: [new docx.TextRun({ text: tableData.title, bold: true, font: BODY_FONT, size: 28 })],
        }),
        table,
        new docx.Paragraph({
          spacing: { before: 160 },
          children: [new docx.TextRun({ text: tableData.note, font: BODY_FONT, size: 22 })],
        }),
      ],
    }],
  });
}

export async function createWordBlob(tableData) {
  const docx = await requireDocx();
  return docx.Packer.toBlob(buildDocument(docx, tableData));
}

export async function downloadWord(tableData) {
  const blob = await createWordBlob(tableData);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const safeTitle = tableData.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'RegTab回归结果';
  anchor.href = url;
  anchor.download = `${safeTitle}.docx`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
