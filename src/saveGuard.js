// 「有未保存的更改」的全局登记处 + Ctrl+S + 关窗拦截。
//
// 为什么单独一层：保存按钮长在表格页里，关窗提示长在 window 上，两边必须用
// **同一份**判断。各写一套，迟早出现「表格说未保存、关窗口却直接退了」。
//
// 关窗一律先 preventDefault，再由用户三选一。Tauri 2 的 onCloseRequested 在
// handler 返回后会自动 destroy 窗口 —— 我们不让它走到那一步：确认之后用自己
// 的 quit 命令退出，少依赖一个 window 权限，也不会被 ACL 挡住。

import { logToFile } from './logger.js';
import { escapeHtml } from './htmlUtils.js';
import { containFocus } from './modalFocus.js';

const sources = new Set();
const composing = () => [...sources].some(source => source.composing?.());

// 用户保存后立刻离开时，等正在写入的批次结束再决定是否提示。
async function waitForWrites() {
  for (const source of sources) {
    let write;
    while ((write = source.writing?.())) await write;
  }
}

/**
 * 登记一个「可能有未保存改动」的来源。
 * @param {{name?:string, hasPending:()=>boolean, save:()=>Promise<boolean|void>, describe?:()=>string, composing?:()=>boolean, writing?:()=>Promise|null}} source
 * @returns {() => void} 注销函数
 */
export function registerDirtySource(source) {
  if (!source || typeof source.hasPending !== 'function') return () => {};
  sources.add(source);
  return () => sources.delete(source);
}

export function hasPendingChanges() {
  for (const source of sources) {
    try {
      if (source.hasPending()) return true;
    } catch (error) {
      // 单个来源出错不该让关窗判断失效
    }
  }
  return false;
}

/** 依次把所有来源落库。返回 false = 有来源保存失败（这时不能退出）。 */
export async function saveAllPending() {
  let ok = true;
  for (const source of sources) {
    try {
      if (!source.hasPending()) continue;
      const result = await source.save();
      if (result === false) ok = false;
    } catch (error) {
      ok = false;
      console.error('[saveGuard] 保存失败', error);
    }
  }
  // 保存等待期间可能又产生新输入，切页前要重新确认。
  return ok && !hasPendingChanges();
}

function pendingSummary() {
  const parts = [];
  for (const source of sources) {
    try {
      if (!source.hasPending()) continue;
      const text = typeof source.describe === 'function' ? source.describe() : '';
      if (text) parts.push(text);
    } catch (error) {
      // 忽略
    }
  }
  return parts;
}

async function quitApp() {
  const invoke = window.__TAURI__?.core?.invoke;
  if (typeof invoke === 'function') {
    await invoke('quit_app');
    return;
  }
  // 非 Tauri 环境（探针 / 浏览器里跑）：没有真正的窗口可关，别静默吞掉
  window.close();
}

/** 三选一：保存 / 不保存 / 取消。`leaving` 决定文案（关窗 vs 离开当前表 / 页面）。 */
function askUnsaved(summary, { leaving = false } = {}) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'custom-modal-overlay';
    overlay.style.zIndex = '12000';
    const lines = summary.length
      ? summary.map(text => `<div>· ${escapeHtml(text)}</div>`).join('')
      : '<div>· 还有改动没有写进数据库</div>';
    const lead = leaving
      ? '下面这些改动还没写进数据库，现在离开就找不回来了：'
      : '下面这些改动还没写进数据库，直接关掉就找不回来了：';
    const discardLabel = leaving ? '不保存，直接离开' : '不保存，直接退出';
    const saveLabel = leaving ? '保存并继续' : '保存并退出';

    overlay.innerHTML = `
      <div class="custom-modal" role="dialog" aria-modal="true" aria-label="有未保存的更改" style="width:520px;max-width:92vw;">
        <h3 style="margin:0 0 10px;color:var(--text-main);font-size:16px;">有未保存的更改</h3>
        <p style="margin:0 0 10px;color:var(--text-main);font-size:13px;line-height:1.8;">
          ${lead}
        </p>
        <div style="background:var(--overlay-light);border-radius:8px;padding:10px 12px;font-size:13px;color:var(--text-main);line-height:1.9;">${lines}</div>
        <div class="save-choices" style="display:flex;justify-content:flex-end;gap:10px;margin-top:18px;border-top:1px dashed var(--border-medium);padding-top:14px;">
          <button type="button" data-act="cancel" class="btn btn-ghost" style="width:auto;padding:8px 16px;margin:0;">取消</button>
          <button type="button" data-act="discard" class="btn btn-ghost" style="width:auto;padding:8px 16px;margin:0;color:#e5484d;">${discardLabel}</button>
          <button type="button" data-act="save" class="btn btn-primary" style="width:auto;padding:8px 20px;margin:0;">${saveLabel}</button>
        </div>
      </div>`;

    let done = false;
    const finish = choice => {
      if (done) return;
      done = true;
      overlay.remove();
      release(choice === 'cancel');
      resolve(choice);
    };
    const release = containFocus(overlay, () => finish('cancel'));

    overlay.addEventListener('click', event => {
      if (event.target === overlay) { finish('cancel'); return; }
      const act = event.target.closest('[data-act]')?.dataset.act;
      if (act) finish(act);
    });

    document.body.appendChild(overlay);
    overlay.querySelector('[data-act="save"]')?.focus();
  });
}

/**
 * 离开当前上下文（切页 / 切表 / 切视图形态 / 回表库）前的统一询问。
 *
 * 没有待保存改动 → 'proceed'（直接走，不问）。
 * 有 → 弹三选一：
 *   'proceed'  保存成功（或本来就没有），调用方可以继续离开；
 *   'discard'  用户选了「不保存，直接离开」——调用方必须把草稿丢掉再走；
 *   'cancel'   用户取消（或保存失败），调用方留在原地。
 *
 * @returns {Promise<'proceed' | 'discard' | 'cancel'>}
 */
export async function askBeforeLeave() {
  await waitForWrites();
  if (composing()) return 'cancel';
  if (!hasPendingChanges()) return 'proceed';
  const choice = await askUnsaved(pendingSummary(), { leaving: true });
  if (choice === 'cancel') return 'cancel';
  if (choice === 'save') {
    const ok = await saveAllPending();
    return ok ? 'proceed' : 'cancel';
  }
  return 'discard';
}

/**
 * 装上 Ctrl+S 与关窗拦截。整个应用只调一次。
 * @returns {{dispose: () => void}}
 */
export function installSaveGuard() {
  const onKey = event => {
    const mod = event.ctrlKey || event.metaKey;
    if (!mod || event.altKey || event.shiftKey) return;
    if (String(event.key).toLowerCase() !== 's') return;
    if (event.target?.id === 'quick-capture-input') return; // 快速记录自己处理，避免误保存背后的表格。
    // 一律吃掉：WebView 默认会弹「保存网页」，那不是用户要的
    event.preventDefault();
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    saveAllPending().catch(error => console.error('[saveGuard] Ctrl+S 失败', error));
  };
  document.addEventListener('keydown', onKey, true);

  const win = window.__TAURI__?.window?.getCurrentWindow?.();
  if (!win || typeof win.onCloseRequested !== 'function') {
    return { dispose: () => document.removeEventListener('keydown', onKey, true) };
  }

  let closing = false;
  const unlistenPromise = win.onCloseRequested(async event => {
    // 无论走哪条路都先拦下：要不要真退由用户选
    event.preventDefault();
    if (closing || composing()) return;
    closing = true;
    await waitForWrites();
    if (composing()) { closing = false; return; }
    if (!hasPendingChanges()) {
      await quitApp().catch(() => { closing = false; });
      return;
    }
    const choice = await askUnsaved(pendingSummary());
    if (choice === 'cancel') { closing = false; return; }
    if (choice === 'save') {
      const ok = await saveAllPending();
      // 保存失败就别退：退出会把没写进去的改动一起带走
      if (!ok) { closing = false; return; }
    }
    await quitApp().catch(() => { closing = false; });
  });

  // 监听注册失败必须留下痕迹：Tauri 2 的 window.listen 走 ACL，capabilities 里
  // 少一条 core:event:allow-listen 就会被拒（2026-11-28 实际踩到，表现是「改完
  // 没保存，点关闭直接退出，一句提示都没有」）。只 console.error 在生产里等于没说。
  unlistenPromise.catch(error => {
    console.error('[saveGuard] 关窗监听没装上', error);
    logToFile('error', `关窗拦截注册失败（有未保存改动也不会提示）：${error?.message || error}`);
  });

  return {
    dispose: () => {
      document.removeEventListener('keydown', onKey, true);
      unlistenPromise.then(unlisten => unlisten?.()).catch(() => {});
    },
  };
}
