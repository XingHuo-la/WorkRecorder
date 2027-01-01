// 卡片布局（记录详情）—— 纯模型 + 纯渲染。
//
// 为什么单独一层：
//   旧版把「字段在抽屉里长什么样」拆成 4 个 zone + 3 档 size + 每字段一份 order，
//   三个维度各藏在 field.options.drawer 里，顺序要靠 normalizeLayout 把 order 刷进每一列。
//   结果是「改一次布局 ≈ 全表写一遍」，而且新加的列没有位置可表达（只能塞进网格末尾）。
//   新版是**表级一份 JSON**：分组（section）有序数组，每块自己有 span / 字号 / 标签位置。
//   一份文档一次读写，顺序就是数组顺序 —— 面板看到的和抽屉画出来的天然是同一份数据。
//
// 本模块不碰 IO、不碰 DOM：
//   · 默认布局（没配过也要好看）
//   · 旧配置迁移（drawer.zone/size/order → 分组，零丢失）
//   · 归一化（越界值夹紧、未知字段剔掉、新列兜底落到「其他」）
//   · renderCardHtml（纯字符串，node 里可断言，调试壳可复用）
//
// ⚠️ 值单元格必须保留 `sh-cell` + `data-key`：
//   抽屉的点击委托（rowDrawer#onBodyClick）按这两个找字段，换掉等于把编辑链路切断。

import { escapeHtml } from './htmlUtils.js';
import { renderCell, parseFieldConfig } from './fieldTypes.js';

export const CARD_LAYOUT_VERSION = 1;

// 字号：11–36px。预设只是按钮，真值永远存像素 —— 用户要的是「这里我就要 17px」。
export const CARD_SIZE_MIN = 11;
export const CARD_SIZE_MAX = 36;
export const CARD_SIZE_PRESETS = [12, 13, 14, 16, 20, 24, 28];

export const LABEL_MODES = ['above', 'left', 'hidden'];
export const LABEL_MODE_LABELS = { above: '上方', left: '行内', hidden: '隐藏' };

export const MAX_COLS = 3;

// 「短字段」进概要多列，「长字段」独占整行走详情。—— 只用于**默认布局**，
// 用户改过之后不再按类型干预。
const SHORT_TYPES = new Set(['select', 'multi_select', 'date', 'number', 'checkbox', 'relation']);

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// 分组列数：让最后一排尽量不留豁口，同样空时取列多的（行数少）。
//   7 个 → 2 列（4+3），6 个 → 3 列（3+3），4 个 → 2 列（2+2）。
// 只用于默认布局与迁移；用户改过的布局原样保留。
function bestCols(count) {
  const n = Math.max(0, Math.round(Number(count) || 0));
  if (n <= 1) return 1;
  let best = 2;
  let bestEmpty = Infinity;
  for (let cols = 2; cols <= MAX_COLS; cols += 1) {
    const empty = (cols - (n % cols)) % cols;
    if (empty < bestEmpty || (empty === bestEmpty && cols > best)) {
      best = cols;
      bestEmpty = empty;
    }
  }
  return best;
}

const asList = fields => (Array.isArray(fields) ? fields.filter(field => field && field.key) : []);

/** 表 → settings 键。key 由调用方给（preset / sheet:<id>），空值一律当预置表。 */
export function cardLayoutKey(tableKey) {
  const key = String(tableKey ?? '').trim() || 'preset';
  return `card_layout:${key}`;
}

/** 命名列：显式指定优先，否则第一个 text 字段（与表格首列同一口径）。 */
export function pickNameKey(fields, preferred = '') {
  const list = asList(fields);
  const wanted = String(preferred ?? '').trim();
  if (wanted && list.some(field => field.key === wanted && field.type === 'text')) return wanted;
  const text = list.find(field => field.type === 'text');
  return (text || list[0])?.key || '';
}

export function isEmptyValue(field, value) {
  if (field?.type === 'checkbox') return false; // 未勾选本身是信息
  if (Array.isArray(value)) return value.length === 0;
  if (value == null) return true;
  return String(value).trim() === '';
}

function blockOf(field, patch = {}) {
  return {
    key: field.key,
    span: 1,
    size: SHORT_TYPES.has(field.type) ? 13 : 14,
    labelMode: 'above',
    bold: false,
    hidden: false,
    ...patch,
  };
}

function sectionOf(id, title, cols, blocks) {
  return { id, title, cols: clamp(cols, 1, MAX_COLS), collapsed: false, blocks };
}

/**
 * 默认布局：不要求用户先配一遍。
 *   命名列 → 概要区整行 20px（值在顶部标题里时由渲染层跳过，不会重复）
 *   短字段 → 概要区多列，标签在上方
 *   长字段 → 详情区整行 14px
 */
export function defaultCardLayout(fields, opts = {}) {
  const list = asList(fields);
  const nameKey = pickNameKey(list, opts.nameKey);
  const quick = [];
  const long = [];
  let nameBlock = null;

  for (const field of list) {
    if (field.key === nameKey) {
      nameBlock = blockOf(field, { span: MAX_COLS, size: 20, labelMode: 'hidden', bold: true });
      continue;
    }
    // 文本列不一定长：表格里宽度 ≤ 200px 的那几列（负责人 / 编号 / 版本号）
    // 进概要更合理，否则「负责人」会跟「项目简介」一样独占一整行。
    const width = Number(field.width);
    const shortText = field.type === 'text' && Number.isFinite(width) && width > 0 && width <= 200;
    if (SHORT_TYPES.has(field.type) || shortText) quick.push(blockOf(field, { size: 13, labelMode: 'above' }));
    else long.push(blockOf(field, { size: 14, labelMode: 'above' }));
  }

  const sections = [];
  const quickBlocks = nameBlock ? [nameBlock, ...quick] : quick;
  if (quickBlocks.length) {
    const cols = bestCols(quick.length);
    sections.push(sectionOf('s1', '概要', cols, quickBlocks.map(block => ({ ...block, span: clamp(block.span, 1, cols) }))));
  }
  if (long.length) sections.push(sectionOf('s2', '详情', 1, long.map(block => ({ ...block, span: 1 }))));

  return {
    v: CARD_LAYOUT_VERSION,
    hideEmpty: true,
    hideHeaderTitle: false,
    sections,
  };
}

/**
 * 旧配置迁移：field.options.drawer（zone / size / order / hidden / off / label）→ 分组。
 *
 * 只在**一个字段都没配过**时返回 null（调用方改用默认布局）。
 * 迁移是只读的：旧键留在库里不删，`wrCardLayout=legacy` 回退时还能读回来。
 */
export function layoutFromLegacy(fields, opts = {}) {
  const list = asList(fields);
  let configured = false;
  const items = list.map((field, index) => {
    const config = parseFieldConfig(field);
    const drawer = config.drawer && typeof config.drawer === 'object' ? config.drawer : {};
    if (Object.keys(drawer).length) configured = true;
    const size = drawer.size === 'lg' ? 16 : drawer.size === 'sm' ? 12 : 13;
    return {
      field,
      index,
      zone: drawer.zone === 'title' || drawer.zone === 'head' || drawer.zone === 'body' ? drawer.zone : 'info',
      size,
      order: Number.isFinite(Number(drawer.order)) ? Number(drawer.order) : null,
      hidden: drawer.hidden === true || drawer.off === true,
      name: String(drawer.label ?? '').trim(),
      legacySize: drawer.size,
    };
  });
  if (!configured) return null;

  const sorted = items.slice().sort((a, b) => {
    if (a.order == null && b.order == null) return a.index - b.index;
    if (a.order == null) return 1;
    if (b.order == null) return -1;
    return a.order - b.order || a.index - b.index;
  });

  const take = zone => sorted.filter(item => item.zone === zone);
  const sections = [];

  const titleItems = take('title');
  if (titleItems.length) {
    sections.push(sectionOf('s1', '结论', 1, titleItems.map(item =>
      blockOf(item.field, { span: 1, size: 24, labelMode: 'hidden', bold: true, hidden: item.hidden, name: item.name }))));
  }

  const headItems = take('head');
  const infoItems = take('info');
  // 旧的 info 是两列网格：长文本（说明 / 附件）挤在 1/2 列里会变成三四行。
  // 迁移时按内容长度分流：短字段留在「概要」的多列里，长字段整行进「详情」。
  // 显式设过 lg 的列例外 —— 用户当时就是把它当结论，别降级。
  const quickItems = [];
  const longItems = [];
  for (const item of [...headItems, ...infoItems]) {
    const isLong = item.legacySize !== 'lg' && (item.field.type === 'text' || item.field.type === 'attachment');
    (isLong ? longItems : quickItems).push(item);
  }

  if (quickItems.length) {
    const cols = bestCols(quickItems.filter(item => item.legacySize !== 'lg').length);
    sections.push(sectionOf('s2', '概要', cols, quickItems.map(item => blockOf(item.field, {
      span: item.legacySize === 'lg' ? cols : 1,
      size: item.legacySize === 'lg' ? 16 : item.size,
      labelMode: 'above',
      bold: item.legacySize === 'lg',
      hidden: item.hidden,
      name: item.name,
    }))));
  }

  if (longItems.length) {
    sections.push(sectionOf('s4', '详情', 1, longItems.map(item => blockOf(item.field, {
      span: 1,
      size: Math.max(14, item.size),
      labelMode: 'above',
      hidden: item.hidden,
      name: item.name,
    }))));
  }

  const bodyItems = take('body');
  if (bodyItems.length) {
    sections.push(sectionOf('s3', '内容', 1, bodyItems.map(item =>
      blockOf(item.field, { span: 1, size: 16, labelMode: 'above', hidden: item.hidden, name: item.name }))));
  }

  if (!sections.length) return null;
  return {
    v: CARD_LAYOUT_VERSION,
    hideEmpty: true,
    hideHeaderTitle: false,
    sections,
  };
}

/**
 * 归一化：这是**唯一**把外部 JSON 变成可用布局的入口。
 *
 * 三件事必须做对，否则用户会遇到「明明有这一列，抽屉里却看不见」：
 *   ① span 夹在 1..cols（section 改列数后老数据会越界）；
 *   ② 不认识的 key 剔掉（列删了）；
 *   ③ 布局里没提到的字段补到「其他」—— 新加的列永远有地方落。
 */
export function normalizeCardLayout(raw, fields) {
  const list = asList(fields);
  const byKey = new Map(list.map(field => [field.key, field]));
  const src = raw && typeof raw === 'object' ? raw : {};
  const sections = [];
  const seen = new Set();

  for (const rawSection of Array.isArray(src.sections) ? src.sections : []) {
    if (!rawSection || typeof rawSection !== 'object') continue;
    const cols = clamp(Math.round(Number(rawSection.cols) || 1), 1, MAX_COLS);
    const blocks = [];
    for (const rawBlock of Array.isArray(rawSection.blocks) ? rawSection.blocks : []) {
      const key = String(rawBlock?.key ?? '');
      if (!byKey.has(key) || seen.has(key)) continue;
      seen.add(key);
      blocks.push({
        key,
        span: clamp(Math.round(Number(rawBlock.span) || 1), 1, cols),
        size: clamp(Math.round(Number(rawBlock.size) || 13), CARD_SIZE_MIN, CARD_SIZE_MAX),
        labelMode: LABEL_MODES.includes(rawBlock.labelMode) ? rawBlock.labelMode : 'above',
        bold: rawBlock.bold === true,
        hidden: rawBlock.hidden === true,
        name: String(rawBlock.name ?? '').trim(),
      });
    }
    sections.push({
      id: String(rawSection.id || `s${sections.length + 1}`),
      title: String(rawSection.title ?? '').trim(),
      cols,
      collapsed: rawSection.collapsed === true,
      blocks,
    });
  }

  const missing = list.filter(field => !seen.has(field.key));
  if (missing.length) {
    let other = sections.find(section => section.title === '其他');
    if (!other) {
      other = sectionOf('other', '其他', MAX_COLS, []);
      sections.push(other);
    }
    for (const field of missing) {
      const cols = other.cols;
      other.blocks.push({ ...blockOf(field, { size: 13 }), span: Math.min(1, cols) });
    }
  }

  return {
    v: CARD_LAYOUT_VERSION,
    hideEmpty: src.hideEmpty !== false,
    hideHeaderTitle: src.hideHeaderTitle === true,
    sections,
  };
}

/** JSON 字符串 → 布局；解析失败也返回一份可用的默认布局（绝不把抽屉画空）。 */
export function parseCardLayout(text, fields, opts = {}) {
  if (!text) return layoutFromLegacy(fields, opts) || defaultCardLayout(fields, opts);
  try {
    const raw = typeof text === 'string' ? JSON.parse(text) : text;
    if (!raw || !Array.isArray(raw.sections)) return layoutFromLegacy(fields, opts) || defaultCardLayout(fields, opts);
    return normalizeCardLayout(raw, fields);
  } catch (error) {
    return layoutFromLegacy(fields, opts) || defaultCardLayout(fields, opts);
  }
}

export function serializeCardLayout(layout) {
  return JSON.stringify(layout);
}

/** 布局里所有出现过的字段 key（含隐藏块）—— 判断「这一列排过没有」。 */
export function layoutKeys(layout) {
  const keys = new Set();
  for (const section of layout?.sections || []) {
    for (const block of section.blocks || []) keys.add(block.key);
  }
  return keys;
}

export function findBlock(layout, key) {
  for (const section of layout?.sections || []) {
    const block = (section.blocks || []).find(item => item.key === key);
    if (block) return { section, block };
  }
  return null;
}

function labelOf(field, block) {
  const custom = String(block?.name ?? '').trim();
  return custom || String(field?.label ?? field?.key ?? '');
}

/**
 * 渲染整张卡片。
 *
 * @param {object} opts
 * @param {object[]} opts.fields 可见字段（顺序 = 表格列顺序，兜底排序用）
 * @param {object|null} opts.row 行（含 values）
 * @param {object} opts.layout 归一化后的布局
 * @param {string} [opts.nameKey] 命名列（值已画在顶部标题时不重复画）
 * @param {string} [opts.titleText] 顶部标题文本
 * @param {boolean} [opts.preview] true = 编辑器预览（不带 sh-cell / data-row，不触发编辑）
 * @returns {string} HTML
 */
export function renderCardHtml(opts = {}) {
  const { fields, row, layout, preview = false } = opts;
  const list = asList(fields);
  const byKey = new Map(list.map(field => [field.key, field]));
  const values = row?.values && typeof row.values === 'object' ? row.values : {};
  const notes = opts.notes || null;
  const relationTitles = opts.relationTitles || null;
  const nameKey = String(opts.nameKey ?? '').trim();
  const hideName = nameKey && !layout?.hideHeaderTitle;
  const hideEmpty = layout?.hideEmpty !== false;
  const titleText = String(opts.titleText ?? '').trim();

  const sections = [];
  for (const section of layout?.sections || []) {
    const blocks = [];
    for (const block of section.blocks || []) {
      if (block.hidden) continue;
      const field = byKey.get(block.key);
      if (!field) continue;
      // 命名列的值已经在顶部大标题里；再画一遍就是同一条信息出现两次。
      // （只有当用户打开「隐藏顶部标题」时，它才作为普通块参与排版。）
      if (block.key === nameKey && hideName) continue;
      const value = values[block.key];
      const empty = isEmptyValue(field, value);
      if (empty && hideEmpty) continue;
      blocks.push({ field, block, value, empty });
    }
    if (!blocks.length) continue;
    sections.push({ section, blocks });
  }

  if (!sections.length) {
    const hasFields = list.length > 0;
    if (!hasFields) return '';
    return `<div class="rd-card is-empty">
      <div class="rd-card-empty">这条记录还没填内容${hideEmpty ? '' : '（所有字段都为空）'}</div>
      ${hideEmpty ? '<button type="button" class="rd-card-empty-btn" data-card-show-empty>显示全部字段</button>' : ''}
    </div>`;
  }

  const html = sections.map(({ section, blocks }) => {
    const count = blocks.length;
    const body = blocks.map(({ field, block, value, empty }) => {
      const label = labelOf(field, block);
      const labelMode = block.labelMode || 'above';
      const cellClass = preview ? 'rd-pv-cell' : 'sh-detail-cell sh-cell';
      const attrs = preview
        ? ''
        : ` data-key="${escapeHtml(field.key)}" data-row="${escapeHtml(row?.id ?? '')}" tabindex="-1"`;
      const placeholder = field.type === 'attachment' ? '点击添加附件' : field.type === 'note' ? '点击挂笔记' : field.type === 'relation' ? '点击关联' : '点击填写';
      const cell = renderCell(field, value, {
        solidPill: true,
        placeholder,
        notes,
        relationTitles,
      });
      return `<div class="rd-fld${empty ? ' is-empty' : ''}" data-fld="${escapeHtml(field.key)}"
        data-span="${block.span}" data-label="${labelMode}"${block.size >= 18 ? ' data-big="1"' : ''}
        style="--rd-fs:${block.size}px;${block.bold ? '--rd-fw:600;' : ''}">
        <div class="rd-fld-label" title="${escapeHtml(label)}">${escapeHtml(label)}</div>
        <div class="${cellClass} rd-fld-cell"${attrs}>${cell}</div>
      </div>`;
    }).join('');

    return `<section class="rd-sec${section.collapsed ? ' is-collapsed' : ''}" data-sec="${escapeHtml(section.id)}">
      <header class="rd-sec-head" data-sec-head="${escapeHtml(section.id)}">
        <span class="rd-sec-title">${escapeHtml(section.title || '未命名分组')}</span>
        <span class="rd-sec-count">${count}</span>
        <svg class="rd-sec-caret wr-icon" aria-hidden="true"><use href="#ic-chevron-right"/></svg>
      </header>
      <div class="rd-sec-grid" style="--rd-cols:${section.cols}">${body}</div>
    </section>`;
  }).join('');

  return `<div class="rd-card">${html}</div>`;
}

// 预览用的标题文本：布局里命名列被跳过时，编辑器需要知道「它画在顶部」。
export function nameHiddenByTitle(layout, nameKey) {
  if (!nameKey) return false;
  if (layout?.hideHeaderTitle) return false;
  const found = findBlock(layout, nameKey);
  return Boolean(found && !found.block.hidden);
}
