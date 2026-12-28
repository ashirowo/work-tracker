import { grossFor } from '../calc.js';

export const DEFAULT_SALARY_TARGET = 2_500_000;

export const MAX_SALARY_TARGET = 1_000_000_000;

export function salaryTargetLabel(value, locale='en-US') {
  if (value < 1_000_000) return '₩' + value.toLocaleString(locale);
  const billions = value >= 1_000_000_000;
  const scaled = billions ? value / 1_000_000_000 : value / 1_000_000;
  // Keep values just below a billion from rounding to 1,000M.
  const display = billions ? scaled : Math.min(scaled, 999.99);
  return '₩' + display.toLocaleString('en-US', {maximumFractionDigits:2}) + (billions ? 'B' : 'M');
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
  const text = input.trim();
  const short = /^(\d+)(?:[.,](\d+))?\s*([mb])$/i.exec(text);
  let amount;
  if (short) {
    const places = short[3].toLowerCase() === 'b' ? 9 : 6;
    const fraction = short[2] || '';
    if (fraction.length > places) return null;
    amount = Number(short[1] + fraction.padEnd(places, '0'));
  } else {
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return null;
    amount = Number(text.replaceAll(',', ''));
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
