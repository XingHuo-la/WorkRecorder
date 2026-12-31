// 卡片布局模型 + 渲染的断言。
// 这类 bug 不崩：只是「某一列悄悄不显示」或者「顺序反了」——所以逐条钉住。

import {
  defaultCardLayout,
  layoutFromLegacy,
  normalizeCardLayout,
  parseCardLayout,
  renderCardHtml,
  cardLayoutKey,
  pickNameKey,
  isEmptyValue,
  findBlock,
  CARD_SIZE_MIN,
  CARD_SIZE_MAX,
} from '../src/cardLayout.js';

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

const pick = (html, re) => (html.match(re) || [])[0] || '';
const count = (html, re) => (html.match(re) || []).length;

const field = (key, label, type = 'text', extra = {}) => ({ key, label, type, ...extra });

// 预置表那 7 列（和 dev 库一致）
const presetFields = [
  field('text', '内容', 'text'),
  field('tag', '主分类', 'select'),
  field('sub_tag', '标签', 'multi_select'),
  field('date', '时间', 'date'),
  field('attachments', '附件', 'attachment'),
  field('status', '状态', 'select'),
  field('detail', '说明', 'text'),
];

// ---- 1. 默认布局 ----

{
  const layout = defaultCardLayout(presetFields, { nameKey: 'text' });
  ok('默认布局有概要与详情两组', layout.sections.length === 2);
  ok('命名列进第一组且字号 20', findBlock(layout, 'text').block.size === 20);
  ok('命名列标签隐藏', findBlock(layout, 'text').block.labelMode === 'hidden');
  ok('短字段进概要', Boolean(findBlock(layout, 'status')) && findBlock(layout, 'status').section.title === '概要');
  ok('长字段进详情', findBlock(layout, 'detail').section.title === '详情');
  ok('标签在上方（默认）', findBlock(layout, 'tag').block.labelMode === 'above');
  ok('空值默认隐藏', layout.hideEmpty === true);
  ok('顶部标题默认显示', layout.hideHeaderTitle === false);
}

{
  // 4 个短字段 → 两列（2×2 不留豁口）；5 个以上 → 三列
  const five = [
    field('a', 'A'),
    field('b', 'B', 'select'), field('c', 'C', 'select'),
    field('d', 'D', 'date'), field('e', 'E', 'number'), field('f', 'F', 'checkbox'),
  ];
  ok('5 个短字段 → 三列', defaultCardLayout(five, { nameKey: 'a' }).sections[0].cols === 3);
  const four = [field('a', 'A'), field('b', 'B', 'select'), field('c', 'C', 'select'), field('d', 'D', 'date'), field('e', 'E', 'number')];
  ok('4 个短字段 → 两列', defaultCardLayout(four, { nameKey: 'a' }).sections[0].cols === 2);
}

// ---- 2. 旧配置迁移 ----

{
  const plain = [field('a', 'A'), field('b', 'B', 'select')];
  ok('没配过 → 不迁移', layoutFromLegacy(plain) === null);
}

{
  const legacy = [
    field('text', '内容', 'text', { options: JSON.stringify({ drawer: { size: 'sm', order: 1 } }) }),
    field('tag', '主分类', 'select', { options: JSON.stringify({ drawer: { size: 'lg', order: 0 } }) }),
    field('detail', '说明', 'text', { options: JSON.stringify({ drawer: { size: 'md', order: 6 } }) }),
    field('hidden_one', '藏起来', 'text', { options: JSON.stringify({ drawer: { hidden: true } }) }),
  ];
  const layout = layoutFromLegacy(legacy);
  ok('配过 → 迁移出布局', Boolean(layout));
  ok('lg 跨整行', findBlock(layout, 'tag').block.span === findBlock(layout, 'tag').section.cols);
  ok('lg 加粗 16px', findBlock(layout, 'tag').block.size === 16 && findBlock(layout, 'tag').block.bold === true);
  ok('长文本迁移后至少 14px', findBlock(layout, 'text').block.size === 14);
  ok('长文本进「详情」组', findBlock(layout, 'text').section.title === '详情');
  ok('hidden 保留为隐藏块', findBlock(layout, 'hidden_one').block.hidden === true);
  ok('order 生效（主分类排第一）', layout.sections[0].blocks[0].key === 'tag');
}

// ---- 3. 归一化 ----

{
  const raw = {
    v: 1,
    sections: [
      { id: 'a', title: '一', cols: 2, blocks: [
        { key: 'tag', span: 9, size: 999, labelMode: 'diagonal' },
        { key: 'ghost', span: 1, size: 13 },
        { key: 'tag', span: 1, size: 13 },
      ] },
    ],
  };
  const layout = normalizeCardLayout(raw, presetFields);
  const tag = findBlock(layout, 'tag').block;
  ok('span 夹到列数', tag.span === 2);
  ok('字号夹到上限', tag.size === CARD_SIZE_MAX);
  ok('非法标签位置回落 above', tag.labelMode === 'above');
  ok('不认识的 key 剔掉', !findBlock(layout, 'ghost'));
  ok('重复 key 只留第一次', count(JSON.stringify(layout), '"tag"') === 1);
  ok('漏掉的字段补进「其他」', Boolean(layout.sections.find(s => s.title === '其他')));
  const other = layout.sections.find(s => s.title === '其他');
  ok('其他组块数 = 剩余字段', other.blocks.length === presetFields.length - 1);
}

{
  const layout = normalizeCardLayout({ sections: [{ cols: 99, blocks: [] }] }, presetFields);
  ok('列数夹到 3', layout.sections[0].cols === 3);
  const total = layout.sections.reduce((sum, section) => sum + section.blocks.length, 0);
  ok('全空布局也把字段补回来', total === presetFields.length);
}

// ---- 4. 解析容错 ----

{
  ok('坏 JSON → 可用布局', parseCardLayout('{oops', presetFields).sections.length > 0);
  ok('空串 + 旧配置 → 迁移', parseCardLayout('', presetFields, { nameKey: 'text' }).sections.length > 0);
  ok('sections 不是数组 → 回退', parseCardLayout('{"sections":3}', presetFields).sections.length > 0);
}

// ---- 5. 存储键 ----

{
  ok('预置表默认键', cardLayoutKey('') === 'card_layout:preset');
  ok('自建表键', cardLayoutKey('sheet:7') === 'card_layout:sheet:7');
}

// ---- 6. 空值口径 ----

{
  ok('空串为空', isEmptyValue({ type: 'text' }, '') === true);
  ok('空格为空', isEmptyValue({ type: 'text' }, '   ') === true);
  ok('空数组为空', isEmptyValue({ type: 'attachment' }, []) === true);
  ok('有值为非空', isEmptyValue({ type: 'select' }, 'pending') === false);
  ok('未勾选不算空', isEmptyValue({ type: 'checkbox' }, false) === false);
  ok('命名列取第一个 text', pickNameKey(presetFields) === 'text');
}

// ---- 7. 渲染 ----

const row = {
  id: 12,
  values: {
    text: '修复新建分类后弹窗不消失',
    tag: '工作台开发',
    sub_tag: ['修复bug'],
    date: '2026-07-15 09:18:10',
    attachments: [],
    status: 'done',
    detail: '原因是事件监听没有在关闭时移除。',
  },
};

{
  const layout = defaultCardLayout(presetFields, { nameKey: 'text' });
  const html = renderCardHtml({ fields: presetFields, row, layout, nameKey: 'text', titleText: row.values.text });
  ok('默认视图不重复画命名列', !html.includes('data-fld="text"'));
  ok('短字段画了', html.includes('data-fld="tag"'));
  ok('空格子（附件）被隐藏', !html.includes('data-fld="attachments"'));
  ok('分组标题在', html.includes('rd-sec-title">概要'));
  ok('值单元格带 sh-cell + data-key', html.includes('class="sh-detail-cell sh-cell rd-fld-cell"') && html.includes('data-key="tag"'));
  ok('行 id 带上了', html.includes('data-row="12"'));
  ok('列数写进 CSS 变量', html.includes('--rd-cols:2'));
  ok('字号写进 CSS 变量', html.includes('--rd-fs:13px'));
}

{
  const layout = { ...defaultCardLayout(presetFields, { nameKey: 'text' }), hideHeaderTitle: true };
  const html = renderCardHtml({ fields: presetFields, row, layout, nameKey: 'text', titleText: row.values.text });
  ok('隐藏顶部标题后命名列进卡片', html.includes('data-fld="text"'));
  ok('命名列标签隐藏', /data-fld="text"[\s\S]{0,160}data-label="hidden"/.test(html));
}

{
  const layout = { ...defaultCardLayout(presetFields, { nameKey: 'text' }), hideEmpty: false };
  const html = renderCardHtml({ fields: presetFields, row, layout, nameKey: 'text', titleText: row.values.text });
  ok('关掉隐藏空值 → 空格子出现', html.includes('data-fld="attachments"'));
  ok('空格子带 is-empty', /class="rd-fld is-empty" data-fld="attachments"/.test(html));
  ok('空格子有占位文案', html.includes('点击添加附件'));
}

{
  // 全空行 + 隐藏空值 → 空态 + 「显示全部字段」
  const emptyRow = { id: 13, values: {} };
  const layout = defaultCardLayout(presetFields, { nameKey: 'text' });
  const html = renderCardHtml({ fields: presetFields, row: emptyRow, layout, nameKey: 'text', titleText: '' });
  ok('全空 → 空态', html.includes('rd-card is-empty'));
  ok('空态给出口', html.includes('data-card-show-empty'));
}

{
  // 全部隐藏的分组不出现
  const layout = normalizeCardLayout({ sections: [
    { id: 's1', title: '空组', cols: 2, blocks: [{ key: 'attachments', span: 1, size: 13 }] },
  ] }, presetFields);
  const html = renderCardHtml({ fields: presetFields, row, layout, nameKey: 'text', titleText: '' });
  ok('全空的分组整组不画', !html.includes('空组'));
}

{
  // 预览模式：不可编辑（没有 sh-cell / data-row），但结构和字号一致
  const layout = defaultCardLayout(presetFields, { nameKey: 'text' });
  const html = renderCardHtml({ fields: presetFields, row, layout, nameKey: 'text', preview: true });
  ok('预览不带编辑属性', !html.includes('data-key=') && !html.includes('sh-cell'));
  ok('预览仍带块 key', html.includes('data-fld="tag"'));
  ok('预览仍是同一套字号', html.includes('--rd-fs:13px'));
}

console.log(`\ncardLayout: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
