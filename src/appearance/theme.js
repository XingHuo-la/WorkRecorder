import { normalizeButtons } from './buttons.js';
import { applyButtons } from './buttonStyle.js';

// 一次生成完整的主题。补齐缺项只依赖明暗基底，不能从正在预览的主题继承。
const aliases = {
  'color-text': 'text-main', 'color-text-muted': 'text-muted',
  'color-text-secondary': 'text-secondary', 'color-bg': 'bg-body',
  'color-surface': 'bg-card', 'color-surface-soft': 'overlay-light',
  'color-surface-hover': 'overlay-hover', 'color-border': 'border-light',
  'color-border-strong': 'border-medium', 'color-primary-hover': 'color-primary-dark',
  'color-primary-active': 'color-primary-dark', 'color-focus': 'color-primary',
};
const allowed = new Set(['grid-line','grid-head','grid-selection','canvas-bg','note-bg','board-card',
  'panel-bg','nav-bg','nav-text','nav-muted','accent-ink', ...Object.keys(aliases)]);
let bases = [];
let previous = new Set();
export const fonts = { system: '系统默认', yahei: '微软雅黑', serif: '宋体' };
export const fallbackId = 'lavender-calendar';

export function setBases(list) {
  bases = list;
  for (const item of list) for (const key of Object.keys(item.colors)) allowed.add(key);
}

const isColor = v => typeof v === 'string' && v.length <= 90 &&
  /^(?:#[\da-f]{3,8}|[a-z]+|(?:rgba?|hsla?)\([\d\s.,%/+-]+\))$/i.test(v) &&
  !/^(inherit|initial|unset|revert|currentcolor)$/i.test(v) && CSS.supports('color', v);

let ctx;
export function hex(color) {
  ctx ||= document.createElement('canvas').getContext('2d');
  ctx.fillStyle = '#000000';
  ctx.fillStyle = color;
  const val = ctx.fillStyle;
  return val.startsWith('#') ? val.slice(0,7) : '#' + val.match(/\d+/g).slice(0,3)
    .map(n => Number(n).toString(16).padStart(2,'0')).join('');
}
export function rgb(color) {
  return hex(color).slice(1).match(/../g).map(c => parseInt(c,16)).join(', ');
}
export function luminance(color) {
  return rgb(color).split(',').reduce((sum, channel, i) => {
    const c = Number(channel) / 255;
    return sum + [.2126,.7152,.0722][i] * (c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4);
  }, 0);
}
export function onAccent(color) {
  const l = luminance(color);
  if (l <= .183) return '#ffffff';
  // 中灰附近只有纯黑才能保证小号按钮文字和背景达到 4.5:1。
  return l >= .21 ? '#10131b' : '#000000';
}

export function imageSource(value, local = false) {
  if (!value || value === 'none') return 'none';
  if (typeof value !== 'string' || value.length > 11200000) throw Error('壁纸格式不支持或超过 8 MB');
  if (/^data:image\/(jpeg|png|webp|gif);base64,[a-z0-9+/]+=*$/i.test(value)) return value;
  if (/^\.?\/?assets\/themes\/sakura-bg\.jpg$/.test(value)) return './assets/themes/sakura-bg.jpg';
  // 旧库中由 convertFileSrc 生成的本机地址仅用于读取已装主题，不从外部文件载入。
  if (local && /^(?:https?:\/\/asset\.localhost\/|asset:\/\/localhost\/)[^"'()\\\s]+$/.test(value)) return value;
  throw Error('主题引用了外部壁纸。请使用带有内嵌图片的主题包，或移除图片地址后手动选择壁纸。');
}

export function normalizeTheme(raw, local = false) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('请选择单个主题配置');
  const input = raw.colors || {};
  if (typeof input !== 'object' || Array.isArray(input)) throw Error('colors 应当是一组配色');
  const src = {};
  for (const [key,value] of Object.entries(input)) {
    if (!allowed.has(key) || key.endsWith('-rgb')) continue;
    const valid = key === 'shadow-card' ? typeof value === 'string' && value.length < 220 &&
      /^[\w\s#(),.+%-]+$/.test(value) && !/url|var/i.test(value) && CSS.supports('box-shadow',value) : isColor(value);
    if (valid) src[key] = value;
    else if (!local) throw Error('无法识别的颜色或样式 · ' + key);
  }
  const buttons = normalizeButtons(raw.appearance?.buttons);
  const buttonInput = raw.appearance?.buttons;
  const hasButtons = Object.keys(buttons.groups).length || ['finish','size','gap','radius'].some(key=>buttonInput?.[key]!=null);
  if (!local && !Object.keys(src).length && !raw.background?.['image-url'] && !hasButtons)
    throw Error('文件中没有可用的主题颜色、壁纸或按钮配置');
  for (const [modern,legacy] of Object.entries(aliases)) {
    if (src[modern] && !src[legacy]) src[legacy] = src[modern];
  }
  const isDark = typeof raw.isDark === 'boolean' ? raw.isDark : src['bg-body'] ? luminance(src['bg-body']) < .25 : true;
  const base = bases.find(t => t.id === (isDark ? 'dark' : 'light'));
  const colors = {...base?.colors, ...src};
  if (!colors['color-primary']) throw Error('主题基底加载失败');
  for (const key of ['primary','success','warning','danger']) {
    const color = colors['color-'+key];
    if (color) colors['color-'+key+'-rgb'] = rgb(color);
  }
  if (src['color-primary'] && !src['color-primary-dark']) colors['color-primary-dark'] = src['color-primary'];
  const bg = raw.background || {};
  const appearance = raw.appearance || {};
  const overlay = bg['overlay-color'];
  const blur = parseFloat(bg['global-blur']);
  return {
    name: String(raw.name || '').trim().slice(0,60), isDark, colors,
    background: {
      'image-url': imageSource(bg['image-url'],local),
      'overlay-color': isColor(overlay) ? overlay : 'transparent',
      'global-blur': Math.min(40,Math.max(0,blur || 0))+'px',
    },
    appearance: {
      buttons,
      frame: appearance.frame === 'press' ? 'press' : 'standard',
      font: Object.hasOwn(fonts,appearance.font) ? appearance.font : 'system',
      radius: Number.isFinite(appearance.radius) ? Math.min(20,Math.max(0,appearance.radius)) : 10,
      texture: appearance.texture === 'aurora' ? 'aurora' : 'none',
    },
  };
}

// 主题包仍保留原始透明度。只在显示时把阅读、输入区域的底色合成实色。
function solidSurface(color, under) {
  if (/^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(color)) return color;
  ctx ||= document.createElement('canvas').getContext('2d');
  ctx.fillStyle = under;
  ctx.fillRect(0,0,1,1);
  ctx.fillStyle = color;
  ctx.fillRect(0,0,1,1);
  const [r,g,b] = ctx.getImageData(0,0,1,1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

export function applyTheme(theme) {
  if (!theme) return;
  const {colors,background,appearance,isDark} = normalizeTheme(theme,true);
  const props = {...colors};
  for (const [modern,legacy] of Object.entries(aliases)) props[modern] = colors[modern] || colors[legacy];
  props['bg-body'] = solidSurface(colors['bg-body'], isDark ? '#10141d' : '#ffffff');
  props['bg-elevated'] = solidSurface(colors['bg-elevated'], props['bg-body']);
  for (const key of ['panel-bg','grid-head','note-bg','board-card']) {
    if (colors[key]) props[key] = solidSurface(colors[key], props['bg-elevated']);
  }
  props['color-bg'] = colors['color-bg'] ? solidSurface(colors['color-bg'], props['bg-body']) : props['bg-body'];
  for (const key of ['primary','success','warning','danger']) {
    props['color-'+key+'-soft'] = 'rgba('+colors['color-'+key+'-rgb']+', .12)';
  }
  const image = background['image-url'];
  props['bg-image-url'] = image === 'none' ? 'none' : 'url("'+image+'")';
  props['bg-overlay-color'] = background['overlay-color'];
  props['bg-global-blur'] = background['global-blur'];
  props['accent-ink'] = colors['accent-ink'] || onAccent(colors['color-primary']);
  const tone = luminance(colors['color-primary']);
  props['accent-weight'] = (isDark ? tone < .25 : tone > .42) ? '36%' : '65%';
  props['control-radius'] = Math.min(12,appearance.radius)+'px';
  props['panel-radius'] = appearance.radius+'px';
  props['workspace-font'] = {system:'"Segoe UI Variable Text","Segoe UI","Microsoft YaHei UI",system-ui,sans-serif',
    yahei:'"Microsoft YaHei UI","Microsoft YaHei",sans-serif',serif:'"Noto Serif SC","SimSun",serif'}[appearance.font];
  const root = document.documentElement;
  for (const key of previous) if (!Object.hasOwn(props,key)) root.style.removeProperty('--'+key);
  for (const [key,value] of Object.entries(props)) root.style.setProperty('--'+key,value);
  previous = new Set(Object.keys(props));
  root.style.colorScheme = isDark ? 'dark' : 'light';
  root.dataset.frame = appearance.frame;
  root.dataset.wallpaper = image !== 'none' ? 'image' : appearance.texture;
  applyButtons(appearance.buttons, onAccent);
}
