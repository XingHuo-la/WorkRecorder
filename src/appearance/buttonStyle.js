import { areas, orderedItems } from './buttons.js';

// 只从操作目录拼接选择器。配色是经过校验的六位色值，尺寸来自受限数值。
const dimensions = { small:30, normal:34, large:38 };
const materials = {
  flat: ['none','none'],
  press: ['none','2px 2px 0 var(--v4-text)'],
  satin: [
    'linear-gradient(180deg,#ffffff12,transparent 54%,#080e2608)',
    'inset 0 1px #ffffff30,0 1px 2px #10173314,0 2px 5px -3px var(--k-shadow)',
  ],
  raised: [
    'linear-gradient(180deg,#ffffff1f,transparent 60%,#0b133017)',
    'inset 0 1px #ffffff45,inset 0 -2px #10152f26,0 2px 0 var(--k-edge),0 5px 8px -5px var(--k-shadow)',
  ],
};
const toneValues = {
  accent:['var(--k-brand)','var(--k-on)','color-mix(in srgb,var(--k-brand) 85%,black)'],
  soft:['color-mix(in srgb,var(--k-brand) 12%,var(--paper))','var(--k-text)','color-mix(in srgb,var(--k-brand) 24%,var(--paper))'],
  surface:['var(--paper)','var(--v4-text)','var(--v4-line-2)'],
  ghost:['transparent','var(--v4-text-2)','transparent'],
  danger:['color-mix(in srgb,var(--color-danger) 7%,var(--paper))','color-mix(in srgb,var(--color-danger) 60%,var(--v4-text))','color-mix(in srgb,var(--color-danger) 34%,var(--paper))'],
};

function paint(item, group, buttons, onAccent, sample) {
  const edit = buttons.groups[group.id]?.items?.[item.key] || {};
  const tone = edit.tone || item.tone;
  const [bg,ink,line] = toneValues[tone];
  const material = edit.finish || buttons.finish;
  const print = material === 'press';
  const [shine,depth] = materials[material];
  const radius = edit.radius ?? buttons.radius;
  const height = dimensions[edit.size || buttons.size];
  const compact = group.layout === 'tight' || group.layout === 'joined' || group.layout === 'single';
  const size = item.kind === 'nav' ? height+4 : compact ? height-4 : height;
  const icon = !sample && (item.kind === 'icon' || item.kind === 'caret');
  const color = edit.color;
  const showDepth = tone !== 'ghost' || edit.finish;
  return `
    --k-brand:${color || 'var(--color-primary)'};
    --k-on:${color ? onAccent(color) : 'var(--accent-ink)'};
    --k-text:color-mix(in srgb,var(--k-brand) 52%,var(--v4-text));
    --k-shadow:color-mix(in srgb,${tone==='accent'?'var(--k-brand)':'#0c172b'} 34%,transparent);
    --k-edge:color-mix(in srgb,${tone==='accent'?'var(--k-brand) 78%,black':'var(--v4-text) 18%,var(--paper)'});
    --k-line:${print && showDepth ? 'var(--v4-text)' : line};--k-bg:${bg};--k-ink:${color && (tone==='surface'||tone==='ghost')?'var(--k-text)':ink};
    --k-stroke:${print ? 2 : 1}px;
    ${print ? '--k-selected:var(--k-brand);--k-selected-ink:var(--k-on);--k-selected-line:var(--v4-text);--k-selected-shadow:3px 3px var(--v4-text);--k-hover-shadow:2px 2px var(--v4-text);--k-hover-line:var(--v4-text);--k-down:2px 2px;--k-pressed:none;' : ''}
    --k-shine:${showDepth ? shine : 'none'};--k-depth:${showDepth ? depth : 'none'};
    --k-radius:${radius == null ? 'var(--control-radius,9px)' : radius+'px'};
    --k-h:${size}px;--k-p:${icon ? 0 : compact ? 9 : height-22}px;
    --k-weight:${print?700:tone==='accent'?650:tone==='ghost'?500:550};
    ${icon ? 'width:'+(item.kind==='caret'?15:size)+'px!important;min-width:0!important;' : ''}
  `;
}

function skin(selector) {
  return `
    ${selector} {
      box-sizing:border-box!important; border-radius:var(--k-radius)!important;
      background:var(--k-shine) var(--k-bg)!important; color:var(--k-ink)!important;
      border:var(--k-stroke) solid var(--k-line)!important; box-shadow:var(--k-depth)!important;
      height:var(--k-h)!important; min-height:var(--k-h)!important;
      padding:0 var(--k-p)!important; white-space:nowrap!important;
      font-weight:var(--k-weight)!important; line-height:1.2!important;
      font-family:var(--v4-sans,system-ui)!important; cursor:pointer;
      transition:background-color .14s,border-color .14s,box-shadow .14s,translate .1s!important;
    }
    ${selector}:is(.active,.is-on,[aria-pressed=true],[aria-current=page]) {
      --k-bg:var(--k-selected,color-mix(in srgb,var(--k-brand) 16%,var(--paper)));
      --k-line:var(--k-selected-line,color-mix(in srgb,var(--k-brand) 35%,var(--paper)));
      --k-ink:var(--k-selected-ink,color-mix(in srgb,var(--k-brand) 46%,var(--v4-text)));
      box-shadow:var(--k-selected-shadow,var(--k-depth))!important;
      font-weight:650!important;
    }
    ${selector}:not(:disabled,[aria-disabled=true],[aria-busy=true]):hover {
      border-color:var(--k-hover-line,color-mix(in srgb,var(--k-brand) 58%,var(--v4-line-2)))!important;
      background-color:color-mix(in srgb,var(--k-brand) 9%,var(--k-bg))!important;
      box-shadow:var(--k-hover-shadow,inset 0 0 0 99px #8088a017,0 2px 4px #0c142014)!important;
    }
    ${selector}:not(:disabled,[aria-disabled=true],[aria-busy=true]):active {
      translate:var(--k-down,0 1px)!important; box-shadow:var(--k-pressed,inset 0 2px 4px #060d2524)!important;
    }
    ${selector}:focus-visible {outline:2px solid var(--k-text)!important;outline-offset:2px!important}
    ${selector}:is(:disabled,[aria-disabled=true],[aria-busy=true]) {
      opacity:.52!important;box-shadow:none!important;cursor:default!important;translate:none!important;
    }
    ${selector}[aria-busy=true] { cursor:progress!important }
    @media(prefers-reduced-motion:reduce){${selector} {transition:none!important;translate:none!important}}
  `;
}

// 独立级联层优先于旧样式的 !important，不用逐个提高 ID 权重。
export function buttonCss(buttons, onAccent, sampleGroup = null) {
  const rules = [], selectors = [];
  const sample = !!sampleGroup;
  for (const group of sample ? [sampleGroup] : areas) {
    const parent = sample ? '.bar-sample' : group.selector;
    const gap = ['tight','column'].includes(group.layout) ? Math.max(2,buttons.gap-3) :
      group.layout === 'joined' ? 1 : buttons.gap;
    if (group.layout !== 'single') {
      rules.push(`${parent}{${group.layout==='stack'?'':'gap:'+gap+'px!important;'}reading-flow:flex-visual}`);
    }
    const order = orderedItems(group,buttons);
    order.forEach((item,index) => {
      const selector = sample ? `.bar-sample [data-key="${item.key}"]` : item.selector;
      if (!sample && buttons.groups[group.id]?.order) {
        rules.push(`${item.positionSelector}{order:${index+1}!important}`);
      }
      if (!item.tone) return;
      const align = buttons.groups[group.id]?.items?.[item.key]?.align;
      if (align) rules.push(`${selector}:not([hidden]){display:flex!important;width:fit-content!important;
        margin-inline:${align==='center'?'auto':align==='end'?'auto 0':'0 auto'}!important}`);
      selectors.push(selector);
      rules.push(`:where(${selector}){${paint(item,group,buttons,onAccent,sample)}}`);
    });
  }
  if (selectors.length) rules.push(skin(':where('+selectors.join(',')+')'));
  if (!sample) rules.push(`
    .sh-toolbar .sh-tool-sep {display:none!important}
    .sh-toolbar {flex-wrap:wrap!important;align-items:center!important}
    :is(.sh-toolbar .sh-btn, #lib-capture, #lib-new-sheet, .sh-toolbar .sh-tool):not([hidden]) {
      display:inline-flex!important;align-items:center!important;justify-content:center!important;gap:6px!important;
      font-size:13px!important;
    }
    .sh-toolbar [data-act=save]::before {
      content:"";height:15px;width:15px;background:currentColor;
      mask:center/contain no-repeat url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.9' stroke-linejoin='round'%3E%3Cpath d='M4 3h12l5 5v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm3 0v6h9V3M7 21v-8h10v8'/%3E%3C/svg%3E");
    }
    .sidebar.is-collapsed .nav-item {padding-inline:0!important}
    .sidebar.is-collapsed #cmdk-open-btn {padding-inline:0!important}
    .sidebar .sidebar-cmdk {gap:8px!important}
    .sh-drawer-head .rd-undo .undo-set {gap:2px!important}
    .sidebar .nav-item.active {box-shadow:var(--k-selected-shadow,inset 3px 0 var(--k-brand))!important}
    .sh-toolbar .undo-set,.bd-zoom,#bd-tools {align-items:center!important}
    .sh-toolbar .sh-tool-gap {min-width:0!important}
    .sh-toolbar .sh-search,#table-library .lib-find {height:${dimensions[buttons.size]}px!important}
    .sh-toolbar .sh-search {min-width:120px!important}
    #table-library .lib-head-actions,.quick-capture-footer,.save-choices,.settings-data-actions {flex-wrap:wrap!important}
    .sh-toolbar button .wr-icon,#lib-capture .wr-icon,#lib-new-sheet .wr-icon {width:15px!important;height:15px!important}
    @media(max-width:960px){
      .sh-toolbar {column-gap:4px!important;row-gap:7px!important}
      .sh-toolbar .sh-search {order:100!important;flex:1 0 100%!important}
      .sh-toolbar :is(.sh-tool,.sh-btn){padding-inline:6px!important;gap:4px!important;font-size:12px!important}
      .bd-bar,#view-bar,.bh-bar,.cle-head-actions {gap:3px!important}
      #bd-new-btn,.cle-head-actions button {padding-inline:6px!important}
    }
  `);
  return '@layer wrControls{'+rules.join('\n')+'}';
}

export function applyButtons(buttons, onAccent) {
  if (!document.head) return;
  let style = document.getElementById('wr-button-theme');
  if (!style) {
    style = document.createElement('style');
    style.id = 'wr-button-theme';
    document.head.append(style);
  }
  const key = JSON.stringify(buttons);
  if (style._buttonKey === key) return;
  style.textContent = buttonCss(buttons,onAccent);
  style._buttonKey = key;
}
