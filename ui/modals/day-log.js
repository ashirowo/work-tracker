// ─────────────────────────────────────────────────────────────────────────────
// ui/modals/day-log.js — the per-day work-log modal (Phase 7).
//
// The core logging UI: shift toggle, reg/OT steppers, holiday-credit switch,
// note field, and a live pay preview — self-contained (local `ms` state, no
// render() until commit). Opened from calendar cells, log-edit buttons, the
// Overview empty-state CTA, and All-Shifts rows (all set S.modal then render).
// The most app-coupled modal: ~17 ctx members bind to module lets on each open
// (one modal at a time) so the body stays verbatim. The All-Shifts return trip
// goes through ctx.openAllShifts (no modal->modal import).
// ─────────────────────────────────────────────────────────────────────────────

import { animateModalClose, won, monthDay, isolateAmount, compactHours } from '../dom.js';
import { openApplyDays } from './apply-days.js';
import { attachSheetGestures } from '../motion.js';
import { dowOf, pd, mkds } from '../../core/dates.js';
import { hasWorkedBy, isDayOff, canSaveDay } from '../../domain/log-entries.js';

// Bound from ctx on each open:
let t, render, getLogs, saveLogs, wageFor, calcWage, isHol, isSat, isSun, holName,
    isHolAuto, shiftFor, showUndoToast, getActiveDeductionPct,
    getDeductionNoun, S, openAllShifts;

export function buildModal(ctx){
  ({t,render,getLogs,saveLogs,wageFor,calcWage,isHol,isSat,isSun,holName,isHolAuto,shiftFor,showUndoToast,getActiveDeductionPct,getDeductionNoun,S,openAllShifts}=ctx);
  // ── Build and mount overlay ────────────────────────────────────────────────
  document.querySelectorAll('#modal-ov').forEach(el=>el.remove());
  const ov=document.createElement('div');
  ov.className='modal-overlay';ov.id='modal-ov';
  if (S.modal._returnToAllShifts) ov.dataset.returnToShifts = '1';
  document.body.classList.add('modal-open');
  // Three regions, matching the date-range sheet: a pinned header, a scrolling
  // body, and a pinned action bar. Header and actions used to live INSIDE
  // .wm-scroll, so on a short screen Save was below the fold and the title
  // scrolled away with the content.
  ov.innerHTML=`<div class="modal wm-modal" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="day-heading">
    <div class="wm-glow" aria-hidden="true"></div>
    <div class="wm-header day-nav">
      <button type="button" class="cal-nav day-arrow" id="m-prev" aria-label="${t('prevDay')}">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>
      </button>
      <div class="wm-header-text">
        <div class="day-current" aria-live="polite" aria-atomic="true"></div>
      </div>
      <button type="button" class="cal-nav day-arrow" id="m-next" aria-label="${t('nextDay')}">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
      </button>
    </div>
    <div class="wm-divider"></div>
    <div class="wm-scroll"></div>
    <div class="m-actions dl-foot"></div>
  </div>`;
  document.body.appendChild(ov);
  function dismiss(){
    const back=ov.querySelector('#apply-back');
    if(back) back.click();
    else closeModal();
  }
  ov.addEventListener('click',e=>{if(e.target===ov)dismiss();});

  // Keyboard: Enter saves, Escape closes (fires while focus is inside the panel)
  ov.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();dismiss();}
    else if(e.key==='Enter' && e.target.tagName!=='BUTTON'){
      e.preventDefault();document.getElementById('m-save')?.click();
    }
  });

  const scroller=ov.querySelector('.wm-scroll');
  const panel=ov.querySelector('.wm-modal');
  const drafts=new Map();
  let capture=renderDay(ctx,ov,scroller,null,afterSave,pickDays);
  attachSheetGestures(ov,dismiss);
  panel.focus({preventScroll:true});
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const heading=ov.querySelector('.day-current');
  let transitions=[];
  function adjacent(step){
    const next=pd(S.modal.date);
    next.setDate(next.getDate()+step);
    return mkds(next.getFullYear(),next.getMonth(),next.getDate());
  }
  function showDay(key){
    if(ov.classList.contains('closing')) return;
    // Keep the header and footer stationary across different day types.
    if(!panel.style.height) panel.style.height=panel.offsetHeight+'px';
    const direction=(key>S.modal.date ? 1 : -1)*(document.documentElement.dir==='rtl' ? -1 : 1);
    for(const animation of transitions) animation.cancel();
    ov.querySelector('.day-outgoing')?.remove();
    // Keep only the outgoing caption. The form and live region switch immediately.
    const outgoing=reduced.matches ? null : heading.cloneNode(true);
    S.modal.date=key;
    S.modal.existing=getLogs()[key]||null;
    capture=renderDay(ctx,ov,scroller,drafts.get(key),afterSave,pickDays);
    drafts.delete(key);
    if(outgoing){
      outgoing.className='day-outgoing';
      outgoing.removeAttribute('aria-live');
      outgoing.setAttribute('aria-hidden','true');
      outgoing.querySelectorAll('[id]').forEach(el=>el.removeAttribute('id'));
      heading.after(outgoing);
      const exit=outgoing.animate([
        {transform:'translateX(0)',opacity:1},
        {transform:`translateX(${-direction*32}%)`,opacity:0}
      ],{duration:140,easing:'ease-in',fill:'forwards'});
      exit.onfinish=()=>outgoing.remove();
      const enter=(el,offset,opacity,duration,delay)=>el.animate([
        {transform:`translateX(${offset})`,opacity},
        {transform:'translateX(0)',opacity:1}
      ],{duration,delay,fill:'backwards',easing:'cubic-bezier(.22,.8,.25,1)'});
      transitions=[exit,enter(heading,direction*32+'%',0,360,140),
        enter(scroller,direction*18+'px',.5,380,0)];
    }
  }
  function move(step){
    drafts.set(S.modal.date,capture());
    showDay(adjacent(step));
  }
  function pickDays(log,shift){
    for(const animation of transitions) animation.cancel();
    ov.querySelector('.day-outgoing')?.remove();
    const pending=new Set([...drafts].filter(([,d])=>d.changed).map(([key])=>key));
    openApplyDays(ctx,ov,log,shift,pending,dates=>{
      for(const key of dates) drafts.delete(key);
      afterSave();
    });
  }
  function afterSave(){
    S.modal.logsChanged=true;
    // Both save paths return to unfinished edits before ending the session.
    const pending=[...drafts].find(([,d])=>d.changed)?.[0];
    if(!pending) return closeModal();
    showDay(pending);
    panel.focus({preventScroll:true});
  }
  ov.querySelector('#m-prev').addEventListener('click',()=>move(-1));
  ov.querySelector('#m-next').addEventListener('click',()=>move(1));
}

function renderDay(ctx,ov,scroller,saved,afterSave,pickDays){
  const{date,existing}=S.modal;
  const isPlan=()=>date>ctx.today();
  const holDay=isHol(date),sun=isSun(date)&&!isHol(date),sat=isSat(date)&&!isHol(date);
  const canMarkDayOff=!sun && !holDay;
  const weekShift=shiftFor(date);
  // Probe without an override so future Sundays use planned weekdays too.
  const autoSunQual=sun && calcWage(date,0,0,wageFor(date),weekShift).eff>0;
  const savedCredit=sun && existing?.sundayCreditOverride===true;
  const canCreditSunday=sun && (!autoSunQual || savedCredit || saved?.state.sundayCredit);
  const dn=t('dn'),mn=t('mn'),dw=dowOf(date);
  const dObj=pd(date);

  // ── Local modal state (never stored in S) ──────────────────────────────────
  const ms={
    shift: existing?.shiftOverride || weekShift,
    holCredit: holDay
      ? (existing?.holCreditOverride ?? isHolAuto())
      : undefined,
    dayOff:canMarkDayOff && isDayOff(existing),
    sundayCredit:savedCredit,
    breakdownOpen:false,
    ...saved?.state,
  };

  // Default input values
  const defReg = existing
    ? (existing.regHrs ?? existing.hrs ?? 0)
    : (sun ? 0 : holDay ? (ms.holCredit ? 0 : 8) : 8);
  const defOT = existing?.otHrs !== undefined ? existing.otHrs : 0;

  // Preview the edited shift in place of any saved hours on this date.
  const needsFirstShift = holDay && isHolAuto() && existing?.holCreditOverride === undefined
    && !hasWorkedBy({...getLogs(), [date]: {}}, date);
  function creditForHours(reg, ot){
    if(needsFirstShift && (ms.dayOff || ms.shift !== 'double') && !reg && !ot) return false;
    return ms.holCredit;
  }

  // ── Helpers ────────────────────────────────────────────────────────────────
  function getReg(){ const el=document.getElementById('m-reg'); return el ? parseFloat(el.value)||0 : 0; }
  function getOT(){  const el=document.getElementById('m-ot');  return el ? parseFloat(el.value)||0 : 0; }
  // Toggling back restores unsaved hours. Preview and save use the same draft.
  function draft(){
    const shift=ms.dayOff ? weekShift : ms.shift;
    const regHrs=ms.dayOff || shift==='double' ? 0 : getReg();
    const otHrs=ms.dayOff ? 0 : getOT();
    const note=document.getElementById('m-note').value.trim();
    const log={regHrs,otHrs,hrs:regHrs+otHrs};
    if(ms.sundayCredit) log.sundayCreditOverride=true;
    else if(ms.dayOff) log.dayOff=true;
    if(note) log.note=note;
    if(shift!==weekShift && (regHrs || otHrs || shift==='double')) log.shiftOverride=shift;
    if(holDay && ms.holCredit!==isHolAuto()){
      log.holCreditOverride=ms.holCredit;
      if(ms.holCredit) log.holCreditSource='manual';
    }
    // Mark the plan without overriding eligibility when settings or earlier shifts change.
    if(isPlan() && holDay && isHolAuto() && !canSaveDay(log) && creditForHours(regHrs,otHrs)){
      log.holCreditSource='auto';
    }
    return log;
  }
  const fmtH=h=>(h%1===0?String(h):h.toFixed(2).replace(/0$/,''));

  // Patch the live preview in place (build-once DOM; textContent swaps only) so
  // the disclosure stays open across refreshes and the net value can animate.
  let _lastNet=null;
  function refreshPreview(){
    const planning=isPlan();
    document.getElementById('m-plan-label').hidden=!planning;
    const planHint=document.getElementById('m-plan-hint');
    planHint.hidden=!planning;
    if(planning) planHint.textContent=ms.sundayCredit
      ? t('sunManual')+' '+t('planHint') : t('planHint');
    document.getElementById('m-note').placeholder=t(planning?'planNote':'notePlaceholder');
    document.getElementById('m-save').textContent=t(planning?'savePlan':'save');
    const wage=wageFor(date);
    document.getElementById('wm2-rate').textContent=won(wage);
    const log=draft();
    const {regHrs:r,otHrs:o}=log;
    const disabled=!savedCredit && !canSaveDay(log);
    document.getElementById('m-save').disabled=disabled;
    document.getElementById('m-apply-days').disabled=!canSaveDay(log);
    const credit = creditForHours(r,o);
    const c = calcWage(date,r,o,wage,log.shiftOverride || weekShift,credit,log.sundayCreditOverride);
    const info = document.getElementById('m-hol-info');
    if(info) info.hidden = planning || (needsFirstShift && !credit);
    const sundayInfo=document.getElementById('m-sun-info');
    if(sundayInfo){
      sundayInfo.hidden=planning;
      sundayInfo.textContent=ms.sundayCredit ? t('sunManual')
        : t(autoSunQual?'sunAuto':'sunNotYet')+' '+t('sunWorkedInfo');
    }
    const tax=c.gross-c.net;
    const netEl=document.getElementById('wm2-net');
    if(netEl){
      const txt=won(c.net);
      if(netEl.textContent!==txt){
        netEl.textContent=txt;
        if(_lastNet!==null){ // no tick on first paint
          netEl.classList.remove('wm2-tick');
          void netEl.offsetWidth; // restart animation
          netEl.classList.add('wm2-tick');
        }
      }
      _lastNet=c.net;
    }
    const grossEl=document.getElementById('wm2-gross');
    if(grossEl) grossEl.textContent=`${t('gross')} ${isolateAmount(won(c.gross))}`;
    const taxEl=document.getElementById('wm2-taxv');
    if(taxEl) taxEl.textContent=`${t('taxLine',getActiveDeductionPct(),getDeductionNoun())} ${isolateAmount('−'+won(tax))}`;
    // Effective-hours transform: show "input → effective" when they differ
    const effEl=document.getElementById('wm2-effv');
    if(effEl){
      const inputTotal=r+o;
      const duration=h=>compactHours(fmtH(h),t('hoursUnit'),S.lang);
      effEl.textContent=(log.shiftOverride!=='double' && Math.abs(inputTotal-c.eff)>0.001)
        ? `${duration(inputTotal)} ${document.documentElement.dir==='rtl'?'←':'→'} ${duration(c.eff)}`
        : duration(c.eff);
    }
    const notesEl=document.getElementById('wm2-notes');
    if(notesEl) notesEl.innerHTML=c.notes.map(n=>`<div class="wm2-note">${n}</div>`).join('');
  }

  // ── Header pieces ──────────────────────────────────────────────────────────
  let badges='';
  if(holDay) badges+=`<span class="mbadge b-hol">● ${holName(date)}</span>`;
  if(isSun(date)) badges+=`<span class="mbadge b-sun">${dn[0]}</span>`;
  if(sat) badges+=`<span class="mbadge b-sat">${dn[6]}</span>`;

  // ── Stepper field ──────────────────────────────────────────────────────────
  function stepperHTML(id,label,value,hint,extraAttrs=''){
    return`<div class="fg">
      <label for="${id}">${label}${hint?` <span style="font-size:10px;color:var(--text-hint);text-transform:none;letter-spacing:0;">${hint}</span>`:''}</label>
      <div class="wm2-stepper">
        <button type="button" class="wm2-step-btn" data-step="${id}" data-dir="-1" aria-label="−0.5">−</button>
        <input id="${id}" type="number" value="${value}" min="0" step="0.5"${extraAttrs} inputmode="decimal">
        <button type="button" class="wm2-step-btn" data-step="${id}" data-dir="1" aria-label="+0.5">+</button>
      </div>
    </div>`;
  }

  function buildRegOtRows(sh){
    return`<div class="fg-row wm2-hours-row${sh==='double'?' wm2-hours-row--solo':''}" id="m-hours-row" style="margin-bottom:0;">
      <div id="m-reg-row" class="wm2-reg-row${sh==='double'?' wm2-reg-row--collapsed':''}"${sh==='double'?' aria-hidden="true"':''}>
        ${stepperHTML('m-reg',t('regHrs'),defReg,'')}
      </div>
      <div id="m-ot-row">
        ${stepperHTML('m-ot',t('otHrs'),defOT,t('otHint'),' max="24"')}
      </div>
    </div>`;
  }

  // Holiday credit — the app's real switch, not an emoji button
  function buildHolCreditToggle(hc){
    if(isHolAuto()) return '';
    return`<div class="wm2-credit-row">
      <span class="wm2-credit-lbl">${t('holCreditToggle')}</span>
      <button id="m-hol-credit" class="s3-toggle${hc?' s3-toggle--on':''}" role="switch" aria-checked="${!!hc}" aria-label="${t('holCreditToggle')}">
        <span class="s3-toggle-knob"></span>
      </button>
    </div>`;
  }

  // ── Live pay preview (static skeleton; values patched by refreshPreview) ───
  const previewHTMLShell=`<div class="wm2-preview" id="m-preview">
    <div class="wm2-net-lbl">${t('net')}</div>
    <div class="wm2-net" id="wm2-net"></div>
    <div class="wm2-sub">
      <span id="wm2-gross"></span>
      <span class="wm2-sub-dot">·</span>
      <span class="wm2-tax" id="wm2-taxv"></span>
    </div>
    <div class="wm2-eff">
      <span>${t('eff')}</span>
      <span class="wm2-eff-val" id="wm2-effv"></span>
    </div>
    <div class="wm2-eff" style="border-top:none;margin-top:2px;padding-top:0;">
      <span>${t('rateLabel')}</span>
      <span class="wm2-eff-val" id="wm2-rate" style="color:var(--text-muted);"></span>
    </div>
    <div class="wm2-disc${ms.breakdownOpen?' wm2-disc--open':''}" id="wm2-disc">
      <button type="button" class="wm2-disc-btn" id="wm2-disc-btn" aria-expanded="${ms.breakdownOpen}">
        <span class="wm2-disc-chev">▶</span>${t('mBreakdown')}
      </button>
      <div class="wm2-notes" id="wm2-notes"></div>
    </div>
  </div>`;

  // ── Body per day type ──────────────────────────────────────────────────────
  let dayInfo='';
  if(sun){
    dayInfo=`<div class="info-box" id="m-sun-info"></div>`;
  }else if(holDay){
    const holInfoKey=(ms.holCredit && dw!==6)?'holInfo':'holInfoNoAuto';
    dayInfo=`<div class="info-box" id="m-hol-info">${t(holInfoKey)}</div>
    ${buildHolCreditToggle(ms.holCredit)}`;
  }

  // ── Note field (optional, free text, max 120 chars) ────────────────────────
  const existingNote = saved?.note ?? existing?.note ?? '';
  const noteHTML=`<div class="wm2-note-field" id="m-note-field">
    <div class="wm2-note-head">
      <svg class="wm2-note-ico" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>
      <span class="wm2-note-lbl">${t('noteLabel')} <span class="wm2-note-opt">${t('otHint')}</span></span>
      <span class="wm2-note-count" id="m-note-count">${existingNote.length} / 120</span>
    </div>
    <textarea id="m-note" class="wm2-note-input" maxlength="120" rows="2" placeholder="${t('notePlaceholder')}"></textarea>
  </div>`;

  const _segPos={day:0,night:1,double:2};
  const shiftToggleHTML=`<div class="wm2-seg" role="radiogroup" aria-label="${t('dayShift')}/${t('nightShift')}/${t('doubleShift')}">
    <div class="wm2-seg-pill wm2-seg-pill--${ms.shift}" id="m-seg-pill" style="--seg-pos:${_segPos[ms.shift]};" aria-hidden="true"></div>
    <button id="m-shift-day" class="shift-tog${ms.shift==='day'?' shift-tog-on-day':''}" role="radio" aria-checked="${ms.shift==='day'}"><i class="fa-solid fa-sun"></i> ${t('dayShift')}</button>
    <button id="m-shift-night" class="shift-tog${ms.shift==='night'?' shift-tog-on-night':''}" role="radio" aria-checked="${ms.shift==='night'}"><i class="fa-solid fa-moon"></i> ${t('nightShift')}</button>
    <button id="m-shift-double" class="shift-tog${ms.shift==='double'?' shift-tog-on-double':''}" role="radio" aria-checked="${ms.shift==='double'}"><i class="fa-solid fa-rotate"></i> ${t('doubleShift')}</button>
  </div>`;

  ov.querySelector('.day-current').innerHTML=`<div class="wm2-eyebrow"><span id="m-plan-label">${t('planShift')} · </span>${dn[dw]}${S.lang==='ar'?'':' · '+dObj.getFullYear()}</div>
        <h3 class="wm2-title" id="day-heading">${monthDay(mn[dObj.getMonth()], dObj.getDate())}${S.lang==='ar'?' '+dObj.getFullYear():''}</h3>`;
  const switchKey=sun?'sundayCredit':'dayOff';
  scroller.innerHTML=`
    <div class="wm2-badges">${badges}</div>
    <div class="info-box" id="m-plan-hint">${t('planHint')}</div>
    ${dayInfo}
    ${canMarkDayOff || canCreditSunday?`<button type="button" id="${sun?'m-sun-credit':'m-day-off'}" class="wm2-credit-row wm2-day-off" role="switch"
      aria-checked="${ms[switchKey]}" aria-controls="${sun?'m-sun-info m-plan-hint':'m-work-fields'}">
      <span class="wm2-credit-lbl">${t(sun?'sunCreditToggle':'markDayOff')}</span>
      <span class="s3-toggle${ms[switchKey]?' s3-toggle--on':''}" aria-hidden="true"><span class="s3-toggle-knob"></span></span>
    </button>`:''}
    <div class="wm2-work-fields" id="m-work-fields"${ms.dayOff?' inert':''}>
      <div class="wm2-work-inner">
        ${shiftToggleHTML}
        ${buildRegOtRows(ms.shift)}
      </div>
    </div>
    ${previewHTMLShell}
    ${noteHTML}`;
  scroller.scrollTop=0;
  ov.querySelector('.dl-foot').innerHTML=`
      <div class="dl-save-row">
        <button type="button" class="btn-pri" id="m-save">${t('save')}</button>
        <button type="button" class="btn-sec" id="m-apply-days">
          <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18M8 15h.1m3.9 0h.1m3.9 0h.1"/></svg>
          <span>${t('applyDays')}</span>
        </button>
      </div>
      ${existing?`<button class="btn-del dl-del" id="m-del">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
        <span>${t('del')}</span>
      </button>`:''}`;
  document.getElementById('m-note').value=existingNote;
  if(saved){
    document.getElementById('m-reg').value=saved.reg;
    document.getElementById('m-ot').value=saved.ot;
  }
  S.modal.refreshPreview=refreshPreview;
  const restButton=document.getElementById(sun?'m-sun-credit':'m-day-off');
  const workFields=document.getElementById('m-work-fields');
  restButton?.addEventListener('click',()=>{
    ms[switchKey]=!ms[switchKey];
    restButton.setAttribute('aria-checked',String(ms[switchKey]));
    restButton.querySelector('.s3-toggle').classList.toggle('s3-toggle--on',ms[switchKey]);
    workFields.inert=ms.dayOff;
    refreshPreview();
  });
  refreshPreview();

  // ── Wire events — all update modal DOM only, never call render() ───────────

  const delBtn=document.getElementById('m-del');
  if(delBtn) delBtn.addEventListener('click',()=>{
    const l=getLogs();
    const removed=l[date]; // capture for undo
    delete l[date];
    saveLogs(l);
    closeModal(true);
    if(removed!==undefined){
      showUndoToast(t('logDeletedToast'),()=>{
        const cur=getLogs();
        cur[date]=removed;
        saveLogs(cur);
        render('logs');
      });
    }
  });

  // Hour inputs → refresh preview only
  const regIn=document.getElementById('m-reg');
  const otIn=document.getElementById('m-ot');
  if(regIn) regIn.addEventListener('input',refreshPreview);
  if(otIn)  otIn.addEventListener('input',refreshPreview);

  // Stepper buttons: ±0.5, clamped to 0–24, snapped to the 0.5 grid
  ov.querySelectorAll('.wm2-step-btn').forEach(btn=>{
    btn.addEventListener('click',()=>{
      const input=document.getElementById(btn.dataset.step);
      if(!input) return;
      const cur=parseFloat(input.value)||0;
      let next=Math.round((cur+0.5*Number(btn.dataset.dir))*2)/2;
      next=Math.min(24,Math.max(0,next));
      input.value=next;
      refreshPreview();
    });
  });

  // Shift toggle → update button styles, show/hide reg row, refresh preview
  function applyShiftToggle(newShift){
    ms.shift=newShift;
    // Slide the pill to the new slot and swap its color variant
    const pill=document.getElementById('m-seg-pill');
    if(pill){
      pill.style.setProperty('--seg-pos',_segPos[newShift]);
      pill.className='wm2-seg-pill wm2-seg-pill--'+newShift;
    }
    ['day','night','double'].forEach(s=>{
      const btn=document.getElementById('m-shift-'+s);
      if(btn){
        btn.className='shift-tog'+(newShift===s?' shift-tog-on-'+s:'');
        btn.setAttribute('aria-checked',String(newShift===s));
      }
    });
    // ── Show/hide the reg-hours field when switching to/from Double ──
    // Layout snaps instantly (no height animation).
    const regRow=document.getElementById('m-reg-row');
    const hoursRow=document.getElementById('m-hours-row');
    const toDouble=newShift==='double';

    if(regRow){
      regRow.classList.toggle('wm2-reg-row--collapsed',toDouble);
      regRow.setAttribute('aria-hidden',String(toDouble));
    }
    if(hoursRow) hoursRow.classList.toggle('wm2-hours-row--solo',toDouble);

    refreshPreview();
  }
  ['day','night','double'].forEach(s=>{
    const btn=document.getElementById('m-shift-'+s);
    if(btn) btn.addEventListener('click',()=>applyShiftToggle(s));
  });

  // Holiday credit switch → flip knob, patch info text + default hours, refresh
  const holCreditBtn=document.getElementById('m-hol-credit');
  if(holCreditBtn) holCreditBtn.addEventListener('click',()=>{
    ms.holCredit=!ms.holCredit;
    holCreditBtn.classList.toggle('s3-toggle--on',ms.holCredit);
    holCreditBtn.setAttribute('aria-checked',String(ms.holCredit));
    const infoBox=document.getElementById('m-hol-info');
    if(infoBox) infoBox.textContent=t(ms.holCredit?'holInfo':'holInfoNoAuto');
    // Update default reg hours if no value has been entered yet
    if(!ms.dayOff && regIn && (parseFloat(regIn.value)||0)===0){
      regIn.value=ms.holCredit?0:8;
    }
    refreshPreview();
  });

  // Note field → live char counter
  const noteIn=document.getElementById('m-note');
  const noteCount=document.getElementById('m-note-count');
  if(noteIn && noteCount){
    noteIn.addEventListener('input',()=>{
      noteCount.textContent=`${noteIn.value.length} / 120`;
      refreshPreview();
    });
  }

  const discBtn=document.getElementById('wm2-disc-btn');
  if(discBtn) discBtn.addEventListener('click',()=>{
    ms.breakdownOpen=!ms.breakdownOpen;
    document.getElementById('wm2-disc')?.classList.toggle('wm2-disc--open',ms.breakdownOpen);
    discBtn.setAttribute('aria-expanded',String(ms.breakdownOpen));
  });

  function save(){
    if(ov.classList.contains('closing')) return;
    const log=draft();
    if(!canSaveDay(log)){
      if(!savedCredit) return;
      const logs=getLogs();
      delete logs[date];
      saveLogs(logs);
      return afterSave();
    }
    const {regHrs:r,otHrs:o}=log;
    const c=calcWage(date,r,o,wageFor(date),log.shiftOverride || weekShift,creditForHours(r,o),log.sundayCreditOverride);
    const logs=getLogs();
    logs[date]={...log,gross:c.gross,net:c.net,eff:c.eff};
    saveLogs(logs);
    afterSave();
  }
  document.getElementById('m-save').addEventListener('click',save);
  document.getElementById('m-apply-days').addEventListener('click',()=>pickDays(draft(),ms.shift));

  // Preserve blanks and hours hidden by day off or double shift.
  const values=()=>[ms.shift,ms.holCredit,ms.dayOff,ms.sundayCredit,regIn.value,otIn.value,noteIn.value];
  const initial=saved?.initial ?? values();
  return ()=>({
    state:ms,reg:regIn.value,ot:otIn.value,note:noteIn.value,
    initial,changed:values().some((value,i)=>value!==initial[i])
  });
}

function closeModal(changed){
  changed ||= S.modal?.logsChanged;
  const ret = S.modal?._returnToAllShifts;
  animateModalClose('#modal-ov', () => {
    document.body.classList.remove('modal-open');
    S.modal=null;
    render(changed ? 'logs' : []);
    if (ret) openAllShifts(ret); // restore the saved view state
  });
}
