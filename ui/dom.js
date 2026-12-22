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
