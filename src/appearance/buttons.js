// 主题只保存稳定的操作名，选择器、按钮行为和可移动的边界都由应用提供。
const area = (id, label, selector, rows, layout = 'row') => ({
  id, label, selector, layout,
  items: rows.map(([key, name, target, tone='surface', kind='text']) =>
    ({ key, name, selector:selector+(layout==='single'?' ':' > ')+target,
       positionSelector:selector+' > '+target.split(' > ')[0], tone, kind })),
});
const slot = (key, label, selector) => [key,label,selector,null,'slot'];
const icon = (key, label, selector, tone='ghost') => [key,label,selector,tone,'icon'];
const applyPair = [['clear','清空','[data-clear]'],['apply','应用','[data-apply]','accent']];
export const areas = [
  area('library','表格首页','#table-library .lib-head-actions',[
    slot('search','搜索框','.lib-find'),['capture','记一笔','#lib-capture','accent'],['create','新建表格','#lib-new-sheet'],
  ]),
  area('tableRow','表格列表行','#table-library .lib-row',[
    slot('icon','表格图标','.lib-icon'),slot('name','表名与备注','.lib-main'),
    icon('star','收藏表格','.lib-star'),icon('more','表格菜单','.lib-more'),slot('open','进入箭头','.lib-chevron'),
  ],'tight'),
  area('sheetTitle','表格标题栏','.rec-detail-head',[
    icon('back','返回表库','#rec-back-btn'),slot('title','表格名称','#rec-title'),slot('count','数量','#rec-count'),
    slot('tools','附加工具','#base-table-tools'),icon('more','表格操作','#sheet-more-btn'),
  ],'tight'),
  area('sheet','表格工具栏','.sh-toolbar',[
    slot('history','撤销与重做','.undo-set'),
    ['fields','字段','[data-act="fields"]','ghost'],['filter','筛选','[data-act="filter"]','ghost'],
    ['sort','排序','[data-act="sort"]','ghost'],slot('space','弹性留白','.sh-tool-gap'),
    slot('search','搜索框','.sh-search'),['save','保存','[data-act="save"]','soft'],
    ['add','新建记录','[data-act="new-row"]','accent'],
  ]),
  area('quick','快速记录','.quick-capture-footer',[
    ['todo','转待办','#quick-add-todo','ghost'],['note','转笔记','#quick-save-note','ghost'],
    ['log','记流水','#quick-save-log','ghost'],['save','保存','#quick-capture-save','accent'],
  ]),
  area('quickTitle','快速记录标题栏','#capture-popover .composer-eyebrow',[
    slot('title','标题','.composer-eyebrow-label'),slot('status','草稿状态','#quick-capture-draft-status'),
    icon('close','收起','#capture-close'),
  ],'tight'),
  area('sidebar','侧栏分区','#workspace-view .sidebar',[
    slot('brand','品牌与收起按钮','.sidebar-brand'),['find','搜索','.sidebar-find > #cmdk-open-btn'],slot('links','导航','.nav-menu'),
    slot('recent','收藏和最近打开','#sheet-shortcuts'),slot('bottom','外观和设置','.sidebar-foot'),
  ],'stack'),
  area('brand','侧栏标题','.sidebar-brand',[
    slot('logo','图标','.sidebar-brand-mark'),slot('name','应用名称','.sidebar-brand-text'),icon('toggle','收起侧栏','#sidebar-toggle'),
  ],'tight'),
  area('navigation','侧栏导航','.sidebar .nav-menu',[
    ['table','表格','#nav-table','ghost','nav'],['boards','看板','#nav-boards','ghost','nav'],
    ['canvas','画布','#nav-board','ghost','nav'],['notes','笔记','#nav-notes','ghost','nav'],
  ],'column'),
  area('footer','侧栏底部','.sidebar-foot',[
    ['theme','外观','#theme-shortcut','ghost','nav'],['settings','设置','#nav-settings','ghost','nav'],
  ],'column'),
  area('views','表格视图','#view-bar',[
    slot('tabs','视图页签','#view-tabs'),['lock','拖动锁','#view-lock','ghost'],
    icon('more','视图操作','#view-more'),['add','新建视图','#view-add-btn'],
  ],'tight'),
  area('history','撤销与重做','.sh-toolbar .undo-set',[
    icon('undo','撤销','[data-undo="undo"]'),['undoList','撤销历史','[data-undo="undo-list"]','ghost','caret'],
    icon('redo','重做','[data-undo="redo"]'),['redoList','重做历史','[data-undo="redo-list"]','ghost','caret'],
  ],'joined'),
  area('chips','快捷筛选','.sh-quick .v4-chips',[
    ['all','全部','[data-quick="all"]','ghost'],['today','今天','[data-quick="today"]','ghost'],
    ['inbox','待整理','[data-quick="inbox"]','ghost'],
  ],'joined'),
  area('filter','筛选面板','.sh-filterpanel .sh-panel-foot',applyPair),
  area('sort','排序面板','.sh-sortpanel .sh-panel-foot',applyPair),
  area('noteList','笔记列表','.nt-list-head',[
    icon('find','筛选笔记','#note-search-toggle'),icon('folder','打开文件夹','#note-open-folder-btn'),
    icon('add','新建笔记','#note-new-btn','soft'),
  ],'tight'),
  area('notes','笔记视图','.nt-seg',[
    ['source','源码','[data-pane-opt="source"]','ghost'],['preview','预览','[data-pane-opt="preview"]','ghost'],
    ['split','双栏','[data-pane-opt="split"]','ghost'],
  ],'joined'),
  area('noteHead','笔记标题栏','.nt-doc-head-right',[
    slot('panes','视图切换','.nt-seg'),icon('more','更多操作','.nt-more-wrap > #note-more-btn'),
  ],'tight'),
  area('calendar','日历翻页','.vp-cal-nav',[
    icon('prev','上个月','[data-vp-step="-1"]','surface'),['today','今天','[data-vp-today]','soft'],
    icon('next','下个月','[data-vp-step="1"]','surface'),slot('title','月份','.vp-cal-title'),
  ],'tight'),
  ...[['boardList','看板','#bh-library','#bh-lib-new'],['canvasList','画布','#board-library','#bd-lib-new']]
    .map(([id,name,parent,button]) => area(id,name+'首页',parent+' .lib-head',[
      slot('title','标题','.lib-title'),slot('count','数量','.lib-count'),['create','新建'+name,'.lib-head-actions > '+button,'accent'],
    ])),
  area('canvas','画布工具','#bd-tools',[
    icon('select','选择','[data-bd-tool="select"]'),icon('note','便签','[data-bd-tool="note"]'),
    icon('connect','连线','[data-bd-tool="connect"]'),icon('pan','平移','[data-bd-tool="pan"]'),
  ],'joined'),
  area('zoom','画布缩放','.bd-zoom',[
    icon('out','缩小','#bd-zoom-out'),slot('level','缩放比例','#bd-zoom-label'),icon('in','放大','#bd-zoom-in'),
  ],'joined'),
  area('canvasBar','画布操作栏','.bd-bar',[
    icon('back','返回','#bd-back-btn'),slot('name','画布名称','#bd-board-name'),slot('state','保存状态','#bd-save'),
    slot('tools','绘图工具','#bd-tools'),slot('space','弹性留白','.bd-gap'),slot('zoom','缩放','.bd-zoom'),
    icon('fit','适应画布','#bd-fit-btn','surface'),['add','新建便签','#bd-new-btn','accent'],
  ],'tight'),
  area('board','看板工具栏','.bh-bar',[
    icon('back','返回','[data-bk-back]'),slot('title','看板名称','.bh-title'),slot('badge','类型标记','.bh-badge'),
    slot('count','数量','.bh-count'),slot('space','弹性留白','.bh-spacer'),slot('search','搜索框','[data-bk-search]'),
    ['config','配置','[data-bk-config]','soft'],
  ],'tight'),
  area('detail','记录详情底栏','.rd-foot',[
    icon('more','更多操作','[data-more]','surface'),['prev','上一条','[data-prev]'],['next','下一条','[data-next]'],
  ],'tight'),
  area('detailHeader','详情标题栏','.sh-drawer-head',[
    slot('title','标题','.sh-drawer-titles'),slot('size','显示方式','.rd-window-size'),
    slot('history','撤销与重做','.rd-undo'),icon('close','关闭','[data-close]'),
  ],'tight'),
  area('detailHistory','详情撤销与重做','.rd-undo .undo-set',[
    icon('undo','撤销','[data-undo="undo"]'),icon('redo','重做','[data-undo="redo"]'),
  ],'joined'),
  area('detailFields','详情字段','.rd-fields-head',[
    slot('title','字段标题','.rd-h'),['layout','卡片布局','[data-fields-config]'],
  ],'tight'),
  area('card','卡片布局','.cle-head-actions',[
    ['undo','撤销','[data-act="undo"]'],['reset','重置','[data-act="reset"]'],
    ['cancel','取消','[data-act="cancel"]'],['apply','应用','[data-act="apply"]','accent'],
  ]),
  area('block','卡片字段移动','.cle-actions:has([data-block-move])',[
    ['up','上移','[data-block-move="-1"]'],['down','下移','[data-block-move="1"]'],
  ],'tight'),
  area('pool','卡片分组','.cle-pane-pool',[
    slot('title','标题','.cle-pane-head'),slot('find','搜索框','.cle-search'),slot('fields','字段列表','.cle-pool'),
    ['group','新建分组','.cle-pane-foot > [data-act="add-section"]'],
  ],'stack'),
  area('modal','确认弹窗','#global-modal-overlay .modal-actions',[
    ['cancel','取消','#global-modal-cancel'],['confirm','确认','#global-modal-confirm','accent'],
  ]),
  area('leave','保存提示','.save-choices',[
    ['cancel','取消','[data-act="cancel"]'],['discard','不保存','[data-act="discard"]','danger'],
    ['save','保存并继续','[data-act="save"]','accent'],
  ]),
  area('data','设置 · 数据','.settings-data-actions',[
    ['folder','打开所在文件夹','#open-db-folder-btn'],['backup','备份数据库','#backup-db-btn','accent'],
    ['path','更改位置','#change-path-btn'],
  ]),
  area('tags','设置 · 标签','.settings-tag-create',[
    ['add','创建标签','#add-tag-btn','accent'],['cleanup','清理未使用','#cleanup-tags-btn'],
  ]),
  ...[['cleanup','自动清理','#cleanup-edit-mode','cleanup'],['rowHeight','行高上限','#auto-row-max-edit','auto-row-max']]
    .map(([id,name,parent,prefix]) => area(id,'设置 · '+name,parent,[
      ['cancel','取消','#'+prefix+'-cancel-btn'],['save','确定','#'+prefix+'-save-btn','accent'],
    ])),
  ...[['manage','主题','.settings-row-control:has(#theme-manage-btn)','#theme-manage-btn'],
      ['editCleanup','清理时间','#cleanup-display-mode','#cleanup-edit-btn'],
      ['editHeight','行高','#auto-row-max-display','#auto-row-max-edit-btn']]
    .map(([id,name,parent,button]) => area(id,'设置 · '+name,parent,[
      slot('value','当前值','span'),['edit',id==='manage'?'管理主题':'更改',button],
    ],'tight')),
  area('about','设置 · 更新','.settings-card-head:has(#check-update-btn)',[
    slot('icon','信息图标','.settings-card-icon'),slot('version','版本信息','div'),['update','检查更新','#check-update-btn','accent'],
  ]),
  area('entry','独立按钮对齐','body',[
    ['row','表尾新建记录','.sh-addrow','ghost'],
    ['condition','添加条件','.sh-filterpanel [data-add-filter]','soft'],
    ['config','配置接入','.bh-empty-btn','accent'],
  ],'single'),
];

export const finishes = { flat:'平面', satin:'柔光', raised:'浮雕', press:'印刷' };
export const tones = { accent:'实色', soft:'浅色', surface:'描边', ghost:'简洁' };
export const sizes = { small:'紧凑', normal:'标准', large:'宽松' };
export const alignments = { start:'靠左', center:'居中', end:'靠右' };
const object = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const choice = (table, key) => typeof key === 'string' && Object.hasOwn(table,key) ? key : undefined;
const number = (v, min, max, fallback) =>
  Number.isFinite(v) ? Math.round(Math.min(max,Math.max(min,v))) : fallback;

export function orderedItems(group, buttons) {
  const order = buttons.groups[group.id]?.order;
  // 编辑器会在返回的数组上拖动换位。默认顺序必须独立于正在编辑的草稿。
  if (!order) return group.items.slice();
  const remaining = new Map(group.items.map(item => [item.key,item]));
  const sorted = [];
  for (const key of order) {
    if (!remaining.has(key)) continue;
    sorted.push(remaining.get(key));
    remaining.delete(key);
  }
  return sorted.concat([...remaining.values()]);
}

// 只读取登记过的名称与受限的值。未知按钮、重复位置、旧包缺项均不影响可用性。
export function normalizeButtons(raw) {
  const input = object(raw);
  const buttons = {
    finish: choice(finishes,input.finish) || 'satin',
    size: choice(sizes,input.size) || 'normal',
    gap: number(input.gap,2,12,7),
    groups:{},
  };
  if (Number.isFinite(input.radius)) buttons.radius = number(input.radius,0,22);
  for (const group of areas) {
    const source = object(input.groups?.[group.id]);
    const g = {};
    if (group.layout !== 'single' && Array.isArray(source.order)) {
      g.order = source.order.slice(0,64);
      buttons.groups[group.id] = g;
      g.order = orderedItems(group,buttons).map(item=>item.key);
    }
    for (const item of group.items) {
      if (!item.tone) continue;
      const entry = object(source.items?.[item.key]);
      const style = {};
      if (item.tone !== 'danger' && choice(tones,entry.tone)) style.tone = entry.tone;
      if (choice(finishes,entry.finish)) style.finish = entry.finish;
      if (choice(sizes,entry.size)) style.size = entry.size;
      if (group.layout === 'single' && choice(alignments,entry.align)) style.align = entry.align;
      if (Number.isFinite(entry.radius)) style.radius = number(entry.radius,0,22);
      if (item.tone !== 'danger' && typeof entry.color === 'string' && /^#[0-9a-f]{6}$/i.test(entry.color)) style.color = entry.color;
      if (Object.keys(style).length) (g.items ??= {})[item.key] = style;
    }
    if (g.items || g.order) buttons.groups[group.id] = g;
  }
  return buttons;
}
