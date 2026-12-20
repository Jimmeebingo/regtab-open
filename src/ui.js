const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = matchMedia('(hover: hover) and (pointer: fine) and (min-width: 721px)');

export function canAnimate() {
  return !reducedMotion.matches && !document.hidden;
}

export function createIcon(name, className = 'icon') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#icon-' + name);
  svg.append(use);
  return svg;
}

export function initEditor(input) {
  const gutter = document.getElementById('editor-gutter');
  const marker = document.getElementById('editor-line');
  const tokenMarker = document.getElementById('editor-token');
  const ruler = document.createElement('canvas').getContext('2d');
  const numbers = document.createElement('div');
  gutter.append(numbers);

  let lineCount = 1;
  let lineHeight = 19;
  let padding = 12;
  let visibleCount = 0;
  let firstLine = -1;
  let lastLine = -1;
  let locatedLine = 0;
  let locatedToken = null;
  let clearHighlightTimer;
  let paddingLeft = 0;
  let tabWidth = 0;

  function paintLines() {
    const top = input.scrollTop;
    const first = Math.floor(top / lineHeight);
    const last = Math.min(lineCount, first + visibleCount);
    if (first !== firstLine || last !== lastLine) {
      const labels = [];
      for (let line = first + 1; line <= last; line += 1) {
        const label = document.createElement('span');
        label.textContent = String(line).padStart(2, '0');
        labels.push(label);
      }
      numbers.replaceChildren(...labels);
      firstLine = first;
      lastLine = last;
    }
    numbers.style.translate = '0 ' + (padding + first * lineHeight - top) + 'px';
    if (!locatedLine) return;
    const y = padding + (locatedLine - 1) * lineHeight - top;
    marker.style.translate = '0 ' + y + 'px';
    if (locatedToken) {
      const x = paddingLeft + locatedToken.from - input.scrollLeft;
      tokenMarker.style.translate = (x - 2) + 'px ' + y + 'px';
      tokenMarker.style.width = (locatedToken.to - locatedToken.from + 4) + 'px';
    }
  }

  function clearHighlight() {
    clearTimeout(clearHighlightTimer);
    locatedLine = 0;
    locatedToken = null;
    marker.classList.remove('is-located');
    tokenMarker.classList.remove('is-located');
    tokenMarker.hidden = true;
  }

  function sync() {
    clearHighlight();
    lineCount = 1;
    const text = input.value;
    for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) {
      lineCount += 1;
    }
    paintLines();
  }

  function resize() {
    const style = getComputedStyle(input);
    lineHeight = parseFloat(style.lineHeight) || lineHeight;
    padding = parseFloat(style.paddingTop) || padding;
    paddingLeft = parseFloat(style.paddingLeft) || 0;
    ruler.font = style.fontSize + ' ' + style.fontFamily;
    tabWidth = ruler.measureText(' '.repeat(Number(style.tabSize) || 4)).width;
    if (locatedToken) measureToken(locatedToken.line, locatedToken.range);
    visibleCount = Math.ceil(input.clientHeight / lineHeight) + 1;
    paintLines();
  }

  input.addEventListener('scroll', paintLines, { passive: true });
  input.addEventListener('input', sync);
  new ResizeObserver(resize).observe(input);
  resize();

  function measurePrefix(text) {
    const parts = text.split('\t');
    let width = ruler.measureText(parts[0]).width;
    for (const part of parts.slice(1)) {
      width = (Math.floor(width / tabWidth) + 1) * tabWidth + ruler.measureText(part).width;
    }
    return width;
  }

  function measureToken(line, range) {
    locatedToken = {
      line, range,
      from: measurePrefix(line.slice(0, range.start)),
      to: measurePrefix(line.slice(0, range.end)),
    };
  }

  function highlightLine(lineNumber, line, range, selection) {
    clearHighlight();
    locatedLine = lineNumber;
    let left = input.scrollLeft;
    if (range) {
      measureToken(line, range);
      const right = paddingLeft + locatedToken.to;
      if (right > left + input.clientWidth - 12 || locatedToken.from < left) {
        left = Math.max(0, locatedToken.from - 18);
      }
      tokenMarker.hidden = false;
    }
    const top = Math.max(0, (lineNumber - 3) * lineHeight);
    paintLines();
    input.scrollTo({ left, top, behavior: canAnimate() ? 'smooth' : 'instant' });
    if (!canAnimate()) paintLines();
    void marker.offsetWidth;
    marker.classList.add('is-located');
    if (range) tokenMarker.classList.add('is-located');
    clearHighlightTimer = setTimeout(() => {
      clearHighlight();
      if (input.selectionStart === selection.start && input.selectionEnd === selection.end) {
        input.setSelectionRange(selection.end, selection.end);
      }
    }, 1500);
  }

  return { sync, highlightLine };
}

export function initAmbience() {
  const root = document.documentElement;
  const nav = document.querySelector('.app-nav');
  const ambience = document.querySelector('.ambience');
  const pointer = { x: 0, y: 0, targetX: 0, targetY: 0 };
  let frame = 0;
  let spot = null;
  let lastTarget = null;
  let scrollOffset = 0;
  const interactive = () => finePointer.matches && canAnimate();

  function paint() {
    frame = 0;
    if (!interactive()) return;
    pointer.x += (pointer.targetX - pointer.x) * .09;
    pointer.y += (pointer.targetY - pointer.y) * .09;
    ambience.style.setProperty('--light-x', (pointer.x * .65).toFixed(2) + 'px');
    ambience.style.setProperty('--light-y', (pointer.y * .55).toFixed(2) + 'px');
    ambience.style.setProperty('--ribbon-x', (pointer.x * .018).toFixed(2) + 'px');
    ambience.style.setProperty('--ribbon-y', (pointer.y * .022 + scrollOffset).toFixed(2) + 'px');

    if (spot) {
      const bounds = spot.element.getBoundingClientRect();
      spot.element.style.setProperty('--spot-x', (spot.x - bounds.left) + 'px');
      spot.element.style.setProperty('--spot-y', (spot.y - bounds.top) + 'px');
      spot = null;
    }
    if (Math.abs(pointer.x - pointer.targetX) + Math.abs(pointer.y - pointer.targetY) > .2) schedule();
  }

  function schedule() {
    if (!frame && interactive()) frame = requestAnimationFrame(paint);
  }

  function onScroll() {
    nav.classList.toggle('is-scrolled', window.scrollY > 12);
    scrollOffset = Math.min(window.scrollY, 800) * -.022;
    schedule();
  }

  function reset() {
    cancelAnimationFrame(frame);
    frame = 0;
    spot = null;
    pointer.x = pointer.targetX = 0;
    pointer.y = pointer.targetY = 0;
    if (lastTarget) {
      lastTarget.style.removeProperty('--spot-x');
      lastTarget.style.removeProperty('--spot-y');
      lastTarget = null;
    }
    ambience.removeAttribute('style');
    root.classList.toggle('page-inactive', document.hidden);
  }

  document.addEventListener('pointermove', (event) => {
    if (!interactive() || event.pointerType !== 'mouse') return;
    pointer.targetX = event.clientX - innerWidth / 2;
    pointer.targetY = event.clientY - innerHeight / 2;
    const element = event.target.closest('.spot, .control.primary, .nav-inner');
    if (lastTarget && lastTarget !== element) {
      lastTarget.style.removeProperty('--spot-x');
      lastTarget.style.removeProperty('--spot-y');
    }
    lastTarget = element;
    spot = element ? { element, x: event.clientX, y: event.clientY } : null;
    schedule();
  }, { passive: true });
  root.addEventListener('pointerleave', () => {
    pointer.targetX = pointer.targetY = 0;
    schedule();
  });
  window.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('visibilitychange', reset);
  reducedMotion.addEventListener('change', reset);
  finePointer.addEventListener('change', reset);
  onScroll();
}

export function initGuideReveal() {
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      if (canAnimate()) entry.target.classList.add('entering');
      observer.unobserve(entry.target);
    });
  }, { threshold: .15 });
  document.querySelectorAll('.guide-steps > li').forEach((item, index) => {
    item.style.setProperty('--enter-delay', (index * 28) + 'ms');
    observer.observe(item);
  });
}

export function renderGuideExample(source, sourceLabel, data) {
  const excerpt = document.getElementById('guide-source');
  source.split('\n').slice(0, 4).forEach((line, index) => {
    const row = document.createElement('span');
    const number = document.createElement('b');
    number.setAttribute('aria-hidden', 'true');
    number.textContent = String(index + 1).padStart(2, '0');
    row.append(number, line);
    excerpt.append(row);
  });
  document.querySelector('#guide-result span').textContent =
    sourceLabel + ' · ' + data.rows.length + ' 个系数项 · ' + data.statistics.length + ' 项统计信息';

  const table = document.createElement('table');
  table.className = 'guide-table';
  table.createCaption().textContent = data.title;
  const header = table.createTHead().insertRow();
  data.columns.forEach((column) => {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = column;
    header.append(cell);
  });
  const body = table.createTBody();
  data.rows.forEach(({ cells }) => {
    const row = body.insertRow();
    cells.forEach((value) => { row.insertCell().textContent = value; });
  });
  const note = document.createElement('p');
  note.className = 'table-note';
  note.textContent = data.statistics.map(({ cells }) => cells[0]).join(' · ');
  document.getElementById('guide-table').append(table, note);
}

export function initFaqIndex() {
  const view = document.getElementById('view-faq');
  const links = [...view.querySelectorAll('.faq-index a')];
  const cards = links.map((link) => document.getElementById(link.hash.slice(1)));
  const indicator = view.querySelector('.faq-indicator');
  let active = 0;
  let requested = null;
  let scrollFrame = 0;
  let scrollTimer = 0;

  function select(index) {
    links[active].removeAttribute('aria-current');
    active = index;
    const link = links[index];
    link.setAttribute('aria-current', 'location');
    indicator.style.setProperty('--index-y', link.offsetTop + 'px');
    indicator.style.setProperty('--index-height', link.offsetHeight + 'px');
    indicator.classList.add('is-placed');
  }

  links.forEach((link, index) => {
    link.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const card = cards[index];
      select(index);
      requested = index;
      card.open = true;
      card.querySelector('summary').focus({ preventScroll: true });
      card.scrollIntoView({ block: 'start', behavior: canAnimate() ? 'smooth' : 'instant' });
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => { requested = null; }, 650);
    });
  });

  window.addEventListener('scroll', () => {
    if (view.hidden || scrollFrame || requested !== null) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if (view.hidden) return;
      const navBottom = document.querySelector('.app-nav').getBoundingClientRect().bottom;
      const cutoff = navBottom + 62;
      const lastPassed = cards.findLastIndex((card) => card.getBoundingClientRect().top < cutoff);
      if (lastPassed !== active) select(Math.max(0, lastPassed));
    });
  }, { passive: true });
  new ResizeObserver(() => { if (!view.hidden) select(active); }).observe(view.querySelector('.faq-index-links'));
}

const copyTimers = new WeakMap();

export function showCopied(button) {
  clearTimeout(copyTimers.get(button));
  button.classList.add('is-copied');
  copyTimers.set(button, setTimeout(() => button.classList.remove('is-copied'), 1400));
}
