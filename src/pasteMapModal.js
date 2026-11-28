// 跨表粘贴前的「列对应」弹窗。
//
// 为什么必须有：两张表的列顺序往往不同，而单选 / 多选的 value 又是各表自己
// 生成的（`标签-随机后缀`）。按下标硬粘就是「A 表的处理方写进 B 表的时间列」，
// 选项还会显示成一串认不出的字符。让用户先看一眼对应关系，比事后解释便宜得多。
//
// 默认按**列顺序**对应（用户的第一直觉），另外给一个「按列名匹配」的快捷按钮：
// 两张表列名一样只是顺序不同时，一键就对上，不必一列一列点。
//
// 纯 DOM 实现，不依赖任何构建步骤，和 sheetPanels 里的弹层同一套 CSS 类。

import { escapeHtml } from './htmlUtils.js';

const TYPE_LABEL = {
  text: '文本',
  number: '数字',
  date: '日期',
  select: '单选',
  multi_select: '多选',
  checkbox: '勾选',
  attachment: '附件',
  relation: '关联',
};

function typeText(type) {
  return TYPE_LABEL[type] || type || '';
}

/**
 * @param {object} input
 * @param {{dc:number,label:string,type:string}[]} input.source 来源列（按 dc 升序）
 * @param {object[]} input.target 目标表的可见字段（顺序 = 屏幕顺序）
 * @returns {Promise<{dc:number, field:object}[]|null>} null = 用户取消
 */
export function openPasteMapModal({ source, target } = {}) {
  return new Promise(resolve => {
    const sources = (Array.isArray(source) ? source : []).filter(Boolean);
    const fields = (Array.isArray(target) ? target : []).filter(Boolean);
    if (!sources.length || !fields.length) {
      resolve(null);
      return;
    }

    const overlay = document.createElement('div');
    overlay.className = 'custom-modal-overlay';
    // 要盖住表格自己的浮层（那些是 9999 级），又不想抢日历（20000）
    overlay.style.zIndex = '12000';

    const headCells = ['来源列', '类型', '', '粘贴到']
      .map(text => `<th style="text-align:left;padding:4px 8px;font-size:11px;color:var(--text-muted);font-weight:600;">${text}</th>`)
      .join('');

    const bodyRows = sources.map((col, index) => {
      const fallback = index < fields.length ? fields[index] : null;
      const options = [
        '<option value="">不粘贴</option>',
        ...fields.map(field => {
          const selected = fallback && String(fallback.key) === String(field.key) ? ' selected' : '';
          const label = `${field.label || field.key}（${typeText(field.type)}）`;
          return `<option value="${escapeHtml(field.key)}"${selected}>${escapeHtml(label)}</option>`;
        }),
      ].join('');
      return `
        <tr>
          <td style="padding:6px 8px;font-size:13px;color:var(--text-main);">${escapeHtml(col.label || '（未命名列）')}</td>
          <td style="padding:6px 8px;font-size:12px;color:var(--text-muted);">${escapeHtml(typeText(col.type))}</td>
          <td style="padding:6px 8px;color:var(--text-muted);">→</td>
          <td style="padding:6px 8px;"><select class="sh-input" data-dc="${Number(col.dc)}" style="width:100%;min-width:190px;">${options}</select></td>
        </tr>`;
    }).join('');

    overlay.innerHTML = `
      <div class="custom-modal" style="width:640px;max-width:94vw;">
        <h3 style="margin:0 0 6px;color:var(--text-main);font-size:16px;">粘贴到另一张表：确认列的对应关系</h3>
        <p style="margin:0 0 14px;color:var(--text-muted);font-size:12px;line-height:1.6;">
          复制的内容来自另一张表，两张表的列不一定对得上。默认按<b>列顺序</b>对应，你可以逐列改；
          选「不粘贴」这一列就跳过。单选 / 多选会按<b>选项名</b>对齐，不会串内容。
        </p>
        <div style="max-height:46vh;overflow:auto;border:1px solid var(--border-medium);border-radius:8px;">
          <table style="width:100%;border-collapse:collapse;">
            <thead><tr style="background:var(--overlay-light);">${headCells}</tr></thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </div>
        <div style="display:flex;justify-content:flex-end;align-items:center;gap:10px;margin-top:18px;border-top:1px dashed var(--border-medium);padding-top:14px;">
          <button type="button" data-act="byname" class="btn btn-ghost" style="width:auto;padding:8px 14px;margin:0;">按列名匹配</button>
          <span style="flex:1;"></span>
          <button type="button" data-act="cancel" class="btn btn-ghost" style="width:auto;padding:8px 16px;margin:0;">取消</button>
          <button type="button" data-act="apply" class="btn btn-primary" style="width:auto;padding:8px 20px;margin:0;">应用</button>
        </div>
      </div>`;

    let done = false;
    const finish = pairs => {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(pairs);
    };

    const onKey = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      finish(null);
    };

    const selectOf = dc => overlay.querySelector(`select[data-dc="${dc}"]`);

    function applyByName() {
      sources.forEach((col, index) => {
        const select = selectOf(Number(col.dc));
        if (!select) return;
        const wanted = String(col.label || '').trim().toLowerCase();
        const hit = fields.find(field => String(field.label || field.key).trim().toLowerCase() === wanted);
        // 找不到同名列就保留当前选择（多半是默认的「按顺序」那一项），不要清空
        if (hit) select.value = String(hit.key);
        else if (index >= fields.length) select.value = '';
      });
    }

    function collect() {
      const pairs = [];
      const used = new Set();
      overlay.querySelectorAll('select[data-dc]').forEach(select => {
        const key = select.value;
        if (!key) return;
        const field = fields.find(item => String(item.key) === String(key));
        if (!field) return;
        // 两个来源列指同一目标列 = 后写的覆盖前面的，纯属误操作，直接挡掉
        if (used.has(field.key)) return;
        used.add(field.key);
        pairs.push({ dc: Number(select.dataset.dc), field });
      });
      return pairs;
    }

    overlay.addEventListener('click', event => {
      if (event.target === overlay) { finish(null); return; }
      const act = event.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      if (act === 'cancel') { finish(null); return; }
      if (act === 'byname') { applyByName(); return; }
      if (act === 'apply') {
        const pairs = collect();
        finish(pairs.length ? pairs : null);
      }
    });

    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(overlay);
    overlay.querySelector('select')?.focus();
  });
}
