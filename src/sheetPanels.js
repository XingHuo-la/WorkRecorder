// 浮动层：列头菜单 / 字段面板 / 筛选排序 / 记录详情抽屉。
//
// 统一节奏：所有浮层从 openPopover / openDrawer 出生，由 closeAllPanels 统一收尾。
//
// 分成两层是后补的（2026-11-23）：原来只有一个 activePanel 槽位，
// 于是「抽屉里点附件的＋」会先 closeAllPanels() 把抽屉自己关掉 ——
// 用户看到的就是「一点添加附件，详情就没了」。现在：
//   基座层 activePanel —— 抽屉。同一时刻最多一个。
//   浮层层 activeFloat —— 菜单 / 小面板。允许叠在抽屉上，收它不牵连抽屉。
// closeAllPanels 仍然两层都收（真正要全关的时候用它）。

import { escapeHtml } from './htmlUtils.js';
// 附件路径 → WebView 能加载的协议地址。灯箱要能只凭一个 path 就画出图
// （从数据构造 gallery 时，调用方可能只给了 path）。
import { convertSrc } from './attachmentOps.js';
// 跳转栈只需要一个「关掉当前层」的回调，这里注入；navigation 不反过来依赖 UI。
import { setNavCloser } from './navigation.js';
// 日期列默认精度：与表格 / 选择器共用同一套档位（年 / 月 / 日 / 时 / 分 / 秒）
import { fieldPrecisionOf } from './dateValue.js';
// 选项面板要把「这一列里已有的值」补成选项，判断逻辑在 fieldCheck（纯函数，可单测）。
import { optionsFromValues, filterUnmatchedStats } from './fieldCheck.js';
import {
  FIELD_TYPE_ORDER,
  FIELD_TYPE_LABELS,
  renderFieldIcon,
  renderCell,
  optionColor,
} from './fieldTypes.js';

let activePanel = null; // 基座层 { kind, el, scrim, onOutside, onKey, onClose }
let activeFloat = null; // 浮层层 { el, onOutside, onKey, onClose }

function teardown(entry) {
  if (!entry) return;
  const { el, scrim, onOutside, onKey, onClose } = entry;
  document.removeEventListener('mousedown', onOutside, true);
  document.removeEventListener('keydown', onKey, true);
  scrim?.remove();
  el?.remove();
  onClose?.();
}

/** 只收浮层（菜单 / 小面板），抽屉留着。 */
export function closeFloats() {
  if (!activeFloat) return;
  const entry = activeFloat;
  activeFloat = null;
  teardown(entry);
}

export function closeAllPanels() {
  closeFloats();
  if (!activePanel) return;
  const entry = activePanel;
  activePanel = null;
  teardown(entry);
}

export function hasOpenPanel() {
  return Boolean(activePanel || activeFloat);
}

// 给外部自建浮层（如图片面板）接入同一套收尾逻辑。
// layer='float' 时叠在抽屉上，不会把抽屉挤掉。
export function registerActivePanel(entry, layer = 'base') {
  const record = {
    kind: layer === 'float' ? 'float' : 'custom',
    el: entry.el,
    scrim: entry.scrim || null,
    onOutside: entry.onOutside,
    onKey: entry.onKey,
    onClose: entry.onClose,
  };
  if (layer === 'float') {
    closeFloats();
    activeFloat = record;
    return;
  }
  activePanel = record;
}

function place(el, rect, { align = 'left', width = 220 } = {}) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = el.offsetWidth || width;
  const h = el.offsetHeight || 220;
  let left = align === 'right' ? rect.right - w : rect.left;
  left = Math.min(Math.max(8, left), Math.max(8, vw - w - 8));
  let top = rect.bottom + 6;
  if (top + h > vh - 8) top = Math.max(8, rect.top - h - 6);
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

// ==========================================
// 浮层基座
// ==========================================

export function openPopover(anchor, className, html, options = {}) {
  // 只收浮层：列头菜单要能叠在详情抽屉上（抽屉里点「＋」加附件就是这个场景）
  closeFloats();
  const anchorEl = anchor?.nodeType === 1 ? anchor : null;
  const rect = anchorEl ? anchorEl.getBoundingClientRect() : options.rect;
  if (!rect) return null;

  const el = document.createElement('div');
  el.className = `sh-pop ${className}`.trim();
  el.innerHTML = html;
  document.body.appendChild(el);
  place(el, rect, { align: options.align, width: options.width });
  anchorEl?.setAttribute?.('aria-expanded', 'true');
  anchorEl?.closest?.('.sh-th')?.classList.add('is-open');

  const onOutside = event => {
    if (!el.contains(event.target) && !anchorEl?.contains(event.target)) closeFloats();
  };
  const onKey = event => {
    if (event.key === 'Escape') closeFloats();
  };
  document.addEventListener('mousedown', onOutside, true);
  document.addEventListener('keydown', onKey, true);

  activeFloat = {
    kind: 'popover',
    el,
    scrim: null,
    onOutside,
    onKey,
    onClose: () => {
      anchorEl?.setAttribute?.('aria-expanded', 'false');
      anchorEl?.closest?.('.sh-th')?.classList.remove('is-open');
      options.onClose?.();
    },
  };
  return el;
}

export function openDrawer({ title, subtitle = '', width = 396, body, footer = '', onMount, onClose, onBack }) {
  closeAllPanels();
  const scrim = document.createElement('div');
  scrim.className = 'sh-scrim';
  const el = document.createElement('aside');
  el.className = 'sh-drawer';
  el.style.width = `${width}px`;
  el.innerHTML = `
    <header class="sh-drawer-head">
      <div class="sh-drawer-titles">
        <div class="sh-drawer-kicker">${escapeHtml(subtitle)}</div>
        <h2 class="sh-drawer-title">${escapeHtml(title)}</h2>
      </div>
      <button type="button" class="sh-icon-btn" data-close aria-label="关闭">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-close"/></svg>
      </button>
    </header>
    <div class="sh-drawer-body"></div>
    ${footer ? `<footer class="sh-drawer-foot">${footer}</footer>` : ''}`;
  el.querySelector('.sh-drawer-body').innerHTML = body;

  document.body.append(scrim, el);
  requestAnimationFrame(() => {
    scrim.classList.add('is-on');
    el.classList.add('is-open');
  });

  const onOutside = event => {
    if (el.contains(event.target)) return;
    // 单元格编辑器（下拉 / 日期日历 / 附件面板 / 灯箱 / 全局弹窗）都挂在 body 上，
    // 点它们不算「点在外面」，否则从抽屉里编辑字段时抽屉会先被关掉。
    if (event.target.closest?.('.ft-dropdown, .flatpickr-calendar, .sh-pop, .sh-dp, .sh-lightbox, .custom-modal-overlay, .cle-overlay')) return;
    closeAllPanels();
  };
  const onKey = event => {
    if (event.key !== 'Escape') return;
    // Esc 是「退一层」，不是「一次全关」。下列情况把这一下让给里面那层：
    //   · 单元格编辑器开着（抽屉里改字段时按 Esc 想撤掉这一格，不是关掉整条记录）
    //   · 日期选择器 / 下拉 / 灯箱开着（它们各自有 Esc 处理）
    //   · 标题就地改名、饰框改名开着
    // 曾经的表现：在抽屉里编辑任意一格，按一次 Esc 连抽屉一起没了。
    // .sh-pop 是浮层菜单（附件来源 / 文件动作 / 下拉面板）：它们自己会收，
    // 这一下要让给它们，否则「Esc 关菜单」会顺带把整条记录关掉。
    if (document.querySelector(
      '.sh-pop, .ft-cell-editing, .ft-inline-input, .sh-dp, .ft-dropdown, .sh-lightbox, .custom-modal-overlay, .rd-title-input, .rd-fieldcfg-rename, .cle-overlay'
    )) return;
    // 跳转栈（T09）：宿主在这里有机会把「关掉」换成「退回上一条记录」。
    // 必须先问宿主再关 —— 关掉之后栈里那一层已经没了，就再也回不去。
    if (typeof onBack === 'function' && onBack() === true) return;
    closeAllPanels();
  };
  document.addEventListener('mousedown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
  el.querySelector('[data-close]')?.addEventListener('click', () => closeAllPanels());
  scrim.addEventListener('mousedown', () => closeAllPanels());

  activePanel = { kind: 'drawer', el, scrim, onOutside, onKey, onClose };
  onMount?.(el);
  return el;
}

// ==========================================
// 列头菜单（设计稿③）
// ==========================================

const MENU_ICONS = {
  edit: '#ic-swap',
  filter: '#ic-filter',
  sort: '#ic-sort',
  left: '#ic-insert-left',
  right: '#ic-insert-right',
  hide: '#ic-eye-off',
  del: '#ic-trash',
};

export function openColumnMenu(anchor, field, handlers = {}) {
  const el = openPopover(anchor, 'sh-colmenu', '', { width: 236 });
  if (!el) return;
  // 本地记一份换行状态：handlers.wrap 是异步写库的，
  // 写完之前 paint 会拿回旧值，表现就是「点了没反应」。
  let wrapState = parseWrap(field);

  const mainView = () => `
    <div class="sh-menu-head">
      <span class="sh-menu-title">${escapeHtml(field.label)}</span>
      <span class="sh-menu-sub">${escapeHtml(FIELD_TYPE_LABELS[field.type] || field.type)}</span>
    </div>
    <div class="sh-menu-sep"></div>
    <button type="button" class="sh-menu-item" data-act="edit">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-pencil"/></svg>编辑字段
    </button>
    <button type="button" class="sh-menu-item" data-act="left">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-insert-left"/></svg>在左侧插入列
    </button>
    <button type="button" class="sh-menu-item" data-act="right">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-insert-right"/></svg>在右侧插入列
    </button>
    <div class="sh-menu-sep"></div>
    <div class="sh-menu-field">
      <span class="sh-menu-field-label">列宽</span>
      <input type="number" class="sh-menu-field-input" data-width-input min="72" max="640" step="4"
        value="${Number(field.width) || 160}" aria-label="列宽像素" />
      <span class="sh-menu-field-unit">px</span>
      <button type="button" class="sh-menu-field-ok" data-apply-width aria-label="应用列宽">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-check"/></svg>
      </button>
    </div>
    <button type="button" class="sh-menu-item" data-act="autofit">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-swap"/></svg>自适应列宽
    </button>
    <div class="sh-menu-sep"></div>
    <button type="button" class="sh-menu-item" data-act="filter">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-filter"/></svg>筛选此列
    </button>
    <button type="button" class="sh-menu-item" data-act="sort">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-sort"/></svg>按此列排序
    </button>
    <div class="sh-menu-sep"></div>
    <button type="button" class="sh-menu-item is-more" data-view="more">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-dots"/></svg>更多
      <svg class="wr-icon sh-menu-arrow" aria-hidden="true"><use href="#ic-chevron-right"/></svg>
    </button>`;

  const moreView = () => {
    const wrapOn = wrapState;
    return `
    <button type="button" class="sh-menu-item is-back" data-view="main">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-chevron-right"/></svg>返回
    </button>
    <div class="sh-menu-sep"></div>
    <div class="sh-menu-label">内容显示</div>
    <div class="sh-menu-seg">
      <button type="button" class="sh-menu-seg-item${wrapOn ? '' : ' is-on'}" data-wrap="0">单行省略</button>
      <button type="button" class="sh-menu-seg-item${wrapOn ? ' is-on' : ''}" data-wrap="1">自动换行</button>
    </div>
    <div class="sh-menu-hint">单行：超出用省略号；换行：行高不足时也会截断加省略号。</div>
    <div class="sh-menu-sep"></div>
    <button type="button" class="sh-menu-item" data-act="hide">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-eye-off"/></svg>隐藏此列
    </button>
    <button type="button" class="sh-menu-item is-danger" data-act="del">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-trash"/></svg>删除此列
    </button>`;
  };

  const paint = view => {
    el.innerHTML = view === 'more' ? moreView() : mainView();
    const input = el.querySelector('[data-width-input]');
    input?.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      applyWidth();
    });
  };

  const applyWidth = () => {
    const value = Math.max(72, Math.min(640, Number(el.querySelector('[data-width-input]')?.value) || 160));
    closeAllPanels();
    handlers.width?.(value);
  };

  el.addEventListener('click', event => {
    if (event.target.closest('[data-apply-width]')) { applyWidth(); return; }
    const viewBtn = event.target.closest('[data-view]');
    if (viewBtn) { paint(viewBtn.dataset.view); return; }
    const wrapBtn = event.target.closest('[data-wrap]');
    if (wrapBtn) {
      wrapState = wrapBtn.dataset.wrap === '1';
      handlers.wrap?.(wrapState);
      paint('more');
      return;
    }
    const action = event.target.closest('[data-act]')?.dataset.act;
    if (!action) return;
    closeAllPanels();
    handlers[action]?.(field);
  });

  paint('main');
}

function parseWrap(field) {
  try {
    const parsed = field?.options ? JSON.parse(field.options) : null;
    return Boolean(parsed && parsed.wrap);
  } catch (error) {
    return false;
  }
}

// 行菜单：插行 / 行高 / 最适合的行高 / 详情 / 删除
export function openRowMenu(anchor, row, index, handlers = {}) {
  const el = openPopover(anchor, 'sh-rowmenu', `
    <div class="sh-menu-head">
      <span class="sh-menu-title">第 ${index} 条记录</span>
      <span class="sh-menu-sub">行高 ${row.height ? `${row.height} px` : '自动'}</span>
    </div>
    <div class="sh-menu-sep"></div>
    <button type="button" class="sh-menu-item" data-act="detail">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-pencil"/></svg>打开详情
    </button>
    <button type="button" class="sh-menu-item" data-act="copy">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-copy"/></svg>复制记录
    </button>
    <button type="button" class="sh-menu-item" data-act="paste">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-insert-right"/></svg>粘贴记录
    </button>
    <div class="sh-menu-sep"></div>
    <div class="sh-menu-field">
      <span class="sh-menu-field-label">上方插入</span>
      <input type="number" class="sh-menu-field-input" data-insert-above min="1" max="50" step="1" value="1" aria-label="上方插入行数" />
      <span class="sh-menu-field-unit">行</span>
      <button type="button" class="sh-menu-field-ok" data-do-insert-above aria-label="在上方插入">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-check"/></svg>
      </button>
    </div>
    <div class="sh-menu-field">
      <span class="sh-menu-field-label">下方插入</span>
      <input type="number" class="sh-menu-field-input" data-insert-below min="1" max="50" step="1" value="1" aria-label="下方插入行数" />
      <span class="sh-menu-field-unit">行</span>
      <button type="button" class="sh-menu-field-ok" data-do-insert-below aria-label="在下方插入">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-check"/></svg>
      </button>
    </div>
    <div class="sh-menu-sep"></div>
    <div class="sh-menu-field">
      <span class="sh-menu-field-label">行高</span>
      <input type="number" class="sh-menu-field-input" data-row-height min="28" max="600" step="4"
        value="${Number(row.height) || 42}" aria-label="行高像素" />
      <span class="sh-menu-field-unit">px</span>
      <button type="button" class="sh-menu-field-ok" data-apply-height aria-label="应用行高">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-check"/></svg>
      </button>
    </div>
    <button type="button" class="sh-menu-item" data-act="autofit-row">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-swap"/></svg>自动行高${Number(row.height) ? '' : '（当前）'}
    </button>
    <div class="sh-menu-hint">自动 = 换行的内容全部显示，行高跟着内容走；在上面填个数值就固定成那个高度</div>
    <div class="sh-menu-sep"></div>
    <!-- 行层级：子项挂在当前行下面；提升一级把它交还给祖父 -->
    <button type="button" class="sh-menu-item" data-act="add-child">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-insert-right"/></svg>在此行下加子项
    </button>
    <button type="button" class="sh-menu-item" data-act="move-to">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-connector"/></svg>移入其他行下…
    </button>
    <button type="button" class="sh-menu-item" data-act="promote" ${Number(row.parent_id) > 0 ? '' : 'disabled'}>
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-insert-left"/></svg>提升一级
    </button>
    <div class="sh-menu-sep"></div>
    <button type="button" class="sh-menu-item is-danger" data-act="delete">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-trash"/></svg>删除记录
    </button>`, { width: 236 });
  if (!el) return;

  const readNumber = sel => {
    const input = el.querySelector(sel);
    return Math.max(1, Math.min(50, Number(input?.value) || 1));
  };
  const readHeight = () => {
    const input = el.querySelector('[data-row-height]');
    return Math.max(28, Math.min(600, Number(input?.value) || 42));
  };

  el.querySelectorAll('.sh-menu-field-input').forEach(input => {
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      // 顺序很关键：先把值读出来，再关面板。
      // 反过来的话面板已从 DOM 移除，readHeight() 读到 undefined，永远写回默认值。
      if (input.matches('[data-insert-above]')) { const n = readNumber('[data-insert-above]'); closeAllPanels(); handlers.insertAbove?.(n); }
      else if (input.matches('[data-insert-below]')) { const n = readNumber('[data-insert-below]'); closeAllPanels(); handlers.insertBelow?.(n); }
      else if (input.matches('[data-row-height]')) { const h = readHeight(); closeAllPanels(); handlers.height?.(h); }
    });
  });

  el.addEventListener('click', event => {
    if (event.target.closest('[data-do-insert-above]')) { const n = readNumber('[data-insert-above]'); closeAllPanels(); handlers.insertAbove?.(n); return; }
    if (event.target.closest('[data-do-insert-below]')) { const n = readNumber('[data-insert-below]'); closeAllPanels(); handlers.insertBelow?.(n); return; }
    if (event.target.closest('[data-apply-height]')) { const h = readHeight(); closeAllPanels(); handlers.height?.(h); return; }
    const action = event.target.closest('[data-act]')?.dataset.act;
    if (!action) return;
    closeAllPanels();
    handlers[action]?.(row);
  });
}

// ==========================================
// 单元格右键菜单（参考 WPS：复制/粘贴/编辑/清除/插行/删行）
// ==========================================
export function openCellMenu(anchor, { field, value, hasImages = false, hasItems = false, count = 1 }, handlers = {}) {
  const typeLabel = FIELD_TYPE_LABELS[field.type] || field.type;
  const isAttachment = field.type === 'attachment';
  const isNote = field.type === 'note';
  const el = openPopover(anchor, 'sh-cellmenu', `
    <div class="sh-menu-head">
      <span class="sh-menu-title">${escapeHtml(field.label)}</span>
      <span class="sh-menu-sub">${count > 1 ? `已选 ${count} 格` : escapeHtml(typeLabel)}</span>
    </div>
    <div class="sh-menu-sep"></div>
    <button type="button" class="sh-menu-item" data-act="copy">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-copy"/></svg>${count > 1 ? `复制 ${count} 格` : '复制内容'}
    </button>
    <button type="button" class="sh-menu-item" data-act="paste">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-insert-right"/></svg>粘贴（覆盖）
    </button>
    <button type="button" class="sh-menu-item" data-act="edit">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-pencil"/></svg>${isNote ? '挂一篇笔记…' : isAttachment ? (hasItems ? '管理附件…' : '添加附件…') : '编辑内容'}
    </button>
    <button type="button" class="sh-menu-item" data-act="format">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-sliders"/></svg>设置单元格格式…
    </button>
    ${isAttachment && hasImages ? `<button type="button" class="sh-menu-item" data-act="preview">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-search"/></svg>查看大图
    </button>` : ''}
    <div class="sh-menu-sep"></div>
    ${isNote ? '' : `<button type="button" class="sh-menu-item" data-act="clear">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-close"/></svg>${count > 1 ? `清空 ${count} 格` : '清空内容'}
    </button>
    <div class="sh-menu-sep"></div>`}
    <button type="button" class="sh-menu-item" data-act="insertAbove">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-insert-left"/></svg>上方插入一行
    </button>
    <button type="button" class="sh-menu-item" data-act="insertBelow">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-insert-right"/></svg>下方插入一行
    </button>
    <button type="button" class="sh-menu-item is-danger" data-act="deleteRow">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-trash"/></svg>删除本行
    </button>`, { width: 214 });
  if (!el) return;

  el.addEventListener('click', event => {
    const action = event.target.closest('[data-act]')?.dataset.act;
    if (!action) return;
    closeAllPanels();
    handlers[action]?.();
  });
}

// ==========================================
// 链接文件的动作菜单：定位 / 默认应用 / 打开方式
// ==========================================
export function openFileActionMenu(anchor, { name, path }, handlers = {}) {
  const el = openPopover(anchor, 'sh-filemenu', `
    <div class="sh-menu-head">
      <span class="sh-menu-title">${escapeHtml(name || '链接文件')}</span>
      <span class="sh-menu-sub">仅保存链接</span>
    </div>
    <div class="sh-menu-sep"></div>
    <button type="button" class="sh-menu-item" data-act="reveal">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-search"/></svg>在资源管理器显示
    </button>
    <button type="button" class="sh-menu-item" data-act="open">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-notebook"/></svg>用默认应用打开
    </button>
    <button type="button" class="sh-menu-item" data-act="openWith">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-sliders"/></svg>选择打开方式…
    </button>`, { width: 232 });
  if (!el) return;

  el.addEventListener('click', event => {
    const action = event.target.closest('[data-act]')?.dataset.act;
    if (!action) return;
    // 只收浮层：这个菜单也能从**抽屉里**的附件胶囊点出来，
    // closeAllPanels 会把抽屉一起收走 —— 用户只是要定位文件，不是要离开这条记录。
    closeFloats();
    handlers[action]?.(path);
  });
}

/**
 * 单个附件的右键菜单（图片 / 文件共用一个外壳，动作按类型分）。
 *
 * 为什么不复用 openFileActionMenu：那个是「链接文件」专用（头部写着「仅保存链接」，
 * 只有定位 / 打开 / 打开方式三个动作）。图片没有「打开方式」，反过来文件没有「复制图片」，
 * 拼成一个大而全的菜单，用户每次都得在灰掉的项里挑。
 *
 * anchor 给元素 = 贴着它弹（表格里的胶囊、缩略图）；anchor 给 null 时用 handlers.point 的坐标
 * —— 灯箱里右键、卡片里右键都是「一个点」，没有可贴的锚。
 *
 * 删除放在最后一条、分隔线之下：它是唯一不可撤销地改数据的动作
 * （撤销栈能救回来，但用户点之前得先看见它跟上面那几个不是一类）。
 */
export function openAttachmentMenu(anchor, item, handlers = {}) {
  const isFile = item?.kind === 'file';
  // 灯箱里右键：用户已经在大图上了，「查看大图」等于再开一层自己，纯多余。
  // 表格 / 卡片里右键才有意义（那里是进灯箱的唯一入口）。
  const inLightbox = handlers.inLightbox === true;
  const anchorEl = anchor?.nodeType === 1 ? anchor : null;
  // 调用方给的是鼠标坐标（{x,y}），openPopover 要的是 rect —— 在这里换算一次，
  // 别指望每个调用点都记得补 right/bottom（漏了菜单会跑到视口左上角）。
  const point = !anchorEl && handlers.point ? handlers.point : null;
  const pointRect = point
    ? { left: point.x, top: point.y, right: point.x, bottom: point.y, width: 0, height: 0 }
    : undefined;
  const rows = isFile
    ? `<button type="button" class="sh-menu-item" data-act="open">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-notebook"/></svg>用默认应用打开
    </button>
    <button type="button" class="sh-menu-item" data-act="reveal">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-search"/></svg>打开所在文件夹
    </button>
    <button type="button" class="sh-menu-item" data-act="openWith">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-sliders"/></svg>选择打开方式…
    </button>
    <button type="button" class="sh-menu-item" data-act="copyPath">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-copy"/></svg>复制文件路径
    </button>`
    // 图片：只留真用得上的两个。
    // 「复制文件路径」对图片没有意义 —— 图片是被**复制进应用数据目录**的
    // （...assets/sheets/202612/xxx.png），那路径既不是「我的原图在哪」，
    // 复制出去也当不了图片用。要内容请用「复制图片」。
    : `${inLightbox ? '' : `<button type="button" class="sh-menu-item" data-act="preview">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-search"/></svg>查看大图
    </button>`}<button type="button" class="sh-menu-item" data-act="copyImage">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-copy"/></svg>复制图片
    </button>`;
  const el = openPopover(anchorEl, 'sh-filemenu', `
    <div class="sh-menu-head">
      <span class="sh-menu-title">${escapeHtml(item?.name || (isFile ? '附件' : '图片'))}</span>
      <span class="sh-menu-sub">${isFile ? '链接文件' : '图片'}</span>
    </div>
    <div class="sh-menu-sep"></div>
    ${rows}
    <div class="sh-menu-sep"></div>
    <button type="button" class="sh-menu-item is-danger" data-act="remove">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-trash"/></svg>从单元格移除
    </button>`, { width: 236, rect: pointRect });
  if (!el) return null;

  el.addEventListener('click', event => {
    const action = event.target.closest('[data-act]')?.dataset.act;
    if (!action) return;
    // 只收浮层：卡片里右键时抽屉还开着，closeAllPanels 会把人踢出详情
    closeFloats();
    handlers[action]?.(item);
  });
  return el;
}

/**
 * 附件格的「＋」来源菜单：先问来源，再动手。
 *
 * 放在 sheetPanels 而不是 sheetPage，是因为抽屉（表格视图 / 日历 / 看板）都要用；
 * 走 openPopover = 浮层层，叠在抽屉上不会把抽屉关掉（这正是以前的老毛病）。
 *
 * @param {HTMLElement} anchorEl 加号本身
 * @param {{onClipboard?:Function, onFile?:Function}} handlers
 */
export function openAttachmentSourceMenu(anchorEl, handlers = {}) {
  // 笔记是附件族（Sir 拍板）：同一个「＋」里给入口，用户不必先知道
  // 「笔记」与「附件」在数据上其实是两套存储。
  const noteItem = handlers.onNote
    ? `<button type="button" class="sh-attmenu-item" data-att-src="note">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-notebook"/></svg>
      <span class="sh-attmenu-label">挂一篇笔记…</span>
      <span class="sh-attmenu-kbd"></span>
    </button>`
    : '';
  const el = openPopover(anchorEl, 'sh-attmenu', `
    <button type="button" class="sh-attmenu-item" data-att-src="clipboard">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-copy"/></svg>
      <span class="sh-attmenu-label">从剪贴板粘贴</span>
      <kbd class="sh-attmenu-kbd">Ctrl V</kbd>
    </button>
    <button type="button" class="sh-attmenu-item" data-att-src="file">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-type-attachment"/></svg>
      <span class="sh-attmenu-label">选择文件…</span>
      <span class="sh-attmenu-kbd"></span>
    </button>${noteItem}`);
  if (!el) return null;
  el.addEventListener('click', event => {
    const src = event.target.closest('[data-att-src]')?.dataset.attSrc;
    if (!src) return;
    closeFloats();
    if (src === 'file') handlers.onFile?.();
    else if (src === 'note') handlers.onNote?.();
    else handlers.onClipboard?.();
  });
  return el;
}

// ==========================================
// 单元格格式面板（底色 / 对齐 / 换行）
// ==========================================
// 底色色谱：'' = 无底色；其后为常用浅/深色。最后一个块是原生取色器（任意色）。
// 注意这一排在 v3 下会被全局 button 背景盖掉，styles-v6.css 里有对应的覆盖规则。
const CELL_BG_SWATCHES = [
  '',
  '#0f172a', '#1e293b', '#334155', '#7f1d1d', '#14532d', '#1e3a8a', '#4c1d95', '#78350f',
  '#fee2e2', '#ffedd5', '#fef9c3', '#dcfce7', '#dbeafe', '#ede9fe', '#fce7f3', '#f1f5f9',
];
const HEX6 = /^#[0-9a-f]{6}$/i;
const hex6 = value => (HEX6.test(String(value || '')) ? String(value).toLowerCase() : '');

export function openCellFormatPanel(anchor, { field, columnFormat = {}, cellFormat = {} }, handlers = {}) {
  let merged = { ...columnFormat, ...cellFormat };
  let hasOverride = Object.keys(cellFormat || {}).length > 0;

  const el = openPopover(anchor, 'sh-fmtpanel', `
    <div class="sh-menu-head">
      <span class="sh-menu-title">单元格格式</span>
      <span class="sh-menu-sub">${escapeHtml(field.label)}</span>
    </div>
    <div class="sh-menu-sep"></div>
    <div class="sh-fmt-label">底色</div>
    <div class="sh-fmt-swatches">
      ${CELL_BG_SWATCHES.map(color => `<button type="button" class="sh-fmt-swatch${color ? '' : ' is-none'}" data-bg="${color}" title="${color || '无底色'}"${color ? ` style="--sw:${color}"` : ''}></button>`).join('')}
      <label class="sh-fmt-picker" title="自定义颜色（色谱）">
        <input type="color" class="sh-fmt-color" data-bg-custom value="${hex6(merged.bg) || '#dbeafe'}" aria-label="自定义颜色" />
        <span class="sh-fmt-picker-plus" aria-hidden="true">＋</span>
      </label>
    </div>
    <div class="sh-fmt-label">水平对齐</div>
    <div class="sh-fmt-row">
      <button type="button" class="sh-fmt-opt" data-h="left">左</button>
      <button type="button" class="sh-fmt-opt" data-h="center">中</button>
      <button type="button" class="sh-fmt-opt" data-h="right">右</button>
    </div>
    <div class="sh-fmt-label">垂直对齐</div>
    <div class="sh-fmt-row">
      <button type="button" class="sh-fmt-opt" data-v="top">上</button>
      <button type="button" class="sh-fmt-opt" data-v="middle">中</button>
      <button type="button" class="sh-fmt-opt" data-v="bottom">下</button>
    </div>
    ${field.type === 'text' ? `<div class="sh-fmt-label">自动换行</div>
    <div class="sh-fmt-row">
      <button type="button" class="sh-fmt-opt" data-wrap="follow">跟随列</button>
      <button type="button" class="sh-fmt-opt" data-wrap="on">开</button>
      <button type="button" class="sh-fmt-opt" data-wrap="off">关</button>
    </div>` : ''}
    <div class="sh-menu-sep"></div>
    <button type="button" class="sh-menu-item" data-fmt="clear">清除本格格式</button>
    <button type="button" class="sh-menu-item" data-fmt="column">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-table"/></svg>应用到整列（默认）
    </button>`, { width: 252 });
  if (!el) return;

  const paint = () => {
    el.querySelectorAll('[data-bg]').forEach(btn => {
      const color = btn.dataset.bg;
      const on = color ? String(merged.bg || '').toLowerCase() === color.toLowerCase() : !merged.bg;
      btn.classList.toggle('is-on', on);
    });
    const custom = el.querySelector('[data-bg-custom]');
    if (custom) {
      const cur = hex6(merged.bg);
      if (cur) custom.value = cur;
      const picker = custom.closest('.sh-fmt-picker');
      const isCustom = Boolean(cur) && !CELL_BG_SWATCHES.includes(cur);
      picker?.classList.toggle('is-on', isCustom);
      picker?.style.setProperty('--pick', isCustom ? cur : '');
    }
    el.querySelectorAll('[data-h]').forEach(btn => btn.classList.toggle('is-on', merged.h === btn.dataset.h));
    el.querySelectorAll('[data-v]').forEach(btn => btn.classList.toggle('is-on', merged.v === btn.dataset.v));
    el.querySelectorAll('[data-wrap]').forEach(btn => {
      const key = btn.dataset.wrap;
      const cur = merged.wrap === undefined ? 'follow' : merged.wrap ? 'on' : 'off';
      btn.classList.toggle('is-on', key === cur);
    });
    const clearBtn = el.querySelector('[data-fmt="clear"]');
    if (clearBtn) clearBtn.style.opacity = hasOverride ? '1' : '.45';
  };
  paint();

  // 原生取色器：拖动时连续触发 input，合并后交给 setCellFormat（写库有 350ms 防抖）
  el.addEventListener('input', event => {
    const input = event.target.closest?.('[data-bg-custom]');
    if (!input) return;
    const color = hex6(input.value);
    if (!color) return;
    merged = { ...merged, bg: color };
    handlers.set?.({ bg: color });
    paint();
  });

  el.addEventListener('click', event => {
    if (event.target.closest?.('.sh-fmt-picker')) return;
    const bg = event.target.closest('[data-bg]');
    if (bg) {
      merged = { ...merged, bg: bg.dataset.bg || undefined };
      handlers.set?.({ bg: bg.dataset.bg || undefined });
      paint();
      return;
    }
    const h = event.target.closest('[data-h]');
    if (h) {
      merged = { ...merged, h: h.dataset.h };
      handlers.set?.({ h: h.dataset.h });
      paint();
      return;
    }
    const v = event.target.closest('[data-v]');
    if (v) {
      merged = { ...merged, v: v.dataset.v };
      handlers.set?.({ v: v.dataset.v });
      paint();
      return;
    }
    const w = event.target.closest('[data-wrap]');
    if (w) {
      const mode = w.dataset.wrap;
      const wrap = mode === 'follow' ? undefined : mode === 'on';
      merged = { ...merged, wrap };
      handlers.set?.({ wrap });
      paint();
      return;
    }
    const action = event.target.closest('[data-fmt]')?.dataset.fmt;
    if (action === 'clear') {
      merged = { ...columnFormat };
      // 清掉之后本格已经没有覆盖了，按钮该跟着变灰（以前一直是亮的）
      hasOverride = false;
      handlers.clear?.();
      paint();
      return;
    }
    if (action === 'column') {
      handlers.column?.(merged);
      closeAllPanels();
    }
  });
}

// ==========================================
// 字段面板（设计稿④）
// ==========================================

const COLOR_SWATCHES = ['#60a5fa', '#2fbf71', '#f5a524', '#e5484d', '#a78bfa', '#22d3ee', '#f472b6', '#94a3b8'];

// 手边就能点到的九种颜色：七色 + 黑 + 白。
// 原来只有系统取色器 —— 想配一个「和别的列一个红」得先记住色值再手输，
// 而大部分需求其实就是「红橙黄绿青蓝紫里挑一个」。

// 颜色换算：自定义取色面板要在 hex 与 rgb 之间来回（用户看的是 R/G/B 三个数字）
const hexOf = (r, g, b) => `#${[r, g, b].map(v => Math.max(0, Math.min(255, Number(v) || 0)).toString(16).padStart(2, '0')).join('')}`;
const rgbOf = hex => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
};
const rgbText = hex => {
  const rgb = rgbOf(hex);
  return rgb ? `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})` : '';
};

// 日期列默认精度的六档。文案用「到年 / 到月 / 只到日 / 到时 / 到分 / 到秒」而不是单字——
// 这一行是在解释「空白格会长成什么样」，得读得出来。
const DATE_PRECISION_CHOICES = [
  { value: 'year', label: '到年' },
  { value: 'month', label: '到月' },
  { value: 'day', label: '只到日' },
  { value: 'hour', label: '到时' },
  { value: 'minute', label: '到分' },
  { value: 'second', label: '到秒' },
];

const PRESET_COLORS = [
  { name: '红', hex: '#e5484d' },
  { name: '橙', hex: '#f5a524' },
  { name: '黄', hex: '#f7d046' },
  { name: '绿', hex: '#2fbf71' },
  { name: '青', hex: '#22d3ee' },
  { name: '蓝', hex: '#3b82f6' },
  { name: '紫', hex: '#a78bfa' },
  { name: '黑', hex: '#1f2937' },
  { name: '白', hex: '#ffffff' },
];

export function openFieldPanel({ field = null, sheetName, tables = [], selfTableId = null, columnValues = [], onSave, onDelete, onClose }) {
  const isEdit = Boolean(field);
  const config = (() => {
    try {
      const parsed = field?.options ? JSON.parse(field.options) : null;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (error) {
      return {};
    }
  })();

  const state = {
    label: field?.label || '',
    type: field?.type || 'text',
    wrap: config.wrap === true,
    // 日期列的默认精度（老键 dateOnly=true 读成 day，不改老数据）
    precision: field ? fieldPrecisionOf(field) : 'minute',
    options: Array.isArray(config.options) ? config.options.map(item => ({ ...item })) : [],
    // 关联字段：指向哪张表 + 单选/多选。默认指向「当前这张表」——
    // 最常见的是「这条任务的父任务」「同一批里的上一条」，指自己那张表。
    targetSheetId: Number(config.targetSheetId) > 0 ? Number(config.targetSheetId) : Number(selfTableId) || 0,
    multiple: config.multiple === true,
    // 哪一行的预设调色板是展开的（一次只开一个，点开就顶掉上一个）
    colorOpen: -1,
    // 展开调色板那一刻的颜色快照 { index, color }：收起时要还原成它。
    // 弹层里改色是即时生效的（预览跟着变），没有这份快照就没有退路。
    colorBefore: null,
  };
  // 这一列里实际出现过的值（宿主扫好传进来，面板不查库）。
  // 一律只留「还没被任何选项接住」的那些，面板上是「＋ 值（N 次）」的一排待补按钮。
  const stats = Array.isArray(columnValues) ? columnValues.filter(item => item && String(item.value ?? '').trim()) : [];
  // 以前这里在「选项为空」时凭空塞两个「选项 A / 选项 B」。那是最糟的一种默认：
  // 用户以为自己的值丢了（面板里一个都不认识），而一旦点保存，这两个假选项就被写进库，
  // 把一列真实数据变成「全是未知值」。现在改成：**空选项就从这一列的真实值里长出来**。
  let seeded = false;
  if (!state.options.length && (state.type === 'select' || state.type === 'multi_select') && stats.length) {
    state.options = optionsFromValues(stats.map(item => item.value), [], COLOR_SWATCHES);
    seeded = true;
  }
  // 一张表都读不到（调试壳 / 刚删完）：选择器会是个空下拉，保存必然指向 0。
  // 不给「保存」留一条造脏数据的路。
  const tableChoices = (Array.isArray(tables) ? tables : []).filter(item => item && item.id != null);
  if (state.type === 'relation' && !state.targetSheetId && tableChoices.length) {
    state.targetSheetId = Number(tableChoices[0].id);
  }

  const drawer = openDrawer({
    title: isEdit ? '编辑字段' : '新建字段',
    subtitle: sheetName ? `${sheetName} · ${isEdit ? '改完点「保存字段」生效' : '字段类型决定单元格怎么填'}` : '',
    width: 404,
    body: '<div class="sh-fieldpanel"></div>',
    footer: `
      ${isEdit ? '<button type="button" class="sh-btn is-danger-ghost" data-del>删除字段</button>' : ''}
      <span class="sh-foot-gap"></span>
      <button type="button" class="sh-btn" data-cancel>取消</button>
      <button type="button" class="sh-btn is-primary" data-save>保存字段</button>`,
    onClose,
  });

  const host = drawer.querySelector('.sh-fieldpanel');

  const needsOptions = () => state.type === 'select' || state.type === 'multi_select';

  const paint = () => {
    host.innerHTML = `
      <label class="sh-label">字段名称</label>
      <input type="text" class="sh-input" data-name placeholder="例如：状态" value="${escapeHtml(state.label)}" />

      <label class="sh-label sh-label-gap">字段类型</label>
      <div class="sh-type-grid">
        ${FIELD_TYPE_ORDER.map(
          type => `<button type="button" class="sh-type${type === state.type ? ' is-active' : ''}" data-type="${type}">
            ${renderFieldIcon(type)}<span>${escapeHtml(FIELD_TYPE_LABELS[type])}</span>
          </button>`
        ).join('')}
      </div>

      ${
        state.type === 'note'
          ? `<div class="sh-hint">笔记列不存值：格子里显示这一行挂着的笔记。点格子右下角「＋」挂已有笔记或新建一篇；同一篇笔记可以挂到多行，解除关联不删文件。</div>`
          : ''
      }

      ${
        state.type === 'text'
          ? `<div class="sh-label sh-label-gap">内容显示</div>
             <div class="sh-seg" data-seg="wrap">
               <button type="button" class="sh-seg-item${state.wrap ? '' : ' is-on'}" data-wrap="0">单行省略</button>
               <button type="button" class="sh-seg-item${state.wrap ? ' is-on' : ''}" data-wrap="1">自动换行</button>
             </div>
             <div class="sh-hint">长文本换行后行高自动撑开；单行则超出时显示省略号。</div>`
          : ''
      }

      ${
        state.type === 'date'
          ? `<div class="sh-label sh-label-gap">默认精度</div>
             <div class="sh-seg" data-seg="date">
               ${DATE_PRECISION_CHOICES.map(
                 item =>
                   `<button type="button" class="sh-seg-item${state.precision === item.value ? ' is-on' : ''}" data-dateprecision="${item.value}">${item.label}</button>`
               ).join('')}
             </div>
             <div class="sh-hint">只决定<b>空白格</b>从哪一档开始。已经填好的格子各记各的精度，也能在选择器里单独改 —— 同一列里「到年 / 到月 / 只到日 / 到时 / 到分 / 到秒」可以混着来。</div>`
          : ''
      }

      ${
        state.type === 'relation'
          ? `<div class="sh-label sh-label-gap">关联到哪张表</div>
             ${
               tableChoices.length
                 ? `<select class="sh-select" data-target-table>
                      ${tableChoices
                        .map(
                          table => `<option value="${escapeHtml(table.id)}" ${Number(table.id) === state.targetSheetId ? 'selected' : ''}>${escapeHtml(String(table.name ?? '').trim() || `表 #${table.id}`)}</option>`
                        )
                        .join('')}
                    </select>`
                 : '<div class="sh-hint is-warn">还没有可关联的表。先新建一张表，再回来配这一列。</div>'
             }
             <div class="sh-label sh-label-gap">能选几条</div>
             <div class="sh-seg" data-seg="rel-multiple">
               <button type="button" class="sh-seg-item${state.multiple ? '' : ' is-on'}" data-rel-multiple="0">一条</button>
               <button type="button" class="sh-seg-item${state.multiple ? ' is-on' : ''}" data-rel-multiple="1">多条</button>
             </div>
             <div class="sh-hint">单元格里显示对方那一行的标题。对方被删掉时留一个灰色的「已删除」，不静默消失。</div>`
          : ''
      }

      ${
        needsOptions()
          ? (() => {
              // 待补的值：这一列里出现过、但当前选项一个也没接住的。
              // 每次重画都重算 —— 用户可能在面板里删掉某个选项，它就又回到待补里。
              const pending = filterUnmatchedStats(stats, state.options);
              return `<div class="sh-label sh-label-gap">选项 <span class="sh-label-hint">颜色决定单元格标签配色</span></div>
             ${
               pending.length
                 ? `<div class="sh-pending">
                      <div class="sh-pending-hint">这一列里还有 <b>${pending.length}</b> 个值不在选项里</div>
                      <div class="sh-pending-chips">
                        ${pending
                          .map(
                            item => `<button type="button" class="sh-pending-chip" data-adopt-value="${escapeHtml(item.value)}" title="加为选项">
                              ＋ ${escapeHtml(item.value)}${item.count > 1 ? `<span>${item.count}</span>` : ''}
                            </button>`
                          )
                          .join('')}
                      </div>
                      <button type="button" class="sh-pending-all" data-adopt-all>全部加为选项</button>
                    </div>`
                 : ''
             }
             <div class="sh-options" data-options>
               ${state.options
                 .map(
                   (option, index) => `
                 <div class="sh-option-row" data-index="${index}">
                   <button type="button" class="sh-color-btn" data-color-toggle="${index}" aria-label="选项颜色" aria-expanded="${state.colorOpen === index}"><i style="background:${escapeHtml(option.color || optionColor(option.label))}"></i></button>
                   <input type="text" class="sh-input sh-input-flat" data-option-label value="${escapeHtml(option.label)}" />
                   <button type="button" class="sh-icon-btn" data-remove-option aria-label="删除选项">
                     <svg class="wr-icon" aria-hidden="true"><use href="#ic-trash"/></svg>
                   </button>
                 </div>
                 ${
                   state.colorOpen === index
                     ? `<div class="sh-color-pop" data-color-row="${index}">
                          <div class="sh-color-presets">
                            ${PRESET_COLORS.map(color => `<button type="button" class="sh-color-dot${String(option.color || '').toLowerCase() === color.hex ? ' is-on' : ''}" data-set-color="${color.hex}" title="${color.name} · ${color.hex} · ${rgbText(color.hex)}"><i style="background:${color.hex}"></i></button>`).join('')}
                          </div>
                          <div class="sh-color-read"><i style="background:${escapeHtml(option.color || optionColor(option.label))}"></i><b>${escapeHtml(option.color || optionColor(option.label))}</b><span>${rgbText(option.color || optionColor(option.label))}</span></div>
                          <div class="sh-color-fields">
                            <input type="text" class="sh-input sh-input-flat" data-hex value="${escapeHtml(option.color || optionColor(option.label))}" spellcheck="false" aria-label="十六进制颜色" />
                            <button type="button" class="sh-color-native" data-native="${index}">系统取色器</button>
                          </div>
                          <input type="color" class="sh-color-hidden" value="${escapeHtml(option.color || optionColor(option.label))}" data-color aria-label="自定义颜色" />
                          <div class="sh-color-actions">
                            <span class="sh-color-tip">再点一次色块可撤销</span>
                            <button type="button" class="sh-color-done" data-color-done="${index}">完成</button>
                          </div>
                        </div>`
                     : ''
                 }`
                 )
                 .join('')}
             </div>
             <button type="button" class="sh-add-option" data-add-option>＋ 添加选项</button>
             ${
               seeded
                 ? `<div class="sh-hint is-pending">这 ${state.options.length} 个选项是从这一列已有的值补出来的 —— 点「保存字段」后才生效，格子上的红角标那时才消失。</div>`
                 : ''
             }`;
            })()
          : ''
      }

      <div class="sh-label sh-label-gap">预览 · 表格里长这样</div>
      <div class="sh-preview" data-preview></div>`
    ;

    const previewCell = host.querySelector('[data-preview]');
    previewCell.innerHTML = renderCell(previewField(), sampleValue(), previewCtx());
  };

  // 预览要有东西可看：日期给个样例、数字给 42，不然永远是「（空）」
  const previewField = () => ({
    key: 'preview',
    type: state.type,
    options: JSON.stringify({
      source: 'custom',
      options: state.options,
      precision: state.precision,
      targetSheetId: state.targetSheetId,
      multiple: state.multiple,
    }),
  });

  const sampleValue = () => {
    switch (state.type) {
      case 'date': {
        const sample = {
          year: '2026',
          month: '2026-11',
          day: '2026-11-10',
          hour: '2026-11-10 09',
          minute: '2026-11-10 09:30',
          second: '2026-11-10 09:30:45',
        };
        return sample[state.precision] || '2026-11-10 09:30';
      }
      case 'number': return 42;
      case 'checkbox': return true;
      case 'select':
      case 'multi_select': return state.options[0]?.value ?? '';
      case 'attachment': return [];
      case 'note': return '';
      // 关联的预览不查库：给两个假 id + 假标题，让用户看清「标题 + 胶囊」长什么样
      case 'relation': return state.multiple ? [1, 2] : [1];
      default: return '示例文本';
    }
  };

  const previewCtx = () => ({
    placeholder: '（空）',
    solidPill: true,
    notes: state.type === 'note' ? [{ relPath: '示例笔记.md', title: '示例笔记' }] : [],
    relationTitles: new Map([
      ['1', { title: '示例记录', deleted: false }],
      ['2', { title: '另一条记录', deleted: false }],
    ]),
  });

  const repaintPreview = () => {
    const previewCell = host.querySelector('[data-preview]');
    if (!previewCell) return;
    previewCell.innerHTML = renderCell(previewField(), sampleValue(), previewCtx());
  };

  // 取色后同步弹层里那三处显示：开关色块、hex 输入框、色值读数。
  //
  // 为什么不整块 paint()：paint 是 innerHTML 全量重建。用户在 hex 框里连打几个
  // 字符时每敲一下就换掉输入框，焦点和光标全丢（中文输入法还会断字）；系统取色器
  // 拖动时 input 是连发的，全量重画还会闪成一片。
  const syncColorRow = index => {
    const option = state.options[index];
    if (!option) return;
    const hex = option.color || optionColor(option.label);
    const toggleDot = host.querySelector(`[data-color-toggle="${index}"] i`);
    if (toggleDot) toggleDot.style.background = hex;
    const row = host.querySelector(`[data-color-row="${index}"]`);
    if (!row) return;
    const hexInput = row.querySelector('[data-hex]');
    // 用户正在打 hex 的时候别把他的手输抢掉
    if (hexInput && document.activeElement !== hexInput) hexInput.value = hex;
    const read = row.querySelector('.sh-color-read');
    if (!read) return;
    const dot = read.querySelector('i');
    if (dot) dot.style.background = hex;
    const code = read.querySelector('b');
    if (code) code.textContent = hex;
    const rgb = read.querySelector('span');
    if (rgb) rgb.textContent = rgbText(hex);
  };

  // 系统取色器（<input type="color">）的落地。
  //
  // input 与 change 两个事件都要收：拖动时 input 连发，点「确定」才发 change；
  // Windows 的取色对话框有路径只发 change —— 只挂 input 的表现就是
  // 「在系统面板里点完确定，弹层里的颜色纹丝不动」，也就是「好像没有确认键」。
  const applyNativeColor = input => {
    const index = Number(input.closest('[data-color-row]')?.dataset.colorRow);
    if (!Number.isInteger(index) || !state.options[index]) return;
    const hex = String(input.value || '').toLowerCase();
    if (!rgbOf(hex)) return;
    state.options[index].color = hex;
    syncColorRow(index);
    repaintPreview();
  };

  paint();
  host.querySelector('[data-name]')?.focus();

  host.addEventListener('input', event => {
    const nameInput = event.target.closest('[data-name]');
    if (nameInput) { state.label = nameInput.value; return; }

    const labelInput = event.target.closest('[data-option-label]');
    if (labelInput) {
      const index = Number(labelInput.closest('[data-index]')?.dataset.index);
      if (Number.isInteger(index) && state.options[index]) {
        state.options[index].label = labelInput.value;
        state.options[index].value = state.options[index].value || labelInput.value;
        repaintPreview();
      }
      return;
    }

    const hexInput = event.target.closest('[data-hex]');
    if (hexInput) {
      const index = Number(hexInput.closest('[data-color-row]')?.dataset.colorRow);
      if (!Number.isInteger(index) || !state.options[index]) return;
      const rgb = rgbOf(hexInput.value);
      // 打到一半（#1 / #158）不算错，不抢用户的光标、也不整块重画 ——
      // 旧版这里 paint()，输入框每敲一个字符就被换掉，等于根本打不进颜色值。
      // 只有凑齐一个合法颜色才落库；打残的值在 change（失焦）时退回原色。
      if (rgb) {
        state.options[index].color = hexOf(rgb.r, rgb.g, rgb.b);
        syncColorRow(index);
        repaintPreview();
      }
      return;
    }
    const colorInput = event.target.closest('[data-color]');
    if (colorInput) {
      applyNativeColor(colorInput);
      return;
    }
  });

  host.addEventListener('change', event => {
    // 系统取色器「确定」：有些平台只到这里，input 一路不发
    const nativeColor = event.target.closest('[data-color]');
    if (nativeColor) {
      applyNativeColor(nativeColor);
      return;
    }
    // hex 框失焦：打了一半的值（#15、#158）退回当前真实颜色，
    // 免得弹层里留一个假的十六进制让用户以为已经生效
    const hexBox = event.target.closest('[data-hex]');
    if (hexBox) {
      const index = Number(hexBox.closest('[data-color-row]')?.dataset.colorRow);
      const option = Number.isInteger(index) ? state.options[index] : null;
      if (option && !rgbOf(hexBox.value)) {
        hexBox.value = option.color || optionColor(option.label);
      }
      return;
    }
    const tableSelect = event.target.closest('[data-target-table]');
    if (tableSelect) {
      state.targetSheetId = Number(tableSelect.value) || 0;
      repaintPreview();
    }
  });

  host.addEventListener('click', event => {
    const wrapBtn = event.target.closest('[data-wrap]');
    if (wrapBtn) {
      state.wrap = wrapBtn.dataset.wrap === '1';
      paint();
      return;
    }
    const relMultiBtn = event.target.closest('[data-rel-multiple]');
    if (relMultiBtn) {
      state.multiple = relMultiBtn.dataset.relMultiple === '1';
      paint();
      return;
    }
    const precBtn = event.target.closest('[data-dateprecision]');
    if (precBtn) {
      state.precision = precBtn.dataset.dateprecision;
      paint();
      return;
    }
    const typeBtn = event.target.closest('[data-type]');
    if (typeBtn) {
      state.type = typeBtn.dataset.type;
      // 把一个「本来是文本」的列改成单选时，最想要的就是「别让我从头敲一遍选项」。
      // 这里同样不许塞假选项：从这一列的真实值里长。
      if ((state.type === 'select' || state.type === 'multi_select') && !state.options.length && stats.length) {
        state.options = optionsFromValues(stats.map(item => item.value), [], COLOR_SWATCHES);
      }
      paint();
      return;
    }
    // 把这一列里已有的值补成选项。单个点 / 一次全加，两个入口，
    // 默认动作都是「加」——用户诉求就是「这些值本来就该是选项」。
    const adoptOne = event.target.closest('[data-adopt-value]');
    if (adoptOne) {
      state.options = optionsFromValues([adoptOne.dataset.adoptValue], state.options, COLOR_SWATCHES);
      paint();
      return;
    }
    if (event.target.closest('[data-adopt-all]')) {
      state.options = optionsFromValues(
        filterUnmatchedStats(stats, state.options).map(item => item.value),
        state.options,
        COLOR_SWATCHES
      );
      paint();
      return;
    }
    if (event.target.closest('[data-add-option]')) {
      const label = `选项 ${state.options.length + 1}`;
      state.options.push({
        value: `${label}-${Date.now().toString(36).slice(-4)}`,
        label,
        color: COLOR_SWATCHES[state.options.length % COLOR_SWATCHES.length],
      });
      paint();
      return;
    }
    // 选项配色：点方块展开九色（七色 + 黑白），点色块即定色。
    // 不走 openPopover —— 它第一行是 closeAllPanels()，会把字段面板这个抽屉一起收掉。
    const colorToggle = event.target.closest('[data-color-toggle]');
    if (colorToggle) {
      const index = Number(colorToggle.dataset.colorToggle);
      if (state.colorOpen === index) {
        // 再点一次同一个色块 = 收起 = 撤销。
        // 弹层里的改动是即时生效的（拖动取色器时就能看到预览在变），
        // 所以「收起」必须能把颜色还原回打开前，否则用户没有退路。
        if (state.colorBefore && state.colorBefore.index === index) {
          state.options[index].color = state.colorBefore.color;
        }
        state.colorOpen = -1;
        state.colorBefore = null;
      } else {
        state.colorOpen = index;
        state.colorBefore = { index, color: state.options[index]?.color || '' };
      }
      paint();
      return;
    }
    const colorDone = event.target.closest('[data-color-done]');
    if (colorDone) {
      state.colorOpen = -1;
      state.colorBefore = null;
      paint();
      return;
    }
    const colorDot = event.target.closest('[data-set-color]');
    if (colorDot) {
      const index = Number(colorDot.closest('[data-color-row]')?.dataset.colorRow);
      if (Number.isInteger(index) && state.options[index]) {
        state.options[index].color = colorDot.dataset.setColor;
        state.colorOpen = -1;
        // 点预设色点是「确认」，不是「还在挑」—— 撤销快照必须作废，
        // 否则下次再点开关色块收起时会把这一下刚选的颜色还原掉
        state.colorBefore = null;
        paint();
      }
      return;
    }
    const nativeBtn = event.target.closest('[data-native]');
    if (nativeBtn) {
      const index = Number(nativeBtn.dataset.native);
      const row = nativeBtn.closest('[data-color-row]');
      if (Number.isInteger(index) && state.options[index]) {
        row?.querySelector('input[data-color]')?.click();
      }
      return;
    }
    const removeBtn = event.target.closest('[data-remove-option]');
    if (removeBtn) {
      const index = Number(removeBtn.closest('[data-index]')?.dataset.index);
      if (Number.isInteger(index)) {
        state.options.splice(index, 1);
        paint();
      }
    }
  });

  drawer.querySelector('[data-cancel]')?.addEventListener('click', () => closeAllPanels());
  drawer.querySelector('[data-save]')?.addEventListener('click', () => {
    const label = state.label.trim();
    if (!label) {
      host.querySelector('[data-name]')?.focus();
      return;
    }
    // 关联列没有目标表就是一条「指向空表」的列：能建出来、能点开，但永远选不到东西。
    // 这种半成品比报错更难理解，所以卡在保存这一步。
    if (state.type === 'relation' && !state.targetSheetId) {
      if (!tableChoices.length) return;
      state.targetSheetId = Number(tableChoices[0].id);
    }
    if (needsOptions()) {
      state.options = state.options
        .map((option, index) => ({
          ...option,
          label: String(option.label || '').trim() || `选项 ${index + 1}`,
          value: option.value || `v${index}`,
        }))
        .filter(option => option.label);
    }
    onSave?.({
      label,
      type: state.type,
      options: needsOptions() ? state.options : [],
      wrap: state.type === 'text' ? state.wrap : false,
      precision: state.type === 'date' ? state.precision : null,
      // 只有关联类型才带这两个；其余类型传 null，由 mergeFieldOptions 删掉旧配置
      targetSheetId: state.type === 'relation' ? state.targetSheetId : null,
      multiple: state.type === 'relation' ? state.multiple : null,
    });
    closeAllPanels();
  });
  drawer.querySelector('[data-del]')?.addEventListener('click', () => {
    if (!field) return;
    // 列菜单里的「删除此列」有二次确认，字段面板里原本没有 ——
    // 同一个不可逆动作不能两套标准。
    if (typeof window.showModal !== 'function') {
      Promise.resolve(onDelete?.(field)).then(() => closeAllPanels()).catch(() => closeAllPanels());
      return;
    }
    window.showModal(
      '删除字段',
      `<p style="margin:0;">删除「${escapeHtml(field.label)}」这一列？列里的数据会一起消失，无法撤销。</p>`,
      null,
      async () => {
        try {
          await onDelete?.(field);
        } finally {
          closeAllPanels();
        }
        return true;
      },
      { danger: true, btnText: '删除' }
    );
  });
}

// ==========================================
// 筛选 / 排序
// ==========================================

const OPERATORS = [
  { value: 'contains', label: '包含' },
  { value: 'equals', label: '等于' },
  { value: 'not_equals', label: '不等于' },
  { value: 'empty', label: '为空' },
  { value: 'not_empty', label: '不为空' },
];

export function operatorLabel(value) {
  return OPERATORS.find(item => item.value === value)?.label || value;
}

export function openFilterPanel(anchor, { fields, filters, onApply }) {
  const usable = fields.filter(field => Number(field.visible) !== 0);
  const draft = filters.map(item => ({ ...item }));
  if (!draft.length && usable.length) {
    draft.push({ key: usable[0].key, op: 'contains', value: '' });
  }

  const renderRows = () => draft.map((filter, index) => {
    const field = usable.find(item => item.key === filter.key) || usable[0];
    const options = (() => {
      try {
        const parsed = field?.options ? JSON.parse(field.options) : null;
        return Array.isArray(parsed?.options) ? parsed.options : [];
      } catch (error) { return []; }
    })();
    const needsValue = filter.op !== 'empty' && filter.op !== 'not_empty';
    return `<div class="sh-filter-row" data-index="${index}">
      <select class="sh-select" data-filter-key>
        ${usable.map(item => `<option value="${escapeHtml(item.key)}" ${item.key === filter.key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
      </select>
      <select class="sh-select sh-select-sm" data-filter-op>
        ${OPERATORS.map(op => `<option value="${op.value}" ${op.value === filter.op ? 'selected' : ''}>${op.label}</option>`).join('')}
      </select>
      ${needsValue
        ? options.length
          ? `<select class="sh-select" data-filter-value>
               <option value="">（任意）</option>
               ${options.map(option => `<option value="${escapeHtml(option.value)}" ${String(option.value) === String(filter.value) ? 'selected' : ''}>${escapeHtml(option.label)}</option>`).join('')}
             </select>`
          : `<input type="text" class="sh-input sh-input-flat" data-filter-value placeholder="值" value="${escapeHtml(filter.value ?? '')}" />`
        : '<span class="sh-filter-placeholder"></span>'}
      <button type="button" class="sh-icon-btn" data-remove-filter aria-label="删除条件">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-trash"/></svg>
      </button>
    </div>`;
  }).join('');

  const el = openPopover(anchor, 'sh-filterpanel', `
    <div class="sh-panel-title">筛选记录</div>
    <div class="sh-filter-rows" data-rows>${renderRows()}</div>
    <button type="button" class="sh-add-option" data-add-filter>＋ 添加条件</button>
    <div class="sh-panel-foot">
      <button type="button" class="sh-btn" data-clear>清空</button>
      <button type="button" class="sh-btn is-primary" data-apply>应用</button>
    </div>`);
  if (!el) return;

  const rowsHost = el.querySelector('[data-rows]');
  const repaint = () => { rowsHost.innerHTML = renderRows(); };

  el.addEventListener('change', event => {
    const row = event.target.closest('[data-index]');
    if (!row) return;
    const index = Number(row.dataset.index);
    if (!draft[index]) return;
    if (event.target.matches('[data-filter-key]')) {
      // 换了字段，值控件（文本框 / 选项下拉）必须跟着换：
      // 以前只改 key 不重绘，值还停在上一列的选项上，筛出来永远是空。
      draft[index].key = event.target.value;
      draft[index].value = '';
      repaint();
      el.querySelectorAll('[data-filter-key]')[index]?.focus();
      return;
    }
    if (event.target.matches('[data-filter-op]')) { draft[index].op = event.target.value; repaint(); }
    if (event.target.matches('[data-filter-value]')) draft[index].value = event.target.value;
  });

  el.addEventListener('input', event => {
    const row = event.target.closest('[data-index]');
    if (!row || !event.target.matches('[data-filter-value]')) return;
    const index = Number(row.dataset.index);
    if (draft[index]) draft[index].value = event.target.value;
  });

  el.addEventListener('click', event => {
    if (event.target.closest('[data-add-filter]')) {
      draft.push({ key: usable[0]?.key, op: 'contains', value: '' });
      repaint();
      return;
    }
    const removeBtn = event.target.closest('[data-remove-filter]');
    if (removeBtn) {
      const index = Number(removeBtn.closest('[data-index]')?.dataset.index);
      draft.splice(index, 1);
      repaint();
      return;
    }
    if (event.target.closest('[data-clear]')) {
      onApply?.([]);
      closeAllPanels();
      return;
    }
    if (event.target.closest('[data-apply]')) {
      onApply?.(draft.filter(item => item.key));
      closeAllPanels();
    }
  });
}

export function openSortPanel(anchor, { fields, sorts, onApply }) {
  const usable = fields.filter(field => Number(field.visible) !== 0);
  const current = sorts[0] || { key: '', dir: 'asc' };

  const el = openPopover(anchor, 'sh-sortpanel', `
    <div class="sh-panel-title">排序</div>
    <div class="sh-sort-row">
      <select class="sh-select" data-sort-key>
        <option value="">不排序（按创建顺序）</option>
        ${usable.map(field => `<option value="${escapeHtml(field.key)}" ${field.key === current.key ? 'selected' : ''}>${escapeHtml(field.label)}</option>`).join('')}
      </select>
      <select class="sh-select sh-select-sm" data-sort-dir>
        <option value="asc" ${current.dir === 'asc' ? 'selected' : ''}>升序</option>
        <option value="desc" ${current.dir === 'desc' ? 'selected' : ''}>降序</option>
      </select>
    </div>
    <div class="sh-panel-foot">
      <button type="button" class="sh-btn" data-clear>清除排序</button>
      <button type="button" class="sh-btn is-primary" data-apply>应用</button>
    </div>`);
  if (!el) return;

  const keySelect = el.querySelector('[data-sort-key]');
  const dirSelect = el.querySelector('[data-sort-dir]');

  el.addEventListener('click', event => {
    if (event.target.closest('[data-clear]')) {
      onApply?.([]);
      closeAllPanels();
      return;
    }
    if (event.target.closest('[data-apply]')) {
      const key = keySelect.value;
      onApply?.(key ? [{ key, dir: dirSelect.value }] : []);
      closeAllPanels();
    }
  });
}

// ==========================================
// 图片大图预览
// ==========================================

// 单元格里再大也只有几十像素，看不清图上的字。
// 点缩略图铺满屏幕看原图，支持放大 / 缩小 / 拖动，Esc 或点空白处关掉。
//
// 结构（2026-12-08 改）：箭头从 stage 里搬出来，变成 .sh-lightbox 的直接子元素。
// 上一版为了修 14px 偏移把箭头塞进「图片自己的盒子」，代价是箭头永远贴着图片边缘：
// 图一宽就跑到图中间，图一小就挤在一起。现在箭头绝对定位在视口两侧（CSS 里 22px），
// 而 .sh-lightbox-stage 反过来撑成一个固定尺寸的「取景框」—— 图片在框里缩放、平移，
// 框的大小与图片尺寸无关，所以箭头位置也不再受图影响。
const LB_ZOOM_MIN = 1;   // 1 = 适应窗口
const LB_ZOOM_MAX = 8;

export function openImagePreview(src, name = '', gallery = null, handlers = {}) {
  // 一格附件里可能混着图片和文件，灯箱必须**一个一个走**，不能只翻图片：
  // 用户点开第一张图，往右切三下就该看到第 4 个附件是什么，哪怕它是 .docx。
  const fileName = path => String(path || '').split(/[\\/]/).pop() || '附件';
  const toItem = item => {
    if (!item || typeof item !== 'object') return null;
    if (item.kind === 'file') {
      if (!item.path) return null;
      return { kind: 'file', path: String(item.path), name: item.name || fileName(item.path) };
    }
    const url = item.src || (item.path ? convertSrc(item.path) : '');
    return url ? { kind: 'image', src: url, path: item.path || '', name: item.name || '' } : null;
  };
  const source = Array.isArray(gallery) && gallery.length ? gallery : [{ src, name }];
  const items = source.map(toItem).filter(Boolean);
  if (!items.length) return null;
  // 起点按 src 找，找不到再按名字找，都没有就从头开始（右键「查看大图」常常给的是别的格子）
  let index = Math.max(0, items.findIndex(item => (src && item.src === src) || (name && item.name === name)));

  const first = items[index];
  const wrap = document.createElement('div');
  wrap.className = 'sh-lightbox';
  wrap.innerHTML = `
    <figure class="sh-lightbox-figure">
      <div class="sh-lightbox-stage">
        <img class="sh-lightbox-img" src="${escapeHtml(first.kind === 'file' ? '' : first.src)}" alt="${escapeHtml(first.name || '')}" draggable="false" />
        <div class="sh-lightbox-file" hidden>
          <svg class="wr-icon" aria-hidden="true"><use href="#ic-type-attachment"/></svg>
          <div class="sh-lightbox-file-name"></div>
          <div class="sh-lightbox-file-hint">单击用默认应用打开 · 右键更多</div>
        </div>
      </div>
      <figcaption class="sh-lightbox-cap"></figcaption>
    </figure>
    ${items.length > 1 ? `
      <button type="button" class="sh-lightbox-nav is-prev" data-nav="-1" aria-label="上一个">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-chevron-right"/></svg>
      </button>
      <button type="button" class="sh-lightbox-nav is-next" data-nav="1" aria-label="下一个">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-chevron-right"/></svg>
      </button>` : ''}
    <div class="sh-lightbox-tools" role="group" aria-label="缩放">
      <button type="button" class="sh-lb-btn" data-zoom="out" aria-label="缩小" title="缩小（-）">−</button>
      <span class="sh-lightbox-zoom" aria-live="off">100%</span>
      <button type="button" class="sh-lb-btn" data-zoom="in" aria-label="放大" title="放大（+）">+</button>
      <span class="sh-lightbox-tools-sep" aria-hidden="true"></span>
      <button type="button" class="sh-lb-btn is-text" data-zoom="fit" title="适应窗口（0）">适应</button>
      <button type="button" class="sh-lb-btn is-text" data-zoom="actual" title="原始像素（1）">1:1</button>
    </div>
    <button type="button" class="sh-lightbox-close" aria-label="关闭">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-close"/></svg>
    </button>`;
  document.body.appendChild(wrap);
  // 强制一次布局让 opacity:0 落定，再挂 is-on —— 过渡照样从 0 渐变到 1，
  // 但不依赖 rAF。窗口在后台 / 无头环境里 rAF 会被节流到几秒，只靠它进场会「打不开」。
  void wrap.offsetWidth;
  wrap.classList.add('is-on');

  const stage = wrap.querySelector('.sh-lightbox-stage');
  const img = wrap.querySelector('.sh-lightbox-img');
  const fileCard = wrap.querySelector('.sh-lightbox-file');
  const fileNameEl = wrap.querySelector('.sh-lightbox-file-name');
  const cap = wrap.querySelector('.sh-lightbox-cap');
  const zoomText = wrap.querySelector('.sh-lightbox-zoom');

  // ---- 缩放状态：scale 相对「适应窗口」，平移量单位是屏幕像素 ----
  let scale = 1;
  let panX = 0;
  let panY = 0;
  let drag = null;
  let suppressClick = false; // 拖动结束那一下的 click 不算「点击」

  const isFilePage = () => items[index]?.kind === 'file';

  const stageBox = () => {
    const r = stage.getBoundingClientRect();
    return { w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  };

  // 边界：图比取景框大才允许平移，最多移到边贴边
  const clampPan = () => {
    const box = stageBox();
    const maxX = Math.max(0, (img.offsetWidth * scale - box.w) / 2);
    const maxY = Math.max(0, (img.offsetHeight * scale - box.h) / 2);
    panX = Math.min(maxX, Math.max(-maxX, panX));
    panY = Math.min(maxY, Math.max(-maxY, panY));
  };

  const applyZoom = () => {
    img.style.transform = `translate3d(${panX.toFixed(2)}px, ${panY.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
    if (zoomText) zoomText.textContent = `${Math.round(scale * 100)}%`;
    wrap.classList.toggle('is-zoomed', scale > 1.0005);
  };

  const resetZoom = () => { scale = 1; panX = 0; panY = 0; applyZoom(); };

  // 以 anchor（默认取景框中心）为不动点缩放：光标/按钮下的那一点在屏幕上不动
  const zoomTo = (next, anchorX, anchorY) => {
    const target = Math.min(LB_ZOOM_MAX, Math.max(LB_ZOOM_MIN, next));
    if (Math.abs(target - scale) < 1e-4) return;
    const box = stageBox();
    const ax = (Number.isFinite(anchorX) ? anchorX : box.cx) - box.cx;
    const ay = (Number.isFinite(anchorY) ? anchorY : box.cy) - box.cy;
    const k = target / scale;
    panX = (1 - k) * ax + k * panX;
    panY = (1 - k) * ay + k * panY;
    scale = target;
    if (scale <= LB_ZOOM_MIN + 1e-4) { scale = LB_ZOOM_MIN; panX = 0; panY = 0; }
    else clampPan();
    applyZoom();
  };

  // 原始像素：把「布局尺寸 → 原生像素」的比值当成一次缩放
  const zoomActual = () => {
    if (isFilePage()) return;
    const natural = img.naturalWidth || 0;
    const layout = img.offsetWidth || 0;
    if (!natural || !layout) return;
    const box = stageBox();
    zoomTo(natural / layout, box.cx, box.cy);
  };

  const paint = () => {
    const item = items[index];
    const file = item.kind === 'file';
    wrap.classList.toggle('is-file', file);
    if (file) {
      // 清掉 src 而不是留着上一张：留着会有一次「旧图闪一下再消失」
      img.hidden = true;
      img.removeAttribute('src');
      img.alt = '';
      fileNameEl.textContent = item.name || '附件';
      fileCard.hidden = false;
    } else {
      fileCard.hidden = true;
      img.hidden = false;
      img.src = item.src;
      img.alt = item.name || '';
    }
    cap.textContent = items.length > 1
      ? `${item.name || (file ? '附件' : '图片')}　${index + 1} / ${items.length}`
      : (item.name || '');
    resetZoom(); // 换图必须回到「适应」，否则下一张会带着上一张的缩放
  };
  paint(); // 首屏必须显式画一次：模板里的 src / 图注只是「看起来对」，文件页还得切掉 img

  const step = delta => {
    if (items.length < 2) return;
    index = (index + delta + items.length) % items.length;
    paint();
  };

  const close = () => {
    wrap.classList.remove('is-on');
    document.removeEventListener('keydown', onKey, true);
    ro?.disconnect();
    setTimeout(() => wrap.remove(), 160);
  };

  // 「打开这个文件」只有这一个入口：单击、双击都进来，400ms 内只放行一次 ——
  // 否则双击会触发两次 click + 一次 dblclick，一口气开三个 Word。
  let lastOpenAt = 0;
  const openFileItem = item => {
    if (!item || item.kind !== 'file') return;
    const now = Date.now();
    if (now - lastOpenAt < 400) return;
    lastOpenAt = now;
    handlers.openFile?.(item);
  };

  // 右键删除后灯箱里这一项要立刻消失：交给菜单的 `remove` 回调走这里
  const dropCurrent = () => {
    if (items.length <= 1) { close(); return; }
    items.splice(index, 1);
    if (index >= items.length) index = 0;
    paint();
  };

  const onKey = event => {
    if (event.key === 'Escape') { event.stopPropagation(); close(); return; }
    if (event.key === 'ArrowLeft') { event.preventDefault(); event.stopPropagation(); step(-1); return; }
    if (event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); step(1); return; }
    if (isFilePage()) return; // 文件页没有缩放，别把 +/-/0/1 吃掉（用户可能在别的控件里打字）
    if (event.key === '+' || event.key === '=') { event.preventDefault(); event.stopPropagation(); zoomTo(scale * 1.25); return; }
    if (event.key === '-' || event.key === '_') { event.preventDefault(); event.stopPropagation(); zoomTo(scale / 1.25); return; }
    if (event.key === '0') { event.preventDefault(); event.stopPropagation(); resetZoom(); return; }
    if (event.key === '1') { event.preventDefault(); event.stopPropagation(); zoomActual(); }
  };

  // 滚轮缩放（含触控板捏合，WebView2 会带 ctrlKey）：必须以光标为不动点，
  // 否则放大后想看的那块细节会跑出取景框。
  stage.addEventListener('wheel', event => {
    if (isFilePage()) return;
    event.preventDefault();
    zoomTo(scale * (event.deltaY < 0 ? 1.15 : 1 / 1.15), event.clientX, event.clientY);
  }, { passive: false });

  stage.addEventListener('pointerdown', event => {
    suppressClick = false;
    if (event.button !== 0 || scale <= 1.0005 || isFilePage()) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, px: panX, py: panY, moved: 0 };
    try { stage.setPointerCapture(event.pointerId); } catch { /* 合成事件没有真实 pointerId，忽略 */ }
    wrap.classList.add('is-panning');
  });
  stage.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.moved = Math.max(drag.moved, Math.abs(dx), Math.abs(dy));
    panX = drag.px + dx;
    panY = drag.py + dy;
    clampPan();
    applyZoom();
  });
  const endDrag = event => {
    if (!drag) return;
    if (drag.moved > 4) suppressClick = true;
    drag = null;
    wrap.classList.remove('is-panning');
    try { stage.releasePointerCapture(event.pointerId); } catch { /* 同上 */ }
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);

  // 窗口/取景框尺寸变了要重新夹一次平移量，不然图会被留在框外
  const ro = new ResizeObserver(() => { clampPan(); applyZoom(); });
  ro.observe(stage);

  // 所有「点到了谁」的判断都走 composedPath，不用 event.target.closest：
  // 箭头里是 <svg><use href="#ic-chevron-right">，<use> 在 Chromium 里是**影子树**，
  // 命中内部节点时 target 是影子里那个元素，closest 跨不出影子边界 → 返回 null
  // → 落到后面的「点空白就关」。真机（WebView2）上就表现为「点左右箭头没反应」。
  // composedPath 是从 target 一路到 window 的完整链路，穿过影子树，稳。
  const within = (path, selector) => path.some(node => node.nodeType === 1 && typeof node.matches === 'function' && node.matches(selector));

  wrap.addEventListener('click', event => {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
    const nav = path.find(node => node.nodeType === 1 && typeof node.matches === 'function' && node.matches('[data-nav]'));
    if (nav) {
      event.stopPropagation();
      step(Number(nav.dataset.nav));
      return;
    }
    const zoomBtn = path.find(node => node.nodeType === 1 && typeof node.matches === 'function' && node.matches('[data-zoom]'));
    if (zoomBtn) {
      event.stopPropagation();
      const act = zoomBtn.dataset.zoom;
      if (act === 'in') zoomTo(scale * 1.25);
      else if (act === 'out') zoomTo(scale / 1.25);
      else if (act === 'actual') zoomActual();
      else resetZoom();
      return;
    }
    if (within(path, '.sh-lightbox-close')) { close(); return; }
    if (within(path, '.sh-lightbox-tools')) return;
    // 文件卡片是「内容」，不是背景：点它不退出。
    // 而且**单击就等于打开** —— 一张大卡片摆在那儿，左键点上去什么都不发生，
    // 用户只会认为「这个界面点不动」（Sir 报的就是这个）。双击走同一个入口，靠时间窗去重。
    if (within(path, '.sh-lightbox-file')) { openFileItem(items[index]); return; }
    if (suppressClick) { suppressClick = false; return; }
    // 放大态下「点图片」不关（那一下是留给拖拽的），但点图片外的空白照关；
    // 适应态保持「点哪都能退出」的老手感。
    if (scale > 1.0005 && event.target === img) return;
    close();
  });

  // 文件页：双击也用默认应用打开（单击已经打开过，时间窗里再来的不重复开）
  wrap.addEventListener('dblclick', event => {
    const dblPath = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
    if (!within(dblPath, '.sh-lightbox-file')) return;
    event.preventDefault();
    openFileItem(items[index]);
  });

  // 右键：图片和文件都出菜单，动作由调用方决定（它才知道这一格属于哪条记录）
  wrap.addEventListener('contextmenu', event => {
    const item = items[index];
    const ctxPath = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
    const onContent = ctxPath.includes(img) || within(ctxPath, '.sh-lightbox-file');
    if (!item || !onContent) return;
    event.preventDefault();
    event.stopPropagation();
    handlers.menu?.(item, { x: event.clientX, y: event.clientY, remove: dropCurrent });
  });

  document.addEventListener('keydown', onKey, true);
  img.addEventListener('load', () => { if (scale > 1.0005) { clampPan(); applyZoom(); } });
  return close;
}

// ==========================================
// 记录详情抽屉已迁出本文件
// ==========================================
// 抽屉本体在 rowDrawer.js（T04 把「表格行详情」和「记录阅读器」合成一套）。
// ★ 本文件禁止引用抽屉模块（rowDrawer）：ESM 循环引用会让本文件的 openDrawer
// 在 TDZ 里被求值，表现为「抽屉偶发打不开，刷新后又好了」。依赖方向只能是
// 抽屉 → 本文件（浮层基座），不能反过来。
// 这里原来那个「表格行详情」函数已删除，调用方（sheetPage.js）直接从抽屉模块取。

// 跳转栈的「关掉这一层」= 面板基座的 closeAllPanels。
// 放在文件尾：此时函数声明都已就位，模块求值顺序上不会有 TDZ 问题。
setNavCloser(closeAllPanels);

