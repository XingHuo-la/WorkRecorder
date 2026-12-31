// 卡片（记录详情）里的键盘导航。
//
// 目标：在卡片里编辑的手感要和表格一样 —— 方向键走格、Enter/F2 进编辑、
// 直接敲字覆盖、Delete 清空、Esc 退出、Tab 下一格。以前卡片只能「一格格点」，
// 一个 11 字段的记录要改三处就得点三次鼠标 + 三次回车。
//
// 实现取巧的地方：**不重算栅格**。卡片是「分组 × 1–3 列 + 每块可跨列」，
// 自己再算一遍列宽/换行迟早和 CSS 对不上。这里直接按几何位置分组：
// 同一个 offsetTop（±2px）的格子算一行。跨列、换行、分组切换全都自动正确。

const ROW_TOLERANCE = 3;

/** 卡片里所有可编辑的格子（按 DOM 顺序 = 阅读顺序），跳过折叠分组与隐藏块 */
export function cardCells(root) {
  if (!root?.querySelectorAll) return [];
  return [...root.querySelectorAll('.rd-sec:not(.is-collapsed) .rd-fld-cell')]
    .filter(cell => {
      const block = cell.closest('.rd-fld');
      if (!block) return false;
      if (block.hidden || block.style.display === 'none') return false;
      // 附件格点击走的是「加附件」菜单，仍然可以聚焦、可以 Delete
      return true;
    });
}

/** 按视觉行分组：[{ top, cells: [el, ...] }, ...] */
export function groupRows(cells) {
  const rows = [];
  for (const cell of cells) {
    const rect = cell.getBoundingClientRect();
    const top = Math.round(rect.top);
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.top - top) <= ROW_TOLERANCE) last.cells.push(cell);
    else rows.push({ top, cells: [cell] });
  }
  return rows;
}

function locate(rows, el) {
  for (let r = 0; r < rows.length; r += 1) {
    const c = rows[r].cells.indexOf(el);
    if (c >= 0) return { row: r, col: c };
  }
  return null;
}

/** 同一行里，找水平方向离 x 最近的格子（跨行时用） */
function nearestInRow(row, targetMid) {
  let best = 0;
  let bestGap = Infinity;
  row.cells.forEach((cell, index) => {
    const rect = cell.getBoundingClientRect();
    const gap = Math.abs(rect.left + rect.width / 2 - targetMid);
    if (gap < bestGap) { best = index; bestGap = gap; }
  });
  return best;
}

/**
 * 算出「下一个焦点格」。
 * @param {{cells: HTMLElement[], rows: ReturnType<typeof groupRows>}} map
 * @param {HTMLElement|null} current 当前格（null = 还没选，落第一格）
 * @param {'left'|'right'|'up'|'down'|'next'|'prev'} intent
 * @returns {HTMLElement|null}
 */
export function resolveFocus(map, current, intent) {
  const { rows } = map;
  const total = rows.reduce((sum, row) => sum + row.cells.length, 0);
  if (!total) return null;
  if (!current) return rows[0].cells[0];
  const at = locate(rows, current);
  if (!at) return rows[0].cells[0];
  const row = rows[at.row];

  if (intent === 'left') {
    if (at.col > 0) return row.cells[at.col - 1];
    const prevRow = rows[at.row - 1];
    return prevRow ? prevRow.cells[prevRow.cells.length - 1] : current;
  }
  if (intent === 'right') {
    if (at.col < row.cells.length - 1) return row.cells[at.col + 1];
    const nextRow = rows[at.row + 1];
    return nextRow ? nextRow.cells[0] : current;
  }
  if (intent === 'next') {
    if (at.col < row.cells.length - 1) return row.cells[at.col + 1];
    const nextRow = rows[at.row + 1];
    return nextRow ? nextRow.cells[0] : rows[0].cells[0]; // 末尾绕回第一格（Excel 的 Tab 语义）
  }
  if (intent === 'prev') {
    if (at.col > 0) return row.cells[at.col - 1];
    const prevRow = rows[at.row - 1];
    return prevRow ? prevRow.cells[prevRow.cells.length - 1] : rows[rows.length - 1].cells.at(-1);
  }
  if (intent === 'up') {
    const prevRow = rows[at.row - 1];
    if (!prevRow) return current;
    return prevRow.cells[nearestInRow(prevRow, midOf(current))];
  }
  if (intent === 'down') {
    const nextRow = rows[at.row + 1];
    if (!nextRow) return current;
    return nextRow.cells[nearestInRow(nextRow, midOf(current))];
  }
  return current;
}

function midOf(el) {
  const rect = el.getBoundingClientRect();
  return rect.left + rect.width / 2;
}

/** 给一格挂上 roving tabindex（卡片整体是 tabindex=-1，Tab 键只停一格） */
function setRoving(cells, active) {
  for (const cell of cells) {
    if (cell === active) cell.setAttribute('tabindex', '0');
    else cell.setAttribute('tabindex', '-1');
  }
}

const NAV_KEYS = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  Tab: 'next',
};

/**
 * 绑定键盘。返回解绑函数。
 * @param {HTMLElement} root 卡片容器（.rd-fields-grid）
 * @param {{onEdit:(cell:HTMLElement, opts:{char?:string})=>void, onClear:(cell:HTMLElement)=>void}} handlers
 */
export function bindCardKeys(root, handlers = {}) {
  if (!root) return () => {};
  let current = null;

  const refresh = () => {
    const cells = cardCells(root);
    if (current && !cells.includes(current)) current = null;
    setRoving(cells, current);
    return cells;
  };

  const onFocusIn = event => {
    const cell = event.target.closest?.('.rd-fld-cell');
    if (!cell || !root.contains(cell)) return;
    current = cell;
    setRoving(cardCells(root), current);
  };

  const onKeyDown = event => {
    // 编辑态（输入框 / 下拉 / 日期面板）里一律让行：那是编辑器自己的键盘
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"], .ft-dropdown, .sh-dp')) return;
    if (event.defaultPrevented) return;
    // 输入法组合中：方向键是在选字，不是走格
    if (event.isComposing || event.keyCode === 229) return;

    const cell = event.target.closest?.('.rd-fld-cell');
    if (!cell || !root.contains(cell)) return;
    current = cell;

    const mod = event.ctrlKey || event.metaKey;
    const cells = cardCells(root);
    const map = { cells, rows: groupRows(cells) };

    if (mod) return; // Ctrl+C/V/Z 交给宿主的全局处理，这里不拦

    const nav = NAV_KEYS[event.key];
    if (nav) {
      const next = resolveFocus(map, current, nav === 'next' && event.shiftKey ? 'prev' : nav);
      if (next) {
        event.preventDefault();
        current = next;
        setRoving(cells, next);
        next.focus({ preventScroll: false });
        next.scrollIntoView({ block: 'nearest' });
      }
      return;
    }

    if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault();
      handlers.onEdit?.(cell, {});
      return;
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      handlers.onClear?.(cell);
      return;
    }

    if (event.key === 'Escape') {
      cell.blur();
      current = null;
      setRoving(cells, null);
      return;
    }

    // 可打印字符 → 进编辑并覆盖（和表格的「直接敲字」一致）
    if (event.key && event.key.length === 1 && !event.altKey) {
      event.preventDefault();
      handlers.onEdit?.(cell, { char: event.key });
    }
  };

  root.addEventListener('focusin', onFocusIn);
  root.addEventListener('keydown', onKeyDown);
  refresh();

  return () => {
    root.removeEventListener('focusin', onFocusIn);
    root.removeEventListener('keydown', onKeyDown);
  };
}
