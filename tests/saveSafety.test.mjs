import assert from 'node:assert/strict';
import { setSheetAdapter, saveRowValues, saveTableRow, TABLE_KIND_PRESET, CREATED_AT_KEY } from '../src/sheetStore.js';
// logger 初始化时需要注册窗口事件，本脚本不创建实际窗口。
globalThis.window = new EventTarget();
const { registerDirtySource, saveAllPending, hasPendingChanges, askBeforeLeave } = await import('../src/saveGuard.js');

// 自建表写 custom、有创建时间的更新和预置表写结构列都要检查实际更新行数。
const updates = [
  () => saveRowValues(11, {text:'正文'}),
  () => saveRowValues(11, {text:'正文',[CREATED_AT_KEY]:'2026-02-14'}),
  () => saveTableRow({kind:TABLE_KIND_PRESET}, {id:11,custom:'{}'}, {title:'正文'}),
];
for (const update of updates) {
  for (const count of [0,null]) {
    setSheetAdapter({dbExecute: async () => count});
    await assert.rejects(update, /未能更新记录/);
  }
  setSheetAdapter({dbExecute: async () => { throw new Error('写入失败'); }});
  await assert.rejects(update, /写入失败/);
  setSheetAdapter({dbExecute: async () => 1});
  await assert.doesNotReject(update);
}

// 点击“保存并继续”后，写入期间若用户仍有输入，不能把切页当作安全操作。
let pending = true;
let composing = true;
let retain = true;
const unregister = registerDirtySource({
  hasPending: () => pending,
  composing: () => composing,
  save: async () => { pending = retain; return true; },
});
assert.equal(await askBeforeLeave(), 'cancel');
composing = false;
assert.equal(await saveAllPending(), false);
assert.equal(hasPendingChanges(), true);
retain = false;
assert.equal(await saveAllPending(), true);
assert.equal(await askBeforeLeave(), 'proceed');
unregister();
console.log('预置表和自建表写入、保存后复核、组词期间离开保护通过');
