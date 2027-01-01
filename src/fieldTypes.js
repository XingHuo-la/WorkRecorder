// 表格视图的「字段类型系统」。
//
// 每个字段类型提供两类能力：
//   renderCell     —— 只读渲染（表格单元格）
//   openCellEditor —— 就地编辑（点击单元格叠加编辑器，提交落库由调用方负责）
//
// 本模块零顶层依赖（只引 htmlUtils），可被 tablePage.js 与调试壳（ui-review.html）
// 复用；数据读写全部走调用方注入的 actions，模块自身不触碰 Tauri / 数据库。

import { escapeHtml } from './htmlUtils.js';
import { placeDropdown } from './dropdownPlace.js';
import { renderRelationCell, openRelationPicker, relationConfig } from './relationField.js';
import { unmatchedTokens } from './fieldCheck.js';
import { fieldPrecisionOf, shortDateText } from './dateValue.js';

// ==========================================
// 常量与工具
// ==========================================

// 类型展示顺序（列头菜单的「字段类型」面板按此排列，对齐设计稿③）
// relation 放最后：它是「指向别的表」的列，与前面那些「本表内的值」不是一类。
export const FIELD_TYPE_ORDER = ['text', 'number', 'select', 'multi_select', 'date', 'checkbox', 'attachment', 'note', 'relation'];

export const FIELD_TYPE_LABELS = {
  text: '文本',
  number: '数字',
  select: '单选',
  multi_select: '多选',
  date: '日期',
  checkbox: '复选框',
  attachment: '图片 / 附件',
  note: '笔记',
  relation: '关联记录',
};

const TYPE_ICON_IDS = {
  text: 'ic-type-text',
  number: 'ic-type-number',
  select: 'ic-type-select',
  multi_select: 'ic-type-multi',
  date: 'ic-type-date',
  checkbox: 'ic-type-checkbox',
  attachment: 'ic-type-attachment',
  note: 'ic-notebook',
  relation: 'ic-connector',
};

// 选项没有存储自定义色（第一版），按文本 hash 取稳定色：
// 同一选项在任何主题/位置颜色一致，满足「一眼区分」即可。
const OPTION_PALETTE = [
  '#60a5fa', '#4ade80', '#a78bfa', '#facc15',
  '#f472b6', '#22d3ee', '#fb923c', '#94a3b8',
];

export function optionColor(value) {
  const str = String(value ?? '');
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return OPTION_PALETTE[hash % OPTION_PALETTE.length];
}

// 中文输入法正在组词时按回车，是「选词」不是「提交」。
// Chrome/WebView2 会把这类按键报成 keyCode 229 / isComposing=true，
// 不拦掉就会出现「拼音还没选完，编辑器就把半截文字存了并关掉」。
export function isImeKey(event) {
  return event.isComposing === true || event.keyCode === 229;
}

// 带 tone 的选项用主题令牌（跟随主题换色）；无 tone 走 hash 色板。
// v1.2 白板风格：状态 tone 改用粉彩 pill 配色 token（--pill-*，底/字成对，
// 见 themes.json 每套主题的 pill-yellow/-green/-blue 与各自 -ink）。
const TONE_VARS = {
  muted: 'var(--text-muted)',
  doing: 'var(--pill-yellow)',
  done: 'var(--pill-green)',
  inbox: 'var(--pill-blue)',
};

// 粉彩 pill 的底色 token（--pill-*）与配字 token（--pill-*-ink）在 themes.json 里成对存在。
// inline style 只声明 --pill（既有契约不动）；当底色恰好是 pill token 时，
// 顺带把 ink 一起带上，供 styles.css 设计层 10 的 color 优先取用 ——
// 粉彩底上用主题色 color-mix 出来的文字在浅色主题下对比度不够，必须跟 ink。
function pillInkVar(color) {
  if (typeof color !== 'string') return '';
  const match = /^var\(--(pill-[a-z0-9-]+)\)$/.exec(color.trim());
  return match ? `var(--${match[1]}-ink)` : '';
}

// 用户自选色（#rrggbb）上没有现成的 ink token，得自己算一个：深底白字、亮底深字。
//
// 判据是「和白色的对比度够不够 2.6:1」，不够就用深字。
//
// 2.6 是实测调出来的线：
//   必翻深字 —— 绿 #2fbf71 2.38 / 浅蓝 #60a5fa 2.54 / 灰 #94a3b8 2.56，
//                这三个在中性灰底上白字最糊；
//   留白字   —— 粉 #f472b6 2.65 / 中绿 #2ab427 2.70 / 紫 #a78bfa 2.72 /
//                蓝 #3b82f6 3.68 / 红 #e5484d 3.92 / 黑 #1f2937 14.7。
// 再抬到 3.0 会把紫和粉也拉成深字，整张表偏淡；再降到 2.4 就只剩绿一个。
// 早先按「相对亮度 > 0.42」一刀切更糟——0.42 只对应白字约 2.2:1，上面几个全被误判成白字。
//
// 两头都兜得住：白字不足 2.6 时底色亮度必然 > 0.35，此时深字对比度一定 ≥ 6.0。
// 不用 CSS 的 color-contrast()（WebView2 版本不可控）。
const INK_LIGHT = '#ffffff';
const INK_DARK = '#1f2328';
// 白字的最低对比度门槛（见上）。调观感就动这一个数。
const WHITE_INK_MIN_CONTRAST = 2.6;

// WCAG 相对亮度（sRGB 反伽马）。
function luminanceOf(hex) {
  const num = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(num >> 16) & 255, (num >> 8) & 255, num & 255].map(value => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// 与白色（亮度恒为 1）的对比度。
function contrastOnWhite(luminance) {
  return 1.05 / (luminance + 0.05);
}

function readableInk(hex) {
  return contrastOnWhite(luminanceOf(hex)) >= WHITE_INK_MIN_CONTRAST ? INK_LIGHT : INK_DARK;
}

// 把底色与 ink 拼进 inline style。ink 为空串时输出与旧版完全一致。
// solid = 表格语境：底色是用户显式配的 hex，要画成实心色块，
// 所以顺带算一个可读的 ink（见 styles-v5.css 里 .ft-pill.is-solid）。
function pillStyle(color, solid = false) {
  const ink = pillInkVar(color) || (solid && /^#[0-9a-f]{6}$/i.test(color) ? readableInk(color) : '');
  return ink ? `--pill:${color};--pill-ink:${ink}` : `--pill:${color}`;
}

// logs.status 的历史值兼容：老数据 'processed' 显示为「已完成」。
// 仅在「值不在选项库里」时兜底，不做数据迁移。
const LEGACY_SELECT_MAP = { processed: 'done' };

export function renderFieldIcon(type) {
  const id = TYPE_ICON_IDS[type] || TYPE_ICON_IDS.text;
  return `<svg class="wr-icon ft-type-icon" aria-hidden="true"><use href="#${id}"/></svg>`;
}

// field.options 存的是 JSON 字符串（来自 field_def.options）
// 渲染热路径上每个单元格都会问一次候选选项，5000 行 × 几列 = 几万次 JSON.parse。
// 按字段对象 + 原始串缓存解析结果；字段 options 被改写（字符串变了）自动失效。
const fieldConfigCache = new WeakMap();
const EMPTY_FIELD_CONFIG = {};

export function parseFieldConfig(field) {
  if (!field || !field.options) return EMPTY_FIELD_CONFIG;
  if (typeof field.options !== 'string') {
    return field.options && typeof field.options === 'object' ? field.options : EMPTY_FIELD_CONFIG;
  }
  const hit = fieldConfigCache.get(field);
  if (hit && hit.raw === field.options) return hit.value;
  let value = EMPTY_FIELD_CONFIG;
  try {
    const parsed = JSON.parse(field.options);
    if (parsed && typeof parsed === 'object') value = parsed;
  } catch (error) {
    value = EMPTY_FIELD_CONFIG;
  }
  fieldConfigCache.set(field, { raw: field.options, value });
  return value;
}

// 解析字段的候选项列表 → [{ value, label, tone }]
export function resolveOptions(field, ctx) {
  const config = parseFieldConfig(field);
  if (config.source === 'custom') return Array.isArray(config.options) ? config.options : [];
  if (typeof ctx?.getOptions === 'function') return ctx.getOptions(config.source || 'tags') || [];
  return [];
}

// 值 → 选项（渲染 label / tone；未知值兜底显示原值）
export function resolveOption(field, value, ctx) {
  const options = resolveOptions(field, ctx);
  let option = options.find(item => item.value === value);
  if (!option && LEGACY_SELECT_MAP[value] != null) {
    option = options.find(item => item.value === LEGACY_SELECT_MAP[value]);
  }
  return option || { value, label: value == null ? '' : String(value), tone: '' };
}

// 多选值统一成数组：存储用英文逗号分隔（与 logs.sub_tag 现有数据兼容）
export function normalizeMulti(value) {
  if (Array.isArray(value)) return value.filter(Boolean).map(String);
  return String(value ?? '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
}

export function serializeMulti(values) {
  return normalizeMulti(values).join(',');
}

function toAssetUrl(path) {
  try {
    if (window.__TAURI__?.core?.convertFileSrc) return window.__TAURI__.core.convertFileSrc(path);
  } catch (error) { /* 非 Tauri 环境（调试壳）直接回退原路径 */ }
  return path || '';
}

function renderEmpty(actions) {
  return `<span class="ft-cell-empty">${escapeHtml(actions?.placeholder || '—')}</span>`;
}

// ==========================================
// 单元格渲染（只读态）
// ==========================================

function renderPill(label, color, extraClass = '', solid = false) {
  // 颜色会拼进 inline style，必须限定成「十六进制色 / 主题变量」两种形态，
  // 否则一条脏数据就能往 style 里塞任意声明。
  const safe = typeof color === 'string' && /^(#[0-9a-f]{6}|var\(--[a-z0-9-]+\))$/i.test(color)
    ? color
    : optionColor(label);
  const classes = `ft-pill${extraClass ? ` ${extraClass}` : ''}${solid ? ' is-solid' : ''}`;
  return `<span class="${classes}" style="${pillStyle(safe, solid)}">${escapeHtml(label)}</span>`;
}

// 「用户在图表面板里给这个选项配过颜色」——用于区分「用户指定的色」和
// 「按文案 hash 出来的兜底色」。两者在表格里都上色，但只有前者是实心饱和块。
function hasExplicitColor(option) {
  return typeof option?.color === 'string' && /^#[0-9a-f]{6}$/i.test(option.color);
}

function selectColor(option) {
  // 选项自带颜色优先（用户在图表面板里配的），其次是内置 tone，最后按值取稳定色。
  if (option.color) return option.color;
  if (option.tone && TONE_VARS[option.tone]) return TONE_VARS[option.tone];
  return optionColor(option.value ?? option.label);
}

// ctx.solidPill = 「这个值要用彩色标签画」。
// 名字是历史包袱（最早只在表格里用），现在覆盖三处：表格单元格、字段面板预览、
// 记录详情抽屉 —— 同一个值在这几处必须同色，否则用户会以为是两条数据。
// 留空的（卡片、看板、视图列表）仍是安静文字。
function renderSelectCell(field, value, ctx) {
  if (value == null || value === '') return renderEmpty(ctx);
  const option = resolveOption(field, String(value), ctx);
  const colored = ctx?.solidPill === true;

  // 带 tone 的选项（内置状态类字段）默认渲染为「圆点 + 文字」——
  // 但要上色时它也得是一块看得见的颜色：预置表的「状态」走的就是 tone，
  // 全用圆点的话同一张表里「我配了色的列」和「内置状态列」长得像两个产品。
  // 所以上色语境下 tone 交给 pill，底色取主题粉彩（--pill-*），
  // 字色取配对的 -ink —— 深色主题下这对 token 会自动换成半透明底 + 亮字。
  if (option.tone && TONE_VARS[option.tone]) {
    if (colored) return renderPill(option.label, TONE_VARS[option.tone], '', true);
    // 状态 = 圆点（粉彩底色）+ 文字（ink，深浅主题都可读，见设计层 10）
    return `<span class="ft-status" style="${pillStyle(TONE_VARS[option.tone])}"><span class="ft-status-dot"></span>${escapeHtml(option.label)}</span>`;
  }

  // 上色时的三层强弱：用户配的色 → 实心饱和块；没配色的 → hash 稳定色淡底标签。
  // 淡底这一档不能省：预置表的「主分类」来自标签库（tags 表里根本没有颜色列），
  // 全是灰字就等于没有分类信息，v4 之前本来就是靠这层淡色区分的。
  const html = colored
    ? hasExplicitColor(option)
      ? renderPill(option.label, option.color, '', true)
      : renderPill(option.label, selectColor(option), 'is-tinted')
    // 卡片 / 看板 / 视图列表保持 v4 的安静基调，不跟着变彩色。
    : renderPill(option.label, selectColor(option));
  return withMismatchBadge(field, value, ctx, html);
}

/**
 * 值不在选项里 → 给这块内容加个左上角红点。
 *
 * 判断放在渲染层而不是写库时打标记：**「不在选项里」是一个可以当场算出来的事实**，
 * 存一个标记只是把它抄了一遍 —— 抄完还得在别人删了那个选项时同步清掉。
 * 派生出来的好处是老数据天然有角标：把一列从文本改成单选，那一列原来的值立刻全部标出来，
 * 不需要迁移。
 */
function withMismatchBadge(field, value, ctx, html) {
  const bad = unmatchedTokens(field, value, resolveOptions(field, ctx));
  if (!bad.length) return html;
  const hint = bad.length === 1
    ? `「${bad[0]}」不在这一列的选项里，点开可以新建`
    : `${bad.length} 个值不在选项里：${bad.join('、')}`;
  return `<span class="ft-mismatch" title="${escapeHtml(hint)}">${html}<i class="ft-bad" aria-hidden="true">!</i></span>`;
}

function renderMultiSelectCell(field, value, ctx) {
  const values = normalizeMulti(value);
  if (!values.length) return renderEmpty(ctx);
  const colored = ctx?.solidPill === true;
  const html = `<span class="ft-pill-group">${values
    .map(item => {
      const option = resolveOption(field, item, ctx);
      // 多选里混着 tone 选项也要上色，判断与单选同源
      const solid = colored && (hasExplicitColor(option) || Boolean(option.tone && TONE_VARS[option.tone]));
      const extra = solid ? '' : colored ? 'is-tinted' : '';
      return renderPill(option.label, selectColor(option), extra, solid);
    })
    .join('')}</span>`;
  return withMismatchBadge(field, value, ctx, html);
}

// 日期字段的**默认**精度存在字段配置里（precision，老键 dateOnly 读成 day）。
// 注意它只是「空白单元格从哪一档开始」—— 每一格真用什么精度由那个值自己的
// 字符串形状决定（见 dateValue.js），同一个列里三种精度可以共存。
export function fieldDatePrecision(field) {
  return fieldPrecisionOf(field);
}

// 老调用点只关心「是不是只到日」。
export function isDateOnly(field) {
  return fieldPrecisionOf(field) === 'day';
}

function renderDateCell(value, ctx) {
  const str = String(value ?? '').trim();
  if (!str) return renderEmpty(ctx);
  return `<span class="ft-date" title="${escapeHtml(str)}">${escapeHtml(shortDateText(str))}</span>`;
}

function renderCheckboxCell(value, ctx) {
  const checked = value === true || value === 1 || value === '1' || value === 'true';
  return `<span class="ft-checkbox${checked ? ' is-checked' : ''}" role="checkbox" aria-checked="${checked}">${
    checked
      ? '<svg class="wr-icon" aria-hidden="true"><use href="#ic-check"/></svg>'
      : ''
  }</span>`;
}

function baseName(path) {
  const text = String(path || '');
  const cut = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'));
  return cut >= 0 ? text.slice(cut + 1) : text;
}

function renderAttachmentCell(value, ctx) {
  const items = Array.isArray(value) ? value.filter(item => item && item.path) : [];
  // 笔记 = 附件族。真相在 note_record（笔记文件优先），这里只负责画：
  // 把挂着本行的笔记并排画成胶囊，点击开笔记、× 只解绑这一行。
  // 不把笔记路径抄进 attachments 数组 —— 笔记改名/移动一次就会留下死链。
  // 两种键名都收：notes_list 给的是 rel_path，列表映射给的是 relPath。
  const notes = (Array.isArray(ctx?.notes) ? ctx.notes : [])
    .map(item => ({ relPath: String(item?.relPath ?? item?.rel_path ?? ''), title: String(item?.title ?? '') }))
    .filter(item => item.relPath);
  if (!items.length && !notes.length) return renderEmpty(ctx);
  // 有内容的附件格右下角给一个「＋」：点它选来源（剪贴板 / 文件），空格双击也能加
  const addBtn = '<span class="ft-att-add" data-add-att="1" title="添加附件（剪贴板或文件）">＋</span>';

  // 一格只占一个「主位」，谁先加入谁上位（数组顺序就是加入顺序，2026-12-11 Sir 定）：
  //   · 首位是图片 → 按列宽铺开；
  //   · 首位是文件 → 图标 + 文件名胶囊；
  // 后面的在表格里不占地方，只在主位旁记个数「+N」。N 不区分图片和文件 ——
  // 用户要的是「还有几个东西」，不是「还有几张图」。
  //
  // **但 DOM 里要把全部附件画出来**（组内第一项以外打 is-folded）：
  //   · 表格靠 CSS 只留主位（行高就是成本，一格塞 5 张图会把行撑成一面墙）；
  //   · 卡片要把这些折叠项展开（卡片是看详情的地方，藏起来是反的）。
  // 只画一张也能用（灯箱现在从数据取），但卡片就会跟着变成「只显示一张 + N」，
  // 那是 Sir 明确否掉的那种设计。
  const head = items[0];
  const rest = items.length - 1;
  const more = rest > 0
    ? `<span class="ft-att-more" title="还有 ${rest} 个附件，双击查看全部">+${rest}</span>`
    : '';
  let headHtml = '';
  if (head) {
    // 按类型分两组画，但 is-folded 按**全局加入顺序**打 —— 所以表格永远只剩最先加入的那一个
    const images = items.map((item, index) => ({ item, index })).filter(entry => entry.item.kind !== 'file');
    const files = items.map((item, index) => ({ item, index })).filter(entry => entry.item.kind === 'file');
    const headIsFile = head.kind === 'file';
    // +N 必须画在**主位容器内部**：它要靠主位的左上角定位（position:relative），
    // 挂成兄弟节点就会相对整格定位，主位是缩略图时角标会跑到格子左上角去。
    headHtml = [
      headIsFile ? renderFilePart(files, more) : renderImagePart(images, more),
      headIsFile ? renderImagePart(images, '') : renderFilePart(files, ''),
    ].filter(Boolean).join('');
  }
  return `${headHtml}${notes.length ? renderNotePart(notes) : ''}${addBtn}`;
}

/**
 * 附件格的有序列表 → 灯箱条目。
 *
 * 灯箱必须从**数据**构造，不能像以前那样从 DOM 里捞 `img.ft-att-thumb`：
 * 一格只渲染主位之后，后面那些图根本不在 DOM 里，捞出来永远只有一张。
 * @returns {Array<{kind:'image'|'file', src?:string, path?:string, name:string}>}
 */
export function attachmentGallery(row, field) {
  const raw = row?.values?.[field?.key];
  const items = Array.isArray(raw) ? raw.filter(item => item && item.path) : [];
  return items.map(item => {
    const name = item.name || baseName(item.path);
    if (item.kind === 'file') return { kind: 'file', path: item.path, name };
    return { kind: 'image', src: toAssetUrl(item.path), path: item.path, name };
  });
}

// 「笔记」字段专属：值不存在 values 里，格子里显示的是这一行挂着的笔记（读 note_record）。
// 它跟附件列里那截笔记胶囊是同一套 DOM/交互，只是不再借附件列的位置。
function renderNoteCell(field, ctx) {
  const notes = (Array.isArray(ctx?.notes) ? ctx.notes : [])
    .map(item => ({ relPath: String(item?.relPath ?? item?.rel_path ?? ''), title: String(item?.title ?? '') }))
    .filter(item => item.relPath);
  const addBtn = '<span class="ft-note-add" data-note-add="1" title="挂一篇笔记">＋</span>';
  if (!notes.length) return `${renderEmpty(ctx)}${addBtn}`;
  return `${renderNotePart(notes)}${addBtn}`;
}

// 笔记胶囊。data-note-open / data-note-detach 与抽屉笔记区同名 ——
// 抽屉里点的还是同一套处理函数，表格自己接一份。
function renderNotePart(notes) {
  const max = 2;
  const visible = notes.slice(0, max);
  const rest = notes.length - visible.length;
  const chips = visible
    .map(item => `<span class="ft-note-chip" data-note-open="${escapeHtml(item.relPath)}" title="${escapeHtml(item.relPath)}">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-notebook"/></svg>
      <span class="ft-note-name">${escapeHtml(item.title || '')}</span>
      <span class="ft-note-x" data-note-unlink="${escapeHtml(item.relPath)}" title="从这条记录解除">×</span>
    </span>`)
    .join('');
  return `<span class="ft-note-list">${chips}${rest > 0 ? `<span class="ft-note-more">+${rest}</span>` : ''}</span>`;
}

function renderImagePart(entries, more = '') {
  if (!entries.length && !more) return '';
  const imgs = entries.map(({ item, index }) =>
    `<img class="ft-att-thumb${index > 0 ? ' is-folded' : ''}" src="${escapeHtml(toAssetUrl(item.path))}" alt="${escapeHtml(item.name || '附件')}" title="${escapeHtml(item.name || '')}" />`
  ).join('');
  return `<span class="ft-att-group${more ? ' is-multi' : ''}">${imgs}${more}</span>`;
}

// 普通文件只显示「文件名」小胶囊（不暴露长路径），双击弹三个动作：
// 资源管理器定位 / 默认应用打开 / 选择打开方式
function renderFilePart(entries, more = '') {
  if (!entries.length && !more) return '';
  const chips = entries.map(({ item, index }) => {
    const name = item.name || baseName(item.path);
    return `<span class="ft-file-chip${index > 0 ? ' is-folded' : ''}" data-path="${escapeHtml(item.path)}" data-name="${escapeHtml(name)}" title="${escapeHtml(name)}">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-type-attachment"/></svg>
      <span class="ft-file-name">${escapeHtml(name)}</span>
    </span>`;
  }).join('');
  // 主位是文件时，它跟图片一样占这个格子的「头位」，也带 is-multi。
  // 计数角标排在**胶囊前面**而不是压在它上面：文件胶囊只有 22px 高，
  // 叠一个 20px 的角标会把图标和半个文件名盖掉（这是 Sir 当场指出的问题）。
  return `<span class="ft-file-list${more ? ' is-multi' : ''}">${more}${chips}</span>`;
}

function renderTextCell(value, ctx) {
  // 所见即所得：不 trim、不合并空格，用户敲进去什么样就显示什么样
  const str = String(value ?? '');
  if (!str) return renderEmpty(ctx);
  return `<span class="ft-text">${escapeHtml(str)}</span>`;
}

function formatNumber(value) {
  // 不做千分位、不四舍五入：输入 00123 / 1.50 就按原样显示
  if (value == null || value === '') return '';
  return String(value);
}

function renderNumberCell(value, ctx) {
  if (value == null || value === '') return renderEmpty(ctx);
  const text = formatNumber(value);
  if (!text) return renderEmpty(ctx);
  return `<span class="ft-number">${escapeHtml(text)}</span>`;
}

// 统一入口：按字段类型渲染只读单元格内容
export function renderCell(field, value, ctx = {}) {
  switch (field?.type) {
    case 'number': return renderNumberCell(value, ctx);
    case 'select': return renderSelectCell(field, value, ctx);
    case 'multi_select': return renderMultiSelectCell(field, value, ctx);
    case 'date': return renderDateCell(value, ctx);
    case 'checkbox': return renderCheckboxCell(value, ctx);
    case 'attachment': return renderAttachmentCell(value, ctx);
    case 'note': return renderNoteCell(field, ctx);
    // 关联的文案来自别的表，渲染层不查库：宿主把「被引 id → 标题」查好塞进 ctx
    case 'relation': return renderRelationCell(value, ctx);
    case 'text':
    default: return renderTextCell(value, ctx);
  }
}

// ==========================================
// 就地编辑
// ==========================================

function markEditing(cellEl) {
  cellEl.classList.add('ft-cell-editing');
}

function unmarkEditing(cellEl) {
  cellEl.classList.remove('ft-cell-editing');
  // 顺手摘掉「临时放开行高」：所有收尾路径（Esc / 提交 / 换格 / 失焦）都会走到这里，
  // 行高就不会因为某个分支提前 return 而永久停在 auto。静态态自己会 clamp 回设定值。
  cellEl.closest('.sh-row')?.classList.remove('is-live-height');
}

// 编辑器随内容长高的上限。到顶之后不再长，改成「内部滚动 + 光标跟随」——
// 一行长到几千像素没法用。
const EDITOR_MAX_HEIGHT = 600;

// ---- 文本：单行内嵌输入 ----
function openTextEditor(cellEl, field, value, actions) {
  const original = value == null ? '' : String(value);
  markEditing(cellEl);
  // 换行的列用多行输入：单行 input 装不下两三行文字，编辑时只能看到末尾。
  // 抽屉里的格子（.sh-detail-cell）**永远**按多行处理 —— 它在展示态会按列宽
  // 换行成两三行，编辑态若退回单行 input，用户就只能看见最后一行：
  // 截图里的「展示两行、点开变一行」就是这一条造成的。
  const inDrawer = cellEl.classList.contains('sh-detail-cell');
  const multiline = inDrawer || cellEl.classList.contains('is-wrap');
  // 固定行高的行：格子是 height:100%（贴着设定值），编辑时要临时放开，
  // 否则编辑器再高也顶不动行。提交时摘掉这个类，静态态照旧 clamp 回设定高度
  // —— 这就是「双击临时看清全文，提交后弹回去」。
  const rowEl = inDrawer ? null : cellEl.closest('.sh-row');
  // 「静态文字离格子上沿多远」必须在加 is-live-height **之前**量：
  // 那个类会把格子内边距归零，量到的是改完之后的位置（实测 9px 会变成 0）。
  const cellTopNow = cellEl.getBoundingClientRect().top;
  const firstBlock = cellEl.firstElementChild;
  const textTopPad = firstBlock ? Math.max(0, Math.round(firstBlock.getBoundingClientRect().top - cellTopNow)) : 9;
  // 格子「本来有多高」也在这里量：进入编辑后 td 是 auto，而编辑器一挂上去就
  // 按内容撑开（field-sizing:content），再去量 td 拿到的是编辑器自己的高度 ——
  // 会一路正反馈到几千像素，把 600 的封顶绕过去。
  const cellBoxBefore = inDrawer ? 0 : (cellEl.parentElement?.clientHeight || 0);
  // 只在换行列上放开：单行格子的行高本来就不该被撑开
  if (rowEl && multiline) rowEl.classList.add('is-live-height');

  // 抽屉里的字号/行高是被好几层样式叠出来的（.ft-text 13.5/1.55、正文格 15/1.75、
  // 不同 data-size 还会改），写死任何一组都对不上。直接量静态内容那一个块，
  // 把 font-size / line-height / 字距抄给输入框 —— 以后再加样式层也不会跳。
  // 同样必须在清空之前量。
  const staticMetrics = inDrawer && cellEl.firstElementChild
    ? ((style) => ({
      fontSize: style.fontSize,
      lineHeight: style.lineHeight,
      letterSpacing: style.letterSpacing,
      fontFamily: style.fontFamily,
      textIndent: style.textIndent,
    }))(getComputedStyle(cellEl.firstElementChild))
    : null;
  // 关键：把原内容收起来再放输入框。
  // 否则 flex 布局会把 input 排在原文字后面，变成「文字 + 旁边一个小框」。
  const restore = cellEl.innerHTML;
  cellEl.innerHTML = '';
  const input = document.createElement(multiline ? 'textarea' : 'input');
  if (!multiline) input.type = 'text';
  input.className = `ft-inline-input${multiline ? ' is-multiline' : ''}`;
  input.value = original;
  input.spellcheck = false;
  if (staticMetrics) {
    input.style.setProperty('font-size', staticMetrics.fontSize, 'important');
    input.style.setProperty('line-height', staticMetrics.lineHeight, 'important');
    input.style.setProperty('font-family', staticMetrics.fontFamily, 'important');
    if (staticMetrics.letterSpacing && staticMetrics.letterSpacing !== 'normal') {
      input.style.setProperty('letter-spacing', staticMetrics.letterSpacing, 'important');
    }
    if (staticMetrics.textIndent && staticMetrics.textIndent !== '0px') {
      input.style.setProperty('text-indent', staticMetrics.textIndent, 'important');
    }
  }
  cellEl.appendChild(input);

  if (multiline && !inDrawer) {
    // 上内边距 = 静态文字的偏移（见上面 textTopPad）：落点不跳，盒子还跟着内容长
    input.style.setProperty('padding', `${textTopPad}px 12px`, 'important');
  }

  if (multiline) {
    input.rows = 1;
    if (inDrawer) {
      // 抽屉：不在表格里，没有行高要算，照着内容同步撑高就行。
      // 走不了 rAF（后台标签页 / headless 下会被饿死，量出来永远只有一行），
      // 也不能只靠 field-sizing:content（老内核没这个属性）。
      // 读 scrollHeight 会强制一次同步布局，拿到的就是当前内容的真实高度。
      const fit = () => {
        input.style.setProperty('height', 'auto', 'important');
        input.style.setProperty('height', `${input.scrollHeight}px`, 'important');
      };
      input.addEventListener('input', fit);
      fit();
    } else {
      // 表格里：编辑时随内容长高，行跟着长（tr 的 height 在表格里只是下限）。
      // 固定行高的行也走这条路 —— 差别只在 .is-live-height 把格子从 height:100%
      // 放开；提交后编辑器移除、静态态重新 clamp，行自己就弹回设定值。
      //
      // 为什么不赌 field-sizing:content：它只对 textarea 有效、各内核行为还不一致，
      // 而「读了 scrollHeight 就是真实高度」是确定的（代价是一次同步布局）。
      // 之前正因为「浏览器支持 field-sizing 就跳过手动兜底」，而 CSS 里其实
      // 从没写过这条声明，编辑器永远 rows=1 高 —— 用户看到的就是「打一行就看不见」。
      const scroller = cellEl.closest('[data-scroll]');
      // 行往上长会把格子顶出视野：先保底边、再保顶边（Excel 也是这么跟的）
      const keepCellInView = () => {
        if (!scroller || !cellEl.isConnected) return;
        const r = cellEl.getBoundingClientRect();
        const s = scroller.getBoundingClientRect();
        if (r.bottom > s.bottom - 8) scroller.scrollTop += r.bottom - (s.bottom - 8);
        else if (r.top < s.top + 8) scroller.scrollTop -= (s.top + 8) - r.top;
      };
      const grow = () => {
        input.style.setProperty('height', 'auto', 'important');
        const need = input.scrollHeight;
        const capped = Math.min(EDITOR_MAX_HEIGHT, need);
        // 格子比内容高时，框要铺满格子 —— 否则就是 Sir 说的「输入框略小于单元格」：
        // 同一行被附件图片顶高（tr 的 height 只是下限）或行高是设定值时，td 有 130px，
        // 而格子/编辑器只有内容高度 121px，底部空出一条，看着像框没盖住格子。
        // 用进编辑**之前**量的格子高度（cellBoxBefore），不能现量 —— 见上面的注释。
        const floor = Math.max(capped, cellBoxBefore);
        input.style.setProperty('height', `${floor}px`, 'important');
        // 内容比框高（封顶 600 / 或格子就是这么高）：Enter 是提交，输入几乎都在末尾，
        // 贴底就能看见光标
        if (need > floor && input.selectionStart === input.value.length) {
          input.scrollTop = input.scrollHeight;
        }
        keepCellInView();
      };
      input.addEventListener('input', grow);
      grow();
    }
  }

  let settled = false;
  const finish = (save) => {
    if (settled) return;
    settled = true;
    const next = input.value;
    input.remove();
    // unmarkEditing 里顺带摘掉「临时放开行高」的标记，必须在放回原内容之前 ——
    // 否则会有一帧内容已经 clamp、格子却还是 auto。
    unmarkEditing(cellEl);
    // 任何分支都先把原内容放回去，保存成功后由 commit 重新渲染
    cellEl.innerHTML = restore;
    if (save && next !== original) Promise.resolve(actions.commit(next)).catch(() => {});
    else actions.onSettled?.();
  };

  input.addEventListener('keydown', event => {
    if (isImeKey(event)) return;
    // Shift+Enter 在多行模式里换行，其余情况 Enter 直接提交。
    // 抽屉里也是这条规矩（calendar-probe 的「回车提交后编辑器收起」在守着它）——
    // 想改之前先想清楚：抽屉关掉时 textarea 被移除，blur 不一定会触发，
    // 把提交从 Enter 挪走就等于给「改完直接关抽屉」留了一条丢数据的路。
    if (event.key === 'Enter' && !(multiline && event.shiftKey)) { event.preventDefault(); finish(true); }
    else if (event.key === 'Escape') { event.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
  input.focus();
  // 进编辑态一律「光标落在文字末尾」，不 select()。
  // 以前单行走 input.select()、换行列走 setSelectionRange(len,len)，于是同一张网格里
  // 出现了两种表现：基础表双击 → 整格文字反白；自建表双击 → 光标在末尾。
  // 用户看到的就是「两套表格」。而且全选反白配上格子的 2px 描边，很像又冒出一个小框。
  // Excel 双击进编辑也不反白，它只把光标放到点上。
  placeCaretAtEnd(input, original);
}

// 光标落到末尾：text/textarea 都吃 setSelectionRange；多行编辑器内容比可视高度高时，
// 光标在末尾而视图还停在第 1 屏，得手动滚到底才能看见自己正在改哪一句。
function placeCaretAtEnd(input, text) {
  const end = String(text ?? '').length;
  try {
    input.setSelectionRange(end, end);
  } catch (error) {
    // number 等不支持选区操作的控件：退化成不选中，只保证有焦点
  }
  if (input.tagName === 'TEXTAREA' && input.scrollHeight > input.clientHeight) {
    input.scrollTop = input.scrollHeight;
  }
}

// ---- 数字：内嵌输入，只接受数字 ----
function openNumberEditor(cellEl, field, value, actions) {
  const original = value == null || value === '' ? '' : String(value);
  markEditing(cellEl);
  const restore = cellEl.innerHTML;
  cellEl.innerHTML = '';
  const input = document.createElement('input');
  input.type = 'text';
  input.inputMode = 'decimal';
  input.className = 'ft-inline-input ft-number-input';
  input.value = original;
  input.spellcheck = false;
  cellEl.appendChild(input);

  let settled = false;
  const finish = (save) => {
    if (settled) return;
    settled = true;
    const raw = input.value.trim();
    input.remove();
    unmarkEditing(cellEl);
    cellEl.innerHTML = restore;
    if (!save) { actions.onSettled?.(); return; }
    if (raw === '' ) {
      if (original !== '') Promise.resolve(actions.commit('')).catch(() => {});
      else actions.onSettled?.();
      return;
    }
    // 存用户输入的原始字符串（保留 00123 / 1.50 这类写法），只做合法性校验
    const num = Number(raw.replace(/,/g, ''));
    if (!Number.isFinite(num)) { actions.onSettled?.(); return; }
    if (raw !== original) Promise.resolve(actions.commit(raw)).catch(() => {});
    else actions.onSettled?.();
  };

  input.addEventListener('input', () => {
    // 只保留数字、小数点和负号，避免输入法塞进奇怪字符
    const cleaned = input.value.replace(/[^\d.\-]/g, '');
    if (cleaned !== input.value) input.value = cleaned;
  });
  input.addEventListener('keydown', event => {
    if (isImeKey(event)) return;
    if (event.key === 'Enter') { event.preventDefault(); finish(true); }
    else if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    else if (event.key === 'Tab') { finish(true); }
  });
  input.addEventListener('blur', () => finish(true));
  input.focus();
  // 与文本格一致：光标在末尾，不整段选中（数字格全选会被误以为「又要重输」）
  placeCaretAtEnd(input, original);
}

// ---- 日期：统一选择器（调用方注入），没注入时退回 flatpickr ----
function openDateEditor(cellEl, field, value, actions) {
  if (typeof actions.openDatePicker === 'function') {
    markEditing(cellEl);
    actions.openDatePicker(cellEl, field, value, {
      // 传的是「这一列的默认精度」，选择器会先看这一格的值本身，
      // 值里已经有秒就按秒显示，不会被列的默认值截掉。
      precision: fieldDatePrecision(field),
      commit: next => Promise.resolve(actions.commit(next)).catch(() => {}),
      done: () => { unmarkEditing(cellEl); actions.onSettled?.(); },
    });
    return;
  }
  if (!window.flatpickr) return;
  const original = String(value ?? '').trim();
  markEditing(cellEl);
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'ft-inline-input ft-date-input';
  input.value = original;
  cellEl.appendChild(input);

  let settled = false;
  const finish = (save) => {
    if (settled) return;
    settled = true;
    const next = input.value;
    try { picker?.destroy(); } catch (error) { /* 忽略 */ }
    input.remove();
    unmarkEditing(cellEl);
    if (save && next !== original) Promise.resolve(actions.commit(next)).catch(() => {});
    else actions.onSettled?.();
  };

  // 兜底那条路也得认精度：只到日的列不该冒出时间，
  // 带秒的值不该被 'Y-m-d H:i' 截掉（截了就是静默丢数据）。
  const fallbackPrecision = fieldDatePrecision(field);
  const picker = window.flatpickr(input, {
    enableTime: fallbackPrecision !== 'day',
    enableSeconds: fallbackPrecision === 'second',
    time_24hr: true,
    dateFormat:
      fallbackPrecision === 'day' ? 'Y-m-d' : fallbackPrecision === 'second' ? 'Y-m-d H:i:S' : 'Y-m-d H:i',
    minuteIncrement: 5,
    defaultDate: original || null,
    locale: window.flatpickr.l10ns?.zh || 'default',
    onClose: (_dates, valueStr) => {
      if (valueStr) input.value = valueStr;
      finish(true);
    },
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); finish(false); }
  });
  picker.open();
}

// ---- 复选框：点击切换 ----
function openCheckboxEditor(cellEl, field, value, actions) {
  const checked = !(value === true || value === 1 || value === '1' || value === 'true');
  Promise.resolve(actions.commit(checked)).catch(() => {});
}

// ---- 选项下拉面板（单选 / 多选共用，对齐设计稿②）----
function openSelectPanel(cellEl, field, value, actions, { multiple = false } = {}) {
  // 复制一份：面板里「新建选项」会往 options 里 push，不能改到 parseFieldConfig 的缓存。
  const options = [...resolveOptions(field, actions)];
  const searchable = true;

  const panel = document.createElement('div');
  panel.className = 'ft-dropdown';
  panel.innerHTML = `
    ${searchable ? '<div class="ft-dropdown-search"><input type="text" placeholder="搜索或新建选项" spellcheck="false" /></div>' : ''}
    <div class="ft-dropdown-list" role="listbox"></div>
    <button type="button" class="ft-dropdown-create" hidden></button>
  `;
  document.body.appendChild(panel);
  markEditing(cellEl);

  const searchInput = panel.querySelector('.ft-dropdown-search input');
  const listEl = panel.querySelector('.ft-dropdown-list');
  const createBtn = panel.querySelector('.ft-dropdown-create');

  // 定位：先量真实高度，再决定朝下还是朝上。
  // 规则与记录选择器（relationField）共用一份 —— dropdownPlace.js。
  // 以前这里是「96 + 选项数 × 32」估的，估得比实际高就无缘无故上翻。
  const placePanel = () => placeDropdown(panel, cellEl, { minWidth: 200 });

  let selectedValues = multiple ? normalizeMulti(value) : [];
  let singleValue = multiple ? '' : String(value ?? '');
  let keyword = '';
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    panel.remove();
    unmarkEditing(cellEl);
    document.removeEventListener('mousedown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', placePanel);
    actions.onSettled?.();
  };

  const commitMulti = () => {
    const next = serializeMulti(selectedValues);
    Promise.resolve(actions.commit(next)).catch(() => {});
  };

  const selectSingle = nextValue => {
    if (closed) return;
    const next = String(nextValue ?? '');
    if (next !== singleValue) {
      singleValue = next;
      Promise.resolve(actions.commit(next)).catch(() => {});
    }
    close();
  };

  const toggleMulti = nextValue => {
    const target = String(nextValue);
    if (selectedValues.includes(target)) selectedValues = selectedValues.filter(item => item !== target);
    else selectedValues = [...selectedValues, target];
    renderList();
    commitMulti();
  };

  const renderList = () => {
    const filtered = options.filter(item => !keyword || String(item.label).toLowerCase().includes(keyword));
    if (!filtered.length) {
      listEl.innerHTML = options.length
        ? '<div class="ft-dropdown-empty">没有匹配的选项</div>'
        : '<div class="ft-dropdown-empty">这一列还没有选项 —— 输入内容后回车即可新建</div>';
    } else {
      listEl.innerHTML = filtered.map(item => {
        const active = multiple ? selectedValues.includes(String(item.value)) : String(item.value) === singleValue;
        return `<button type="button" class="ft-option${active ? ' is-active' : ''}" data-value="${escapeHtml(item.value)}" role="option" aria-selected="${active}">
          <span class="ft-option-dot" style="--pill:${selectColor(item)}"></span>
          <span class="ft-option-label">${escapeHtml(item.label)}</span>
          ${active ? '<svg class="wr-icon ft-option-check" aria-hidden="true"><use href="#ic-check"/></svg>' : ''}
        </button>`;
      }).join('');
    }
    const trimmed = keyword.trim();
    const exact = options.some(item => String(item.label).toLowerCase() === trimmed.toLowerCase());
    // 只有「输入了内容、且没有完全同名选项」时才有可新建的东西。
    // 以前两个分支都 hidden=false，空输入时也挂着一个「＋ 新建选项」的死按钮。
    if (trimmed && !exact) {
      createBtn.hidden = false;
      createBtn.textContent = `＋ 新建「${trimmed}」`;
    } else {
      createBtn.hidden = true;
      createBtn.textContent = '＋ 新建选项';
    }
    // 内容变了高度就变了（搜索过滤 / 新建按钮出现）——每次都重新量一次再贴回单元格，
    // 否则面板会在打字过程中慢慢盖住单元格，或者朝上的方向算错。
    placePanel();
  };

  listEl.addEventListener('click', event => {
    const optionBtn = event.target.closest('.ft-option');
    if (!optionBtn) return;
    if (multiple) toggleMulti(optionBtn.dataset.value);
    else selectSingle(optionBtn.dataset.value);
  });

  createBtn.addEventListener('click', async () => {
    const label = keyword.trim();
    if (!label) {
      searchInput?.focus();
      return;
    }
    createBtn.disabled = true;
    try {
      const created = await actions.ensureOption(field, label);
      const createdValue = created && created.value != null ? created.value : label;
      if (multiple) {
        // 选项库变了，刷新列表
        options.push({ value: createdValue, label, tone: '' });
        toggleMulti(createdValue);
        keyword = '';
        if (searchInput) searchInput.value = '';
        renderList();
      } else {
        // 单选：新建即选中并关闭
        options.push({ value: createdValue, label, tone: '' });
        selectSingle(createdValue);
      }
    } catch (error) {
      actions.toast?.('新建选项失败');
    } finally {
      createBtn.disabled = false;
    }
  });

  if (searchInput) {
    searchInput.addEventListener('input', () => {
      keyword = searchInput.value.trim().toLowerCase();
      renderList();
    });
    searchInput.addEventListener('keydown', event => {
      if (isImeKey(event)) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        const first = listEl.querySelector('.ft-option');
        if (first) {
          if (multiple) toggleMulti(first.dataset.value);
          else selectSingle(first.dataset.value);
        } else if (keyword.trim()) {
          createBtn.click();
        }
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    });
  }

  const onOutside = event => {
    if (!panel.contains(event.target) && !cellEl.contains(event.target)) close();
  };
  const onKey = event => {
    if (event.key === 'Escape') close();
  };
  document.addEventListener('mousedown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
  // 窗口拉大/缩小后，单元格的视口坐标就变了，面板得跟着贴回去
  window.addEventListener('resize', placePanel);

  // 这一列一个选项都没有、这一格却有值：把当前值填进搜索框，
  // 「＋ 新建「主设备诊断」」立刻就在眼前，回车即成。
  // 不这么做的话，用户看到的是一个空空的下拉 + 「没有匹配的选项」，
  // 明明格子里就写着字，却像是「这一列坏了」。
  const currentText = multiple ? '' : String(value ?? '').trim();
  if (!options.length && currentText && searchInput) {
    keyword = currentText.toLowerCase();
    searchInput.value = currentText;
    searchInput.select();
  }

  renderList();
  searchInput?.focus();
}

// ---- 附件：Phase 3 接入上传，这里先提供入口回调 ----
function openAttachmentEditor(cellEl, field, value, actions) {
  actions.onAttachmentEdit?.(cellEl, field, value);
}

// ==========================================
// 分发入口
// ==========================================

export function openCellEditor(cellEl, field, value, actions) {
  if (!cellEl || cellEl.querySelector('.ft-inline-input, .ft-dropdown')) return;
  if (cellEl.classList.contains('ft-cell-editing')) return;
  switch (field?.type) {
    case 'number': openNumberEditor(cellEl, field, value, actions); break;
    case 'select': openSelectPanel(cellEl, field, value, actions, { multiple: false }); break;
    case 'multi_select': openSelectPanel(cellEl, field, value, actions, { multiple: true }); break;
    case 'date': openDateEditor(cellEl, field, value, actions); break;
    case 'checkbox': openCheckboxEditor(cellEl, field, value, actions); break;
    case 'attachment': openAttachmentEditor(cellEl, field, value, actions); break;
    // 笔记列没有可编辑的「值」：挂/摘走胶囊上的按钮与单元格事件，双击由宿主自己接
    case 'note': break;
    case 'relation': openRelationPicker(cellEl, field, value, actions); break;
    case 'text':
    default: openTextEditor(cellEl, field, value, actions); break;
  }
}
