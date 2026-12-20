import { getHistoryRecords } from './history.js';
import { createIcon } from './ui.js';

export function formatHistoryTime(date) {
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function textLine(className, text, icon, tag = 'span') {
  const line = document.createElement(tag);
  line.className = className;
  if (icon) line.append(createIcon(icon), ' ');
  line.append(text);
  return line;
}

function actionButton(text, icon, className) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.append(createIcon(icon), text);
  return button;
}

export function renderHistoryView(list, empty, clear, { onReopen, onDelete, onClear, count, reopenCount }) {
  const records = getHistoryRecords();
  empty.hidden = records.length > 0;
  clear.disabled = records.length === 0;
  clear.onclick = onClear;
  if (count) count.textContent = records.length;
  if (reopenCount) reopenCount.textContent = records.filter((record) => record.model).length;

  const cards = records.map((record) => {
    const item = document.createElement('li');
    item.className = 'history-item spot';
    item.dataset.recordId = record.id;

    const tile = document.createElement('span');
    tile.className = 'icon-tile';
    tile.append(createIcon('table'));

    const meta = document.createElement('div');
    meta.className = 'history-meta';
    const time = textLine('history-time', formatHistoryTime(record.time), 'clock', 'time');
    time.dateTime = record.time.toISOString();
    meta.append(
      textLine('history-title', record.title, null, 'h3'),
      textLine('history-chip', record.sourceLabel, 'layers'),
      textLine('history-counts', `${record.termCount} 个系数项 · ${record.statisticCount} 项统计信息`, 'table'),
      time,
    );

    const result = record.resultOk
      ? textLine('history-result is-ok', '解析完成', 'check')
      : textLine('history-result is-blocked', '存在阻断问题', 'info');

    const actions = document.createElement('div');
    actions.className = 'history-actions';
    const reopen = actionButton('重新打开', 'play', 'control primary');
    reopen.addEventListener('click', () => onReopen(record.id));
    const remove = actionButton('删除记录', 'trash', 'control');
    remove.addEventListener('click', () => onDelete(record.id, item));
    actions.append(reopen, remove);

    item.append(tile, meta, result, actions);
    return item;
  });
  list.replaceChildren(...cards);
}
