// pendingEdits.js 的断言脚本。
//
// 钉住的是「保存按钮上的圆点凭什么是亮的」这件事：这个模块只回答「有没有改动没落库」，
// 一旦它答错，用户看到的就是「改一格再撤销，● 保存还挂着」——
// 以为没保存成功，其实库里本来就是那个值。这类错在截图里看不出来，只能靠断言。
//
// 纯逻辑，不需要浏览器。

import { createPendingEdits, valuesSignature } from '../src/pendingEdits.js';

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

const row = (id, values) => ({ id, values: { ...values } });
const hits = () => {
  const list = [];
  return { list, onChange: dirty => list.push(dirty) };
};

// ---------- 1. 签名 ----------
console.log('\n[1] 签名');
{
  eq('键序不影响签名', valuesSignature({ b: 1, a: 2 }), valuesSignature({ a: 2, b: 1 }));
  ok('少一个键就不同', valuesSignature({ a: 1 }) !== valuesSignature({ a: 1, b: '' }),
    '值为空也算一个键（「清空一格」本来就是一次改动）');
  eq('null 当空对象', valuesSignature(null), valuesSignature({}));
}

// ---------- 2. 改了→撤回原值 ----------
console.log('\n[2] 改回原样不算脏（本次 bug 的正题）');
{
  const seen = hits();
  const edits = createPendingEdits({ onChange: seen.onChange });
  const r = row(1, { name: '甲', note: 'x' });
  edits.reset([r]);

  ok('刚读进来是干净的', !edits.dirty);
  r.values.name = '甲乙';
  eq('改一格 → 脏', edits.write(r), true);
  eq('草稿里有一行', edits.size, 1);

  // 撤销：值变回去，回放再走一遍 writeRow
  r.values.name = '甲';
  eq('改回原值 → 不算脏', edits.write(r), false);
  eq('草稿被划掉', edits.size, 0);
  ok('状态回到干净', !edits.dirty);
  // reset 自己也会发一次（读表之后状态条回到「已保存」，本来就是对的）
  eq('onChange 记到了 true/false 翻转', seen.list, [false, true, false]);
}

// ---------- 3. 保存之后再改再撤 ----------
console.log('\n[3] 保存之后改再撤回去');
{
  const edits = createPendingEdits();
  const r = row(2, { name: '甲' });
  edits.reset([r]);

  r.values.name = '乙';
  edits.write(r);
  const saved = edits.signatures();
  edits.settle(saved);
  ok('落库后干净', !edits.dirty);
  eq('基线已推进', edits.baselineOf(2), valuesSignature({ name: '乙' }));

  r.values.name = '丙';
  edits.write(r);
  ok('基于新基线再改 → 又脏', edits.dirty);
  r.values.name = '乙';
  edits.write(r);
  ok('撤回新基线 → 干净（不是回到最早那份）', !edits.dirty);
}

// ---------- 4. 基线只记一次 ----------
console.log('\n[4] markBaseline 已在册不覆盖');
{
  const edits = createPendingEdits();
  const r = row(3, { name: '原始' });
  edits.markBaseline(r);
  r.values.name = '改过';
  edits.markBaseline(r); // 第二次必须无效
  eq('基线还是最原始那份', edits.baselineOf(3), valuesSignature({ name: '原始' }));
  edits.write(r);
  ok('值是改过态 → 脏', edits.dirty);
  r.values.name = '原始';
  edits.write(r);
  ok('回到最原始 → 干净', !edits.dirty);
}

// ---------- 5. 保存途中又改同一行 ----------
console.log('\n[5] 落库那几百毫秒里还在敲');
{
  const edits = createPendingEdits();
  const r = row(4, { name: '甲' });
  edits.reset([r]);

  r.values.name = '乙';
  edits.write(r);
  const saved = edits.signatures(); // 拍照：落库的是「乙」

  r.values.name = '丙'; // await 期间用户又敲了一个字
  edits.settle(saved);

  ok('新改动要留在草稿里', edits.dirty);
  eq('基线是拍下来的那份（乙）', edits.baselineOf(4), valuesSignature({ name: '乙' }));
  r.values.name = '乙';
  edits.write(r);
  ok('再改回乙 → 干净', !edits.dirty);
}

// ---------- 6. reset 重读 ----------
console.log('\n[6] 整份重读');
{
  const edits = createPendingEdits();
  const a = row(5, { name: '甲' });
  const b = row(6, { name: '丁' });
  edits.reset([a, b]);

  a.values.name = '乙'; // 改过且没落库
  edits.write(a);
  b.values.name = '丁'; // 写过但值没变
  edits.write(b);
  eq('只有 a 在草稿里', edits.size, 1);

  // 重读：库里 a 已经是「乙」（别人的窗口存的 / 自动刷过盘），b 还在
  const fresh = [row(5, { name: '乙' }), row(6, { name: '丁' })];
  edits.reset(fresh);
  ok('重读后值等于库里的草稿被划掉', !edits.dirty);

  fresh[1].values.name = '戊';
  edits.write(fresh[1]);
  ok('重读后再改 → 脏', edits.dirty);
  edits.reset(fresh); // 这次重读拿到的还是「戊」
  ok('重读把基线推到当前值 → 干净', !edits.dirty);
}

// ---------- 7. 不在表里的草稿 ----------
console.log('\n[7] 行被删掉 / 切表');
{
  const edits = createPendingEdits();
  edits.reset([row(7, { name: '甲' }), row(8, { name: '乙' })]);
  const gone = row(8, { name: '乙改' });
  edits.write(gone);
  edits.reset([row(7, { name: '甲' })]); // 8 被删了
  ok('不在表里的草稿也划掉（否则永远脏）', !edits.dirty);

  edits.write(gone);
  edits.clear();
  ok('clear 之后干净', !edits.dirty);
  eq('clear 连基线一起丢', edits.baselineOf(8), undefined);
}

// ---------- 8. 边界 ----------
console.log('\n[8] 边界');
{
  const edits = createPendingEdits();
  eq('没有 id 的行不记', edits.write(row(null, { a: 1 })), false);
  eq('没 id 也没崩', edits.size, 0);
  ok('写一行但没基线 → 当脏（宁可多提示一次）', edits.write(row(9, { a: 1 })));
  eq('没有 onChange 也能跑', edits.dirty, true);
}

// ---------- 9. 外部写入推进基线 ----------
console.log('\n[9] 外部写入（看板拖拽 / 卡片改标题）推进基线');
{
  const edits = createPendingEdits();
  const r = row(10, { name: '甲' });
  edits.reset([r]);

  // 外部改了 name 且已经落库（比如看板把这一格拖到别的列）
  r.values.name = '乙';
  edits.syncExternal(r);
  // 用户在本表改另一格再改回原值 → 应干净；基线没推的话会一直挂着未保存
  r.values.note = 'x';
  ok('改一格 → 脏', edits.write(r));
  delete r.values.note;
  ok('改回原值 → 干净（基线已包含外部写入）', !edits.write(r) && !edits.dirty);
  eq('外部写入后基线更新', edits.baselineOf(10), valuesSignature({ name: '乙' }));

  // 本表还有草稿时，外部写入不能把草稿当干净
  r.values.note = '草稿';
  edits.write(r);
  ok('有草稿 → 脏', edits.dirty);
  r.values.name = '丙';
  edits.syncExternal(r);
  ok('有草稿时 syncExternal 不划掉草稿', edits.dirty && edits.has(10));
}

console.log(`\n结果：${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
