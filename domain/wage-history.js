// ─────────────────────────────────────────────────────────────────────────────
// domain/wage-history.js — the wt4_wages timeline (Phase 3).
//
// wt4_wages is [{date:'YYYY-MM-DD', amount}] sorted ascending; the entry
// active on a date is the LAST one dated ≤ it. normalizeWages carries both
// migrations app.js has always applied on read:
//   • legacy scalar wt4_wage → a single initial entry (fromLegacy:true tells
//     the caller to remove the old key);
//   • placeholder 2000-01-01 origin dates → the real 2026-01-01 effective date.
// PURE: callers persist when dirty. app.js writes; export.js reads only — in a
// running app the app path has always migrated before any export runs, so the
// read-only path never observes unmigrated data in practice.
// ─────────────────────────────────────────────────────────────────────────────

export const MINIMUM_WAGES = [
  {date:'2026-01-01', amount:10320},
  {date:'2027-01-01', amount:10700},
];
export const increase2027 = MINIMUM_WAGES.find(row=>row.date==='2027-01-01');

export function minimumWageFor(ds){
  return (MINIMUM_WAGES.findLast(row=>row.date<=ds) ?? MINIMUM_WAGES[0]).amount;
}

export function onboardingWages(ds,amount){
  if(amount===minimumWageFor(ds)) return MINIMUM_WAGES.map(row=>({...row}));
  const start=ds.slice(0,4)+'-01-01';
  return [...MINIMUM_WAGES.filter(row=>row.date<start).map(row=>({...row})),{date:start,amount}];
}

// One-time transition only. Never replace a chosen rate or a scheduled
// change, including a December change that would supersede today's wage.
export function schedule2027(wages,ds){
  if(!wages?.length || ds>'2027-12-31') return null;
  const previous=minimumWageFor('2026-12-31');
  if(wageForIn(wages,ds,null)!==previous ||
     wageForIn(wages,'2026-12-31',null)!==previous ||
     wages.some(w=>w.date.startsWith('2027-') || (w.date>ds && w.amount===increase2027.amount))) return null;
  return [...wages,{...increase2027}].sort((a,b)=>a.date.localeCompare(b.date));
}

export function normalizeWages(raw, legacyScalar, defaultWage=MINIMUM_WAGES[0].amount){
  if(raw){
    let dirty = false;
    raw.forEach(e=>{ if(e.date==='2000-01-01'){e.date=MINIMUM_WAGES[0].date;dirty=true;} });
    return { wages: raw, dirty, fromLegacy: false };
  }
  return {
    wages: [{date:MINIMUM_WAGES[0].date, amount: legacyScalar !== null ? legacyScalar : defaultWage}],
    dirty: true,
    fromLegacy: true,
  };
}

// The wage active on dateStr (last entry dated ≤ it), verbatim app.js wageFor.
export function wageForIn(wages, dateStr, defaultWage){
  let active = defaultWage;
  for(const {date, amount} of wages){
    if(date <= dateStr) active = amount;
    else break;
  }
  return active===undefined ? minimumWageFor(dateStr) : active;
}

// Index of the entry active today — may not be the newest row when a
// future-dated wage change exists (same rule as wageForIn).
export function activeWageIdx(wages, todayStr){
  let idx = 0;
  wages.forEach((w,i)=>{ if(w.date<=todayStr) idx=i; });
  return idx;
}
