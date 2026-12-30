import { animateModalClose, won } from './dom.js';
import { attachSheetGestures } from './motion.js';
import { defaultTargetFor, targetFor, salaryTargetLabel, salaryGoal, parseSalaryTarget, exceedsSalaryLimit, MAX_SALARY_TARGET } from '../domain/salary-target.js';
import { LANG_LOCALE } from '../translations.js';

export function targetFields(t, tgt, id, locale) {
  const presets = [2500000,3000000,3500000].map(amount => {
    const label = salaryTargetLabel(amount,locale);
    // The Arabic heading supplies the shared unit so each button fits on one line.
    const text = locale===LANG_LOCALE.ar ? (amount/1e6).toLocaleString(locale) : label;
    return `<button type="button" aria-label="${label}" aria-pressed="${tgt===amount}" class="s3-pill${tgt===amount?' s3-pill--active':''}" data-target-preset="${amount}" dir="ltr">${text}</button>`;
  });
  return `
      <div class="s3-sub-label s3-presets-label">${t('monthlyTargetPresets')}</div>
      <div class="s3-pill-grid s3-pill-grid--3">
        ${presets.join('')}
      </div>

      <label class="s3-sub-label" for="${id}">${t('monthlyTargetCustom')}</label>
      <div class="s3-custom-row--full s3-custom-row">
        <input class="s3-inp s3-inp--full" id="${id}" type="text" dir="ltr" required value="${tgt.toLocaleString(locale===LANG_LOCALE.fr ? locale : 'en-US')}" title="${t('monthlyTargetSub')}" placeholder="${locale===LANG_LOCALE.ar?'2,500,000':salaryTargetLabel(2500000,locale).replace(/^₩|원$/g,'')}">
        <span class="s3-inp-unit">${locale==='ko-KR'?'원':'₩'}</span>
      </div>

`;
}

export function bindTargetFields(root, t, onPreview, onSave) {
  if(!root)return;
  const french=document.documentElement.lang==='fr';
  const inputLocale=french ? LANG_LOCALE.fr : 'en-US';
  const separator=french ? '\u202f' : ',';
  const groupedInteger=french ? /^\d{1,3}(?:\u202f\d{3})+$/ : /^\d{1,3}(?:,\d{3})+$/;
  const unit=root.querySelector('.s3-custom-row--full .s3-inp-unit');
  function previewTargetSalary(v){
    onPreview(v);
    root.querySelectorAll('[data-target-preset]').forEach(b=>{
      b.setAttribute('aria-pressed', Number(b.dataset.targetPreset)===v);
      b.classList.toggle('s3-pill--active', parseInt(b.dataset.targetPreset)===v);
    });
  }
  const rangeMessage=document.documentElement.lang==='ar' ? t('monthlyTargetRange')
    : t('monthlyTargetRange')+' '+won(1)+' – '+won(MAX_SALARY_TARGET);
  const saveTargetBtn=root.querySelector('[data-save-goal]');
  if(saveTargetBtn)saveTargetBtn.addEventListener('click',()=>{
    const inp=root.querySelector('input');
    if(!inp)return;
    const v=parseSalaryTarget(inp.value);
    if(!v){
      inp.setCustomValidity(rangeMessage);
      inp.reportValidity();
      return;
    }
    onSave(v);
  });
  // Salary target presets — preview ring immediately on click
  root.querySelectorAll('[data-target-preset]').forEach(btn=>{
    btn.addEventListener('click',()=>{
      const v=parseInt(btn.dataset.targetPreset);
      const inp=root.querySelector('input');
      if(inp){inp.value=v.toLocaleString(inputLocale);inp.setCustomValidity('');}
      if(unit)unit.hidden=false;
      previewTargetSalary(v);
    });
  });
  // Custom input — preview ring live as user types
  const targetInp=root.querySelector('input');
  if(targetInp){
    // Skip a grouping separator when deleting so the adjacent digit is removed.
    targetInp.addEventListener('beforeinput',e=>{
      const i=targetInp.selectionStart;
      if(i!==targetInp.selectionEnd || !groupedInteger.test(targetInp.value))return;
      if(e.inputType==='deleteContentBackward' && targetInp.value[i-1]===separator)
        targetInp.setSelectionRange(i-1,i-1);
      if(e.inputType==='deleteContentForward' && targetInp.value[i]===separator)
        targetInp.setSelectionRange(i+1,i+1);
    });
    let decimalComma=false;
    function updateSalaryInput(e){
      if(e.isComposing)return;
      targetInp.setCustomValidity('');
      // Remove auto-inserted separators before interpreting a typed suffix (9900m).
      if(/^\p{L}+$/u.test(e.data || "") && groupedInteger.test(targetInp.value.replace(/\s*\p{L}+$/u,''))){
        targetInp.value=targetInp.value.replaceAll(separator,'');
      }
      const text=targetInp.value;
      // Preserve decimal shorthand such as 3.5m while it is being entered.
      decimalComma=(decimalComma || e.data===',') && /^\d{1,3},\d{0,2}$/.test(text);
      if(text.length<=32 && /^\d+$/.test(text.replaceAll(separator,'')) && !decimalComma){
        const caret=targetInp.selectionStart;
        const digitsBefore=text.slice(0,caret).replaceAll(separator,'').length;
        const grouped=text.replaceAll(separator,'').replace(/\B(?=(\d{3})+(?!\d))/g,separator);
        if(grouped!==text){
          targetInp.value=grouped;
          let pos=0, digits=0;
          while(pos<grouped.length && digits<digitsBefore){
            if(grouped[pos++]!==separator)digits++;
          }
          targetInp.setSelectionRange(pos,pos);
        }
      }
      // Keep the field, preview and saved value in sync even on paste or IME input.
      if(exceedsSalaryLimit(targetInp.value)){
        targetInp.value=MAX_SALARY_TARGET.toLocaleString(inputLocale);
        decimalComma=false;
      }
      if(unit)unit.hidden=/(?:원|وون)\s*$/.test(targetInp.value);
      const v=parseSalaryTarget(targetInp.value);
      if(v)previewTargetSalary(v);
      else if(targetInp.value.trim())targetInp.setCustomValidity(rangeMessage);
    }
    targetInp.addEventListener('input',updateSalaryInput);
    targetInp.addEventListener('compositionend',updateSalaryInput);
    targetInp.addEventListener('keydown',e=>{
      if(e.key==='Enter' && !e.isComposing)saveTargetBtn.click();
    });
  }
}

export function openMonthTarget({S, t, button, onSave}) {
  const month = button.dataset.editGoal;
  const earned = Number(button.dataset.earned);
  const amount = targetFor(S, month);
  const fallback = defaultTargetFor(S, month);
  const custom = Object.hasOwn(S.monthlyTargets, month);
  const title = new Date(month+'-01T12:00:00').toLocaleDateString(LANG_LOCALE[S.lang],
    {month:'long', year:'numeric', calendar:'gregory'});
  const dialog = document.createElement('dialog');
  dialog.className = 'modal-overlay';
  dialog.id = 'goal-dialog';
  dialog.setAttribute('aria-labelledby','goal-title goal-month');
  dialog.innerHTML = `
    <div class="modal wm-modal">
      <div class="wm-glow" aria-hidden="true"></div>
      <div class="wm-header">
        <div class="wm-header-badge" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/>
            <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/>
          </svg>
        </div>
        <div class="wm-header-text">
          <h3 class="wm-title" id="goal-title">${t('monthlyTarget')}</h3>
          <div class="wm-subtitle" id="goal-month">${title}</div>
        </div>
        <button class="asm-close-btn wm-close" aria-label="${t('cancel')}" autofocus>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="wm-divider"></div>
      <div class="wm-scroll">
        <div class="goal-progress">
          <div class="goal-earnings">
            <div class="goal-caption">${t('earnedSoFar')}</div>
            <bdi class="goal-earned">${won(earned)}</bdi>
            <div class="goal-balance">
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
                <circle cx="8" cy="8" r="8" fill="currentColor" opacity=".16"/>
                <path d="m4.5 8 2.3 2.3 4.7-4.7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
              <span></span><bdi></bdi>
            </div>
          </div>
          <div class="goal-meter">
            <svg viewBox="0 0 80 80" aria-hidden="true" fill="none" stroke-width="6">
              <defs>
                <linearGradient id="goal-gradient" x1="0" y1="1" x2="1" y2="0">
                  <stop stop-color="var(--goal-accent)"/>
                  <stop offset="1" stop-color="var(--goal-tip)"/>
                </linearGradient>
              </defs>
              <circle cx="40" cy="40" r="35" stroke="currentColor" opacity=".13"/>
              <circle class="goal-arc" cx="40" cy="40" r="35" transform="rotate(-90 40 40)"
                pathLength="100" stroke-dasharray="100" stroke-linecap="round" stroke="url(#goal-gradient)"/>
            </svg>
            <output dir="ltr" for="month-target-input"></output>
          </div>
        </div>
        ${targetFields(t,amount,'month-target-input',LANG_LOCALE[S.lang])}
      </div>
      <div class="wm-actions">
        <button class="wm-btn-save" data-save-goal>${t('save')}</button>
      </div>
      <div class="wm-secure">
        <button class="goal-default" ${custom?'':'disabled'}>
          ${t(custom?'useDefaultTarget':'defaultTarget')} · <bdi>${won(fallback)}</bdi>
        </button>
      </div>
    </div>`;
  const balanceLabel=dialog.querySelector('.goal-balance span');
  const balanceAmount=dialog.querySelector('.goal-balance bdi');
  balanceAmount.dir='ltr';
  const preview = value => {
    const {target,salaryProgress:pct} = salaryGoal(earned,value);
    const gap=earned-target;
    const progress=dialog.querySelector('.goal-progress');
    progress.classList.toggle('is-reached',gap>=0);
    // In Arabic the surplus amount precedes "فوق الهدف" in reading order.
    if(S.lang==='ar'){
      if(gap>0) balanceLabel.before(balanceAmount);
      else balanceLabel.after(balanceAmount);
    }
    balanceLabel.textContent=t(
      gap>0?'aboveTarget':gap===0?'targetReached':'salaryRemaining'
    );
    balanceAmount.textContent=gap===0?'':won(Math.abs(gap));
    progress.querySelector('output').value=pct+'%';
    const arc=progress.querySelector('.goal-arc');
    arc.style.strokeDashoffset=100-pct;
    arc.style.opacity=pct===0?'0':'1';
  };
  const close = () => {
    if(dialog.classList.contains('closing'))return;
    animateModalClose('#goal-dialog', () => {
      document.body.classList.remove('modal-open');
      document.querySelector('[data-edit-goal]')?.focus({preventScroll:true});
    });
  };
  const save = value => {
    if(dialog.classList.contains('closing'))return;
    close();
    onSave(month,value);
  };
  preview(amount);
  bindTargetFields(dialog,t,preview,save);
  dialog.querySelector('.goal-default').onclick = () => save(null);
  dialog.querySelector('.wm-close').onclick = close;
  dialog.oncancel = e => { e.preventDefault(); close(); };
  dialog.onclick = e => { if(e.target===dialog)close(); };
  document.body.classList.add('modal-open');
  document.body.append(dialog);
  dialog.showModal();
  attachSheetGestures(dialog,close);
}
