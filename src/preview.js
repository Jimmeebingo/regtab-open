function sourceButton(text, line, onSourceLine, location, className, interaction) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `source-value ${className}`.trim();
  button.textContent = text;
  button.title = `定位到原文第 ${line} 行`;
  button.addEventListener('click', () => onSourceLine(line, location));
  interaction?.bindNumber(button, line);
  return button;
}

function cell(content) {
  const td = document.createElement('td');
  if (content instanceof Node) td.append(content);
  else td.textContent = content;
  return td;
}

function dialogStatus(text) {
  const status = document.createElement('p');
  status.className = 'image-dialog-status';
  status.textContent = text;
  return status;
}

export function createImagePreviewDialog({ dialog, content, title }) {
  let token = 0;

  function reset() {
    token += 1;
    content.replaceChildren();
  }

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  dialog.addEventListener('cancel', reset);
  dialog.addEventListener('close', reset);

  function close() {
    reset();
    if (dialog.open) dialog.close();
  }

  return {
    close,
    async open({ titleText, render }) {
      const current = ++token;
      title.textContent = titleText;
      content.replaceChildren(dialogStatus('正在生成放大预览…'));
      if (!dialog.open) dialog.showModal();
      try {
        const node = await render();
        if (current !== token) return false;
        content.replaceChildren(node);
        return true;
      } catch (error) {
        if (current !== token) return false;
        content.replaceChildren(dialogStatus(`图片放大预览生成失败：${error.message}`));
        return false;
      }
    },
  };
}

export function renderPreview(container, tableData, onSourceLine, interaction) {
  const sourceValue = (text, line, location, className = '') =>
    sourceButton(text, line, onSourceLine, location, className, interaction);
  container.replaceChildren();
  const title = document.createElement('h2');
  title.id = 'table-title-preview';
  title.textContent = tableData.title;

  const table = document.createElement('table');
  table.className = tableData.border === 'grid' ? 'regression-table grid-table' : 'regression-table';
  table.setAttribute('aria-labelledby', 'table-title-preview');
  const thead = document.createElement('thead');
  const headerRow = document.createElement('tr');
  tableData.columns.forEach((column) => {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = column;
    headerRow.append(th);
  });
  thead.append(headerRow);
  table.append(thead);

  const tbody = document.createElement('tbody');
  const pColumn = tableData.columns.findIndex((column) => column === 'p 值' || column.startsWith('P>'));
  tableData.rows.forEach((row) => {
    const tr = document.createElement('tr');
    tr.dataset.termId = row.id;
    tr.append(cell(interaction?.createName(row, tr) ?? row.displayName));
    row.cells.slice(1).forEach((text, index) => {
      const columnIndex = index + 1;
      const line = row.sources[columnIndex];
      if (line === null) {
        tr.append(cell(text));
        return;
      }
      const className = row.uncertain && columnIndex === pColumn ? 'uncertain' : '';
      tr.append(cell(sourceValue(text, line, { termId: row.id, field: row.columnKeys[index] }, className)));
    });
    tbody.append(tr);
  });

  const compact = tableData.border !== 'grid' && tableData.columns.length === 4;
  if (compact) table.classList.add('classic-preview');
  if (!compact) {
    tableData.statistics.forEach((row) => {
      const tr = document.createElement('tr');
      tr.className = 'statistic-row';
      row.cells.forEach((text, index) => {
        const line = row.sources[index];
        tr.append(cell(line === null ? text : sourceValue(text, line, { statisticId: row.id })));
      });
      tbody.append(tr);
    });
  }
  table.append(tbody);

  const note = document.createElement('p');
  note.className = 'table-note';
  note.textContent = tableData.note;
  container.append(title, table);
  if (compact && tableData.statistics.length > 0) {
    const statistics = document.createElement('ul');
    statistics.className = 'preview-statistics';
    statistics.setAttribute('aria-label', '模型统计信息');
    tableData.statistics.forEach(({ id, cells, sources }) => {
      const item = document.createElement('li');
      item.append(sources[0] === null ? cells[0] : sourceValue(cells[0], sources[0], { statisticId: id }));
      statistics.append(item);
    });
    container.append(statistics);
  }
  container.append(note);
}
