import { mkds, pd, dowOf } from '../../core/dates.js';
import { escHTML } from '../dom.js';
import { applyDays, logForDay, undoDays, workdays } from '../../domain/apply-days.js';
import { isWorked } from '../../domain/log-entries.js';

const arrow=path=>`<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const prev=arrow('M15 6l-6 6 6 6'), next=arrow('M9 6l6 6-6 6');
const check=arrow('M5 12l4 4L19 6');
const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? {matches:false};

// Only the dates travel. The month controls and shortcuts stay in place,
// and vertical gestures remain available for scrolling or closing the sheet.
function monthPager(body,month,fillGrid,draw,startSelection){
  const viewport=body.querySelector('.apply-viewport');
  const track=body.querySelector('.apply-track'),ghost=body.querySelector('.apply-ghost');
  const title=body.querySelector('.apply-month strong');
  const dir=document.documentElement.dir==='rtl'?-1:1;
  const translate=x=>`translateX(${x}px)`;
  let drag,animation,resize;
  let suppressClick=false;
  viewport.oncontextmenu=e=>e.preventDefault();
  viewport.addEventListener('click',e=>{
    if(suppressClick && e.detail){e.preventDefault();e.stopPropagation();}
  },true);
  // Keep native scrolling until the hold wins, then also keep the sheet's
  // vertical dismiss gesture from taking over the selection.
  viewport.addEventListener('touchmove',e=>{
    if(drag?.select){
      e.preventDefault();
      e.stopPropagation();
    }
  },{passive:false});
  function preview(first,side){
    fillGrid(ghost,first);
    ghost.style.transform=translate(side*viewport.clientWidth);
    ghost.hidden=false;
  }
  function reset(){
    animation?.cancel();
    track.style.transform='';
    ghost.hidden=true;
    ghost.replaceChildren();
  }
  function settle(from){
    track.style.transform='';
    if(reduced.matches || !from) return reset();
    animation=track.animate([{transform:translate(from)},{transform:'none'}],
      {duration:260,easing:'cubic-bezier(.22,.8,.25,1)'});
    animation.onfinish=reset;
  }
  function navigate(delta,offset=0){
    clearTimeout(drag?.timer);
    reset();
    drag=null;
    const side=Math.sign(delta)*dir;
    const height=viewport.getBoundingClientRect().height;
    resize?.cancel();
    if(!reduced.matches) preview(month,-side);
    month.setMonth(month.getMonth()+delta);
    draw();
    if(!reduced.matches){
      const nextHeight=viewport.getBoundingClientRect().height;
      if(height!==nextHeight) resize=viewport.animate([{height:height+'px'},{height:nextHeight+'px'}],
        {duration:260,easing:'cubic-bezier(.22,.8,.25,1)'});
      title.animate([{opacity:.25,transform:translate(side*14)},{opacity:1,transform:'none'}],
        {duration:230,easing:'ease-out'});
      settle(offset+side*viewport.clientWidth);
    }
  }
  viewport.onpointerdown=e=>{
    if(!e.isPrimary || e.button!==0) return;
    suppressClick=false;
    e.target.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,time:e.timeStamp,dx:0,side:0};
    if(e.target.matches('.apply-date:enabled')){
      const current=drag;
      drag.timer=setTimeout(()=>{
        if(current!==drag || !e.target.isConnected || body.inert) return;
        suppressClick=true;
        viewport.classList.add('selecting');
        drag.select=startSelection(e.target.dataset.date);
        drag.select(drag.x,drag.y);
      },400);
    }
  };
  viewport.onpointermove=e=>{
    if(drag?.id!==e.pointerId) return;
    if(drag.select) return drag.select(e.clientX,e.clientY);
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!drag.side){
      if(Math.max(Math.abs(dx),Math.abs(dy))<8) return;
      clearTimeout(drag.timer);
      suppressClick=true;
      if(Math.abs(dy)>=Math.abs(dx)){drag=null;return;}
      viewport.setPointerCapture(e.pointerId);
      reset();
    }
    const side=dx<0?1:-1;
    if(side!==drag.side && !reduced.matches){
      preview(new Date(month.getFullYear(),month.getMonth()+side*dir,1),side);
    }
    drag.side=side;
    drag.dx=Math.sign(dx)*Math.min(Math.abs(dx),viewport.clientWidth);
    if(!reduced.matches) track.style.transform=translate(drag.dx);
  };
  function finish(e){
    if(e.type==='lostpointercapture' && e.target!==viewport) return;
    if(drag?.id!==e.pointerId) return;
    const {side,dx,time,timer,select}=drag;
    clearTimeout(timer);
    drag=null;
    if(select){
      viewport.classList.remove('selecting');
      if(e.type==='pointerup') select(e.clientX,e.clientY);
      return;
    }
    if(!side) return;
    const flick=Math.abs(dx)>24 && Math.abs(dx)/(e.timeStamp-time)>.45;
    if(e.type==='pointerup' && (flick || Math.abs(dx)>=viewport.clientWidth*.2)){
      navigate(side*dir,dx);
    }else settle(dx);
  }
  viewport.onpointerup=viewport.onpointercancel=viewport.onlostpointercapture=finish;
  return navigate;
}

function summary(t,log,shift){
  const parts=[];
  if(log.dayOff) parts.push(t('dayOff'));
  if(isWorked(log)){
    parts.push(t('applyShift')[shift]);
    const hours=[];
    if(log.regHrs) hours.push(t('ovHourCount',log.regHrs));
    if(log.otHrs) hours.push(t('applyOT',t('ovHourCount',log.otHrs)));
    if(hours.length) parts.push(hours.join(' + '));
  }
  if(log.sundayCreditOverride) parts.push(t('sunCreditToggle'));
  if(log.holCreditOverride || log.holCreditSource==='auto') parts.push(t('holCreditToggleOn'));
  if(log.holCreditOverride===false) parts.push(t('holCreditToggle')+' ×');
  return parts.join(' · ');
}

export function openApplyDays(ctx,ov,draft,shift,pending,onSave){
  const {S,t,earningsForRender,readLogs,saveLogs,showUndoToast,render}=ctx;
  const source=S.modal.date, weekStart=S.weekStart;
  const selected=new Set([source]);
  const automatic=new Set();
  let initial=true;
  const month=pd(source);
  month.setDate(1);
  let env=earningsForRender();
  const allowed=date=>!pending.has(date) && !!logForDay(env,date,draft,shift);
  const panel=ov.querySelector('.wm-modal');
  const header=ov.querySelector('.wm-header'), body=ov.querySelector('.wm-scroll'), foot=ov.querySelector('.dl-foot');
  // Keep the original inputs, handlers, scroll position and sheet gestures.
  const regions=[header,body,foot];
  const contents=regions.map(el=>[...el.childNodes]);
  const scroll=body.scrollTop, height=panel.style.height, refresh=S.modal.refreshPreview;
  function slide(direction){
    if(reduced.matches) return;
    const dx=(document.documentElement.dir==='rtl'?-24:24)*direction;
    body.animate([{transform:`translateX(${dx}px)`,opacity:.3},{transform:'none',opacity:1}],
      {duration:260,easing:'cubic-bezier(.22,.8,.25,1)'});
  }
  function restore(){
    ov.classList.remove('applying-days','confirming-days');
    body.inert=false;
    panel.style.height=height;
    regions.forEach((el,i)=>el.replaceChildren(...contents[i]));
    S.modal.refreshPreview=refresh;
    refresh();
    body.scrollTop=scroll;
    foot.querySelector('#m-apply-days').focus({preventScroll:true});
    slide(-1);
  }
  panel.style.height='';
  ov.classList.add('applying-days');
  header.innerHTML=`
    <button type="button" class="cal-nav day-arrow" id="apply-back" aria-label="${t('obBack')}">${prev}</button>
    <div class="wm-header-text"><h3 class="wm2-title" id="day-heading">${t('applyDays')}</h3>
      <div class="apply-summary">${escHTML(summary(t,draft,shift))}
        ${draft.note?`<div class="apply-note" dir="auto">“${escHTML(draft.note)}”</div>`:''}
      </div>
    </div>`;
  body.innerHTML=`
    <div class="apply-month">
      <strong class="cal-title" aria-live="polite"></strong>
      <button type="button" class="cal-nav day-arrow" id="apply-prev" aria-label="${t('prevMonth')}">${prev}</button>
      <button type="button" class="cal-nav day-arrow" id="apply-next" aria-label="${t('nextMonth')}">${next}</button>
    </div>
    <div class="apply-frame"><div class="apply-viewport">
      <div class="apply-track">
        <div class="apply-grid"></div>
        <div class="apply-ghost" aria-hidden="true" inert hidden></div>
      </div>
    </div></div>
    <div class="apply-tools">
      <button type="button" id="apply-weekdays">${check}${t('applyWorkdays')}</button>
      <button type="button" id="apply-week">${check}${t('thisWeek')}</button>
      <button type="button" id="apply-clear">${t('expBsClear')}</button>
    </div>
    <div class="apply-legend"><span>${t('applyExisting')}</span></div>
    ${pending.size?`<div class="apply-legend"><i></i>${t('applyPending')}</div>`:''}`;
  body.scrollTop=0;
  const grid=body.querySelector('.apply-grid');
  const weekdays=body.querySelector('#apply-weekdays'),week=body.querySelector('#apply-week');
  const clear=body.querySelector('#apply-clear');
  let monthDays,weekDays;
  const allSelected=dates=>dates.length>0 && dates.every(date=>selected.has(date));
  const back=header.querySelector('#apply-back');
  let confirmed=null;
  function actions(){
    confirmed=null;
    ov.classList.remove('confirming-days');
    body.inert=false;
    foot.innerHTML=`<div class="dl-save-row"><button type="button" class="btn-pri" id="apply-save" aria-live="polite"></button></div>`;
    foot.querySelector('#apply-save').onclick=()=>commit(false);
  }
  function update(animate=false){
    let order=0;
    for(const cell of grid.querySelectorAll('button')){
      const active=selected.has(cell.dataset.date);
      if(cell.ariaPressed===String(active)) continue;
      cell.setAttribute('aria-pressed',active);
      if(animate && !reduced.matches){
        cell.animate([{transform:'scale(.88)'},{transform:'scale(1)'}],
          {duration:185,delay:order++*5,easing:'ease-out',fill:'backwards'});
      }
    }
    for(const [button,dates] of [[weekdays,monthDays],[week,weekDays]]){
      button.disabled=!dates.length;
      button.setAttribute('aria-pressed',allSelected(dates));
    }
    clear.disabled=!selected.size;
    const save=foot.querySelector('#apply-save');
    save.disabled=!selected.size;
    save.textContent=t('applyCount',t('dayCount',selected.size));
  }
  function fillGrid(target,first){
    const y=first.getFullYear(),m=first.getMonth();
    const headers=t('dh').map((_,i)=>{
      const day=(i+weekStart)%7;
      return `<div class="dh ${day===0?'sun':day===6?'sat':''}">${escHTML(t('dh')[day])}</div>`;
    });
    const logs=env.getLogs();
    const offset=(first.getDay()-weekStart+7)%7;
    const cells=[],lastDay=new Date(y,m+1,0).getDate();
    for(let d=1;d<=lastDay;d++){
      const date=mkds(y,m,d),day=dowOf(date);
      const label=[t('dn')[day],date,logs[date] && t('applyExisting'),pending.has(date) && t('applyPending')].filter(Boolean).join(', ');
      const tone=env.isHol(date)?'sun holiday':day===0?'sun':day===6?'sat':'';
      cells.push(`<button type="button" class="${target===grid?'apply-date':'apply-copy'} ${tone}${logs[date]?' logged':''}${pending.has(date)?' pending':''}"
        ${d===1?'style="grid-column-start:'+(offset+1)+'"':''} data-date="${date}"
        aria-pressed="${selected.has(date)}"
        aria-label="${escHTML(label)}" ${date===ctx.today()?'aria-current="date"':''}
        ${allowed(date)?'':'disabled'}>${d}</button>`);
    }
    target.innerHTML=headers.join('')+cells.join('');
  }
  function draw(){
    const y=month.getFullYear(),m=month.getMonth();
    const sourceYear=pd(source).getFullYear();
    ctx.ensureHolidays([...new Set([y,sourceYear-1,sourceYear,sourceYear+1])]);
    body.querySelector('strong').textContent=t('mn')[m]+' '+y;
    fillGrid(grid,month);
    const schedule=workdays(source,env.getLogs(),ctx.today(),env.isHol);
    monthDays=[...grid.querySelectorAll('button:enabled')].map(el=>el.dataset.date)
      .filter(schedule.eligible);
    weekDays=schedule.week.filter(allowed);
    body.querySelector('.apply-legend').hidden=!grid.querySelector('.logged');
    update();
  }
  function confirm(conflicts){
    confirmed=new Set(conflicts);
    ov.classList.add('confirming-days');
    body.inert=true;
    foot.innerHTML=`<div class="apply-warning" role="alert">${t('applyConflict',conflicts.length,selected.size)}</div>
      <div class="dl-save-row">
        <button type="button" class="btn-sec" id="apply-skip">${t('applySkip')}</button>
        <button type="button" class="btn-pri" id="apply-replace">${t('applyReplace')}</button>
      </div>`;
    const skip=foot.querySelector('#apply-skip');
    skip.onclick=()=>commit(true);
    foot.querySelector('#apply-replace').onclick=()=>commit(false);
    skip.focus();
  }
  function commit(skip){
    if(ov.classList.contains('closing')) return;
    env=earningsForRender();
    const logs=env.getLogs();
    const dates=[...selected].filter(date=>allowed(date) && !(skip && logs[date])
      && !(automatic.has(date) && env.isHol(date)));
    const conflicts=dates.filter(date=>logs[date]);
    if(conflicts.some(date=>!confirmed?.has(date))) return confirm(conflicts);
    if(!dates.length) return back.click();
    const before={...readLogs().hidden,...logs};
    const applied=applyDays(env,dates,draft,shift);
    saveLogs(applied);
    // Keep the calendar visible during the exit animation. Only a pending
    // editor needs the original controls reattached before navigation.
    if(pending.size) restore();
    onSave(dates);
    showUndoToast(t('applyDone',t('dayCount',dates.length)),()=>{
      const current=readLogs();
      saveLogs(undoDays({...current.hidden,...current.visible},dates,before,applied));
      render('logs');
      if(document.getElementById('all-shifts-ov')) ctx.openAllShifts();
    });
  }
  back.onclick=()=>{
    if(!confirmed) return restore();
    actions();
    draw();
    foot.querySelector('#apply-save').focus();
  };
  grid.onclick=e=>{
    const date=e.target.dataset.date;
    if(!date || !allowed(date)) return;
    initial=false;
    automatic.delete(date);
    if(!selected.delete(date)) selected.add(date);
    update(true);
  };
  function startSelection(start){
    initial=false;
    // Keep a selected anchor until the first other eligible day sets the mode.
    const selectedStart=selected.has(start);
    let erase=selectedStart ? undefined : false;
    const cells=[...grid.querySelectorAll('button:enabled')].map(button=>({
      date:button.dataset.date,rect:button.getBoundingClientRect()
    }));
    let previous;
    return (x,y)=>{
      const starting=!previous;
      const {x:x0,y:y0}=previous ?? {x,y};
      let changed=0;
      previous={x,y};
      const hits=[];
      // Check the whole stroke between events so fast drags don't skip cells.
      for(const {date,rect:r} of cells){
        if(Math.max(x0,x)<r.left || Math.min(x0,x)>r.right ||
           Math.max(y0,y)<r.top || Math.min(y0,y)>r.bottom) continue;
        if(x!==x0 && y!==y0){
          const a=(r.left-x0)/(x-x0),b=(r.right-x0)/(x-x0);
          const c=(r.top-y0)/(y-y0),d=(r.bottom-y0)/(y-y0);
          if(Math.max(Math.min(a,b),Math.min(c,d))>Math.min(Math.max(a,b),Math.max(c,d))) continue;
        }
        if(selectedStart && date===start) continue;
        hits.push({date,r});
      }
      if(erase===undefined && hits.length){
        // A fast move can cross several cells in reverse calendar order.
        const distance=({r})=>Math.hypot(Math.max(r.left-x0,0,x0-r.right),Math.max(r.top-y0,0,y0-r.bottom));
        hits.sort((a,b)=>distance(a)-distance(b));
        erase=selected.has(hits[0].date);
        if(erase){
          automatic.delete(start);
          selected.delete(start);
          changed++;
        }
      }
      for(const {date} of hits){
        if(selected.has(date)!==erase) continue;
        automatic.delete(date);
        if(erase) selected.delete(date);
        else selected.add(date);
        changed++;
      }
      if(changed) update();
      // One pulse covers both the hold and its starting cell. Group days
      // crossed in a single move so successive vibrations don't cancel out.
      if(starting) navigator.vibrate?.(12);
      else if(changed) navigator.vibrate?.(Array.from({length:changed*2-1},(_,i)=>i%2?14:6));
    };
  }
  const navigate=monthPager(body,month,fillGrid,draw,startSelection);
  body.querySelector('#apply-prev').onclick=()=>navigate(-1);
  body.querySelector('#apply-next').onclick=()=>navigate(1);
  clear.onclick=()=>{initial=false;selected.clear();automatic.clear();update(true);};
  function toggle(dates){
    const remove=allSelected(dates);
    // Drop an automatically preselected holiday or weekend, but keep explicit picks.
    if(initial && (dates===weekDays || grid.querySelector('[data-date="'+source+'"]'))) selected.delete(source);
    initial=false;
    for(const date of dates){
      if(remove){selected.delete(date);automatic.delete(date);}
      else if(!selected.has(date)){selected.add(date);automatic.add(date);}
    }
    update(true);
  }
  weekdays.onclick=()=>toggle(monthDays);
  week.onclick=()=>{
    toggle(weekDays);
    const anchor=pd(weekDays.includes(source)?source:weekDays[0]);
    const delta=12*(anchor.getFullYear()-month.getFullYear())+anchor.getMonth()-month.getMonth();
    if(delta) navigate(delta);
  };
  S.modal.refreshPreview=()=>{
    env=earningsForRender();
    for(const date of selected){
      if(!allowed(date) || (automatic.has(date) && env.isHol(date))){
        selected.delete(date);
        automatic.delete(date);
      }
    }
    actions();
    draw();
  };
  actions();
  draw();
  slide(1);
  back.focus({preventScroll:true});
}
