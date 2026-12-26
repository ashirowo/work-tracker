// ─────────────────────────────────────────────────────────────────────────────
// ui/dom.js — small DOM utilities shared across the UI layer (Phase 6).
// escHTML: HTML-escape untrusted text for interpolation. animateModalClose:
// play the .closing exit animation, then remove overlays and run a callback.
// No app state, no imports. More utilities land here as their consumers move.
// ─────────────────────────────────────────────────────────────────────────────

// Text inputs enforce maxlength on mobile and desktop. The pattern also
// guards values supplied programmatically or restored from older drafts.
export const wageInputAttrs = 'type="text" inputmode="numeric" maxlength="6" pattern="[0-9]{1,6}" required';

export function animateModalClose(selector, callback) {
  const overlays = document.querySelectorAll(selector);
  if (!overlays.length) { callback(); return; }
  overlays.forEach(el => el.classList.add('closing'));
  // Wait for the actual slide and backdrop fade, or desktop keyframes.
  // A reversed transition may finish early and reduced motion may skip it.
  const exits = [];
  overlays.forEach(el => {
    for(const node of [el, el.querySelector('.modal'), el.querySelector('.sheet-backdrop')]){
      if(node) exits.push(...node.getAnimations().map(animation => animation.finished));
    }
  });
  Promise.allSettled(exits).then(() => {
    overlays.forEach(el => el.remove());
    callback();
  });
}

export const escHTML=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Match Arabic pay amounts to the Latin digits used in time and date fields.
// Other languages retain the device's existing number formatting.
export function numberLocale(){
  return document.documentElement.lang === 'ar' ? 'en-US' : undefined;
}
// Isolate signed amounts inside translated sentences so ₩ stays with its digits.
export function isolateAmount(amount){
  return document.documentElement.dir === 'rtl' ? '\u2066' + amount + '\u2069' : amount;
}
// Keep the arrow and amount in a single LTR run even when the caption is RTL.
export function comparisonHTML(change, amount, caption){
  const arrow=change>0?'▲ ':change<0?'▼ ':'';
  return `<bdi dir="ltr">${arrow}${amount}</bdi><span>${caption}</span>`;
}
export function monthDay(month, day){
  return document.documentElement.lang === 'ar' ? day + ' ' + month : month + ' ' + day;
}
export function compactHours(value, unit, lang){
  const space=lang==='ar'||lang==='ru'||lang==='th'?'\u202f':'';
  return value+space+unit;
}
export function acceptArabicWageDigits(input){
  input.addEventListener('input', () => {
    const digits = input.value.replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) & 15));
    if(digits === input.value) return;
    const pos = input.selectionStart;
    input.value = digits;
    input.setSelectionRange(pos, pos);
  });
}
