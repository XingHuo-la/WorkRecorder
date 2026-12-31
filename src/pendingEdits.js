/**
 * 草稿层：表格改动先进内存，按 Ctrl+S / 点「保存」才落库。
 *
 * 这个模块只回答两个问题，别的地方不许再各算一遍：
 *   1. 现在有没有改动没落库（决定工具栏「● 保存」与状态条）
 *   2. 某一行的值是不是已经回到库里的样子（撤销回原位之后不该还挂着「未保存」）
 *
 * 第 2 条靠「基线」：每行记一份「已落库样子」的签名（键排序后的 JSON），不存第二份
 * values —— 单元格的值本来就在 state.rows 里，再整份拷一份等于白白翻倍。
 *
 * 曾经的 bug：只记「写过」不记「写回了原值」，所以改一格再按 Ctrl+Z，保存按钮上的
 * 圆点还在，用户以为没保存成功，其实库里本来就是那个值。
 */

/** 「这行的值」的指纹：键排序，避免对象键序不同被当成两次改动 */
export function valuesSignature(values) {
  const source = values && typeof values === 'object' ? values : {};
  return JSON.stringify(Object.keys(source).sort().map(key => [key, source[key]]));
}

const idOf = row => (row == null || row.id == null ? '' : String(row.id));

/**
 * @param {{onChange?: (dirty:boolean)=>void}} [opts] onChange 每次草稿变动都调，UI 用它刷按钮
 */
export function createPendingEdits({ onChange } = {}) {
  /** rowId → row（值已经是内存里的最新态） */
  const drafts = new Map();
  /** rowId → 已落库签名 */
  const baseline = new Map();

  function emit() {
    if (typeof onChange === 'function') onChange(drafts.size > 0);
  }

  return {
    get size() {
      return drafts.size;
    },
    get dirty() {
      return drafts.size > 0;
    },
    /** 待落库的行，按入队顺序 */
    rows: () => [...drafts.values()],
    has: id => drafts.has(String(id)),

    /**
     * 整份重读之后调用：以这次读到的值为新基线。
     * 顺手把「其实已经等于库里」的草稿划掉 —— 否则重读一次就永远脏着。
     */
    reset(rows) {
      baseline.clear();
      const alive = new Set();
      for (const row of rows || []) {
        const id = idOf(row);
        if (!id) continue;
        alive.add(id);
        baseline.set(id, valuesSignature(row.values));
      }
      for (const [id, row] of [...drafts]) {
        if (!alive.has(id) || valuesSignature(row?.values) === baseline.get(id)) drafts.delete(id);
      }
      emit();
    },

    /**
     * 第一次改这一行之前调（兜底）。已经在册的不覆盖 ——
     * 覆盖就等于「基线跟着改动往前走」，改完再撤回原值也永远显示未保存。
     */
    markBaseline(row) {
      const id = idOf(row);
      if (!id || baseline.has(id)) return;
      baseline.set(id, valuesSignature(row.values));
    },

    /**
     * 外部写入已经把这一行落库了（看板拖拽 / 卡片改标题等，绕过了本表的草稿层）。
     * 这一行如果本来就没有本表草稿，就把基线推到新值 —— 否则用户再改一格又改回原值，
     * 因为基线还停在外部写入之前，会永远显示「未保存」。
     * 有草稿的行保持旧基线：草稿里还有没落库的值，不能当成已保存。
     */
    syncExternal(row) {
      const id = idOf(row);
      if (!id || drafts.has(id)) return;
      baseline.set(id, valuesSignature(row?.values));
    },

    /**
     * 记一行草稿。值等于基线（撤销回原位 / 又手改回来）就直接划掉，不算脏。
     * @returns {boolean} 这一行现在算不算脏
     */
    write(row) {
      const id = idOf(row);
      if (!id) return false;
      if (baseline.has(id) && valuesSignature(row.values) === baseline.get(id)) {
        drafts.delete(id);
        emit();
        return false;
      }
      drafts.set(id, row);
      emit();
      return true;
    },

    /** 离开这张表（回库 / 关窗）时清空；基线一并丢掉，下次重读会重建 */
    clear() {
      drafts.clear();
      baseline.clear();
      emit();
    },

    /** 落库**之前**拍照：await 期间用户可能又改同一行，那时不能把新改动当已保存 */
    signatures() {
      const map = new Map();
      for (const [id, row] of drafts) map.set(id, valuesSignature(row?.values));
      return map;
    },

    /** 落库之后推进基线；只划掉「这段 await 里没再被改过」的那几行 */
    settle(saved) {
      for (const [id, signature] of saved instanceof Map ? saved : []) {
        baseline.set(id, signature);
        const row = drafts.get(id);
        if (row && valuesSignature(row.values) === signature) drafts.delete(id);
      }
      emit();
    },

    /** 调试用：当前基线（只读） */
    baselineOf: id => baseline.get(String(id)),
  };
}
