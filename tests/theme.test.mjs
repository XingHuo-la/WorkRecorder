import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setBases, applyTheme, fallbackId, luminance, onAccent, normalizeTheme } from '../src/appearance/theme.js';
import { areas, normalizeButtons, orderedItems } from '../src/appearance/buttons.js';
import { buttonCss } from '../src/appearance/buttonStyle.js';

// 限于打包内置主题用到的十六进制强调色。真实 CSS 及文件选择器在 WebView 中验证。
const list = JSON.parse(readFileSync(new URL('../src/themes.json',import.meta.url),'utf8'));
const vars = new Map();
const root = { dataset:{}, style:{
  setProperty: (key,value) => vars.set(key,value),
  removeProperty: key => vars.delete(key)
}};
globalThis.CSS = { supports: () => true };
globalThis.document = { documentElement:root, createElement: () => ({ getContext: () => ({}) }) };
setBases(list);
assert.equal(new Set(list.map(t => t.id)).size,list.length);
const start=list.find(t=>t.id===fallbackId);
assert.ok(start);
applyTheme(start);
const original = new Map(vars);
for (const theme of list) {
  applyTheme(theme);
  const primary = theme.colors['color-primary'];
  assert.equal(vars.get('--color-primary'),primary);
  assert.equal(vars.get('--color-text'),theme.colors['text-main']);
  assert.equal(root.style.colorScheme,theme.isDark?'dark':'light');
  assert.equal(root.dataset.mode,undefined,'全局 data-mode 会劫持日期面板点击');
  const l = luminance(primary);
  const ink = luminance(onAccent(primary));
  assert.ok((Math.max(l,ink)+.05)/(Math.min(l,ink)+.05) >= 4.5,theme.id+' 主按钮文字对比度');
  applyTheme(start);
  assert.deepEqual(vars,original,theme.id+' 取消预览后恢复');
}
applyTheme({...start,colors:{...start.colors,'grid-head':'#aabbcc'}});
assert.equal(vars.get('--grid-head'),'#aabbcc');
applyTheme(start);
assert.deepEqual(vars,original,'移除上个主题独有的表头色');
const press = normalizeTheme(list.find(t => t.id === 'ink-press'));
assert.equal(press.appearance.buttons.finish,'press');
assert.deepEqual(press.appearance.buttons.groups.library.order,['search','create','capture']);
assert.equal(normalizeTheme(JSON.parse(JSON.stringify(press))).appearance.frame,'press');
applyTheme(press);
assert.equal(root.dataset.frame,'press');
applyTheme(start);
assert.equal(root.dataset.frame,'standard','切回普通主题后清除印刷样式');
assert.deepEqual(vars,original);
for (let i=0;i<=255;i++) {
  const mid='#'+i.toString(16).padStart(2,'0').repeat(3);
  const l=luminance(mid), ink=luminance(onAccent(mid));
  assert.ok((Math.max(l,ink)+.05)/(Math.min(l,ink)+.05)>=4.5,mid+' 自定义强调色的按钮文字对比度');
}
console.log('主题切换、预览还原和按钮对比度通过，共 '+list.length+' 套内置主题');

const keys = group => group.items.map(i => i.key);
assert.equal(new Set(areas.map(g => g.id)).size,areas.length);
for (const group of areas) {
  assert.equal(new Set(keys(group)).size,group.items.length,group.id);
  const defaults = keys(group);
  orderedItems(group,normalizeButtons()).reverse();
  assert.deepEqual(keys(group),defaults,group.id+' 首次拖动不得修改默认顺序');
  const partial = [keys(group).at(-1),'unknown',keys(group).at(-1)];
  const buttons = normalizeButtons({groups:{[group.id]:{order:partial}}});
  const arranged = orderedItems(group,buttons).map(i=>i.key);
  assert.deepEqual([...arranged].sort(),keys(group).sort(),group.id+' 保留全部控件且不重复');
  if (group.layout!=='single') assert.equal(arranged[0],partial[0]);
}
const plain = normalizeTheme({colors:{'color-primary':'#123456'},isDark:false});
assert.deepEqual(plain.appearance.buttons,normalizeButtons(), '旧主题补齐按钮默认值');
const custom = normalizeTheme({isDark:false,appearance:{buttons:{
  finish:'raised', size:'large', gap:99, radius:-1,
  groups:{
    sheet:{order:['add','save'],items:{save:{tone:'accent',color:'#135642',radius:18},add:{color:'url(bad)',size:'bad;'} }},
    leave:{items:{discard:{tone:'accent',color:'#ff0000'}}},
    malicious:{order:['url(bad)']},
  },
}}});
const controls = custom.appearance.buttons;
assert.equal(controls.gap,12);
assert.equal(controls.radius,0);
assert.deepEqual(controls.groups.sheet.items,{save:{tone:'accent',color:'#135642',radius:18}});
assert.equal(controls.groups.leave,undefined);
assert.equal(controls.groups.malicious,undefined);
assert.deepEqual(normalizeTheme(JSON.parse(JSON.stringify(custom))).appearance.buttons,controls);
const css = buttonCss(controls,onAccent);
assert.ok(css.includes('#135642') && !css.includes('url(bad)'));
assert.ok(!buttonCss(plain.appearance.buttons,onAccent).includes('#135642'));
console.log('按钮顺序、样式边界、旧主题兼容与主题往返通过，共 '+areas.length+' 个配置区');
