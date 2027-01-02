import { areas, finishes, sizes, tones, alignments, orderedItems } from './buttons.js';
import { buttonCss } from './buttonStyle.js';
import { hex, onAccent } from './theme.js';

const options = set => Object.entries(set).map(([key,name]) => `<option value="${key}">${name}</option>`).join('');
const inherit = (set, caption='跟随全局') => `<option value="">${caption}</option>` + options(set);
const field = (name, prop, set) => `<label>${name}<select data-item="${prop}">${inherit(set,prop==='tone'||prop==='align'?'默认':'跟随全局')}</select></label>`;

export const editorMarkup = `
<section class="arrange" hidden>
  <style id="sample-css"></style>
  <div class="area-head"><label>操作区<select id="area">${options(Object.fromEntries(areas.map(g=>[g.id,g.label])))}</select></label>
    <button id="locate-key">在页面上选按钮</button>
    <button id="reset-area">还原此区域</button>
  </div>
  <div class="key-stage">
    <div class="bar-sample"></div>
  </div>
  <h3>按钮位置<span class="tip" id="move-help"></span></h3>
  <div id="key-list"></div>
</section>
<section class="key-editor" hidden>
  <h3>全局按钮</h3>
  <div class="finishes">${Object.entries(finishes).map(([key,text]) =>
    `<button data-finish="${key}" aria-pressed="false"><i></i>${text}</button>`).join('')}</div>
  <label>大小<select data-all="size">${options(sizes)}</select></label>
  <label>间距<input type="range" min="2" max="12" data-all="gap"><output></output></label>
  <label>圆角<input type="range" min="0" max="22" data-all="radius"><output></output></label>
  <div class="rule"></div>
  <h3><span id="key-title"></span><button id="reset-key">恢复默认</button></h3>
  <div id="key-props">
    ${field('位置','align',alignments)}
    ${field('样式','tone',tones)}
    ${field('质感','finish',finishes)}
    ${field('大小','size',sizes)}
    <label>圆角<input type="range" min="0" max="22" data-item="radius"><output></output></label>
    <div class="color-line"><label>专属色<input type="color" data-item="color"></label><button id="inherit-color">跟随主题</button></div>
  </div>
  <p id="key-tip"></p>
</section>`;

export function setupButtons(shadow, onEdit, dialog) {
  const $ = selector => shadow.querySelector(selector);
  let draft, group = areas[0], active, dragged;
  const settings = () => draft.appearance.buttons;
  const list = () => orderedItems(group,settings());
  const local = () => settings().groups[group.id] ??= {};
  const style = () => settings().groups[group.id]?.items?.[active.key] || {};
  const preview = () => {
    $('#sample-css').textContent = buttonCss(settings(),onAccent,group);
    const bar = $('.bar-sample');
    bar.dataset.layout = group.layout;
    const items = group.layout === 'single' ? [active] : list();
    bar.innerHTML = items.map(item=> item.tone
      ? `<button data-key="${item.key}" title="调整${item.name}">${item.name}</button>`
      : `<span class="key-slot">${item.name}</span>`).join('');
  };
  function sync() {
    const all = settings();
    const special = style();
    for (const btn of shadow.querySelectorAll('[data-finish]')) btn.setAttribute('aria-pressed',btn.dataset.finish === all.finish);
    for (const input of shadow.querySelectorAll('[data-all],[data-item]')) {
      const prop = input.dataset.all || input.dataset.item;
      const value = input.dataset.all ? all[prop] : special[prop];
      if (input.type === 'range') {
        input.value = value ?? all[prop] ?? Math.min(12,draft.appearance.radius);
        input.nextElementSibling.textContent = input.value+' px';
      } else if (input.type === 'color') input.value = value || hex(draft.colors['color-primary']);
      else input.value = value || '';
    }
    const danger = active.tone === 'danger';
    $('#key-title').textContent = '单独调整 · '+active.name;
    $('#key-props').hidden = !active.tone;
    $('[data-item="align"]').closest('label').hidden = group.layout!=='single';
    $('#reset-key').disabled = !Object.keys(special).length;
    $('#inherit-color').disabled = !special.color;
    $('[data-item="tone"]').disabled = danger;
    $('[data-item="color"]').disabled = danger;
    $('#key-tip').textContent = !active.tone ? '这是布局元素，可调整顺序。' : danger ? '不保存操作保留警示色。' : '未单独设置的项目跟随全局。';
    for (const row of shadow.querySelectorAll('[data-row]')) {
      row.querySelector('[data-key]').setAttribute('aria-pressed',row.dataset.row===active.key);
    }
    preview();
  }
  function render() {
    const items = list();
    if (!items.includes(active)) active = items.find(i=>i.tone) || items[0];
    const movable = group.layout !== 'single';
    $('#move-help').textContent = movable ? '拖动行或用箭头排序，点击名称调样式' : '选择按钮，在右侧调整对齐方式';
    $('#key-list').innerHTML = items.map((item,index) => `
      <div data-row="${item.key}" data-movable="${movable}">
        <button data-key="${item.key}"><span>${movable?'⠿':'·'}</span>${item.name}<small>${item.tone?'':'布局'}</small></button>
        ${!movable?'':`<button data-step="-1" aria-label="前移${item.name}" ${index?'':'disabled'}>↑</button>
        <button data-step="1" aria-label="后移${item.name}" ${index===items.length-1?'disabled':''}>↓</button>`}
      </div>`).join('');
    sync();
  }
  function changed(rebuild = false) {
    onEdit();
    if (rebuild) render(); else sync();
  }
  function move(key, index) {
    const items = list();
    const from = items.findIndex(i=>i.key===key);
    if (from < 0 || index < 0 || index >= items.length || index===from) return;
    active = items[from];
    items.splice(index,0,...items.splice(from,1));
    local().order = items.map(i=>i.key);
    changed(true);
    $('#key-list [data-key="'+key+'"]').focus({preventScroll:true});
  }
  const rows = $('#key-list');
  // 原窗口保持 inert。点选的是透明定位框，不会执行保存、新建等实际业务动作。
  const targets = document.createElement('div');
  targets.id = 'key-targets';
  targets.hidden = true;
  shadow.append(targets);
  function leavePicker() {
    if (targets.hidden) return;
    targets.hidden = true;
    targets.replaceChildren();
    dialog.classList.remove('targeting');
    window.removeEventListener('resize',leavePicker);
    $('#locate-key').focus({preventScroll:true});
  }
  function pick() {
    const tip = document.createElement('button');
    tip.textContent = '点选带框的按钮进行调整　·　Esc 返回';
    tip.className = 'pick-tip';
    targets.append(tip);
    for (const zone of areas) for (const item of zone.items) {
      if (!item.tone) continue;
      for (const el of document.querySelectorAll(item.selector)) {
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height || rect.bottom<=0 || rect.top>=innerHeight || rect.right<=0 || rect.left>=innerWidth) continue;
        const css = getComputedStyle(el);
        if (css.visibility==='hidden' || Number(css.opacity)===0) continue;
        const frame = document.createElement('button');
        frame.className = 'target';
        frame.title = zone.label+' · '+item.name;
        frame.setAttribute('aria-label',frame.title);
        frame.style.cssText = `left:${rect.x}px;top:${rect.y}px;width:${rect.width}px;height:${rect.height}px;border-radius:${css.borderRadius}`;
        frame.onclick = () => {
          leavePicker();
          group = zone;
          active = item;
          $('#area').value = zone.id;
          render();
          const row = rows.querySelector('[data-key="'+item.key+'"]');
          row.focus({preventScroll:true});
          row.scrollIntoView({block:'nearest'});
          $('.key-editor').scrollTop = 0;
        };
        targets.append(frame);
      }
    }
    if (!targets.querySelector('.target')) tip.textContent = '本页没有可选按钮，点击返回操作区';
    targets.hidden = false;
    dialog.classList.add('targeting');
    window.addEventListener('resize',leavePicker);
    tip.focus({preventScroll:true});
  }
  targets.addEventListener('click',leavePicker);
  $('#locate-key').addEventListener('click',pick);
  // 在 WebView 内使用指针捕获，避免与桌面文件拖放共用原生 drag/drop。
  rows.addEventListener('pointerdown',e=>{
    const handle = e.target.closest('[data-key]');
    if (group.layout==='single' || !handle || e.button!==0 || !e.isPrimary) return;
    dragged = {key:handle.dataset.key, y:e.clientY, id:e.pointerId};
    handle.setPointerCapture(e.pointerId);
  });
  function clearDrop() { rows.querySelector('.drop')?.classList.remove('drop'); }
  rows.addEventListener('pointermove',e=>{
    if (dragged?.id!==e.pointerId || Math.abs(dragged.y-e.clientY)<4) return;
    const pane = $('.arrange');
    const rect = pane.getBoundingClientRect();
    if (e.clientY < rect.top+24) pane.scrollTop-=10;
    if (e.clientY > rect.bottom-24) pane.scrollTop+=10;
    clearDrop();
    shadow.elementFromPoint(e.clientX,e.clientY)?.closest('[data-row]')?.classList.add('drop');
  });
  rows.addEventListener('lostpointercapture',()=>{ dragged=null; clearDrop(); });
  rows.addEventListener('pointerup',e=>{
    if (dragged?.id!==e.pointerId) return;
    const to = rows.querySelector('.drop')?.dataset.row;
    if (to) move(dragged.key,list().findIndex(i=>i.key===to));
    clearDrop();
    dragged=null;
  });
  shadow.addEventListener('click',e=>{
    const btn = e.target.closest('button');
    if (!btn) return;
    const {key,step,finish} = btn.dataset;
    if (key) {
      active = group.items.find(i=>i.key===key);
      sync();
      if (btn.closest('.bar-sample')) $('.bar-sample [data-key="'+key+'"]')?.focus();
    } else if (step) {
      const source = btn.closest('[data-row]').dataset.row;
      move(source,list().findIndex(i=>i.key===source)+Number(step));
    } else if (finish) {
      settings().finish=finish;
      changed();
    } else if (btn.id==='reset-area') {
      delete settings().groups[group.id];
      changed(true);
    } else if (btn.id==='reset-key') {
      delete local().items?.[active.key];
      changed();
    } else if (btn.id==='inherit-color') {
      delete style().color;
      changed();
    }
  });
  shadow.addEventListener('input',e=>{
    const {all,item} = e.target.dataset;
    if (e.target.id==='area') {
      group = areas.find(g=>g.id===e.target.value);
      render();
    } else if (all || item) {
      const source = all ? settings() : ((local().items ??= {})[active.key] ??= {});
      const value = e.target.value;
      if (value==='') delete source[all || item];
      else source[all || item] = e.target.type==='range'?Number(value):value;
      if (item==='color' && !source.tone && active.tone==='surface') source.tone='soft';
      changed();
    }
  });
  return { show(data) { draft=data; render(); }, leavePicker };
}
