// ─────────────────────────────────────────────────────────────────────────────
// domain/log-entries.js — the stored log-entry shape (Phase 2).
//
// A wt4_logs entry is { regHrs, otHrs, hrs, gross, net, eff, shiftOverride?,
// holCreditOverride?, holCreditSource?, sundayCreditOverride?, dayOff?, note? }. LEGACY entries (pre wage-history) carried a
// single {hrs} field; every reader must fall back to it. That fallback used
// to be inlined at five call sites (app.js ×4, export.js ×1) — this is its
// single home now. The stored shape is frozen API: entries written years ago
// must keep computing identically (pinned by the golden liveDisplay suite's
// legacy-entry invariant).
// ─────────────────────────────────────────────────────────────────────────────

// Regular/overtime hours of an entry, with the legacy {hrs} fallback.
export function entryHours(l){
  return {
    reg: l.regHrs !== undefined ? l.regHrs : (l.hrs || 0),
    ot:  l.otHrs  !== undefined ? l.otHrs  : 0,
  };
}

// Zero input hours can represent a double shift, note, credit or day off. Legacy {hrs}
// entries are never zero-days (their regHrs is undefined) — identical to the
// inline checks this replaces.
export function isZeroDay(l){ return l.regHrs===0 && l.otHrs===0; }

// Double shifts store zero regular hours. Days off, notes and preserved
// holiday credits alone don't establish a work start date.
export function isWorked(log){
  if(!log) return false;
  const {reg, ot} = entryHours(log);
  return reg > 0 || ot > 0 || log.shiftOverride === 'double';
}

// Older blank zero-hour records represented days off. Keep them editable.
export function isDayOff(log){
  return !!log && !isWorked(log) && (log.dayOff === true ||
    (isZeroDay(log) && !log.sundayCreditOverride && !log.note?.trim() && log.holCreditOverride === undefined && log.holCreditSource !== 'auto'));
}

export function canSaveDay(log){
  return isWorked(log) || log.sundayCreditOverride === true || log.dayOff === true || !!log.note?.trim()
    || log.holCreditOverride !== undefined || log.holCreditSource === 'auto';
}

export function hasWorkedBy(logs, ds){
  for(const date of Object.keys(logs)){
    if(date <= ds && isWorked(logs[date])) return true;
  }
  return false;
}

// Older versions preserved automatic holidays when auto-credit was disabled.
// A plain manual credit could have the same shape, so keep the original data
// intact and distinguish newly saved manual credits explicitly.
export function isPreservedCredit(log){
  return log?.holCreditOverride === true && isZeroDay(log) && log.hrs === 0
    && !log.dayOff && !log.shiftOverride && !log.note && log.holCreditSource !== 'manual'
    && log.eff > 0;
}

export function splitHolidayLogs(stored){
  const hidden = {};
  let visible = stored;
  const credits = [];
  let firstWork = null;
  for(const ds of Object.keys(stored)){
    if(isPreservedCredit(stored[ds])) credits.push(ds);
    else if((!firstWork || ds < firstWork) && isWorked(stored[ds])) firstWork = ds;
  }
  for(const ds of credits){
    if(firstWork && ds >= firstWork) continue;
    if(visible === stored) visible = {...stored};
    hidden[ds] = stored[ds];
    delete visible[ds];
  }
  return {visible, hidden};
}
