const diamond = `<g transform="rotate(45 12 12)" fill="currentColor">
    <rect x="3" y="3" width="18" height="18" rx="5" fill-opacity=".12" stroke-opacity=".35" stroke-width="1.25"/>
    <rect x="7.5" y="7.5" width="9" height="9" rx="2.5" stroke="none"/>
  </g>`;
const icons = {
  success: diamond,
  error: diamond,
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-1"/>',
};
let removeCurrent;

export function showSnackbar(message, { type = 'success', actionLabel, onAction, duration = 4500 } = {}) {
  removeCurrent?.();
  const el = document.createElement('div');
  el.className = 'snackbar snackbar--' + type;
  el.innerHTML = `<svg aria-hidden="true" class="snackbar__ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${icons[type]}</svg>`;
  const label = document.createElement('span');
  label.className = 'snackbar__msg';
  label.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.append(label);

  let timer, pointer, startX, threshold, dragged = false, closing = false;
  function remove() {
    closing = true;
    clearTimeout(timer);
    el.remove();
    if (removeCurrent === remove) removeCurrent = undefined;
  }
  function dismiss(dx = 0) {
    if (closing) return;
    closing = true;
    clearTimeout(timer);
    el.classList.remove('snackbar--visible');
    if (dx) {
      el.classList.add('snackbar--swiped');
      el.style.setProperty('--swipe', (dx + Math.sign(dx) * 20) + 'px');
    }
    timer = setTimeout(remove, 220);
  }
  if (onAction) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'snackbar__btn';
    button.textContent = actionLabel;
    button.addEventListener('click', event => {
      if (closing || (dragged && event.detail)) return;
      dismiss();
      onAction();
    });
    el.append(button);
  }

  el.addEventListener('pointerdown', event => {
    if (closing || !event.isPrimary || event.button !== 0 || pointer != null) return;
    pointer = event.pointerId;
    startX = event.clientX;
    threshold = Math.min(72, el.offsetWidth / 4);
    dragged = false;
    // Capture on the original target so a tap still reaches Undo.
    event.target.setPointerCapture(pointer);
    clearTimeout(timer);
  });
  el.addEventListener('pointermove', event => {
    if (event.pointerId !== pointer) return;
    const dx = event.clientX - startX;
    if (!dragged && Math.abs(dx) < 8) return;
    dragged = true;
    el.classList.add('snackbar--dragging');
    el.style.setProperty('--swipe', dx + 'px');
    el.style.setProperty('--swipe-opacity', Math.max(0, 1 - Math.abs(dx) / (threshold * 1.4)));
  });
  function finish(event) {
    if (event.pointerId !== pointer) return;
    pointer = null;
    el.classList.remove('snackbar--dragging');
    const dx = event.clientX - startX;
    if (event.type === 'pointerup' && Math.abs(dx) >= threshold) {
      dismiss(dx);
    } else {
      el.style.removeProperty('--swipe');
      el.style.removeProperty('--swipe-opacity');
      timer = setTimeout(dismiss, duration);
    }
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    el.addEventListener(name, finish);
  }
  removeCurrent = remove;
  document.body.append(el);
  requestAnimationFrame(() => {
    if (closing) return;
    label.textContent = message;
    el.classList.add('snackbar--visible');
    timer = setTimeout(dismiss, duration);
  });
  return remove;
}
