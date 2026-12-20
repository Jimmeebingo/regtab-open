let current = 'light';

export function getTheme() {
  return current;
}

export function applyTheme(root, name) {
  current = name === 'dark' ? 'dark' : 'light';
  root.dataset.theme = current;
  root.dispatchEvent(new CustomEvent('regtab-theme-change', { detail: { theme: current } }));
  return current;
}

export function toggleTheme(root) {
  return applyTheme(root, current === 'dark' ? 'light' : 'dark');
}

export function initTheme(root) {
  return applyTheme(root, 'light');
}
