// sheetTable.js 的列宽模型断言（2026-12-07 从「权重百分比」改成「固定像素」）。
//
// 这一层钉死的是三件事，任何一件错了都是用户能直接看到的：
//   ① 字段列的 col 必须是像素，不能退回百分比（退回 = 拖窄一列，别的列变宽）；
//   ② ＋列必须**不带宽度**（它靠表格 width:100% 吃剩余空间；一旦写了 px 就不吸水了）；
//   ③ min-width 必须等于 各列之和 + 行号 + ＋列，否则列多时会压扁而不是横向滚动。

import {
  buildColgroup,
  tableWidth,
  fieldWidth,
  visibleOf,
  lockWidthsToPx,
  INDEX_WIDTH,
  ADD_COL_WIDTH,
  MIN_COL_WIDTH,
} from '../src/sheetTable.js';

let pass = 0;
let fail = 0;

function ok(name, condition, detail = '') {
  if (condition) {
    pass += 1;
    return;
  }
  fail += 1;
  console.log(`FAIL  ${name}${detail ? `\n      ${detail}` : ''}`);
}

function eq(name, actual, expected) {
  ok(name, actual === expected, `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}

const field = (key, width, extra = {}) => ({ id: key, key, label: key, type: 'text', width, visible: 1, ...extra });

// ---- fieldWidth：像素语义 + 下限保护 ----
eq('宽度按原值取整', fieldWidth(field('a', 190.4)), 190);
eq('没设宽度用默认 160', fieldWidth(field('a', null)), 160);
eq('宽度 0 不当作 0', fieldWidth(field('a', 0)), 160);
eq('低于下限抬到 64', fieldWidth(field('a', 20)), MIN_COL_WIDTH);
eq('字符串宽度也能读', fieldWidth(field('a', '260')), 260);

// ---- tableWidth：硬下限 = 各列 + 行号 + ＋列 ----
const three = [field('a', 190), field('b', 260), field('c', 300)];
eq('三列最小总宽', tableWidth(three), 190 + 260 + 300 + INDEX_WIDTH + ADD_COL_WIDTH);
eq('隐藏列不计入', tableWidth([...three, field('d', 500, { visible: 0 })]), tableWidth(three));
eq('空表只留行号 + ＋列', tableWidth([]), INDEX_WIDTH + ADD_COL_WIDTH);

// ---- buildColgroup：像素 + 不带百分号 + ＋列无宽度 ----
const html = buildColgroup(three);
const colStyles = [...html.matchAll(/<col style="width:([^"]+)"/g)].map(match => match[1]);
eq('行号列固定 52px', colStyles[0], `${INDEX_WIDTH}px`);
eq('字段列是像素', colStyles.slice(1).join(','), '190px,260px,300px');
ok('不再出现百分比', !html.includes('%'), html);
ok('＋列不带宽度（靠剩余空间补位）', /<col class="sh-col-add" \/>/.test(html), html);
ok('＋列标签在最后', html.trimEnd().endsWith('<col class="sh-col-add" /></colgroup>'), html);

// ---- 少列时：各列之和 + 96 才是 min-width；容器更宽的部分由 ＋列吃 ----
const two = [field('a', 260), field('b', 300)];
const twoMin = tableWidth(two);
eq('两列最小总宽', twoMin, 260 + 300 + 96);
ok('两列 sum 小于三列 sum', twoMin < tableWidth(three));
ok('min-width 不是「列数 × 130」那种经验值', twoMin !== 2 * 130 + 96);

// ---- visibleOf 是唯一过滤口径 ----
eq('visible 缺省算可见', visibleOf([field('a', 100), field('b', 100, { visible: undefined })]).length, 2);
eq('visible=0 过滤掉', visibleOf([field('a', 100, { visible: 0 })]).length, 0);

// ---- lockWidthsToPx：老表的权重 → 像素，必须「Σpx 正好等于可用宽」----
const sum = list => list.reduce((acc, px) => acc + px, 0);
eq('Σpx = 可用宽（不留假滚动条）', sum(lockWidthsToPx([190, 260, 300], 904)), 904);
eq('Σpx = 可用宽（除不尽的例子）', sum(lockWidthsToPx([111, 170, 159, 128], 1001)), 1001);
ok('按权重比例折算', (() => {
  const px = lockWidthsToPx([100, 200, 300], 600);
  // 600 的一半给 300 那列；允许最后一列吃 1px 修正
  return Math.abs(px[2] - 300) <= 1 && px[0] < px[1] && px[1] < px[2];
})(), JSON.stringify(lockWidthsToPx([100, 200, 300], 600)));
ok('单列占满可用宽', (() => {
  const px = lockWidthsToPx([260], 900);
  return px.length === 1 && px[0] === 900;
})(), JSON.stringify(lockWidthsToPx([260], 900)));
ok('可用宽极窄时不低于下限', lockWidthsToPx([190, 260, 300], 100).every(px => px >= MIN_COL_WIDTH),
  JSON.stringify(lockWidthsToPx([190, 260, 300], 100)));
eq('空列表不炸', lockWidthsToPx([], 900).length, 0);

console.log(`\nsheetTable 列宽: ${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
