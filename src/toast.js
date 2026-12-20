let toastEl = null;
let hideTimer = null;

export function initToast(el) {
  toastEl = el;
}

export function showToast(message, kind = 'info', duration = 2400) {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.className = `toast is-visible kind-${kind}`;
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    toastEl.classList.remove('is-visible');
  }, duration);
}

export function clearToast() {
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = null;
  if (!toastEl) return;
  toastEl.classList.remove('is-visible');
  toastEl.textContent = '';
}
