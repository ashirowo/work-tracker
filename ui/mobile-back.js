// Keep the real browser history in step with the visible UI. Only tab names
// and counts go into history, never form contents or account data.
const dismissers = new WeakMap();
export function registerSheet(overlay, dismiss) {
  dismissers.set(overlay, dismiss);
}

function layers() {
  const stack = [];
  const button = selector => {
    const el = document.querySelector(selector);
    if (el) stack.push(() => el.click());
  };
  const previous = document.querySelector('.obx-back');
  if (previous) {
    const steps = document.querySelectorAll('.obx-seg--done').length + 1;
    for (let i = 0; i < steps; i++) stack.push(() => previous.click());
    button('#ob-join-back');
  }
  for (const menu of document.querySelectorAll('.portal-dropdown.open, .sw-ctx-menu')) {
    stack.push(() => menu.matches('.sw-ctx-menu') ? menu.remove() : menu.classList.remove('open'));
  }
  if (document.querySelector('.sexp-bs-overlay--open')) {
    button('#sexp-bs-backdrop');
    button('#sexp-bs-view-custom:not(.sexp-bs-view--hidden) #sexp-bs-back');
  }
  for (const sheet of document.querySelectorAll('body > .sheet-open')) {
    const dismiss = dismissers.get(sheet);
    if (!dismiss) continue;
    // Editing a row temporarily replaces the shifts list.
    if (sheet.dataset.returnToShifts) stack.push(() => {});
    stack.push(() => dismiss());
    if (sheet.classList.contains('applying-days')) button('#apply-back');
    if (sheet.classList.contains('confirming-days')) button('#apply-back');
  }
  for (const menu of document.querySelectorAll('.asm-sort-menu--open')) {
    stack.push(() => {
      menu.classList.remove('asm-sort-menu--open');
      menu.parentElement.querySelector('[aria-expanded="true"]')?.setAttribute('aria-expanded','false');
    });
  }
  return stack;
}

export function initMobileBack({getTab, restoreTab, promptExit}) {
  if (!matchMedia('(pointer: coarse), (max-width: 540px)').matches) return;
  const current = () => history.state?.shiftr;
  const write = (method, tab, depth) =>
    history[method]({...history.state, shiftr:{tab, depth}}, '');
  const push = depth => write('pushState', getTab(), depth);
  history.scrollRestoration = 'manual';
  // The bottom entry lets a second Back leave through the browser normally.
  if (!current()) write('replaceState', getTab(), -1);
  else if (current().tab !== getTab()) restoreTab(current().tab);
  if (current().depth === -1) push(0);

  let exiting, hidePrompt, unwinding = false, traversing = false;
  function arm() {
    clearTimeout(exiting);
    hidePrompt?.();
    hidePrompt = null;
    exiting = null;
    if (current()?.depth === -1) push(0);
  }
  function sync() {
    const state = current();
    if (!state || unwinding || document.querySelector('.sheet-open.closing, .obx-leave')) return;
    const stack = layers();
    const depth = stack.length;
    // A second swipe can arrive during a sheet exit. Finish one transition
    // at a time, then continue toward the latest browser destination.
    if (traversing) {
      if (depth > Math.max(0, state.depth)) {
        stack.at(-1)();
        return;
      }
      traversing = false;
      if (state.tab !== getTab()) restoreTab(state.tab);
      if (state.depth === -1) {
        exiting = setTimeout(arm, 2000);
        hidePrompt = promptExit();
        return;
      }
    }
    if (exiting && !depth && state.tab === getTab()) return;
    arm();
    // Closing with X, Save, a backdrop or a drag consumes the same entries
    // as Back. Wait for the traversal before recording a new destination.
    if (state.depth > depth || (state.depth > 0 && state.tab !== getTab())) {
      unwinding = true;
      history.go((state.tab === getTab() ? depth : 0) - state.depth);
      return;
    }
    if (current().tab !== getTab()) push(0);
    for (let i = current().depth; i < depth; i++) push(i + 1);
  }
  window.addEventListener('popstate', () => {
    const state = current();
    if (!state) return;
    if (unwinding) {
      unwinding = false;
      sync();
      return;
    }
    // A tab in flight has no entry until it lands. Cancel the pending
    // animation and stay on its source instead of skipping another tab.
    if (document.querySelector('#tab-track.is-paging') && state.depth <= 0) {
      restoreTab(getTab());
      push(0);
      return;
    }
    traversing = true;
    sync();
  });
  // Sheets, portals and onboarding are mounted independently of app renders.
  const observer = new MutationObserver(records => {
    if (records.some(r => r.type === 'childList'
      ? r.target === document.body || r.target.closest('#ob-overlay') ||
        [...r.removedNodes].some(el => el.nodeType === 1 &&
          (el.matches('.asm-sort-menu--open') || el.querySelector('.asm-sort-menu--open')))
      : r.target.matches('.portal-dropdown,.asm-sort-menu,.asm-pp-menu,.sheet-open,.sexp-bs-overlay,.sexp-bs-view,#ob-body')))
      sync();
  });
  observer.observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:['class']});
  window.addEventListener('pageshow', event => { if (event.persisted) arm(); });
  sync();
  return sync;
}
