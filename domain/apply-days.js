import { getMonday, isSun, mkds, pd, dowOf } from '../core/dates.js';
import { canSaveDay, isWorked, hasWorkedBy } from './log-entries.js';
import { entryPayIn } from './earnings.js';

const dateKey=d=>mkds(d.getFullYear(),d.getMonth(),d.getDate());

// Use completed Saturdays, including gaps in logging, but never dates before
// the first shift. A short history shouldn't turn a one-off into a pattern.
export function worksSaturdays(logs,today){
  const saturday=pd(today);
  saturday.setDate(saturday.getDate()-1-saturday.getDay());
  let worked=0,total=0;
  for(;total<12;total++){
    const date=dateKey(saturday);
    if(isWorked(logs[date])) worked++;
    else if(!hasWorkedBy(logs,date)) break;
    saturday.setDate(saturday.getDate()-7);
  }
  return total>=4 && worked/total>0.75;
}

export function workdays(source,logs,today,isHol){
  const day=pd(getMonday(source));
  const length=worksSaturdays(logs,today)?6:5;
  const eligible=date=>{
    const weekday=dowOf(date);
    return weekday>=1 && weekday<=length && !isHol(date);
  };
  const week=Array.from({length},()=>{
    const date=dateKey(day);
    day.setDate(day.getDate()+1);
    return date;
  }).filter(eligible);
  return {week,eligible};
}

// The editor stores only exceptions to the weekly shift. Carry the visible
// shift across week boundaries and determine exceptions again for each date.
export function logForDay(env, date, draft, shift){
  const log={...draft};
  delete log.shiftOverride;
  if(isWorked(draft) && shift!==env.shiftFor(date)) log.shiftOverride=shift;
  const holiday=env.isHol(date);
  if(log.dayOff && (holiday || isSun(date))) return null;
  if(holiday || !isSun(date)) delete log.sundayCreditOverride;
  if(!holiday){
    delete log.holCreditOverride;
    delete log.holCreditSource;
  }else if(log.holCreditSource==='auto' &&
      (date<=env.todayStr() || !hasWorkedBy(env.getLogs(),date))){
    return null;
  }
  return canSaveDay(log) ? log : null;
}

// Price against the complete result, including new weekdays for Sunday credit.
export function applyDays(env, dates, draft, shift){
  const logs={...env.getLogs()};
  for(const date of dates){
    const log=logForDay(env,date,draft,shift);
    if(!log) throw new Error('Invalid log for '+date);
    logs[date]=log;
  }
  for(const date of dates){
    const {gross,net,eff}=entryPayIn(env,date,logs);
    Object.assign(logs[date],{gross,net,eff});
  }
  return logs;
}

// Leave later edits (including edits arriving through sync) alone.
export function undoDays(current, dates, before, applied){
  const logs={...current};
  for(const date of dates){
    if(JSON.stringify(logs[date])!==JSON.stringify(applied[date])) continue;
    if(before[date]) logs[date]=before[date];
    else delete logs[date];
  }
  return logs;
}
