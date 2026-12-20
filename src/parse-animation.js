import { buildParseSummary, PARSE_STEPS } from './parse-flow.js';
import { createIcon } from './ui.js';

export function createParseAnimation(root) {
  const summary = root.querySelector('#pa-summary');
  const text = root.querySelector('#pa-text');
  const time = root.querySelector('#pa-time');
  const stepsWrap = root.querySelector('#pa-steps');
  const stepsList = root.querySelector('#pa-steps-list');

  const stepItems = PARSE_STEPS.map((label) => {
    const li = document.createElement('li');
    li.className = 'pa-step';
    const mark = document.createElement('span');
    mark.className = 'pa-step-mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.append(createIcon('check'));
    const labelEl = document.createElement('span');
    labelEl.className = 'pa-step-label';
    labelEl.textContent = label;
    li.append(mark, labelEl);
    stepsList.append(li);
    return li;
  });

  let timer = null;
  let startedAt = 0;

  function setState(next) {
    root.className = `parse-animation is-${next}`;
  }

  function stopTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function clearSteps() {
    stepItems.forEach((li) => {
      li.className = 'pa-step';
      li.removeAttribute('aria-current');
    });
  }

  function expand() {
    stepsWrap.inert = false;
    stepsWrap.classList.add('is-open');
    summary.setAttribute('aria-expanded', 'true');
  }

  function collapse() {
    stepsWrap.inert = true;
    stepsWrap.classList.remove('is-open');
    summary.setAttribute('aria-expanded', 'false');
  }

  function reset(message = '等待输入回归数据') {
    stopTimer();
    clearSteps();
    setState('idle');
    time.hidden = true;
    time.textContent = '';
    collapse();
    text.textContent = message;
  }

  function start() {
    stopTimer();
    clearSteps();
    setState('running');
    expand();
    time.hidden = false;
    startedAt = performance.now();
    time.textContent = '';
    timer = setInterval(() => {
      if (document.hidden) return;
      time.textContent = `${((performance.now() - startedAt) / 1000).toFixed(2)}s`;
    }, 33);
    text.textContent = '正在解析回归数据…';
  }

  function markStep(index, stepState) {
    const item = stepItems[index];
    item.className = `pa-step is-${stepState}`;
    if (stepState === 'running') item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  }

  function finish({ elapsedMs, terms, statistics, warnings }) {
    stopTimer();
    setState('done');
    time.hidden = true;
    stepItems.forEach((_, index) => markStep(index, 'done'));
    const [heading, ...details] = buildParseSummary({ terms, statistics, warnings, elapsedMs }).split(' · ');
    const title = document.createElement('strong');
    title.textContent = heading;
    const meta = document.createElement('span');
    meta.className = 'pa-meta';
    meta.textContent = details.join(' · ');
    text.replaceChildren(title, meta);
    expand();
  }

  function fail({ failedStepIndex, message }) {
    stopTimer();
    setState('failed');
    stepItems.forEach((item, index) => {
      if (index < failedStepIndex) markStep(index, 'done');
      if (index > failedStepIndex) item.className = 'pa-step';
    });
    markStep(failedStepIndex, 'failed');
    expand();
    time.hidden = true;
    text.textContent = `解析失败：${message}`;
  }

  summary.addEventListener('click', () => {
    if (stepsWrap.classList.contains('is-open')) collapse();
    else expand();
  });

  return { reset, start, markStep, finish, fail };
}
