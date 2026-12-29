import { grossFor } from '../calc.js';

export const DEFAULT_SALARY_TARGET = 2_500_000;

export const MAX_SALARY_TARGET = 1_000_000_000;

// The legacy global value is the baseline for all months before the first change.
// ISO year-month keys sort chronologically, including across year boundaries.
export function defaultTargetFor(state, month) {
  let latest = '';
  for (const key of Object.keys(state.targetDefaults || {})) {
    if (key <= month && key > latest) latest = key;
  }
  return latest ? state.targetDefaults[latest] : state.targetSalary ?? DEFAULT_SALARY_TARGET;
}

export function targetFor(state, month) {
  return state.monthlyTargets?.[month] ?? defaultTargetFor(state, month);
}

// Each pair gives the power of ten and the suffix used for display and input.
const TARGET_UNITS = {
  fr: [[6,' M'], [9,' Md']],
  en: [[6,'M'], [9,'B']],
  ko: [[3,'천'], [4,'만'], [8,'억']],
  zh: [[4,'万'], [8,'亿']],
  ja: [[4,'万'], [8,'億']],
  id: [[6,' jt'], [9,' miliar']],
  ru: [[6,' млн'], [9,' млрд']],
  th: [[6,' ล้าน'], [9,' พันล้าน']],
  vi: [[6,' tr'], [9,' tỷ']],
  ar: [[6,' مليون'], [9,' مليار']],
};
const inputUnits = new Map(Object.values(TARGET_UNITS).flat().map(
  ([power, suffix]) => [suffix.trim().toLowerCase(), power]
));

inputUnits.set('ملايين', 6);
inputUnits.set('ألف', 3);
inputUnits.set('آلاف', 3);

// Use the displayed value for agreement, including after rounding a target.
export function arabicWonLabel(number, power = 0) {
  if (!power) return number + ' وون';
  const [unit, dual, plural] = power === 3 ? ['ألف', 'ألفا', 'آلاف']
    : power === 6 ? ['مليون', 'مليونا', 'ملايين'] : ['مليار', 'مليارا', 'مليارات'];
  if (+number === 1) return unit + ' وون';
  if (+number === 2) return dual + ' وون';
  return number + ' ' + (Number.isInteger(+number) && +number >= 3 && +number <= 10 ? plural : unit) + ' وون';
}

export function salaryTargetLabel(value, locale='en-US') {
  const lang = locale.split('-')[0];
  const units = TARGET_UNITS[lang] ?? TARGET_UNITS.en;
  const index = units.findLastIndex(([power]) => value >= 10 ** power);
  const currency = text => lang === 'ko' ? text + '원' : lang === 'ar' ? arabicWonLabel(text) : '₩' + text;
  if (index < 0 || (lang === 'ko' && index === 0 && value % 1000 !== 0)) {
    return currency(value.toLocaleString(locale));
  }
  const [power, suffix] = units[index];
  // Avoid displaying the next unit before its threshold is reached.
  const next = units[index + 1];
  const ceiling = next ? 10 ** (next[0] - power) : Infinity;
  const scaled = Math.min(value / 10 ** power, ceiling - 0.01);
  const number = scaled.toLocaleString(locale, {maximumFractionDigits:2, useGrouping:false});
  return lang === 'ar' ? arabicWonLabel(number, power) : currency(number + suffix);
}

export function salaryGoal(earned, amount) {
  const target = Number.isSafeInteger(amount) && amount > 0 ? Math.min(amount, MAX_SALARY_TARGET) : DEFAULT_SALARY_TARGET;
  const salaryRemaining = Math.max(0, target - earned);
  // Reserve 100% for genuinely reaching the goal.
  const salaryProgress = Math.min(100, Math.floor(Math.max(0, earned) * 100 / target));
  return { target, earned, salaryRemaining, salaryProgress };
}

// Past earnings include premiums. Estimate only the unpaid gap at regular pay.
export function salaryHours(worked, remaining, netHourly) {
  const hoursToTarget = remaining === 0 ? 0
    : netHourly > 0 ? Math.ceil(remaining * 10 / netHourly) / 10 : null;
  const totalHours = hoursToTarget === null ? null
    : Math.round((worked + hoursToTarget) * 10) / 10;
  return { hoursToTarget, totalHours };
}

// Replay earned days in date order. Apply deductions to the running monthly
// gross, just as the pay ring does, and stop inside the first qualifying shift.
export function hoursAtSalaryTarget(earnedDays, target, applyTax, wageFor) {
  let gross = 0, hours = 0;
  for (const day of earnedDays) {
    if (applyTax(gross + day.gross) >= target) {
      const wage = wageFor(day.date);
      // Find the first displayed tenth that reaches the target, accounting
      // for won rounding and fractional effective hours on earlier days.
      let low = Math.round(hours * 10);
      let high = Math.round((hours + day.hours) * 10);
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        const partial = grossFor(Math.max(0, mid / 10 - hours), wage);
        if (applyTax(gross + partial) >= target) high = mid;
        else low = mid + 1;
      }
      return low / 10;
    }
    gross += day.gross;
    hours += day.hours;
  }
  return null;
}

function salaryAmount(input) {
  const text = input.trim().replace(/(?:\s*원|\s+وون)$/, '').replace(/^₩\s*/, '').replace(/[٠-٩]/g, d => d.charCodeAt(0) - 1632)
    .replace('٫', '.').replaceAll('٬', ',');
  if (text === 'ألف') return 1000;
  if (text === 'مليون') return 1000000;
  if (text === 'مليار') return 1000000000;
  if (text === 'مليونا' || text === 'مليونان') return 2000000;
  if (text === 'ألفا' || text === 'ألفان') return 2000;
  const short = /^(\d+)(?:[.,](\d+))?\s*(\p{L}[\p{L}\p{M}]*)$/u.exec(text);
  let amount;
  if (short) {
    const places = inputUnits.get(short[3].toLowerCase());
    if (places === undefined) return null;
    const fraction = short[2] || '';
    if (fraction.length > places) return null;
    amount = Number(short[1] + fraction.padEnd(places, '0'));
  } else {
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)$/.test(text)) return null;
    amount = Number(text.replace(/[, \u00a0\u202f]/g, ''));
  }
  return amount;
}

export function exceedsSalaryLimit(input) {
  return salaryAmount(input) > MAX_SALARY_TARGET;
}

export function parseSalaryTarget(input) {
  const amount = salaryAmount(input);
  return Number.isSafeInteger(amount) && amount > 0 && amount <= MAX_SALARY_TARGET ? amount : null;
}
