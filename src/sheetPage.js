// 「表格」页 v2：多表 + 任务归属 + 就地编辑。
//
// 结构：库里一堆表（可按任务分组）→ 打开某张表 → 表内是「字段 + 记录」。
// 页面两个形态（library / sheet）共用同一个容器 #sheet-app，
// 所有 DOM 由本模块生成，index.html 只留一个空壳，避免和旧样式打架。

import { escapeHtml } from './htmlUtils.js';
// 行层级：建森林 / 折叠展开 / 缩进降级都是纯函数，表格这一层只负责把结果画出来
import { flattenVisibleTree, moveCandidates } from './recordTree.js';
import { serializeTSV, parseTSV, createGrid, resolveKeyIntent } from './gridCore.js';
// 内部剪贴板的「值 → 哪一列」决策：纯函数放在 pasteMap，能单测（跨表最容易出错的就是这里）
import { adaptClipValue, resolveBlockTargets, resolveRowTargets, alignChoiceValues, normalizeClipboardText } from './pasteMap.js';
// 填充柄 / 拖行下缘：和基础表共用同一套手势实现（gridGestures）。
// 以前这两样只长在基础表里，空白表没有 —— 也正是「两套表格」最直接的体感来源。
import { mountFillHandle, mountRowResizer } from './gridGestures.js';
import { undoStack } from './undoCore.js';
import { undoControlsHtml, mountUndoControls } from './undoUi.js';
// 保存与关窗提示共用同一个「有没有未保存改动」判断（见 saveGuard）
import { registerDirtySource, askBeforeLeave } from './saveGuard.js';
// 自动行的行高：量「这一行所有单元格的内容」（含图片）+ 按设置封顶，都在 rowMetrics 里
import { syncAutoRows } from './rowMetrics.js';
import { renderCell, openCellEditor, renderFieldIcon, FIELD_TYPE_LABELS, attachmentGallery } from './fieldTypes.js';
// 「这一列里已经有哪些值」——字段面板自动补选项用（纯函数，可在单测里跑）
import { columnValueStats, unmatchedTokens, optionsFromValues } from './fieldCheck.js';
import { pickAttachmentItems, storeImageFile, setAttachmentNotifier, readClipboardContent } from './attachmentOps.js';
// 笔记在附件列里就是一个附件项：映射来自 note_record（随笔记文件同步），
// 解绑只摘当前这一条记录的 id。**不把笔记路径抄进 attachments** ——
// 笔记改名/移动一次，附件数组里就会留下一条永远点不开的死链。
import { listNotes, addNoteRecord, removeNoteRecord, writeNote } from './notesStore.js';
// 剪贴板表格：解析在 clipboardTable（纯函数，可单测），预览与落库在 clipboardImport。
// 分两层是因为「HTML → 矩阵」与「矩阵 → 库」的失败模式完全不同：
// 前者是格式问题（要能单独测），后者是写库问题（要能回滚）。
import { parseClipboardPayload } from './clipboardTable.js';
// 跨表粘贴的字段对应弹窗（默认按列顺序，用户可改）
import { openPasteMapModal } from './pasteMapModal.js';
// 撤销「删行」要把整条记录从软删里捞回来：restoreRecord 是唯一入口
import { restoreRecord } from './recordStore.js';
import {
  snapshotClipboard,
  looksTabular,
  buildBlockChanges,
  openImportPreview,
  openPasteCapture,
  isCapturing,
} from './clipboardImport.js';
import { buildColgroup, buildHead, buildRow, tableWidth, autoFitWidth, fieldWidth, visibleOf, cellFormat, fieldFormat, isHexColor, lockWidthsToPx, INDEX_WIDTH, ADD_COL_WIDTH, MIN_COL_WIDTH } from './sheetTable.js';
import { openDatePicker } from './datePicker.js';
import {
  openColumnMenu,
  openRowMenu,
  openCellMenu,
  openCellFormatPanel,
  openFileActionMenu,
  openFieldPanel,
  openFilterPanel,
  openSortPanel,
  openImagePreview,
  openAttachmentMenu,
  openPopover,
  openAttachmentSourceMenu,
  closeAllPanels,
  closeFloats,
  registerActivePanel,
  operatorLabel,
} from './sheetPanels.js';
// 抽屉从 rowDrawer 取，不从 sheetPanels 取 —— 抽屉本体已迁出（T04），
// 且 sheetPanels 绝不 import rowDrawer（防 ESM 循环引用把 openDrawer 拖进 TDZ）。
import { openRowDrawer } from './rowDrawer.js';
import {
  setSheetAdapter,
  isSheetStoreReady,
  listSheets,
  listAllFields,
  listTasks,
  createSheet,
  updateSheet,
  deleteSheet,
  getDefaultTableId,
  setDefaultTableId,
  touchSheet,
  // 读写一律走「表无关」的门面（P2.5）：预置表的字段在 field_def、行是 kind='log'，
  // 自建表在 sheet_field / sheet_id。差异全在 sheetStore 里，这一层不需要知道。
  readTableFields,
  readTableRows,
  saveTableRow,
  insertTableRow,
  insertTableRowsAt,
  duplicateTableRow,
  createTableField,
  patchTableField,
  saveFieldDrawer,
  deleteTableField,
  restoreTableField,
  setRowHeight,
  deleteRow,
  SHEET_TEMPLATES,
  serializeOptions,
  mergeFieldOptions,
  fieldOptionsList,
  rowTitle,
  listRecordNotes,
  listAnchorTitles,
  // 关联字段（T08）：候选行 / 被引用的标题 / 谁引用了我
  listRelationTargets,
  listRecordBriefs,
  getSheetCollapsed,
  setSheetCollapsed,
  // 列宽模型（权重 → 像素）的切换标记，按表存
  isColumnWidthPx,
  markColumnWidthPx,
  // 表备注（表库里表名下面那一行）：存 settings，不加列
  listSheetNotes,
  getSheetNote,
  setSheetNote,
  setRowParent,
} from './sheetStore.js';
import { relationConfig, normalizeRelationIds, relationText } from './relationField.js';
// 跳转栈（T09）：换表 = 之前的「上一条记录」已经不在语境里，整栈作废
import { reset as resetNav } from './navigation.js';
import { createPendingEdits } from './pendingEdits.js';

const CHUNK = 60;
const ROW_LIMIT_HINT = 5000;

const state = {
  view: 'library',
  sheets: [],
  tasks: [],
  sheet: null,
  fields: [],
  rows: [],
  filters: [],
  sorts: [],
  search: '',
  rendered: 0,
  rowTotal: 0,
  // record_id → 挂在这一行上的笔记。附件列要把笔记画成附件项，
  // 单元格渲染是同步的，所以打开表时一次性取全量。
  notesByRecord: new Map(),
  // 行层级：折叠了哪些行（id 集合）。null = 这张表没存过偏好，
  // 走默认「只展开第 1 层」。缓存在这里，是因为 rowsInView 每次选区/键盘都要读。
  collapsed: null,
  collapsedSheetId: null,
  rowsToken: 0, // 换行数据时 +1，用来失效层级缓存
  anchorTitles: new Map(), // 挂载点 id → 显示名（挂载点可能是一行而不是 todo）
  // 关联字段：被引记录 id → {title, deleted}。渲染是同步的，所以整表一次性查好；
  // 查不到（含已删）由 listRecordBriefs 补成 deleted:true，渲染层不必再判空。
  relationTitles: new Map(),
  fieldIndex: new Map(), // sheetId → [{label, type}]，库视图卡片上展示字段摘要
  // 这张表的列宽是否已经固化成像素（列宽模型切换用）。false = 老数据还是权重，
  // 首次渲染时按当前实际宽度写回一次（见 lockColumnWidthsToPx）。
  widthPxLocked: false,
  // 表备注：sheetId → 一句话。表库列表只显示「表名 + 备注」两行，
  // 没有备注就只显示表名（不再摊开字段清单和计数）。
  sheetNotes: new Map(),
};

// ==========================================
// 字段三件套的分派器（P2.5）
//
// 预置表的字段在 field_def、自建表在 sheet_field —— 写错地方的表现是「改了没反应」
// 而不是报错，所以这两条路必须在**一个**地方分叉，不能让 15 处调用各判一次。
// 签名与原来的 createField(sheetId, opts) / patchField(id, patch) / deleteField(id)
// 完全一致，下面所有调用点一行都不用改。
// ==========================================
const createField = (_sheetId, opts) => createTableField(state.sheet, opts);
const patchField = (fieldId, patch) => patchTableField(state.sheet, fieldId, patch);
const deleteField = fieldId => deleteTableField(state.sheet, fieldId);

// ==========================================
// 预置表的快捷筛选（P2.5）
//
// 合流前它们在 #base-table-tools 里（页面表头那排「全部/今天/待整理 + 主分类/子项目」）。
// 搬到表内之后刻意**不入 state.filters**：
//   state.filters 是「筛选」面板里手写的条件，一个 chip 一个 ×；
//   快捷栏是三个开关 + 两个下拉，语义是「我眼下在看哪一段」。
// 混在一起的话，「清除筛选」会把用户刚点的「今天」也清掉。
// ==========================================
const presetQuick = { mode: 'all', tag: '', sub: '' };

function resetPresetQuick() {
  presetQuick.mode = 'all';
  presetQuick.tag = '';
  presetQuick.sub = '';
}

function todayString() {
  const now = new Date();
  const pad = value => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// 真正生效的筛选条件 = 面板里手写的 + 快捷栏的。filterRows 只认这一个入口。
function activeFilters() {
  const list = [...state.filters];
  if (state.sheet?.kind === 'preset') {
    // 「今天」用 contains 而不是 equals：时间列的值是「2026-11-18 21:30」，
    // equals 要精确到分钟，选不中当天任何一条。
    if (presetQuick.mode === 'today') list.push({ key: 'date', op: 'contains', value: todayString() });
    if (presetQuick.mode === 'inbox') list.push({ key: 'status', op: 'equals', value: 'unprocessed' });
    // 主分类是单选、子项目是多选（数组），所以一个 equals、一个 contains。
    if (presetQuick.tag) list.push({ key: 'tag', op: 'equals', value: presetQuick.tag });
    if (presetQuick.sub) list.push({ key: 'sub_tag', op: 'contains', value: presetQuick.sub });
  }
  return list;
}

// 下拉的候选值从「现有行」里取，不读 field_def.options ——
// 主分类的 options 是 {"source":"tags"}（没有静态列表），子项目干脆没有选项。
function presetQuickOptions() {
  const tags = new Set();
  const subs = new Set();
  state.rows.forEach(row => {
    const tag = String(row.values?.tag ?? '').trim();
    if (tag) tags.add(tag);
    const sub = row.values?.sub_tag;
    (Array.isArray(sub) ? sub : [sub]).forEach(item => {
      const text = String(item ?? '').trim();
      if (text) subs.add(text);
    });
  });
  const sortZh = (a, b) => a.localeCompare(b, 'zh');
  return { tags: [...tags].sort(sortZh), subs: [...subs].sort(sortZh) };
}

let host = null;
let saveTimer = null;

// 「这些格子的值变了」的唯一广播口。
//
// 为什么要有：撤销 / 重做只改内存 + 重画网格，抽屉里开着的卡片拿不到通知，
// 一直显示老值 —— 用户看到的就是「Ctrl+Z 按了没反应」。改标题走的是 patchRecord
// （不经过 commitCell），同样要靠这条广播把网格和卡片都刷一遍。
//
// 谁发：applyCellBatch（撤销/重做回放）、抽屉改标题、以及任何绕开 commitCell 的写入。
// 谁收：这里（网格）+ rowDrawer（卡片）。
window.addEventListener('wr:cells-changed', event => {
  const detail = event.detail || {};
  // 发送方已经自己重画过网格（applyCellBatch 的老路径）—— 别重复画
  if (detail.gridPainted) return;
  const items = detail.items || [];
  if (!items.length || !state.sheet) return;
  if (detail.sheetId != null && String(state.sheet.id) !== String(detail.sheetId)) return;
  const touched = new Set();
  const changedRows = new Set();
  for (const item of items) {
    const row = state.rows.find(entry => String(entry.id) === String(item.rowId));
    if (!row) continue;
    const values = row.values || (row.values = {});
    values[item.key] = item.value;
    touched.add(`${item.rowId}:${item.key}`);
    changedRows.add(row);
  }
  if (!touched.size) return;
  // 这是**已经落库**的外部写入：没有本表草稿的行要把基线推过去，否则之后改成原值会假脏
  changedRows.forEach(row => drafts.syncExternal(row));
  host?.querySelectorAll('.sh-cell[data-row][data-key]').forEach(el => {
    if (!touched.has(`${el.dataset.row}:${el.dataset.key}`)) return;
    // 编辑中的格子不动：会把用户打到一半的字冲掉
    if (el.classList.contains('ft-cell-editing')) return;
    const row = state.rows.find(entry => String(entry.id) === String(el.dataset.row));
    const field = state.fields.find(entry => entry.key === el.dataset.key);
    if (row && field) el.innerHTML = renderCell(field, row.values[field.key], cellCtx(field, row));
  });
});

// 内部剪贴板：复制 ≠ 立即粘贴。
// 复制只把「值/整行」暂存在这里，等用户选中目标单元格/行后 Ctrl+V 再写进去。
// 系统剪贴板只在复制单元格时顺带写一份纯文本，供外部应用使用。
const clipboard = {
  kind: '',        // '' | 'cell' | 'row' | 'block'
  fieldType: '',   // kind=cell 时的字段类型，粘贴要求同类型
  value: null,     // kind=cell 的原始值（图片是对象数组）
  values: null,    // kind=row 的整行 values
  block: null,     // kind=block：{ items: [{dr,dc,fieldKey,fieldLabel,fieldType,value}], sheetId }
  rowLabel: '',    // 提示用
  // 来源表：跨表粘贴时要按「列名优先」重新对位，同表内仍按位置（Excel 语义）
  sheetId: '',
  fieldKey: '',    // kind=cell 的来源列 key（跨表时按它找同名列）
  fieldLabel: '',  // kind=cell 的来源列名
  labels: null,    // kind=row 的「列名 → 值」，跨表时列 key 对不上就用它
  labelTypes: null, // kind=row 的「列名 → 来源类型」，供 adaptClipValue 判能否转
  types: null,     // kind=row 的「列 key → 来源类型」
  // kind=row 的来源列（屏幕顺序）：整行跨表粘贴要弹「列对应」窗，
  // 窗口里得先知道「我复制了这一行的哪些列」。
  columns: null,   // [{ key, label, type }]
  // 选项清单：单选 / 多选跨表粘贴要按「选项名」对齐，光有 value 不够
  //（两张表的 value 是各自生成的 `标签-后缀`，原样搬过去就是认不出的内容 + 红点）。
  sourceOptions: null,   // kind=cell 的来源列选项
  optionsByKey: null,    // kind=row 的「列 key → 选项清单」
  optionsByLabel: null,  // kind=row 的「列名 → 选项清单」
  // 复制那一刻我们写进系统剪贴板的纯文本原文。
  // 粘贴时拿它跟系统剪贴板的当前内容比：一致 = 还是我们那份（内部剪贴板可以接管，
  // 能搬图片/选项这类纯文本装不下的值）；不一致 = 用户在别的应用复制过东西，
  // 内部那份必须让位，否则「外面复制一段话回来粘」永远粘成上一次复制的行。
  systemText: '',
};

function cloneValue(value) {
  if (value == null || typeof value !== 'object') return value;
  try { return JSON.parse(JSON.stringify(value)); } catch (error) { return value; }
}

function hasInternalClipboard() {
  return clipboard.kind === 'cell' || clipboard.kind === 'row' || clipboard.kind === 'block';
}

/**
 * 复制时顺手往系统剪贴板写一份纯文本（方便粘到 Excel / 记事本），
 * 并把原文记下来当「这份内容还是我写的」的凭据 —— 见 clipboard.systemText。
 *
 * 写失败（没权限 / 非 Tauri 环境）就把凭据清空：那种情况下系统剪贴板里本来就
 * 没有我们的内容，粘贴时按老规矩让内部剪贴板接管，别把功能一起关掉。
 */
function writeSystemClipboard(text) {
  const value = String(text ?? '');
  clipboard.systemText = value;
  if (!value) return;
  try {
    const task = navigator.clipboard?.writeText(value);
    if (task && typeof task.catch === 'function') {
      task.catch(() => { if (clipboard.systemText === value) clipboard.systemText = ''; });
    }
  } catch (error) {
    clipboard.systemText = '';
  }
}

// ==========================================
// 小工具
// ==========================================

function invoke(cmd, args) {
  const fn = window.__TAURI__?.core?.invoke;
  if (!fn) return Promise.reject(new Error('Tauri 不可用'));
  return fn(cmd, args);
}

function convertSrc(path) {
  try {
    if (window.__TAURI__?.core?.convertFileSrc) return window.__TAURI__.core.convertFileSrc(path);
  } catch (error) { /* 调试壳直接回退原路径 */ }
  return path || '';
}

// 轻提示。导出给宿主复用：全应用只该有一个提示条，
// 各模块自己造一个就会出现「两个 toast 同时挂在右下角」。
export function toast(message, tone = 'success') {
  let el = document.getElementById('sh-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'sh-toast';
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.className = `sh-toast tone-${tone} is-on`;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.remove('is-on'), 2200);
}

function markSaving() {
  const el = host?.querySelector('[data-save-state]');
  if (el) {
    el.textContent = '保存中…';
    el.classList.add('is-saving');
    el.classList.remove('is-dirty');
  }
  clearTimeout(saveTimer);
  const btn = host?.querySelector('[data-act="save"]');
  if (btn) btn.textContent = '保存中…';
}

function markSaved() {
  const el = host?.querySelector('[data-save-state]');
  if (el) {
    el.textContent = '已保存到本地';
    el.classList.remove('is-saving', 'is-dirty');
  }
  const btn = host?.querySelector('[data-act="save"]');
  if (btn) btn.textContent = '保存';
}

/** 有改动没落库：状态条变「未保存」，工具栏的保存按钮带上圆点。 */
function markDirty() {
  const el = host?.querySelector('[data-save-state]');
  if (el) {
    el.textContent = `● 未保存（${drafts.size} 行）`;
    el.classList.remove('is-saving');
    el.classList.add('is-dirty');
  }
  const btn = host?.querySelector('[data-act="save"]');
  if (btn) btn.textContent = '● 保存';
}

function formatStamp(value) {
  const str = String(value || '').trim();
  if (!str) return '';
  const [date, time] = str.split(' ');
  if (!date) return str;
  const [, month, day] = date.split('-');
  return `${month || ''}-${day || ''}${time ? ` ${time.slice(0, 5)}` : ''}`;
}

function visibleFields() {
  return state.fields.filter(field => Number(field.visible) !== 0);
}

function cellCtx(field, row = null) {
  // solidPill：表格里配了色的选项要画成实心色块（编辑提交后重渲染也走这里，
  // 漏标就会「一改完又变回灰字」）。
  // notes：附件列要把本行挂着的笔记画成附件项（纯数据，同步渲染）。
  // relationTitles：关联列把 id 画成标题，同样必须同步可用（见 reloadRelationTitles）。
  return {
    placeholder: field.type === 'text' ? '未命名' : '—',
    solidPill: true,
    notes: notesForRecord(row?.id),
    relationTitles: state.relationTitles,
  };
}

/**
 * 跳到某条记录（关联胶囊、被引用条目）。
 *
 * 不带 fields：目标行通常属于另一张表，拿本表的字段集去画会把「关联」列
 * 画成目标表的列名，全错。抽屉自己会走「记录信息 + 正文 + 笔记 + 被引用于」那一套。
 * T09 起每开一层都入跳转栈：从 A 点进 B，Esc 退回 A，再 Esc 才回到表格。
 */
function openLinkedRecord(recordId) {
  const id = Number(recordId);
  if (!Number.isInteger(id) || id <= 0) return;
  openRowDrawer({
    recordId: id,
    subtitle: '关联记录',
    onClose: refreshAfterPeek,
  });
}

// 从别处回来（关掉关联记录的抽屉）时，表格上那几格可能已经变了：
// 对方删了、改了标题。只刷关联列与附件列，不整表重排 —— 重排会丢掉滚动位置和选区。
function refreshAfterPeek() {
  void (async () => {
    await reloadRecordNotes();
    await reloadRelationTitles();
    repaintAttachmentCells();
    repaintRelationCells();
  })();
}

function repaintRelationCells() {
  if (!host) return;
  const relationFields = state.fields.filter(field => field.type === 'relation');
  if (!relationFields.length) return;
  host.querySelectorAll('.sh-cell[data-row][data-key]').forEach(cellEl => {
    if (cellEl.classList.contains('ft-cell-editing')) return;
    const field = relationFields.find(item => item.key === cellEl.dataset.key);
    if (!field) return;
    const row = state.rows.find(item => String(item.id) === String(cellEl.dataset.row));
    if (!row) return;
    cellEl.innerHTML = renderCell(field, row.values?.[field.key], cellCtx(field, row));
  });
}

/** 某条记录挂着的笔记。没加载到就返回 undefined —— 渲染层会当「没有」。 */
function notesForRecord(recordId) {
  if (recordId == null) return undefined;
  return state.notesByRecord.get(String(recordId)) || undefined;
}

/** 笔记列的「文本形态」：这一行挂着的笔记标题，供筛选 / 搜索 / 排序使用。 */
function noteCellText(row) {
  const list = notesForRecord(row?.id) || [];
  return list.map(item => String(item.title || item.relPath || item.rel_path || '')).filter(Boolean).join('、');
}

// 笔记在别处（抽屉 / 笔记页）被挂上或摘掉后，重进表 / 重画这一行时要能跟上
async function reloadRecordNotes() {
  try {
    state.notesByRecord = await listRecordNotes();
  } catch (error) {
    // 笔记索引读不出来不该把表格带崩：附件列少画几个胶囊而已
    console.warn('[sheetPage] 读取笔记关联失败', error);
    state.notesByRecord = new Map();
  }
}

function displayValue(field, value) {
  if (value == null || value === '') return '';
  // 关联：复制/导出/排序都该看到「对方那一行的标题」，不是一个孤零零的 id。
  // 标题在 state.relationTitles 里（整表一次性查好），所以这里不用查库。
  if (field?.type === 'relation') return relationText(value, { relationTitles: state.relationTitles });
  if (Array.isArray(value)) return value.map(item => (typeof item === 'object' ? item.name || item.path || '' : item)).join('、');
  if (field.type === 'checkbox') return value === true || value === 'true' ? '是' : '否';
  return String(value);
}

// 搜索专用的文本：选项字段要按「屏幕上看到的字」匹配。
// 状态列库里存 doing、界面显示「进行中」，拿原始值搜是搜不到的。
// 注意别把它用在筛选的 equals 上 —— 筛选面板传的是选项 value。
function searchTextOf(field, value) {
  if (value == null || value === '') return '';
  if (field.type === 'select') {
    const option = fieldOptionsList(field).find(item => String(item.value) === String(value));
    return option ? String(option.label) : String(value);
  }
  if (field.type === 'multi_select') {
    const options = fieldOptionsList(field);
    const list = Array.isArray(value) ? value : String(value).split(',');
    return list
      .map(item => {
        const hit = options.find(option => String(option.value) === String(item));
        return hit ? String(hit.label) : String(item);
      })
      .join(' ');
  }
  if (field.type === 'checkbox') {
    return value === true || value === 1 || value === '1' || value === 'true' ? '是' : '否';
  }
  if (field.type === 'attachment') {
    return (Array.isArray(value) ? value : []).map(item => `${item?.name || ''} ${item?.path || ''}`).join(' ');
  }
  // 关联：搜「标题」才搜得到。按 id 搜是开发者的直觉，不是用户的。
  if (field.type === 'relation') {
    return relationText(value, { relationTitles: state.relationTitles });
  }
  return String(value);
}

// ==========================================
// 行过滤 / 排序
// ==========================================

function filterRows(rows) {
  let list = rows;
  const filters = activeFilters();
  if (filters.length) {
    // 字段与目标值提前取好：以前每个筛选项对每一行都 find 一次字段、toLowerCase 一次
    const defs = filters
      .map(filter => {
        const field = state.fields.find(item => item.key === filter.key);
        const target = String(filter.value ?? '');
        return field ? { filter, field, target, lower: target.toLowerCase() } : null;
      })
      .filter(Boolean);
    if (defs.length) {
      list = list.filter(row =>
        defs.every(({ filter, field, target, lower }) => {
          const raw = field.type === 'note' ? noteCellText(row) : displayValue(field, row.values[filter.key]);
          switch (filter.op) {
            case 'equals': return raw === target;
            case 'not_equals': return raw !== target;
            case 'empty': return raw === '';
            case 'not_empty': return raw !== '';
            case 'contains':
            default: return target ? raw.toLowerCase().includes(lower) : true;
          }
        })
      );
    }
  }
  if (state.search) {
    const keyword = state.search.toLowerCase();
    const fields = visibleFields();
    list = list.filter(row =>
      fields.some(field => (field.type === 'note' ? noteCellText(row) : searchTextOf(field, row.values[field.key])).toLowerCase().includes(keyword))
    );
  }
  if (state.sorts.length) {
    const { key, dir } = state.sorts[0];
    const field = state.fields.find(item => item.key === key);
    if (field) {
      const sign = dir === 'desc' ? -1 : 1;
      // 排序键每行只算一次（5000 行 × O(log n) 次比较，以前每次比较都会重新解析选项 / 拼文本）
      const keyed = list.map((row, index) => {
        const raw = row.values[key];
        return {
          row,
          index,
          num: field.type === 'number' ? Number(raw) : NaN,
          bool: field.type === 'checkbox' ? (raw ? 1 : 0) : 0,
          str: field.type === 'note' ? noteCellText(row) : String(displayValue(field, raw)),
        };
      });
      keyed.sort((a, b) => {
        let diff;
        if (field.type === 'number' && Number.isFinite(a.num) && Number.isFinite(b.num)) {
          diff = (a.num - b.num) * sign;
        } else if (field.type === 'checkbox') {
          diff = (a.bool - b.bool) * sign;
        } else {
          diff = a.str.localeCompare(b.str, 'zh-CN') * sign;
        }
        return diff || a.index - b.index;
      });
      list = keyed.map(item => item.row);
    }
  }
  return list;
}

// ==========================================
// 库视图
// ==========================================

function groupSheets() {
  // 两套名字：todos 仍是老的「任务」概念（表菜单里还在用），
  // 挂载点可能是任意一条 record —— 后者优先，因为 T07 起「挂载于某一行」才是主语义。
  const taskMap = new Map(state.tasks.map(task => [String(task.id), task.label]));
  const groups = new Map();
  state.sheets.forEach(sheetItem => {
    const key = sheetItem.task_id == null ? '__none__' : String(sheetItem.task_id);
    if (!groups.has(key)) {
      let label = '独立表';
      if (key !== '__none__') {
        const anchor = state.anchorTitles.get(key);
        label = anchor ? `挂载于：${anchor}` : taskMap.get(key) || '挂载点已删除（表仍在）';
      }
      groups.set(key, { key, label, sheets: [] });
    }
    groups.get(key).sheets.push(sheetItem);
  });
  // 未归属的排最后，有归属的按表数量降序，视觉上先看到「有任务在用的表」
  return [...groups.values()].sort((a, b) => {
    if (a.key === '__none__') return 1;
    if (b.key === '__none__') return -1;
    return b.sheets.length - a.sheets.length;
  });
}

function sheetCardHtml(sheetItem) {
  const updated = formatStamp(sheetItem.updated_at || sheetItem.last_at || sheetItem.created_at);
  const fields = state.fieldIndex.get(String(sheetItem.id)) || [];
  // 卡片上直接摊开字段：「任务 文本 · 状态 单选 · 截图 图片」
  // 不用点进去就知道这张表能不能装下自己的活儿。
  const preview = fields
    .slice(0, 5)
    .map(field => `${escapeHtml(field.label)} ${escapeHtml(FIELD_TYPE_LABELS[field.type] || field.type)}`)
    .join(' · ');
  const more = fields.length > 5 ? ` · 还有 ${fields.length - 5} 列` : '';
  return `<button type="button" class="sh-sheet-card" data-sheet="${escapeHtml(sheetItem.id)}">
    <span class="sh-card-icon"><svg class="wr-icon" aria-hidden="true"><use href="#ic-table"/></svg></span>
    <span class="sh-card-body">
      <span class="sh-card-name">${escapeHtml(sheetItem.name)}</span>
      <span class="sh-card-meta">${Number(sheetItem.field_count) || 0} 字段 · ${Number(sheetItem.row_count) || 0} 条记录${updated ? ` · ${escapeHtml(updated)}` : ''}</span>
      ${preview ? `<span class="sh-card-fields">${preview}${more}</span>` : ''}
    </span>
    <svg class="wr-icon sh-card-go" aria-hidden="true"><use href="#ic-chevron-right"/></svg>
  </button>`;
}

function renderLibrary() {
  const groups = groupSheets();
  const hasSheets = state.sheets.length > 0;

  const quickStart = SHEET_TEMPLATES.filter(item => item.key !== 'blank')
    .map(
      item => `<button type="button" class="sh-template-card" data-template="${item.key}">
        <span class="sh-template-name">${escapeHtml(item.name)}</span>
        <span class="sh-template-desc">${escapeHtml(item.desc)}</span>
      </button>`
    )
    .join('');

  host.innerHTML = `<div class="sh-page">
    <header class="sh-page-head">
      <div class="sh-page-titles">
        <span class="sh-kicker">TABLES</span>
        <h1>全部表格</h1>
        <p>一个任务可以有多张表；也可以单独建一张，不挂任务。</p>
      </div>
      <div class="sh-page-actions">
        ${hasSheets ? '<button type="button" class="sh-btn is-primary" data-act="new-sheet">＋ 新建表格</button>' : ''}
      </div>
    </header>

    ${
      hasSheets
        ? `<div class="sh-groups">${groups
            .map(
              group => `<section class="sh-group">
                <div class="sh-group-head">
                  <span class="sh-group-name">${escapeHtml(group.label)}</span>
                  <span class="sh-group-count">${group.sheets.length}</span>
                </div>
                <div class="sh-group-list">${group.sheets.map(sheetCardHtml).join('')}</div>
              </section>`
            )
            .join('')}</div>`
        : `<div class="sh-empty">
            <div class="sh-empty-title">还没有表格</div>
            <div class="sh-empty-desc">表格适合「一批结构相同的记录」：任务跟踪、缺陷清单、实验批次。选个起点，字段之后随时能改。</div>
            <div class="sh-template-grid">${quickStart}</div>
            <button type="button" class="sh-btn is-primary" data-act="new-sheet">＋ 新建表格</button>
            <div class="sh-empty-note">数据全部存在本机 SQLite，不联网也能用。</div>
          </div>`
    }
  </div>`;
}

// ==========================================
// 表视图
// ==========================================

// 预置表专用的快捷筛选行：三个开关 + 两个下拉。
// 复用页面表头那套 .v4-chip（同一个产品里同一种「快速筛选」不该长两个样）。
function renderPresetQuick() {
  if (state.sheet?.kind !== 'preset') return '';
  const { tags, subs } = presetQuickOptions();
  const chip = (mode, label) => {
    const on = presetQuick.mode === mode;
    return `<button type="button" class="v4-chip${on ? ' is-on' : ''}" data-quick="${mode}"
      aria-pressed="${on ? 'true' : 'false'}">${label}</button>`;
  };
  const option = (value, current, label) =>
    `<option value="${escapeHtml(value)}"${String(current) === String(value) ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  return `<div class="sh-quick" role="group" aria-label="快速筛选">
    <div class="v4-chips" role="group" aria-label="按时间/状态快筛">
      ${chip('all', '全部')}${chip('today', '今天')}${chip('inbox', '待整理')}
    </div>
    <span class="sh-quick-sep" aria-hidden="true"></span>
    <label class="sh-quick-pick${presetQuick.tag ? ' is-on' : ''}">
      <select data-quick-tag aria-label="按主分类筛选">
        ${option('', presetQuick.tag, '主分类')}
        ${tags.map(tag => option(tag, presetQuick.tag, tag)).join('')}
      </select>
    </label>
    <label class="sh-quick-pick${presetQuick.sub ? ' is-on' : ''}">
      <select data-quick-sub aria-label="按子项目筛选">
        ${option('', presetQuick.sub, '子项目')}
        ${subs.map(sub => option(sub, presetQuick.sub, sub)).join('')}
      </select>
    </label>
  </div>`;
}

// 快捷筛选行 + 「当前生效的条件」同处一条横带：
// 二者都是「我在看哪一段」的状态，分成两行会白占一格行高；
// 没有条件时不渲染 .sh-chips，横带就只剩快捷栏（预置表之外干脆整条不出现）。
function filterBarHtml(filterChips, sortChip) {
  const quick = renderPresetQuick();
  const chips = filterChips || sortChip ? `<div class="sh-chips">${filterChips}${sortChip}</div>` : '';
  if (!quick && !chips) return '';
  return `<div class="sh-filterbar">${quick}${chips}</div>`;
}

function toolbarHtml() {
  const filterChips = state.filters.length
    ? state.filters
        .map((filter, index) => {
          const field = state.fields.find(item => item.key === filter.key);
          const value = filter.op === 'empty' || filter.op === 'not_empty' ? '' : String(filter.value ?? '');
          return `<span class="sh-chip" data-filter-chip="${index}">
            ${escapeHtml(field?.label || filter.key)} ${operatorLabel(filter.op)}${value ? ` ${escapeHtml(value)}` : ''}
            <button type="button" class="sh-chip-x" data-remove-chip="${index}" aria-label="移除条件">×</button>
          </span>`;
        })
        .join('')
    : '';

  const sortChip = state.sorts.length
    ? (() => {
        const field = state.fields.find(item => item.key === state.sorts[0].key);
        return `<span class="sh-chip is-sort" data-sort-chip>
          排序：${escapeHtml(field?.label || state.sorts[0].key)} ${state.sorts[0].dir === 'desc' ? '降序' : '升序'}
          <button type="button" class="sh-chip-x" data-clear-sort aria-label="清除排序">×</button>
        </span>`;
      })()
    : '';

  return `<div class="sh-toolbar">
    <span class="sh-tool-sep"></span>
    ${undoControlsHtml()}
    <span class="sh-tool-sep"></span>
    <button type="button" class="sh-tool" data-act="fields"><svg class="wr-icon" aria-hidden="true"><use href="#ic-sliders"/></svg>字段</button>
    <button type="button" class="sh-tool ${state.filters.length ? 'is-on' : ''}" data-act="filter"><svg class="wr-icon" aria-hidden="true"><use href="#ic-filter"/></svg>筛选</button>
    <button type="button" class="sh-tool ${state.sorts.length ? 'is-on' : ''}" data-act="sort"><svg class="wr-icon" aria-hidden="true"><use href="#ic-sort"/></svg>排序</button>
    <span class="sh-tool-gap"></span>
    <label class="sh-search">
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-search"/></svg>
      <input type="search" data-search placeholder="搜索记录" value="${escapeHtml(state.search)}" spellcheck="false" />
    </label>
    <button type="button" class="sh-btn" data-act="save" title="保存到本地（Ctrl+S）">${drafts.size ? '● 保存' : '保存'}</button>
    <button type="button" class="sh-btn is-primary" data-act="new-row">＋ 新建记录</button>
  </div>
  ${filterBarHtml(filterChips, sortChip)}`;
}

function renderSheet({ resetScroll = false } = {}) {
  const sheet = state.sheet;
  if (!sheet) { renderLibrary(); return; }
  // 全量重排会把滚动位置打回顶部。改个格式、隐藏一列就跳回第一行，
  // 长表根本没法用。这里先记住位置，重排完再补回来。
  const prevScroll = resetScroll ? null : captureScroll();
  clearSelection();
  const task = state.tasks.find(item => String(item.id) === String(sheet.task_id));
  const total = state.rows.length;
  // 状态栏报「看到几条」：折叠后子树不算可见，报 filterRows 的数会多出一截
  const shown = rowsInView().length;

  host.innerHTML = `<div class="sh-page is-sheet">
    <div class="sh-crumbs">
      <button type="button" class="sh-crumb" data-act="back">全部表格</button>
      <span class="sh-crumb-sep">/</span>
      ${task ? `<span class="sh-crumb is-muted">${escapeHtml(task.label)}</span><span class="sh-crumb-sep">/</span>` : ''}
      <span class="sh-crumb is-current">${escapeHtml(sheet.name)}</span>
      <span class="sh-crumb-gap"></span>
      <button type="button" class="sh-icon-btn" data-act="sheet-menu" aria-label="更多">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-dots"/></svg>
      </button>
    </div>

    <header class="sh-sheet-head">
      <h1 class="sh-sheet-title" data-act="rename-sheet" title="点击重命名">${escapeHtml(sheet.name)}</h1>
      <span class="sh-sheet-meta">${visibleFields().length} 字段 · ${total} 条记录</span>
      <span class="sh-save${drafts.size ? ' is-dirty' : ''}" data-save-state>${drafts.size ? `● 未保存（${drafts.size} 行）` : '已保存到本地'}</span>
    </header>

    ${toolbarHtml()}

    <div class="sh-table-wrap">
      <div class="sh-table-scroll" data-scroll>
        <table class="sh-table${hasTreeView() ? ' has-tree' : ''}" style="min-width:${tableWidth(state.fields)}px">
          ${buildColgroup(state.fields)}
          <thead>${buildHead(state.fields)}</thead>
          <tbody data-tbody></tbody>
        </table>
        <div class="sh-table-foot">
          <button type="button" class="sh-addrow" data-act="new-row">＋ 新建记录</button>
        </div>
      </div>
    </div>

    <div class="sh-status"><span data-status-text>${shown === total ? `共 ${total} 条记录` : `筛选出 ${shown} / ${total} 条`}</span></div>
  </div>`;

  // 列宽还是权重（这张表第一次在像素模型下打开）：趁 tbody 还没画，按当前实际宽度
  // 固化一次。放在画行之前是为了不闪 —— 表头和新列宽在同一帧里定下来。
  if (!state.widthPxLocked) lockColumnWidthsToPx();
  // 撤销/重做按钮：每次整页重画都会换掉节点，必须重新接一次（幂等，带 data-undo-bound 守卫）
  mountUndoControls(host);
  renderBodyRows(true);
  if (prevScroll) restoreScroll(prevScroll);
  bindScroll();
  // 整页 innerHTML 换掉后，填充柄节点跟着旧滚动容器一起被丢了。
  // 不补这一下，重绘后手柄会「消失」，直到下一次选区变化才被重新挂上。
  fillHandle?.reposition();
}

function captureScroll() {
  const scroller = host?.querySelector('[data-scroll]');
  return scroller ? { top: scroller.scrollTop, left: scroller.scrollLeft } : null;
}

// 行是分块渲染的，直接写 scrollTop 会被夹到 0：
// 先把块补到「高度够得到目标位置」再恢复。
function restoreScroll(prev) {
  const scroller = host?.querySelector('[data-scroll]');
  if (!scroller || !prev) return;
  let guard = 0;
  const limit = Math.min(state.rowTotal, ROW_LIMIT_HINT);
  while (
    scroller.scrollHeight < prev.top + scroller.clientHeight &&
    state.rendered < limit &&
    guard < ROW_LIMIT_HINT
  ) {
    renderBodyRows(false);
    guard += 1;
  }
  scroller.scrollTop = prev.top;
  scroller.scrollLeft = prev.left;
}

function renderBodyRows(reset) {
  const tbody = host?.querySelector('[data-tbody]');
  if (!tbody) return;
  // 必须用 rowsInView()（建过森林、去过折叠的可见序列），不能用 filterRows()：
  // filterRows 是平铺全量，折叠起来的分支照样在列表里 —— 结果就是
  // 「点了折叠，子项还在」，而且子项的层级 meta 在森林里已经不存在，
  // 于是它被画成根行（无缩进），DOM 行号与 rowAt() 的索引从此整体错位。
  const list = rowsInView();
  // 同一份快照：行和 meta 必须来自同一次计算，否则中途 viewCache 被重建
  // （换视图、改筛选、折叠状态的异步落地）就会再错位一次。
  const metaMap = viewCache.meta;

  if (reset) {
    tbody.innerHTML = '';
    cellEls = new Map();
    state.rendered = 0;
    state.rowTotal = list.length;
  }
  if (!list.length) {
    if (reset) {
      tbody.innerHTML = `<tr class="sh-empty-row"><td colspan="${visibleFields().length + 2}">
        <div class="sh-table-empty">
          <div class="sh-empty-title">还没有记录</div>
          <div class="sh-empty-desc">点下面的「新建记录」，或者直接在第一行写。</div>
        </div>
      </td></tr>`;
    }
    return;
  }

  const start = state.rendered;
  const end = Math.min(start + CHUNK, list.length, ROW_LIMIT_HINT);
  if (start >= end) return;
  const html = list
    .slice(start, end)
    .map((row, offset) =>
      buildRow(row, state.fields, start + offset + 1, {
        notes: notesForRecord(row.id),
        // 关联列：整表一次性查好的 id → 标题（见 reloadRelationTitles）
        relationTitles: state.relationTitles,
        tree: treeMetaIn(metaMap, row),
      })
    )
    .join('');
  // 索引只补这一块新加的格子：以前每加载 60 行就全表 querySelectorAll 重建一次，
  // 5000 行的表滚到底等于把已渲染的几万个格子重复扫了 80 遍（O(n²)）。
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const fragment = tpl.content;
  const newRows = [...fragment.querySelectorAll('.sh-row')];
  fragment.querySelectorAll('.sh-cell[data-rowindex]').forEach(el => {
    cellEls.set(`${el.dataset.rowindex}:${el.dataset.col}`, el);
  });
  tbody.appendChild(fragment);
  state.rendered = end;
  // 行高 / 裁剪只量新加的这一块：syncAutoRows(tbody) 会把前面已经滚过去的
  // 几百上千行重新量一遍（每块都量 → 滚到底也是 O(n²) 次布局读取）。
  const chunkScope = {
    matches: () => false,
    closest: () => null,
    querySelectorAll: selector =>
      selector === '.sh-row' ? newRows : newRows.flatMap(row => [...row.querySelectorAll(selector)]),
  };
  // 折行行数要按「这一刻的实际高度」修正：附件图片还没解码完时行矮，
  // 后面每次 img load 会再修正一次（见 initSheetPage 里的捕获监听）。
  // 自动行先补一次「内容高度」（含图片），再算裁剪行数。
  syncAutoRows(chunkScope);
  syncClamps(chunkScope);
}

function bindScroll() {
  const scroller = host?.querySelector('[data-scroll]');
  if (!scroller) return;
  scroller.addEventListener('scroll', () => {
    if (scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 320) return;
    renderBodyRows(false);
  });
  // 首屏不足一屏时补齐，避免空着大半屏却没有滚动条可触发
  requestAnimationFrame(() => {
    if (scroller.scrollHeight <= scroller.clientHeight + 8) renderBodyRows(false);
  });
}

// ==========================================
// 数据装载
// ==========================================

async function refreshSheets() {
  // 读失败只提示、不抛：列表读不出来不该把「刚建好的表」也一起回滚掉。
  try {
    state.sheets = await listSheets();
    state.tasks = await listTasks();
    // 挂载点可能是一条表格行（record），todos 里查不到它 —— 名字单独取一份，
    // 否则库视图会把「挂在一行记录上的表」写成「已删除的任务」。
    const anchors = state.sheets.map(item => item.task_id).filter(id => Number(id) > 0);
    state.anchorTitles = anchors.length ? await listAnchorTitles(anchors) : new Map();
  } catch (error) {
    toast(`读取表格列表失败：${error?.message || error}`, 'danger');
  }
  try { state.fieldIndex = await listAllFields(); } catch (error) { state.fieldIndex = new Map(); }
  // 备注是列表上的一行字，读失败不该让列表报错 —— 退化成「只有表名」。
  try { state.sheetNotes = await listSheetNotes(); } catch (error) { state.sheetNotes = new Map(); }
  notifySheetList();
}

// 表格列表变化（新建 / 重命名 / 删除 / 首次加载）时通知宿主重画表 tab 条。
// 宿主是 main.js 的 setupRecordsView —— 它不认识 sheet 内部状态，只认这份摘要。
let sheetListListener = null;

function notifySheetList(meta) {
  if (!sheetListListener) return;
  try {
    sheetListListener(getSheetList(), meta || null);
  } catch (error) {
    console.warn('表格列表回调失败', error);
  }
}

export function onSheetListChange(listener) {
  sheetListListener = typeof listener === 'function' ? listener : null;
}

export function getSheetList() {
  // kind / viewCount 一起带出去：宿主（main.js）要用 kind 区分预置表、
  // 用 viewCount 决定列表上写不写「N 个视图」。以前这里只给四个字段，
  // 宿主拿不到身份就只能靠 key 前缀特判，正是「基础表不像普通表」的来源之一。
  return (state.sheets || []).map(item => ({
    id: item.id,
    name: item.name,
    kind: item.kind || 'table',
    task_id: item.task_id ?? null,
    fieldCount: Number(item.field_count) || 0,
    rowCount: Number(item.row_count) || 0,
    viewCount: Number(item.view_count) || 0,
    // 列表上显示的那行字：有备注写备注，没有就什么都不写（见 main.js renderLibrary）
    note: state.sheetNotes.get(String(item.id)) || '',
  }));
}

export function currentSheetId() {
  return state.sheet ? state.sheet.id : null;
}

/**
 * 只把表列表拉一遍并返回摘要，不打开任何表。
 * 表格页的「表库」列表用它刷新字段数/记录数 —— 宿主不认识 sheet 内部状态，
 * 只认这份 {id,name,fieldCount,rowCount} 摘要。
 */
export async function refreshSheetList() {
  if (!isSheetStoreReady()) return [];
  await refreshSheets();
  return getSheetList();
}

/**
 * 从外部切到某张自建表。
 * 宿主只需要「切过去」这一个动作，库视图（renderLibrary）在并列 tab 下没有位置，
 * 所以这里不做 state.view === 'library' 的判断 —— 直接进表。
 */
export async function openSheetTab(sheetId) {
  if (!isSheetStoreReady()) return;
  if (!host) host = document.getElementById('sheet-app');
  if (!host) return;
  if (!state.sheets.length) await refreshSheets();
  await openSheet(sheetId);
}

/**
 * 丢掉当前表格的未保存改动，并把内存里的行重新读回库里的样子。
 * 用在「离开」时用户选了「不保存，直接离开」之后：不读回来，
 * 页面上还留着那几行改过的值，回来一看像是已经保存过了。
 */
export async function discardSheetEdits() {
  if (!isSheetStoreReady() || !state.sheet) return;
  drafts.clear();
  try {
    state.rows = await readTableRows(state.sheet);
    drafts.reset(state.rows);
    state.rowsToken += 1;
    renderSheet();
  } catch (error) {
    console.error('[sheetPage] 丢弃草稿后重读失败', error);
  }
}

/** 把当前表格的草稿落库（离开表格视图 / 切到看板/画廊/日历前调）。返回 false = 保存失败。 */
export async function flushSheetEdits() {
  if (!isSheetStoreReady() || !state.sheet) return true;
  if (!drafts.dirty) return true;
  return savePendingRows({ silent: true });
}

/**
 * 别的形态（看板/画廊/日历）可能改过同一张表的行：切回表格前重读一遍，
 * 否则表格还拿着切走前的旧行 / 旧草稿，下一次保存会把别处的改动覆盖掉。
 */
export async function refreshSheetView() {
  if (!isSheetStoreReady() || !state.sheet) return true;
  const saved = await flushSheetEdits();
  if (!saved) return false;
  await reloadFields();
  await reloadRows();
  renderSheet();
  return true;
}

/**
 * 定位到某张表的某一行（Ctrl+K 的表格结果、从关联跳回表）。
 *
 * 三层遮挡都要拆掉，否则「定位了但看不见」：
 *   ① 不在那张表 → 先打开它；
 *   ② 被筛选 / 搜索藏起来 → 清掉条件再来一次；
 *   ③ 挂在折叠的父行下面 → 把祖先链展开。
 * 最后才选中并滚动过去。行是分块渲染的，grid.focus 自己会补块（见 createGrid.focus）。
 *
 * @returns {Promise<boolean>} 真找到了没
 */
export async function locateRow(tableId, rowId) {
  if (!isSheetStoreReady() || tableId == null || rowId == null) return false;
  if (!state.sheets.length) await refreshSheets();
  if (!state.sheet || String(state.sheet.id) !== String(tableId)) {
    await openSheetTab(tableId);
  }
  if (!state.sheet || String(state.sheet.id) !== String(tableId)) return false;

  const indexOf = () => rowsInView().findIndex(row => String(row.id) === String(rowId));
  let index = indexOf();

  if (index < 0 && (state.filters.length || state.search || presetQuick.mode !== 'all' || presetQuick.tag || presetQuick.sub)) {
    state.filters = [];
    state.search = '';
    resetPresetQuick();
    renderSheet({ resetScroll: true });
    index = indexOf();
  }

  if (index < 0) {
    // 还找不到：可能在被折叠的父行下面。把祖先链展开（只动内存，不写进偏好 ——
    // 定位是一次性的，不该顺手改掉用户排好的折叠状态）。
    const target = state.rows.find(row => String(row.id) === String(rowId));
    if (target) {
      const collapsed = new Set(effectiveCollapsed(filterRows(state.rows)));
      let changed = false;
      let parentId = Number(target.parent_id);
      let guard = 0;
      while (Number.isInteger(parentId) && parentId > 0 && guard < 200) {
        if (collapsed.delete(parentId)) changed = true;
        const parent = state.rows.find(row => Number(row.id) === parentId);
        parentId = Number(parent?.parent_id);
        guard += 1;
      }
      // 祖先链本来就是展开的 → 不重画，白闪一下没有必要
      if (changed) {
        state.collapsed = collapsed;
        collapsedVersion += 1;
        renderSheet({ resetScroll: true });
        index = indexOf();
      }
    }
  }

  if (index < 0) {
    toast('没找到那一行，可能已被删除', 'info');
    return false;
  }

  const gridApi = ensureGrid();
  gridApi.select(index, 0);
  gridApi.focus(index, 0);
  return true;
}

// 「＋ 新建表」：复用原有的新建弹层（含模板 / 归属任务），
// 创建成功后 openNewSheetModal 内部会 refreshSheets + openSheet，
// tab 条通过 onSheetListChange 自动多出一项。
export function openNewSheet() {
  openNewSheetModal();
}

// 表格动作菜单（重命名 / 改所属任务 / 删除）的对外入口。
// 工作表原本把菜单挂在面包屑行的「⋯」上，tab 方案收掉面包屑后，
// 由 #sheet-more-btn 传自己的 rect 进来当锚点 —— 菜单定位逻辑不动。
export function openCurrentSheetMenu(anchorEl) {
  openSheetMenu(anchorEl);
}

async function openSheet(sheetId, options = {}) {
  const sheet = state.sheets.find(item => String(item.id) === String(sheetId));
  if (!sheet) return;
  // 重读前先处理这张表的草稿：reloadRows / drafts.reset 会整份重读，
  // 带着草稿重开等于把用户的改动静默扔掉。有未保存改动 → 三选一（保存 / 不保存 / 取消），
  // 不再静默保存。选「不保存」时先把内存改回去、再读新表。
  if (drafts.dirty) {
    const verdict = await askBeforeLeave();
    if (verdict === 'cancel') {
      toast('表格还有未保存的改动，先留在当前表', 'info');
      return;
    }
    if (verdict === 'discard') drafts.clear();
  }
  // 换表就清掉抽屉跳转栈：别的表里的「上一条记录」与这里无关，
  // 留着只会让 Esc 把人带回一张不相干的记录上。
  if (String(state.sheet?.id ?? '') !== String(sheet.id)) resetNav();
  state.sheet = sheet;
  state.filters = [];
  state.sorts = [];
  state.search = '';
  // 快捷筛选也归零：切到另一张表还挂着「今天」会让人以为那张表空的
  resetPresetQuick();
  state.fields = await readTableFields(sheet);
  state.rows = await readTableRows(sheet);
  // 刚从头读的表：这就是库里的样子。不重建基线，「撤销回原值」会一直显示未保存。
  drafts.reset(state.rows);
  // 列宽模型：老表是权重，得在首次渲染时固化一次（见 lockColumnWidthsToPx）。
  // 标记读失败就当成「没固化过」：重固化一次无害（按当前宽度再写一遍），
  // 反过来把没固化的表当已固化，列会一直是按像素解释的权重，宽度就乱了。
  state.widthPxLocked = false;
  try {
    state.widthPxLocked = await isColumnWidthPx(sheet.id);
  } catch (error) {
    console.warn('[sheetPage] 读列宽标记失败', error);
  }
  state.rowsToken += 1;
  // 折叠偏好按表存（settings），换表必须换一份：A 表折叠的行 id
  // 落到 B 表上会随机藏掉几行，看起来像数据丢了。
  state.collapsed = null;
  state.collapsedSheetId = String(sheet.id);
  try {
    const saved = await getSheetCollapsed(sheet.id);
    if (saved) state.collapsed = new Set(saved);
  } catch (error) {
    console.warn('[sheetPage] 读取折叠状态失败', error);
  }
  collapsedVersion += 1;
  // 附件列要画本行挂着的笔记：一次取全量映射，别在每格渲染里 await
  await reloadRecordNotes();
  state.view = 'sheet';
  // 换了一张表：必须回到顶部，不能沿用上一张表的滚动位置
  renderSheet({ resetScroll: true });
  // 通知宿主：meta.autoOpen 只在「刚建好一张表」时为真 ——
  // 宿主据此把界面带进表内；普通刷新（改名/删除/开关表）不该动用户的当前位置。
  notifySheetList({ autoOpen: !!options.autoOpen });
}

async function backToLibrary() {
  closeAllPanels();
  // 回库前问一句：有未保存改动 → 保存 / 不保存 / 取消。库里显示的是库里的数，
  // 带着没保存的改动回去会显示旧值，所以不保存就要真的丢掉草稿。
  if (drafts.dirty) {
    const verdict = await askBeforeLeave();
    if (verdict === 'cancel') return;
    if (verdict === 'discard') drafts.clear();
  }
  state.view = 'library';
  state.sheet = null;
  state.fields = [];
  state.rows = [];
  drafts.clear();
  refreshSheets().then(render).catch(() => render());
}

async function reloadFields() {
  state.fields = await readTableFields(state.sheet);
}

async function reloadRows() {
  // 结构变了要重读：草稿还没落库就先写下去，否则重读会把它盖掉
  if (drafts.dirty) await savePendingRows({ silent: true });
  state.rows = await readTableRows(state.sheet);
  drafts.reset(state.rows);
  state.rowsToken += 1;
  await reloadRelationTitles();
}

/**
 * 关联列的胶囊要写「对方那一行的标题」，而目标行通常不在本表里。
 * 必须在整表渲染之前一次性查好（一条 IN SQL）：渲染是同步的，
 * 逐格 await 会把表格画成一片「加载中」，而先画 #id 再补标题会闪。
 */
async function reloadRelationTitles() {
  const relationFields = state.fields.filter(field => field.type === 'relation');
  if (!relationFields.length) {
    state.relationTitles = new Map();
    return;
  }
  const ids = new Set();
  for (const row of state.rows) {
    for (const field of relationFields) {
      for (const id of normalizeRelationIds(row.values?.[field.key])) ids.add(id);
    }
  }
  if (!ids.size) {
    state.relationTitles = new Map();
    return;
  }
  try {
    state.relationTitles = await listRecordBriefs([...ids]);
  } catch (error) {
    // 读不出标题不该把表格带崩，也不该把每一格都画成「已删除」：
    // 退化成 #id，人还能认出是哪条，点进去照样能看。
    console.warn('[sheetPage] 读取关联标题失败', error);
    state.relationTitles = new Map([...ids].map(id => [String(id), { title: `#${id}`, deleted: false }]));
  }
}

// ==========================================
// 单元格编辑
// ==========================================

// 草稿层：单元格改动先进内存，Ctrl+S / 点「保存」才落库。
//
// 为什么改成显式保存：以前每敲一个字就写一次库，用户既没有「还没保存」的知觉，
// 也没有「不改了」的退路；改列类型时还会和写到一半的值打架。现在保存之前所有改动
// 都只在 state.rows 里，连撤销/重做也全在内存完成 —— 撤销一下不再等于「又写一次库」。
//
// 脏/净的判断整个在 pendingEdits 里（含「撤回到原值就不算脏」的基线比对），
// 这里只把它接到工具条上。别在别处再自己数行数 —— 数出来的一定会和基线不一致。
const drafts = createPendingEdits({
  onChange: dirty => (dirty ? markDirty() : markSaved()),
});

function writeRow(row) {
  drafts.write(row);
  return Promise.resolve();
}

/**
 * 真正落库的时刻。按入队顺序写，写完清空草稿。
 * @param {{silent?:boolean}} [opts] silent = 不弹「已保存」（换表 / 退出前自动刷盘用）
 */
async function savePendingRows({ silent = false } = {}) {
  if (!drafts.dirty) {
    if (!silent) toast('没有需要保存的更改', 'info');
    return true;
  }
  const sheet = state.sheet;
  if (!sheet) return false;
  const rows = drafts.rows();
  // 拍在 await 之前：保存这几百毫秒里用户接着敲的那一行，不能算成已落库
  const saved = drafts.signatures();
  markSaving();
  try {
    for (const row of rows) await saveTableRow(sheet, row, row.values);
    drafts.settle(saved);
    await touchSheet(sheet.id);
    if (drafts.dirty) markDirty();
    else markSaved();
    if (!silent) toast(rows.length === 1 ? '已保存' : `已保存 ${rows.length} 行`);
    return true;
  } catch (error) {
    markSaved();
    markDirty();
    toast(`保存失败：${error?.message || error}`, 'danger');
    return false;
  }
}

// 关窗前要问一句、Ctrl+S 要能落库 —— 都从这里取「表格有没有未保存的改动」
registerDirtySource({
  name: 'sheet',
  hasPending: () => drafts.dirty,
  save: () => savePendingRows({ silent: true }),
  describe: () => (state.sheet && drafts.dirty
    ? `表格「${state.sheet.name}」还有 ${drafts.size} 行改动没保存`
    : ''),
});

async function commitCell(field, row, cellEl, value) {
  const previous = row.values[field.key];
  // 编辑器常常「打开又原样提交」，不判等会让撤销栈里塞满空步骤
  if (sameCellValue(previous, value)) {
    focusIfIdle(cellEl);
    return;
  }
  drafts.markBaseline(row); // 「库里的样子」要在改之前记（已在册的不覆盖）
  row.values[field.key] = value;
  if (cellEl) cellEl.innerHTML = renderCell(field, value, cellCtx(field, row));
  // 只进草稿，不写库（Ctrl+S / 保存按钮才落库）
  await writeRow(row);
  registerCellUndo(
    [{ row, field, before: previous, after: value }],
    `${field.label || '单元格'} 改值`,
    state.sheet?.id
  );
  // 编辑器被移除后焦点会落到 body，随后 Delete / ↑↓ / Enter 全部失灵。
  // 只在「没人接手焦点」时把焦点还给单元格；用户点去别处就不抢。
  focusIfIdle(cellEl);
}

function focusIfIdle(cellEl) {
  if (!cellEl || !cellEl.isConnected) return;
  const active = document.activeElement;
  if (active && active !== document.body) return;
  cellEl.focus?.({ preventScroll: true });
}

/* ───────────── 单元格改动的撤销 ───────────── */

function isEmptyCellValue(value) {
  return value === undefined || value === null || value === ''
    || (Array.isArray(value) && value.length === 0);
}

function sameCellValue(a, b) {
  if (isEmptyCellValue(a) && isEmptyCellValue(b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) return JSON.stringify(a) === JSON.stringify(b);
  return String(a) === String(b);
}

/**
 * 批量写单元格并重画受影响的格子。
 * 不整表重排：renderSheet 会把滚动位置和选区一起丢掉，撤销一下就不知道自己在哪了。
 */
async function applyCellBatch(items, sheetId) {
  if (!items.length) return;
  const map = new Map();
  for (const item of items) {
    item.row.values[item.field.key] = item.value;
    map.set(`${item.row.id}:${item.field.key}`, item);
  }
  // 网格自己先画（这条路径从撤销功能第一天就在用，别换成「只发事件」等别人画：
  // 事件监听器一旦没注册上，整个撤销就变成「数据变了、屏幕没变」）
  if (!sheetId || String(state.sheet?.id) === String(sheetId)) {
    host?.querySelectorAll('.sh-cell[data-row][data-key]').forEach(el => {
      if (el.classList.contains('ft-cell-editing')) return;
      const hit = map.get(`${el.dataset.row}:${el.dataset.key}`);
      if (hit) el.innerHTML = renderCell(hit.field, hit.value, cellCtx(hit.field, hit.row));
    });
  }
  // 撤销/重做也走草稿：改完还在内存里，用户愿意的话可以再按 Ctrl+S 落库。
  // 行可能被筛选掉、或还落在未渲染的分块里 —— 那就只改内存，下次 loadRows 自然是最新的。
  const staged = new Set();
  for (const item of items) {
    if (staged.has(item.row)) continue;
    staged.add(item.row);
    await writeRow(item.row);
  }
  // 再广播一次：网格画完了（gridPainted），但抽屉里的卡片/标题还没人管
  window.dispatchEvent(new CustomEvent('wr:cells-changed', {
    detail: {
      gridPainted: true,
      sheetId: sheetId ?? null,
      items: items.map(item => ({ rowId: item.row.id, key: item.field.key, value: item.value })),
    },
  }));
}
/**
 * 单元格改动登记到全局撤销栈。
 * changes = [{ row, field, before, after }]
 * 一次批量操作（粘贴一块 / 清空选区 / Ctrl+X）合成一步 —— 和 Excel 一致：
 * Ctrl+Z 撤掉的是「刚才那次粘贴」，不是粘贴里的某一格。
 */
function registerCellUndo(changes, label, sheetId) {
  const list = changes.filter(item => !sameCellValue(item.before, item.after));
  if (!list.length) return;
  const target = sheetId ?? state.sheet?.id;
  undoStack.push({
    label,
    undo: () => applyCellBatch(list.map(item => ({ row: item.row, field: item.field, value: item.before })), target),
    redo: () => applyCellBatch(list.map(item => ({ row: item.row, field: item.field, value: item.after })), target),
  });
}

/* ───────────── 行 / 列改动的撤销 ─────────────
 * 单元格只是「内容」。用户按 Ctrl+Z 时要撤掉的是「我刚才做的那件事」——
 * 包括新建一列、删掉一行、把子项提到上一级。这些操作以前一律没进栈，
 * 于是 Ctrl+Z 会跳过它们去撤更早的单元格编辑，表现就是「撤不动」。
 */

/** 字段（列）的完整定义快照 —— 撤销要用它整份放回去，key 不能变。 */
function fieldSnapshot(field) {
  if (!field || !field.key) return null;
  return {
    id: field.id ?? null,
    key: field.key,
    label: field.label || field.key,
    type: field.type || 'text',
    options: field.options ?? null,
    width: field.width ?? null,
    sort: Number(field.sort) || 0,
    visible: field.visible == null ? 1 : (Number(field.visible) ? 1 : 0),
    builtin: field.builtin == null ? 0 : Number(field.builtin),
  };
}

async function afterFieldChange() {
  await reloadFields();
  renderSheet();
}

/** 新建列：撤销 = 删掉定义（值还在 record.custom 里，重做时自己回来）。 */
function registerFieldCreateUndo(snapshot) {
  if (!snapshot) return;
  undoStack.push({
    label: `新建列「${snapshot.label}」`,
    undo: async () => { await deleteField(snapshot.id); await afterFieldChange(); },
    redo: async () => { await restoreTableField(state.sheet, snapshot); await afterFieldChange(); },
  });
}

/** 删列：撤销 = 把定义整份插回去 —— 同一个 key 一回来，那一列的值得立刻重新显示。 */
function registerFieldDeleteUndo(snapshot, label) {
  if (!snapshot) return;
  undoStack.push({
    label: label || `删除列「${snapshot.label}」`,
    undo: async () => { await restoreTableField(state.sheet, snapshot); await afterFieldChange(); },
    redo: async () => { await deleteField(snapshot.id); await afterFieldChange(); },
  });
}

/** 改列（改名 / 改类型 / 改选项）：两个状态互相 patch。 */
function registerFieldEditUndo(before, after) {
  if (!before || !after) return;
  const unchanged = before.label === after.label
    && before.type === after.type
    && String(before.options ?? '') === String(after.options ?? '');
  if (unchanged) return;
  const patchOf = snap => ({ label: snap.label, type: snap.type, options: snap.options });
  undoStack.push({
    label: `改列「${after.label}」`,
    undo: async () => { await patchField(before.id, patchOf(before)); await afterFieldChange(); },
    redo: async () => { await patchField(after.id, patchOf(after)); await afterFieldChange(); },
  });
}

/** 新建行：撤销 = 软删，重做 = 恢复（值、sort、父行一起回来）。 */
function registerRowCreateUndo(rowId, label) {
  if (rowId == null) return;
  undoStack.push({
    label: label || '新建记录',
    undo: async () => { await deleteRow(rowId); await reloadRows(); renderSheet(); },
    redo: async () => { await restoreRecord(rowId); await reloadRows(); renderSheet(); },
  });
}

/**
 * 删行：撤销 = 恢复这一行 **并把它原来的子项挂回去**。
 * deleteRow 会把子项提到上一级，只 restoreRecord 的话子项永远留在祖父下面，
 * 用户看到的是「撤销了，但层级散了」。
 */
function registerRowDeleteUndo(rowId, childLinks, label) {
  if (rowId == null) return;
  const links = Array.isArray(childLinks) ? childLinks : [];
  undoStack.push({
    label: label || '删除记录',
    undo: async () => {
      await restoreRecord(rowId);
      for (const link of links) await setRowParent(link.id, link.parent_id);
      await reloadRows();
      renderSheet();
    },
    redo: async () => {
      await deleteRow(rowId);
      await reloadRows();
      renderSheet();
    },
  });
}

/** 改父行（提升一级这类）：父子两个状态互相切。 */
function registerRowParentUndo(rowId, beforeParent, afterParent, label) {
  if (rowId == null) return;
  const before = Number(beforeParent) > 0 ? Number(beforeParent) : null;
  const after = Number(afterParent) > 0 ? Number(afterParent) : null;
  if (before === after) return;
  undoStack.push({
    label: label || '调整层级',
    undo: async () => { await setRowParent(rowId, before); await reloadRows(); renderSheet(); },
    redo: async () => { await setRowParent(rowId, after); await reloadRows(); renderSheet(); },
  });
}

function startCellEdit(field, row, cellEl, opts = {}) {
  if (!cellEl || cellEl.classList.contains('ft-cell-editing')) return;
  if (field.type === 'attachment') {
    openAttachmentEditor(cellEl, field, row);
    return;
  }
  // 笔记列没有可编辑的值：双击有笔记就开第一篇，空的直接挑一篇挂上
  if (field.type === 'note') {
    const notes = notesForRecord(row.id) || [];
    if (notes.length) void openNoteFromTable(notes[0].relPath || notes[0].rel_path);
    else void openNotePicker(cellEl, row);
    return;
  }
  openCellEditor(cellEl, field, row.values[field.key], {
    getOptions: () => fieldOptionsList(field),
    // 表格内的日期统一走自研选择器：日 / 分 / 秒三档，每一格可以不一样
    openDatePicker: (targetCell, targetField, currentValue, opts = {}) => {
      openDatePicker(targetCell, {
        value: currentValue,
        precision: opts.precision || 'minute',
        onPick: pick => {
          Promise.resolve(opts.commit ? opts.commit(pick) : commitCell(field, row, cellEl, pick)).catch(() => {});
        },
        onClear: () => {
          Promise.resolve(opts.commit ? opts.commit('') : commitCell(field, row, cellEl, '')).catch(() => {});
        },
        onClose: () => opts.done?.(),
      });
    },
    ensureOption: async (targetField, label) => {
      const text = String(label || '').trim();
      if (!text) return null;
      const options = fieldOptionsList(targetField);
      const exists = options.find(item => item.label === text);
      if (exists) return exists;
      const next = [...options, { value: `v${Date.now().toString(36).slice(-5)}`, label: text, color: '#60a5fa' }];
      await patchField(targetField.id, { options: serializeOptions(next) });
      targetField.options = serializeOptions(next);
      return next[next.length - 1];
    },
    commit: value => commitCell(field, row, cellEl, value),
    toast,
    placeholder: cellCtx(field).placeholder,
    onSettled: () => focusIfIdle(cellEl),
    // 关联字段：候选行来自「字段配置里指向的那张表」，点开面板时才查 ——
    // 表格本身不需要这份数据，提前拉一遍等于每次滚动都多打一次库。
    loadTargets: () => listRelationTargets(relationConfig(field).targetSheetId),
  });

  // Excel 的「直接敲字覆盖」：选中一格后打第一个字符，编辑器起来时里面只有这个字符，
  // 光标跟在它后面。旧表（tablePage.js）认 opts.char，合流到 sheetPage 时漏接了 ——
  // 结果在基础表里选中一格直接打字，字会凭空消失，只剩原来的内容。
  const typed = opts.char;
  if (typed != null && typed !== '') {
    const input = cellEl.querySelector('.ft-inline-input');
    if (input && (input.tagName === 'INPUT' || input.tagName === 'TEXTAREA')) {
      input.value = String(typed);
      const end = input.value.length;
      try { input.setSelectionRange(end, end); } catch (error) { /* 忽略 */ }
    }
  }
}

// ---- 图片单元格：粘贴 / 选择 / 删除 ----
// 落盘白名单 / 图片尺寸 / 系统选择框都搬到了 attachmentOps.js ——
// 基础表（tablePage）要插同一批图片，两处各写一份白名单必然漂移。
// 这里只留 ui 层：面板、拖拽、单元格刷新。

// 单元格级追加：有内容的附件格右下角「＋」走这里；空格的双击也走这里
async function appendAttachments(field, row, cellEl, { replace = false } = {}) {
  const items = await pickAttachmentItems();
  if (!items.length) return;
  const base = replace ? [] : Array.isArray(row.values[field.key]) ? [...row.values[field.key]] : [];
  await commitCell(field, row, cellEl, [...base, ...items]);
  clearSelection();
  renderSheet();
  toast(`已添加 ${items.length} 个附件`);
}

function openAttachmentEditor(cellEl, field, row) {
  const current = Array.isArray(row.values[field.key]) ? [...row.values[field.key]] : [];

  const panel = openPopoverSimple(cellEl, `
    <div class="sh-img-zone" data-zone>
      <svg class="wr-icon" aria-hidden="true"><use href="#ic-image"/></svg>
      <div class="sh-img-zone-text">Ctrl+V 粘贴截图，或把图片拖进来</div>
    </div>
    <div class="sh-img-list" data-list></div>
    <div class="sh-panel-foot">
      <button type="button" class="sh-linkbtn" data-pick title="图片会复制进应用目录，其他文件只保存链接">添加附件…</button>
      <span class="sh-foot-gap"></span>
      <button type="button" class="sh-btn" data-done>完成</button>
    </div>`);

  const listEl = panel.querySelector('[data-list]');
  const paintList = () => {
    listEl.innerHTML = current.length
      ? current
          .map((item, index) =>
            item.kind === 'file'
              ? `<span class="sh-img-item is-file" title="${escapeHtml(item.path)}">
                  <span class="sh-file-tile">${escapeHtml(item.name || String(item.path).split(/[\\/]/).pop() || '文件')}</span>
                  <button type="button" class="sh-img-del" data-remove="${index}" aria-label="移除">×</button>
                </span>`
              : `<span class="sh-img-item">
                  <img src="${escapeHtml(convertSrc(item.path))}" alt="${escapeHtml(item.name || '')}" />
                  <button type="button" class="sh-img-del" data-remove="${index}" aria-label="移除">×</button>
                </span>`
          )
          .join('')
      : '<div class="sh-img-empty">还没有图片或文件</div>';
  };
  paintList();

  const commitNow = async () => {
    await commitCell(field, row, cellEl, current);
    paintList();
  };

  const addFiles = async files => {
    const all = [...files];
    const images = all.filter(file => file.type.startsWith('image/'));
    if (!images.length) {
      if (all.length) toast('普通文件请点面板底部「添加附件…」，只保存链接、不复制文件', 'info');
      return;
    }
    if (images.length < all.length) toast('非图片文件已跳过，请用「添加附件…」添加链接', 'info');
    panel.classList.add('is-busy');
    try {
      for (const file of images) {
        // 顺序落盘，避免并发写同一个目录时文件名撞车
        const item = await storeImageFile(file);
        current.push(item);
      }
      await commitNow();
      toast(`已放入 ${images.length} 张图片`);
    } catch (error) {
      toast(`图片保存失败：${error?.message || error}`, 'danger');
    } finally {
      panel.classList.remove('is-busy');
    }
  };

  panel.querySelector('[data-pick]')?.addEventListener('click', async () => {
    const items = await pickAttachmentItems();
    if (!items.length) return;
    current.push(...items);
    await commitNow();
    toast(`已添加 ${items.length} 个附件`);
  });
  panel.querySelector('[data-zone]')?.addEventListener('click', async () => {
    const items = await pickAttachmentItems();
    if (!items.length) return;
    current.push(...items);
    await commitNow();
    toast(`已添加 ${items.length} 个附件`);
  });
  // 只收浮层：附件面板是从抽屉里点开的，别把抽屉一起收走
  panel.querySelector('[data-done]')?.addEventListener('click', () => closeFloats());
  listEl.addEventListener('click', async event => {
    const index = event.target.closest('[data-remove]')?.dataset.remove;
    if (index == null) {
      const img = event.target.closest('img');
      if (img) {
        const gallery = [...listEl.querySelectorAll('img')].map(item => ({
          src: item.getAttribute('src'),
          name: item.getAttribute('alt') || '',
        }));
        openImagePreview(img.getAttribute('src'), img.getAttribute('alt') || '', gallery);
      }
      return;
    }
    current.splice(Number(index), 1);
    await commitNow();
  });

  const onPaste = event => {
    const items = event.clipboardData?.items;
    if (!items) return;
    const files = [...items].filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(Boolean);
    if (!files.length) return;
    event.preventDefault();
    addFiles(files);
  };
  const onDragOver = event => { event.preventDefault(); panel.querySelector('[data-zone]')?.classList.add('is-hot'); };
  const onDragLeave = () => panel.querySelector('[data-zone]')?.classList.remove('is-hot');
  const onDrop = event => {
    event.preventDefault();
    panel.querySelector('[data-zone]')?.classList.remove('is-hot');
    addFiles(event.dataTransfer?.files || []);
  };

  document.addEventListener('paste', onPaste);
  panel.addEventListener('dragover', onDragOver);
  panel.addEventListener('dragleave', onDragLeave);
  panel.addEventListener('drop', onDrop);
  panel._cleanup = () => {
    document.removeEventListener('paste', onPaste);
    panel.removeEventListener('dragover', onDragOver);
    panel.removeEventListener('dragleave', onDragLeave);
    panel.removeEventListener('drop', onDrop);
  };
}

// 简化版浮层：不依赖 sheetPanels 的 anchor 逻辑（锚点是单元格，带滚动偏移）
// 导出给宿主用（视图页签的 ⋯ 菜单）：全局只有一套浮层状态，
// 各自再造一个会互相压不住、关不掉。
// panelClass 默认沿用附件面板那套宽度；小菜单传 'sh-attmenu' 就只吃 .sh-pop 的基础样式。
export function openPopoverSimple(anchorEl, html, panelClass = 'sh-imgpanel') {
  // 只收浮层，不动抽屉 —— 详见 sheetPanels 顶部关于两层的说明
  closeFloats();
  const el = document.createElement('div');
  el.className = panelClass ? `sh-pop ${panelClass}` : 'sh-pop';
  el.innerHTML = html;
  document.body.appendChild(el);

  const rect = anchorEl.getBoundingClientRect();
  const width = el.offsetWidth || 280;
  const height = el.offsetHeight || 240;
  let left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
  let top = rect.bottom + 6;
  if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 6);
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;

  const onOutside = event => {
    if (el.contains(event.target) || anchorEl.contains(event.target)) return;
    closeFloats();
  };
  const onKey = event => { if (event.key === 'Escape') closeFloats(); };
  document.addEventListener('mousedown', onOutside, true);
  document.addEventListener('keydown', onKey, true);

  // 注册成浮层层：叠在抽屉上，关它不牵连抽屉
  registerActivePanel({ el, onOutside, onKey, onClose: () => el._cleanup?.() }, 'float');
  return el;
}

// 浮层是全局单例状态（同一时刻只该有一个），关闭入口也要跟着导出，
// 否则宿主开了菜单没有办法在动作执行前把它收掉。
export { closeAllPanels };

// ==========================================
// 行操作
// ==========================================

// 预置表「新建一行」的既定形状。老的基础表就是这么写的（今天 + 未分类 + 待开始），
// 不照做的话新行会显示成「时间空、状态空」—— 同一张表两种新建结果。
function presetNewRowValues() {
  const now = new Date();
  const pad = value => String(value).padStart(2, '0');
  return {
    text: '',
    tag: '未分类',
    status: 'pending',
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
  };
}

async function addRow() {
  // 自建表：建出来就是一行空记录，不预填任何字段值（所见即所得：建出来什么样就是什么样）
  // 预置表：它是一条「工作记录」，有既定形状，见 presetNewRowValues。
  const values = state.sheet?.kind === 'preset' ? presetNewRowValues() : {};
  let id = null;
  try {
    id = await insertTableRow(state.sheet, values);
    await reloadRows();
    await touchSheet(state.sheet.id);
  } catch (error) {
    toast(`新建记录失败：${error?.message || error}`, 'danger');
    return;
  }
  registerRowCreateUndo(id, '新建记录');
  renderSheet();

  // 长表是分块渲染的，新记录在最后一块：先补块补到能看见它，再滚过去。
  // 以前超过 60 行时这里根本查不到元素，新建完什么都不发生。
  const cell = ensureRowRendered(id);
  if (cell) {
    cell.scrollIntoView({ block: 'nearest' });
    const field = state.fields.find(item => item.key === cell.dataset.key);
    const row = state.rows.find(item => String(item.id) === String(id));
    if (field && row) {
      if (grid && grid.sel.size() > 1) clearSelection();
      startCellEdit(field, row, cell);
    }
  }
}

// 分块渲染的表格里按 row id 找单元格；找不到就继续往下补块（最多补到上限）。
function ensureRowRendered(rowId) {
  if (rowId == null) return null;
  const selector = `.sh-cell[data-row="${CSS.escape(String(rowId))}"]`;
  let cell = host?.querySelector(selector) || null;
  const limit = Math.min(state.rowTotal, ROW_LIMIT_HINT);
  let guard = 0;
  while (!cell && state.rendered < limit && guard < ROW_LIMIT_HINT) {
    renderBodyRows(false);
    cell = host?.querySelector(selector) || null;
    guard += 1;
  }
  return cell;
}

async function removeRow(row) {
  const title = rowTitle(row.values, state.fields);
  // 有子项时必须说清楚子项去哪了 —— 用户最怕的是「删一条，连带没了一整片」。
  const children = state.rows.filter(item => Number(item.parent_id) === Number(row.id));
  // 子项会被提到上一级；撤销时要把它们原样挂回来，所以先记下原来的父行
  const childLinks = children.map(item => ({ id: item.id, parent_id: row.parent_id ?? null }));
  const hint = children.length
    ? `<p style="margin:8px 0 0;color:var(--text-muted);">它下面的 ${children.length} 个子项会提到上一级，不会被一起删除。</p>`
    : '';
  window.showModal?.(
    '删除记录',
    `<p style="margin:0;">删除「${escapeHtml(title)}」？</p>${hint}<p style="margin:8px 0 0;color:var(--text-muted);font-size:12px;">删错了按 Ctrl+Z 可以撤回。</p>`,
    null,
    async () => {
      try {
        await deleteRow(row.id);
        await reloadRows();
      } catch (error) {
        toast(`删除失败：${error?.message || error}`, 'danger');
        return false;
      }
      closeAllPanels();
      renderSheet();
      registerRowDeleteUndo(row.id, childLinks);
      toast(children.length ? `记录已删除，${children.length} 个子项已提到上一级（Ctrl+Z 可撤回）` : '记录已删除（Ctrl+Z 可撤回）');
      return true;
    },
    { danger: true, btnText: '删除' }
  );
}

/**
 * 在这一行下面加一个子项。
 *
 * 两个细节：
 *  ① 新行一出生就带 parent_id（insertTableRow 的 options），不走「先插再改父」，
 *     否则中间那一帧是条孤儿行；
 *  ② 加完必须**展开父行**，否则默认折叠状态下新建的子项立刻被藏起来，
 *     用户看到的是「点了加子项，什么也没发生」。
 */
async function addChildRow(parent) {
  if (!state.sheet || !parent) return;
  const values = state.sheet.kind === 'preset' ? presetNewRowValues() : {};
  let id = null;
  try {
    id = await insertTableRow(state.sheet, values, { parentId: parent.id });
    const parentId = Number(parent.id);
    const current = new Set(effectiveCollapsed(filterRows(state.rows)));
    if (current.has(parentId)) {
      current.delete(parentId);
      state.collapsed = current;
      if (state.sheet) await setSheetCollapsed(state.sheet.id, [...current]).catch(() => {});
    }
    await reloadRows();
    await touchSheet(state.sheet.id);
  } catch (error) {
    toast(`加子项失败：${error?.message || error}`, 'danger');
    return;
  }
  registerRowCreateUndo(id, '新建子项');
  collapsedVersion += 1;
  renderSheet();
  const cell = ensureRowRendered(id);
  if (cell) {
    cell.scrollIntoView({ block: 'nearest' });
    const field = state.fields.find(item => item.key === cell.dataset.key);
    const row = state.rows.find(item => String(item.id) === String(id));
    if (field && row) {
      if (grid && grid.sel.size() > 1) clearSelection();
      startCellEdit(field, row, cell);
    }
  }
}

/** 提升一级：交给祖父（父是根时变成根）。Excel 的「升级」就是这一下。 */
async function promoteRow(row) {
  const parentId = Number(row?.parent_id);
  if (!Number.isInteger(parentId) || parentId <= 0) return;
  const parent = state.rows.find(item => Number(item.id) === parentId);
  const grandId = Number(parent?.parent_id);
  const nextParent = Number.isInteger(grandId) && grandId > 0 ? grandId : null;
  try {
    await setRowParent(row.id, nextParent);
    await reloadRows();
    renderSheet();
    registerRowParentUndo(row.id, parentId, nextParent, '提升一级');
    toast(nextParent ? '已提升一级' : '已提升为根记录');
  } catch (error) {
    toast(`提升失败：${error?.message || error}`, 'danger');
  }
}

/**
 * 「移入其他行下…」：把**已有的**一行挂到任意一行下面。
 *
 * 为什么需要它：「加子项」只能新建一行，已有行想换位置只能删了重建 ——
 * 那等于丢掉它的创建时间和所有格内容。全应用只有这里能改已有行的 parent_id。
 *
 * 四条硬约束：
 *  ① 候选里排掉自己和自己所有后代。挂到后代下面就是成环，那几个节点从任何根
 *     都走不到；buildForest 有兜底（摘掉当根），但那是给脏数据用的，不该让
 *     用户自己走到那一步。→ 落在 recordTree.moveCandidates（有单测）
 *  ② 候选树**不受折叠影响**：折叠着就选不到里面的行，这个功能等于废了。
 *     → 同上
 *  ③ 移完要展开新父行的整条祖先链。否则行确实移过去了，却藏在一个收起来的
 *     父行里 —— 用户看到的是「点了移入，这行没了」。
 *  ④ 不做「拖拽成子项」：拖拽的命中区会和行高拖动（行号栏下缘 5px）、框选打架，
 *     而这条路只要一次点击，不抢任何手势。
 */
async function openMovePicker(row) {
  if (!row || !state.sheet) return;
  if (typeof window.showModal !== 'function') { toast('当前环境不支持移入', 'danger'); return; }

  const selfId = Number(row.id);
  // 自己 + 全部后代一次算干净，候选整棵树铺开（不受折叠影响）——这两个约束
  // 都在 moveCandidates 里，纯函数、有单测，页面层只管画。
  const { banned, entries } = moveCandidates(state.rows, selfId);
  const currentParent = Number(row.parent_id) > 0 ? Number(row.parent_id) : null;

  // 日期只是帮人分辨同名的行，取「第一列可见的日期字段」而不是写死某个 key：
  // 预置表的键是 happened_date（拆了日期+时间两列），自建表叫什么都可能。
  const dateKey = state.fields.find(field => field.type === 'date' && Number(field.visible) !== 0)?.key;

  const items = entries.map(entry => {
    const id = Number(entry.row.id);
    const title = rowTitle(entry.row.values, state.fields) || '（空行）';
    const date = dateKey ? String(entry.row.values?.[dateKey] ?? '').trim() : '';
    const level = Math.max(0, Math.min(6, Number(entry.depth) - 1));
    const isCurrent = id === currentParent;
    return `<button type="button" class="sh-move-item${isCurrent ? ' is-current' : ''}"
        data-move-to="${id}" data-text="${escapeHtml(`${title} ${date}`.toLowerCase())}"
        style="--lv:${level}">
      <span class="sh-move-name">${escapeHtml(title)}</span>
      ${date ? `<span class="sh-move-meta">${escapeHtml(date)}</span>` : ''}
      ${isCurrent ? '<span class="sh-move-flag">当前</span>' : ''}
    </button>`;
  }).join('');

  // 提示要跟着实际内容说：候选里**根本没有**它自己和它的后代（不是灰度掉），
  // 所以不能写「灰色的是…」—— 列表里一条灰的都没有，用户会去找一圈。
  const descendants = Math.max(0, banned.size - 1);
  const tip = descendants
    ? `列表里没有它自己和它下面的 ${descendants} 行 —— 挂到自己子树下就成了死循环。移过去时，那 ${descendants} 行会跟着一起走。`
    : '列表里没有它自己 —— 挂到自己下面就成了死循环。移到别处时，它的子项会跟着一起走。';

  const shell = `<div class="sh-move">
    <div class="sh-move-search">
      <input type="search" data-move-search placeholder="搜内容或日期" spellcheck="false" />
    </div>
    <div class="sh-move-list" data-move-list>
      <button type="button" class="sh-move-item is-root" data-move-to="" data-text="">
        <span class="sh-move-name">顶层（移出当前层级）</span>
      </button>
      ${items}
    </div>
    <p class="sh-move-tip">${tip}</p>
  </div>`;

  let picked;
  window.showModal('移入到哪一行下面', shell, bodyEl => {
    const list = bodyEl.querySelector('[data-move-list]');
    const input = bodyEl.querySelector('[data-move-search]');
    const empty = document.createElement('div');
    empty.className = 'sh-move-empty is-hide';
    empty.textContent = '没有匹配的行';
    list.appendChild(empty);

    input?.addEventListener('input', () => {
      const keyword = input.value.trim().toLowerCase();
      let shown = 0;
      list.querySelectorAll('[data-move-to]').forEach(item => {
        // 「顶层」永远留着：搜不到任何行时，用户至少还能把这一行提出来
        const isRoot = item.dataset.moveTo === '';
        const hit = isRoot || !keyword || (item.dataset.text || '').includes(keyword);
        // 用 class 不用 hidden：这些条目是 display:flex !important 的按钮，
        // UA 的 [hidden]{display:none} 会被压过去，滤完一行都藏不住。
        item.classList.toggle('is-hide', !hit);
        if (hit && !isRoot) shown += 1;
      });
      empty.classList.toggle('is-hide', shown > 0);
    });

    list?.addEventListener('click', event => {
      const item = event.target.closest('[data-move-to]');
      if (!item) return;
      list.querySelectorAll('.is-picked').forEach(el => el.classList.remove('is-picked'));
      item.classList.add('is-picked');
      picked = item.dataset.moveTo === '' ? null : Number(item.dataset.moveTo);
    });
    input?.focus();
  }, async () => {
    if (picked === undefined) { toast('先点一行，再点「移入」', 'info'); return false; }
    return moveRowTo(row, picked);
  }, { btnText: '移入' });
}

/**
 * 真的改父行，并负责三件收尾：展开祖先链、重画、登记一步撤销。
 * @returns {Promise<boolean>} true = 改动生效（弹层可以关）
 */
async function moveRowTo(row, targetId) {
  if (!row || !state.sheet) return false;
  const before = Number(row.parent_id) > 0 ? Number(row.parent_id) : null;
  const next = targetId == null ? null : Number(targetId);
  if (next === before) {
    toast(next == null ? '它已经在顶层了' : '它已经在这一行下面了', 'info');
    return true;
  }
  try {
    await setRowParent(row.id, next);
  } catch (error) {
    toast(`移入失败：${error?.message || error}`, 'danger');
    return false;
  }

  // 约束③：把新父行的整条祖先链展开。链在**改动前**的 rows 上算 ——
  // 这一行的父改了，但目标行的祖先没变，用哪一份都行，用旧的更省一次查询。
  if (next != null) {
    const chain = [];
    let cursor = next;
    let guard = 0;
    while (cursor != null && guard < 64) {
      chain.push(cursor);
      const item = state.rows.find(entry => Number(entry.id) === cursor);
      const pid = Number(item?.parent_id);
      cursor = Number.isInteger(pid) && pid > 0 ? pid : null;
      guard += 1;
    }
    const current = new Set(effectiveCollapsed(filterRows(state.rows)));
    let changed = false;
    chain.forEach(id => { if (current.delete(id)) changed = true; });
    if (changed) {
      state.collapsed = current;
      collapsedVersion += 1;
      await setSheetCollapsed(state.sheet.id, [...current]).catch(() => {});
    }
  }

  try {
    await reloadRows();
    await touchSheet(state.sheet.id);
  } catch (error) {
    console.warn('[sheetPage] 移入后刷新失败', error);
  }
  renderSheet();

  const target = next == null ? null : state.rows.find(entry => Number(entry.id) === next);
  const targetLabel = next == null ? '' : (rowTitle(target?.values, state.fields) || '那一行');
  toast(next == null ? '已移到顶层' : `已移入「${targetLabel}」下`);

  undoStack.push({
    label: next == null ? '移出层级' : '移入其他行下',
    undo: async () => {
      await setRowParent(row.id, before);
      await reloadRows();
      renderSheet();
    },
    redo: async () => {
      await setRowParent(row.id, next);
      await reloadRows();
      renderSheet();
    },
  });
  return true;
}

/**
 * 把一张表挂到这一行（T07）。
 *
 * 语义是「挂载」不是「从属」：表本来就是独立表，只是被这一行指过来了。
 * 一张表只能挂一个地方，所以选择器里把「已经挂在别处」的表标出来 ——
 * 选中它等于**移动**，不是再挂一次（sheet.task_id 是单值）。
 */
async function openAttachSheetPicker(row) {
  if (!row || row.id == null) return;
  if (!state.sheets.length) await refreshSheets();
  // 基础表不能被挂：它自己就是「基础表」，挂到某一行下面没有语义
  const sheets = state.sheets.filter(item => item.kind !== 'preset');
  if (!sheets.length) {
    toast('还没有可挂的表，先到表格页新建一张', 'info');
    return;
  }
  const currentId = sheets.find(item => Number(item.task_id) === Number(row.id))?.id;
  const options = sheets
    .map(item => {
      const elsewhere = Number(item.task_id) > 0 && Number(item.task_id) !== Number(row.id);
      const mark = String(item.id) === String(currentId) ? '（当前挂在这里）' : elsewhere ? '（已挂在别处）' : '';
      return `<option value="${escapeHtml(item.id)}" ${String(item.id) === String(currentId) ? 'selected' : ''}>${escapeHtml(item.name)}${mark}</option>`;
    })
    .join('');
  window.showModal?.(
    '把表挂到这一行',
    `<p style="margin:0 0 10px;color:var(--text-muted);">表里的数据不会动。删掉这一行时，表会保留，只是不再挂在这里。</p>
     <select id="rd-attach-sheet" class="form-control" style="width:100%;">${options}</select>`,
    null,
    async () => {
      const picked = document.getElementById('rd-attach-sheet')?.value;
      if (!picked) return false;
      const target = state.sheets.find(item => String(item.id) === String(picked));
      const moved = target && Number(target.task_id) > 0 && Number(target.task_id) !== Number(row.id);
      try {
        await updateSheet(picked, { task_id: row.id });
        await refreshSheets();
      } catch (error) {
        toast(`挂载失败：${error?.message || error}`, 'danger');
        return false;
      }
      toast(moved ? '这张表原先挂在别处，已移到这一行' : '已挂到这一行');
      // 抽屉里的「挂载的表」是打开时渲染的，重开一次才看得到新表
      closeAllPanels();
      setTimeout(() => openDetail(row), 0);
      return true;
    },
    { btnText: '挂到这里' }
  );
}

function openRowMenuFor(anchorEl, row) {
  const list = rowsInView();
  const index = list.findIndex(item => String(item.id) === String(row.id)) + 1;
  openRowMenu(anchorEl, row, index, {
    detail: () => openDetail(row),
    // 复制记录 = 暂存到内部剪贴板；粘贴靠目标行右键或 Ctrl+V
    copy: () => copyRowToClipboard(row),
    paste: () => pasteRowFromClipboard([row]),
    insertAbove: count => insertRows(row, count, 'above'),
    insertBelow: count => insertRows(row, count, 'below'),
    height: value => applyRowHeight(row, value),
    'autofit-row': () => autoFitRow(row),
    'add-child': () => addChildRow(row),
    'move-to': () => openMovePicker(row),
    promote: () => promoteRow(row),
    delete: () => removeRow(row),
  });
}

// ==========================================
// 复制 / 粘贴（内部剪贴板：先复制，再选中目标粘贴）
// ==========================================

function copyCellToClipboard(field, row) {
  clipboard.kind = 'cell';
  clipboard.fieldType = field.type;
  clipboard.value = cloneValue(row.values[field.key]);
  clipboard.values = null;
  clipboard.block = null;
  clipboard.labels = null;
  clipboard.labelTypes = null;
  clipboard.types = null;
  clipboard.rowLabel = field.label;
  clipboard.sheetId = state.sheet?.id ?? '';
  clipboard.fieldKey = field.key;
  clipboard.fieldLabel = field.label || field.key;
  // 选项清单跟着走：跨表按「选项名」对齐必须知道这个 value 对应的 label
  clipboard.sourceOptions = (field.type === 'select' || field.type === 'multi_select')
    ? fieldOptionsList(field)
    : null;
  clipboard.optionsByKey = null;
  clipboard.optionsByLabel = null;
  // 顺带给系统剪贴板留一份纯文本，方便粘到外面
  const text = displayValue(field, row.values[field.key]);
  if (text) writeSystemClipboard(text);
  else clipboard.systemText = '';
  toast('已复制该单元格，选中目标单元格后 Ctrl+V 粘贴');
}

function copyRowToClipboard(row) {
  clipboard.kind = 'row';
  clipboard.values = cloneValue(row.values);
  clipboard.fieldType = '';
  clipboard.value = null;
  clipboard.block = null;
  clipboard.rowLabel = rowTitle(row.values, state.fields) || '记录';
  clipboard.sheetId = state.sheet?.id ?? '';
  clipboard.fieldKey = '';
  clipboard.fieldLabel = '';
  // 再存一份「列名 → 值」：跨表时两张表的列 key 可能完全不同（同名字段各有各的 key），
  // 只按 key 找会整行粘空。key 优先、列名兜底，和块粘贴同一套规则。
  clipboard.labels = {};
  clipboard.labelTypes = {};
  clipboard.types = {};
  clipboard.sourceOptions = null;
  clipboard.columns = visibleOf(state.fields)
    .filter(field => Object.prototype.hasOwnProperty.call(clipboard.values, field.key))
    .map(field => ({ key: field.key, label: field.label || field.key, type: field.type }));
  // 跨表按选项名对齐要用：key → 选项清单、列名 → 选项清单（两张表的列名/key 都不一定一样）
  clipboard.optionsByKey = {};
  clipboard.optionsByLabel = {};
  for (const field of state.fields) {
    if (!Object.prototype.hasOwnProperty.call(clipboard.values, field.key)) continue;
    clipboard.types[field.key] = field.type;
    const label = String(field.label || field.key).trim();
    if (field.type === 'select' || field.type === 'multi_select') {
      clipboard.optionsByKey[field.key] = fieldOptionsList(field);
      if (label) clipboard.optionsByLabel[label] = clipboard.optionsByKey[field.key];
    }
    if (label) {
      clipboard.labels[label] = clipboard.values[field.key];
      clipboard.labelTypes[label] = field.type;
    }
  }
  // 整行也往系统剪贴板写一份（一行 TSV）：既方便直接粘到 Excel，也让「系统剪贴板
  // 里还是不是我这份」有据可查。以前整行复制什么都不写 —— 于是在别的应用复制一段话
  // 回来粘，粘到的永远是上一次复制的那一行（用户 2026-11-28 报的就是这个）。
  const line = visibleOf(state.fields).map(field => displayValue(field, clipboard.values[field.key]));
  writeSystemClipboard(serializeTSV([line]));
  toast('已复制整行，选中目标行后 Ctrl+V 粘贴');
}

// Ctrl+C / 菜单「复制」的统一入口：行、单格、多格都能复制。
// 选区形态由 gridCore 判定（矩形 / 离散 / 整行 / 整列），这里只做「摊平成格」。
function copySelectionToClipboard() {
  if (!grid) return false;
  const rows = rowsInView();
  const cols = colsInView();
  const snap = grid.sel.snapshot();
  if (!snap.size) return false;

  // 单独一行：复制整条记录 —— 能连图片和类型化值一起粘到另一行
  if (snap.mode === 'rows' && snap.rows.length === 1) {
    const row = rows[snap.rows[0]];
    if (!row) return false;
    copyRowToClipboard(row);
    return true;
  }

  // 单格（矩形/离散形态）：走单格通道，粘贴时能校验字段类型
  if (snap.mode !== 'rows' && snap.mode !== 'cols' && snap.size === 1) {
    const at = grid.sel.active();
    const row = at ? rows[at.r] : null;
    const field = at ? cols[at.c] : null;
    if (!row || !field) return false;
    copyCellToClipboard(field, row);
    return true;
  }

  // 多格：按相对偏移打包，保留「A1 + D5」这种不连续选区。
  // 整行整列先摊成真实格子（expand），粘贴时才知道每格落在哪。
  const coords = grid.sel.expand(rows.length, cols.length);
  if (!coords.length) return false;
  const minR = Math.min(...coords.map(pair => pair.r));
  const minC = Math.min(...coords.map(pair => pair.c));
  const items = coords
    .map(({ r, c }) => {
      const row = rows[r];
      const field = cols[c];
      if (!row || !field) return null;
      return {
        dr: r - minR,
        dc: c - minC,
        // 列名要一起带走：跨表粘贴靠它重新对位（同表内仍然只看 dc）
        fieldKey: field.key,
        fieldLabel: field.label || field.key,
        fieldType: field.type,
        // 选项清单也要带走：跨表按「选项名」对齐必须知道源表每个 value 对应哪个 label，
        // 否则只能拿到一串 `处理中-4sv39`，粘过去就是红点 + 认不出的内容。
        fieldOptions: (field.type === 'select' || field.type === 'multi_select') ? fieldOptionsList(field) : null,
        value: cloneValue(row.values[field.key]),
      };
    })
    .filter(Boolean);
  if (!items.length) return false;
  clipboard.kind = 'block';
  clipboard.block = { items, sheetId: state.sheet?.id ?? '' };
  clipboard.fieldType = '';
  clipboard.value = null;
  clipboard.values = null;
  clipboard.labels = null;
  clipboard.labelTypes = null;
  clipboard.types = null;
  clipboard.sourceOptions = null;
  clipboard.optionsByKey = null;
  clipboard.optionsByLabel = null;
  clipboard.fieldKey = '';
  clipboard.fieldLabel = '';
  clipboard.rowLabel = `${items.length} 格`;

  // 同时写一份 TSV 到系统剪贴板：粘到 Excel / WPS 时才不会挤成一格。
  // 内部剪贴板继续保留（它能搬图片和类型化值），两条路互不干扰。
  try {
    const maxR = Math.max(...coords.map(pair => pair.r));
    const maxC = Math.max(...coords.map(pair => pair.c));
    const lines = [];
    for (let r = minR; r <= maxR; r += 1) {
      const line = [];
      for (let c = minC; c <= maxC; c += 1) {
        const row = rows[r];
        const field = cols[c];
        line.push(row && field ? displayValue(field, row.values[field.key]) : '');
      }
      lines.push(line);
    }
    writeSystemClipboard(serializeTSV(lines));
  } catch (error) {
    // 写不进系统剪贴板不影响内部复制，静默即可
    clipboard.systemText = '';
  }
  toast(`已复制 ${items.length} 格，选中目标单元格后 Ctrl+V 粘贴`);
  return true;
}

async function pasteCellFromClipboard(field, row, cellEl) {
  if (clipboard.kind === 'block') return pasteBlockFromClipboard(cellEl);

  const applyValue = async value => {
    await commitCell(field, row, cellEl, value);
    // 图片会改变行高，重绘一次；普通字段只重画这一格，保住选中态
    if (field.type === 'attachment') {
      renderSheet();
      clearSelection();
    }
    toast('已粘贴（覆盖原内容）');
  };

  if (clipboard.kind === 'cell') {
    if (field.type === 'select' || field.type === 'multi_select') {
      const aligned = alignChoiceForPaste(field, clipboard.sourceOptions, clipboard.value);
      if (!aligned.ok) {
        toast(aligned.missing
          ? `目标列没有「${aligned.missing}」这个选项，先在字段设置里加一个再粘`
          : '没有可粘贴的选项值', 'info');
        return false;
      }
      await applyValue(aligned.value);
      return true;
    }
    const adapted = adaptClipValue(field, clipboard.fieldType, clipboard.value);
    if (adapted === null) {
      toast('字段类型不同，不能粘贴', 'info');
      return false;
    }
    await applyValue(adapted);
    return true;
  }
  if (clipboard.kind === 'row') {
    let value;
    let from = '';
    if (clipboard.values && Object.prototype.hasOwnProperty.call(clipboard.values, field.key)) {
      value = clipboard.values[field.key];
      from = field.key;
    } else if (clipboard.labels) {
      // 跨表：列 key 对不上就按列名找（两张表的「状态」可能一个叫 status、一个叫 state）
      const label = String(field.label || field.key).trim();
      if (Object.prototype.hasOwnProperty.call(clipboard.labels, label)) {
        value = clipboard.labels[label];
        from = label;
      }
    }
    if (!from) {
      toast('复制的记录里没有这一列', 'info');
      return false;
    }
    if (field.type === 'select' || field.type === 'multi_select') {
      const sourceOptions = clipboard.optionsByKey?.[from] || clipboard.optionsByLabel?.[from] || null;
      const aligned = alignChoiceForPaste(field, sourceOptions, value);
      if (!aligned.ok) {
        toast(aligned.missing
          ? `目标列没有「${aligned.missing}」这个选项，先在字段设置里加一个再粘`
          : '没有可粘贴的选项值', 'info');
        return false;
      }
      await applyValue(aligned.value);
      return true;
    }
    const adapted = adaptClipValue(field, (clipboard.types?.[from] || clipboard.labelTypes?.[from] || field.type), value);
    if (adapted === null) {
      toast('字段类型不同，不能粘贴', 'info');
      return false;
    }
    await applyValue(adapted);
    return true;
  }
  return false;
}

/**
 * 单格 / 整行粘贴时的选项对齐。
 *
 * 与块粘贴的区别：这里**不自动补选项** —— 贴一个格子就顺手改掉整列的定义太越界。
 * 目标列没有同名选项就明说，让用户自己去字段设置里加。
 *
 * @returns {{ok:true, value:*}|{ok:false, missing:string}}
 */
function alignChoiceForPaste(field, sourceOptions, raw) {
  const aligned = alignChoiceValues(
    fieldOptionsList(field),
    Array.isArray(sourceOptions) ? sourceOptions : [],
    raw,
    field.type === 'multi_select'
  );
  if (!aligned) return { ok: false, missing: '' };
  if (aligned.created.length) return { ok: false, missing: aligned.created.map(item => item.label).join('、') };
  return { ok: true, value: aligned.values };
}

/**
 * 粘贴多格。
 *
 * 同一张表内按**位置**（Excel 语义：复制 A1:B2 粘到 D5 就是 D5:E6）。
 *
 * 跨表则先弹「列的对应关系」让用户确认：默认按列顺序，可以逐列改，
 * 也可以一键按列名匹配。为什么不能再「列名优先 + 猜」：两张表的列顺序往往不同，
 * 猜错了就是整块写错位，而粘贴是一次性覆盖 —— 用户按一次 Ctrl+Z 才知道写坏了。
 *
 * 单选 / 多选**按选项名对齐**（见 pasteMap.alignChoiceValues）：两张表的选项
 * value 是各自生成的（`标签-后缀`），原样搬过去就会显示成一串认不出的字符
 * 加左上角红点 —— 也就是「粘贴后选项内容不对」。
 */
async function pasteBlockFromClipboard(cellEl) {
  const block = clipboard.block;
  if (!block || !block.items?.length) return false;
  const rows = rowsInView();
  const cols = visibleOf(state.fields);
  const r0 = Number(cellEl.dataset.rowindex);
  const c0 = Number(cellEl.dataset.col);
  const sameTable = String(block.sheetId ?? '') === String(state.sheet?.id ?? '');

  const changes = [];
  const skipped = [];
  // 跨表粘贴可能给目标列带来新选项（源表有、目标表没有）。攒起来一次写，
  // 并跟单元格一起算作「一步撤销」，否则 Ctrl+Z 会留下几个孤零零的新选项。
  const optionPlan = new Map(); // field.key → { field, before, after, created:[] }

  if (sameTable) {
    const resolved = resolveBlockTargets({ cols, items: block.items, anchorCol: c0, sameTable: true });
    resolved.skipped.forEach(item => skipped.push(item));
    for (const target of resolved.targets) {
      const row = rows[r0 + target.dr];
      if (!row) { skipped.push({ label: target.field.label || target.field.key, reason: 'edge' }); continue; }
      changes.push({ row, field: target.field, before: row.values[target.field.key], after: target.value });
    }
  } else {
    // 来源列清单（按 dc 升序）：弹窗里一行一个
    const sourceCols = [...new Map((block.items || []).map(item => [item.dc, item])).values()]
      .sort((a, b) => a.dc - b.dc)
      .map(item => ({
        dc: Number(item.dc),
        label: item.fieldLabel || item.fieldKey || `第 ${Number(item.dc) + 1} 列`,
        type: item.fieldType || 'text',
      }));
    const picked = await openPasteMapModal({ source: sourceCols, target: cols });
    if (!picked) { toast('已取消粘贴', 'info'); return false; }

    const byDc = new Map(picked.map(pair => [Number(pair.dc), pair.field]));
    for (const item of block.items) {
      const field = byDc.get(Number(item.dc));
      if (!field) continue; // 用户把这一列设成「不粘贴」
      const row = rows[r0 + item.dr];
      if (!row) { skipped.push({ label: field.label || field.key, reason: 'edge' }); continue; }
      const after = crossValueFor(field, item, optionPlan);
      if (after === null) { skipped.push({ label: field.label || field.key, reason: 'type' }); continue; }
      changes.push({ row, field, before: row.values[field.key], after });
    }
  }

  if (!changes.length) {
    const names = skipped.slice(0, 3).map(item => item.label).join('、');
    toast(skipped.length ? `没有能接住这些值的列（${names}）` : '放不下：目标位置超出表格范围', 'info');
    return false;
  }

  return commitMappedChanges(changes, optionPlan, { skipped, label: `跨表粘贴 ${changes.length} 格` });
}

/**
 * 把「列对应之后的结果」写进表格：先补选项、再落值，两者算同一步撤销。
 *
 * 块粘贴与整行粘贴共用一份 —— 两条路各写一遍，迟早出现「块粘贴能撤、整行粘贴撤不掉」。
 * 顺序不能反：先写值再补选项，那一瞬间渲染会带红点。
 */
async function commitMappedChanges(changes, optionPlan, { skipped = [], label } = {}) {
  const sheetId = state.sheet?.id;
  const plans = [...optionPlan.values()].filter(plan => plan.created.length);
  for (const plan of plans) {
    try {
      await patchField(plan.field.id, { options: plan.after });
      plan.field.options = plan.after;
    } catch (error) {
      toast(`新增选项失败：${error?.message || error}`, 'danger');
    }
  }

  await applyCellBatch(changes.map(item => ({ row: item.row, field: item.field, value: item.after })), sheetId);

  if (plans.length) {
    const applyItems = changes.map(item => ({ row: item.row, field: item.field, value: item.after }));
    undoStack.push({
      label: label || `粘贴 ${changes.length} 格`,
      undo: async () => {
        await applyCellBatch(changes.map(item => ({ row: item.row, field: item.field, value: item.before })), sheetId);
        for (const plan of plans) {
          await patchField(plan.field.id, { options: plan.before });
          plan.field.options = plan.before;
        }
        await reloadFields();
        renderSheet();
      },
      redo: async () => {
        for (const plan of plans) {
          await patchField(plan.field.id, { options: plan.after });
          plan.field.options = plan.after;
        }
        await applyCellBatch(applyItems, sheetId);
      },
    });
  } else {
    registerCellUndo(changes, label || `粘贴 ${changes.length} 格`, sheetId);
  }

  clearSelection();
  renderSheet();
  const skippedText = skipped.length ? `，跳过 ${skipped.length} 列（${skipped.slice(0, 3).map(item => item.label).join('、')}）` : '';
  const optionText = plans.length ? `，新增 ${plans.reduce((sum, plan) => sum + plan.created.length, 0)} 个选项` : '';
  toast(`已粘贴 ${changes.length} 格${optionText}${skippedText}`);
  return true;
}

/**
 * 跨表粘贴时把一格源值转成目标列吃得下的值。
 *
 * 单选 / 多选走 alignChoiceValues（按选项名对齐，必要时给目标列补选项）；
 * 其余类型走 adaptClipValue（类型兜底）。返回 null = 这一列吃不下。
 */
function crossValueFor(field, item, optionPlan) {
  if (field.type === 'select' || field.type === 'multi_select') {
    const sourceOptions = Array.isArray(item.fieldOptions) ? item.fieldOptions : [];
    // 来源是**纯文本 / 日期 / 数字**时，值不是「一个还没建好的选项」，只是一段内容。
    // 照着它新建选项 = 目标列里凭空多出「热态温差维度，数据跳变现象普遍」这种标签
    //（2026-11-28 验收时真造出来过）。所以只认同名选项，比不上就跳过这一格。
    // 来源本身是单选 / 多选时才允许把选项搬过去 —— 那才是「同一个选项在另一张表里还没有」。
    const sourceIsChoice = item.fieldType === 'select' || item.fieldType === 'multi_select';
    const aligned = alignChoiceValues(
      fieldOptionsList(field),
      sourceOptions,
      item.value,
      field.type === 'multi_select',
      { createMissing: sourceIsChoice }
    );
    if (!aligned) return null;
    if (aligned.created.length) {
      const plan = optionPlan.get(field.key)
        || { field, before: field.options ?? null, options: fieldOptionsList(field).map(option => ({ ...option })), created: [] };
      aligned.created.forEach(option => {
        if (plan.options.some(exist => String(exist.label).toLowerCase() === String(option.label).toLowerCase())) return;
        plan.options.push(option);
        plan.created.push(option);
      });
      plan.after = mergeFieldOptions(field, { source: 'custom', options: plan.options });
      optionPlan.set(field.key, plan);
    }
    return aligned.values;
  }
  return adaptClipValue(field, item.fieldType, item.value);
}

async function pasteRowFromClipboard(targetRows) {
  if (clipboard.kind !== 'row' || !clipboard.values) {
    toast('剪贴板里没有整行记录，先「复制记录」', 'info');
    return false;
  }
  const rows = targetRows.filter(Boolean);
  if (!rows.length) return false;
  const crossTable = String(clipboard.sheetId ?? '') !== String(state.sheet?.id ?? '');

  // 跨表：先让用户确认「哪一列粘到哪一列」再动手。
  // 以前这里是「按 key / 列名自动猜，猜不着就 toast 一句『没有能对上的列』」——
  // 两张表的列名不一样（业务类型 vs 分类）时用户完全没有补救手段，
  // 只能自己去改列名（2026-11-28 用户实测截图报的就是这个）。
  if (crossTable) {
    const sourceColumns = Array.isArray(clipboard.columns) ? clipboard.columns : [];
    if (!sourceColumns.length) {
      toast('剪贴板里没有可粘贴的列，重新复制一次记录再试', 'info');
      return false;
    }
    const picked = await openPasteMapModal({
      source: sourceColumns.map((col, index) => ({ dc: index, label: col.label, type: col.type })),
      target: visibleFields(),
    });
    if (!picked) { toast('已取消粘贴', 'info'); return false; }

    const optionPlan = new Map();
    const mapped = [];
    const blocked = [];
    for (const { dc, field } of picked) {
      const col = sourceColumns[Number(dc)];
      if (!col) continue;
      const after = crossValueFor(field, {
        value: clipboard.values[col.key],
        fieldType: col.type,
        fieldOptions: clipboard.optionsByKey?.[col.key] || clipboard.optionsByLabel?.[col.label] || null,
      }, optionPlan);
      if (after === null) { blocked.push(field.label || field.key); continue; }
      mapped.push({ field, after });
    }
    if (!mapped.length) {
      toast(blocked.length ? `没有能接住这些值的列（${blocked.slice(0, 3).join('、')}）` : '没有选任何列', 'info');
      return false;
    }

    const changes = [];
    for (const row of rows) {
      for (const { field, after } of mapped) {
        changes.push({ row, field, before: row.values[field.key], after });
      }
    }
    // 跳过提示交给 commitMappedChanges 统一拼（它还要报「新增了几个选项」），
    // 这里再 toast 一次会把那条盖掉，用户就看不到补了哪些选项。
    return commitMappedChanges(changes, optionPlan, {
      skipped: blocked.map(label => ({ label })),
      label: `跨表粘贴 ${changes.length} 格`,
    });
  }

  const { targets, skipped } = resolveRowTargets({
    fields: visibleFields(),
    values: clipboard.values,
    labels: clipboard.labels,
    types: clipboard.types,
    labelTypes: clipboard.labelTypes,
    crossTable: false,
  });

  // 单选 / 多选要再对一次「选项名」：resolveRowTargets 用的是 adaptClipValue，
  // 类型相同它就只克隆值 —— 跨表时那串 value 在目标表里根本不存在，粘过去就是
  // 认不出的内容加左上角红点（用户报的「选项内容不对」）。
  const aligned = [];
  const blocked = [];
  for (const target of targets) {
    const { field, value } = target;
    if (field.type === 'select' || field.type === 'multi_select') {
      const sourceOptions = clipboard.optionsByKey?.[field.key]
        || clipboard.optionsByLabel?.[String(field.label || field.key).trim()]
        || null;
      const result = alignChoiceForPaste(field, sourceOptions, value);
      if (!result.ok) { blocked.push(field.label || field.key); continue; }
      aligned.push({ field, value: result.value });
      continue;
    }
    aligned.push({ field, value });
  }

  if (!aligned.length) {
    toast('目标表里没有能对上的列，先确认两边的列名 / 选项是否一致', 'info');
    return false;
  }

  const sheetId = state.sheet?.id;
  const changes = [];
  for (const row of rows) {
    for (const { field, value } of aligned) {
      changes.push({ row, field, before: row.values[field.key], after: value });
    }
  }
  await applyCellBatch(changes.map(item => ({ row: item.row, field: item.field, value: item.after })), sheetId);
  registerCellUndo(changes, `粘贴 ${changes.length} 格`, sheetId);

  clearSelection();
  renderSheet();
  const skipCount = skipped.length + blocked.length;
  const skippedText = skipCount ? `，跳过 ${skipCount} 列` : '';
  const blockedText = blocked.length ? `（${blocked.slice(0, 3).join('、')} 目标列没有同名选项）` : '';
  toast(`${rows.length > 1 ? `已粘贴到 ${rows.length} 行` : '已粘贴记录内容'}${skippedText}${blockedText}`);
  return true;
}

// ==========================================
// 单元格格式（底色 / 对齐 / 换行）
// ==========================================

function applyCellFormatToEl(cellEl, field, row) {
  if (!cellEl) return;
  const fmt = cellFormat(row, field);
  cellEl.classList.remove('is-h-left', 'is-h-center', 'is-h-right', 'is-v-top', 'is-v-middle', 'is-v-bottom');
  if (fmt.h) cellEl.classList.add(`is-h-${fmt.h}`);
  if (fmt.v) cellEl.classList.add(`is-v-${fmt.v}`);
  if (isHexColor(fmt.bg)) cellEl.style.setProperty('--cell-bg', fmt.bg);
  else cellEl.style.removeProperty('--cell-bg');
  // 有底色的格子：选中/激活态也要保留自己的底色（styles-v6.css 按这个类放行）
  cellEl.classList.toggle('has-bg', isHexColor(fmt.bg));
  const wrap = fmt.wrap === undefined ? field.type === 'text' && isWrapField(field) : fmt.wrap === true;
  cellEl.classList.toggle('is-wrap', wrap);
  // 行高固定 + 换行：按可用高度重算截断行数。
  // 以前只关不打开，格式面板里把换行打开后文字会直接溢出到下一行。
  const fixedHeight = Number(row?.height) || 0;
  if (wrap && fixedHeight > 0) {
    cellEl.style.setProperty('--clamp', String(Math.max(1, Math.floor((fixedHeight - 18) / 21))));
    cellEl.classList.add('is-clamped');
  } else {
    cellEl.style.removeProperty('--clamp');
    cellEl.classList.remove('is-clamped');
  }
  // 格式是就地改的（格子已经在 DOM 里）：立刻按真实行高修正一遍折行行数。
  // 换成/去掉换行会改变内容高度，所以自动行的 min-height 也要重量。
  if (cellEl.isConnected) { syncAutoRows(cellEl); syncClamps(cellEl); }
}

function setCellFormat(cellEl, field, row, patch) {
  const values = row.values;
  const map = values.__fmt && typeof values.__fmt === 'object' ? { ...values.__fmt } : {};
  const current = { ...(map[field.key] || {}) };
  Object.entries(patch || {}).forEach(([key, val]) => {
    if (val === undefined || val === null || val === '') delete current[key];
    else current[key] = val;
  });
  if (Object.keys(current).length) map[field.key] = current;
  else delete map[field.key];
  if (Object.keys(map).length) values.__fmt = map;
  else delete values.__fmt;
  applyCellFormatToEl(cellEl, field, row);
  // 进草稿层：点完色块立刻就是「● 保存」（不再防抖 350ms），
  // 紧接着按 Ctrl+S / 切走时不会丢掉这几百毫秒里的格式改动。
  writeRow(row);
}

function clearCellFormat(cellEl, field, row) {
  if (row.values.__fmt && typeof row.values.__fmt === 'object') {
    delete row.values.__fmt[field.key];
    if (!Object.keys(row.values.__fmt).length) delete row.values.__fmt;
  }
  applyCellFormatToEl(cellEl, field, row);
  // 进草稿层：点完色块立刻就是「● 保存」（不再防抖 350ms），
  // 紧接着按 Ctrl+S / 切走时不会丢掉这几百毫秒里的格式改动。
  writeRow(row);
}

async function applyFormatToColumn(field, format) {
  // 走统一合并器：选项、换行、日期精度都原样保留，只替换 format
  const next = mergeFieldOptions(field, {
    format: format && Object.keys(format).length ? format : null,
  });
  try {
    await patchField(field.id, { options: next });
  } catch (error) {
    toast(`设置列格式失败：${error?.message || error}`, 'danger');
    return;
  }
  field.options = next;
  renderSheet();
  toast(`「${field.label}」已设为该列默认格式`);
}

// ==========================================
// 单元格右键菜单 + 粘贴
// ==========================================

function openCellMenuFor(cellEl, field, row) {
  const value = row.values[field.key];
  const attachItems = field.type === 'attachment' && Array.isArray(value) ? value.filter(item => item && item.path) : [];
  const hasImages = attachItems.some(item => item.kind !== 'file');
  // 菜单头写「已选 N 格」：右键落点在当前选区里就报整片，否则只报这一格
  const inSelection = Boolean(grid) && grid.sel.contains(Number(cellEl.dataset.rowindex), Number(cellEl.dataset.col));
  const count = inSelection ? Math.max(1, selectedCoords().length) : 1;
  openCellMenu(cellEl, { field, value, hasImages, hasItems: attachItems.length > 0, count }, {
    copy: () => copySelectionToClipboard(),
    paste: () => {
      // 优先用内部剪贴板（能搬图片等复杂值），没有才读系统剪贴板
      if (hasInternalClipboard()) { pasteCellFromClipboard(field, row, cellEl); return; }
      pasteFromClipboard(field, row, cellEl);
    },
    edit: () => startCellEdit(field, row, cellEl),
    format: () => openCellFormatPanel(
      cellEl,
      {
        field,
        columnFormat: fieldFormat(field),
        cellFormat: (row.values.__fmt && row.values.__fmt[field.key]) || {},
      },
      {
        set: patch => setCellFormat(cellEl, field, row, patch),
        clear: () => clearCellFormat(cellEl, field, row),
        column: format => applyFormatToColumn(field, format),
      }
    ),
    preview: () => {
      const att = attachmentContext(row, field);
      att.openAt(att.gallery[0]);
    },
    clear: () => {
      // 菜单头写的是「已选 N 格」，就清整片选区，不能只清右键落点那一格
      const at = { r: Number(cellEl.dataset.rowindex), c: Number(cellEl.dataset.col) };
      if (grid && grid.sel.contains(at.r, at.c) && grid.sel.size() > 1) {
        clearCells(selectedCoords());
        return;
      }
      if (field.type === 'note') return;
      const empty = field.type === 'checkbox' ? false : field.type === 'attachment' ? [] : '';
      commitCell(field, row, cellEl, empty);
    },
    insertAbove: () => insertRows(row, 1, 'above'),
    insertBelow: () => insertRows(row, 1, 'below'),
    deleteRow: () => removeRow(row),
  });
}

// 剪贴板内容写进单元格：图片/文本都是「覆盖」语义
async function applyPastedContent(field, row, cellEl, { files = [], text = '' }) {
  const imageFile = [...files].find(file => file && file.type && file.type.startsWith('image/'));
  if (imageFile) {
    if (field.type !== 'attachment') { toast('这一列不是图片字段', 'info'); return false; }
    try {
      const item = await storeImageFile(imageFile);
      await commitCell(field, row, cellEl, [item]);
      clearSelection();
      renderSheet();
      toast('已粘贴图片（覆盖原内容；要追加请右键「管理附件」）');
      return true;
    } catch (error) {
      toast(`粘贴失败：${error?.message || error}`, 'danger');
      return false;
    }
  }
  if (!text) return false;
  if (field.type === 'text' || field.type === 'number') {
    // 所见即所得：粘贴进来的文本原样存，不转数字、不 trim
    await commitCell(field, row, cellEl, text);
    toast('已粘贴');
    return true;
  }
  toast('这一列不支持粘贴文本', 'info');
  return true;
}

// 剪贴板内容的读取统一走 attachmentOps.filesFromDataTransfer（经 clipboardImport 的快照），
// 本文件不再自带一份 —— 两份实现漂移过：截图粘贴在其中一份里读不到 items。


// 菜单里点「粘贴（覆盖）」：走异步剪贴板 API，拿不到就提示用 Ctrl+V
async function pasteFromClipboard(field, row, cellEl) {
  try {
    const { files, text } = await readClipboardContent();
    if (!files.length && !text) { toast('剪贴板里没有可粘贴的内容', 'info'); return false; }
    return applyPastedContent(field, row, cellEl, { files, text });
  } catch (error) {
    toast('无法读取剪贴板，请选中单元格后按 Ctrl+V', 'info');
    return false;
  }
}

// 附件格「＋」→「从剪贴板粘贴」：追加语义（和加号的本意一致，不清空已有附件）。
// 与 pasteFromClipboard 的区别只在落库方式：那边是「覆盖一格」。
async function appendFromClipboard(field, row, cellEl) {
  let content;
  try {
    content = await readClipboardContent();
  } catch (error) {
    toast('读不到剪贴板，选中这一格后按 Ctrl+V 也能粘', 'info');
    return;
  }
  const images = content.files.filter(file => file?.type?.startsWith('image/'));
  if (!images.length) {
    toast('剪贴板里没有图片', 'info');
    return;
  }
  const added = [];
  try {
    for (const file of images) {
      // 顺序落盘：并发写同一个目录时文件名会撞
      added.push(await storeImageFile(file));
    }
  } catch (error) {
    toast(`图片保存失败：${error?.message || error}`, 'danger');
    return;
  }
  const base = Array.isArray(row.values[field.key]) ? [...row.values[field.key]] : [];
  await commitCell(field, row, cellEl, [...base, ...added]);
  clearSelection();
  renderSheet();
  toast(`已添加 ${added.length} 张图片`);
}

// 附件格右下角「＋」的入口菜单：先选来源，再动手。
// 以前这里直接弹系统文件框 —— 可截图已经在剪贴板里，多走一趟「存成文件再选」
// 完全是白费功夫，而 Ctrl+V 其实一直能用，只是没人知道要点哪儿。
async function openAttachmentAddMenu(anchorEl, field, row, cellEl) {
  // 点开菜单即视为选中这一格：不论走哪条路，落点都和 Ctrl+V 一致
  if (cellEl && !cellEl.classList.contains('is-active')) selectFromCell(cellEl);
  // 菜单本体在 sheetPanels（抽屉、日历、看板共用同一套），这里只提供「怎么落库」
  openAttachmentSourceMenu(anchorEl, {
    onFile: () => { void appendAttachments(field, row, cellEl); },
    onClipboard: () => { void appendFromClipboard(field, row, cellEl); },
    // 笔记是附件族：从同一个「＋」进来挂，不再要求先开抽屉
    onNote: () => { void openNotePicker(anchorEl, row); },
  });
  return null;
}

// ==========================================
// 笔记 = 附件项
//
// 真相仍是 note_record（笔记文件优先）：这里既不复制路径、也不另建表。
// 单元格里只负责「画一条胶囊 + 点开 / 解绑」，所以三类交互都在这一个文件里：
//   ① 开笔记（先路由再 openNote —— 笔记编辑器只在自己那一栏可见时才有意义）
//   ② 解绑（只摘当前这一条记录的 id，笔记与其它记录的关联原样保留）
//   ③ 挂已有笔记（列表选择器；不重造抽屉里那套，直接读 notes_list）
// ==========================================

/** 只重画附件列的格子：挂/摘一篇笔记不必把整表重排（滚动位置也会丢）。 */
function repaintAttachmentCells(recordId = null) {
  if (!host) return;
  const keys = new Set(state.fields.filter(field => field.type === 'attachment' || field.type === 'note').map(field => field.key));
  if (!keys.size) return;
  host.querySelectorAll('.sh-cell[data-row][data-key]').forEach(cellEl => {
    if (!keys.has(cellEl.dataset.key)) return;
    if (recordId != null && String(cellEl.dataset.row) !== String(recordId)) return;
    if (cellEl.classList.contains('ft-cell-editing')) return;
    const row = state.rows.find(item => String(item.id) === String(cellEl.dataset.row));
    const field = state.fields.find(item => item.key === cellEl.dataset.key);
    if (!row || !field) return;
    cellEl.innerHTML = renderCell(field, row.values[field.key], cellCtx(field, row));
  });
}

/* ───────────── 附件：打开 / 复制 / 移除（表格与卡片共用一套动作） ───────────── */

/** 附件那一格的 DOM 节点。找不到就返回 null —— commitCell 允许不传（抽屉里就找不到）。 */
function attachmentCellEl(row, field) {
  if (!host || !row || !field) return null;
  return host.querySelector(
    `.sh-cell[data-row="${CSS.escape(String(row.id))}"][data-key="${CSS.escape(field.key)}"]`
  );
}

const openAttachmentWithApp = path => invoke('open_path_with_app', { path, app: null })
  .catch(error => toast(`打开失败：${error?.message || error}`, 'danger'));
const revealAttachmentPath = path => invoke('reveal_path', { path })
  .catch(error => toast(`定位失败：${error?.message || error}`, 'danger'));
const openAttachmentWithDialog = path => invoke('open_path_with_dialog', { path })
  .catch(error => toast(`打开方式失败：${error?.message || error}`, 'danger'));

/**
 * 复制图片到系统剪贴板。
 *
 * 「复制图片」的验收标准是能直接粘进 Word / 微信，所以优先走 ClipboardItem 写二进制；
 * WebView2 不给权限（或没有 ClipboardItem）时退成「复制文件路径」。
 * **不静默失败** —— 用户以为复制好了、粘出来是空的，比功能不可用更糟。
 */
async function copyAttachmentImage(item) {
  const url = item?.src || convertSrc(item?.path || '');
  try {
    if (!url || typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      throw new Error('clipboard image unsupported');
    }
    const blob = await (await fetch(url)).blob();
    const type = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/png';
    await navigator.clipboard.write([new ClipboardItem({ [type]: blob })]);
    toast('图片已复制');
    return true;
  } catch (error) {
    if (item?.path) writeSystemClipboard(item.path);
    toast(item?.path ? '这个环境不能直接复制图片，已复制文件路径' : '这个环境不能直接复制图片', 'info');
    return false;
  }
}

/** 从这一格移除一个附件。走 commitCell ⇒ 进草稿、进撤销栈，Ctrl+Z 能救回来。 */
function removeAttachment(row, field, item) {
  const list = Array.isArray(row?.values?.[field?.key]) ? row.values[field.key] : [];
  const target = String(item?.path || '');
  if (!target) return;
  const next = list.filter(entry => String(entry?.path || '') !== target);
  if (next.length === list.length) return;
  const cellEl = attachmentCellEl(row, field);
  void commitCell(field, row, cellEl, next).then(() => {
    // 抽屉里操作时网格上的格子被挡住了，没有 cellEl 就补一次附件列重画
    if (!cellEl) repaintAttachmentCells(row.id);
  });
  toast(`已移除「${item.name || '附件'}」`);
}

/**
 * 一格附件的全部动作 + 它的灯箱入口。
 *
 * 表格双击、单元格右键「查看大图」、附件右键菜单、卡片详情 —— 四个入口都从这里取，
 * 动作实现只有一份。以前三处各写一份「捞 img 拼 gallery」，一格只渲染主位之后
 * 那种写法永远只能捞到一张，翻不到后面的附件。
 *
 * @returns {{gallery:Array, openAt:Function, actions:object}}
 */
function attachmentContext(row, field) {
  const gallery = attachmentGallery(row, field);
  const live = () => state.rows.find(item => String(item.id) === String(row.id)) || row;

  const openAt = item => {
    if (!gallery.length) return null;
    const at = Math.max(0, gallery.findIndex(entry => entry.path && entry.path === item?.path));
    const start = gallery[at] || gallery[0];
    return openImagePreview(start.src || '', start.name || '', gallery, {
      // 灯箱里的文件页：双击用默认应用打开
      openFile: entry => openAttachmentWithApp(entry.path),
      // 灯箱右键：和表格里同一套菜单（point 里带着灯箱自己的「删掉这一项」回调）
      // inLightbox：人在大图上了，菜单里不用再给「查看大图」——点它只会再叠一层
      menu: (target, point) => openAttachmentMenu(null, target, { ...actions, point, inLightbox: true }),
    });
  };

  const actions = {
    preview: item => openAt(item),
    open: item => openAttachmentWithApp(item.path),
    reveal: item => revealAttachmentPath(item.path),
    openWith: item => openAttachmentWithDialog(item.path),
    copyImage: item => copyAttachmentImage(item),
    copyPath: item => { writeSystemClipboard(item.path); toast('已复制文件路径'); },
    remove: item => removeAttachment(live(), field, item),
  };

  return { gallery, openAt, actions };
}

async function openNoteFromTable(relPath) {
  const rel = String(relPath ?? '');
  if (!rel) return;
  try {
    // 必须先切页：笔记页是 display:none 的子视图，没显示就 openNote 只是白读一遍
    await window.__wrRouteTo?.('nav-notes');
    // 动态 import 是硬性要求：sheetPage 被全应用复用，顶层静态引 notesEditor
    // 会把整条编辑器链路拖进表格的模块图（也躲开循环引用）
    const mod = await import('./notesEditor.js');
    await mod.openNote(rel);
  } catch (error) {
    toast(`打开笔记失败：${error?.message || error}`, 'danger');
  }
}

async function detachNoteFromRow(relPath, recordId) {
  const rel = String(relPath ?? '');
  if (!rel || recordId == null) return;
  try {
    await removeNoteRecord(rel, recordId);
    await reloadRecordNotes();
    repaintAttachmentCells(recordId);
    toast('已从这条记录解除笔记关联（笔记仍在笔记页）');
  } catch (error) {
    toast(`解除关联失败：${error?.message || error}`, 'danger');
  }
}

/** 本地时间戳，与笔记模块的 nowString 同格式（YYYY-MM-DD HH:mm:ss）。 */
function noteStampNow() {
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

/** 就地新建一篇笔记并挂到这一行：写文件 → 刷新关联 → 打开笔记页继续写。 */
async function createNoteForRow(row) {
  if (!row) return;
  try {
    const appData = window.__wrAppData?.() || {};
    const defaultTag = appData.tags?.[0] || '未分类';
    const stamp = noteStampNow();
    const saved = await writeNote({
      title: '未命名笔记',
      content: '',
      note_type: 'idea',
      status: 'usable',
      tag: defaultTag,
      sub_tag: '',
      created_at: stamp,
      updated_at: stamp,
      record_ids: [Number(row.id)],
    });
    if (!saved?.rel_path) throw new Error('后端未返回保存结果');
    await reloadRecordNotes();
    repaintAttachmentCells(row.id);
    toast('已新建并挂到这一行');
    await openNoteFromTable(saved.rel_path);
  } catch (error) {
    toast(`新建笔记失败：${error?.message || error}`, 'danger');
  }
}

/** 「＋」→ 挂一篇笔记：列出还没挂到这一行的笔记，点一条即挂上；第一项可以就地新建。 */
async function openNotePicker(anchorEl, row) {
  if (!row) return;
  const notes = await listNotes().catch(() => []);
  const linked = new Set((notesForRecord(row.id) || []).map(item => item.relPath));
  const options = (Array.isArray(notes) ? notes : [])
    .filter(item => item && item.rel_path && !linked.has(String(item.rel_path)))
    .slice(0, 50);
  const items = options
    .map(item => {
      const rel = String(item.rel_path);
      const title = String(item.title || '').trim() || rel.split('/').pop().replace(/\.md$/i, '');
      const meta = String(item.updated_at || item.created_at || '').slice(0, 10);
      return `<button type="button" class="sh-notepick-item" data-note-pick="${escapeHtml(rel)}" title="${escapeHtml(rel)}">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-notebook"/></svg>
        <span class="sh-notepick-title">${escapeHtml(title)}</span>
        <span class="sh-notepick-meta">${escapeHtml(meta)}</span>
      </button>`;
    })
    .join('');
  const el = openPopover(anchorEl, 'sh-notepick', `
    <div class="sh-menu-head">
      <span class="sh-menu-title">挂一篇笔记</span>
      <span class="sh-menu-sub">${options.length} 篇可选</span>
    </div>
    <div class="sh-menu-sep"></div>
    <div class="sh-notepick-list">
      <button type="button" class="sh-notepick-item sh-notepick-new" data-note-new="1">
        <span class="sh-notepick-plus" aria-hidden="true">＋</span>
        <span class="sh-notepick-title">新建笔记并挂上</span>
        <span class="sh-notepick-meta">写完自动挂到这一行</span>
      </button>
      ${items || '<div class="sh-notepick-empty">没有其它可挂的笔记</div>'}
    </div>`);
  if (!el) return;
  el.addEventListener('click', async event => {
    if (event.target.closest('[data-note-new]')) {
      closeFloats();
      await createNoteForRow(row);
      return;
    }
    const pick = event.target.closest('[data-note-pick]');
    if (!pick) return;
    const rel = pick.dataset.notePick;
    closeFloats();
    if (!rel) return;
    try {
      await addNoteRecord(rel, row.id);
      await reloadRecordNotes();
      repaintAttachmentCells(row.id);
      toast('已挂到这一行');
    } catch (error) {
      toast(`挂笔记失败：${error?.message || error}`, 'danger');
    }
  });
}

/** Excel 粘进来的都是纯文本，按字段类型收一下，别把 "1,234" 直接塞进数字列 */
function coercePasteValue(field, raw) {
  const text = String(raw ?? '').replace(/\r/g, '').trim();
  switch (field.type) {
    case 'multi_select':
      return text ? text.split(/[,，、;；]/).map(part => part.trim()).filter(Boolean) : [];
    case 'checkbox':
      return /^(1|true|是|✓|y|yes)$/i.test(text);
    case 'number': {
      if (!text) return '';
      const num = Number(text.replace(/,/g, ''));
      return Number.isFinite(num) ? num : null; // null = 这一格跳过
    }
    case 'attachment':
      return null; // 文本粘不进附件列
    case 'note':
      return null; // 笔记列没有值，粘文本无处可放
    case 'relation':
      // 关联列的值是「另一张表里的行 id」，一段纯文本对不上任何一行。
      // 硬塞进去只会得到一串渲染成空白的脏值（用户以为粘成功了），所以跳过并计数。
      return null;
    default:
      return text;
  }
}

/**
 * 从 Excel / WPS 粘一块进来。
 * 内部复制走的是类型化对象（能搬图片），这里只处理纯文本 TSV —— 两条路径并存，
 * 因为「内部复制」和「跨应用粘贴」的能力本来就不同，硬合成一条会丢图片。
 */
async function pasteTSVAt(cellEl, text) {
  const matrix = parseTSV(text);
  if (!matrix.length) return false;

  const anchorR = Number(cellEl.dataset.rowindex);
  const anchorC = Number(cellEl.dataset.col);
  if (Number.isNaN(anchorR) || Number.isNaN(anchorC)) return false;

  const rows = rowsInView();
  const cols = visibleOf(state.fields);
  const changes = [];
  let skipped = 0;

  for (let i = 0; i < matrix.length; i += 1) {
    for (let j = 0; j < matrix[i].length; j += 1) {
      const row = rows[anchorR + i];
      const field = cols[anchorC + j];
      if (!row || !field) { skipped += 1; continue; }
      const value = coercePasteValue(field, matrix[i][j]);
      if (value === null) { skipped += 1; continue; }
      changes.push({ row, field, before: row.values[field.key], after: value });
    }
  }
  return applyPastedChanges(changes, '粘贴', skipped);
}

/**
 * 带 HTML 结构的一块（可能含图片）→ 原地铺开。
 * 图先落地成附件项，再按单元格类型拼值 —— 顺序不能反：
 * coerceImportValue 要拿「src → 本地附件项」这张表。
 */
async function pasteModelAt(cellEl, model) {
  const anchorR = Number(cellEl.dataset.rowindex);
  const anchorC = Number(cellEl.dataset.col);
  if (Number.isNaN(anchorR) || Number.isNaN(anchorC)) return false;

  const rows = rowsInView();
  const cols = visibleOf(state.fields);
  const totalImages = model.imageCount;
  let result;
  markSaving();
  try {
    result = await buildBlockChanges({
      model,
      fields: cols,
      rows,
      anchorRow: anchorR,
      anchorCol: anchorC,
      onProgress: totalImages
        ? progress => setSaveHint(`保存图片 ${progress.done}/${progress.total}…`)
        : null,
    });
  } catch (error) {
    markSaved();
    toast(`粘贴失败：${error?.message || error}`, 'danger');
    return false;
  }
  return applyPastedChanges(result.changes, '粘贴', result.skipped, result.failedImages);
}

/**
 * 一批单元格改动 = 一次写库 + 一步撤销。
 * 粘贴（文本/图片）与以后可能的批量操作都走这里，避免「图片走得通、文本走另一套」
 * 那种两套语义 —— 撤销深度、提示文案、失败回滚必须完全一致。
 */
async function applyPastedChanges(changes, label, skipped = 0, failedImages = 0) {
  if (!changes.length) {
    toast(
      failedImages ? `${failedImages} 张图片没能保存` : '没有可粘贴的内容',
      failedImages ? 'danger' : 'info'
    );
    markSaved();
    return false;
  }

  for (const change of changes) change.row.values[change.field.key] = change.after;
  const touched = new Map();
  for (const change of changes) touched.set(String(change.row.id), change.row);

  const sheetId = state.sheet?.id;
  // 进草稿：写库交给 Ctrl+S / 保存按钮（撤销也是一步退回，不产生新的落库）
  for (const row of touched.values()) await writeRow(row);
  registerCellUndo(changes, `${label} ${changes.length} 格`, sheetId);

  // 整表重绘而不是只改受影响的格子：附件列要重新渲染缩略图，
  // 单格 innerHTML 换不掉图片节点（renderCell 会重建 img，但尺寸/折叠角标要重算）。
  renderSheet();
  // 类型检查：粘进来的值可能压根不在选项里（跨应用粘贴时只有文字，没有选项 id）。
  // 不静默收下 —— 给两个选择，默认「加为选项」，选「保留」的格子会带红角标。
  maybeAdoptPastedOptions(changes);
  const bits = [`已粘贴 ${changes.length} 格`];
  if (skipped) bits.push(`跳过 ${skipped} 格`);
  if (failedImages) bits.push(`${failedImages} 张图片没能保存`);
  toast(bits.join('，'), failedImages ? 'info' : 'success');
  return true;
}

/**
 * 粘贴之后的值检查：选项类字段里出现了不在选项中的值。
 *
 * 为什么在「写完」之后问，而不是写之前拦：
 * 那时候用户已经看到结果了（格子上的字是对的），要不要把它变成选项是个**整理**决定，
 * 不是数据合法性决定。拦在写之前会让人以为没粘成功。
 *
 * 两个出口，默认「加为选项」——这些值本来就是用户要的，缺的只是一个标签样式。
 * 选「保留原值」什么都不做：渲染层会按「不在选项里」给它挂红角标（派生，不用存标记），
 * 以后想加随时从字段面板那一排待补按钮加。
 */
function maybeAdoptPastedOptions(changes) {
  const byField = new Map();
  (changes || []).forEach(change => {
    const field = change?.field;
    if (!field || (field.type !== 'select' && field.type !== 'multi_select')) return;
    const bad = unmatchedTokens(field, change.after, fieldOptionsList(field));
    if (!bad.length) return;
    const entry = byField.get(field.id) || { field, values: new Set(), rowId: change.row.id };
    bad.forEach(value => entry.values.add(value));
    byField.set(field.id, entry);
  });
  if (!byField.size) return;

  const entries = [...byField.values()];
  const names = [...new Set(entries.flatMap(entry => [...entry.values]))];
  const anchorRow = entries[0].rowId;
  const anchorKey = entries[0].field.key;
  const cellEl = host?.querySelector(
    `.sh-cell[data-row="${CSS.escape(String(anchorRow))}"][data-key="${CSS.escape(String(anchorKey))}"]`
  );
  if (!cellEl) return;

  const preview = names.slice(0, 3).map(name => `「${escapeHtml(name)}」`).join(' ');
  const more = names.length > 3 ? ` 等 ${names.length} 个` : '';
  const panel = openPopoverSimple(
    cellEl,
    `<div class="sh-adopt">
       <div class="sh-adopt-h">${names.length} 个值不在选项里</div>
       <div class="sh-adopt-b">${preview}${more}</div>
       <div class="sh-adopt-actions">
         <button type="button" class="sh-btn is-primary" data-adopt-yes>加为选项</button>
         <button type="button" class="sh-btn" data-adopt-no>保留原值</button>
       </div>
       <div class="sh-adopt-hint">保留原值的格子会带一个红色感叹号，之后可以从字段面板补。</div>
     </div>`,
    'sh-adopt-pop'
  );
  panel.querySelector('[data-adopt-no]')?.addEventListener('click', () => closeFloats());
  panel.querySelector('[data-adopt-yes]')?.addEventListener('click', async () => {
    closeFloats();
    for (const entry of entries) await adoptValuesIntoField(entry.field, [...entry.values]);
  });
}

/**
 * 把若干个值补成这条字段的选项（立即写库并重画）。
 * 粘贴浮层、红角标、字段面板三条路共用这一份，免得「在哪儿加」行为不一样。
 * @returns {Promise<number>} 真加进去几个
 */
async function adoptValuesIntoField(field, values) {
  if (!field || !Array.isArray(values) || !values.length) return 0;
  const next = optionsFromValues(values, fieldOptionsList(field));
  const before = fieldOptionsList(field).length;
  if (next.length === before) return 0; // 全都有同名选项了，不用写库
  const optionsJson = mergeFieldOptions(field, { source: 'custom', options: next });
  try {
    await patchField(field.id, { options: optionsJson });
  } catch (error) {
    toast(`加为选项失败：${error?.message || error}`, 'danger');
    return 0;
  }
  // 就地更新内存里的字段，再整表重绘：红角标是按选项现算的，选项一变就没了
  field.options = optionsJson;
  const added = next.length - before;
  renderSheet();
  toast(`已加为选项 ${added} 个`, 'success');
  return added;
}

/**
 * 点单元格左上角那个红角标 = 把这个值加为选项。
 *
 * 之前角标只是个「说明」，用户看到红点却不知道下一步做什么 ——
 * 而补选项的入口在「字段」面板里，隔着三层。这里直接给一条一厘米的路。
 */
function openMismatchFix(cellEl) {
  const row = state.rows.find(item => String(item.id) === String(cellEl?.dataset.row));
  const field = state.fields.find(item => item.key === cellEl?.dataset.key);
  if (!row || !field) return;
  const bad = unmatchedTokens(field, row.values[field.key], fieldOptionsList(field));
  if (!bad.length) return;
  const preview = bad.slice(0, 3).map(value => `「${escapeHtml(value)}」`).join(' ');
  const more = bad.length > 3 ? ` 等 ${bad.length} 个` : '';
  const panel = openPopoverSimple(
    cellEl,
    `<div class="sh-adopt">
       <div class="sh-adopt-h">加到「${escapeHtml(field.label)}」的选项里？</div>
       <div class="sh-adopt-b">${preview}${more}</div>
       <div class="sh-adopt-actions">
         <button type="button" class="sh-btn is-primary" data-adopt-yes>加为选项</button>
         <button type="button" class="sh-btn" data-adopt-no>先不管</button>
       </div>
       <div class="sh-adopt-hint">加完之后这一列的下拉里就能选到它了。</div>
     </div>`,
    'sh-adopt-pop'
  );
  panel.querySelector('[data-adopt-no]')?.addEventListener('click', () => closeFloats());
  panel.querySelector('[data-adopt-yes]')?.addEventListener('click', async () => {
    closeFloats();
    await adoptValuesIntoField(field, bad);
  });
}

/** 保存状态那一行临时改文案：几十张图下载时总得有进度。 */
function setSaveHint(text) {
  const el = host?.querySelector('[data-save-state]');
  if (el) el.textContent = String(text);
}

/**
 * 没有落点的导入（空表 / 没选中格 / 块比表宽）。
 * 先弹预览：列名、类型、要不要新建列都得让用户看一眼 ——
 * 靠猜列类型建出来的表，改起来比重新导一遍还贵。
 */
function openBlockImport(snapshot, context = {}) {
  const table = context.table || state.sheet;
  if (!table) return;
  const model = parseClipboardPayload(snapshot);
  if (!model.rows.length) { toast('剪贴板里没有可导入的表格', 'info'); return; }

  openImportPreview({
    table,
    fields: context.fields || state.fields,
    rows: context.rows || state.rows,
    model,
    toast,
    onDone: async result => {
      if (state.sheet && String(state.sheet.id) === String(table.id)) {
        await reloadFields();
        await reloadRows();
        renderSheet({ resetScroll: true });
      } else {
        await refreshSheets();
      }
      registerImportUndo(table, result);
    },
  });
}

/**
 * 整批导入登记成**一步**撤销。
 * 只做 undo 不做 redo：导入会新建列，redo 要重建列并还原每一格的 key，
 * 做不到「按一下就回来」的程度，给个半吊子的重做反而会让人以为数据丢了。
 */
function registerImportUndo(table, result) {
  const rowIds = [...(result.createdRows || [])];
  const fieldIds = (result.createdFields || []).map(field => field.id);
  const hiddenIds = (result.hiddenFields || []).map(field => field.id);
  if (!rowIds.length && !fieldIds.length && !hiddenIds.length) return;

  undoStack.push({
    label: result.label || `导入 ${result.rowCount} 行`,
    undo: async () => {
      for (const id of rowIds) {
        try { await deleteRow(id); } catch (error) { /* 尽力回滚 */ }
      }
      for (const id of fieldIds) {
        try { await deleteTableField(table, id); } catch (error) { /* 尽力回滚 */ }
      }
      for (const id of hiddenIds) {
        try { await patchTableField(table, id, { visible: 1 }); } catch (error) { /* 尽力回滚 */ }
      }
      if (state.sheet && String(state.sheet.id) === String(table.id)) {
        await reloadFields();
        await reloadRows();
        renderSheet();
      }
      toast('已撤销导入', 'info');
    },
  });
}

async function insertRows(row, count, side) {
  const sortIndex = Number(row.sort || 0) + (side === 'below' ? 1 : 0);
  try {
    await insertTableRowsAt(state.sheet, sortIndex, count);
    await reloadRows();
    await touchSheet(state.sheet.id);
  } catch (error) {
    toast(`插入行失败：${error?.message || error}`, 'danger');
    return;
  }
  renderSheet();
  toast(`已插入 ${count} 行`);
}

// 行高：拖行下缘 / 双击自适应都落到这里。
// 0 表示「恢复默认」—— 必须写 SQL NULL，不能写 0（buildRow 会把 0 当成没设过，
// 但数据库里留个 0 会让「下次自适应」判等失效）。
async function applyRowHeight(row, height) {
  const before = Number(row.height) || 0;
  const next = Math.round(Number(height) || 0);
  if (before === next) { renderSheet(); return; }
  try {
    await setRowHeight(row.id, next || null);
  } catch (error) {
    toast(`行高没存住：${error?.message || error}`, 'danger');
    renderSheet();
    return;
  }
  row.height = next;
  undoStack.push({
    label: next ? `调整行高到 ${next}px` : '改为自动行高',
    undo: async () => { await setRowHeight(row.id, before || null); row.height = before; renderSheet(); },
    redo: async () => { await setRowHeight(row.id, next || null); row.height = next; renderSheet(); },
  });
  renderSheet();
}

// 最适合的行高 = 「自动」（2026-12-08 改语义）。
//
// 以前这里按内容量一遍、把结果**写成一个固定像素值**（按 13.5px 字宽估行数 × 21 + 20），
// 于是「最适合」变成了一次性快照：之后内容变多、列宽变化都不会再跟 —— Sir 的原话是
// 「好像我这个自动设置行高，是基于内容，调整一次而已」。而那个估算还经常低估
// （按 13.5px 字宽猜折行），估出 28px 就把行压成一行，反过来又变成「非编辑态字好少」。
//
// 现在写回 NULL：行高由内容实时决定（换行列显示全文、行跟着长），
// 想固定就用菜单里的像素输入框（那一份逻辑没动）。
async function autoFitRow(row) {
  const before = Number(row.height) || 0;
  await applyRowHeight(row, 0);
  toast(before ? '行高已改为自动，随内容变化' : '行高已经是自动的（随内容变化）');
}

// 列上的「换行」开关（格子上可以再单独覆盖，见 applyCellFormatToEl）
function isWrapField(field) {
  try {
    const parsed = field?.options ? JSON.parse(field.options) : null;
    return Boolean(parsed && parsed.wrap);
  } catch (error) {
    return false;
  }
}

// 静态态的折行行数按「这一行实际有多高」算，不按 row.height。
//
// tr 的 height 在表格里只是**下限**：附件图片（现象图）会把行顶到 130px，
// 而行高还写着 28 —— 按 28 算 clamp 只有 1 行，格子下面空着一大片却只显示「1.」，
// 这正是「非编辑态显示的字好少」。图片是异步载入的，所以渲染后量一次、
// 每次图片 load 再量一次（见 initSheetPage 里的捕获监听）。
//
// 测量口径必须用 **tr 的高度**：.is-clamped 格自己是 height:auto，量它等于量它自己的
// 内容（成环）。又因为补行会让内容变高，取 max(设定值, 当前行高) 当下限 ——
// 只会把已有的空白填满，不会自己把行越撑越高。
function clampCellsOf(scope) {
  if (!scope) return [];
  const list = [...scope.querySelectorAll('.sh-cell.is-clamped')];
  if (scope.matches?.('.sh-cell.is-clamped')) list.unshift(scope);
  return list;
}

// 导出给探针单独调用（渲染路径之外的唯一用途）
export function syncClamps(root) {
  const scope = root || host;
  if (!scope) return;
  clampCellsOf(scope).forEach(cell => {
    const tr = cell.closest('.sh-row');
    if (!tr) return;
    const stored = parseFloat(tr.style.height) || 0;
    const rowHeight = Math.max(stored, tr.getBoundingClientRect().height);
    if (!rowHeight) return;
    // 上下内边距 18（9+9），一行 21.6（line-height 1.6 × 13.5）
    const lines = Math.max(1, Math.floor((rowHeight - 18) / 21.6));
    if (lines !== Number(cell.style.getPropertyValue('--clamp'))) {
      cell.style.setProperty('--clamp', String(lines));
    }
  });
}

// 自动行：「行高 ≥ 该行所有单元格内容」由 rowMetrics#syncAutoRows 量（含图片），
// 这里只负责在正确时机调它 —— 渲染后、图片 load 后、改设置后、改格式后。
let clampSyncFrame = 0;
let clampRoots = new Set();
let clampAll = false;
function scheduleClampSync(root) {
  if (root) clampRoots.add(root); else clampAll = true;
  if (clampSyncFrame) return;
  clampSyncFrame = requestAnimationFrame(() => {
    clampSyncFrame = 0;
    // 整表量一次（渲染后）或只量图片所在的那一行（一张张 load 时全表重排会卡）
    const targets = clampAll ? [null] : [...clampRoots];
    clampAll = false;
    clampRoots = new Set();
    targets.forEach(target => {
      // 先补行高再算裁剪行数：顺序反了的话，裁剪行数会按「补高之前」的行算
      syncAutoRows(target || undefined);
      syncClamps(target || undefined);
    });
  });
}

function openDetail(row) {
  // 用可见序列而不是平铺全量：抽屉上的「第 N / M 条」要和屏幕上看到的顺序一致
  const list = rowsInView();
  const index = list.findIndex(item => String(item.id) === String(row.id)) + 1;
  // 卡片布局是**表级**一份：预置表全应用共用 `preset`，自建表按 id 各一份。
  const layoutKey = state.sheet?.kind === 'preset' ? 'preset' : `sheet:${state.sheet?.id ?? ''}`;
  openRowDrawer({
    row,
    fields: state.fields,
    layoutKey,
    tableLabel: state.sheet?.name || '',
    index,
    total: list.length,
    subtitle: `${state.sheet.name} · 第 ${index} / ${list.length} 条`,
    onCellClick: (field, cellEl, editOpts = {}) => {
      const live = state.rows.find(item => String(item.id) === String(row.id)) || row;
      // editOpts.char = 卡片里「直接敲字覆盖」传进来的首字符，和表格走同一条编辑器路径
      startCellEdit(field, live, cellEl, editOpts);
    },
    // 卡片里按 Delete / Backspace：清空这一格（走 commitCell，所以同样进撤销栈）
    onCellClear: (field, cellEl) => {
      const live = state.rows.find(item => String(item.id) === String(row.id)) || row;
      void commitCell(field, live, cellEl, blankFor(field));
    },
    // 附件格右下角的「＋」：和表格里走同一个来源菜单（抽屉不会被关掉，
    // 因为菜单是浮层层；老实现里它会把抽屉一起收走）
    onAttachmentAdd: (anchorEl, field, cellEl) => {
      const live = state.rows.find(item => String(item.id) === String(row.id)) || row;
      void openAttachmentAddMenu(anchorEl, field, live, cellEl);
    },
    // 抽屉里的文件胶囊：和表格里同三个动作
    onFileChip: (chip) => {
      openFileActionMenu(chip, { path: chip.dataset.path, name: chip.dataset.name }, {
        reveal: path => invoke('reveal_path', { path }).catch(error => toast(`定位失败：${error?.message || error}`, 'danger')),
        open: path => invoke('open_path_with_app', { path, app: null }).catch(error => toast(`打开失败：${error?.message || error}`, 'danger')),
        openWith: path => invoke('open_path_with_dialog', { path }).catch(error => toast(`打开方式失败：${error?.message || error}`, 'danger')),
      });
    },
    // 卡片里的附件：看大图 / 右键菜单都回落到表格那一套 —— 用户在卡片里右键一张图，
    // 期待的动作和在表格里右键同一张图完全一样，两处各写一份就会长歪。
    onAttachmentPreview: (field) => {
      const live = state.rows.find(item => String(item.id) === String(row.id)) || row;
      const att = attachmentContext(live, field);
      att.openAt(att.gallery[0]);
    },
    onAttachmentMenu: (field, el, point) => {
      const live = state.rows.find(item => String(item.id) === String(row.id)) || row;
      const att = attachmentContext(live, field);
      const want = el?.dataset?.path || '';
      const item = att.gallery.find(entry => entry.path && entry.path === want) || att.gallery[0];
      if (item) openAttachmentMenu(el, item, { ...att.actions, point });
    },
    onDelete: target => removeRow(target),
    // 「⋯」里的动作：把这张表挂到当前行（T07）。keepOpen = 先不关抽屉 ——
    // 选择器是模态，关了抽屉再弹窗会闪一下。
    actions: [
      {
        key: 'attach-sheet',
        label: '在此行挂一张表…',
        keepOpen: true,
        run: () => { void openAttachSheetPicker(row); },
      },
    ],
    // 抽屉里能挂 / 摘笔记：关掉后把附件列的胶囊刷一次，否则表格上还是旧的
    onClose: () => {
      void reloadRecordNotes().then(() => repaintAttachmentCells());
    },
    // 抽屉里改标题走的是 patchRecord（没经过 writeRow / commitCell），
    // 网格上那一格不会自己变 —— 关掉抽屉还写着旧字，看起来就是「没保存」。
    // 「字段」区的滑杆面板：隐藏 / 顺序 / 大小都存在这个字段自己的 options 里
    onFieldLayoutChange: (field, drawer) => saveFieldDrawer(state.sheet, field, drawer),
    onTitleSaved: (field, value) => {
      if (!field || !host) return;
      const cellEl = host.querySelector(
        `.sh-cell[data-row="${CSS.escape(String(row.id))}"][data-key="${CSS.escape(field.key)}"]`
      );
      if (cellEl && !cellEl.classList.contains('ft-cell-editing')) {
        cellEl.innerHTML = renderCell(field, value, cellCtx(field, row));
      }
      // 改标题走 patchRecord 直接落库了：把「库里已经是这个值」告诉草稿层
      drafts.syncExternal(row);
    },
    onPrev: () => {
      const prev = list[index - 2];
      if (!prev) return;
      closeAllPanels();
      openDetail(prev);
    },
    onNext: () => {
      const next = list[index];
      if (!next) return;
      closeAllPanels();
      openDetail(next);
    },
  });
}

// ==========================================
// 字段操作
// ==========================================

function addFieldAt(anchorField, side) {
  const ordered = [...state.fields].sort((a, b) => Number(a.sort) - Number(b.sort));
  const index = anchorField ? ordered.findIndex(item => item.id === anchorField.id) : ordered.length - 1;
  const anchorSort = Number(ordered[index]?.sort || 0);
  const insertSort = side === 'left' ? anchorSort : anchorSort + 1;
  // 不再「先落一条新字段再开面板」：用户按 Esc / 取消会永久留下一条空列。
  // 现在只有点了「保存字段」才真正建列。
  openFieldPanelFor(null, { mode: 'new', sort: insertSort });
}

function openFieldPanelFor(field, { mode = 'edit', sort = null } = {}) {
  openFieldPanel({
    field: mode === 'edit' ? field : null,
    sheetName: state.sheet?.name || '',
    // 关联字段要选「指向哪张表」：表清单来自已加载的 state.sheets（含预置表），
    // 现值告诉面板「默认指自己这张表」。
    tables: state.sheets.map(item => ({ id: item.id, name: item.name, kind: item.kind })),
    selfTableId: state.sheet?.id ?? null,
    // 面板要「自动识别这一列已经有什么值」：直接从已加载的行里数，不再打一次库。
    // 只对选项类字段有用，其它类型传空数组（面板会忽略）。
    columnValues:
      mode === 'edit' && field
        ? columnValueStats(state.rows, field)
        : [],
    onSave: async payload => {
      try {
        const hasOptions = payload.type === 'select' || payload.type === 'multi_select';
        // 只覆盖本次真正改到的键。以前是「重新拼一个 options JSON」，
        // 顺手把列级 format（底色/对齐/换行）抹掉了 —— 改个字段名就丢格式。
        const optionsJson = mergeFieldOptions(field, {
          source: 'custom',
          options: hasOptions ? payload.options || [] : undefined,
          // 类型换了就把不再适用的开关显式清掉，别留一个看不见的 wrap / precision
          wrap: payload.type === 'text' ? (payload.wrap ? true : null) : null,
          // 新键 precision（日/分/秒）；minute 是默认档，不落库。
          // dateOnly 继续双写：它才是老版本认的那个键，删了整个列会对老版本「变回带时间」。
          precision: payload.type === 'date' && payload.precision !== 'minute' ? payload.precision : null,
          dateOnly: payload.type === 'date' && payload.precision === 'day' ? true : null,
          // 关联的两个开关同理：类型换走就删，否则「改回文本」还会留着 targetSheetId，
          // 以后有人按它算引用范围就会算错。
          targetSheetId: payload.type === 'relation' ? Number(payload.targetSheetId) || null : null,
          multiple: payload.type === 'relation' && payload.multiple ? true : null,
        });
        if (mode === 'edit' && field) {
          await patchField(field.id, {
            label: payload.label,
            type: payload.type,
            options: optionsJson,
          });
          toast('字段已更新');
        } else {
          await createField(state.sheet.id, {
            label: payload.label,
            type: payload.type,
            options: optionsJson,
            sort,
          });
          toast('字段已添加');
        }
        await reloadFields();
        renderSheet();
        // 登记撤销。以前这里什么都不记 —— 用户建完列按 Ctrl+Z 完全没反应，
        // 反而把更早的单元格改动静静撤掉了。
        if (mode === 'edit' && field) {
          registerFieldEditUndo(fieldSnapshot(field), {
            ...fieldSnapshot(field),
            label: payload.label,
            type: payload.type,
            options: optionsJson,
          });
        } else {
          // createField 会返回新建的那一条；万一拿不到（老路径），
          // 就在刷新后的字段表里按 label + sort 兜一把。
          const created = state.fields.find(item => item.label === payload.label && Number(item.sort) === Number(sort));
          registerFieldCreateUndo(fieldSnapshot(created));
        }
      } catch (error) {
        toast(`保存字段失败：${error?.message || error}`, 'danger');
      }
    },
    onDelete: async target => {
      if (!target) return;
      const snapshot = fieldSnapshot(target);
      try {
        await deleteField(target.id);
        await reloadFields();
      } catch (error) {
        toast(`删除字段失败：${error?.message || error}`, 'danger');
        return;
      }
      renderSheet();
      // 删列也要能撤：撤销时把定义整份插回同一个 key，这一列的值立刻回来
      registerFieldDeleteUndo(snapshot);
      toast(`已删除「${target.label}」，Ctrl+Z 可撤回`);
    },
  });
}

// ==========================================
// 新建 / 重命名 / 删除表
// ==========================================

// 模板名 → 默认表名：「任务跟踪」补成「任务跟踪表」，读起来才像一张表
function defaultSheetName(templateKey) {
  const name = SHEET_TEMPLATES.find(item => item.key === templateKey)?.name || '新建表格';
  return name.endsWith('表') ? name : `${name}表`;
}

function openNewSheetModal(preset = null) {
  const defaultTemplate = preset || 'task';
  const taskOptions = [
    '<option value="">不归属任务</option>',
    ...state.tasks.map(
      task => `<option value="${escapeHtml(task.id)}">${escapeHtml(task.label)}${task.done ? '（已完成）' : ''}</option>`
    ),
  ].join('');

  const body = `
    <div class="sh-modal">
      <label class="sh-label">表格名称</label>
      <input type="text" class="sh-input" data-name value="${escapeHtml(defaultSheetName(defaultTemplate))}" placeholder="例如：任务跟踪表" />

      <label class="sh-label sh-label-gap">所属任务</label>
      <select class="sh-select" data-task>${taskOptions}</select>

      <label class="sh-label sh-label-gap">起点</label>
      <div class="sh-template-list" data-templates>
        ${SHEET_TEMPLATES.map(
          item => `<button type="button" class="sh-template${item.key === defaultTemplate ? ' is-active' : ''}" data-template="${item.key}">
            <span class="sh-template-name">${escapeHtml(item.name)}</span>
            <span class="sh-template-desc">${escapeHtml(item.desc)}</span>
          </button>`
        ).join('')}
      </div>
      <div class="sh-empty-note">数据写入本地数据库，不联网也能用。</div>
    </div>`;

  window.showModal?.('新建表格', body, modalBody => {
    const nameInput = modalBody.querySelector('[data-name]');
    nameInput?.focus();
    nameInput?.select();
    modalBody.querySelector('[data-templates]')?.addEventListener('click', event => {
      const btn = event.target.closest('[data-template]');
      if (!btn) return;
      modalBody.querySelectorAll('.sh-template').forEach(item => item.classList.toggle('is-active', item === btn));
      if (nameInput) nameInput.value = defaultSheetName(btn.dataset.template);
    });
  }, async modalBody => {
    const name = modalBody.querySelector('[data-name]')?.value.trim();
    const template = modalBody.querySelector('.sh-template.is-active')?.dataset.template || 'blank';
    const taskId = modalBody.querySelector('[data-task]')?.value || null;
    if (!name) { modalBody.querySelector('[data-name]')?.focus(); return false; }
    try {
      const sheetId = await createSheet({ name, taskId, templateKey: template });
      await refreshSheets();
      await openSheet(sheetId, { autoOpen: true });
      toast('表格已创建');
      return true;
    } catch (error) {
      toast(`创建失败：${error?.message || error}`, 'danger');
      return false;
    }
  }, { btnText: '创建表格' });
}

/**
 * 表备注：表库列表上表名下面那一行字。
 *
 * 刻意不做「表内页头也能编辑」：备注的读者是「还没进表的人」，
 * 编辑入口跟着列表的 ⋯ 走就够了，多一个入口只多一处要同步的地方。
 */
function editSheetNote(target) {
  if (!target) return;
  void (async () => {
    let current = '';
    try { current = await getSheetNote(target.id); } catch (error) { current = ''; }
    window.showModal?.('表备注', `
      <div class="sh-modal">
        <label class="sh-label">备注（显示在表名下面，留空则只显示表名）</label>
        <input type="text" class="sh-input" data-note maxlength="120" value="${escapeHtml(current)}"
               placeholder="例如：客户三个批次，等对方给参数" />
      </div>`, modalBody => {
      const input = modalBody.querySelector('[data-note]');
      input?.focus();
      input?.select();
    }, async modalBody => {
      const note = modalBody.querySelector('[data-note]')?.value ?? '';
      try {
        await setSheetNote(target.id, note);
      } catch (error) {
        toast(`备注没存住：${error?.message || error}`, 'danger');
        return false;
      }
      const trimmed = String(note).trim();
      if (trimmed) state.sheetNotes.set(String(target.id), trimmed);
      else state.sheetNotes.delete(String(target.id));
      // 宿主（main.js）负责画表库列表，改完备注要让它重画一次
      notifySheetList();
      toast(trimmed ? '备注已更新' : '备注已清空');
      return true;
    }, { btnText: '保存' });
  })();
}

function renameSheet(target = state.sheet) {
  if (!target) return;
  window.showModal?.('重命名表格', `
    <div class="sh-modal">
      <label class="sh-label">表格名称</label>
      <input type="text" class="sh-input" data-name value="${escapeHtml(target.name)}" />
    </div>`, modalBody => {
    const input = modalBody.querySelector('[data-name]');
    input?.focus();
    input?.select();
  }, async modalBody => {
    const name = modalBody.querySelector('[data-name]')?.value.trim();
    if (!name) return false;
    try {
      await updateSheet(target.id, { name });
    } catch (error) {
      toast(`重命名失败：${error?.message || error}`, 'danger');
      return false;
    }
    target.name = name;
    await refreshSheets();
    // 只有「正开着的表」需要重画表内；从列表改名时列表会跟着 refreshSheets 自己更新
    if (state.sheet && String(state.sheet.id) === String(target.id)) renderSheet();
    toast('已重命名');
    return true;
  }, { btnText: '保存' });
}

// 表格动作菜单（重命名 / 设为默认 / 改所属任务 / 删除）。
// target 默认是「正打开的表」，但表格页改成「表库 → 表内」两层之后，
// 列表行上的 ⋯ 也要能用 —— 那时 state.sheet 是 null，必须由调用方传进来。
function openSheetMenu(anchorEl, target = null) {
  const sheet = target || state.sheet;
  if (!sheet) return;

  // 「这张是不是默认表」存在 settings 里，要 await 才能取到；
  // 菜单因此晚一帧出现 —— 比点开一眼看不见当前状态要好。
  void (async () => {
    let defaultId = null;
    let note = '';
    try { defaultId = await getDefaultTableId(); } catch (error) { defaultId = null; }
    try { note = await getSheetNote(sheet.id); } catch (error) { note = ''; }
    const isDefault = String(defaultId) === String(sheet.id);

    const el = openPopoverSimple(anchorEl, `
      <button type="button" class="sh-menu-item" data-sheet-act="rename">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-pencil"/></svg>重命名表格
      </button>
      <button type="button" class="sh-menu-item" data-sheet-act="note">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-type-text"/></svg>${note ? '改备注…' : '加备注…'}
      </button>
      ${isDefault
        ? '<div class="sh-menu-note">默认表：快速记录都写进这张表</div>'
        : `<button type="button" class="sh-menu-item" data-sheet-act="default">
            <svg class="wr-icon" aria-hidden="true"><use href="#ic-check"/></svg>设为默认表
          </button>`}
      <div class="sh-colmenu-sep"></div>
      <button type="button" class="sh-menu-item" data-sheet-act="task">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-tag"/></svg>改所属任务
      </button>
      <button type="button" class="sh-menu-item" data-sheet-act="import">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-copy"/></svg>从剪贴板导入…
      </button>
      <div class="sh-colmenu-sep"></div>
      <button type="button" class="sh-menu-item is-danger" data-sheet-act="delete">
        <svg class="wr-icon" aria-hidden="true"><use href="#ic-trash"/></svg>删除表格
      </button>`);
    el.classList.add('sh-rowmenu');
    el.addEventListener('click', async event => {
      const action = event.target.closest('[data-sheet-act]')?.dataset.sheetAct;
      if (!action) return;
      closeAllPanels();
      if (action === 'rename') renameSheet(sheet);
      if (action === 'note') editSheetNote(sheet);
      if (action === 'default') {
        // 没有文本列的表当默认表等于「随手记没地方写」：让它当场说清楚，
        // 而不是等用户记完一笔才发现什么都没落下。
        if (String(sheet.kind || '') !== 'preset') {
          let fields = [];
          try { fields = await readTableFields(sheet); } catch (error) { fields = []; }
          if (!fields.some(field => field.type === 'text')) {
            toast('这张表没有文本列：快速记录没地方写，先加一列文本', 'info');
            return;
          }
        }
        try {
          await setDefaultTableId(sheet.id);
        } catch (error) {
          toast(`设为默认表失败：${error?.message || error}`, 'danger');
          return;
        }
        await refreshSheets();
        toast('已设为默认表：快速记录会写进这里');
      }
      if (action === 'task') {
        const taskOptions = ['<option value="">不归属任务</option>', ...state.tasks.map(task => `<option value="${escapeHtml(task.id)}" ${String(task.id) === String(sheet.task_id) ? 'selected' : ''}>${escapeHtml(task.label)}${task.done ? '（已完成）' : ''}</option>`)].join('');
        window.showModal?.('改所属任务', `<div class="sh-modal"><label class="sh-label">所属任务</label><select class="sh-select" data-task>${taskOptions}</select></div>`, null, async modalBody => {
          const value = modalBody.querySelector('[data-task]')?.value || null;
          try {
            await updateSheet(sheet.id, { task_id: value == null ? null : Number(value) });
          } catch (error) {
            toast(`更新归属失败：${error?.message || error}`, 'danger');
            return false;
          }
          sheet.task_id = value;
          await refreshSheets();
          if (state.sheet && String(state.sheet.id) === String(sheet.id)) renderSheet();
          toast('已更新归属');
          return true;
        }, { btnText: '保存' });
      }
      if (action === 'import') {
        // 从表库的卡片菜单进来时这张表可能没被打开：字段和行要现查，
        // 不能拿 state 里那张表的数据凑（会把内容导进错误的表）。
        const isOpen = state.sheet && String(state.sheet.id) === String(sheet.id);
        openPasteCapture({
          toast,
          onSnapshot: async snapshot => {
            let fields = isOpen ? state.fields : [];
            let rows = isOpen ? state.rows : [];
            if (!isOpen) {
              try {
                fields = await readTableFields(sheet);
                rows = await readTableRows(sheet);
              } catch (error) {
                fields = [];
                rows = [];
              }
            }
            openBlockImport(snapshot, { table: sheet, fields, rows });
          },
        });
      }
      if (action === 'delete') {
        // 行数优先用列表摘要里的 row_count：从表库删表时这张表没被打开过，state.rows 是空的
        const total = state.sheet && String(state.sheet.id) === String(sheet.id)
          ? state.rows.length
          : Number(sheet.row_count) || 0;
        // 预置表的行不在 sheet_field / sheet_id 体系里，删表会连它的记录一起走。
        // 这句话必须写在按钮之前 —— 用户点的那一下，代价得让他先看见。
        const presetHint = String(sheet.kind || '') === 'preset'
          ? '<br>它的记录会一起清掉（标题、正文、分类、附件都在里面），无法撤销。'
          : '此操作无法撤销。';
        window.showModal?.('删除表格', `<p style="margin:0;">删除「${escapeHtml(sheet.name)}」${total ? `以及它的 ${total} 条记录` : ''}？${presetHint}</p>`, null, async () => {
          const wasOpen = state.sheet && String(state.sheet.id) === String(sheet.id);
          try {
            await deleteSheet(sheet.id);
          } catch (error) {
            const message = String(error?.message || error);
            toast(message.startsWith('这是最后一张表') ? message : `删除失败：${message}`, 'danger');
            return false;
          }
          if (wasOpen) backToLibrary();
          else await refreshSheets();
          toast('表格已删除');
          return true;
        }, { danger: true, btnText: '删除' });
      }
    });
  })();
}

// 表库里按 id 打开菜单：宿主只拿得到列表摘要，不持有 sheet 对象。
export function openSheetMenuFor(sheetId, anchorEl) {
  const sheet = state.sheets.find(item => String(item.id) === String(sheetId));
  if (sheet) openSheetMenu(anchorEl, sheet);
}

// ==========================================
// 事件
// ==========================================

// ==========================================
// 选区（与基础表同一套内核：gridCore.createSelection）
// ==========================================
//
// 这里原来是一套自建状态：{ mode, cells:Set, rowIds, fieldKeys, anchor }，
// 每种形态各配一条绘制路径（applyCellSet / paintCellSelection /
// toggleFieldSelection / toggleRowSelection / paintRowSelection），
// 加上自己的拖框与键盘，约 400 行。基础表那边另有一套 —— 于是「选中一格再按
// 方向键」在两个表里是两种手感，改一个快捷键要改两处。
//
// 现在统一走 gridCore，本文件只做两件事：
//   ① 把内核快照画到 DOM 上（paintSelection）；
//   ② 把「下标」翻译成「行 id / 字段 key」（数据库认的是这两个，不认下标）。
// 内核的坐标 = 筛选后列表里的下标，和 data-rowindex / data-col 完全一致。

let grid = null;
let fillHandle = null;

// "行:列" → 单元格元素。拖框选择时按格遍历，避免每次 pointermove 全表
// querySelectorAll（几千格时明显卡）。
let cellEls = new Map();
let dragSel = null;
// 整行 / 整列的拖选状态（按住列头横拖、按住行号竖拖）
let lineSel = null;
let suppressClick = false;

// 层级视图的缓存：rowsInView() 会被选区描边、键盘、拖选反复调用，
// 每次都重建森林在 1000 行表上是纯浪费。键里带 rowsToken / 折叠版本 / 筛选条件，
// 任何一样变了才重算。
let viewCache = { key: '', rows: [], meta: new Map() };
let collapsedVersion = 0;

function viewSignature() {
  return [
    state.rowsToken,
    collapsedVersion,
    state.search || '',
    JSON.stringify(activeFilters()),
    JSON.stringify(state.sorts),
  ].join('|');
}

/**
 * 当前该显示哪些行、按什么顺序。
 *
 * 层级在这里收口：筛选/排序先跑，**再**建森林 —— 父被筛掉的行当根（recordTree 的既定语义），
 * 这样「筛出一部分」不会整枝消失，也不会凭空多出缩进。
 */
function rowsInView() {
  const key = viewSignature();
  if (viewCache.key === key) return viewCache.rows;
  const filtered = filterRows(state.rows);
  const flat = flattenVisibleTree(filtered, effectiveCollapsed(filtered), {
    // 标题解析交给这一层：自建表的标题在 values 的某个文本列里，
    // 预置表才有 record.title。内核不该知道这种差别。
    titleOf: row => rowTitle(row?.values, state.fields),
  });
  viewCache = {
    key,
    rows: flat.map(item => item.row),
    meta: new Map(flat.map(item => [String(item.row.id), item])),
  };
  return viewCache.rows;
}

/**
 * 折叠集合。没存过偏好时按既定规则「只展开第 1 层」——
 * 即所有有子项的行都折叠。整张表都是平的时候这个集合是空的，行为与以前完全一致。
 */
function effectiveCollapsed(filtered) {
  if (state.collapsed instanceof Set) return state.collapsed;
  const parents = new Set();
  filtered.forEach(row => {
    const parentId = Number(row?.parent_id);
    if (Number.isInteger(parentId) && parentId > 0) parents.add(parentId);
  });
  return parents;
}

/**
 * 从一份既成的 meta 表里取某行的层级信息。
 *
 * 单独拎出来是因为「行列表」和「meta」必须是同一次计算的两半：
 * 渲染循环里先取 rows、再逐行问 treeMetaOf，中途 viewCache 一旦被重建，
 * 就会拿新 meta 配旧行 —— 表现为「折叠没反应」「子行不缩进」「编辑错行」。
 *
 * @param {Map<string, object>} metaMap  viewCache.meta 的快照
 * @param {object} row
 */
function treeMetaIn(metaMap, row) {
  if (!row || !(metaMap instanceof Map)) return null;
  const meta = metaMap.get(String(row.id)) || null;
  // 深度 1 且没有子项 = 普通行，不画任何层级装饰
  if (!meta || (meta.depth <= 1 && !meta.hasChildren)) return null;
  return meta;
}

/** 某一行的层级信息（缩进 / 是否有子项 / 是否折叠 / 路径前缀）。平表返回 null。 */
function treeMetaOf(row) {
  if (!row) return null;
  rowsInView(); // 确保 viewCache 就绪
  return treeMetaIn(viewCache.meta, row);
}

/**
 * 这张表在**当前视图**里到底有没有层级。
 *
 * 只给 table 打一个 class 用：有层级时第一列要留 6px 箭头位，平表一像素都不动
 * （补出来的空白没有任何道理，也不该让所有既有表跟着走样）。
 * 判据是 treeMetaOf 而非 parent_id：子项全被折叠起来的那一屏，屏幕上只剩父行，
 * 而父行恰恰是唯一还带箭头的一行 —— 只看 parent_id 会把它判成平表。
 */
function hasTreeView() {
  const rows = rowsInView();
  const metaMap = viewCache.meta;
  return rows.some(row => treeMetaIn(metaMap, row) !== null);
}

async function toggleCollapsed(rowId) {
  const id = Number(rowId);
  if (!Number.isInteger(id) || id <= 0) return;
  const list = filterRows(state.rows);
  const current = new Set(effectiveCollapsed(list));
  if (current.has(id)) current.delete(id);
  else current.add(id);
  state.collapsed = current;
  collapsedVersion += 1;
  renderSheet();
  // 折叠状态要跟表走、要能进备份 —— 存 settings，不存 localStorage
  if (state.sheet) {
    try {
      await setSheetCollapsed(state.sheet.id, [...current]);
    } catch (error) {
      console.warn('[sheetPage] 保存折叠状态失败', error);
    }
  }
}

function colsInView() {
  return visibleOf(state.fields);
}

function cellElAt(r, c) {
  return cellEls.get(`${r}:${c}`) || null;
}

function rowAt(r) {
  return rowsInView()[r] || null;
}

function fieldAt(c) {
  return colsInView()[c] || null;
}

// 整行/整列选区在内核里存的是下标；批量条和写库认的是行 id / 字段 key。
function pickedRowIds() {
  const list = rowsInView();
  if (!grid) return [];
  return grid.sel.rowsList().map(r => list[r]?.id).filter(id => id != null);
}

function pickedFieldKeys() {
  const list = colsInView();
  if (!grid) return [];
  return grid.sel.colsList().map(c => list[c]?.key).filter(Boolean);
}

function isEditingCell() {
  return Boolean(host?.querySelector('.ft-cell-editing'));
}

function clearSelection() {
  if (grid) grid.sel.clear();
  cellEls.forEach(el => el.classList.remove('is-sel', 'is-active'));
  host?.querySelectorAll('.sh-th.is-sel, .sh-rownum.is-sel').forEach(el => el.classList.remove('is-sel'));
  updateBulkBar();
  fillHandle?.reposition();
}

/**
 * 把内核的选区画到 DOM 上。
 *
 * 不再遍历整张 cellEls（5000 行滚到底 = 5 万个格子，每次点选都扫一遍太慢）：
 * 先只清掉旧的高亮 DOM，再按选区范围从 cellEls 里按坐标取格子点亮。
 */
function paintSelection() {
  if (!grid || !host) return;
  const snap = grid.sel.snapshot();

  host.querySelectorAll('.sh-cell.is-sel, .sh-cell.is-active').forEach(el => {
    el.classList.remove('is-sel', 'is-active');
  });
  host.querySelectorAll('.sh-th.is-sel').forEach(el => el.classList.remove('is-sel'));
  host.querySelectorAll('.sh-rownum.is-sel').forEach(el => el.classList.remove('is-sel'));

  const mark = (r, c) => cellElAt(r, c)?.classList.add('is-sel');
  if (snap.mode === 'rows') {
    const cols = colsInView().length;
    snap.rows.forEach(r => {
      for (let c = 0; c < cols; c += 1) mark(r, c);
    });
  } else if (snap.mode === 'cols') {
    const rows = rowsInView().length;
    snap.cols.forEach(c => {
      for (let r = 0; r < rows; r += 1) mark(r, c);
    });
  } else if (snap.bounds) {
    const { r1, r2, c1, c2 } = snap.bounds;
    for (let r = r1; r <= r2; r += 1) {
      for (let c = c1; c <= c2; c += 1) mark(r, c);
    }
    (snap.extras || []).forEach(key => {
      const [r, c] = key.split(':').map(Number);
      mark(r, c);
    });
  }

  // 整行/整列没有「活动格」—— 用户点的是行号 / 列头，描边画在格子上会误导
  const whole = snap.mode === 'rows' || snap.mode === 'cols';
  const active = grid.sel.active();
  if (active && !whole) cellElAt(active.r, active.c)?.classList.add('is-active');

  if (snap.mode === 'rows') {
    const ids = new Set(pickedRowIds().map(String));
    host.querySelectorAll('.sh-rownum').forEach(btn => btn.classList.toggle('is-sel', ids.has(String(btn.dataset.row))));
  } else if (snap.mode === 'cols') {
    const keys = new Set(pickedFieldKeys());
    host.querySelectorAll('.sh-th[data-key]').forEach(th => th.classList.toggle('is-sel', keys.has(th.dataset.key)));
  }

  updateBulkBar();
  fillHandle?.reposition();
}

function ensureGrid() {
  if (grid) return grid;
  grid = createGrid({
    rowCount: () => rowsInView().length,
    colCount: () => colsInView().length,
    isEditing: isEditingCell,
    pageSize: () => 12,
    isEmpty: (r, c) => {
      const row = rowAt(r);
      const field = fieldAt(c);
      if (!row || !field) return true;
      const value = row.values[field.key];
      if (Array.isArray(value)) return value.length === 0;
      return value === '' || value === null || value === undefined;
    },
    focus: (r, c) => {
      // 行是分块渲染的：目标行可能还没画出来，先补块再落焦点。
      // 不补的话方向键走到第 60 行（第一块末尾）就再也下不去了。
      let el = cellElAt(r, c);
      let guard = 0;
      while (!el && state.rendered < rowsInView().length && guard < 200) {
        renderBodyRows(false);
        el = cellElAt(r, c);
        guard += 1;
      }
      if (!el) return;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    },
    onSelection: paintSelection,
    onEditStart: (r, c, opts) => startEditAt(r, c, opts),
    onClear: coords => { clearCells(coords); },
    onCopy: () => { copySelectionToClipboard(); },
    onPasteRequest: () => pasteAtActiveCell(),
    onSelectAll: selectAllCells,
  });
  return grid;
}

function startEditAt(r, c, opts = {}) {
  const cellEl = cellElAt(r, c);
  const row = rowAt(r);
  const field = fieldAt(c);
  if (!cellEl || !row || !field) return;
  startCellEdit(field, row, cellEl, opts);
}

function pasteAtActiveCell() {
  const cell = host?.querySelector('.sh-cell.is-active');
  if (!cell) return;
  const field = state.fields.find(item => item.key === cell.dataset.key);
  const row = state.rows.find(item => String(item.id) === String(cell.dataset.row));
  if (!field || !row) return;
  pasteCellFromClipboard(field, row, cell);
}

function selectAllCells() {
  const rowTotal = rowsInView().length;
  const colTotal = colsInView().length;
  if (!rowTotal || !colTotal || !grid) return;
  grid.sel.select(0, 0);
  grid.sel.extendTo(rowTotal - 1, colTotal - 1);
  paintSelection();
}

// 左键点列头 = 选中整列（Ctrl 累加、Shift 连选）；列菜单走右键 —— Excel 的手势
function selectColumnByKey(key, event) {
  const index = colsInView().findIndex(item => item.key === key);
  if (index < 0 || !grid) return;
  const snap = grid.sel.snapshot();
  const extend = Boolean(event?.shiftKey) && snap.mode === 'cols' && snap.cols.length > 0;
  grid.selectLine({
    axis: 'col',
    index,
    additive: Boolean(event?.ctrlKey || event?.metaKey),
    extend,
  });
}

// 左键点行号 = 选中整行；行菜单走右键，详情走双击
function selectRowByIndex(index, event) {
  if (!Number.isInteger(index) || index < 0 || !grid) return;
  const snap = grid.sel.snapshot();
  const extend = Boolean(event?.shiftKey) && snap.mode === 'rows' && snap.rows.length > 0;
  grid.selectLine({
    axis: 'row',
    index,
    additive: Boolean(event?.ctrlKey || event?.metaKey),
    extend,
  });
}

function selectRowById(rowId, event) {
  const index = rowsInView().findIndex(item => String(item.id) === String(rowId));
  if (index < 0) return;
  selectRowByIndex(index, event);
}

// 单击某格：普通=单选；Ctrl=加/减单格；Shift=从锚点扩矩形。双击才进编辑。
function selectFromCell(cell, event) {
  const r = Number(cell.dataset.rowindex);
  const c = Number(cell.dataset.col);
  if (Number.isNaN(r) || Number.isNaN(c)) return;
  ensureGrid().select(r, c, {
    additive: Boolean(event?.ctrlKey || event?.metaKey),
    extend: Boolean(event?.shiftKey),
  });
}

function updateBulkBar() {
  const page = host?.querySelector('.sh-page');
  if (!page || !grid) return;
  let bar = page.querySelector('.sh-bulk');
  const snap = grid.sel.snapshot();
  const fieldKeys = pickedFieldKeys();
  const rowIds = pickedRowIds();
  const hasFields = snap.mode === 'cols' && fieldKeys.length > 0;
  const hasRows = snap.mode === 'rows' && rowIds.length > 0;
  // 多格：矩形、Ctrl 点出来的离散格、整行整列之外的任何形态，统一按格数判断
  const hasCells = !hasRows && !hasFields && snap.size > 1;

  if (!hasFields && !hasCells && !hasRows) {
    bar?.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'sh-bulk';
    bar.onclick = onBulkBarClick;
    page.appendChild(bar);
  }

  if (hasFields) {
    const fields = fieldKeys
      .map(key => state.fields.find(field => field.key === key))
      .filter(Boolean);
    bar.innerHTML = `
      <span class="sh-bulk-count">已选 ${fields.length} 列</span>
      <span class="sh-bulk-sep"></span>
      <span class="sh-bulk-label">列宽</span>
      <input type="number" class="sh-bulk-input" data-bulk-width min="64" max="1600" step="4" value="${fieldWidth(fields[0])}" />
      <span class="sh-bulk-label">px</span>
      <button type="button" class="sh-bulk-btn" data-bulk="width">应用</button>
      <button type="button" class="sh-bulk-btn" data-bulk="hide">隐藏</button>
      <button type="button" class="sh-bulk-btn is-danger" data-bulk="delete">删除</button>
      <span class="sh-bulk-sep"></span>
      <button type="button" class="sh-bulk-btn" data-bulk="cancel">取消</button>`;
    return;
  }

  if (hasRows) {
    bar.innerHTML = `
      <span class="sh-bulk-count">已选 ${rowIds.length} 行</span>
      <span class="sh-bulk-sep"></span>
      <button type="button" class="sh-bulk-btn" data-bulk="dup-rows">复制一份</button>
      <button type="button" class="sh-bulk-btn is-danger" data-bulk="delete-rows">删除</button>
      <span class="sh-bulk-sep"></span>
      <button type="button" class="sh-bulk-btn" data-bulk="cancel">取消</button>`;
    return;
  }

  bar.innerHTML = `
    <span class="sh-bulk-count">已选 ${snap.size} 格</span>
    <span class="sh-bulk-sep"></span>
    <input type="text" class="sh-bulk-input is-wide" data-bulk-value placeholder="批量填入…" />
    <button type="button" class="sh-bulk-btn" data-bulk="fill">填充</button>
    <button type="button" class="sh-bulk-btn" data-bulk="clear">清空</button>
    <span class="sh-bulk-sep"></span>
    <button type="button" class="sh-bulk-btn" data-bulk="cancel">取消</button>`;
}

function selectedCoords() {
  if (!grid) return [];
  return grid.sel.expand(rowsInView().length, colsInView().length);
}

function blankFor(field) {
  // 笔记列没有值可清：清空 = 解绑，只能走胶囊上的 ×，不能按 Delete 顺手抹掉
  if (field.type === 'note') return undefined;
  if (field.type === 'checkbox') return false;
  if (field.type === 'attachment') return [];
  return '';
}

/**
 * 把一批 {r,c} 坐标写成值：统一算「改哪行哪列、改前改后」，一次落库、一步撤销。
 * 一次批量操作合成一步 —— 和 Excel 一致：Ctrl+Z 撤掉的是「刚才那次清空」，
 * 不是清空里的某一格。pickValue 返回 undefined 表示「这一格不动」。
 */
async function writeCells(coords, pickValue, labelOf) {
  const rows = rowsInView();
  const cols = colsInView();
  const changes = [];
  for (const { r, c } of coords) {
    const row = rows[r];
    const field = cols[c];
    if (!row || !field) continue;
    const before = row.values[field.key];
    const after = pickValue(field, row, before);
    if (after === undefined) continue;
    if (sameCellValue(before, after)) continue;
    changes.push({ row, field, before, after });
  }
  if (!changes.length) return 0;
  const sheetId = state.sheet?.id;
  await applyCellBatch(
    changes.map(item => ({ row: item.row, field: item.field, value: item.after })),
    sheetId
  );
  registerCellUndo(changes, labelOf(changes.length), sheetId);
  return changes.length;
}

// 清空选区（Delete / Ctrl+X / 批量条「清空」）。
// 不清选区也不重排整表：Excel 删完内容仍停在原处，重排会把滚动位置一起带走。
async function clearCells(coords) {
  const count = await writeCells(coords, field => blankFor(field), n => `清空 ${n} 格`);
  if (count) toast(`已清空 ${count} 格`);
  return count;
}

// 批量填同一个值（批量条「填充」）。只有文本/数字列能填，其余跳过。
async function fillCells(coords, rawValue) {
  const text = String(rawValue ?? '');
  const count = await writeCells(
    coords,
    field => (field.type === 'text' || field.type === 'number' ? text : undefined),
    n => `填入 ${n} 格`
  );
  if (count) toast(`已填入 ${count} 格`);
  else toast('选中的单元格不是文本/数字列，填不进去', 'info');
  return count;
}

async function bulkApplyToFields(action, widthValue) {
  const fields = pickedFieldKeys().map(key => state.fields.find(field => field.key === key)).filter(Boolean);
  if (!fields.length) return;
  // 批量删列 / 批量改宽度都要能一步撤回：先把旧状态拍下来
  const deletedSnaps = action === 'delete' ? fields.map(fieldSnapshot).filter(Boolean) : [];
  const widthBefore = action === 'width' ? fields.map(field => ({ id: field.id, width: field.width })) : [];
  try {
    for (const field of fields) {
      if (action === 'width') {
        const width = Math.max(64, Math.min(1600, Number(widthValue) || 160));
        await patchField(field.id, { width });
        field.width = width;
      }
      if (action === 'hide') await patchField(field.id, { visible: 0 });
      if (action === 'delete') await deleteField(field.id);
    }
  } catch (error) {
    toast(`批量操作失败：${error?.message || error}`, 'danger');
    return;
  }
  const label = action === 'width' ? '列宽已更新' : action === 'hide' ? '已隐藏所选列' : '已删除所选列';
  if (deletedSnaps.length) {
    undoStack.push({
      label: `删除 ${deletedSnaps.length} 列`,
      undo: async () => {
        for (const snap of deletedSnaps) await restoreTableField(state.sheet, snap);
        await afterFieldChange();
      },
      redo: async () => {
        for (const snap of deletedSnaps) await deleteField(snap.id);
        await afterFieldChange();
      },
    });
  } else if (widthBefore.length) {
    const widthAfter = fields.map(field => ({ id: field.id, width: field.width }));
    undoStack.push({
      label: `调整 ${widthBefore.length} 列宽度`,
      undo: async () => {
        for (const item of widthBefore) await patchField(item.id, { width: item.width });
        await afterFieldChange();
      },
      redo: async () => {
        for (const item of widthAfter) await patchField(item.id, { width: item.width });
        await afterFieldChange();
      },
    });
  }
  clearSelection();
  await reloadFields();
  renderSheet();
  toast(label);
}

async function onBulkBarClick(event) {
  const action = event.target.closest('[data-bulk]')?.dataset.bulk;
  if (!action) return;
  const bar = event.currentTarget;
  if (action === 'cancel') { clearSelection(); return; }
  if (action === 'width') {
    const value = bar.querySelector('[data-bulk-width]')?.value;
    bulkApplyToFields('width', value);
    return;
  }
  if (action === 'hide') { bulkApplyToFields('hide'); return; }
  if (action === 'delete') {
    window.showModal?.('删除列', `<p style="margin:0;">删除选中的 ${pickedFieldKeys().length} 列？列里的数据会一起消失。</p>`, null, async () => {
      await bulkApplyToFields('delete');
      return true;
    }, { danger: true, btnText: '删除' });
    return;
  }
  if (action === 'clear') { clearCells(selectedCoords()); return; }
  if (action === 'delete-rows') {
    const ids = pickedRowIds();
    const count = ids.length;
    window.showModal?.('删除记录', `<p style="margin:0;">删除选中的 ${count} 行？此操作无法撤销。</p>`, null, async () => {
      for (const id of ids) {
        try { await deleteRow(id); } catch (error) { console.warn('deleteRow failed', id, error); }
      }
      clearSelection();
      await reloadRows();
      renderSheet();
      toast(`已删除 ${count} 行`);
      return true;
    }, { danger: true, btnText: '删除' });
    return;
  }
  if (action === 'dup-rows') {
    const ids = pickedRowIds();
    const rowsInOrder = rowsInView().filter(row => ids.some(id => String(id) === String(row.id)));
    for (const row of rowsInOrder) {
      try { await duplicateTableRow(state.sheet, row.values); } catch (error) { console.warn('duplicateRow failed', row.id, error); }
    }
    clearSelection();
    await reloadRows();
    renderSheet();
    toast(`已复制 ${rowsInOrder.length} 行`);
    return;
  }
  if (action === 'fill') {
    const value = bar.querySelector('[data-bulk-value]')?.value ?? '';
    fillCells(selectedCoords(), value);
  }
}

// 拖框选：按住单元格拖出一个矩形。
// 用 rAF 合帧 + 目标格去重 → 每次 pointermove 不再全表重排。
function onSelectPointerMove(event) {
  if (!dragSel || !grid) return;
  const dx = Math.abs(event.clientX - dragSel.x);
  const dy = Math.abs(event.clientY - dragSel.y);
  if (!dragSel.moved) {
    if (dx < 5 && dy < 5) return;
    dragSel.moved = true;
    document.body.classList.add('sh-selecting');
    // 真正开始拖了才把起点定成锚点：单纯点一下的语义交给 click 处理，
    // 在这里抢先选中会让 Ctrl 点选、Shift 连选失去锚点。
    grid.sel.select(dragSel.r, dragSel.c);
  }

  const el = document.elementFromPoint(event.clientX, event.clientY);
  const under = el?.closest?.('.sh-cell');
  let r;
  let c;
  if (under && under.dataset.rowindex != null) {
    r = Number(under.dataset.rowindex);
    c = Number(under.dataset.col);
  } else {
    // 拖框擦到行号栏：按 Excel 的规矩「补到第一列」，而不是原地卡住。
    // 卡住的后果是松手时那一下 click 落到行号上，看起来就像「框选跑成了选整行」。
    const tr = el?.closest?.('.sh-row');
    const first = tr?.querySelector?.('.sh-cell[data-col="0"]');
    if (!first || first.dataset.rowindex == null) return;
    r = Number(first.dataset.rowindex);
    c = 0;
  }
  if (dragSel.last && dragSel.last.r === r && dragSel.last.c === c) return;
  dragSel.last = { r, c };
  if (dragSel.raf) return; // 一帧只画一次
  dragSel.raf = requestAnimationFrame(() => {
    dragSel.raf = 0;
    if (!dragSel?.last || !grid) return;
    grid.sel.extendTo(dragSel.last.r, dragSel.last.c);
    paintSelection();
  });
}

function onSelectPointerUp() {
  document.removeEventListener('pointermove', onSelectPointerMove);
  document.removeEventListener('pointerup', onSelectPointerUp);
  document.body.classList.remove('sh-selecting');
  if (dragSel?.raf) {
    cancelAnimationFrame(dragSel.raf);
    if (dragSel.last && grid) {
      grid.sel.extendTo(dragSel.last.r, dragSel.last.c);
      paintSelection();
    }
  }
  if (dragSel?.moved) suppressClick = true;
  dragSel = null;
}

// ---- 整行 / 整列拖选 -------------------------------------------------------
//
// 单击列头选一列、单击行号选一行，这本来就有；缺的是「按住横向拖出 5 列」
// 「按住竖向拖出 20 行」—— 一张 30 列的表要点 30 下才能选完，还不能按住 Shift
// 连点（没人想得到）。这里按 Excel 的手势补上：
//   · pointerdown 立刻选定起始那一条（否则 extendRows 找不到起点）
//   · 移动超过 5px 才算拖，之后每帧按指针下表头/行号扩展
//   · 松手时吃掉那一下 click，不然它会把刚拖出来的整片选区打回一条

/** 指针下面是第几列 / 第几行。擦到格子上也认，避免手抖一格就卡住不动。 */
function lineIndexUnder(axis, el) {
  if (!el) return null;
  if (axis === 'col') {
    const head = el.closest?.('.sh-th-btn');
    const key = head?.dataset.key;
    if (key) return colsInView().findIndex(item => item.key === key);
    const col = el.closest?.('.sh-cell')?.dataset.col;
    return col == null ? null : Number(col);
  }
  const num = el.closest?.('.sh-rownum');
  if (num) {
    const list = rowsInView();
    return list.findIndex(item => String(item.id) === String(num.dataset.row));
  }
  const r = el.closest?.('.sh-cell')?.dataset.rowindex;
  return r == null ? null : Number(r);
}

function startLineDrag(axis, index, event) {
  if (!Number.isInteger(index) || index < 0) return;
  const instance = ensureGrid();
  const snap = instance.sel.snapshot();
  const sameAxis = snap.mode === (axis === 'row' ? 'rows' : 'cols');
  instance.selectLine({
    axis,
    index,
    additive: Boolean(event.ctrlKey || event.metaKey),
    extend: Boolean(event.shiftKey) && sameAxis,
  });
  lineSel = { axis, index, x: event.clientX, y: event.clientY, moved: false, last: index };
  document.addEventListener('pointermove', onLineSelectMove);
  document.addEventListener('pointerup', onLineSelectUp, { once: true });
}

function onLineSelectMove(event) {
  if (!lineSel || !grid) return;
  if (!lineSel.moved) {
    if (Math.abs(event.clientX - lineSel.x) < 5 && Math.abs(event.clientY - lineSel.y) < 5) return;
    lineSel.moved = true;
    document.body.classList.add('sh-selecting');
  }
  const el = document.elementFromPoint(event.clientX, event.clientY);
  const index = lineIndexUnder(lineSel.axis, el);
  if (index == null || index < 0 || index === lineSel.last) return;
  lineSel.last = index;
  if (lineSel.raf) return;
  lineSel.raf = requestAnimationFrame(() => {
    lineSel.raf = 0;
    if (!lineSel || !grid) return;
    grid.selectLine({ axis: lineSel.axis, index: lineSel.last, extend: true });
  });
}

function onLineSelectUp() {
  document.removeEventListener('pointermove', onLineSelectMove);
  document.body.classList.remove('sh-selecting');
  if (lineSel?.raf) {
    cancelAnimationFrame(lineSel.raf);
    if (grid) grid.selectLine({ axis: lineSel.axis, index: lineSel.last, extend: true });
  }
  if (lineSel?.moved) suppressClick = true;
  lineSel = null;
}

// ==========================================
// 填充柄 / 行高拖拽（与基础表同一套手势层）
// ==========================================

/**
 * 拖填充柄松手：把源矩形的值按 Excel 规则循环铺到目标区。
 * 只有「扩张出去」的格会写，源格不动（fillPlan 已保证）。
 */
async function applyFillPlan(plan) {
  const rows = rowsInView();
  const cols = colsInView();
  const changes = [];
  for (const cell of plan.cells) {
    const targetRow = rows[cell.r];
    const targetField = cols[cell.c];
    const sourceRow = rows[cell.fromR];
    const sourceField = cols[cell.fromC];
    if (!targetRow || !targetField || !sourceRow || !sourceField) continue;
    const next = cloneValue(sourceRow.values[sourceField.key]);
    // 附件是数组，复制等于让两行共享同一批文件引用 —— 语义不清，跳过（基础表同样）
    if (Array.isArray(next)) continue;
    const before = targetRow.values[targetField.key];
    if (sameCellValue(before, next)) continue;
    changes.push({ row: targetRow, field: targetField, before, after: next });
  }
  if (!changes.length) {
    toast('没有可填充的内容', 'info');
    fillHandle?.reposition();
    return;
  }
  const sheetId = state.sheet?.id;
  try {
    await applyCellBatch(
      changes.map(item => ({ row: item.row, field: item.field, value: item.after })),
      sheetId
    );
    registerCellUndo(changes, `填充 ${changes.length} 格`, sheetId);
  } catch (error) {
    toast(`填充失败：${error?.message || error}`, 'danger');
    return;
  }
  // 填充完选区扩到整个目标矩形（Excel 同款），接着按 Ctrl+C 就能整块复制
  if (grid && plan.box) {
    grid.sel.select(plan.box.r1, plan.box.c1);
    grid.sel.extendTo(plan.box.r2, plan.box.c2);
    paintSelection();
  }
  toast(`已填充 ${changes.length} 格`);
}

function rowOfEl(rowEl) {
  const id = rowEl?.dataset?.id;
  if (id == null) return null;
  return state.rows.find(item => String(item.id) === String(id)) || null;
}

// 手势只挂一次（宿主容器在页面生命周期内不变）。
// 滚动容器每次重绘都会被换掉，所以 getScroll 必须惰性取 —— 传死节点会在
// 第二次 renderSheet 之后把填充柄挂进一个已经脱离文档的 div 里。
function mountGestures(rootEl) {
  if (fillHandle) return;
  fillHandle = mountFillHandle({
    root: rootEl,
    getScroll: () => rootEl.querySelector('[data-scroll]'),
    cellSelector: '.sh-cell',
    tableSelector: '.sh-table',
    getBounds: () => (grid ? grid.sel.bounds() : null),
    getCounts: () => ({ rows: rowsInView().length, cols: colsInView().length }),
    isBlocked: isEditingCell,
    onFill: plan => { applyFillPlan(plan); },
  });
  mountRowResizer({
    root: rootEl,
    rowSelector: '.sh-row',
    cellSelector: '.sh-cell',
    // 行高只从行号栏拖：单元格上下边缘用来「选下一格」，不再兼任行高抓手
    edgeSelector: '.sh-td-index',
    min: 28,
    max: 600,
    isBlocked: isEditingCell,
    onResize: (rowEl, px) => {
      const row = rowOfEl(rowEl);
      if (row) void applyRowHeight(row, px);
    },
    onAutoFit: rowEl => {
      const row = rowOfEl(rowEl);
      if (row) void autoFitRow(row);
    },
  });
}

// ==========================================
// 列宽：固定像素 + ＋列补位（Excel / Airtable 语义，2026-12-07）
// ==========================================

let resizeState = null;
// 拖动时跟着光标的那块「240 px」小牌。不放 DOM 里常驻：只在拖动期间存在，
// 松手就藏起来（节点留着复用，避免每次拖动都建删）。
let widthTip = null;
// 上下限：64 是字段名还能读的下限；上限给到 1600（Excel 列宽上限约 1800px），
// 够宽就行 —— 卡在 640 会让「单列表格本来就占满整屏」这种情况一拖就跳。
const COL_MIN_DRAG = MIN_COL_WIDTH;
const COL_MAX_DRAG = 1600;

function colElements() {
  const table = host?.querySelector('.sh-table');
  if (!table) return { table: null, cols: [] };
  return { table, cols: [...table.querySelectorAll('col')] };
}

function clampColumnWidth(width) {
  return Math.max(COL_MIN_DRAG, Math.min(COL_MAX_DRAG, Math.round(Number(width) || 160)));
}

// 吸附到 8 的倍数（±6px 内）：治「差两像素对不齐」。
// 只吸附不硬凑 —— 离整数档太远就保持用户拖到的值，别跟手较劲。
function snapColumnWidth(width) {
  const near = Math.round(width / 8) * 8;
  return Math.abs(near - width) <= 6 ? near : width;
}

function showWidthTip(px, clientX, clientY) {
  if (!widthTip) {
    widthTip = document.createElement('div');
    widthTip.className = 'sh-colw-tip';
    widthTip.setAttribute('aria-hidden', 'true');
    document.body.appendChild(widthTip);
  }
  widthTip.textContent = `${px} px`;
  widthTip.style.left = `${Math.round(clientX + 14)}px`;
  widthTip.style.top = `${Math.round(clientY + 14)}px`;
  widthTip.classList.add('is-on');
}

function hideWidthTip() {
  widthTip?.classList.remove('is-on');
}

/**
 * 只改被拖的那一列。
 *
 * 列宽是固定像素：拖一列的右缘就是这一列自己的事，其余列一动不动。
 * 少出来 / 多出来的空间由 ＋ 列吸收（它没有写宽度，只受 min-width 兜底），
 * 所以这里不用像旧版那样整组重算百分比。
 *
 * 唯一要联动的是表格的 min-width：列多到装不下时必须横向滚动，
 * 而不是把已经定好的列再压扁。
 */
function applyColumnWidth(field, width) {
  const visible = visibleOf(state.fields);
  const index = visible.findIndex(item => item.key === field.key);
  const { table, cols } = colElements();
  if (index < 0 || !cols.length) return;
  const px = clampColumnWidth(width);
  const col = cols[index + 1];
  if (col) col.style.width = `${px}px`;
  field.width = px;
  if (table) table.style.minWidth = `${tableWidth(state.fields)}px`;
}

/**
 * 「权重 → 像素」的一次性固化。
 *
 * 老数据的 width 是权重（按比例分容器宽度），直接当像素用会让列突然变窄一截。
 * 这里按**此刻的实际渲染宽度**折算成像素写回，用户看不出任何变化；
 * 之后拖拽才真正生效（拖出来的空隙落到 ＋ 列）。
 *
 * 之所以能算，是因为百分比列宽恰好等价于 `weight / Σweight × (表宽 − 行号 − ＋列)`，
 * 而此刻表宽就是「容器宽或旧 min-width 中较大的那个」。
 */
function lockColumnWidthsToPx() {
  const sheet = state.sheet;
  const visible = visibleOf(state.fields);
  const { table, cols } = colElements();
  const scroller = host?.querySelector('[data-scroll]');
  if (!sheet || !visible.length || !table || !cols.length || !scroller) return;
  const usable = table.getBoundingClientRect().width - INDEX_WIDTH - ADD_COL_WIDTH;
  if (!(usable > 0)) return;
  const locked = visible.map(field => ({ field, before: Number(field.width) || 160 }));
  const pxList = lockWidthsToPx(locked.map(item => item.before), usable);
  locked.forEach((item, i) => {
    item.px = pxList[i];
    item.field.width = item.px;
    const col = cols[i + 1];
    if (col) col.style.width = `${item.px}px`;
  });
  table.style.minWidth = `${tableWidth(state.fields)}px`;
  state.widthPxLocked = true;
  void persistLockedWidths(sheet, locked.filter(item => item.before !== item.px));
}

// 固化后的落库：只写真正变了的列，写完打标记。
// 失败不标记 → 下次打开再固化一次（幂等，不会越写越歪）。
async function persistLockedWidths(sheet, changed) {
  try {
    for (const item of changed) {
      await patchTableField(sheet, item.field.id, { width: item.px });
    }
    await markColumnWidthPx(sheet.id);
  } catch (error) {
    console.warn('[sheetPage] 列宽固化没落库，下次打开再试', error);
  }
}

/** 双击 ＋ 列空白处 = 让最后一列吃掉剩余宽度（Excel「自动调整窗口」的等价物）。 */
async function fillLastColumn() {
  const visible = visibleOf(state.fields);
  const last = visible[visible.length - 1];
  if (!last) return;
  const scroller = host?.querySelector('[data-scroll]');
  const slack = (scroller?.clientWidth || 0) - tableWidth(state.fields);
  if (slack <= 0) {
    toast('表格已经铺满了', 'info');
    return;
  }
  const width = clampColumnWidth(fieldWidth(last) + slack);
  applyColumnWidth(last, width);
  toast(`「${last.label}」已填满剩余宽度`);
  try {
    await patchField(last.id, { width });
  } catch (error) {
    toast(`列宽没存住：${error?.message || error}`, 'danger');
  }
}

function onHostPointerDown(event) {
  if (event.button !== 0) return; // 右键/中键不参与框选
  // 上一次拖选留下的「吞掉下一次点击」标记在这里复位。
  // pointerup 落在表格外时，click 不会经过 host，标记会一直留着，
  // 下一轮第一次点按钮就被吃掉。
  suppressClick = false;
  // 正在编辑的格子里按下：不开始框选、不挪选区 —— 那一下是「放光标」的意思。
  // 拖动选区在这里起手的话，指针一移就把编辑态甩掉了。
  if (event.target.closest('.sh-cell.ft-cell-editing')) return;
  const handle = event.target.closest('.sh-col-resizer');
  if (!handle) {
    // Ctrl / ⌘ 按下的那一下是「加选 / 减选」，不可能是拖选的起手 ——
    // 真鼠标按下去常带 3~5px 抖动（150% 缩放下 5 CSS px 只有 7.5 设备像素），
    // 起手拖选会在 pointermove 里把整片已有选区清成一条，表现就是「Ctrl 加选没用」。
    // 所以带修饰键时一律把选择交给后面的 click。
    const additive = Boolean(event.ctrlKey || event.metaKey);
    // 列头 / 行号：按住拖 = 连续多列 / 多行（必须在单元格之前判，
    // 否则拖到格子上就被框选逻辑接管了）
    const colHead = event.target.closest('.sh-th-btn');
    if (colHead) {
      if (additive) return;
      const key = colHead.dataset.key;
      startLineDrag('col', colsInView().findIndex(item => item.key === key), event);
      return;
    }
    const rowHead = event.target.closest('.sh-rownum');
    if (rowHead) {
      if (additive) return;
      const list = rowsInView();
      startLineDrag('row', list.findIndex(item => String(item.id) === String(rowHead.dataset.row)), event);
      return;
    }
    // 单元格拖选：记下起点，移动超过 5px 才算框选（否则仍然是单击编辑）
    const cell = event.target.closest('.sh-cell');
    if (cell && cell.dataset.rowindex != null && !event.target.closest('input, textarea, button')) {
      if (additive) return;
      dragSel = {
        r: Number(cell.dataset.rowindex),
        c: Number(cell.dataset.col),
        x: event.clientX,
        y: event.clientY,
        moved: false,
      };
      document.addEventListener('pointermove', onSelectPointerMove);
      document.addEventListener('pointerup', onSelectPointerUp);
    }
    return;
  }
  const field = state.fields.find(item => item.key === handle.dataset.resize);
  if (!field) return;
  event.preventDefault();
  event.stopPropagation();

  const visible = visibleOf(state.fields);
  const index = visible.findIndex(item => item.key === field.key);
  const { cols } = colElements();
  const col = cols[index + 1];
  const startWidth = fieldWidth(field);
  resizeState = { field, col, startX: event.clientX, startWidth, width: startWidth };
  handle.classList.add('is-active');
  document.body.classList.add('sh-col-resizing');
  showWidthTip(startWidth, event.clientX, event.clientY);
  document.addEventListener('pointermove', onResizeMove);
  document.addEventListener('pointerup', onResizeEnd, { once: true });
}

function onResizeMove(event) {
  if (!resizeState) return;
  // 1px 就是 1px：列宽已经是像素，不再有权重换算，拖动才跟手
  const next = clampColumnWidth(snapColumnWidth(resizeState.startWidth + (event.clientX - resizeState.startX)));
  showWidthTip(next, event.clientX, event.clientY);
  if (next === resizeState.width) return;
  resizeState.width = next;
  applyColumnWidth(resizeState.field, next);
}

async function onResizeEnd() {
  document.removeEventListener('pointermove', onResizeMove);
  document.body.classList.remove('sh-col-resizing');
  hideWidthTip();
  host?.querySelectorAll('.sh-col-resizer.is-active').forEach(el => el.classList.remove('is-active'));
  const state2 = resizeState;
  resizeState = null;
  if (!state2) return;
  // 列宽变了 ⇒ 折行变了 ⇒ 自动行需要的高度也变了（重量一次，别留一片空白）
  scheduleClampSync();
  try {
    await patchField(state2.field.id, { width: state2.width });
  } catch (error) {
    toast(`列宽没存住：${error?.message || error}`, 'danger');
  }
}

async function autoFitColumn(field) {
  const width = autoFitWidth(field, state.rows, fieldOptionsList(field));
  applyColumnWidth(field, width);
  renderSheet();
  try { await patchField(field.id, { width }); } catch (error) { /* 忽略 */ }
  toast(`「${field.label}」已按内容适应宽度`);
}

function onHostDblClick(event) {
  // 双击 ＋ 列的空白处 = 让最后一列吃掉剩余宽度（Excel「自动调整窗口」的等价物）。
  // 这是唯一一个「把空白收回去」的出口 —— 否则列宽固定之后，那片空白只能靠拖。
  if (event.target.closest('.sh-th-add, .sh-td-add') && !event.target.closest('.sh-th-add-btn')) {
    event.preventDefault();
    fillLastColumn();
    return;
  }
  const handle = event.target.closest('.sh-col-resizer');
  if (handle) {
    const field = state.fields.find(item => item.key === handle.dataset.resize);
    if (field) autoFitColumn(field);
    return;
  }
  // 双击行索引 = 打开该行详情
  if (event.target.closest('.sh-td-index')) {
    const tr = event.target.closest('.sh-row');
    const row = state.rows.find(item => String(item.id) === String(tr?.dataset.id));
    if (row) openDetail(row);
    return;
  }
  // 双击链接文件 → 定位 / 默认应用打开 / 选择打开方式
  const fileChip = event.target.closest('.ft-file-chip');
  if (fileChip) {
    event.preventDefault();
    openFileActionMenu(fileChip, { path: fileChip.dataset.path, name: fileChip.dataset.name }, {
      reveal: path => invoke('reveal_path', { path }).catch(error => toast(`定位失败：${error?.message || error}`, 'danger')),
      open: path => invoke('open_path_with_app', { path, app: null }).catch(error => toast(`打开失败：${error?.message || error}`, 'danger')),
      openWith: path => invoke('open_path_with_dialog', { path }).catch(error => toast(`打开方式失败：${error?.message || error}`, 'danger')),
    });
    return;
  }

  // 双击笔记胶囊：那是「打开笔记」，不能再顺手把附件来源菜单弹出来
  if (event.target.closest('.ft-note-chip')) { event.preventDefault(); return; }

  // 双击单元格 = 进入编辑；附件格：空的直接选文件，有图的看大图
  const cell = event.target.closest('.sh-cell');
  if (!cell) return;
  const field = state.fields.find(item => item.key === cell.dataset.key);
  const row = state.rows.find(item => String(item.id) === String(cell.dataset.row));
  if (field && row) {
    // 已经在编辑的那一格：双击是「选一个词」，交给浏览器去选，不拦、也不重开编辑器
    if (cell.classList.contains('ft-cell-editing')) return;
    event.preventDefault();
    if (field.type === 'attachment') {
      const items = Array.isArray(row.values[field.key]) ? row.values[field.key].filter(item => item && item.path) : [];
      if (!items.length) {
        // 空附件格：双击也先问来源 —— 和右下角「＋」用同一套，
        // 否则同一个「加附件」动作，一个入口问、一个入口不问。
        openAttachmentAddMenu(cell, field, row, cell);
        return;
      }
      // 附件清单从**数据**取：一格只渲染主位之后，DOM 里捞永远只有一张
      const att = attachmentContext(row, field);
      att.openAt(att.gallery[0]);
      return;
    }
    startCellEdit(field, row, cell);
  }
}

// 右键：列 → 列菜单；行 → 行菜单
function onHostContextMenu(event) {
  // 右键附件（缩略图 / 文件胶囊）= 针对**这一个附件**的菜单，不是整格的。
  // 「删掉这一张图」只有这里能给：整格菜单的「清空」会把一格 5 个附件一起清掉，
  // 那不是用户右键一张图的意思。
  const attEl = event.target.closest('img.ft-att-thumb, .ft-file-chip');
  if (attEl) {
    const cell = attEl.closest('.sh-cell');
    const field = state.fields.find(item => item.key === cell?.dataset.key);
    const row = state.rows.find(item => String(item.id) === String(cell?.dataset.row));
    if (field?.type === 'attachment' && row) {
      const att = attachmentContext(row, field);
      // 主位只画一个：右键胶囊按路径认，右键缩略图就是首项
      const want = attEl.classList.contains('ft-file-chip') ? attEl.dataset.path : att.gallery[0]?.path;
      const item = att.gallery.find(entry => entry.path && entry.path === want) || att.gallery[0];
      if (item) {
        event.preventDefault();
        event.stopPropagation();
        openAttachmentMenu(attEl, item, att.actions);
        return;
      }
    }
  }
  const th = event.target.closest('.sh-th[data-key]');
  if (th) {
    const field = state.fields.find(item => item.key === th.dataset.key);
    if (field) {
      event.preventDefault();
      selectColumnByKey(field.key);
      openColumnMenuFor(th, field);
      return;
    }
  }
  // 右键单元格 = 单元格菜单（复制/粘贴/编辑/清除/插行/删行），WPS 同款。
  // 如果右键的格子已在当前多选里，保留选区（要操作的是整片选中格）；否则才切成单格。
  const cellEl = event.target.closest('.sh-cell');
  if (cellEl) {
    const field = state.fields.find(item => item.key === cellEl.dataset.key);
    const row = state.rows.find(item => String(item.id) === String(cellEl.dataset.row));
    if (field && row) {
      event.preventDefault();
      const r = Number(cellEl.dataset.rowindex);
      const c = Number(cellEl.dataset.col);
      // 正在编辑的格子不重新选中：select() 会把焦点从编辑器挪走，右键一下编辑就没了。
      // 它的选区本来就在，菜单照开（Excel 右键编辑中的格子也是保留编辑）。
      const editing = cellEl.classList.contains('ft-cell-editing');
      if (!editing && grid && !grid.sel.contains(r, c)) ensureGrid().select(r, c);
      openCellMenuFor(cellEl, field, row);
      return;
    }
  }
  // 行号区右键 = 行菜单
  const rowEl = event.target.closest('.sh-row');
  if (!rowEl) return;
  const row = state.rows.find(item => String(item.id) === String(rowEl.dataset.id));
  if (!row) return;
  event.preventDefault();
  openRowMenuFor(rowEl, row);
}

// 编辑中的格子：点格子里的空白处（换行列的文字块外面那一片）不能把焦点抢到格子上。
// 格子是 tabindex=-1 的可聚焦元素，浏览器默认会把焦点交给它 → 输入框 blur → 提交并收掉编辑态，
// 也就是「想点一下挪光标，结果编辑没了」。这里拦下这一下并把焦点还给编辑器；
// 点在输入框本身上就放行，光标落点交给浏览器（Excel 也是这个手感）。
function onHostMouseDown(event) {
  if (event.button !== 0) return;   // 右键交给 contextmenu，别在这里拦（拦了菜单可能不弹）
  const editingCell = event.target.closest?.('.sh-cell.ft-cell-editing');
  if (!editingCell) return;
  if (event.target.closest('.ft-inline-input, .ft-dropdown')) return;
  event.preventDefault();
  editingCell.querySelector('.ft-inline-input')?.focus({ preventScroll: true });
}

function onHostClick(event) {
  if (suppressClick) { suppressClick = false; return; }

  // 红角标（值不在选项里）：点它就是「把这个值加为选项」。
  // 必须排在「点单元格 = 开始编辑」之前 —— 否则点角标只是弹出一个还没有选项的下拉，
  // 用户看到红点、点了、还是什么都没有。
  const badEl = event.target.closest('.ft-bad');
  if (badEl) {
    const cellEl = badEl.closest('.sh-cell');
    if (cellEl) { openMismatchFix(cellEl); return; }
  }

  const actEl = event.target.closest('[data-act]');
  if (actEl) {
    const act = actEl.dataset.act;
    if (act === 'new-sheet') { openNewSheetModal(); return; }
    if (act === 'back') { backToLibrary(); return; }
    if (act === 'new-row') { addRow(); return; }
    if (act === 'fields') { openFieldsPanel(actEl); return; }
    if (act === 'filter') { openFilterPanel(actEl, { fields: state.fields, filters: state.filters, onApply: applyFilters }); return; }
    if (act === 'sort') { openSortPanel(actEl, { fields: state.fields, sorts: state.sorts, onApply: applySorts }); return; }
    if (act === 'rename-sheet') { renameSheet(); return; }
    if (act === 'save') {
      // 用户主动按的保存：失败要说出来，不能静默
      savePendingRows().catch(error => toast(`保存失败：${error?.message || error}`, 'danger'));
      return;
    }
    if (act === 'sheet-menu') { openSheetMenu(actEl); return; }
  }

  // 预置表快捷筛选：三个开关。点已选中的那个不取消（「全部」就是取消），
  // 与页面表头原来那排 chip 的手感一致。
  const quick = event.target.closest('[data-quick]');
  if (quick) {
    presetQuick.mode = quick.dataset.quick || 'all';
    renderSheet({ resetScroll: true });
    return;
  }

  const card = event.target.closest('.sh-sheet-card');
  if (card) { openSheet(card.dataset.sheet).catch(error => toast(`打开失败：${error?.message || error}`, 'danger')); return; }

  const libraryTemplate = event.target.closest('[data-template]');
  if (libraryTemplate && state.view === 'library') { openNewSheetModal(libraryTemplate.dataset.template); return; }

  const removeChip = event.target.closest('[data-remove-chip]');
  if (removeChip) {
    state.filters.splice(Number(removeChip.dataset.removeChip), 1);
    renderSheet();
    return;
  }
  if (event.target.closest('[data-clear-sort]')) { state.sorts = []; renderSheet(); return; }

  // 折叠箭头（长在第一格的 td 上，不在 .sh-cell 里）：
  // 必须在单元格选中之前判，否则点箭头会顺手把那一格选中。
  const treeToggle = event.target.closest('[data-tree-toggle]');
  if (treeToggle) {
    void toggleCollapsed(treeToggle.dataset.treeToggle);
    return;
  }

  const thBtn = event.target.closest('.sh-th-btn');
  if (thBtn) {
    // 左键点列头 = 选中这一列（Ctrl/⌘ 累加、Shift 连选）；
    // 列菜单改到右键，避免「想选列却弹菜单」。
    selectColumnByKey(thBtn.dataset.key, event);
    return;
  }
  if (event.target.closest('.sh-th-add-btn')) { addFieldAt(null, 'right'); return; }

  const rownum = event.target.closest('.sh-rownum');
  if (rownum) {
    // 左键点行号 = 选中这一行（Ctrl 累加 / Shift 连选），和列头同一套手势；
    // 行菜单走右键，详情走双击。
    selectRowById(rownum.dataset.row, event);
    return;
  }

  // 笔记胶囊（附件列）：× 是胶囊的子元素，必须先判它；
  // 点胶囊本体 = 打开那篇笔记（不重选单元格，否则一次点击干两件事）
  const noteDetach = event.target.closest('[data-note-unlink]');
  if (noteDetach) {
    const cellEl = noteDetach.closest('.sh-cell');
    const row = cellEl && state.rows.find(item => String(item.id) === String(cellEl.dataset.row));
    if (row) void detachNoteFromRow(noteDetach.dataset.noteUnlink, row.id);
    return;
  }
  const noteChip = event.target.closest('[data-note-open]');
  if (noteChip) {
    void openNoteFromTable(noteChip.dataset.noteOpen);
    return;
  }

  // 关联胶囊：点标题 = 去看那一条记录（和笔记胶囊同一层语义：格子里的小链接）。
  // 必须在「点单元格 → 选中」之前判，否则一次点击会先把格子选中、再被取消掉。
  const relChip = event.target.closest('[data-rel-open]');
  if (relChip) {
    openLinkedRecord(relChip.dataset.relOpen);
    return;
  }

  // 笔记格右下角的「＋」：挑一篇已有笔记挂上，或就地新建一篇
  const noteAdd = event.target.closest('[data-note-add]');
  if (noteAdd) {
    const cellEl = noteAdd.closest('.sh-cell');
    const field = cellEl && state.fields.find(item => item.key === cellEl.dataset.key);
    const row = cellEl && state.rows.find(item => String(item.id) === String(cellEl.dataset.row));
    if (field && row) void openNotePicker(noteAdd, row);
    return;
  }

  // 附件格右下角的「＋」：先选来源（剪贴板 / 文件），再落进这一格
  const addAtt = event.target.closest('.ft-att-add');
  if (addAtt) {
    const cellEl = addAtt.closest('.sh-cell');
    const field = cellEl && state.fields.find(item => item.key === cellEl.dataset.key);
    const row = cellEl && state.rows.find(item => String(item.id) === String(cellEl.dataset.row));
    if (field && row) openAttachmentAddMenu(addAtt, field, row, cellEl);
    return;
  }

  // 图片缩略图：单击只是选中单元格（和普通单元格一致），双击才看大图
  const thumb = event.target.closest('img.ft-att-thumb');
  if (thumb) {
    const cell = thumb.closest('.sh-cell');
    if (cell) selectFromCell(cell, event);
    return;
  }

  const cell = event.target.closest('.sh-cell');
  if (cell) {
    // 正在编辑的这一格：点它只是挪光标（Excel 语义），不重新选中。
    // 选中会走 grid.select() → adapter.focus() → 把焦点从输入框挪到格子上，
    // 输入框 blur 立刻提交，表现就是「想点一下改字，结果编辑态没了」。
    if (cell.classList.contains('ft-cell-editing')) return;
    // 单击只选中；Ctrl=加减单个格，Shift=从锚点扩展矩形，双击才编辑
    selectFromCell(cell, event);
    return;
  }

  // 点到表格空白等非操作区域：取消选中（工具条、菜单入口保持）
  const keep = event.target.closest('.sh-toolbar, .sh-filterbar, .sh-quick, .sh-crumbs, .sh-sheet-head, .sh-bulk, .sh-status, .sh-chips, .sh-table-foot, .sh-rownum');
  if (!keep) clearSelection();
}

// 快捷筛选的两个下拉：<select> 只发 change，click 事件里拿不到最终值。
function onHostChange(event) {
  const tag = event.target.closest?.('[data-quick-tag]');
  const sub = event.target.closest?.('[data-quick-sub]');
  if (!tag && !sub) return;
  if (tag) presetQuick.tag = tag.value;
  if (sub) presetQuick.sub = sub.value;
  renderSheet({ resetScroll: true });
  // 整页重排把 <select> 换成了新节点，焦点会掉回 body。
  // 主分类、子项目通常要连着改两次，这里把焦点接回去（只聚焦，不展开）。
  host.querySelector(tag ? '[data-quick-tag]' : '[data-quick-sub]')?.focus({ preventScroll: true });
}

function applyFilters(filters) {
  state.filters = Array.isArray(filters) ? filters : [];
  // 换了筛选条件，列表已经换了，回顶部才是对的
  renderSheet({ resetScroll: true });
}

function applySorts(sorts) {
  state.sorts = Array.isArray(sorts) ? sorts : [];
  renderSheet({ resetScroll: true });
}

function openColumnMenuFor(anchor, field) {
  openColumnMenu(anchor, field, {
    edit: () => openFieldPanelFor(field),
    autofit: () => autoFitColumn(field),
    wrap: async next => {
      // 只改 wrap，别顺手把列级 format / 选项重写一遍
      const nextOptions = mergeFieldOptions(field, { wrap: next ? true : null });
      try {
        await patchField(field.id, { options: nextOptions });
      } catch (error) {
        toast(`保存换行设置失败：${error?.message || error}`, 'danger');
        return;
      }
      field.options = nextOptions;
      renderSheet();
      toast(next ? '已改为自动换行' : '已改为单行省略');
    },
    width: value => {
      applyColumnWidth(field, value);
      renderSheet();
      patchField(field.id, { width: value }).catch(() => {});
    },
    filter: () => openFilterPanel(anchor, { fields: state.fields, filters: state.filters, onApply: applyFilters }),
    sort: () => openSortPanel(anchor, { fields: state.fields, sorts: state.sorts, onApply: applySorts }),
    left: () => addFieldAt(field, 'left'),
    right: () => addFieldAt(field, 'right'),
    hide: async () => {
      try {
        await patchField(field.id, { visible: 0 });
        await reloadFields();
      } catch (error) {
        toast(`隐藏失败：${error?.message || error}`, 'danger');
        return;
      }
      renderSheet();
      toast(`已隐藏「${field.label}」，可从「字段」里恢复`);
    },
    del: () => {
      window.showModal?.('删除字段', `<p style="margin:0;">删除「${escapeHtml(field.label)}」这一列？列里的数据会一起消失。</p>`, null, async () => {
        try {
          await deleteField(field.id);
          await reloadFields();
        } catch (error) {
          toast(`删除失败：${error?.message || error}`, 'danger');
          return false;
        }
        renderSheet();
        toast('字段已删除');
        return true;
      }, { danger: true, btnText: '删除' });
    },
  });
}

function openFieldsPanel(anchorEl) {
  const el = openPopoverSimple(anchorEl, `
    <div class="sh-panel-title">显示字段</div>
    <div class="sh-field-list">
      ${state.fields
        .map(
          field => `<label class="sh-field-row">
            <input type="checkbox" data-field-toggle="${escapeHtml(field.key)}" ${Number(field.visible) !== 0 ? 'checked' : ''} />
            ${renderFieldIcon(field.type)}
            <span class="sh-field-name">${escapeHtml(field.label)}</span>
            <span class="sh-field-type">${escapeHtml(FIELD_TYPE_LABELS[field.type] || field.type)}</span>
          </label>`
        )
        .join('')}
    </div>
    <div class="sh-panel-foot">
      <button type="button" class="sh-btn" data-add-field>＋ 新建字段</button>
    </div>`);

  el.addEventListener('change', async event => {
    const key = event.target.closest('[data-field-toggle]')?.dataset.fieldToggle;
    if (!key) return;
    const field = state.fields.find(item => item.key === key);
    if (!field) return;
    try {
      await patchField(field.id, { visible: event.target.checked ? 1 : 0 });
      await reloadFields();
    } catch (error) {
      event.target.checked = !event.target.checked;
      toast(`保存字段显隐失败：${error?.message || error}`, 'danger');
      return;
    }
    renderSheet();
  });
  el.addEventListener('click', event => {
    if (!event.target.closest('[data-add-field]')) return;
    closeAllPanels();
    addFieldAt(null, 'right');
  });
}

// ==========================================
// 键盘
// ==========================================

// 键盘语义全部交给 gridCore 的意图解析 —— 与基础表同一套：
// 方向键 / Ctrl+方向跳数据边界 / Tab 绕行 / Home·End / Delete 清空 / Ctrl+A 全选。
// 以前这里是手写的另一份：Ctrl+方向只能跳到首末，Tab 不会补新行，
// 于是一个快捷键在两个表里是两种结果 —— 这正是「两套体系」的日常体感。
function onHostKeydown(event) {
  // 全局 Ctrl+Z 在 document 捕获阶段就处理掉了（并 preventDefault）。
  // 这里不再拦一次，否则一次按键会连撤两步。
  if (event.defaultPrevented) return;
  const cell = document.activeElement?.closest?.('.sh-cell');
  if (!cell || !host?.contains(cell)) return;
  // 编辑器内部：放行给原生控件
  if (cell.querySelector('input, textarea') || isEditingCell()) return;
  if (!grid) return;

  const intent = resolveKeyIntent(event, { editing: false, pageSize: 12 });
  // 只有 paste 必须让路：系统剪贴板要靠原生 paste 事件才拿得到。
  // type（「直接敲字覆盖」）以前也在这条里让路，理由是「编辑器不认首字符」——
  // 但格子的 div 不是可编辑元素，让路的结果是那个字符凭空消失。
  // startCellEdit 现在接 opts.char 了，于是交回给网格：开编辑、预填这个字符。
  if (intent.type === 'none' || intent.type === 'paste') return;
  if (grid.handleKeydown(event)) event.preventDefault();
}

// ==========================================
// 入口
// ==========================================

export async function initSheetPage() {
  host = document.getElementById('sheet-app');
  if (!host) return;
  if (!isSheetStoreReady()) return;
  // 附件的落盘/选择在 attachmentOps 里，失败提示要走本页的 toast。
  setAttachmentNotifier(toast);

  if (!host.dataset.shBound) {
    host.dataset.shBound = '1';
    host.addEventListener('click', onHostClick);
    host.addEventListener('change', onHostChange);
    host.addEventListener('pointerdown', onHostPointerDown);
    // 捕获阶段：编辑态下格子空白处的按下要**先**被拦下来，浏览器才不会把焦点交给格子
    host.addEventListener('mousedown', onHostMouseDown, true);
    // 浏览器默认会把 <img> 拖成 ghost 图，打断拖框选择（图片单元格尤其明显）
    host.addEventListener('dragstart', event => {
      if (event.target.closest('.sh-cell')) event.preventDefault();
    });
    // 附件图片解码完才知道行真正多高（tr 的 height 只是下限）⇒ 折行行数重算一次。
    // load 不冒泡，但捕获阶段能收到后代 img 的事件。
    host.addEventListener('load', event => {
      // 只重量这张图所在的那一行：一张张 load，全表重排会卡（500 行的表尤其明显）
      if (event.target instanceof HTMLImageElement) scheduleClampSync(event.target.closest('.sh-row') || undefined);
    }, true);
    // 设置里改了「自动行高上限」：不用重画整张表，重量一次行高就够
    window.addEventListener('wr:auto-row-max', () => scheduleClampSync());
    host.addEventListener('dblclick', onHostDblClick);
    host.addEventListener('contextmenu', onHostContextMenu);
    document.addEventListener('keydown', event => {
      if (!grid || event.defaultPrevented) return;
      if (event.key === 'Escape') {
        if (grid.sel.size() || grid.sel.colsList().length || grid.sel.rowsList().length) {
          event.preventDefault();
          clearSelection();
        }
        return;
      }
      // 正在输入时一律放行给原生控件。注意必须包含 textarea ——
      // 自动换行的单元格用的是多行 textarea，漏掉它会导致
      // Backspace/Delete 被下面「清空选区」截获，表现为编辑时删除键失灵。
      // select 也在这里：快捷筛选的两个下拉拿到焦点后，Delete 不该去清表格。
      const typing =
        document.activeElement?.closest?.('input, textarea, select, [contenteditable="true"]') ||
        document.querySelector('.sh-dp, .ft-dropdown, .sh-bulk input');
      if (typing) return;
      // 焦点在格子里时由 onHostKeydown（gridCore）处理，这里只管「没焦点」的情形 ——
      // 比如点完行号、选区还在，但活动元素是行号按钮。
      if (document.activeElement?.closest?.('.sh-cell')) return;
      if (event.key === 'Delete' || event.key === 'Backspace') {
        const coords = selectedCoords();
        if (!coords.length) return;
        event.preventDefault();
        clearCells(coords);
      }
    });
    host.addEventListener('keydown', onHostKeydown);
    // 选区内核 + 共用手势层只建一次；表格重绘不影响它们（节点都是惰性取的）
    ensureGrid();
    mountGestures(host);

    // Ctrl+C / Ctrl+X：必须拦 keydown（内部剪贴板能搬图片等纯文本装不下的值，
    // 而系统剪贴板只会拿到一份显示文本）。
    //
    // Ctrl+V 不在这里 —— 它挪到下面的 paste 事件里了。原因：要不要用内部剪贴板，
    // 取决于「系统剪贴板里还是不是我们上次写进去的那份」，而这个信息只有 paste
    // 事件的 clipboardData 拿得到。以前 keydown 里第一件事就是
    // `if (!hasInternalClipboard()) return`，于是「在别的应用复制一段话回来粘」
    // 永远粘成上一次复制的那一行（用户 2026-11-28 报的问题）。
    document.addEventListener('keydown', event => {
      if (state.view !== 'sheet' || !host) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const key = String(event.key).toLowerCase();
      if (key !== 'c' && key !== 'x') return;
      const typing = document.activeElement?.closest?.('input, textarea, select, [contenteditable="true"]');
      if (typing || document.querySelector('.ft-cell-editing')) return;
      // 导入弹层开着时，内部剪贴板的复制会把弹层背后的表格当成来源 ——
      // 用户明明是在等「把剪贴板里的表格导进来」。所有全局弹层一律让路。
      if (isCapturing()) return;
      const modalOverlay = document.getElementById('global-modal-overlay');
      if (modalOverlay && modalOverlay.style.display === 'flex') return;

      if (key === 'c') {
        if (String(window.getSelection() || '')) return; // 有文本选区 → 交给原生复制
        if (copySelectionToClipboard()) event.preventDefault();
        return;
      }

      // Ctrl+X：先复制再清空。整行不在此列 —— 整行剪切要连带删行，
      // 那是行菜单的语义，不该被一个快捷键顺手做掉。
      if (String(window.getSelection() || '')) return;
      const snap = grid ? grid.sel.snapshot() : null;
      if (snap && snap.size >= 1 && snap.mode !== 'rows' && copySelectionToClipboard()) {
        event.preventDefault();
        clearCells(selectedCoords());
      }
    }, true);
    // Ctrl+V：先看内部剪贴板还算不算数，再按内容分派外部内容。
    //
    // 内部那份（能搬图片 / 选项 value）只在「系统剪贴板里还是我上次写进去的那份」
    // 时接管；用户在别的应用复制过东西之后再回来粘，必须粘外部的，不能拿旧行顶替。
    //
    // 外部内容按结构分派：
    //   有结构（HTML 表格 / TSV）+ 有落点 + 放得下 → 原地铺开（Excel 语义）
    //   其余情况都要建列或追加行 → 弹预览确认列结构
    document.addEventListener('paste', event => {
      if (state.view !== 'sheet' || !host) return;
      // 捕获弹层开着的时候由它自己处理（它监听的是同一个 document）
      if (isCapturing()) return;
      // 任何全局弹层开着都不该往表里粘：重命名、删表、导入预览都一样，
      // 否则「在输入框外面按一下 Ctrl+V」会把内容直接灌进底下的表格
      const overlay = document.getElementById('global-modal-overlay');
      if (overlay && overlay.style.display === 'flex') return;

      const snapshot = snapshotClipboard(event.clipboardData);
      const tabular = looksTabular(snapshot);

      // 「一点就开编辑器」的列（单选 / 多选 / 日期 / 关联）有个隐藏的坑：
      // 点单元格会把编辑器打开并把焦点放进它的搜索框，下面的 typing 判断于是把内容
      // 原样交给输入框 —— 整列粘贴在这些列上根本用不了，而这恰恰是最常见的事
      // （把一列分类从 Excel 搬过来）。多行/多列 = 要铺一片，不是往搜索框里塞一行字：
      // 先按 Esc 关掉编辑器（它自己监听 document 捕获），再按表格粘贴走。
      if (tabular && document.querySelector('.ft-cell-editing')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
      }

      const typing = document.activeElement?.closest?.('input, textarea, select, [contenteditable="true"]');
      if (typing) return; // 正在输入 → 交给原生粘贴
      if (document.querySelector('.ft-cell-editing')) return;

      // ——— 内部剪贴板优先，但只在「系统剪贴板里还是我上次写进去的那份」时 ———
      //
      // 内部那份能搬图片、选项 value 这类纯文本装不下的东西，所以只要它还是最新的，
      // 就该它接管。判据是 clipboard.systemText：复制时我们往系统剪贴板写了一份
      // 显示文本并留了原文；此刻 paste 里的文本跟它一模一样 ⇒ 中间没人在别处复制过。
      // 不一致（用户在 Excel / 浏览器里复制了东西）⇒ 内部那份作废，走下面外部粘贴。
      // systemText 为空 = 当初没写成功（没权限），此时按老规矩让内部接管，别把功能关掉。
      const systemText = String(snapshot.text || '');
      const internalWins = hasInternalClipboard()
        && (!clipboard.systemText
          || normalizeClipboardText(systemText) === normalizeClipboardText(clipboard.systemText));
      if (internalWins) {
        const snap = grid ? grid.sel.snapshot() : null;
        if (snap && snap.mode === 'rows' && snap.rows.length) {
          event.preventDefault();
          if (clipboard.kind !== 'row') {
            toast('剪贴板里是一条单元格内容，请选中单元格再粘贴', 'info');
            return;
          }
          const targets = pickedRowIds().map(id => state.rows.find(item => String(item.id) === String(id)));
          pasteRowFromClipboard(targets);
          return;
        }
        const activeCell = host.querySelector('.sh-cell.is-active');
        if (!activeCell) {
          toast('先选一个目标单元格，再按 Ctrl+V 粘贴', 'info');
          return;
        }
        const field = state.fields.find(item => item.key === activeCell.dataset.key);
        const row = state.rows.find(item => String(item.id) === String(activeCell.dataset.row));
        if (!field || !row) return;
        event.preventDefault();
        pasteCellFromClipboard(field, row, activeCell);
        return;
      }

      if (!tabular && !snapshot.files.length && !snapshot.text) return;

      const cell = host.querySelector('.sh-cell.is-active');

      // 单格：图片 / 纯文本 —— 保持「覆盖这一格」的原语义
      if (!tabular) {
        if (!cell) return;
        const field = state.fields.find(item => item.key === cell.dataset.key);
        const row = state.rows.find(item => String(item.id) === String(cell.dataset.row));
        if (!field || !row) return;
        event.preventDefault();
        applyPastedContent(field, row, cell, snapshot);
        return;
      }

      const model = parseClipboardPayload(snapshot);
      if (!model.rows.length) return;
      event.preventDefault();

      const cols = visibleOf(state.fields);
      const anchorC = cell ? Number(cell.dataset.col) : -1;
      const fits = cell && state.rows.length && state.fields.length
        && !Number.isNaN(anchorC) && anchorC >= 0
        && model.cols <= cols.length - anchorC;
      if (fits) { pasteModelAt(cell, model); return; }

      openBlockImport(snapshot);
    }, true);

    // 搜索：只重建表格行，不重建整个页面。
    // 之前每次按键都重渲染整页，输入框被换掉 —— 中文输入法正在组词时会被直接打断，
    // 表现就是「拼音打不进去，只能出英文」。
    let searchTimer = null;
    let composing = false;

    const applySearch = value => {
      state.search = String(value || '').trim();
      // 选区存的是「筛选后列表里的下标」，筛完就不指原来那些行了。
      // 不清掉的话高亮会留在屏幕上，而实际指向的行已经换了一批。
      clearSelection();
      renderBodyRows(true);
      host.querySelector('[data-scroll]')?.scrollTo({ top: 0 });
      const status = host.querySelector('[data-status-text]');
      if (status) {
        const total = state.rows.length;
        // 状态栏报「看到几条」：折叠后子树不算可见，报 filterRows 的数会多出一截
  const shown = rowsInView().length;
        status.textContent = shown === total ? `共 ${total} 条记录` : `筛选出 ${shown} / ${total} 条`;
      }
    };

    host.addEventListener('compositionstart', event => {
      if (event.target.closest?.('[data-search]')) composing = true;
    }, true);
    host.addEventListener('compositionend', event => {
      if (!event.target.closest?.('[data-search]')) return;
      composing = false;
      applySearch(event.target.value);
    }, true);

    host.addEventListener('input', event => {
      const input = event.target.closest('[data-search]');
      if (!input) return;
      if (composing || event.isComposing) return;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => applySearch(input.value), 160);
    });
  }

  try {
    await refreshSheets();
    if (state.view === 'sheet' && state.sheet) {
      const fresh = state.sheets.find(item => String(item.id) === String(state.sheet.id));
      if (fresh) { state.sheet = fresh; await reloadFields(); await reloadRows(); }
      else { state.view = 'library'; state.sheet = null; }
    }
    render();
  } catch (error) {
    host.innerHTML = `<div class="sh-empty"><div class="sh-empty-title">表格加载失败</div><div class="sh-empty-desc">${escapeHtml(
      String(error?.message || error)
    )}</div></div>`;
  }
}

function render() {
  if (!host) return;
  if (state.view === 'sheet' && state.sheet) renderSheet();
  else renderLibrary();
}

export { setSheetAdapter };
