export function placeIndicator(indicator, item) {
  indicator.style.left = `${item.offsetLeft}px`;
  indicator.style.width = `${item.offsetWidth}px`;
  indicator.classList.add('is-placed');
}

export function switchView(panels, items, indicator, name) {
  Object.entries(panels).forEach(([key, panel]) => {
    if (panel) panel.hidden = key !== name;
  });
  let active = null;
  items.forEach((item) => {
    const isActive = item.dataset.viewTarget === name;
    item.classList.toggle('is-active', isActive);
    if (isActive) {
      item.setAttribute('aria-current', 'page');
      active = item;
    } else {
      item.removeAttribute('aria-current');
    }
  });
  if (indicator && active) placeIndicator(indicator, active);
  return active;
}
