// 表格的 DOM 渲染层（纯字符串拼装，不含状态）。
//
// 只做三件事：算列宽、拼表头、拼一行。
// 数据、事件、分块加载都由 sheetPage.js 管，这样渲染函数可以被复用
// （调试壳直接拿它渲染演示数据，不用起 Tauri）。

import { escapeHtml } from './htmlUtils.js';
import { renderFieldIcon, renderCell } from './fieldTypes.js';
import { shortDateText } from './dateValue.js';

export const INDEX_WIDTH = 52; // 行号栏，固定
export const ADD_COL_WIDTH = 44; // ＋列的最小宽度：正好放一个 ＋ 按钮
// 单个字段列的下限（与拖拽下限一致）。低于这个宽度连字段名都放不下，
// 与其让用户拖成一条缝，不如挡住 —— Excel 也允许拖到 0，但那边有「双击自适应」兜底。
export const MIN_COL_WIDTH = 64;

export function visibleOf(fields) {
  return fields.filter(field => Number(field.visible) !== 0);
}

/** 一列的像素宽。存的就是像素，不再是「权重」。 */
export function fieldWidth(field) {
  return Math.max(MIN_COL_WIDTH, Math.round(Number(field.width) || 160));
}

/**
 * 表格的最小总宽 = 行号 + 各列 + ＋列最小位。
 * 它不是列宽之和的近似，而是**硬下限**：列多到超过容器时由它触发横向滚动，
 * 而不是把每列压扁到读不懂（2026-12-07 之前用的是 n×130 这个拍出来的经验值）。
 */
export function tableWidth(fields) {
  return visibleOf(fields).reduce((sum, field) => sum + fieldWidth(field), 0) + INDEX_WIDTH + ADD_COL_WIDTH;
}

/**
 * 列宽模型（2026-12-07 起，Excel / Airtable 语义）：
 *   · 字段列 = 用户设定的固定像素，拖谁只动谁，其余列一动不动；
 *   · ＋列不写宽度，表格 width:100% 时由它吃掉剩余空间 ——
 *     列少时右侧的空白归它（最小 44px 的按钮位），列多到装不下时退回 44px 并横向滚动。
 *
 * 之前是「权重百分比」：所有列按比例分容器宽度，于是拖窄一列 = 其余列变宽，
 * 列少的表永远铺满、用户设的宽度留不住。改回像素的代价是列多时要横向滚动，
 * 这正是 Excel 的行为，比「十列挤进一屏、每列 96px」可读得多。
 */
export function buildColgroup(fields) {
  const visible = visibleOf(fields);
  const cols = visible.map(field => `<col style="width:${fieldWidth(field)}px" />`);
  return `<colgroup><col style="width:${INDEX_WIDTH}px" />${cols.join('')}<col class="sh-col-add" /></colgroup>`;
}

/**
 * 「权重 → 像素」的折算（列宽模型切换用，纯函数）。
 *
 * 老数据的 width 是权重，渲染时按 `w / Σw × 可用宽` 分配；切到像素后必须按
 * **此刻用户看到的实际宽度**写回，否则打开表列宽会突然跳一下。
 *
 * 两处细节：
 *   · 逐列四舍五入会攒出几像素误差，Σpx 只要比容器多 1px 就会冒一条假横向滚动条 ——
 *     差额全部记到最后那列（它天生就是「填满」的那一列）；
 *   · 可用宽小到每列不足 MIN_COL_WIDTH 时（窗口很窄），结果会溢出，由 min-width 兜回滚动。
 */
export function lockWidthsToPx(widths, usable) {
  const weights = widths.map(width => Math.max(MIN_COL_WIDTH, Math.round(Number(width) || 160)));
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  const list = weights.map(weight => Math.max(MIN_COL_WIDTH, Math.round((weight / total) * usable)));
  if (list.length) {
    const sum = list.reduce((acc, px) => acc + px, 0);
    list[list.length - 1] = Math.max(MIN_COL_WIDTH, list[list.length - 1] + (Math.round(usable) - sum));
  }
  return list;
}

// 表头：文字在左、类型图标在右。
// 图标放右边是有原因的 —— 放左边会把字段名整体右推近 20px，
// 下面数据没有图标，两者永远差半个字，看着就是「歪」的。
export function buildHead(fields) {
  const visible = visibleOf(fields);
  const cells = visible
    .map(
      field => `<th class="sh-th${field.type === 'number' ? ' sh-th-num' : ''}" data-key="${escapeHtml(field.key)}">
        <button type="button" class="sh-th-btn" data-key="${escapeHtml(field.key)}" aria-haspopup="true" aria-expanded="false">
          <span class="sh-th-label">${escapeHtml(field.label)}</span>
          <span class="sh-th-type" aria-hidden="true">${renderFieldIcon(field.type)}</span>
        </button>
        <span class="sh-col-resizer" data-resize="${escapeHtml(field.key)}" title="拖动调整列宽，双击自适应"></span>
      </th>`
    )
    .join('');
  return `<tr>
    <th class="sh-th sh-th-index"><span aria-hidden="true">#</span></th>
    ${cells}
    <th class="sh-th sh-th-add"><button type="button" class="sh-th-add-btn" title="添加字段" aria-label="添加字段">＋</button></th>
  </tr>`;
}

export function isWrap(field) {
  try {
    const parsed = field?.options ? (typeof field.options === 'string' ? JSON.parse(field.options) : field.options) : null;
    return Boolean(parsed && parsed.wrap);
  } catch (error) {
    return false;
  }
}

// 单元格格式：列默认存在 field.options.format，单格覆盖存在 row.values.__fmt[字段key]。
// 两层合并，单格优先。存 JSON，不需要数据库迁移。
export function fieldFormat(field) {
  try {
    const parsed = field?.options ? (typeof field.options === 'string' ? JSON.parse(field.options) : field.options) : null;
    return parsed && parsed.format && typeof parsed.format === 'object' ? parsed.format : {};
  } catch (error) {
    return {};
  }
}

export function cellFormat(row, field) {
  const override = row?.values?.__fmt?.[field.key];
  return { ...fieldFormat(field), ...(override && typeof override === 'object' ? override : {}) };
}

const HEX = /^#[0-9a-f]{6}$/i;
export function isHexColor(value) {
  return typeof value === 'string' && HEX.test(value);
}

export function buildCell(field, row, ctx = {}) {
  const value = row.values ? row.values[field.key] : undefined;
  const fmt = ctx.format || cellFormat(row, field);
  // 单格换行设置优先；没设过才回落到列开关
  const wrap = fmt.wrap === undefined ? field.type === 'text' && isWrap(field) : fmt.wrap === true;
  const col = ctx.colIndex == null ? '' : ` data-col="${ctx.colIndex}"`;
  const rowIndex = ctx.rowIndex == null ? '' : ` data-rowindex="${ctx.rowIndex}"`;
  // 行高被用户固定时，换行文字按可用高度算能放几行，剩下的用省略号收尾
  const fixedHeight = Number(ctx.rowHeight) || 0;
  const clamp = wrap && fixedHeight > 0 ? Math.max(1, Math.floor((fixedHeight - 18) / 21)) : 0;
  const styles = [];
  if (clamp) styles.push(`--clamp:${clamp}`);
  // 底色走 CSS 变量：选区高亮用 background-image 叠加，不会把用户底色盖掉
  if (isHexColor(fmt.bg)) styles.push(`--cell-bg:${fmt.bg}`);
  // 行层级：缩进只作用在**第一格**上（值由宿主写在 td，这里再落一份到格子上，
  // 万一重画整行也还是对的）。路径前缀走 data 属性 + CSS ::before ——
  // 重画 innerHTML 不会把属性冲掉，所以就地编辑提交后前缀还在。
  const treeIndent = Number(ctx.tree?.indent) || 0;
  if (treeIndent) styles.push(`--tree-indent:${treeIndent}px`);
  const classes = ['sh-cell', wrap ? 'is-wrap' : '', clamp ? 'is-clamped' : '', fmt.h ? `is-h-${fmt.h}` : '', fmt.v ? `is-v-${fmt.v}` : '', isHexColor(fmt.bg) ? 'has-bg' : '', field.type === 'note' ? 'is-notefield' : '']
    .filter(Boolean)
    .join(' ');
  const style = styles.length ? ` style="${styles.join(';')}"` : '';
  const treePath = ctx.tree?.pathPrefix ? ` data-tree-path="${escapeHtml(ctx.tree.pathPrefix)}"` : '';
  return `<div class="${classes}" data-key="${escapeHtml(field.key)}" data-row="${escapeHtml(
    row.id
  )}"${col}${rowIndex}${treePath}${style} tabindex="-1">${renderCell(field, value, { ...ctx, solidPill: true })}</div>`;
}

export function buildRow(row, fields, index, rowCtx = {}) {
  const visible = visibleOf(fields);
  const rowHeight = Number(row.height) || 0;
  const tree = rowCtx.tree || null;
  const treeIndent = Number(tree?.indent) || 0;
  // 折叠箭头长在 td 上（不在 .sh-cell 里）：cell 的 innerHTML 会被编辑器整块换掉，
  // 箭头跟着消失就成了「一编辑，子项就展不开了」。
  //
  // 形状用 CSS 画的实心三角（clip-path），不用细线 chevron：
  // 9~10px 的 1.5px 线条在这个尺寸下会糊成一个「脏点」，看着像格子里沾了灰；
  // 实心三角在同样尺寸下轮廓清楚，也是 Excel 大纲栏一直用的形状。
  const caret = tree?.hasChildren
    ? `<button type="button" class="sh-tree-caret${tree.isCollapsed ? ' is-collapsed' : ''}"
         data-tree-toggle="${escapeHtml(row.id)}" aria-expanded="${tree.isCollapsed ? 'false' : 'true'}"
         title="${tree.isCollapsed ? `展开 ${tree.childCount} 个子项` : '折叠子项'}">
         <span class="sh-tree-tri" aria-hidden="true"></span>
       </button>`
    : '';
  const cells = visible
    .map(
      (field, colIndex) =>
        `<td class="sh-td${colIndex === 0 ? ' sh-td-first' : ''}${
          colIndex === 0 && treeIndent ? ' is-tree' : ''
        }"${colIndex === 0 && treeIndent ? ` style="--tree-indent:${treeIndent}px"` : ''} data-key="${escapeHtml(
          field.key
        )}">${colIndex === 0 ? caret : ''}${buildCell(field, row, {
          colIndex,
          rowIndex: index - 1,
          rowHeight,
          // 附件列里要画的笔记胶囊（record_id → 笔记），由页面按行传进来
          notes: rowCtx.notes,
          // 关联列要画的「对方标题」（id → {title, deleted}），同样由页面整表查好传进来
          relationTitles: rowCtx.relationTitles,
          // 层级只装饰第一列
          tree: colIndex === 0 ? tree : null,
        })}</td>`
    )
    .join('');
  const trStyle = rowHeight ? ` style="height:${rowHeight}px"` : '';
  return `<tr class="sh-row" data-id="${escapeHtml(row.id)}"${trStyle}>
    <td class="sh-td sh-td-index">
      <div class="sh-index-cell">
        <button type="button" class="sh-rownum" data-row="${escapeHtml(row.id)}" title="单击选中行，右键行菜单，双击打开详情">${index}</button>
      </div>
    </td>
    ${cells}
    <td class="sh-td sh-td-add"></td>
  </tr>`;
}

// 自适应列宽：按内容量一遍，返回建议宽度。
// 用 canvas 量文字比插临时 DOM 快，也不触发重排。
let measureCtx = null;

function measure(text, font) {
  if (!measureCtx) {
    const canvas = document.createElement('canvas');
    measureCtx = canvas.getContext('2d');
  }
  measureCtx.font = font || '13.5px system-ui, sans-serif';
  return measureCtx.measureText(text).width;
}

export function autoFitWidth(field, rows, options = []) {
  // 关联列不按内容量：格子里是**别的表**的标题，长度与本表数据无关，
  // 量出来会是个刚好塞下「1,2」的窄列，标题全被截断。给一个固定舒服的宽度。
  if (field?.type === 'relation') return 200;
  let widest = measure(String(field.label || ''), '600 11.5px system-ui, sans-serif') + 54; // 标签 + 类型图标 + 内边距
  const labelOf = value => {
    const hit = options.find(item => String(item.value) === String(value));
    return hit ? hit.label : value;
  };

  rows.slice(0, 200).forEach(row => {
    const value = row.values?.[field.key];
    // 笔记列没有 values 值，但列宽也要按胶囊估一份
    if (field.type !== 'note' && (value == null || value === '')) return;
    let text = '';
    if (field.type === 'select') text = String(labelOf(value));
    else if (field.type === 'multi_select') {
      text = (Array.isArray(value) ? value : String(value).split(',')).map(labelOf).join('、');
    } else if (field.type === 'checkbox') text = value ? '已勾选' : '';
    else if (field.type === 'attachment') text = Array.isArray(value) && value.length ? '图片'.repeat(Math.min(value.length, 3)) : '';
    else if (field.type === 'note') text = '笔记笔记';
    else if (field.type === 'date') {
      // 与网格同一个短形态函数：11-18 / 11-18 10时 / 11-18 16:30 / 11-18 16:30:22
      text = shortDateText(value);
    } else text = String(value);

    const width = measure(text) + (field.type === 'attachment' ? 130 : field.type === 'note' ? 60 : 26);
    if (width > widest) widest = width;
  });

  return Math.max(84, Math.min(520, Math.round(widest)));
}
