// cardKeys.js 的断言脚本。
//
// 纯几何逻辑，不需要浏览器：给假节点塞一个 getBoundingClientRect 就够了。
// 这里钉住的是「卡片里按方向键会跳去哪」—— 错一格用户就要多点一次鼠标，
// 而且这种错在截图里完全看不出来。

import { groupRows, resolveFocus } from '../src/cardKeys.js';

let pass = 0;
let fail = 0;

function ok(name, condition, detail = '') {
  if (condition) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
}

function eq(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  ok(name, a === e, `期望 ${e}，实际 ${a}`);
}

/** 造一个假格子：只要 top / left / width，resolveFocus 就够用了 */
function cell(name, top, left, width) {
  return { name, getBoundingClientRect: () => ({ top, left, width, height: 24 }) };
}

const A = cell('A', 0, 0, 90);
const B = cell('B', 0, 100, 90);
const C = cell('C', 0, 200, 90);
const D = cell('D', 40, 0, 190);
const E = cell('E', 40, 200, 190);
const F = cell('F', 80, 0, 90);
const G = cell('G', 80, 100, 90);

const map = { rows: groupRows([A, B, C, D, E, F, G]) };
const at = el => (el ? el.name : null);

// ---------- 1. 按视觉行分组 ----------
console.log('\n[1] 按视觉行分组');
{
  eq('三行', map.rows.length, 3);
  eq('第一行三格', map.rows[0].cells.map(c => c.name), ['A', 'B', 'C']);
  eq('第二行两格（跨列后的 1/2 布局）', map.rows[1].cells.map(c => c.name), ['D', 'E']);
  eq('第三行两格', map.rows[2].cells.map(c => c.name), ['F', 'G']);
  // ±3px 的抖动要吃掉：flex 里 40.4 / 40 会算成两行
  const near = groupRows([cell('X', 40, 0, 90), cell('Y', 42, 100, 90)]);
  eq('同行 2px 误差算一行', near.length, 1);
  const far = groupRows([cell('X', 40, 0, 90), cell('Y', 48, 100, 90)]);
  eq('差 8px 算两行', far.length, 2);
}

// ---------- 2. 左右 ----------
console.log('\n[2] 左右');
{
  eq('A → 右 = B', at(resolveFocus(map, A, 'right')), 'B');
  eq('C → 右（行末）跨到下一行首 = D', at(resolveFocus(map, C, 'right')), 'D');
  eq('B → 左 = A', at(resolveFocus(map, B, 'left')), 'A');
  eq('D → 左（行首）回到上一行末 = C', at(resolveFocus(map, D, 'left')), 'C');
  eq('最后一格 → 右不动', at(resolveFocus(map, G, 'right')), 'G');
  eq('第一格 → 左不动', at(resolveFocus(map, A, 'left')), 'A');
}

// ---------- 3. 上下（按水平中心就近落） ----------
console.log('\n[3] 上下');
{
  eq('B → 下 = D（中心 145 距 D 的 95 比 E 的 295 近）', at(resolveFocus(map, B, 'down')), 'D');
  eq('C → 下 = E', at(resolveFocus(map, C, 'down')), 'E');
  eq('D → 上 = A', at(resolveFocus(map, D, 'up')), 'A');
  eq('E → 上 = C', at(resolveFocus(map, E, 'up')), 'C');
  eq('第一行 → 上不动', at(resolveFocus(map, A, 'up')), 'A');
  eq('最后一行 → 下不动', at(resolveFocus(map, F, 'down')), 'F');
  eq('F → 上 = D（同列优先）', at(resolveFocus(map, F, 'up')), 'D');
}

// ---------- 4. Tab / Shift+Tab ----------
console.log('\n[4] Tab / Shift+Tab');
{
  eq('Tab 走到下一格', at(resolveFocus(map, A, 'next')), 'B');
  eq('行末 Tab 换行首', at(resolveFocus(map, C, 'next')), 'D');
  eq('最后一格 Tab 绕回第一格', at(resolveFocus(map, G, 'next')), 'A');
  eq('Shift+Tab 回上一格', at(resolveFocus(map, B, 'prev')), 'A');
  eq('行首 Shift+Tab 回上一行末', at(resolveFocus(map, D, 'prev')), 'C');
  eq('第一格 Shift+Tab 绕到最后一格', at(resolveFocus(map, A, 'prev')), 'G');
}

// ---------- 5. 边界 ----------
console.log('\n[5] 边界');
{
  eq('没有当前格 → 落第一格', at(resolveFocus(map, null, 'down')), 'A');
  eq('当前格不在表里 → 落第一格', at(resolveFocus(map, cell('Z', 999, 0, 10), 'down')), 'A');
  eq('空表 → null', resolveFocus({ rows: [] }, null, 'down'), null);
}

console.log(`\n结果：${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
