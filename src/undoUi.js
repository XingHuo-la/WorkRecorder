// 撤销 / 重做的**界面层**。
//
// 逻辑全在 undoCore 的单例里（那是唯一的历史线），这里只做三件事：
//   ① 画按钮（表格工具条 / 记录抽屉头部各一处，同一套状态）
//   ② 历史下拉（Excel 那种：列出最近若干步，点第 k 条 = 连同它上面的一起撤）
//   ③ 订阅栈状态，把按钮的 disabled 跟住
//
// 为什么下拉值得做：我们的历史是**全局一条线**（表格 / 笔记 / 白板共用），
// 用户看不到里面有什么。列出标签比只给一个箭头有用得多 —— 也才知道
// 连按三次 Ctrl+Z 会撤掉什么。

import { undoStack } from './undoCore.js';
import { escapeHtml } from './htmlUtils.js';
import { openPopover, closeFloats } from './sheetPanels.js';

const HISTORY_LIMIT = 12;

const ICON_UNDO = '<svg class="wr-icon" aria-hidden="true"><use href="#ic-undo"/></svg>';
const ICON_REDO = '<svg class="wr-icon" aria-hidden="true"><use href="#ic-redo"/></svg>';
const ICON_CARET = '<svg class="wr-icon undo-caret-icon" aria-hidden="true"><use href="#ic-caret"/></svg>';

/**
 * 按钮组 HTML。插到任何容器里，再对那个容器调 mountUndoControls()。
 * compact = 抽屉头部那种小号（无下拉箭头，只有两个图标）。
 */
export function undoControlsHtml({ compact = false } = {}) {
  return `<div class="undo-set${compact ? ' is-compact' : ''}" data-undo-set>
    <button type="button" class="undo-btn" data-undo="undo" title="撤销（Ctrl+Z）" aria-label="撤销" disabled>${ICON_UNDO}</button>
    ${compact ? '' : `<button type="button" class="undo-caret" data-undo="undo-list" title="撤销历史" aria-label="撤销历史" aria-haspopup="menu" disabled>${ICON_CARET}</button>`}
    <button type="button" class="undo-btn" data-undo="redo" title="重做（Ctrl+Y）" aria-label="重做" disabled>${ICON_REDO}</button>
    ${compact ? '' : `<button type="button" class="undo-caret" data-undo="redo-list" title="重做历史" aria-label="重做历史" aria-haspopup="menu" disabled>${ICON_CARET}</button>`}
  </div>`;
}

function syncOne(set) {
  const canUndo = undoStack.canUndo;
  const canRedo = undoStack.canRedo;
  const paint = (selector, enabled) => {
    for (const btn of set.querySelectorAll(selector)) btn.disabled = !enabled;
  };
  paint('[data-undo="undo"], [data-undo="undo-list"]', canUndo);
  paint('[data-undo="redo"], [data-undo="redo-list"]', canRedo);
  set.classList.toggle('can-undo', canUndo);
  set.classList.toggle('can-redo', canRedo);
}

let subscribed = false;
function ensureSubscription() {
  if (subscribed) return;
  subscribed = true;
  undoStack.subscribe(() => {
    for (const set of document.querySelectorAll('[data-undo-set]')) syncOne(set);
  });
}

function historyItems(kind) {
  // 撤销方向：最近的一条排最前（Excel 的下拉就是这么读的）。
  // peek() 本身按时间正序返回（测试/调试要看时间线），倒过来是展示层的事。
  const list = kind === 'undo' ? undoStack.peek().slice().reverse() : undoStack.peekFuture();
  return list.slice(0, HISTORY_LIMIT);
}

function historyHtml(kind, list) {
  const head = kind === 'undo' ? '撤销' : '重做';
  const rows = list.map((entry, index) => `
    <button type="button" class="undo-hist-item" data-undo-at="${index + 1}" title="${escapeHtml(entry.label || '操作')}">
      <span class="undo-hist-label">${escapeHtml(entry.label || '操作')}</span>
      ${entry.merged > 1 ? `<span class="undo-hist-merged">×${entry.merged}</span>` : ''}
    </button>`).join('');
  const total = kind === 'undo' ? undoStack.depth : 0;
  const more = total > list.length ? `<div class="undo-hist-more">… 更早的 ${total - list.length} 步没列出</div>` : '';
  return `<div class="undo-hist-head">${head}到这一步之前</div>${rows}${more}`;
}

function openHistory(anchor, kind) {
  const list = historyItems(kind);
  if (!list.length) return;
  const el = openPopover(anchor, 'undo-hist', historyHtml(kind, list), { align: 'left' });
  el?.addEventListener('click', async event => {
    const item = event.target.closest('[data-undo-at]');
    if (!item) return;
    const steps = Number(item.dataset.undoAt) || 0;
    closeFloats();
    try {
      if (kind === 'undo') await undoStack.undoMany(steps);
      else await undoStack.redoMany(steps);
    } catch (error) {
      console.error('[undo] 连续撤销失败:', error);
    }
  });
}

/**
 * 把容器里所有 `[data-undo-set]` 接上事件（幂等：重复调不会重复绑）。
 * @param {ParentNode} host
 */
export function mountUndoControls(host) {
  if (!host?.querySelectorAll) return;
  ensureSubscription();
  for (const set of host.querySelectorAll('[data-undo-set]')) {
    if (set.dataset.undoBound === '1') {
      syncOne(set);
      continue;
    }
    set.dataset.undoBound = '1';
    set.addEventListener('click', event => {
      const btn = event.target.closest('[data-undo]');
      if (!btn || btn.disabled) return;
      event.preventDefault();
      event.stopPropagation();
      const action = btn.dataset.undo;
      if (action === 'undo') {
        undoStack.undo().catch(error => console.error('[undo] 失败:', error));
      } else if (action === 'redo') {
        undoStack.redo().catch(error => console.error('[undo] 失败:', error));
      } else {
        openHistory(btn, action === 'undo-list' ? 'undo' : 'redo');
      }
    });
    syncOne(set);
  }
}

/** 供宿主在「刚登记完一步撤销」之后手动刷一下（订阅已经覆盖，这个是兜底） */
export function refreshUndoControls() {
  for (const set of document.querySelectorAll('[data-undo-set]')) syncOne(set);
}
