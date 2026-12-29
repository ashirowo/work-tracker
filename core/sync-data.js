// Apply edits made since the last acknowledged snapshot to the latest server
// data. Logs, shift anchors and wage entries are independently keyed by date.
// Concurrent changes to the same record use the last committed edit.
export function equalData(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(key => Object.hasOwn(b, key) && equalData(a[key], b[key]));
}

function mergeRecords(base, edited, remote) {
  const result = { ...remote };
  for (const key of new Set([...Object.keys(base), ...Object.keys(edited)])) {
    if (equalData(base[key], edited[key])) continue;
    if (Object.hasOwn(edited, key)) result[key] = edited[key];
    else delete result[key];
  }
  return result;
}

function byDate(wages = []) {
  return Object.fromEntries(wages.map(row => [row.date, row]));
}

export function applyEdits(base, edited, remote) {
  const result = { ...remote };
  for (const field of new Set([...Object.keys(base), ...Object.keys(edited)])) {
    if (equalData(base[field], edited[field])) continue;
    if (['logs', 'shifts', 'targetDefaults', 'monthlyTargets'].includes(field)) {
      result[field] = mergeRecords(base[field] || {}, edited[field] || {}, remote[field] || {});
    } else if (field === 'wages') {
      const rows = mergeRecords(byDate(base.wages), byDate(edited.wages), byDate(remote.wages));
      result.wages = Object.values(rows).sort((a, b) => a.date.localeCompare(b.date));
    } else if (Object.hasOwn(edited, field)) {
      result[field] = edited[field];
    } else {
      delete result[field];
    }
  }
  return result;
}
