// 看板板块（「看板」）—— 多源看板的容器：
//   列表页（有哪些看板 / 新建 / 重命名 / 复制 / 删除）
//   → 详情页（交给类型模块画，kanban 在 boards/kanban.js）
//   → 配置面板（挑表 + 每源映射 + 列池）
//
// 配置存在 settings 的 `boards_hub` 一条 JSON 里（和画布列表同一个套路），
// 不建表、不改 schema。源与形态是两层：类型模块只拿到已经解析好的 entries。

import { escapeHtml } from './htmlUtils.js';
import { logToFile } from './logger.js';
import {
  listTables,
  readTableFields,
  readSetting,
  writeSetting,
  saveTableRow,
  fieldOptionsList,
  TABLE_KIND_PRESET,
} from './sheetStore.js';
import {
  normalizeBoard,
  defaultColumns,
  defaultSourceFor,
  guessOptionMap,
  fieldByKey,
  loadBoardSources,
  buildEntries,
  moveEntryToColumn,
  createEntryInColumn,
  COLUMN_COLORS,
} from './boardSources.js';
import { boardTypeOf } from './boardTypes.js';
import { openRowCard } from './viewPage.js';
import { toast } from './sheetPage.js';

const HUB_KEY = 'boards_hub';

const state = {
  boards: [],
  activeId: null,
  active: null,
};

let renderSeq = 0;

function newId(prefix = 'b') {
  return `${prefix}_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
}

function presetBoard() {
  return normalizeBoard({
    id: 'global',
    name: '全局看板',
    type: 'kanban',
    preset: true,
    sources: [],
    columns: defaultColumns(),
  });
}

// ---------------------------------------------------------------
// 存取
// ---------------------------------------------------------------

async function loadBoards() {
  let raw = '';
  try {
    raw = await readSetting(HUB_KEY);
  } catch (error) {
    raw = '';
  }
  let list = null;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch (error) {
      list = null;
    }
  }
  if (!Array.isArray(list)) {
    // 第一次进入：只预置「全局看板」一个（源为空，等用户挑表）
    list = [presetBoard()];
    state.boards = list;
    try {
      await saveBoards();
    } catch (error) {
      logToFile('error', `[boards] 预置看板落库失败: ${error?.stack || error}`);
    }
    return;
  }
  state.boards = list.map(normalizeBoard).filter(board => board.id);
}

async function saveBoards() {
  const payload = state.boards.map(board => ({
    id: board.id,
    name: board.name,
    type: board.type,
    preset: board.preset === true,
    sources: board.sources,
    columns: board.columns,
  }));
  await writeSetting(HUB_KEY, JSON.stringify(payload));
}

// ---------------------------------------------------------------
// 列表页
// ---------------------------------------------------------------

function iconSvg(id) {
  return `<svg class="wr-icon" aria-hidden="true"><use href="#${id}"/></svg>`;
}

function renderLibrary() {
  const listEl = document.getElementById('bh-lib-list');
  if (!listEl) return;
  listEl.innerHTML = state.boards
    .map(board => {
      const type = boardTypeOf(board);
      return `<div class="lib-row" role="listitem" tabindex="0" data-board="${escapeHtml(board.id)}">
        <span class="lib-icon">${iconSvg(type.icon || 'ic-kanban')}</span>
        <span class="lib-main">
          <span class="lib-name">${escapeHtml(board.name)}${board.preset ? '<i class="lib-badge">预设</i>' : ''}</span>
          <span class="lib-meta">${escapeHtml(type.name)} · ${escapeHtml(type.describe(board))}</span>
        </span>
        <button type="button" class="lib-more" data-more="${escapeHtml(board.id)}" aria-label="重命名或删除" title="重命名 / 复制 / 删除">${iconSvg('ic-dots')}</button>
        <span class="lib-chevron">${iconSvg('ic-chevron-right')}</span>
      </div>`;
    })
    .join('');
  const countEl = document.getElementById('bh-lib-count');
  if (countEl) countEl.textContent = `${state.boards.length} 个看板`;
  const emptyEl = document.getElementById('bh-lib-empty');
  if (emptyEl) emptyEl.style.display = state.boards.length ? 'none' : '';
  listEl.style.display = state.boards.length ? '' : 'none';
}

// ---------------------------------------------------------------
// 详情页
// ---------------------------------------------------------------

function showLayer(detail) {
  const library = document.getElementById('bh-library');
  const panel = document.getElementById('bh-detail');
  if (library) library.style.display = detail ? 'none' : '';
  if (panel) panel.style.display = detail ? '' : 'none';
}

function backToLibrary() {
  state.activeId = null;
  state.active = null;
  renderSeq += 1;
  showLayer(false);
  renderLibrary();
}

export async function openBoard(id) {
  const board = state.boards.find(item => item.id === id);
  if (!board) return;
  closePop();
  state.activeId = board.id;
  showLayer(true);
  await renderActiveBoard();
}

async function renderActiveBoard() {
  const seq = ++renderSeq;
  const board = state.boards.find(item => item.id === state.activeId);
  if (!board) {
    backToLibrary();
    return;
  }
  const host = document.getElementById('bh-board');
  if (!host) return;

  let loaded;
  try {
    loaded = await loadBoardSources(board);
  } catch (error) {
    logToFile('error', `[boards] 读源失败: ${error?.stack || error}`);
    toast(`读源失败：${error?.message || error}`, 'danger');
    return;
  }
  if (seq !== renderSeq || state.activeId !== board.id) return;

  const entries = buildEntries(loaded.sources);
  state.active = { board, sources: loaded.sources, entries };

  const type = boardTypeOf(board);
  type.render(host, {
    board,
    sources: loaded.sources,
    entries,
    onBack: backToLibrary,
    onConfig: () => void openConfigModal(),
    onOpen: entry => openEntry(entry),
    onDrop: handleDrop,
    onQuickAdd: handleQuickAdd,
  });
}

let refreshTimer = null;
function scheduleRefresh(delay = 60) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    void renderActiveBoard();
  }, delay);
}

function handleDrop(entryKey, columnId) {
  const active = state.active;
  if (!active) return;
  const entry = active.entries.find(item => item.key === entryKey);
  if (!entry) return;
  void (async () => {
    const result = await moveEntryToColumn(entry, columnId, active.board, { saveConfig: () => saveBoards() });
    if (!result.ok) {
      toast(result.reason || '换栏失败', 'info');
      scheduleRefresh(0);
      return;
    }
    // 写入方会广播 wr:cells-changed，下面的监听器会刷新；noop（拖回原列）没有事件，自己刷
    if (result.noop) scheduleRefresh(0);
  })();
}

function handleQuickAdd(columnId, anchorEl) {
  const active = state.active;
  if (!active) return;
  const sources = active.sources.filter(source => source.table);
  if (!sources.length) {
    toast('先配置接入一张表', 'info');
    return;
  }
  if (sources.length === 1) {
    void createQuickCard(sources[0], columnId);
    return;
  }
  openPickMenu(anchorEl, sources, source => void createQuickCard(source, columnId));
}

async function createQuickCard(source, columnId) {
  const active = state.active;
  if (!active) return;
  const result = await createEntryInColumn(source, columnId, active.board, { saveConfig: () => saveBoards() });
  if (!result.ok) {
    toast(result.reason || '新建失败', 'info');
    scheduleRefresh(0);
    return;
  }
  await renderActiveBoard();
  const entry = state.active?.entries.find(
    item => String(item.tableId) === String(source.tableId) && String(item.rowId) === String(result.id)
  );
  // 新卡片标题是空的：直接开抽屉让用户填，和表格里「新建一行」的体验一致
  if (entry) openEntry(entry);
}

function openEntry(entry) {
  const active = state.active;
  const source = active?.board.sources.find(item => String(item.tableId) === String(entry.tableId));
  openRowCard({
    table: entry.table,
    fields: entry.fields,
    row: entry.row,
    titleField: source?.titleField || '',
    saveRow: (row, values) => saveTableRow(entry.table, row, values),
    onChanged: () => {},
    refresh: () => {
      scheduleRefresh(0);
    },
  });
}

// 别的界面改了这些源表（撤销 / 重做 / 抽屉 / 表格）→ 看板跟着刷新
window.addEventListener('wr:cells-changed', event => {
  if (!state.activeId || !state.active) return;
  const sheetId = event.detail?.sheetId;
  if (sheetId == null) return;
  const hit = state.active.board.sources.some(source => String(source.tableId) === String(sheetId));
  if (hit) scheduleRefresh(80);
});

// ---------------------------------------------------------------
// 快捷菜单（列表 ⋯ / 新建选源）
// ---------------------------------------------------------------

let popEl = null;

function closePop() {
  popEl?.remove();
  popEl = null;
}

function openMenu(anchor, html, onClick) {
  if (!anchor) return;
  closePop();
  const el = document.createElement('div');
  el.className = 'lib-menu bh-menu';
  el.innerHTML = html;
  document.body.appendChild(el);
  const rect = anchor.getBoundingClientRect();
  el.style.left = `${Math.max(8, Math.min(rect.right - 180, window.innerWidth - 196))}px`;
  el.style.top = `${Math.min(rect.bottom + 6, window.innerHeight - el.offsetHeight - 8)}px`;
  el.addEventListener('click', event => {
    const button = event.target.closest('[data-act]');
    if (!button) return;
    const act = button.dataset.act;
    closePop();
    onClick?.(act);
  });
  const onOutside = event => {
    if (el.contains(event.target) || anchor.contains(event.target)) return;
    closePop();
    document.removeEventListener('mousedown', onOutside, true);
  };
  setTimeout(() => document.addEventListener('mousedown', onOutside, true), 0);
  popEl = el;
}

function openLibMenu(anchor, board) {
  if (!board) return;
  openMenu(
    anchor,
    `<button type="button" data-act="rename">重命名</button>
     <button type="button" data-act="duplicate">复制</button>
     <button type="button" data-act="delete" class="is-danger">删除看板</button>`,
    act => {
      if (act === 'rename') void renameBoardFlow(board);
      if (act === 'duplicate') void duplicateBoardFlow(board);
      if (act === 'delete') deleteBoardFlow(board);
    }
  );
}

function openPickMenu(anchor, sources, onPick) {
  openMenu(
    anchor,
    `<div class="bh-menu-title">新建到哪张表</div>
     ${sources
       .map(
         source => `<button type="button" data-act="${escapeHtml(String(source.tableId))}">
           <i class="bh-srcdot" style="background:${escapeHtml(source.color)}"></i>${escapeHtml(source.table.name)}
         </button>`
       )
       .join('')}`,
    act => {
      const source = sources.find(item => String(item.tableId) === String(act));
      if (source) onPick(source);
    }
  );
}

// ---------------------------------------------------------------
// 新建 / 重命名 / 复制 / 删除
// ---------------------------------------------------------------

function promptName(title, label, initial = '') {
  return new Promise(resolve => {
    if (typeof window.showModal !== 'function') {
      resolve('');
      return;
    }
    let settled = false;
    window.showModal(
      escapeHtml(title),
      `<div class="sh-modal">
         <label class="sh-label">${escapeHtml(label)}</label>
         <input type="text" class="sh-input" data-bh-name value="${escapeHtml(initial)}" />
       </div>`,
      body => {
        const input = body.querySelector('[data-bh-name]');
        input?.focus();
        input?.select();
      },
      body => {
        const value = String(body.querySelector('[data-bh-name]')?.value || '').trim();
        if (!value) return false;
        settled = true;
        resolve(value);
        return true;
      },
      { btnText: '确定', onCancel: () => { if (!settled) resolve(''); } }
    );
  });
}

async function createBoardFlow() {
  const name = await promptName('新建看板', '看板名称', `看板 ${state.boards.length + 1}`);
  if (!name) return;
  const board = normalizeBoard({
    id: newId('b'),
    name,
    type: 'kanban',
    preset: false,
    sources: [],
    columns: defaultColumns(),
  });
  state.boards.push(board);
  try {
    await saveBoards();
  } catch (error) {
    state.boards = state.boards.filter(item => item.id !== board.id);
    toast(`保存失败：${error?.message || error}`, 'danger');
    return;
  }
  await openBoard(board.id);
}

async function renameBoardFlow(board) {
  const name = await promptName('重命名看板', '看板名称', board.name);
  if (!name || name === board.name) return;
  const beforeName = board.name;
  board.name = name;
  try {
    await saveBoards();
  } catch (error) {
    board.name = beforeName;
    toast(`保存失败：${error?.message || error}`, 'danger');
    return;
  }
  if (state.activeId === board.id) await renderActiveBoard();
  else renderLibrary();
}

async function duplicateBoardFlow(board) {
  const source = normalizeBoard({
    ...JSON.parse(JSON.stringify({ id: board.id, name: board.name, type: board.type, sources: board.sources, columns: board.columns })),
    id: newId('b'),
    name: `${board.name} 副本`,
    preset: false,
  });
  state.boards.push(source);
  try {
    await saveBoards();
  } catch (error) {
    state.boards = state.boards.filter(item => item.id !== source.id);
    toast(`保存失败：${error?.message || error}`, 'danger');
    return;
  }
  renderLibrary();
}

function deleteBoardFlow(board) {
  if (typeof window.showModal !== 'function') return;
  window.showModal(
    '删除看板',
    `<p style="margin:0;">删除「${escapeHtml(board.name)}」？只删这份看板配置，源表里的行一条都不会少。</p>`,
    null,
    async () => {
      const before = state.boards;
      state.boards = state.boards.filter(item => item.id !== board.id);
      try {
        await saveBoards();
      } catch (error) {
        state.boards = before;
        return false;
      }
      if (state.activeId === board.id) backToLibrary();
      else renderLibrary();
      return true;
    },
    { danger: true, btnText: '删除' }
  );
}

// ---------------------------------------------------------------
// 配置面板（挑表 + 每源映射 + 列池）
// ---------------------------------------------------------------

async function openConfigModal() {
  const board = state.boards.find(item => item.id === state.activeId);
  if (!board || typeof window.showModal !== 'function') return;
  let tables = [];
  try {
    tables = await listTables();
  } catch (error) {
    tables = [];
  }
  if (!tables.length) {
    toast('还没有任何表可以接入', 'info');
    return;
  }

  const fieldCache = new Map();
  const loadFieldsFor = async tableId => {
    const key = String(tableId);
    if (fieldCache.has(key)) return fieldCache.get(key);
    const table = tables.find(item => String(item.id) === key);
    let fields = [];
    if (table) {
      try {
        fields = await readTableFields(table);
      } catch (error) {
        fields = [];
      }
    }
    fieldCache.set(key, Array.isArray(fields) ? fields : []);
    return fieldCache.get(key);
  };

  const draft = {
    columns: board.columns.map(column => ({ ...column })),
    sources: board.sources.map(source => ({
      ...source,
      optionMap: { ...source.optionMap },
      cardFields: source.cardFields ? [...source.cardFields] : null,
    })),
    error: '',
  };
  for (const source of draft.sources) await loadFieldsFor(source.tableId);

  const columnOptions = (selected, placeholder) =>
    `<option value="">${placeholder || '未映射'}</option>` +
    draft.columns
      .map(column => `<option value="${escapeHtml(column.id)}"${column.id === selected ? ' selected' : ''}>${escapeHtml(column.name)}</option>`)
      .join('');

  const mappingRows = (source, groupField) => {
    if (!groupField) return '<div class="bh-cfg-hint">没选分栏列：这张表的卡片会全部落在「未分栏」里。</div>';
    let options = [];
    if (groupField.type === 'checkbox') {
      options = [{ value: 'true', label: '已勾选' }, { value: 'false', label: '未勾选' }];
    } else {
      options = fieldOptionsList(groupField).map(option => ({
        value: String(option.value ?? ''),
        label: String(option.label ?? option.value ?? ''),
      }));
    }
    options = options.filter(option => option.value !== '');
    if (!options.length) {
      return '<div class="bh-cfg-hint">这个分栏列还没有选项；拖卡片到某一列时会自动给它加一个选项。</div>';
    }
    const index = draft.sources.indexOf(source);
    return `<div class="bh-cfg-map">${options
      .map(option => {
        const current = source.optionMap?.[option.value] || '';
        return `<div class="bh-cfg-maprow">
          <span class="bh-cfg-opt" title="${escapeHtml(option.label)}">${escapeHtml(option.label)}</span>
          <span class="bh-cfg-arrow">→</span>
          <select class="sh-select bh-cfg-colsel" data-src-opt="${index}" data-opt="${escapeHtml(option.value)}">${columnOptions(current)}</select>
        </div>`;
      })
      .join('')}</div>`;
  };

  const sourceHtml = (source, index) => {
    const tableId = String(source.tableId || '');
    const fields = fieldCache.get(tableId) || [];
    const groupField = fieldByKey(fields, source.groupField);
    const used = new Set(draft.sources.filter((item, i) => i !== index).map(item => String(item.tableId)));
    const tableOptions = tables
      .map(
        table =>
          `<option value="${escapeHtml(String(table.id))}"${String(table.id) === tableId ? ' selected' : ''}${used.has(String(table.id)) ? ' disabled' : ''}>${escapeHtml(table.name)}${table.kind === TABLE_KIND_PRESET ? '（基础表）' : ''}</option>`
      )
      .join('');
    const titleOptions = fields
      .map(field => `<option value="${escapeHtml(field.key)}"${field.key === source.titleField ? ' selected' : ''}>${escapeHtml(field.label || field.key)}</option>`)
      .join('');
    const groupCandidates = fields.filter(field => ['select', 'multi_select', 'checkbox'].includes(field.type));
    const groupOptions =
      `<option value=""${source.groupField ? '' : ' selected'}>不分栏</option>` +
      groupCandidates
        .map(field => `<option value="${escapeHtml(field.key)}"${field.key === source.groupField ? ' selected' : ''}>${escapeHtml(field.label || field.key)}</option>`)
        .join('');
    const chipFields = fields.filter(field => field.key !== source.titleField && field.key !== source.groupField && field.type !== 'attachment' && field.type !== 'note');
    const picked = new Set(source.cardFields || []);
    const chips = chipFields.length
      ? chipFields
          .map(
            field => `<label class="bh-cfg-check"><input type="checkbox" data-src-chip="${index}" data-field="${escapeHtml(field.key)}"${picked.has(field.key) ? ' checked' : ''} /><span>${escapeHtml(field.label || field.key)}</span></label>`
          )
          .join('')
      : '<span class="bh-cfg-hint">没有可显示的属性</span>';
    return `<div class="bh-cfg-src" data-src-index="${index}">
      <div class="bh-cfg-src-head">
        <span class="bh-cfg-srcno">${index + 1}</span>
        <select class="sh-select" data-src-table="${index}" aria-label="来源表">${tableOptions}</select>
        <button type="button" class="bh-iconbtn" data-src-del="${index}" title="移除这张表" aria-label="移除这张表">×</button>
      </div>
      <div class="bh-cfg-grid">
        <label class="bh-cfg-field"><span>标题列</span><select class="sh-select" data-src-title="${index}">${
          titleOptions || '<option value="">（没有字段）</option>'
        }</select></label>
        <label class="bh-cfg-field"><span>分栏列</span><select class="sh-select" data-src-group="${index}">${
          groupOptions || '<option value="">不分栏</option>'
        }</select></label>
      </div>
      <div class="bh-cfg-field"><span>卡片上显示的属性（最多 3 个）</span><div class="bh-cfg-checks">${chips}</div></div>
      ${mappingRows(source, groupField)}
    </div>`;
  };

  const buildHtml = () => `<div class="sh-modal bh-cfg">
    ${draft.error ? `<div class="bh-cfg-error" role="alert">${escapeHtml(draft.error)}</div>` : ''}
    <section class="bh-cfg-sec">
      <h4 class="bh-cfg-h">接入的表</h4>
      <p class="bh-cfg-hint">每张表挑一个「分栏列」，再把它那几个选项对到看板的列上。同一个选项对应到哪列，拖卡片时就会把源表那一格改成对应的选项。</p>
      ${draft.sources.length ? draft.sources.map((source, index) => sourceHtml(source, index)).join('') : '<p class="bh-cfg-hint">还没接入表。</p>'}
      <button type="button" class="bh-btn" data-cfg-add-src>＋ 接入一张表</button>
    </section>
    <section class="bh-cfg-sec">
      <h4 class="bh-cfg-h">看板列</h4>
      ${draft.columns
        .map(
          (column, index) => `<div class="bh-cfg-colrow">
            <select class="sh-select bh-cfg-color" data-col-color="${index}" aria-label="列颜色">
              <option value=""${column.color ? '' : ' selected'}>无色</option>
              ${COLUMN_COLORS.map(item => `<option value="${item.value}"${item.value === column.color ? ' selected' : ''}>${item.label}</option>`).join('')}
            </select>
            <input class="sh-input" data-col-name="${index}" value="${escapeHtml(column.name)}" aria-label="列名" />
            <button type="button" class="bh-iconbtn" data-col-del="${index}" title="删除这一列" aria-label="删除这一列">×</button>
          </div>`
        )
        .join('')}
      <button type="button" class="bh-btn" data-cfg-add-col>＋ 加一列</button>
    </section>
  </div>`;

  window.showModal(
    '看板配置',
    '',
    bodyEl => {
      const paint = () => {
        bodyEl.innerHTML = buildHtml();
      };
      paint();

      // 模态弹窗的 body 元素是复用的：每次打开都挂新监听会叠加（第二次点一下加两张表）。
      // 用 AbortController 把上一次的监听整组解绑。
      bodyEl._bhCfgAbort?.abort();
      const abort = new AbortController();
      bodyEl._bhCfgAbort = abort;

      bodyEl.addEventListener('click', event => {
        const delSource = event.target.closest('[data-src-del]');
        if (delSource) {
          draft.sources.splice(Number(delSource.dataset.srcDel), 1);
          draft.error = '';
          paint();
          return;
        }
        if (event.target.closest('[data-cfg-add-src]')) {
          const used = new Set(draft.sources.map(item => String(item.tableId)));
          const next = tables.find(table => !used.has(String(table.id)));
          if (!next) {
            draft.error = '所有表都已经接入了';
            paint();
            return;
          }
          void (async () => {
            const fields = await loadFieldsFor(next.id);
            draft.sources.push(defaultSourceFor(next.id, fields, draft.columns));
            draft.error = '';
            paint();
          })();
          return;
        }
        const delCol = event.target.closest('[data-col-del]');
        if (delCol) {
          if (draft.columns.length <= 1) {
            draft.error = '至少留一列';
            paint();
            return;
          }
          const index = Number(delCol.dataset.colDel);
          const removed = draft.columns[index];
          draft.columns.splice(index, 1);
          for (const source of draft.sources) {
            for (const [key, columnId] of Object.entries(source.optionMap || {})) {
              if (columnId === removed?.id) delete source.optionMap[key];
            }
          }
          draft.error = '';
          paint();
          return;
        }
        if (event.target.closest('[data-cfg-add-col]')) {
          let id = `c_${Date.now().toString(36)}`;
          while (draft.columns.some(column => column.id === id)) id += 'x';
          draft.columns.push({ id, name: '新列', color: COLUMN_COLORS[draft.columns.length % COLUMN_COLORS.length].value });
          draft.error = '';
          paint();
        }
      }, { signal: abort.signal });

      bodyEl.addEventListener('change', event => {
        const el = event.target;
        if (el.matches?.('[data-src-table]')) {
          const index = Number(el.dataset.srcTable);
          const tableId = Number(el.value);
          if (!tableId) return;
          if (draft.sources.some((item, i) => i !== index && String(item.tableId) === String(tableId))) {
            draft.error = '这张表已经接入了';
            paint();
            return;
          }
          void (async () => {
            const fields = await loadFieldsFor(tableId);
            draft.sources[index] = defaultSourceFor(tableId, fields, draft.columns);
            draft.error = '';
            paint();
          })();
          return;
        }
        if (el.matches?.('[data-src-title]')) {
          const index = Number(el.dataset.srcTitle);
          draft.sources[index].titleField = el.value;
          paint();
          return;
        }
        if (el.matches?.('[data-src-group]')) {
          const index = Number(el.dataset.srcGroup);
          const source = draft.sources[index];
          source.groupField = el.value;
          const fields = fieldCache.get(String(source.tableId)) || [];
          source.optionMap = guessOptionMap(fieldByKey(fields, el.value), draft.columns);
          paint();
          return;
        }
        if (el.matches?.('[data-src-opt]')) {
          const index = Number(el.dataset.srcOpt);
          const source = draft.sources[index];
          const key = el.dataset.opt;
          if (!key) return;
          if (el.value) source.optionMap[key] = el.value;
          else delete source.optionMap[key];
          return;
        }
        if (el.matches?.('[data-src-chip]')) {
          const index = Number(el.dataset.srcChip);
          const source = draft.sources[index];
          const fields = fieldCache.get(String(source.tableId)) || [];
          const picked = new Set(
            [...bodyEl.querySelectorAll(`[data-src-chip="${index}"]:checked`)].map(input => input.dataset.field)
          );
          // 按字段顺序存，显示时才是稳定的
          source.cardFields = fields.map(field => field.key).filter(key => picked.has(key));
          return;
        }
        if (el.matches?.('[data-col-color]')) {
          draft.columns[Number(el.dataset.colColor)].color = el.value;
        }
      }, { signal: abort.signal });

      bodyEl.addEventListener('input', event => {
        const el = event.target;
        if (!el.matches?.('[data-col-name]')) return;
        // 只记草稿，不重画 —— 每敲一个字重画一次会把输入框和光标一起换掉
        draft.columns[Number(el.dataset.colName)].name = el.value;
      }, { signal: abort.signal });
    },
    async bodyEl => {
      // 校验 / 写库失败要把错误**画出来**：以前只写 draft.error 就 return false，
      // 弹窗不关但错误提示不重画，用户点保存只觉得没反应。
      const fail = message => {
        draft.error = message;
        if (bodyEl) bodyEl.innerHTML = buildHtml();
        return false;
      };
      const names = draft.columns.map(column => String(column.name || '').trim());
      if (!draft.columns.length) return fail('至少留一列');
      if (names.some(name => !name)) return fail('列名不能为空');
      if (new Set(draft.columns.map(column => column.id)).size !== draft.columns.length) {
        return fail('列 id 重复了，删掉一列再加');
      }
      if (draft.sources.some(source => !source.tableId)) return fail('有一张接入的表还没选');
      const ids = draft.sources.map(source => String(source.tableId));
      if (new Set(ids).size !== ids.length) return fail('同一张表只能接入一次');
      const prevColumns = board.columns;
      const prevSources = board.sources;
      board.columns = draft.columns.map((column, index) => ({
        id: column.id,
        name: names[index],
        color: /^#[0-9a-f]{3,8}$/i.test(String(column.color || '')) ? column.color : '',
      }));
      const validColumns = new Set(board.columns.map(column => column.id));
      board.sources = draft.sources.map(source => {
        const optionMap = {};
        for (const [key, columnId] of Object.entries(source.optionMap || {})) {
          if (validColumns.has(columnId)) optionMap[key] = columnId;
        }
        return {
          tableId: Number(source.tableId),
          titleField: source.titleField || '',
          groupField: source.groupField || '',
          cardFields: Array.isArray(source.cardFields) ? source.cardFields.slice(0, 3) : null,
          optionMap,
        };
      });
      try {
        await saveBoards();
      } catch (error) {
        // 写库失败必须把内存里的配置退回旧值：否则用户关掉弹窗后
        // 看板已经在用一份没保存的映射，下一次拖拽还会把它写进库。
        board.columns = prevColumns;
        board.sources = prevSources;
        return fail(`保存失败：${error?.message || error}`);
      }
      await renderActiveBoard();
      return true;
    },
    { btnText: '保存' }
  );
}

// ---------------------------------------------------------------
// 绑定（整页只绑一次）
// ---------------------------------------------------------------

let hubBound = false;

function bindHubOnce() {
  if (hubBound) return;
  hubBound = true;

  document.getElementById('bh-lib-new')?.addEventListener('click', () => {
    void createBoardFlow();
  });

  const listEl = document.getElementById('bh-lib-list');
  listEl?.addEventListener('click', event => {
    const more = event.target.closest('.lib-more');
    if (more) {
      event.stopPropagation();
      openLibMenu(more, state.boards.find(board => board.id === more.dataset.more));
      return;
    }
    const row = event.target.closest('.lib-row');
    if (row) void openBoard(row.dataset.board);
  });
  listEl?.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const row = event.target.closest('.lib-row');
    if (!row || event.target !== row) return;
    event.preventDefault();
    void openBoard(row.dataset.board);
  });
}

/** 进入「看板」页时调用：每次都先回列表（看板多了直接落到某块上等于替用户做决定）。 */
export async function initBoardHub() {
  bindHubOnce();
  await loadBoards();
  // 上一次的详情页状态作废：数据可能已经被别的页面改过
  backToLibrary();
}

/** 关闭看板页时（或测试）清掉瞬态——目前没有需要落盘的草稿。 */
export function flushBoardHub() {
  clearTimeout(refreshTimer);
  closePop();
  // 弹窗里的监听别留在复用节点上
  try { document.getElementById('global-modal-body')?._bhCfgAbort?.abort(); } catch (error) { /* 忽略 */ }
}
