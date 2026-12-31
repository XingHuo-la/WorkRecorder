// 看板类型注册表：一个类型 = 一个能渲染「源条目」的形态。
//
// 现在只有 kanban；日历（calendar）是下一个 —— 它吃的是同一份 sources / entries，
// 所以加一个类型只改这里、加一个 boards/<name>.js，不碰板块、导航、数据层。
//
// 约定：render(host, props)，props 的形状见 boards/kanban.js 顶部。
// 新增类型时别把「配置 / 加载 / 写回」抄一份 —— 那些在 boardSources + boardHub。

import { renderKanban } from './boards/kanban.js';

export const BOARD_TYPES = {
  kanban: {
    id: 'kanban',
    name: '看板',
    icon: 'ic-kanban',
    // 列表页那一行小字：接入几张表、几列
    describe: board => `${(board.sources || []).length} 张表接入 · ${(board.columns || []).length} 列`,
    render: renderKanban,
  },
};

export function boardTypeOf(board) {
  return BOARD_TYPES[String(board?.type || 'kanban')] || BOARD_TYPES.kanban;
}
