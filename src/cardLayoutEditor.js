// 卡片布局编辑器（全屏）。
//
// 为什么单独一页：
//   抽屉最宽 720px，三栏（字段池 / 预览 / 属性）一挤每栏都不可用；拖块也需要横向空间。
//   编辑器自己带草稿层：所有改动只落在内存，点「应用」才写库、关掉抽屉才看得见结果。
//
// 交互三件（够用且不花哨）：
//   ① 点选 / 拖动 —— 预览里点一块选中、拖到别的分组；字段池里拖进来 = 加入卡片。
//   ② 右栏调参 —— 宽度（分组列数的几分之几）、字号、标签位置、加粗。
//   ③ 分组本身 —— 改名、1/2/3 列、默认收起、删除（字段不丢，落到「其他」）。
//
// 预览用的是**同一个** renderCardHtml（preview 模式只去掉编辑属性）——
// 编辑器看到的和抽屉里画出来的不会是两套版式。

import { escapeHtml } from './htmlUtils.js';
import {
  defaultCardLayout,
  normalizeCardLayout,
  renderCardHtml,
  pickNameKey,
  findBlock,
  CARD_SIZE_MIN,
  CARD_SIZE_MAX,
  CARD_SIZE_PRESETS,
  LABEL_MODES,
  LABEL_MODE_LABELS,
  MAX_COLS,
} from './cardLayout.js';
import { FIELD_TYPE_LABELS } from './fieldTypes.js';

const clone = value => {
  try {
    return structuredClone(value);
  } catch (error) {
    return JSON.parse(JSON.stringify(value));
  }
};

const TYPE_LABELS = FIELD_TYPE_LABELS || {};

let session = null;

/**
 * 打开编辑器。
 * @param {object} opts
 * @param {object[]} opts.fields 可见字段
 * @param {object} opts.row 预览用行（当前这条记录）
 * @param {object} opts.layout 当前布局（会 clone 成草稿）
 * @param {string} opts.nameKey 命名列
 * @param {string} [opts.tableLabel] 表名（副标题）
 * @param {(layout:object)=>Promise<void>|void} opts.onApply 应用回调
 */
export function openCardLayoutEditor(opts = {}) {
  closeCardLayoutEditor();

  const fields = Array.isArray(opts.fields) ? opts.fields.filter(field => field && field.key) : [];
  const nameKey = String(opts.nameKey ?? '').trim() || pickNameKey(fields);
  const draft = normalizeCardLayout(clone(opts.layout || defaultCardLayout(fields, { nameKey })), fields);

  const s = {
    fields,
    byKey: new Map(fields.map(field => [field.key, field])),
    row: opts.row || null,
    nameKey,
    tableLabel: String(opts.tableLabel ?? '').trim(),
    onApply: opts.onApply,
    draft,
    sel: { type: 'block', key: nameKey },
    history: [],
    future: [],
    dirty: false,
    el: null,
    onKey: null,
  };
  session = s;

  const el = document.createElement('div');
  el.className = 'cle-overlay';
  el.innerHTML = `
    <div class="cle-panel" role="dialog" aria-modal="true" aria-label="卡片布局">
      <header class="cle-head">
        <div class="cle-head-main">
          <h2 class="cle-title">卡片布局</h2>
          <p class="cle-sub">${escapeHtml(s.tableLabel || '这张表')} · 所有记录共用这一套排布</p>
        </div>
        <div class="cle-head-actions">
          <span class="cle-dirty" data-dirty hidden>有未应用的改动</span>
          <button type="button" class="cle-btn" data-act="undo" title="撤销（Ctrl+Z）">撤销</button>
          <button type="button" class="cle-btn" data-act="reset">重置</button>
          <button type="button" class="cle-btn" data-act="cancel">取消</button>
          <button type="button" class="cle-btn is-primary" data-act="apply">应用</button>
        </div>
      </header>
      <div class="cle-body">
        <aside class="cle-pane cle-pane-pool">
          <div class="cle-pane-head">
            <span>字段</span>
            <span class="cle-count" data-count-fields>${fields.length}</span>
          </div>
          <label class="cle-search">
            <svg class="wr-icon" aria-hidden="true"><use href="#ic-search"/></svg>
            <input type="text" data-pool-search placeholder="找字段…" autocomplete="off" />
          </label>
          <div class="cle-pool" data-pool></div>
          <div class="cle-pane-foot">
            <button type="button" class="cle-ghost" data-act="add-section">＋ 新建分组</button>
          </div>
        </aside>
        <main class="cle-pane cle-pane-preview">
          <div class="cle-preview-bar">
            <span class="cle-preview-title">预览</span>
            <span class="cle-preview-note">拖块换位置 · 拖分组内的右边缘改宽度</span>
          </div>
          <div class="cle-canvas">
            <div class="cle-drawer">
              <div class="cle-drawer-head">
                <span class="cle-drawer-kicker">记录详情</span>
                <span class="cle-drawer-title" data-pv-title></span>
              </div>
              <div class="cle-drawer-body">
                <div class="cle-preview-card" data-preview></div>
              </div>
            </div>
          </div>
        </main>
        <aside class="cle-pane cle-pane-inspect">
          <div class="cle-pane-head"><span>属性</span></div>
          <div class="cle-inspect" data-inspect></div>
        </aside>
      </div>
      <footer class="cle-foot">
        <span class="cle-hint">没放进分组的字段会留在最后的「其他」分组里 —— 新加的列也不会消失。</span>
        <span class="cle-hint cle-hint-key">Enter 应用 · Esc 取消</span>
      </footer>
    </div>`;
  document.body.append(el);
  s.el = el;

  el.addEventListener('click', event => onClick(s, event));
  el.addEventListener('input', event => onInput(s, event));
  el.addEventListener('change', event => onInput(s, event));
  el.addEventListener('dragstart', event => onDragStart(s, event));
  el.addEventListener('dragover', event => onDragOver(s, event));
  el.addEventListener('dragleave', event => onDragLeave(s, event));
  el.addEventListener('drop', event => onDrop(s, event));
  el.addEventListener('dragend', () => {
    dragPayload = null;
    clearDropMarks(s);
  });

  s.onKey = event => {
    if (!session || session !== s) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeCardLayoutEditor();
      return;
    }
    if (event.key === 'Enter' && !event.target.closest('input, textarea, select')) {
      event.preventDefault();
      event.stopPropagation();
      void apply(s);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      event.stopPropagation();
      undo(s);
    }
  };
  // 捕获阶段：抽屉的 Esc / Ctrl+Z 都在 document 上，这里必须比它早。
  document.addEventListener('keydown', s.onKey, true);
  // 抽屉的「点外面关掉」是 mousedown 捕获：编辑器在抽屉外面，不拦就会被连坐。
  document.addEventListener('mousedown', stopForDrawer, true);

  renderAll(s);
  el.querySelector('[data-act="cancel"]')?.focus();
  return el;
}

export function closeCardLayoutEditor() {
  if (!session) return;
  const s = session;
  session = null;
  if (s.onKey) document.removeEventListener('keydown', s.onKey, true);
  document.removeEventListener('mousedown', stopForDrawer, true);
  s.el?.remove();
}

export function isCardLayoutEditorOpen() {
  return Boolean(session && session.el && session.el.isConnected);
}

// 抽屉的 onOutside 会把「点编辑器」当成点外面。这个占位监听器只用来抢在它前面
// （同一个目标上的捕获监听按注册顺序触发，编辑器比抽屉晚注册，所以还需要把
//  .cle-overlay 加进 sheetPanels 的白名单 —— 两处一起才稳）。
function stopForDrawer(event) {
  if (event.target.closest?.('.cle-overlay')) event.stopPropagation();
}

// ==========================================
// 渲染
// ==========================================

function renderAll(s) {
  renderPreview(s);
  renderPool(s);
  renderInspector(s);
  const dirty = s.el?.querySelector('[data-dirty]');
  if (dirty) dirty.hidden = !s.dirty;
  const undoBtn = s.el?.querySelector('[data-act="undo"]');
  if (undoBtn) undoBtn.disabled = s.history.length === 0;
}

function previewTitle(s) {
  const values = s.row?.values || {};
  const name = s.byKey.get(s.nameKey);
  const value = name ? String(values[name.key] ?? '').trim() : '';
  if (!s.draft.hideHeaderTitle) return value || '（记录标题）';
  return '（顶部标题已隐藏）';
}

function renderPreview(s) {
  const host = s.el?.querySelector('[data-preview]');
  if (!host) return;
  const titleEl = s.el?.querySelector('[data-pv-title]');
  if (titleEl) {
    titleEl.textContent = s.draft.hideHeaderTitle ? '' : previewTitle(s);
    titleEl.classList.toggle('is-off', s.draft.hideHeaderTitle);
  }
  host.innerHTML = renderCardHtml({
    fields: s.fields,
    row: s.row,
    layout: s.draft,
    nameKey: s.nameKey,
    titleText: previewTitle(s),
    preview: true,
  });

  // 预览块：选中态 + 拖动 + 点击
  host.querySelectorAll('[data-fld]').forEach(node => {
    const key = node.dataset.fld;
    node.draggable = true;
    node.dataset.dragKey = key;
    node.classList.toggle('is-selected', s.sel.type === 'block' && s.sel.key === key);
    if (key === s.nameKey && !s.draft.hideHeaderTitle) node.classList.add('is-titled');
  });
  host.querySelectorAll('[data-sec]').forEach(node => {
    if (s.sel.type === 'section' && s.sel.id === node.dataset.sec) node.classList.add('is-selected');
    const head = node.querySelector('[data-sec-head]');
    if (head) head.dataset.dragSec = node.dataset.sec;
  });

  // 顶部标题被隐藏时，命名列是普通块；否则提示「它画在顶部」
  const titled = host.querySelector('.rd-fld.is-titled');
  if (titled) {
    const badge = document.createElement('span');
    badge.className = 'cle-titled-badge';
    badge.textContent = '画在顶部标题';
    titled.append(badge);
  }
}

function poolItems(s) {
  const placed = new Map();
  for (const section of s.draft.sections || []) {
    for (const block of section.blocks || []) placed.set(block.key, { section, block });
  }
  return s.fields.map(field => {
    const hit = placed.get(field.key);
    return {
      field,
      placed: Boolean(hit),
      hidden: Boolean(hit?.block.hidden),
      section: hit?.section || null,
    };
  });
}

function renderPool(s) {
  const host = s.el?.querySelector('[data-pool]');
  if (!host) return;
  const term = String(s.el?.querySelector('[data-pool-search]')?.value ?? '').trim().toLowerCase();
  const items = poolItems(s).filter(item => !term || String(item.field.label || item.field.key).toLowerCase().includes(term));
  host.innerHTML = items.map(item => {
    // 「在卡片」是默认状态，11 个字段各写一遍纯属噪声；只标异常态（未放置 / 已隐藏）。
    const stateText = item.hidden ? '已隐藏' : item.placed ? '' : '未放置';
    return `
    <div class="cle-pool-item${item.placed && !item.hidden ? ' is-placed' : ''}${item.hidden ? ' is-hidden' : ''}"
         data-pool-key="${escapeHtml(item.field.key)}" draggable="true">
      <span class="cle-pool-grip" aria-hidden="true">⠿</span>
      <span class="cle-pool-name">${escapeHtml(item.field.label || item.field.key)}</span>
      <span class="cle-pool-type">${escapeHtml(TYPE_LABELS[item.field.type] || item.field.type || '文本')}</span>
      ${stateText ? `<span class="cle-pool-state">${stateText}</span>` : ''}
    </div>`;
  }).join('');
  const count = s.el?.querySelector('[data-count-fields]');
  if (count) count.textContent = String(s.fields.length);
}

function renderInspector(s) {
  const host = s.el?.querySelector('[data-inspect]');
  if (!host) return;
  if (s.sel.type === 'section') {
    host.innerHTML = sectionInspectorHtml(s);
    return;
  }
  if (s.sel.type === 'block') {
    const hit = findBlock(s.draft, s.sel.key);
    if (hit) {
      host.innerHTML = blockInspectorHtml(s, hit);
      return;
    }
  }
  host.innerHTML = globalInspectorHtml(s);
}

function globalInspectorHtml(s) {
  return `
    <div class="cle-sec">
      <div class="cle-sec-title">全局</div>
      <label class="cle-switch">
        <input type="checkbox" data-global="hideEmpty" ${s.draft.hideEmpty ? 'checked' : ''} />
        <span>隐藏空字段<span class="cle-note">没填的格子不占位置，点「显示全部字段」可临时展开</span></span>
      </label>
      <label class="cle-switch">
        <input type="checkbox" data-global="hideHeaderTitle" ${s.draft.hideHeaderTitle ? 'checked' : ''} />
        <span>隐藏顶部标题<span class="cle-note">关掉后记录名作为一个普通块参与排版</span></span>
      </label>
    </div>
    <div class="cle-tip">左边点一个字段，或直接在预览里点一块。</div>`;
}

function blockInspectorHtml(s, hit) {
  const { section, block } = hit;
  const field = s.byKey.get(block.key) || { label: block.key, type: 'text' };
  const label = block.name || field.label || block.key;
  const isName = block.key === s.nameKey;
  const sizes = CARD_SIZE_PRESETS;
  return `
    <div class="cle-sec">
      <div class="cle-sec-title">字段</div>
      <div class="cle-field-name">${escapeHtml(label)}
        <span class="cle-field-type">${escapeHtml(TYPE_LABELS[field.type] || field.type || '')}</span>
      </div>
      ${isName && !s.draft.hideHeaderTitle ? '<div class="cle-tip is-warn">这一列画在顶部标题里；要在这里排版，先在下面打开「隐藏顶部标题」。</div>' : ''}
      <div class="cle-row">
        <span class="cle-row-label">字号</span>
        <div class="cle-inline">
          <input type="range" min="${CARD_SIZE_MIN}" max="${CARD_SIZE_MAX}" step="1" value="${block.size}" data-block-size-range />
          <input type="number" min="${CARD_SIZE_MIN}" max="${CARD_SIZE_MAX}" step="1" value="${block.size}" data-block-size />
          <span class="cle-unit">px</span>
        </div>
      </div>
      <div class="cle-presets">
        ${sizes.map(size => `<button type="button" class="cle-chip${block.size === size ? ' is-on' : ''}" data-block-size-set="${size}">${size}</button>`).join('')}
      </div>
      <div class="cle-row">
        <span class="cle-row-label">宽度</span>
        <div class="cle-seg" data-block-span>
          ${Array.from({ length: section.cols }, (_, index) => index + 1)
            .map(span => `<button type="button" class="cle-chip${block.span === span ? ' is-on' : ''}" data-span="${span}">${span === section.cols ? '整行' : (span === 1 && section.cols === 3 ? '1/3' : span === 1 && section.cols === 2 ? '1/2' : `${span}/${section.cols}`)}</button>`)
            .join('')}
        </div>
      </div>
      <div class="cle-row">
        <span class="cle-row-label">标签</span>
        <div class="cle-seg">
          ${LABEL_MODES.map(mode => `<button type="button" class="cle-chip${block.labelMode === mode ? ' is-on' : ''}" data-label-mode="${mode}">${LABEL_MODE_LABELS[mode]}</button>`).join('')}
        </div>
      </div>
      <label class="cle-switch">
        <input type="checkbox" data-block-bold ${block.bold ? 'checked' : ''} />
        <span>加粗<span class="cle-note">给结论级字段用，别整张卡片都加</span></span>
      </label>
    </div>
    <div class="cle-actions">
      <button type="button" class="cle-btn" data-block-move="-1">↑ 上移</button>
      <button type="button" class="cle-btn" data-block-move="1">↓ 下移</button>
    </div>
    <div class="cle-actions">
      <button type="button" class="cle-btn is-danger" data-block-hide>从卡片移除</button>
    </div>
    <div class="cle-tip">当前分组：${escapeHtml(section.title || '未命名分组')} · ${section.cols} 列</div>`;
}

function sectionInspectorHtml(s) {
  const section = (s.draft.sections || []).find(item => item.id === s.sel.id);
  if (!section) return globalInspectorHtml(s);
  return `
    <div class="cle-sec">
      <div class="cle-sec-title">分组</div>
      <div class="cle-row">
        <span class="cle-row-label">名称</span>
        <input type="text" class="cle-input" value="${escapeHtml(section.title)}" data-sec-title placeholder="分组标题" />
      </div>
      <div class="cle-row">
        <span class="cle-row-label">列数</span>
        <div class="cle-seg">
          ${Array.from({ length: MAX_COLS }, (_, index) => index + 1)
            .map(cols => `<button type="button" class="cle-chip${section.cols === cols ? ' is-on' : ''}" data-sec-cols="${cols}">${cols} 列</button>`)
            .join('')}
        </div>
      </div>
      <label class="cle-switch">
        <input type="checkbox" data-sec-collapsed ${section.collapsed ? 'checked' : ''} />
        <span>默认收起<span class="cle-note">打开记录时这一组是折叠的</span></span>
      </label>
    </div>
    <div class="cle-actions">
      <button type="button" class="cle-btn is-danger" data-sec-delete>删除分组</button>
    </div>
    <div class="cle-tip">删除分组不会删字段：里面的字段会移到「其他」分组。</div>`;
}

// ==========================================
// 变更
// ==========================================

function snapshot(s, mergeKey = '') {
  // 同一个 mergeKey 在 700ms 内只记一步：拖字号滑杆不该产出 40 条撤销记录。
  const now = Date.now();
  if (mergeKey && s.lastMerge && s.lastMerge.key === mergeKey && now - s.lastMerge.at < 700) {
    s.lastMerge.at = now;
    return;
  }
  s.lastMerge = mergeKey ? { key: mergeKey, at: now } : null;
  s.history.push(JSON.stringify(s.draft));
  if (s.history.length > 60) s.history.shift();
  s.future.length = 0;
}

function commit(s, mutate, mergeKey = '') {
  snapshot(s, mergeKey);
  mutate(s.draft);
  s.draft = normalizeCardLayout(s.draft, s.fields);
  s.dirty = true;
  renderAll(s);
}

function undo(s) {
  const prev = s.history.pop();
  if (!prev) return;
  s.future.push(JSON.stringify(s.draft));
  s.draft = normalizeCardLayout(JSON.parse(prev), s.fields);
  s.dirty = true;
  s.lastMerge = null;
  renderAll(s);
}

function blockAt(s, key) {
  return findBlock(s.draft, key);
}

function setBlock(s, key, patch, mergeKey = '') {
  commit(s, draft => {
    for (const section of draft.sections) {
      const block = section.blocks.find(item => item.key === key);
      if (!block) continue;
      Object.assign(block, patch);
      if (patch.span != null) block.span = Math.min(block.span, section.cols);
    }
  }, mergeKey);
}

function moveBlock(s, key, targetSecId, index) {
  commit(s, draft => {
    let moving = null;
    let fromSection = null;
    let fromAt = -1;
    for (const section of draft.sections) {
      const at = section.blocks.findIndex(item => item.key === key);
      if (at >= 0) {
        fromSection = section;
        fromAt = at;
        moving = section.blocks.splice(at, 1)[0];
        break;
      }
    }
    if (!moving) return;
    const target = draft.sections.find(section => section.id === targetSecId) || draft.sections[0];
    if (!target) return;
    let at = index == null ? target.blocks.length : Math.max(0, Math.min(index, target.blocks.length));
    // 同一组内向后挪：拿走一项之后，后面的下标整体前移 1。
    if (fromSection === target && fromAt >= 0 && fromAt < at) at -= 1;
    moving.span = Math.min(moving.span, target.cols);
    target.blocks.splice(at, 0, moving);
  });
  s.sel = { type: 'block', key };
}

function hideBlock(s, key) {
  // 「移除」= 标记隐藏，不删块：字段池里还能拖回来，normalize 也不会把它当新字段重加。
  setBlock(s, key, { hidden: true });
  s.sel = { type: 'section', id: blockAt(s, key)?.section.id || s.draft.sections[0]?.id };
  renderAll(s);
}

function addSection(s) {
  commit(s, draft => {
    draft.sections.push({
      id: `s${Date.now().toString(36)}`,
      title: '新分组',
      cols: 3,
      collapsed: false,
      blocks: [],
    });
    s.sel = { type: 'section', id: draft.sections[draft.sections.length - 1].id };
  });
  // 选中态在 commit 里已被 renderAll 画过；这里补一次保证高亮
  renderAll(s);
}

function deleteSection(s, id) {
  commit(s, draft => {
    const at = draft.sections.findIndex(section => section.id === id);
    if (at < 0) return;
    const [removed] = draft.sections.splice(at, 1);
    let other = draft.sections.find(section => section.title === '其他');
    if (!other) {
      other = { id: 'other', title: '其他', cols: 3, collapsed: false, blocks: [] };
      draft.sections.push(other);
    }
    for (const block of removed.blocks) {
      block.span = Math.min(block.span, other.cols);
      other.blocks.push(block);
    }
    s.sel = { type: 'section', id: other.id };
  });
  renderAll(s);
}

async function apply(s) {
  if (!session || session !== s) return;
  const layout = normalizeCardLayout(s.draft, s.fields);
  try {
    await s.onApply?.(layout);
  } catch (error) {
    console.error('[cardLayoutEditor] 应用失败', error);
    return;
  }
  closeCardLayoutEditor();
}

// ==========================================
// 事件
// ==========================================

function onClick(s, event) {
  const target = event.target;

  if (target.closest('[data-act="cancel"]')) return closeCardLayoutEditor();
  if (target.closest('[data-act="apply"]')) {
    void apply(s);
    return;
  }
  if (target.closest('[data-act="undo"]')) {
    undo(s);
    return;
  }
  if (target.closest('[data-act="reset"]')) {
    snapshot(s);
    const fresh = defaultCardLayout(s.fields, { nameKey: s.nameKey });
    fresh.hideHeaderTitle = s.draft.hideHeaderTitle;
    s.draft = normalizeCardLayout(fresh, s.fields);
    s.sel = { type: 'block', key: s.nameKey };
    s.dirty = true;
    s.lastMerge = null;
    renderAll(s);
    return;
  }
  if (target.closest('[data-act="add-section"]')) {
    addSection(s);
    return;
  }

  // 预览：点分组头选分组；点块选块
  const secHead = target.closest('[data-sec-head]');
  if (secHead) {
    s.sel = { type: 'section', id: secHead.closest('[data-sec]')?.dataset.sec };
    renderAll(s);
    return;
  }
  const fld = target.closest('[data-fld]');
  if (fld) {
    s.sel = { type: 'block', key: fld.dataset.fld };
    renderAll(s);
    return;
  }

  // 字段池：点 = 加入 / 选中
  const poolItem = target.closest('[data-pool-key]');
  if (poolItem) {
    const key = poolItem.dataset.poolKey;
    const hit = blockAt(s, key);
    if (!hit) {
      const targetSection = s.draft.sections[s.draft.sections.length - 1];
      if (targetSection) {
        commit(s, draft => {
          const section = draft.sections.find(item => item.id === targetSection.id);
          section.blocks.push({ key, span: 1, size: 13, labelMode: 'above', bold: false, hidden: false });
        });
      }
    } else if (hit.block.hidden) {
      setBlock(s, key, { hidden: false });
    }
    s.sel = { type: 'block', key };
    renderAll(s);
    return;
  }

  // 属性面板
  const sizeSet = target.closest('[data-block-size-set]');
  if (sizeSet && s.sel.type === 'block') {
    setBlock(s, s.sel.key, { size: Number(sizeSet.dataset.blockSizeSet) });
    return;
  }
  const spanBtn = target.closest('[data-span]');
  if (spanBtn && s.sel.type === 'block') {
    setBlock(s, s.sel.key, { span: Number(spanBtn.dataset.span) });
    return;
  }
  const labelBtn = target.closest('[data-label-mode]');
  if (labelBtn && s.sel.type === 'block') {
    setBlock(s, s.sel.key, { labelMode: labelBtn.dataset.labelMode });
    return;
  }
  const moveBtn = target.closest('[data-block-move]');
  if (moveBtn && s.sel.type === 'block') {
    const delta = Number(moveBtn.dataset.blockMove);
    const hit = blockAt(s, s.sel.key);
    if (!hit) return;
    const at = hit.section.blocks.findIndex(block => block.key === s.sel.key);
    const next = at + delta;
    if (next < 0 || next >= hit.section.blocks.length) return;
    commit(s, draft => {
      const section = draft.sections.find(item => item.id === hit.section.id);
      const [block] = section.blocks.splice(at, 1);
      section.blocks.splice(next, 0, block);
    });
    return;
  }
  if (target.closest('[data-block-hide]') && s.sel.type === 'block') {
    hideBlock(s, s.sel.key);
    return;
  }
  if (target.closest('[data-sec-delete]') && s.sel.type === 'section') {
    deleteSection(s, s.sel.id);
    return;
  }
}

function onInput(s, event) {
  const target = event.target;

  const search = target.closest('[data-pool-search]');
  if (search) {
    renderPool(s);
    return;
  }

  const sizeRange = target.closest('[data-block-size-range]');
  if (sizeRange && s.sel.type === 'block') {
    setBlock(s, s.sel.key, { size: Number(sizeRange.value) }, `size:${s.sel.key}`);
    return;
  }

  const sizeNumber = target.closest('[data-block-size]');
  if (sizeNumber && s.sel.type === 'block') {
    const value = Number(sizeNumber.value);
    if (Number.isFinite(value)) {
      setBlock(s, s.sel.key, { size: Math.max(CARD_SIZE_MIN, Math.min(CARD_SIZE_MAX, value)) }, `size:${s.sel.key}`);
    }
    return;
  }

  const bold = target.closest('[data-block-bold]');
  if (bold && s.sel.type === 'block') {
    if (event.type !== 'change') return;
    setBlock(s, s.sel.key, { bold: bold.checked });
    return;
  }

  const seccols = target.closest('[data-sec-cols]');
  if (seccols && s.sel.type === 'section') {
    commit(s, draft => {
      const section = draft.sections.find(item => item.id === s.sel.id);
      if (!section) return;
      section.cols = Number(seccols.dataset.secCols);
      for (const block of section.blocks) block.span = Math.min(block.span, section.cols);
    });
    return;
  }

  const secTitle = target.closest('[data-sec-title]');
  if (secTitle && s.sel.type === 'section') {
    const section = s.draft.sections.find(item => item.id === s.sel.id);
    if (!section) return;
    snapshot(s, `title:${s.sel.id}`);
    section.title = secTitle.value;
    s.dirty = true;
    renderPreview(s);
    return;
  }

  const secCollapsed = target.closest('[data-sec-collapsed]');
  if (secCollapsed && s.sel.type === 'section') {
    if (event.type !== 'change') return;
    setSectionFlag(s, 'collapsed', secCollapsed.checked);
    return;
  }

  const globalToggle = target.closest('[data-global]');
  if (globalToggle) {
    if (event.type !== 'change') return;
    const key = globalToggle.dataset.global;
    commit(s, draft => {
      if (key === 'hideHeaderTitle') {
        draft.hideHeaderTitle = globalToggle.checked;
      } else if (key === 'hideEmpty') {
        draft.hideEmpty = globalToggle.checked;
      }
    });
    return;
  }
}

function setSectionFlag(s, key, value) {
  commit(s, draft => {
    const section = draft.sections.find(item => item.id === s.sel.id);
    if (section) section[key] = value;
  });
}

// ---- 拖动 ----

let dragPayload = null;

function onDragStart(s, event) {
  const blockNode = event.target.closest('[data-drag-key]');
  const poolNode = event.target.closest('[data-pool-key]');
  const source = blockNode || poolNode;
  if (!source) return;
  const key = blockNode ? blockNode.dataset.dragKey : poolNode.dataset.poolKey;
  dragPayload = { key };
  try {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', key);
  } catch (error) {
    // 某些环境不允许写 dataTransfer，不影响内部拖动
  }
  source.classList.add('is-dragging');
}

function onDragOver(s, event) {
  if (!dragPayload) return;
  const sec = event.target.closest('[data-sec]');
  if (!sec) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  clearDropMarks(s);
  sec.classList.add('is-drop');
  const over = event.target.closest('[data-fld]');
  if (over) over.classList.add('is-drop-before');
}

function onDragLeave(s, event) {
  const sec = event.target.closest('[data-sec]');
  if (sec && !sec.contains(event.relatedTarget)) sec.classList.remove('is-drop');
}

function onDrop(s, event) {
  if (!dragPayload) return;
  const sec = event.target.closest('[data-sec]');
  if (!sec) return;
  event.preventDefault();
  const secId = sec.dataset.sec;
  const over = event.target.closest('[data-fld]');
  let index = null;
  if (over) {
    const grid = over.parentElement;
    index = [...grid.querySelectorAll('[data-fld]')].indexOf(over);
  }
  const key = dragPayload.key;
  dragPayload = null;
  clearDropMarks(s);

  const hit = blockAt(s, key);
  if (!hit) {
    commit(s, draft => {
      const section = draft.sections.find(item => item.id === secId);
      if (!section) return;
      const at = index == null ? section.blocks.length : Math.min(index, section.blocks.length);
      section.blocks.splice(at, 0, { key, span: 1, size: 13, labelMode: 'above', bold: false, hidden: false });
    });
  } else {
    moveBlock(s, key, secId, index);
  }
  s.sel = { type: 'block', key };
  renderAll(s);
}

function clearDropMarks(s) {
  s.el?.querySelectorAll('.is-drop, .is-drop-before, .is-dragging').forEach(node => {
    node.classList.remove('is-drop', 'is-drop-before', 'is-dragging');
  });
}
