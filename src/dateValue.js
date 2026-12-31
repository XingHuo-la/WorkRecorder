// 日期值的精度与格式化 —— 全应用唯一一份。
//
// 精度不另存标记，由字符串形状自证：
//   2026                        → year     只到年
//   2026-11                     → month    到月
//   2026-11-18                  → day      只到日
//   2026-11-18 16               → hour     到时
//   2026-11-18 16:30            → minute   到分
//   2026-11-18 16:30:22         → second   到秒
//   2026-11-18 16:30:22.123456  → micro    到微秒（系统生成的时间戳，见 stampValue.js）
//
// 为什么能不存标记：库里这一列本来就是 TEXT（预置表拆成 happened_date + happened_time
// 两个 TEXT 列也一样，秒就在 happened_time 里，读的时候拼回去），
// 所以「同一列里每格精度不同」在存储层今天就已经成立，不需要迁移、不需要加列。
//
// 反过来说，旧版把解析写死成「只认到分」（datePicker 的 parseValue 正则 + formatValue），
// 等于每次在选择器里点一下别的日子就把秒静默截掉 —— 库里已经有 42 条 HH:MM:SS 的值在等着被吃掉。
// 这一层存在的意义就是让「读 → 算 → 写」全程不丢精度。
//
// 微秒是第七档，但它**不是用户能选的档**：只由系统生成（record.created_at 的唯一性要求），
// 用户在选择器里动手改时间，改完就是那一格的真实精度（到秒）。

// 用户可以在选择器里主动选的档。微秒不在里面 —— 手编一个微秒值没有意义。
export const PRECISION_LEVELS = ['year', 'month', 'day', 'hour', 'minute', 'second'];
export const PRECISION_LABELS = { year: '年', month: '月', day: '日', hour: '时', minute: '分', second: '秒' };

// 值里可能出现的全部档位（含系统生成的微秒）。
export const VALUE_PRECISIONS = ['year', 'month', 'day', 'hour', 'minute', 'second', 'micro'];
export const MICRO_PRECISION = 'micro';

// 允许 1~2 位的月/日/时，是为了兜住手工粘进来的 `2026-1-5 9:30` 这类值。
// 小数秒 1~6 位都收：系统生成的是定长 6 位，手写 `.5` 也不该被当成非法。
// 年之后再往下一档就必须带连字符（`2026-11`、`2026-11-18`），时间用空格或 T 分隔。
const FULL = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2})(?:[ T](\d{1,2})(?::(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?)?)?)?)?$/;

export function pad2(value) {
  const num = Math.trunc(Math.abs(Number(value) || 0));
  return String(num).padStart(2, '0');
}

// 只认「用户能选的档」。micro 传进来会退回 fallback ——
// 选择器内部靠这个把微秒值当成「秒」来编辑。
export function normalizePrecision(value, fallback = 'minute') {
  if (PRECISION_LEVELS.includes(value)) return value;
  return PRECISION_LEVELS.includes(fallback) ? fallback : 'minute';
}

// 从值本身读精度；空值 / 认不出来时退回列默认。
export function precisionOf(value, fallback = 'minute') {
  const raw = String(value ?? '').trim();
  const match = FULL.exec(raw);
  if (!match) return normalizePrecision(fallback);
  if (match[7] != null) return MICRO_PRECISION;
  if (match[6] != null) return 'second';
  if (match[5] != null) return 'minute';
  if (match[4] != null) return 'hour';
  if (match[3] != null) return 'day';
  if (match[2] != null) return 'month';
  return 'year';
}

// 统一解析。认不出来时 hasValue=false，但 precision 仍然给一个（列默认），
// 选择器要用它决定初始显示哪几档。
export function parseDateValue(value, fallback = 'minute') {
  const raw = String(value ?? '').trim();
  const precision = precisionOf(raw, fallback);
  const match = FULL.exec(raw);
  if (!match) {
    return { hasValue: false, precision, year: null, month: null, day: null, hour: 0, minute: 0, second: 0, micro: 0 };
  }
  return {
    hasValue: true,
    precision,
    year: Number(match[1]),
    month: match[2] != null ? Number(match[2]) : null,
    day: match[3] != null ? Number(match[3]) : null,
    hour: match[4] != null ? Number(match[4]) : 0,
    minute: match[5] != null ? Number(match[5]) : 0,
    second: match[6] != null ? Number(match[6]) : 0,
    // 微秒段：手写 `.5` 按 500000 补齐语义（5 位 = 十万位），
    // 系统生成的永远是 6 位，两种都落在同一个数值空间里
    micro: match[7] != null ? Number(String(match[7]).padEnd(6, '0')) : 0,
  };
}

// 按精度拼回字符串。各档刻意只写自己那几段 —— 这是「这一格精度是哪一档」的唯一表达方式。
export function formatDateValue(parts, precision) {
  // micro 不在 PRECISION_LEVELS 里，不能走 normalizePrecision（会被降成 minute）
  if (precision === MICRO_PRECISION) {
    const base = `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
    const micro = Math.max(0, Math.trunc(Number(parts.micro) || 0));
    return `${base} ${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}.${String(micro).padStart(6, '0')}`;
  }
  const level = normalizePrecision(precision);
  if (level === 'year') return String(parts.year);
  if (level === 'month') return `${parts.year}-${pad2(parts.month)}`;
  const base = `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
  if (level === 'day') return base;
  if (level === 'hour') return `${base} ${pad2(parts.hour)}`;
  const hhmm = `${pad2(parts.hour)}:${pad2(parts.minute)}`;
  if (level === 'minute') return `${base} ${hhmm}`;
  return `${base} ${hhmm}:${pad2(parts.second)}`;
}

// 表格单元格就显示值本身 —— 不做任何加工。
//
// 走过两条弯路，都记在这里：
//  · 先显示成 11-18（省年份），结果「看得到月日、看不到年」；
//  · 再把整点写成 10时，又多了一层要背的规则。
// 值的标识就是它的字符串，照原样显示最省解释：2026-11-18 16:30:22 一眼就是这个值。
// 年份要不要省略不是渲染层该决定的事 —— 列窄了是列宽的问题，不是值的问题。
export function shortDateText(value) {
  return String(value ?? '').trim();
}

// 字段配置里「这一列的默认精度」：新键 precision 优先，
// 老键 dateOnly=true 读成 day（不改老数据，只做兼容读）。
export function fieldPrecisionOf(field) {
  let config = {};
  try {
    const parsed = field?.options ? JSON.parse(field.options) : null;
    if (parsed && typeof parsed === 'object') config = parsed;
  } catch (error) {
    config = {};
  }
  if (PRECISION_LEVELS.includes(config.precision)) return config.precision;
  return config.dateOnly === true ? 'day' : 'minute';
}

// 日历视图 / 新建行按「列默认精度」补出来的值形状：
// 只到年 → 2026、到月 → 2026-11、到日 → 2026-11-18，带时间的补 00:00(:00)。
export function dayValueForPrecision(field, dayKey) {
  const precision = fieldPrecisionOf(field);
  const day = String(dayKey ?? '').slice(0, 10);
  if (precision === 'year') return day.slice(0, 4);
  if (precision === 'month') return day.slice(0, 7);
  if (precision === 'day') return day;
  if (precision === 'hour') return `${day} 00`;
  return precision === 'second' ? `${day} 00:00:00` : `${day} 00:00`;
}
