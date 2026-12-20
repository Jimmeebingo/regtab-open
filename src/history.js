const records = [];
let seq = 0;

function createId() {
  seq += 1;
  return `h-${Date.now()}-${seq}`;
}

export function addHistoryRecord(entry) {
  const record = {
    id: createId(),
    time: new Date(),
    sourceLabel: entry.sourceLabel,
    title: entry.title,
    termCount: entry.termCount,
    statisticCount: entry.statisticCount,
    warningsCount: entry.warningsCount,
    elapsedMs: entry.elapsedMs,
    resultOk: entry.resultOk,
    resultMessage: entry.resultMessage,
    sourceText: entry.sourceText,
    settings: entry.settings ? { ...entry.settings } : {},
    model: entry.model ?? null,
  };
  records.unshift(record);
  return record;
}

export function getHistoryRecords() {
  return records.slice();
}

export function removeHistoryRecord(id) {
  const index = records.findIndex((record) => record.id === id);
  if (index === -1) return false;
  records.splice(index, 1);
  return true;
}

export function clearHistoryRecords() {
  records.length = 0;
}

export function findHistoryRecord(id) {
  return records.find((record) => record.id === id) || null;
}
