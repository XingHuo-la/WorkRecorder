import { appData, dbQueryStrict as query, dbExecuteStrict as execute } from '../data.js';
import { escapeHtml as esc } from '../htmlUtils.js';
import { applyTheme, fallbackId, fonts, hex, normalizeTheme, rgb } from './theme.js';
import { editorMarkup, setupButtons } from './buttonEditor.js';

const MB = 1024 * 1024;
const order = ['lavender-calendar','ink-press','light','dark','grove','sakura','aurora'];
const current = () => appData.settings.theme || fallbackId;
const swatches = ['#6554c0','#2669cb','#16775c','#b05339','#c34879','#425066'];
const layout = `
<link rel="stylesheet" href="./appearance/studio.css">
<header><div><h2>外观与主题</h2></div>
  <div class="modes" role="group" aria-label="编辑内容">
    <button id="colors-mode" aria-pressed="true">主题与配色</button>
    <button id="buttons-mode" aria-pressed="false">按钮与布局</button>
  </div>
  <button id="import">导入主题</button><button id="export">导出主题包</button>
  <button id="close" aria-label="取消并关闭" title="关闭（Esc）">×</button>
</header>
<main>
  <section class="library">
    <h3>内置主题</h3><div class="tiles" id="builtins"></div>
    <h3>我的主题</h3><div class="tiles" id="custom"></div>
    <p class="help">主题包包含配色、壁纸、按钮样式和布局。也支持旧版 JSON 配色。</p>
  </section>
  <section class="editor">
    <h3>调整外观<button id="reset">重置</button></h3>
    <div class="swatches">${swatches.map(c => `<button data-color="${c}" style="--swatch:${c}" aria-label="强调色 ${c}"></button>`).join('')}
      <label class="pick" title="自定义强调色"><input type="color" aria-label="自定义强调色" id="accent"></label>
    </div>
    <label>界面字体<select id="font">${Object.entries(fonts).map(([k,v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    <label>界面风格<select id="frame"><option value="standard">标准</option><option value="press">漫画印刷</option></select></label>
    <label>圆角<input id="radius" type="range" min="0" max="20"><output></output></label>
    <div class="rule"></div>
    <div class="image-row">背景壁纸<button id="image">选择图片</button><button id="clear">移除</button></div>
    <label>遮罩颜色<input type="color" id="overlay"></label>
    <label>不透明度<input id="opacity" type="range" min="0" max="100"><output></output></label>
    <label>模糊程度<input id="blur" type="range" min="0" max="40"><output></output></label>
    <input hidden type="file" id="pack" accept=".json,.wrtheme">
    <input hidden type="file" id="photo" accept="image/jpeg,image/png,image/webp,image/gif">
  </section>
  ${editorMarkup}
</main>
<footer>
  <input type="text" id="name" aria-label="主题名称" maxlength="60" placeholder="主题名称">
  <button id="remove" hidden>删除</button>
  <span id="msg" role="status"></span>
  <button id="preview">查看全屏效果</button>
  <button id="cancel">取消</button>
  <button id="apply" class="primary">应用主题</button>
</footer>`;

function tile(t, index) {
  const c = t.colors;
  return `<button class="tile" data-index="${index}" aria-pressed="false" title="${esc(t.name)}"
    style="--paper:${c['bg-body']};--ink:${c['text-main']};--spot:${c['color-primary']};--panel:${c['bg-card']}">
    <span class="sample" aria-hidden="true"><i></i><b></b><em></em></span><span class="caption">${esc(t.name)}</span>
  </button>`;
}

function asURL(file) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(Error('文件读取失败'));
    reader.readAsDataURL(file);
  });
}

async function loadImage(src) {
  const image = new Image();
  image.src = src;
  try { await image.decode(); } catch { throw Error('壁纸无法打开，请重新选择图片'); }
  if (image.width*image.height > 40000000) throw Error('图片尺寸过大，请选择小于 4000 万像素的图片');
  return image;
}

async function portable(t) {
  const image = t.background['image-url'];
  if (image === 'none' || image.startsWith('data:')) return t;
  const img = await loadImage(image);
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext('2d').drawImage(img,0,0);
  try {
    const url = canvas.toDataURL('image/webp',.94);
    return {...t,background:{...t.background,'image-url':url}};
  } catch { throw Error('旧版壁纸无法打包，请重新选择图片再导出'); }
}

async function readPack(file) {
  if (file.size > 12*MB) throw Error('主题文件过大');
  let raw;
  if (/\.wrtheme$/i.test(file.name)) {
    if (file.size > 8.25*MB) throw Error('主题包过大');
    const data = (await asURL(file)).split(',')[1];
    raw = await window.__TAURI__.core.invoke('unpack_theme',{data});
  } else {
    try { raw = JSON.parse((await file.text()).replace(/^\uFEFF/,'')); }
    catch { throw Error('JSON 配色格式错误，请检查文件'); }
  }
  const t = normalizeTheme(raw);
  t.name ||= file.name.replace(/\.[^.]+$/, '').slice(0,60);
  if (t.background['image-url'] !== 'none') await loadImage(t.background['image-url']);
  return t;
}

function markCurrent(name) {
  const el = document.getElementById('current-theme-name');
  if (el) el.textContent = name;
}

async function activate(t) {
  await execute('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)',['theme',t.id]);
  appData.settings.theme = t.id;
  markCurrent(t.name);
  applyTheme(t);
}

async function openStudio() {
  const rows = await query('SELECT id,name,is_builtin,theme_data FROM themes ORDER BY rowid DESC');
  const themes = [];
  let invalid = 0;
  for (const row of rows) {
    try {
      const theme = normalizeTheme(JSON.parse(row.theme_data),true);
      themes.push({...theme, name:row.name || '未命名主题', id:row.id, builtin:['true','1'].includes(String(row.is_builtin))});
    } catch { invalid++; }
  }
  themes.sort((a,b) => a.builtin && b.builtin ? order.indexOf(a.id)-order.indexOf(b.id) : Number(b.builtin)-Number(a.builtin));
  const fallback = themes.find(t => t.id === fallbackId) || themes.find(t => t.builtin);
  if (!fallback) throw Error('内置主题未加载，请重启后再试');
  let original = themes.find(t => t.id === current()) || fallback;
  let selected, draft, modified, busy = false;
  const dialog = document.createElement('dialog');
  dialog.id = 'theme-studio';
  const root = document.createElement('div');
  dialog.append(root);
  const shadow = root.attachShadow({mode:'open'});
  shadow.innerHTML = layout;
  const $ = id => shadow.getElementById(id);
  const buttonsEditor = setupButtons(shadow, () => edit('buttons'), dialog);
  function switchMode(buttons) {
    $('buttons-mode').setAttribute('aria-pressed',String(buttons));
    $('colors-mode').setAttribute('aria-pressed',String(!buttons));
    for (const panel of shadow.querySelectorAll('section')) {
      panel.hidden = buttons === panel.matches('.library,.editor');
    }
    if (buttons) buttonsEditor.show(draft);
  }
  const message = (text='', error=false) => {
    $('msg').textContent = text;
    $('msg').classList.toggle('error',error);
  };
  function library() {
    $('builtins').innerHTML = '';
    $('custom').innerHTML = '';
    themes.forEach((t,i) => {
      const list = $(t.builtin ? 'builtins' : 'custom');
      list.insertAdjacentHTML('beforeend',tile(t,i));
      const sample = list.lastElementChild.firstElementChild;
      sample.classList.toggle('press',t.appearance.frame === 'press');
      if (t.background['image-url'] !== 'none') sample.style.backgroundImage = 'url("'+t.background['image-url']+'")';
      else if (t.appearance.texture === 'aurora') sample.classList.add('aurora');
    });
    if (!$('custom').childElementCount) $('custom').innerHTML = '<button id="import-empty">＋ 导入主题</button>';
  }
  function refresh() {
    shadow.querySelectorAll('[data-index]').forEach(btn => btn.setAttribute('aria-pressed',String(themes[btn.dataset.index] === selected)));
    shadow.querySelectorAll('[data-color]').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.color === $('accent').value)));
    for (const id of ['radius','opacity','blur']) $(id).nextElementSibling.textContent = $(id).value+(id === 'opacity' ? '%' : ' px');
    const noImage = draft.background['image-url'] === 'none';
    for (const id of ['clear','opacity','overlay','blur']) $(id).disabled = noImage;
    $('remove').hidden = selected.builtin || !selected.id;
    $('apply').textContent = modified || !selected.id ? '另存并应用' : '应用主题';
    applyTheme(draft);
  }
  function choose(t) {
    selected = t;
    modified = false;
    draft = structuredClone(t);
    $('accent').value = hex(t.colors['color-primary']);
    $('font').value = t.appearance.font;
    $('frame').value = t.appearance.frame;
    $('radius').value = t.appearance.radius;
    $('name').value = t.name;
    $('blur').value = parseFloat(t.background['global-blur']);
    const overlay = t.background['overlay-color'];
    $('overlay').value = hex(overlay);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.fillStyle = overlay;
    ctx.fillRect(0,0,1,1);
    $('opacity').value = Math.round(ctx.getImageData(0,0,1,1).data[3]*100/255);
    refresh();
    if (!$('area').closest('section').hidden) buttonsEditor.show(draft);
    message(t.id === original.id ? '正在使用' : '预览中，尚未应用');
  }

  function edit(id) {
    if (id === 'accent') {
      draft.colors['color-primary'] = $('accent').value;
      for (const key of ['color-primary-dark','color-primary-hover','color-primary-active','color-focus','accent-ink']) delete draft.colors[key];
    }
    if (id === 'radius') {
      draft.appearance.radius = Number($('radius').value);
    }
    if (id === 'font') draft.appearance.font = $('font').value;
    if (id === 'frame') draft.appearance.frame = $('frame').value;
    if (id === 'blur') draft.background['global-blur'] = $('blur').value+'px';
    if (id === 'overlay' || id === 'opacity') draft.background['overlay-color'] = 'rgba('+rgb($('overlay').value)+','+Number($('opacity').value)/100+')';
    if (!modified && selected.id && id !== 'name') $('name').value = (selected.name.slice(0,55)+' · 副本');
    draft.name = $('name').value.trim();
    modified = true;
    refresh();
    message('改动将保存为新主题');
  }
  function preview(on) {
    dialog.classList.toggle('preview',on);
    $('preview').textContent = on ? '返回调整' : '查看全屏效果';
    $('preview').focus();
  }
  function close() {
    if (busy) return;
    buttonsEditor.leavePicker();
    applyTheme(original);
    dialog.close();
    dialog.remove();
    window.removeEventListener('keydown',keys,true);
  }
  function keys(e) {
    if (!dialog.open) return;
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      if (dialog.classList.contains('targeting')) buttonsEditor.leavePicker();
      else if (dialog.classList.contains('preview')) preview(false);
      else close();
    }
    if ((e.ctrlKey || e.metaKey) && ['s','k',' '].includes(e.key.toLowerCase())) e.preventDefault();
    e.stopPropagation();
  }
  async function run(fn) {
    if (busy) return;
    busy = true;
    root.inert = true;
    try { await fn(); return true; }
    catch (e) { message(e?.message || String(e),true); return false; }
    finally { busy = false; root.inert = false; }
  }
  shadow.addEventListener('input',e => {
    if (e.target.type !== 'file' && !e.target.closest('.arrange,.key-editor')) edit(e.target.id);
  });
  shadow.addEventListener('change',async e => {
    if (e.target.type !== 'file') return;
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    await run(async () => {
      if (e.target.id === 'pack') {
        choose(await readPack(file));
        return;
      }
      if (file.size > 8*MB || !/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw Error('请选择 8 MB 以内的 PNG、JPEG、WebP 或 GIF');
      const url = await asURL(file);
      await loadImage(url);
      draft.background['image-url'] = url;
      edit('image');
    });
  });
  shadow.addEventListener('click',async e => {
    const btn = e.target.closest('button');
    if (!btn || busy) return;
    if (btn.dataset.index != null) return choose(themes[btn.dataset.index]);
    if (btn.dataset.color) {
      $('accent').value = btn.dataset.color;
      return edit('accent');
    }
    switch (btn.id) {
      case 'buttons-mode': return switchMode(true);
      case 'colors-mode': return switchMode(false);
      case 'image': return $('photo').click();
      case 'import': case 'import-empty': return $('pack').click();
      case 'reset': return choose(selected);
      case 'clear':
        draft.background['image-url'] = 'none';
        draft.appearance.texture = 'none';
        return edit('image');
      case 'preview': return preview(!dialog.classList.contains('preview'));
      case 'cancel': case 'close': return close();
      case 'remove':
        if (!selected.id || selected.builtin || !confirm('删除主题「'+selected.name+'」？')) return;
        return run(async () => {
          if (selected.id === original.id) {
            await activate(fallback);
            original = fallback;
          }
          await execute("DELETE FROM themes WHERE id=? AND is_builtin IN ('false',0)",[selected.id]);
          themes.splice(themes.indexOf(selected),1);
          library();
          choose(original);
        });
      case 'export':
        return run(async () => {
          if (!draft.name) throw Error('请填写主题名称');
          const theme = await portable(normalizeTheme(draft,true));
          const saved = await window.__TAURI__.core.invoke('export_theme_pack',{theme});
          message(saved ? '已导出主题包' : '已取消导出');
        });
      case 'apply':
        if (await run(async () => {
          if (!draft.name) throw Error('请填写主题名称');
          let next = selected;
          if (modified || !selected.id) {
            const theme = normalizeTheme(draft,true);
            const id = 'custom_'+crypto.randomUUID();
            await execute('INSERT INTO themes (id,name,is_builtin,theme_data) VALUES (?,?,?,?)',
              [id,theme.name,0,JSON.stringify(theme)]);
            next = {...theme,id,builtin:false};
            themes.push(next);
            library();
            choose(next);
          }
          await activate(next);
          original = next;
        })) close();
        break;
    }
  });
  dialog.addEventListener('cancel',e => { e.preventDefault(); close(); });
  dialog.addEventListener('click',e => { if (e.target === dialog) close(); });
  dialog.setAttribute('aria-label','外观与主题');
  document.body.append(dialog);
  library();
  choose(original);
  if (invalid) message(invalid+' 个主题配置异常，已跳过',true);
  window.addEventListener('keydown',keys,true);
  dialog.showModal();
}

export function initThemeStudio() {
  window.renderCurrentThemeName = async () => {
    const [row] = await query('SELECT name FROM themes WHERE id=?',[current()]);
    markCurrent(row?.name || '默认主题');
  };
  window.renderCurrentThemeName().catch(() => markCurrent('默认主题'));
  let loading = false;
  for (const id of ['theme-manage-btn','theme-shortcut']) {
    document.getElementById(id)?.addEventListener('click',async () => {
      if (loading || document.getElementById('theme-studio')) return;
      loading = true;
      try { await openStudio(); } catch (error) { alert('打开主题库失败：'+(error?.message || error)); }
      finally { loading = false; }
    });
  }
}
