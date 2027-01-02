// 旧版 div 弹窗共用的键盘边界。嵌套时只由最上面的弹窗接管 Tab 和 Esc。
const stack = [];
const controls = 'button,input:not([type="hidden"]),textarea,select,a[href],[tabindex],[contenteditable="true"]';

function onKey(event) {
  const top = stack.at(-1);
  if (!top || document.querySelector('dialog[open]') || event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Escape') {
    if (document.querySelector('.flatpickr-calendar.open,.sh-dp,.ft-dropdown,.sh-pop')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    top.cancel();
  } else if (event.key === 'Tab') {
    const nodes = [...top.root.querySelectorAll(controls)].filter(el =>
      el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
    // 弹层的 Tab 由这里手动接管。按主题的操作栏顺序遍历，表单其他区域仍按原顺序。
    for (const bar of top.root.querySelectorAll('.modal-actions,.save-choices,.quick-capture-footer,.composer-eyebrow')) {
      const positions = nodes.flatMap((el,i) => el.parentElement === bar ? [i] : []);
      const sorted = positions.map(i => nodes[i]).sort((a,b) => Number(getComputedStyle(a).order)-Number(getComputedStyle(b).order));
      positions.forEach((position,i) => { nodes[position] = sorted[i]; });
    }
    const i = nodes.indexOf(document.activeElement);
    event.preventDefault();
    event.stopImmediatePropagation();
    const next = i < 0 ? (event.shiftKey ? nodes.length - 1 : 0)
      : (i + (event.shiftKey ? -1 : 1) + nodes.length) % nodes.length;
    nodes[next]?.focus();
  } else if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === 'k' || (event.shiftKey && event.code === 'Space'))) {
    if (top.palette && event.key.toLowerCase() === 'k') return;
    if (top.root.id === 'capture-popover' && event.code === 'Space') return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}

export function containFocus(root, cancel, palette = false) {
  const entry = {root, cancel, palette, trigger:document.activeElement};
  if (!stack.length) window.addEventListener('keydown', onKey, true);
  stack.push(entry);
  return (restore = true) => {
    const i = stack.indexOf(entry);
    if (i < 0) return;
    stack.splice(i,1);
    if (!stack.length) window.removeEventListener('keydown', onKey, true);
    if (restore && i === stack.length && entry.trigger?.isConnected && entry.trigger.getClientRects().length)
      entry.trigger.focus({preventScroll:true});
  };
}
