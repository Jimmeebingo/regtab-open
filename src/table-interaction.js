import { canAnimate, createIcon } from './ui.js';

function action(name, text, iconOnly = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'preview-action';
  button.append(createIcon(name, 'icon preview-icon'));
  if (iconOnly) {
    button.setAttribute('aria-label', text);
    button.title = text;
  } else {
    button.append(text);
  }
  return button;
}

function layer(className) {
  const node = document.createElement('div');
  node.className = 'preview-layer ' + className;
  document.body.append(node);
  return node;
}

export function createTableInteraction(preview, { readName, writeName }) {
  const toolbar = layer('preview-toolbar');
  const toolBody = document.createElement('div');
  toolBody.className = 'preview-toolbar-inner preview-glass';
  toolBody.setAttribute('role', 'group');
  toolBody.setAttribute('aria-label', '变量名称操作');
  const rename = action('pencil', '重命名');
  const restore = action('restore', '恢复原名');
  toolBody.append(rename, restore);
  toolbar.append(toolBody);
  toolbar.inert = true;

  const editor = layer('preview-editor-layer');
  editor.hidden = true;
  const fieldset = document.createElement('div');
  fieldset.className = 'preview-edit preview-glass';
  const editInput = document.createElement('input');
  editInput.autocomplete = 'off';
  editInput.spellcheck = false;
  editInput.setAttribute('aria-label', '变量显示名');
  editInput.setAttribute('aria-describedby', 'preview-edit-hint');
  const save = action('check', '保存修改', true);
  save.classList.add('preview-save');
  const cancel = action('cancel', '取消编辑', true);
  fieldset.append(editInput, save, cancel);
  const hint = document.createElement('div');
  hint.className = 'preview-edit-hint preview-glass';
  hint.id = 'preview-edit-hint';
  const original = document.createElement('span');
  original.className = 'preview-original';
  const keys = document.createElement('div');
  keys.className = 'preview-keys';
  for (const [key, text] of [['Enter', ' 保存'], ['Esc', ' 取消']]) {
    const item = document.createElement('span');
    const keyboardKey = document.createElement('kbd');
    keyboardKey.textContent = key;
    item.append(keyboardKey, text);
    keys.append(item);
  }
  const editRestore = action('restore', '恢复原名');
  keys.append(editRestore);
  hint.append(original, keys);
  editor.append(fieldset, hint);

  const notice = layer('preview-notice preview-glass');
  notice.hidden = true;
  const noticeText = document.createElement('b');
  const undo = action('undo', '撤销');
  notice.append(createIcon('check', 'icon preview-icon'), noticeText, undo);
  const announcement = document.createElement('span');
  announcement.className = 'sr-only';
  announcement.setAttribute('role', 'status');
  document.body.append(announcement);

  const tooltip = layer('preview-tooltip preview-glass');
  tooltip.id = 'preview-locate-tip';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.textContent = '点击定位原文';
  tooltip.hidden = true;

  let anchored;
  let editing;
  let renamed;
  let numericAnchor;
  let hoverTimer;
  let dismissTimer;
  let noticeTimer;
  let closingAnimation;
  let openingAnimation;
  let showGuide = true;
  let frame = 0;
  let pointerFrame = 0;
  let lastPointer;

  function moveLayer(node, x, y) {
    node.style.setProperty('--preview-layer-x', Math.round(x) + 'px');
    node.style.setProperty('--preview-layer-y', Math.round(y) + 'px');
  }

  function viewportBounds() {
    const nav = document.querySelector('.app-nav').getBoundingClientRect();
    return { top: Math.max(8, nav.bottom + 6), bottom: document.documentElement.clientHeight - 8 };
  }

  function horizontalBounds() {
    const paper = preview.getBoundingClientRect();
    return {
      left: Math.max(8, paper.left + 8),
      right: Math.min(document.documentElement.clientWidth - 8, paper.right - 8),
    };
  }

  function visibleAnchor(box) {
    const horizontal = horizontalBounds();
    const vertical = viewportBounds();
    return box.right > horizontal.left && box.left < horizontal.right
      && box.bottom > vertical.top && box.top < vertical.bottom;
  }

  function tableEdgeY(height, aboveOnly = false) {
    const table = preview.querySelector('table').getBoundingClientRect();
    const { top, bottom } = viewportBounds();
    if (table.top - height - 7 >= top) return table.top - height - 7;
    if (!aboveOnly && table.bottom + height + 7 <= bottom) return table.bottom + 7;
    return top;
  }

  function positionToolbar(instant = false) {
    if (!anchored?.button.isConnected) return hideToolbar();
    const box = anchored.button.getBoundingClientRect();
    if (!visibleAnchor(box)) return hideToolbar();
    const { left, right } = horizontalBounds();
    const { top, bottom } = viewportBounds();
    const width = toolbar.offsetWidth;
    const height = toolbar.offsetHeight;
    const numberStart = anchored.row.querySelector('.source-value')?.getBoundingClientRect().left ?? right;
    const roomBeforeNumber = Math.min(right, numberStart - 7) - left;
    const compact = width > roomBeforeNumber;
    const maxX = Math.max(left, (compact ? right : left + roomBeforeNumber) - width);
    const x = Math.max(left, Math.min(box.right + 8, maxX));
    const above = box.top - height - 7;
    const y = compact ? tableEdgeY(height) : (above >= top ? above : Math.min(bottom - height, box.bottom + 7));
    toolbar.toggleAttribute('data-instant', instant);
    moveLayer(toolbar, x, y);
  }

  function setHovered(state, on) {
    state.button.toggleAttribute('data-preview-hover', on);
    state.row.classList.toggle('preview-row-hover', on);
  }

  function showToolbar(state, keyboard = false) {
    clearTimeout(dismissTimer);
    if (editing) return;
    if (anchored && anchored !== state) setHovered(anchored, false);
    const wasVisible = toolbar.hasAttribute('data-visible');
    anchored = state;
    restore.disabled = state.value === state.raw;
    setHovered(state, true);
    positionToolbar(!wasVisible);
    if (!anchored) return;
    toolbar.inert = false;
    toolbar.setAttribute('data-visible', '');
    if (keyboard) rename.focus({ preventScroll: true });
  }

  function hideToolbar() {
    clearTimeout(hoverTimer);
    clearTimeout(dismissTimer);
    if (anchored) setHovered(anchored, false);
    toolbar.removeAttribute('data-visible');
    toolbar.inert = true;
    anchored = null;
  }

  function delayHide() {
    clearTimeout(dismissTimer);
    dismissTimer = setTimeout(hideToolbar, 200);
  }

  function hoverMove(event, state) {
    if (event.pointerType === 'touch' || !canAnimate()) return;
    lastPointer = [event.clientX, event.clientY, state.button];
    if (pointerFrame) return;
    pointerFrame = requestAnimationFrame(() => {
      pointerFrame = 0;
      if (!lastPointer) return;
      const [x, y, button] = lastPointer;
      const box = button.getBoundingClientRect();
      const dx = Math.max(-3, Math.min(3, (x - box.left - box.width / 2) * .12));
      const dy = Math.max(-2, Math.min(2, (y - box.top - box.height / 2) * .18));
      button.style.setProperty('--preview-x', (x - box.left + 5) + 'px');
      button.style.setProperty('--preview-y', (y - box.top + 2) + 'px');
      button.style.setProperty('--preview-mx', dx + 'px');
      button.style.setProperty('--preview-my', dy + 'px');
    });
  }

  function updateLabel(state) {
    const name = state.displayName;
    state.label.textContent = name;
    state.button.title = name;
    state.button.setAttribute('aria-label', '编辑变量名 ' + name);
  }

  function createName(row, tr) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'preview-name';
    button.setAttribute('aria-keyshortcuts', 'ArrowDown');
    const label = document.createElement('span');
    label.className = 'preview-label';
    button.append(label, createIcon('pencil', 'icon preview-icon preview-pencil'), createIcon('check', 'icon preview-icon preview-tick'));
    const state = {
      id: row.id,
      raw: row.rawName,
      value: readName(row.id) ?? row.rawName,
      displayName: row.displayName,
      button,
      label,
      row: tr,
    };
    updateLabel(state);
    button.addEventListener('click', () => beginEdit(state));
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowDown') return;
      event.preventDefault();
      showToolbar(state, true);
    });
    button.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch' || editing) return;
      clearTimeout(hoverTimer);
      clearTimeout(dismissTimer);
      if (anchored && anchored !== state) setHovered(anchored, false);
      setHovered(state, true);
      hoverTimer = setTimeout(() => showToolbar(state), anchored ? 140 : 345);
    });
    button.addEventListener('pointermove', (event) => hoverMove(event, state));
    button.addEventListener('pointerleave', (event) => {
      clearTimeout(hoverTimer);
      if (lastPointer?.[2] === button) lastPointer = null;
      button.style.removeProperty('--preview-mx');
      button.style.removeProperty('--preview-my');
      if (anchored === state) {
        if (!toolbar.contains(event.relatedTarget) && !toolbar.contains(document.activeElement)) delayHide();
      } else {
        setHovered(state, false);
        if (anchored) delayHide();
      }
    });
    if (showGuide) {
      showGuide = false;
      button.classList.add('preview-guide');
      button.addEventListener('animationend', () => button.classList.remove('preview-guide'), { once: true });
    }
    return button;
  }

  toolbar.addEventListener('pointerenter', () => {
    clearTimeout(hoverTimer);
    clearTimeout(dismissTimer);
    if (anchored) setHovered(anchored, true);
  });
  toolbar.addEventListener('pointerleave', () => {
    if (!toolbar.contains(document.activeElement)) delayHide();
  });
  toolbar.addEventListener('focusout', (event) => {
    if (!toolbar.contains(event.relatedTarget) && event.relatedTarget !== anchored?.button) delayHide();
  });
  toolbar.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const anchor = anchored?.button;
    hideToolbar();
    anchor?.focus({ preventScroll: true });
  });
  rename.addEventListener('click', () => { if (anchored) beginEdit(anchored); });
  restore.addEventListener('click', () => {
    if (!anchored) return;
    const state = anchored;
    hideToolbar();
    commit(state, state.raw);
    state.button.focus({ preventScroll: true });
  });

  function positionEditor() {
    if (!editing?.button.isConnected) return;
    const box = editing.button.getBoundingClientRect();
    const { left, right } = horizontalBounds();
    const { top, bottom } = viewportBounds();
    const numericLeft = editing.row.querySelector('.source-value')?.getBoundingClientRect().left;
    const roomBeforeNumber = numericLeft ? numericLeft - Math.max(left, box.left - 5) - 8 : 225;
    const compact = roomBeforeNumber < 150;
    const width = Math.min(226, right - left, compact ? right - left : roomBeforeNumber);
    editor.style.setProperty('--preview-editor-width', width + 'px');
    editor.style.setProperty('--preview-hint-indent', width >= 210 ? '62px' : '0px');
    const x = Math.max(left, Math.min(right - width, box.left - 5));
    const height = editor.offsetHeight;
    const y = compact ? tableEdgeY(height, true) : Math.max(top, Math.min(bottom - height, box.top + (box.height - height) / 2));
    const placeHintAbove = compact && y - hint.offsetHeight - 5 >= top;
    hint.toggleAttribute('data-above', placeHintAbove || y + height + hint.offsetHeight + 5 > bottom);
    moveLayer(editor, x, y);
    return box;
  }

  function beginEdit(state) {
    if (editing === state) return;
    if (editing) finishEdit();
    closingAnimation?.cancel();
    openingAnimation?.cancel();
    hideToolbar();
    tooltip.hidden = true;
    editing = state;
    state.button.setAttribute('data-preview-editing', '');
    editor.hidden = false;
    editor.inert = false;
    editor.classList.remove('preview-closing');
    editInput.value = state.displayName;
    original.textContent = '原始变量：' + state.raw;
    editRestore.hidden = state.value === state.raw;
    const box = positionEditor();
    editInput.focus({ preventScroll: true });
    editInput.select();
    if (canAnimate() && box) {
      const scaleX = Math.max(.24, box.width / fieldset.offsetWidth);
      openingAnimation = fieldset.animate([
        { opacity: .6, transform: 'scale(' + scaleX + ', .63)', borderRadius: '6px' },
        { opacity: 1, transform: 'none', borderRadius: '12px' },
      ], { duration: 290, easing: 'cubic-bezier(.2,.74,.25,1)' });
      hint.animate([{ opacity: 0, translate: '0 -4px' }, { opacity: 1, translate: 'none' }],
        { duration: 210, delay: 65, fill: 'backwards', easing: 'ease-out' });
    }
  }

  function finishEdit(value, returnFocus = false) {
    const state = editing;
    if (!state) return;
    editing = null;
    openingAnimation?.cancel();
    if (value !== undefined) {
      const next = value.trim() || state.raw;
      if (next !== state.displayName || next === state.raw) commit(state, next);
    }
    state.button.removeAttribute('data-preview-editing');
    if (returnFocus && state.button.isConnected) state.button.focus({ preventScroll: true });
    editor.inert = true;
    if (!canAnimate() || !state.button.isConnected) {
      editor.hidden = true;
      return;
    }
    editor.classList.add('preview-closing');
    const ratio = Math.max(.24, state.button.offsetWidth / fieldset.offsetWidth);
    const motion = fieldset.animate([
      { opacity: 1, transform: 'none', borderRadius: '12px' },
      { opacity: 0, transform: 'scale(' + ratio + ', .62)', borderRadius: '6px' },
    ], { duration: 250, easing: 'cubic-bezier(.2,.74,.25,1)' });
    closingAnimation = motion;
    motion.onfinish = () => { if (!editing && closingAnimation === motion) editor.hidden = true; };
  }

  editor.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      finishEdit(undefined, true);
    } else if (event.key === 'Enter' && event.target === editInput) {
      event.preventDefault();
      finishEdit(editInput.value, true);
    } else if (event.key === 'Tab') {
      const sequence = [editInput, save, cancel, editRestore].filter((item) => !item.hidden);
      const index = sequence.indexOf(event.target);
      const next = sequence[index + (event.shiftKey ? -1 : 1)];
      if (next) return;
      event.preventDefault();
      const previousAnchor = editing?.button;
      finishEdit(undefined, true);
      if (!event.shiftKey) previousAnchor?.closest('tr')?.querySelector('.source-value')?.focus({ preventScroll: true });
    }
  });
  save.addEventListener('click', () => finishEdit(editInput.value, true));
  cancel.addEventListener('click', () => finishEdit(undefined, true));
  editRestore.addEventListener('click', () => { if (editing) finishEdit(editing.raw, true); });
  document.addEventListener('pointerdown', (event) => {
    if (editing && !editor.contains(event.target)) finishEdit();
    if (anchored && !toolbar.contains(event.target) && !anchored.button.contains(event.target)) hideToolbar();
  });

  function setDisplayName(state, value) {
    state.value = value;
    state.displayName = writeName(state.id, value);
    updateLabel(state);
    state.button.classList.remove('preview-committed');
    requestAnimationFrame(() => {
      state.button.classList.add('preview-committed');
      clearTimeout(state.flashTimer);
      state.flashTimer = setTimeout(() => state.button.classList.remove('preview-committed'), 900);
    });
  }

  function positionNotice() {
    const paper = preview.getBoundingClientRect();
    const { top, bottom } = viewportBounds();
    const { left, right } = horizontalBounds();
    const y = paper.top - notice.offsetHeight - 5;
    moveLayer(notice, Math.max(left, right - notice.offsetWidth - 4),
      y >= top ? Math.min(bottom - notice.offsetHeight, y) : Math.min(bottom - notice.offsetHeight, top + 4));
  }

  function hideNotice() {
    clearTimeout(noticeTimer);
    notice.hidden = true;
    renamed = null;
  }

  function timeNotice() {
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(hideNotice, 4000);
  }

  function showNotice(text, withUndo) {
    announcement.textContent = text;
    noticeText.textContent = text;
    undo.hidden = !withUndo;
    notice.hidden = false;
    positionNotice();
    timeNotice();
  }

  function commit(state, value) {
    if (state.value === value) return;
    renamed = { state, before: state.value };
    setDisplayName(state, value);
    showNotice('已保存', true);
  }

  undo.addEventListener('click', () => {
    if (!renamed?.state.button.isConnected) return hideNotice();
    const { state, before } = renamed;
    setDisplayName(state, before);
    renamed = null;
    showNotice('已撤销修改', false);
    state.button.focus({ preventScroll: true });
  });
  notice.addEventListener('focusin', () => clearTimeout(noticeTimer));
  notice.addEventListener('focusout', () => { if (!notice.hidden) timeNotice(); });

  function positionTooltip() {
    if (!numericAnchor?.isConnected) return;
    const box = numericAnchor.getBoundingClientRect();
    if (!visibleAnchor(box)) {
      tooltip.hidden = true;
      return;
    }
    const { left, right } = horizontalBounds();
    const { top } = viewportBounds();
    const above = box.top - tooltip.offsetHeight - 7;
    moveLayer(tooltip,
      Math.max(left, Math.min(box.left + (box.width - tooltip.offsetWidth) / 2, right - tooltip.offsetWidth)),
      above >= top ? above : box.bottom + 7);
  }

  function bindNumber(button, line) {
    let feedbackTimer;
    button.dataset.previewLine = String(line);
    button.setAttribute('aria-label', button.textContent + '，定位到原文第 ' + button.dataset.previewLine + ' 行');
    button.removeAttribute('title');
    button.append(createIcon('locate', 'icon preview-icon'));
    function show() {
      numericAnchor = button;
      button.setAttribute('aria-describedby', tooltip.id);
      tooltip.hidden = false;
      positionTooltip();
    }
    function hide() {
      if (numericAnchor !== button) return;
      numericAnchor = null;
      button.removeAttribute('aria-describedby');
      tooltip.hidden = true;
    }
    button.addEventListener('pointerenter', (event) => { if (event.pointerType !== 'touch') show(); });
    button.addEventListener('pointerleave', () => { if (document.activeElement !== button) hide(); });
    button.addEventListener('focus', show);
    button.addEventListener('blur', hide);
    button.addEventListener('click', () => {
      hide();
      button.classList.add('preview-source-active');
      clearTimeout(feedbackTimer);
      feedbackTimer = setTimeout(() => button.classList.remove('preview-source-active'), 900);
    });
  }

  function positionOnScroll() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (anchored) positionToolbar(true);
      if (editing) positionEditor();
      if (!notice.hidden) positionNotice();
      if (!tooltip.hidden) positionTooltip();
    });
  }
  window.addEventListener('scroll', positionOnScroll, { capture: true, passive: true });
  window.addEventListener('resize', positionOnScroll);


  function reset() {
    if (editing) editing.button.removeAttribute('data-preview-editing');
    editing = null;
    openingAnimation?.cancel();
    closingAnimation?.cancel();
    editor.hidden = true;
    editor.inert = true;
    hideToolbar();
    hideNotice();
    numericAnchor?.removeAttribute('aria-describedby');
    tooltip.hidden = true;
    numericAnchor = null;
    announcement.textContent = '';
    lastPointer = null;
  }

  return { bindNumber, createName, reset };
}
