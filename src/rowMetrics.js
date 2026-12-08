// 自动行高的测量与封顶（2026-12-08 五修）。
//
// 「自动行高」的语义是「这一行所有单元格的内容都看得全，行随内容长」。
// 但没有上限的自动 = 失控：一条长描述、一张竖版截图就能把一行顶到一两千像素，
// 一屏只剩半行（Sir 的原话是「不能让行高无限膨胀」）。
// 所以：行高 = min(这一行最高的单元格内容, 上限)；超过上限的格子按上限裁剪，
// 末尾出省略号，双击进编辑态看全文。
//
// 为什么还要「量一遍」而不是只靠 table 的自动布局：图片是异步解码的，
// 行高在图片量到之前只有文字那么高，之后要靠重排补 —— 这条链上任何一处
// （td 的 height:100%、附件组的 overflow:hidden、flex 的 align-items:center）
// 都可能把格子钉在旧高度上，于是图片只露一截。所以这里按内容算一次
// min-height 兜底：只补不缩，量到多少写多少。
//
// 这个模块不 import 任何东西：设置值由启动时灌进来（main.js / settings.js），
// 这样探针页可以直接复用同一套测量代码，不用把 Tauri 那套 mock 起来。

export const AUTO_ROW_MAX_DEFAULT = 600;
// 设置页允许的范围（px）。低于 120 连三行字都放不下，高于 2000 就等于不限。
export const AUTO_ROW_MAX_MIN = 120;
export const AUTO_ROW_MAX_MAX = 2000;

let currentMax = AUTO_ROW_MAX_DEFAULT;

/** 当前生效的上限（px）。0 = 不限。 */
export function getAutoRowMax() {
  return currentMax;
}

/** 改上限并落地（0 = 不限）。返回真正生效的值。 */
export function setAutoRowMax(px) {
  const raw = Number(px);
  currentMax = Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : AUTO_ROW_MAX_DEFAULT;
  applyAutoRowMax();
  return currentMax;
}

/**
 * 把上限落到 CSS 变量 `--sh-auto-max` 上 —— 裁剪格的 max-height 直接用它，
 * 这样改设置不用重画表格，浏览器自己重排。
 */
export function applyAutoRowMax() {
  const px = currentMax;
  document.documentElement.style.setProperty('--sh-auto-max', px > 0 ? `${px}px` : 'none');
  // 图片自己的高度上限：本来写死 220，但行上限设得比 220 还小时（比如 120），
  // 图会被格子裁掉一块 —— 跟着行上限一起收，保证「整张图看得见」。
  document.documentElement.style.setProperty('--sh-auto-img-max', px > 0 ? `${Math.min(220, px)}px` : '220px');
  // 表格页听完会重新量一次行高（见 sheetPage 里的 wr:auto-row-max 监听）
  window.dispatchEvent(new CustomEvent('wr:auto-row-max', { detail: { px } }));
  return px;
}

/** 设置页文案：「最多 600 px」/「不限」 */
export function describeAutoRowMax(px = currentMax) {
  return px > 0 ? `最多 ${px} px` : '不限';
}

// ==========================================
// 测量
// ==========================================

// 一个格子「需要多高」才能把内容（文字 + 图片）全显示出来。
// 上下内边距只跟「列 / 是否换行」有关，跟行无关 —— 缓存一份，
// 否则 500 行 × 10 列的表格里每次重排都要读 5000 次 computed style。
const padCache = new Map();

function cellPaddingY(cell) {
  // 键里必须带「有没有图」：带图的格子上下 4px、普通格子 0、换行列 9px ——
  // 同一列里空格子与带图格子混排，只按列名缓存会把 0 用到处处都是
  // （实测过：行高差 8px，选中框还是小方块）。
  const key = `${cell.dataset.key || ''}|${cell.classList.contains('is-wrap') ? 'w' : 'n'}|${
    cell.querySelector('img.ft-att-thumb') ? 'img' : '-'
  }`;
  const hit = padCache.get(key);
  if (hit !== undefined) return hit;
  const cs = getComputedStyle(cell);
  const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  padCache.set(key, pad);
  return pad;
}

export function cellContentHeight(cell) {
  let inner = 0;
  // 裁剪态下 cell.scrollHeight 只有可见高度，正文自己的 scrollHeight 才是全文高度 ——
  // 用它当「需要多高」，裁没裁过都不影响，测量稳定、不会来回抖。
  cell.querySelectorAll('.ft-text').forEach(el => {
    if (el.scrollHeight > inner) inner = el.scrollHeight;
  });
  cell.querySelectorAll('img.ft-att-thumb:not(.is-folded)').forEach(img => {
    const h = img.getBoundingClientRect().height;
    if (h > inner) inner = h;
  });
  const own = inner + cellPaddingY(cell);
  // cell.scrollHeight 兜住「不是 .ft-text 又不是图片」的内容（笔记胶囊、文件胶囊……），
  // 但它会被我们自己写的 min-height 撑大 —— 只有超出已写入值时才当成内容高度，
  // 否则量到的永远是上一轮的铺满高度，行就再也缩不回去。
  const applied = parseFloat(cell.style.minHeight) || 0;
  const raw = cell.scrollHeight;
  const honest = raw > applied + 1 ? raw : 0;
  return Math.max(42, own, honest);
}

/**
 * 量一遍自动行：这一行最高需要多少，就把**每个**格子都铺到那个高度；
 * 超过上限的格子打 .is-capped 出省略号。
 *
 * 为什么每格都铺到行高，而不是只写「自己的内容高度」：
 * 格子只长到内容高度时，它比行矮一截 —— 选中框（.sh-cell.is-active 的 inset 阴影）
 * 就缩成格子里的小方块（2026-12-08 Sir 报的就是这个）。铺满之后整格高亮。
 *
 * 设定值行（tr 带内联 height）一律跳过 —— 那是另一套裁剪逻辑（sheetPage#syncClamps）。
 *
 * root 可以是整张表、一行、甚至一个格子（只有那一行会被重量）——
 * 图片是一张张 load 的，每张都全表重排会卡。
 */
export function syncAutoRows(root) {
  const scope = root || document;
  if (!scope?.querySelectorAll && !scope?.matches) return;
  const rows = new Set();
  if (scope.matches?.('.sh-row')) rows.add(scope);
  const owner = scope.closest?.('.sh-row');
  if (owner) rows.add(owner);
  scope.querySelectorAll?.('.sh-row').forEach(tr => rows.add(tr));
  const cap = currentMax; // 0 = 不限
  rows.forEach(tr => {
    if (tr.getAttribute('style')) return; // 设定值行
    if (tr.classList.contains('is-live-height')) return; // 编辑中：让编辑器自己长
    // 编辑中的格子量到的是编辑器自己的高度（会成环），这一轮不参与
    const cells = [...tr.querySelectorAll('.sh-cell')].filter(cell => !cell.classList.contains('ft-cell-editing'));
    if (!cells.length) return;
    const needs = cells.map(cellContentHeight);
    const rowNeed = Math.max(...needs);
    const fill = cap > 0 ? Math.min(rowNeed, cap) : rowNeed;
    cells.forEach((cell, index) => {
      // min-height 必须带 important：v5 给自动行的换行格写过 42px !important，
      // 不带 important 的内联值压不过它。
      if (Math.abs((parseFloat(cell.style.minHeight) || 0) - fill) > 1) {
        cell.style.setProperty('min-height', `${fill}px`, 'important');
      }
      const overCap = cap > 0 && needs[index] > cap + 1;
      if (overCap) {
        if (!cell.classList.contains('is-capped')) cell.classList.add('is-capped');
        // 上下内边距 18（9+9），一行 21.6（line-height 1.6 × 13.5）——与 syncClamps 同口径
        const lines = Math.max(1, Math.floor((cap - 18) / 21.6));
        if (Number(cell.style.getPropertyValue('--clamp')) !== lines) {
          cell.style.setProperty('--clamp', String(lines));
        }
      } else if (cell.classList.contains('is-capped')) {
        cell.classList.remove('is-capped');
        cell.style.removeProperty('--clamp');
      }
    });
  });
}
