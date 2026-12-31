// 看板形态（kanban）：多源条目 → 统一列池里的卡片。
//
// 只做三件事：把条目按 columnId 分到列里、渲染卡片、把手势翻译成回调。
// 数据怎么加载、拖一下写哪张表哪一列，全在 boardSources / boardHub 那两层 ——
// 这里出现任何 SQL、表名、字段类型都算越界。
//
// 手势用 pointer 事件而不是 HTML5 draggable：Tauri 窗口默认开着 dragDropEnabled
//（接外部文件拖放），系统级拖放会接管 HTML5 拖拽，卡片直接拖不动 —— 和 asset view 里的
// 单表看板同一个坑，所以照它那套 pointer + ghost + elementFromPoint 来。

import { escapeHtml } from '../htmlUtils.js';
import { EMPTY_COLUMN_ID } from '../boardSources.js';

const CHEVRON = '<svg class="wr-icon" aria-hidden="true"><use href="#ic-chevron-right"/></svg>';

const uiByHost = new WeakMap();

function uiOf(host, boardId) {
  let ui = uiByHost.get(host);
  if (!ui || ui.boardId !== String(boardId ?? '')) {
    // 换了一个看板（或第一次挂）：搜索 / 源筛选不该跟着串台
    ui = { boardId: String(boardId ?? ''), search: '', tableId: 'all' };
    uiByHost.set(host, ui);
  }
  return ui;
}

function visibleEntries(host, props) {
  const ui = uiOf(host, props.board.id);
  // 来源表被配置移除后，旧的「只看某张表」筛选会指向一个不存在的表：
  // 卡片全隐身，只剩一个来源时连筛选条都不画了，用户没有任何入口改回来。
  if (ui.tableId !== 'all' && !(props.sources || []).some(source => String(source.tableId) === String(ui.tableId))) {
    ui.tableId = 'all';
  }
  const q = ui.search.trim().toLowerCase();
  return (props.entries || []).filter(entry => {
    if (ui.tableId !== 'all' && String(entry.tableId) !== String(ui.tableId)) return false;
    if (!q) return true;
    const hay = `${entry.title} ${entry.sourceName} ${(entry.chips || []).map(chip => `${chip.label} ${chip.text}`).join(' ')}`;
    return hay.toLowerCase().includes(q);
  });
}

function countLabel(shown, total) {
  return shown === total ? `${total} 条` : `${shown} / ${total} 条`;
}

function cardHtml(entry) {
  const chips = (entry.chips || [])
    .map(chip => `<span class="vp-chip"><i>${escapeHtml(chip.label)}</i>${escapeHtml(chip.text)}</span>`)
    .join('');
  return `<article class="vp-card bk-card" data-bk-card="${escapeHtml(entry.key)}" title="${escapeHtml(entry.sourceName || '')}">
    <span class="bk-strip" style="background:${escapeHtml(entry.sourceColor || '#94a3b8')}"></span>
    <div class="bk-card-title">${escapeHtml(entry.title)}</div>
    ${chips ? `<div class="vp-card-chips">${chips}</div>` : ''}
  </article>`;
}

function columnHtml(column, list, { readonly = false } = {}) {
  const add = readonly
    ? ''
    : `<button type="button" class="vp-col-add bk-add" data-bk-add="${escapeHtml(column.id)}">＋ 新建</button>`;
  return `<section class="vp-col bk-col${readonly ? ' is-unfiled' : ''}" data-bk-col="${escapeHtml(column.id)}">
    <header class="vp-col-head">
      <span class="vp-col-dot"${column.color ? ` style="background:${escapeHtml(column.color)}"` : ''}></span>
      <span class="vp-col-name">${escapeHtml(column.name)}</span>
      <span class="vp-col-count">${list.length}</span>
    </header>
    <div class="vp-col-body bk-drop"${readonly ? '' : ` data-bk-drop="${escapeHtml(column.id)}"`}>
      ${list.map(cardHtml).join('')}
      ${add}
    </div>
  </section>`;
}

function columnsHtml(host, props) {
  const entries = visibleEntries(host, props);
  const byColumn = new Map();
  const unfiled = [];
  const columnIds = new Set(props.board.columns.map(column => column.id));
  for (const entry of entries) {
    if (entry.columnId === EMPTY_COLUMN_ID || !columnIds.has(entry.columnId)) {
      unfiled.push(entry);
      continue;
    }
    if (!byColumn.has(entry.columnId)) byColumn.set(entry.columnId, []);
    byColumn.get(entry.columnId).push(entry);
  }
  const cols = props.board.columns.map(column => columnHtml(column, byColumn.get(column.id) || []));
  if (unfiled.length) {
    cols.push(columnHtml({ id: EMPTY_COLUMN_ID, name: '未分栏', color: '' }, unfiled, { readonly: true }));
  }
  return cols.join('');
}

function barHtml(host, props) {
  const ui = uiOf(host, props.board.id);
  const sources = props.sources || [];
  const total = (props.entries || []).length;
  const shown = visibleEntries(host, props).length;
  const chips = sources.length > 1
    ? `<div class="bh-srcbar" role="group" aria-label="按来源表筛选">
        <button type="button" class="bh-srcchip${ui.tableId === 'all' ? ' is-on' : ''}" data-bk-src="all">全部</button>
        ${sources
          .map(source => `<button type="button" class="bh-srcchip${ui.tableId === String(source.tableId) ? ' is-on' : ''}" data-bk-src="${escapeHtml(String(source.tableId))}">
            <i class="bh-srcdot" style="background:${escapeHtml(source.color)}"></i>${escapeHtml(source.table?.name || '已删除的表')}
          </button>`)
          .join('')}
      </div>`
    : '';
  return `<div class="bh-bar">
    <button type="button" class="bh-back" data-bk-back title="回到看板列表" aria-label="回到看板列表">${CHEVRON}</button>
    <span class="bh-title">${escapeHtml(props.board.name)}</span>
    <span class="bh-badge">看板</span>
    <span class="bh-count" data-bk-count>${countLabel(shown, total)}</span>
    <span class="bh-spacer"></span>
    ${sources.length ? `<input type="search" class="bh-search" data-bk-search placeholder="搜索卡片" aria-label="搜索卡片" value="${escapeHtml(ui.search)}" />` : ''}
    <button type="button" class="bh-btn" data-bk-config>配置</button>
  </div>${chips}`;
}

function paintAll(host, props) {
  if (!props.sources.length) {
    host.innerHTML = `<div class="bk-root">
      ${barHtml(host, props)}
      <div class="vp-blank bk-empty">
        <div class="vp-blank-title">这个看板还没接入任何表</div>
        <div class="vp-blank-desc">挑几张表接进来：每张表选一个「分栏列」，它们的行就会按你定义的列排到同一个看板上。点卡片能直接改那一行，拖到别的列会写回源表。</div>
        <button type="button" class="primary-btn bh-empty-btn" data-bk-config>配置接入</button>
      </div>
    </div>`;
    return;
  }
  host.innerHTML = `<div class="bk-root">
    ${barHtml(host, props)}
    <div class="bh-cols-scroll">
      <div class="vp-board-cols bk-cols" data-bk-cols>${columnsHtml(host, props)}</div>
    </div>
  </div>`;
}

function repaintColumns(host) {
  const props = host._bkProps;
  if (!props) return;
  const cols = host.querySelector('[data-bk-cols]');
  if (!cols) return;
  cols.innerHTML = columnsHtml(host, props);
  const countEl = host.querySelector('[data-bk-count]');
  if (countEl) countEl.textContent = countLabel(visibleEntries(host, props).length, (props.entries || []).length);
}

function bindOnce(host) {
  if (host._bkBound) return;
  host._bkBound = true;

  host.addEventListener('click', event => {
    const props = host._bkProps;
    if (!props) return;
    if (Date.now() < (host._bkSuppressClick || 0)) return;
    if (event.target.closest('[data-bk-back]')) {
      props.onBack?.();
      return;
    }
    if (event.target.closest('[data-bk-config]')) {
      props.onConfig?.();
      return;
    }
    const src = event.target.closest('[data-bk-src]');
    if (src) {
      uiOf(host, props.board.id).tableId = src.dataset.bkSrc || 'all';
      paintAll(host, props);
      return;
    }
    const add = event.target.closest('[data-bk-add]');
    if (add) {
      event.preventDefault();
      props.onQuickAdd?.(add.dataset.bkAdd, add);
      return;
    }
    const card = event.target.closest('[data-bk-card]');
    if (card) {
      const entry = (props.entries || []).find(item => item.key === card.dataset.bkCard);
      if (entry) props.onOpen?.(entry);
    }
  });

  host.addEventListener('input', event => {
    if (!event.target.matches?.('[data-bk-search]')) return;
    const props = host._bkProps;
    if (!props) return;
    // 只重画列，不重建输入框 —— 否则每敲一个字就掉焦点
    uiOf(host, props.board.id).search = event.target.value || '';
    repaintColumns(host);
  });

  // ---- 拖拽换栏 ----
  let press = null;

  const clearDrop = () => host.querySelectorAll('[data-bk-drop].is-over').forEach(el => el.classList.remove('is-over'));
  const dropAt = (x, y) => {
    const el = document.elementFromPoint(x, y);
    return el?.closest?.('[data-bk-drop]') || null;
  };

  const beginDrag = event => {
    const rect = press.card.getBoundingClientRect();
    const ghost = press.card.cloneNode(true);
    ghost.classList.add('vp-drag-ghost', 'bk-ghost');
    ghost.style.width = `${rect.width}px`;
    ghost.style.left = `${rect.left}px`;
    ghost.style.top = `${rect.top}px`;
    document.body.appendChild(ghost);
    press.ghost = ghost;
    press.moved = true;
    press.ox = event.clientX;
    press.oy = event.clientY;
    press.card.classList.add('is-dragging');
    document.body.classList.add('is-vp-dragging');
  };

  host.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    if (event.target.closest('button, input, select, textarea')) return;
    const card = event.target.closest('[data-bk-card]');
    if (!card) return;
    press = { card, key: card.dataset.bkCard, x: event.clientX, y: event.clientY, moved: false };
    try {
      card.setPointerCapture(event.pointerId);
    } catch (error) {
      /* 合成事件没有真指针：靠 root 冒泡也能收到 move/up */
    }
  });

  host.addEventListener('pointermove', event => {
    if (!press) return;
    if (!press.moved) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < 4) return;
      beginDrag(event);
    }
    press.ghost.style.transform = `translate(${event.clientX - press.ox}px, ${event.clientY - press.oy}px)`;
    clearDrop();
    dropAt(event.clientX, event.clientY)?.classList.add('is-over');
  });

  const endDrag = event => {
    if (!press) return;
    const state = press;
    press = null;
    clearDrop();
    state.card.classList.remove('is-dragging');
    document.body.classList.remove('is-vp-dragging');
    state.ghost?.remove();
    if (!state.moved) return;
    host._bkSuppressClick = Date.now() + 300;
    const drop = dropAt(event.clientX, event.clientY);
    const columnId = drop?.dataset?.bkDrop || '';
    if (!columnId) return;
    host._bkProps?.onDrop?.(state.key, columnId);
  };

  host.addEventListener('pointerup', endDrag);
  host.addEventListener('pointercancel', () => {
    if (!press) return;
    clearDrop();
    press.card.classList.remove('is-dragging');
    document.body.classList.remove('is-vp-dragging');
    press.ghost?.remove();
    press = null;
  });
}

/**
 * 渲染一个看板到 host。props：
 *   { board, sources, entries, onBack, onConfig, onOpen(entry), onDrop(entryKey, columnId), onQuickAdd(columnId, anchorEl) }
 * 每次重新调用都会记住搜索 / 源筛选（host 上按 board id 存着），重画不会丢筛选词。
 */
export function renderKanban(host, props) {
  if (!host) return;
  host._bkProps = props;
  uiOf(host, props.board.id);
  bindOnce(host);
  paintAll(host, props);
}

/** 只刷新列区域（数据回来但不想重建输入框时用）。 */
export function refreshKanbanColumns(host) {
  repaintColumns(host);
}
