import { targetFor, salaryTargetLabel, salaryGoal, salaryHours, hoursAtSalaryTarget } from '../domain/salary-target.js';
import { won, numberLocale, comparisonHTML } from './dom.js';
import { accountStorage } from '../core/account-storage.js';
// ─────────────────────────────────────────────────────────────────────────────
// ui/header.js — the app header + stats hero (Phase 8f).
//
// The persistent chrome above the tab content: the brand/greeting/sync-badge/
// theme+language/account header (buildHeaderHTML), its condensed twin that pins
// to the top edge once the real one scrolls off (buildHdrMiniHTML + initHdrMini),
// the net-pay stats hero (buildStats), the header listeners
// (attachHeaderListeners — theme toggle, tab switch, auth, and the body-portal
// language/account dropdowns), and the sync helpers
// (updateSyncUI/updateSyncedTime/startSyncTicker/updateOfflineBanner +
// greeting/lastSyncedLabel). Header icons + language flags live in ui/icons.js.
//
// The two headers share one control set via buildHdrControls(), which is why
// nothing in it is addressed by id — see that function's note.
//
// Unlike the view modules (which re-bind ctx each render), the header binds ONCE
// at boot via initHeader(): its sync helpers run imperatively outside the render
// cycle (updateSyncUI via window._appBridge, startSyncTicker at boot,
// updateOfflineBanner from render()), and every ctx member is a stable ref — S
// is mutated in place, CURRENT_USER is reassigned so it passes as currentUser().
//
// Bodies are verbatim from app.js. The only edits are the bind block, exports,
// the buildApp→buildHeaderHTML split, and the documented CURRENT_USER→
// currentUser() transform in buildHeaderHTML + attachHeaderListeners.
// ─────────────────────────────────────────────────────────────────────────────

import { signInWithGoogle, signOutUser, scheduleSync, getSyncStatus } from '../firebase.js';
import { TR, LANGUAGE_OPTIONS, LANG_LOCALE } from '../translations.js';
import { mkds } from '../core/dates.js';
import { isWorked } from '../domain/log-entries.js';
import { plannedPayIn, entryPayIn, liveGrossIn, autoEffIn } from '../domain/earnings.js';
import { NAV, WZI, SYNC_ICONS, ICON_SUN, ICON_MOON, ICON_GLOBE, ICON_GOOGLE, ICON_OFFLINE, flagImg } from './icons.js';

// Bound ONCE at boot via initHeader(ctx):
let S, t, render, sv, switchTab, currentUser, earningsForRender,
    getActiveDeductionPct, getDeductionNoun;
export function initHeader(ctx){ ({ S, t, render, sv, switchTab, currentUser, earningsForRender,
    getActiveDeductionPct, getDeductionNoun } = ctx); }

// ── Header helpers: greeting + relative sync time ─────────────────────────────
// Time-based greeting for the brand's secondary label. Falls back to English if
// a locale hasn't defined the key (t() returns the key itself when missing).
function greeting(){
  const h=new Date().getHours();
  // Morning 5–11, Afternoon 12–17, Evening 18–4 (no "good night").
  const key=h<5?'greetEvening':h<12?'greetMorning':h<18?'greetAfternoon':'greetEvening';
  const fallback={greetMorning:'Good morning',greetAfternoon:'Good afternoon',greetEvening:'Good evening'}[key];
  const v=t(key);
  const text=v===key?fallback:v;
  // A wave closes the line in every language. It replaces a per-language
  // punctuation branch ('~!' for en/ko/fr/zh, plain '!' elsewhere) that existed
  // only to keep the greeting from reading flat — a job the emoji now does
  // without needing to know what language it is sitting in.
  return text+' \u{1F44B}';
}
// "Last synced 2m ago" style relative label from the wt4_syncedAt timestamp.
// Returns null when there's nothing to show (never synced / not signed in).
function lastSyncedLabel(){
  const ts=Number(accountStorage.getItem('wt4_syncedAt')||0);
  if(!ts) return null;
  const secs=Math.max(0,Math.floor((Date.now()-ts)/1000));
  if(secs<10)  return t2('syncJustNow','Just now');
  if(S.lang==='ar'){
    const [unit,seconds]=secs<60?['second',1]:secs<3600?['minute',60]:secs<86400?['hour',3600]:['day',86400];
    return new Intl.RelativeTimeFormat(LANG_LOCALE.ar).format(-Math.floor(secs/seconds),unit);
  }
  if(secs<60)  return t2('syncSecsAgo','{n}s ago').replace('{n}',secs);
  const mins=Math.floor(secs/60);
  if(mins<60)  return t2('syncMinsAgo','{n}m ago').replace('{n}',mins);
  const hrs=Math.floor(mins/60);
  if(hrs<24)   return t2('syncHrsAgo','{n}h ago').replace('{n}',hrs);
  const days=Math.floor(hrs/24);
  return t2('syncDaysAgo','{n}d ago').replace('{n}',days);
}
// t2: translate-with-fallback (t() returns the key when a string is missing).
function t2(key,fallback){ const v=t(key); return v===key?fallback:v; }

// updateSyncUI: lightweight badge refresh without full re-render.
// Both the full header and the condensed scroll bar carry a badge, so this walks
// every copy rather than a single id.
function syncTips(){
  return TR[S.lang]?.syncTips || {synced:'Synced',pending:'Syncing…',offline:'Offline, saved locally',idle:''};
}
export function updateSyncUI(){
  const badges=document.querySelectorAll('.sync-badge');
  if(!badges.length)return;
  const status=getSyncStatus();
  const isOffline=!navigator.onLine;
  // When the network is gone, always show the offline icon regardless of
  // what firebase.js reports (it may not have fired its 'offline' event yet).
  const effectiveStatus=isOffline?'offline':status;
  const tips=syncTips();
  // SYNC_ICONS is defined later in module scope (function hoisting isn't in play
  // for const, but updateSyncUI only ever runs after first render, by which time
  // the constant is initialised).
  badges.forEach(badge=>{
    badge.innerHTML=SYNC_ICONS[effectiveStatus]||SYNC_ICONS.synced;
    badge.title=tips[effectiveStatus]||'';
    badge.setAttribute('aria-label',tips[effectiveStatus]||'');
    badge.dataset.status=effectiveStatus;
    badge.className='sync-badge sync-badge--'+effectiveStatus;
  });
  updateSyncedTime();
}
// Refresh the "Last synced Xm ago" label in place (web header). Cheap; safe to
// call frequently. Also swaps the whole block in/out if sync state appears.
function updateSyncedTime(){
  const el=document.getElementById('hdr-synced-time');
  if(!el)return;
  const lbl=lastSyncedLabel();
  if(lbl) el.textContent=lbl;
}
// Tick the relative sync time so it updates live (e.g. 55s → 56s → 57s) without
// any reload. Cheap textContent swap; runs every second.
let _syncTick=null;
export function startSyncTicker(){
  if(_syncTick)clearInterval(_syncTick);
  _syncTick=setInterval(updateSyncedTime,1000); // every second — instant feel
}
// updateOfflineBanner: sets the banner text in the current language.
// Called from render() and whenever the language changes.
export function updateOfflineBanner(){
  const el=document.getElementById('offline-banner-text');
  if(!el)return;
  // Two different fallbacks on these two lines, deliberately. The LANGUAGE
  // falls back to the app default (Korean); the STRING falls back to English,
  // because that one only fires when a translation block is missing this key
  // and English is the likeliest second language of everyone who is not
  // already reading Korean.
  const lang=S?.lang||accountStorage.getItem('wt4_lang')||'ko';
  el.textContent=(TR[lang]?.offlineBanner)||TR.en.offlineBanner;
}

export function buildStats(){
  const env=earningsForRender();
  const {getLogs,applyTax}=env;
  const daysInM=new Date(S.calY,S.calM+1,0).getDate();
  const totalDays=daysInM;
  let days=0,hrs=0,gross=0;
  const cutoff=env.todayStr();
  let plannedGross=0, planCount=0;
  const earnedDays=[];
  const logs=getLogs();
  for(let d=1;d<=daysInM;d++){
    const ds=mkds(S.calY,S.calM,d);
    if(ds>cutoff){
      const plan=plannedPayIn(env,ds,logs);
      if(plan){
        plannedGross+=plan.gross;
        if(isWorked(logs[ds]) || plan.gross>0) planCount++;
      }
      continue;
    }
    const entry=logs[ds] ? entryPayIn(env,ds,logs) : null;
    const g=entry?.gross ?? liveGrossIn(env,ds,logs);
    const e=entry?.eff ?? autoEffIn(env,ds,logs);
    if(isWorked(logs[ds])) days++;
    if(g>0 || e>0){
      gross+=g;hrs+=e;
      earnedDays.push({date:ds,gross:g,hours:e});
    }
  }
  // Deduct once on the monthly total so a plan becoming a log at
  // midnight cannot change the headline through rounding alone.
  const net=applyTax(gross+plannedGross);
  const month=mkds(S.calY,S.calM,1).slice(0,7);
  const earned=applyTax(gross);
  const {target,salaryRemaining,salaryProgress}=salaryGoal(earned,targetFor(S,month));
  const goalLabel=salaryTargetLabel(target,LANG_LOCALE[S.lang]);
  // Use the selected month's applicable wage, including scheduled wage changes.
  const first=mkds(S.calY,S.calM,1), last=mkds(S.calY,S.calM,daysInM);
  const rateDate=cutoff<first?first:cutoff>last?last:cutoff;
  const totalHours=salaryRemaining===0
    ? hoursAtSalaryTarget(earnedDays,target,applyTax,env.wageFor)
    : salaryHours(hrs,salaryRemaining,applyTax(env.wageFor(rateDate))).totalHours;
  const hoursSuffix='/ '+(totalHours===null?'—':totalHours.toLocaleString(numberLocale(),{maximumFractionDigits:1}));
  const daysProgress=Math.min(100,Math.round((days/totalDays)*100));

  const daysBar=`<div class="stat-progress-bar"><div class="stat-progress-fill stat-progress-fill--blue stat-bar" data-target="${daysProgress}" style="width:0%"></div></div>`;
  const hoursBar=`<div class="stat-progress-bar" role="progressbar" aria-label="${t('salaryTarget')}" aria-valuenow="${salaryProgress}"><div class="stat-progress-fill stat-progress-fill--purple stat-bar" data-target="${salaryProgress}" style="width:0%"></div></div>`;

  // Delta vs previous month
  let prevNet=0;
  const prevM=S.calM===0?11:S.calM-1,prevY=S.calM===0?S.calY-1:S.calY;
  const daysInPrev=new Date(prevY,prevM+1,0).getDate();
  for(let d=1;d<=daysInPrev;d++){
    const ds=mkds(prevY,prevM,d);
    prevNet+=applyTax(liveGrossIn(env,ds,logs));
  }
  const delta=net-prevNet;
  const prevMn=t('mn')[prevM];
  const deltaHTML=prevNet>0 && mkds(S.calY,S.calM,1)<=cutoff
    ?`<div class="stat-pay-delta${delta<0?' stat-pay-delta--neg':''}">
        ${comparisonHTML(delta, won(Math.abs(delta)), t('deltaFrom', prevMn))}
      </div>`
    :'';

  // Circular ring for pay card — thicker stroke, gradient, integrated glow
  const RING_R=46,RING_C=58,RING_STROKE=9;
  const circumference=2*Math.PI*RING_R;

  return`<div class="stats-hero">
    <div class="stat-pay-card">
      <div class="stat-pay-left">
        <div class="stat-pay-label">${t('statEstPayLabel', getActiveDeductionPct(), getDeductionNoun())}</div>
        <div class="stat-pay-value" id="stat-pay-value" data-target="${net}">${won(0)}</div>
        <div class="pay-delta-fold" aria-hidden="${!deltaHTML}">
          <div class="pay-fold-inner">${deltaHTML}</div>
        </div>
      </div>
      <button type="button" class="stat-pay-ring${salaryProgress===100?' is-reached':''}" data-edit-goal="${month}" data-earned="${earned}"
        aria-haspopup="dialog" aria-label="${t('monthlyTarget')} · ${won(target)} · ${salaryProgress}%">
        <svg viewBox="0 0 ${RING_C*2} ${RING_C*2}" width="124" height="124">
          <defs>
            <linearGradient id="ring-grad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="var(--goal-accent,#6c86ff)"/>
              <stop offset="100%" stop-color="var(--goal-tip,#a78bfa)"/>
            </linearGradient>
          </defs>
          <circle cx="${RING_C}" cy="${RING_C}" r="${RING_R}" fill="none" stroke="var(--ring-track)" stroke-width="${RING_STROKE}"/>
          <circle id="stat-pay-arc" cx="${RING_C}" cy="${RING_C}" r="${RING_R}" fill="none" stroke="url(#ring-grad)" stroke-width="${RING_STROKE}"
            data-target="${salaryProgress}" data-circ="${circumference}"
            stroke-dasharray="0 ${circumference}" stroke-dashoffset="${circumference/4}"
            stroke-linecap="round"/>
          <text id="stat-pay-pct" x="${RING_C}" y="${RING_C-7}" text-anchor="middle" dominant-baseline="middle"
            data-target="${salaryProgress}"
            fill="var(--text)" font-size="21" font-weight="700" font-family="'Space Grotesk',Inter,system-ui,sans-serif">0%</text>
          <text class="goal-amount" x="${RING_C}" y="${RING_C+16}" text-anchor="middle" direction="${S.lang==='ar'?'rtl':'ltr'}"
            font-size="${Math.min(14,Math.floor((S.lang==='ar'?132:96)/goalLabel.length))}" font-weight="600">${goalLabel}</text>
        </svg>
        <span class="goal-pencil">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 5 5 5M4 15 16 3a2.1 2.1 0 0 1 3 0l2 2a2.1 2.1 0 0 1 0 3L9 20l-6 1z"/></svg>
        </span>
      </button>
      <div class="pay-fold" aria-hidden="${!planCount}">
        <div class="pay-fold-inner">
          <dl class="pay-breakdown">
            <div>
              <dt><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>${t('earnedSoFar')}</dt>
              <dd><bdi id="stat-earned" data-target="${earned}">${won(0)}</bdi></dd>
            </div>
            <div>
              <dt><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h3"/></svg>${t('planned')}</dt>
              <dd><bdi id="stat-planned">${won(0)}</bdi></dd>
            </div>
          </dl>
        </div>
      </div>
    </div>
    <div class="stat-mini-col">
      <div class="stat-mini-card">
        <div class="stat-mini-summary">
          <div class="stat-mini-icon">${NAV.calendar}</div>
          <div class="stat-mini-label">${t('statDays').toUpperCase()}</div>
          <div class="stat-mini-metric" dir="ltr"><span class="stat-mini-value stat-count" data-target="${days}" data-dp="0">0</span><span class="stat-mini-sub">/ ${totalDays}</span></div>
        </div>
        ${daysBar}
      </div>
      <div class="stat-mini-card">
        <div class="stat-mini-summary">
          <div class="stat-mini-icon stat-mini-icon--purple">${WZI.clock}</div>
          <div class="stat-mini-label">${t('statHours').toUpperCase()}</div>
          <div class="stat-mini-metric" dir="ltr"><span class="stat-mini-value stat-count" data-target="${hrs.toFixed(1)}" data-dp="1">0.0</span><span class="stat-mini-sub">${hoursSuffix}</span></div>
        </div>
        ${hoursBar}
      </div>
    </div>
    <div class="stat-mini-compact">
      <div class="smc-item">
        <div class="stat-mini-icon">${NAV.calendar}</div>
        <div class="smc-text">
          <div class="smc-value stat-count" data-target="${days}" data-dp="0">0</div>
          <div class="smc-sub">${S.lang==='ar'?t('daysOutOf',totalDays):t('statDays').toUpperCase()+' / '+totalDays}</div>
          ${daysBar}
        </div>
      </div>
      <div class="smc-divider"></div>
      <div class="smc-item">
        <div class="stat-mini-icon stat-mini-icon--purple">${WZI.clock}</div>
        <div class="smc-text">
          <div class="smc-value stat-count" data-target="${hrs.toFixed(1)}" data-dp="1">0.0</div>
          <div class="smc-sub">${S.lang==='ar'?t('goalHours',totalHours):t('statHours').toUpperCase()+' '+hoursSuffix}</div>
          ${hoursBar}
        </div>
      </div>
    </div>
  </div>`;
}

// ── Header controls: sync badge + theme + language + account ──────────────────
// Emitted twice — once in the full header, once in the condensed scroll bar —
// and both copies are live. That rules out ids on the triggers (two nodes can't
// share one), so each carries a data-hdr-action instead and
// attachHeaderListeners() wires whatever it finds with a single querySelectorAll.
//
// The mini copy is untabbable (see buildHdrMiniHTML's aria-hidden): it duplicates
// controls the real header already exposes, and nobody on a screen reader gains
// anything from meeting a second theme toggle. It exists for the pointer.
function buildHdrControls(mini){
  const {account='Account', theme='Toggle theme', language='Language'}=TR[S.lang];
  const tabIdx=mini?' tabindex="-1"':'';
  // Sync badge — only shown when signed in; status from firebase.js.
  const ss=getSyncStatus();
  const ssTip=syncTips()[ss]||'';
  const syncHTML=currentUser()
    ?`<span class="sync-badge sync-badge--${ss}" title="${ssTip}" aria-label="${ssTip}">${SYNC_ICONS[ss]||SYNC_ICONS.synced}</span>`
    :'';
  // Account trigger — avatar or initial; dropdown is a body-level portal (see attachListeners)
  const accountHTML=currentUser()
    ?`<button class="hdr-icon-btn hdr-avatar-btn" data-hdr-action="account"${tabIdx} title="${currentUser().displayName||currentUser().email}" aria-label="${account}">
        ${currentUser().photoURL
          ?`<img src="${currentUser().photoURL}" class="avatar" alt="">`
          :`<span class="avatar-initials">${(currentUser().displayName||currentUser().email||'?')[0].toUpperCase()}</span>`}
      </button>`
    :`<button data-hdr-action="signin"${tabIdx} class="hdr-signin${!navigator.onLine?' hdr-signin--disabled':''}"${!navigator.onLine?' disabled aria-disabled="true"':''} aria-label="${t('signIn')}">
        ${navigator.onLine?ICON_GOOGLE:ICON_OFFLINE}
        <span class="hdr-signin-label">${!navigator.onLine?t('offlineShort'):t('signIn')}</span>
      </button>`;
  // Theme + language triggers use inline SVGs to match the rest of the UI.
  const themeHTML=`<button class="hdr-icon-btn" data-hdr-action="theme"${tabIdx} title="${theme}" aria-label="${theme}">${S.theme==='dark'?ICON_SUN:ICON_MOON}</button>`;
  const langHTML=`<button class="hdr-icon-btn" data-hdr-action="lang"${tabIdx} title="${language}" aria-label="${language}">${ICON_GLOBE}</button>`;
  // Signed out, the sign-in pill sits OUTSIDE the cluster — it is a call to
  // action, not another utility segment, and the cluster's glass would mute it.
  return`<div class="hdr-cluster">
      ${syncHTML}
      ${themeHTML}
      ${langHTML}
      ${currentUser()?`<span class="hdr-cluster-sep" aria-hidden="true"></span>${accountHTML}`:''}
    </div>
    ${currentUser()?'':accountHTML}`;
}

// ── Condensed scroll bar ──────────────────────────────────────────────────────
// The header's stand-in once it has scrolled off: a slim strip pinned to the top
// edge, built from the bottom nav's surface recipe so the two read as a matched
// pair at either end of the screen.
//
// It carries only what still earns its place mid-scroll — the mark, the wordmark,
// the controls. The greeting and "last synced" stay behind: those are orientation
// you read once on arrival, and pinning them would cost real viewport on a phone
// that already gives ~64px to the nav at the other end.
//
// aria-hidden because every one of its parts is a duplicate of something the
// real header still exposes to assistive tech, on-screen or not.
function buildHdrMiniHTML(logoSrc){
  return`<div class="hdr-mini" id="hdr-mini" aria-hidden="true">
    <div class="hdr-mini-inner">
      <div class="hdr-mini-brand">
        <span class="hdr-mini-mark">
          <img src="${logoSrc}" width="100%" height="100%" alt="" draggable="false">
        </span>
        <span class="hdr-logo hdr-mini-logo">Shift<span class="hdr-logo-r">r</span></span>
      </div>
      <div class="hdr-right hdr-mini-right">${buildHdrControls(true)}</div>
    </div>
  </div>`;
}

export function buildHeaderHTML(){
  // Brand secondary label — a time-based greeting for a premium, personal feel.
  const greet=greeting();
  // Last-synced sits in the left section, right after the greeting, separated by
  // a faded vertical divider. Desktop only (hidden on mobile via CSS).
  const syncedLbl=currentUser()?lastSyncedLabel():null;
  const lastSyncedHTML=syncedLbl
    ?`<span class="hdr-sub-divider" aria-hidden="true"></span>
      <span class="hdr-synced" id="hdr-synced" aria-live="polite">
        <span class="hdr-synced-dot" aria-hidden="true"></span>
        <span class="hdr-synced-text">${t2('lastSynced','Last synced')}</span>
        <span class="hdr-synced-time" id="hdr-synced-time">${syncedLbl}</span>
      </span>`
    :'';
  const logoSrc=S.theme==='dark'?'./logo-dark.svg':'./logo-light.svg';
  return`<div class="hdr">
    <div class="hdr-glow" aria-hidden="true"></div>
    <div class="hdr-brand">
      <span class="hdr-mark" aria-hidden="true">
        <img src="${logoSrc}" width="100%" height="100%" alt="" draggable="false">
      </span>
      <div class="hdr-brand-text">
        <div class="hdr-title">
          <span class="hdr-logo" role="img" aria-label="Shiftr">Shift<span class="hdr-logo-r">r</span></span>
        </div>
        <div class="hdr-subrow">
          <span class="hdr-greeting">${greet}</span>
          ${lastSyncedHTML}
        </div>
      </div>
    </div>
    <div class="hdr-right">${buildHdrControls(false)}</div>
  </div>
  ${buildHdrMiniHTML(logoSrc)}`;
}

// Every open dropdown, shut. Module-level (not a per-render closure) so the
// condensed-bar observer can reach it too — a menu anchored to a trigger that
// is about to slide out of the viewport has to go with it.
function closeAllPortals(){
  document.querySelectorAll('.portal-dropdown').forEach(m=>m.classList.remove('open'));
}

// ── Condensed bar visibility ──────────────────────────────────────────────────
// The bar appears exactly when the real header leaves the viewport, so the two
// are never on screen at once. An IntersectionObserver does the watching: no
// scroll handler firing per frame, no getBoundingClientRect() in the hot path,
// and because the bar is position:fixed it can't feed back into the layout of
// the element it is observing.
//
// Re-armed on every full render — buildHeaderHTML() recreates both nodes, so the
// previous observer is left holding a detached .hdr.
let _miniObs=null;
function initHdrMini(){
  if(_miniObs){_miniObs.disconnect();_miniObs=null;}
  const hdr=document.querySelector('.hdr'),mini=document.getElementById('hdr-mini');
  if(!hdr||!mini||!('IntersectionObserver'in window))return;
  // The first callback lands a frame or two after insertion, so a page restored
  // mid-scroll would watch the bar slide in from nothing on load. Commit that
  // one result with transitions suppressed, then hand the class back to CSS.
  let first=true;
  _miniObs=new IntersectionObserver(([e])=>{
    const on=!e.isIntersecting;
    if(on===mini.classList.contains('hdr-mini--on'))return;
    if(first)mini.classList.add('hdr-mini--nofx');
    mini.classList.toggle('hdr-mini--on',on);
    if(first){
      first=false;
      void mini.offsetWidth;                 // flush the class change unanimated
      mini.classList.remove('hdr-mini--nofx');
    }
    // A portal is positioned once, against its trigger's rect. Swapping which
    // header is on screen moves every trigger, so any open menu is now pointing
    // at nothing.
    closeAllPortals();
  },{threshold:0});
  _miniObs.observe(hdr);
}

// Header controls, auth, portals, and the outside-click closer. Nodes here
// persist across tab switches, so this runs only once per full render.
export function refreshHeaderTheme(){
  for(const img of document.querySelectorAll('#app img[src^="./logo-"]')){
    img.src=S.theme==='dark'?'./logo-dark.svg':'./logo-light.svg';
  }
  for(const button of document.querySelectorAll('[data-hdr-action="theme"]')){
    button.innerHTML=S.theme==='dark'?ICON_SUN:ICON_MOON;
  }
}

export function attachHeaderListeners(){
  document.querySelectorAll('[data-hdr-action="theme"]').forEach(b=>b.addEventListener('click',()=>{
    S.theme=S.theme==='dark'?'light':'dark';sv('wt4_theme',S.theme);scheduleSync();render('theme');
  }));
  document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>{
    if(b.dataset.tab===S.tab)return;      // already active — do nothing
    switchTab(b.dataset.tab);
  }));

  // ── Auth ────────────────────────────────────────────────────────────────────
  document.querySelectorAll('[data-hdr-action="signin"]').forEach(b=>b.addEventListener('click',()=>signInWithGoogle()));
  const logoutBtn=document.getElementById('auth-logout');
  if(logoutBtn)logoutBtn.addEventListener('click',()=>signOutUser());

  // ── Portal dropdown system ────────────────────────────────────────────────────
  // Dropdowns are appended directly to <body> so they are never clipped by
  // backdrop-filter or overflow:hidden on ancestor elements (like .hdr, .card).
  document.querySelectorAll('.portal-dropdown').forEach(el=>el.remove());

  function createPortalDropdown(id, html){
    const el=document.createElement('div');
    el.id=id;
    el.className='hdr-dropdown portal-dropdown';
    el.innerHTML=html;
    document.body.appendChild(el);
    return el;
  }

  function positionDropdown(menu, trigger){
    const r=trigger.getBoundingClientRect();
    menu.style.position='fixed';
    menu.style.top=(r.bottom+6)+'px';
    // Align the menu to the trigger’s end edge and keep it in the viewport.
    const menuW=menu.offsetWidth||200;
    let left=document.documentElement.dir==='rtl' ? Math.min(r.left, innerWidth-menuW-8) : r.right-menuW;
    if(left<8)left=8; // don't go off-screen left
    menu.style.left=left+'px';
    menu.style.right='auto';
  }

  // One menu, many triggers: the full header's button and the condensed bar's
  // both open the same portal, anchored to whichever was actually clicked.
  function wireTrigger(btn,portal){
    btn.addEventListener('click',e=>{
      e.stopPropagation();
      const wasOpen=portal.classList.contains('open');
      closeAllPortals();
      if(!wasOpen){portal.classList.add('open');positionDropdown(portal,btn);}
    });
  }

  // ── Language portal ──────────────────────────────────────────────────────────
  const langBtns=document.querySelectorAll('[data-hdr-action="lang"]');
  if(langBtns.length){
    const langPortal=createPortalDropdown('lang-menu',
      LANGUAGE_OPTIONS.map(({code:l, label})=>{
        return `<button class="hdr-dropdown-item${S.lang===l?' hdr-dropdown-item--active':''}" data-lang="${l}">${flagImg(l,'flag-ico')}<span lang="${l}">${label}</span></button>`;
      }).join(''));
    // Wire language buttons inside portal
    langPortal.querySelectorAll('[data-lang]').forEach(b=>b.addEventListener('click',e=>{
      e.stopPropagation();
      S.lang=b.dataset.lang;sv('wt4_lang',S.lang);scheduleSync();
      closeAllPortals();
      render('lang');
    }));
    langBtns.forEach(b=>wireTrigger(b,langPortal));
  }

  // ── Account portal ───────────────────────────────────────────────────────────
  const accountBtns=document.querySelectorAll('[data-hdr-action="account"]');
  if(accountBtns.length&&currentUser()){
    const accountPortal=createPortalDropdown('account-menu',
      `<div class="hdr-dropdown-user">
        <div class="hdr-dropdown-name">${currentUser().displayName||''}</div>
        <div class="hdr-dropdown-email">${currentUser().email||''}</div>
       </div>
       <div class="hdr-dropdown-divider"></div>
       <button class="hdr-dropdown-item hdr-dropdown-item--danger" id="auth-logout-portal">${t('signOut')}</button>`);
    accountPortal.querySelector('#auth-logout-portal')?.addEventListener('click',()=>signOutUser());
    accountBtns.forEach(b=>wireTrigger(b,accountPortal));
  }

  // Close portals on outside click (document-level — bind once)
  document.addEventListener('click',closeAllPortals);

  // Arm the condensed bar last: it needs both header nodes in the DOM.
  initHdrMini();
}
