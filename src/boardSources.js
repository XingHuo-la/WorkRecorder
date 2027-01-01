// 看板的「源」层：多张表 → 同一组条目。
//
// 为什么单独一层（看板 / 日历 / 以后任何聚合形态都吃它）：
//   ① 表的字段、选项、行值长什么样，是 sheetStore 的地基；
//      板子（kanban.js）只该拿到「一条条目 = 标题 + 分栏列 + 几个原子」，
//      不该认识 select / checkbox / optionMap 这些名词。
//   ② 写回源表只有一条路：把条目里的列 id 翻译成那张表分栏列的选项值，
//      改那一格、登记撤销、广播 wr:cells-changed。拖拽和快速新建共用它，
//      否则「拖过去能改、新建的不能改」这种漂移迟早出现。
//
// 配置（存 settings.boards_hub 里每个看板对象）：
//   columns: [{ id, name, color }]            —— 列池，看板自己的概念
//   sources: [{ tableId, titleField, groupField, cardFields, optionMap }]
//   optionMap: { 源表选项值 → 列 id }         —— 每个源自己那份映射

import {
  listTables,
  readTableFields,
  readTableRows,
  rowTitle,
  fieldOptionsList,
  parseOptions,
  serializeOptions,
  patchTableField,
  saveTableRow,
  insertTableRow,
} from './sheetStore.js';
import { undoStack } from './undoCore.js';
import { logToFile } from './logger.js';

export const EMPTY_COLUMN_ID = '__unfiled';

export const COLUMN_COLORS = [
  { value: '#94a3b8', label: '灰' },
  { value: '#3b82f6', label: '蓝' },
  { value: '#14b8a6', label: '青' },
  { value: '#f59e0b', label: '橙' },
  { value: '#ef4444', label: '红' },
  { value: '#8b5cf6', label: '紫' },
  { value: '#22c55e', label: '绿' },
  { value: '#ec4899', label: '粉' },
];

// 源的左缘色条：同一张看板里按接入顺序取色。
// 不跟主题走 —— 它是「哪张表」的身份色，换主题不该换身份。
export const SOURCE_COLORS = ['#3b82f6', '#14b8a6', '#f97316', '#8b5cf6', '#ec4899', '#eab308', '#22c55e', '#ef4444'];

export function sourceColor(index) {
  return SOURCE_COLORS[Math.max(0, Number(index) || 0) % SOURCE_COLORS.length];
}

export function defaultColumns() {
  return [
    { id: 'todo', name: '待办', color: '#94a3b8' },
    { id: 'doing', name: '进行中', color: '#3b82f6' },
    { id: 'done', name: '已完成', color: '#22c55e' },
  ];
}

const isHex = value => /^#[0-9a-f]{3,8}$/i.test(String(value || ''));

export function normalizeBoard(raw) {
  const board = raw && typeof raw === 'object' ? raw : {};
  const rawColumns = Array.isArray(board.columns) ? board.columns.filter(item => item && item.id != null && String(item.id) !== '') : [];
  const columns = rawColumns.length
    ? rawColumns.map(item => ({
        id: String(item.id),
        name: String(item.name ?? item.id).trim() || String(item.id),
        color: isHex(item.color) ? String(item.color) : '',
      }))
    : defaultColumns();
  const columnIds = new Set(columns.map(item => item.id));
  const sources = (Array.isArray(board.sources) ? board.sources : [])
    .filter(item => item && item.tableId != null && Number.isFinite(Number(item.tableId)) && Number(item.tableId) > 0)
    .map(item => {
      const optionMap = {};
      if (item.optionMap && typeof item.optionMap === 'object') {
        Object.entries(item.optionMap).forEach(([key, columnId]) => {
          if (String(key) === '') return;
          const target = String(columnId ?? '');
          if (columnIds.has(target)) optionMap[String(key)] = target;
        });
      }
      return {
        tableId: Number(item.tableId),
        titleField: String(item.titleField ?? ''),
        groupField: String(item.groupField ?? ''),
        cardFields: Array.isArray(item.cardFields) ? item.cardFields.map(String) : null,
        optionMap,
      };
    });
  return {
    id: String(board.id ?? ''),
    name: String(board.name ?? '').trim() || '未命名看板',
    type: String(board.type ?? 'kanban'),
    preset: board.preset === true,
    columns,
    sources,
  };
}

export function fieldByKey(fields, key) {
  if (!key) return null;
  return (fields || []).find(field => field.key === key) || null;
}

// ---------------------------------------------------------------
// 猜列 / 猜选项映射
// ---------------------------------------------------------------
// 接入一张表时不能逼用户先把所有下拉都选对；先按词猜，猜错在配置里改。

const GROUP_FIELD_RE = /状态|阶段|进度|status|stage|state|phase/i;

const COLUMN_WORD_RE = {
  todo: /待办|待处理|未开始|未完成|未处理|待安排|todo|backlog|open|新建|草稿/i,
  doing: /进行中|处理中|在做|进行|doing|progress|wip|开发中|跟进|active/i,
  done: /已完成|完成|已关闭|关闭|已解决|已交付|已归档|done|closed|resolved|archived/i,
};

export function guessTitleField(fields = []) {
  const list = Array.isArray(fields) ? fields : [];
  const visible = list.filter(field => Number(field.visible) !== 0);
  return visible.find(field => field.type === 'text') || list.find(field => field.type === 'text') || visible[0] || list[0] || null;
}

export function guessGroupField(fields = []) {
  const list = (Array.isArray(fields) ? fields : []).filter(
    field => Number(field.visible) !== 0 && ['select', 'multi_select', 'checkbox'].includes(field.type)
  );
  const named = list.find(field => GROUP_FIELD_RE.test(`${field.key} ${field.label || ''}`));
  if (named) return named;
  return list.find(field => field.type !== 'checkbox') || list[0] || null;
}

function columnIdByWords(columns, text) {
  const raw = String(text || '');
  if (!raw) return '';
  for (const column of columns || []) {
    const re = COLUMN_WORD_RE[column.id];
    if (re && re.test(raw)) return column.id;
    if (column.name && raw.includes(column.name)) return column.id;
  }
  return '';
}

export function guessOptionMap(field, columns = []) {
  if (!field) return {};
  const map = {};
  if (field.type === 'checkbox') {
    // 勾选列只有两个状态：勾 → 靠后的「已完成」，未勾 → 第一列
    const first = columns[0]?.id || '';
    const done = columns.find(column => column.id === 'done')?.id || columns[columns.length - 1]?.id || '';
    if (done) map['true'] = done;
    if (first && first !== done) map['false'] = first;
    return map;
  }
  if (field.type === 'select' || field.type === 'multi_select') {
    fieldOptionsList(field).forEach(option => {
      const key = String(option.value ?? '');
      if (!key) return;
      const hit = columnIdByWords(columns, `${key} ${option.label ?? ''}`);
      if (hit) map[key] = hit;
    });
  }
  return map;
}

const CHIP_PREFER = ['select', 'multi_select', 'number', 'date', 'checkbox'];

export function guessCardFields(fields = [], titleField = null, groupField = null) {
  const skip = new Set([titleField?.key, groupField?.key].filter(Boolean));
  const list = (fields || []).filter(
    field => field.key && !skip.has(field.key) && Number(field.visible) !== 0 && field.type !== 'attachment' && field.type !== 'note' && field.type !== 'created_at'
  );
  const preferred = list.filter(field => CHIP_PREFER.includes(field.type));
  const rest = list.filter(field => !CHIP_PREFER.includes(field.type) && field.type !== 'relation');
  return [...preferred, ...rest].slice(0, 2).map(field => field.key);
}

/** 新接入一张表时的整套默认映射（之后都能在配置面板里改）。 */
export function defaultSourceFor(tableId, fields, columns) {
  const titleField = guessTitleField(fields);
  const groupField = guessGroupField(fields);
  return {
    tableId: Number(tableId),
    titleField: titleField?.key || '',
    groupField: groupField?.key || '',
    cardFields: guessCardFields(fields, titleField, groupField),
    optionMap: guessOptionMap(groupField, columns),
  };
}

// ---------------------------------------------------------------
// 取值 / 显示
// ---------------------------------------------------------------

function optionOf(field, value) {
  return fieldOptionsList(field).find(option => String(option.value) === String(value)) || null;
}

export function displayValue(field, value) {
  if (!field || value == null || value === '') return '';
  switch (field.type) {
    case 'checkbox':
      return value === true || value === 'true' ? '是' : '否';
    case 'select':
      return optionOf(field, value)?.label || String(value);
    case 'multi_select': {
      const list = Array.isArray(value) ? value : [value];
      return list.map(item => optionOf(field, item)?.label || String(item)).filter(Boolean).join('、');
    }
    case 'attachment': {
      const list = Array.isArray(value) ? value : [];
      return list.length ? `${list.length} 个附件` : '';
    }
    case 'date':
      return String(value).slice(0, 10);
    default:
      return String(value);
  }
}

// 条目「落在哪一列」靠这个：把源表分栏列里的原始值翻成列 id。
function groupRaw(field, values) {
  const raw = values?.[field.key];
  if (field.type === 'checkbox') return raw === true || raw === 'true' ? 'true' : 'false';
  if (field.type === 'multi_select') {
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return list.length ? String(list[0]) : '';
  }
  return raw == null ? '' : String(raw);
}

function columnIdForRaw(field, raw, optionMap) {
  if (!raw) return EMPTY_COLUMN_ID;
  const mapped = optionMap ? optionMap[String(raw)] : '';
  return mapped || EMPTY_COLUMN_ID;
}

// ---------------------------------------------------------------
// 加载与投影
// ---------------------------------------------------------------

/** 把看板配置里的源解析成「带表的行数据」；表被删了 / id 失效就跳过（不炸整块）。 */
export async function loadBoardSources(board) {
  let tables = [];
  try {
    tables = await listTables();
  } catch (error) {
    tables = [];
  }
  const tableById = new Map((tables || []).map(table => [String(table.id), table]));
  // 各源并行读（每源自己的字段 / 行还是并行的）：以前多张表串行等 2N 次 IPC，
  // 接入 5 张表首屏就要等 10 个来回。
  const loaded = await Promise.all(
    (board?.sources || []).map(async source => {
      const table = tableById.get(String(source.tableId));
      if (!table) return null;
      const [fields, rows] = await Promise.all([readTableFields(table), readTableRows(table)]);
      return { source, table, fields: Array.isArray(fields) ? fields : [], rows: Array.isArray(rows) ? rows : [] };
    })
  );
  const sources = [];
  for (const item of loaded) {
    if (!item) continue;
    sources.push({
      ...item.source,
      table: item.table,
      fields: item.fields,
      rows: item.rows,
      index: sources.length,
      color: sourceColor(sources.length),
    });
  }
  return { tables, tableById, sources };
}

/**
 * 源数据 → 卡片条目。一条条目 = 一条真实的行：
 *   { key, tableId, table, fields, row, rowId, title, chips, columnId, rawValue, source, sourceColor }
 * 同一张表在同一看板里只接一次（配置保存时校验），所以 key = `${tableId}:${rowId}` 不会撞。
 */
export function buildEntries(sources) {
  const entries = [];
  for (const source of sources || []) {
    const fields = source.fields || [];
    const titleField = fieldByKey(fields, source.titleField) || guessTitleField(fields);
    const groupField = fieldByKey(fields, source.groupField);
    const chipFields = (Array.isArray(source.cardFields) ? source.cardFields : [])
      .map(key => fieldByKey(fields, key))
      .filter(field => field && field.key);
    for (const row of source.rows || []) {
      const values = row.values || {};
      const title = String(values[titleField?.key] ?? '').trim() || rowTitle(values, fields) || `#${row.id}`;
      const rawValue = groupField ? groupRaw(groupField, values) : '';
      const columnId = groupField ? columnIdForRaw(groupField, rawValue, source.optionMap) : EMPTY_COLUMN_ID;
      const chips = [];
      for (const field of chipFields) {
        if (field.key === titleField?.key || field.key === groupField?.key) continue;
        const text = displayValue(field, values[field.key]);
        if (!text) continue;
        const option = field.type === 'select' ? optionOf(field, values[field.key]) : null;
        const color = option && isHex(option.color) ? option.color : '';
        chips.push({ label: field.label || field.key, text, color });
        if (chips.length >= 3) break;
      }
      entries.push({
        key: `${source.tableId}:${row.id}`,
        tableId: source.tableId,
        table: source.table,
        fields,
        row,
        rowId: row.id,
        title,
        chips,
        columnId,
        rawValue,
        sourceIndex: source.index,
        sourceName: source.table?.name || '',
        sourceColor: source.color,
      });
    }
  }
  return entries;
}

// ---------------------------------------------------------------
// 写回源表
// ---------------------------------------------------------------

function sameValue(a, b) {
  return JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
}

function columnWritePayload(field, optionValue) {
  return field.type === 'multi_select' ? [optionValue] : optionValue;
}

/**
 * 把「看板列」翻译成某张源表分栏列能接受的值。
 * 没映射就把那一列的名字作为新选项加进源表（拖到哪列 = 哪列选项）；
 * 映射本身不在这里落库 —— 返回 pending，等调用方把行写成功后再登记，
 * 否则一旦行写失败，配置里会留下「已映射但这个值还不在表里」的错位。
 */
export async function resolveColumnValue(source, field, table, targetColumnId, columns) {
  const map = source.optionMap || (source.optionMap = {});
  const column = (columns || []).find(item => item.id === targetColumnId);
  if (!column) return { ok: false, reason: '没有这一列' };

  if (field.type === 'checkbox') {
    const hit = ['true', 'false'].find(key => map[key] === targetColumnId);
    if (hit) return { ok: true, value: hit };
    if (!map['true']) return { ok: true, value: 'true', pending: { key: 'true', columnId: targetColumnId } };
    if (!map['false']) return { ok: true, value: 'false', pending: { key: 'false', columnId: targetColumnId } };
    return { ok: false, reason: '这张表的分栏列是勾选列，只能落在「已勾选 / 未勾选」两列；去配置里把它映射到两列' };
  }

  if (field.type !== 'select' && field.type !== 'multi_select') {
    return { ok: false, reason: '这张表的分栏列不是单选 / 多选 / 勾选，没法按列改值' };
  }

  const list = fieldOptionsList(field);
  const hit = list.find(option => map[String(option.value)] === targetColumnId);
  if (hit) return { ok: true, value: String(hit.value) };
  if (!field.id) return { ok: false, reason: '分栏列缺少字段 id，无法新增选项' };

  // 现场加一个选项（值用 gb_<列id> 避免和用户自己的选项撞）
  const baseValue = `gb_${column.id}`;
  // 上次写行失败时已经把这个选项加进源表了（没来得及写映射）：直接复用那个选项，
  // 不要再造 gb_done_1、gb_done_2 一串没人用的重复选项。
  const reused = list.find(option => {
    const v = String(option.value ?? '');
    return !map[v] && (v === baseValue || v.startsWith(`${baseValue}_`));
  });
  if (reused) {
    const reusedValue = String(reused.value);
    return { ok: true, value: reusedValue, pending: { key: reusedValue, columnId: targetColumnId } };
  }
  let value = baseValue;
  let guard = 1;
  while (list.some(option => String(option.value) === value)) {
    value = `gb_${column.id}_${guard}`;
    guard += 1;
    if (guard > 50) return { ok: false, reason: '选项值冲突，先手动改一下分栏列的选项' };
  }
  const option = {
    value,
    label: column.name || value,
    ...(isHex(column.color) ? { color: column.color } : {}),
  };
  const optionsText = serializeOptions({ ...parseOptions(field), options: [...list, option] });
  try {
    await patchTableField(table, field.id, { options: optionsText });
  } catch (error) {
    return { ok: false, reason: `给分栏列加选项失败：${error?.message || error}` };
  }
  field.options = optionsText;
  return { ok: true, value, pending: { key: value, columnId: targetColumnId } };
}

/** 行写成功后登记新映射并落配置；配置写失败只记日志 —— 行已经改对了。 */
async function commitMapping(source, pending, saveConfig) {
  if (!pending) return;
  source.optionMap[pending.key] = pending.columnId;
  try {
    await saveConfig?.();
  } catch (error) {
    logToFile('error', `[board] 映射写回配置失败: ${error?.stack || error}`);
  }
}

function dispatchCells(entry, key, value) {
  window.dispatchEvent(
    new CustomEvent('wr:cells-changed', {
      detail: { sheetId: entry.tableId, source: 'board', items: [{ rowId: entry.rowId, key, value }] },
    })
  );
}

async function writeEntryValue(entry, key, value) {
  const values = { ...(entry.row.values || {}), [key]: value };
  await saveTableRow(entry.table, entry.row, values);
  entry.row.values = values;
  dispatchCells(entry, key, value);
}

/** 拖拽 / 右键换栏的唯一写入口：改源表分栏列那一格 + 登记全局撤销。 */
export async function moveEntryToColumn(entry, targetColumnId, board, { saveConfig } = {}) {
  const source = (board?.sources || []).find(item => String(item.tableId) === String(entry.tableId));
  if (!source) return { ok: false, reason: '这张表已经不在看板的源里了' };
  const column = (board.columns || []).find(item => item.id === targetColumnId);
  if (!column) return { ok: false, reason: '没有这一列' };
  const field = fieldByKey(entry.fields, source.groupField);
  if (!field) return { ok: false, reason: '这张表还没设分栏列' };

  const resolved = await resolveColumnValue(source, field, entry.table, targetColumnId, board.columns);
  if (!resolved.ok) return resolved;

  const before = entry.row.values?.[field.key];
  const nextValue = columnWritePayload(field, resolved.value);
  if (sameValue(before, nextValue)) {
    // 值本来就在目标列里：只补登记映射（比如配置里删过映射），不写行
    if (resolved.pending) {
      await commitMapping(source, resolved.pending, saveConfig);
      entry.rawValue = resolved.value;
    }
    return { ok: true, noop: true };
  }

  try {
    await saveTableRow(entry.table, entry.row, { ...(entry.row.values || {}), [field.key]: nextValue });
  } catch (error) {
    return { ok: false, reason: `保存失败：${error?.message || error}` };
  }
  await commitMapping(source, resolved.pending, saveConfig);
  entry.row.values = { ...(entry.row.values || {}), [field.key]: nextValue };
  entry.columnId = targetColumnId;
  entry.rawValue = resolved.value;
  dispatchCells(entry, field.key, nextValue);

  undoStack.push({
    label: `看板 · 移到「${column.name}」`,
    mergeKey: `board:${entry.key}`,
    undo: () => writeEntryValue(entry, field.key, before),
    redo: () => writeEntryValue(entry, field.key, nextValue),
  });
  return { ok: true };
}

/** 列底「＋」：往某张源表插一行，并把它放到目标列（没有分栏列就纯新建）。 */
export async function createEntryInColumn(source, targetColumnId, board, { saveConfig } = {}) {
  if (!source?.table) return { ok: false, reason: '这张表已经不在了' };
  const values = {};
  const field = fieldByKey(source.fields, source.groupField);
  let pending = null;
  if (field) {
    const column = (board.columns || []).find(item => item.id === targetColumnId);
    if (!column) return { ok: false, reason: '没有这一列' };
    const resolved = await resolveColumnValue(source, field, source.table, targetColumnId, board.columns);
    if (!resolved.ok) return resolved;
    values[field.key] = columnWritePayload(field, resolved.value);
    pending = resolved.pending || null;
  }
  let id;
  try {
    id = await insertTableRow(source.table, values);
  } catch (error) {
    return { ok: false, reason: `新建失败：${error?.message || error}` };
  }
  await commitMapping(source, pending, saveConfig);
  return { ok: true, id };
}
