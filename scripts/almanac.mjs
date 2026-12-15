/**
 * 本地纯算法天文历法引擎（零外部依赖）：
 * - 基于 Meeus 低精度太阳/月球真黄经公式，按北京时间（UTC+8）计算：
 *   1) 真实月相（月龄、亮面比例、8 阶中文月相名与北半球受光 SVG 路径）
 *   2) 二十四节气（当前所处节气与交节当日判定，2000–2100 年交节误差约十余分钟）
 */

const DEG2RAD = Math.PI / 180;
const SYNODIC_MONTH_DAYS = 29.530588853;

// 以春分（太阳黄经 0°）为起点的二十四节气序列，每 15° 一个节气
export const SOLAR_TERMS = [
  "春分", "清明", "谷雨", "立夏", "小满", "芒种",
  "夏至", "小暑", "大暑", "立秋", "处暑", "白露",
  "秋分", "寒露", "霜降", "立冬", "小雪", "大雪",
  "冬至", "小寒", "大寒", "立春", "雨水", "惊蛰",
];

// 8 阶中文月相定义（供单测与预览器模拟器复用）
export const MOON_PHASE_PRESETS = [
  { key: "new", label: "新月", phase: 0.0 },
  { key: "waxing-crescent", label: "蛾眉月", phase: 0.125 },
  { key: "first-quarter", label: "上弦月", phase: 0.25 },
  { key: "waxing-gibbous", label: "盈凸月", phase: 0.375 },
  { key: "full", label: "满月", phase: 0.5 },
  { key: "waning-gibbous", label: "亏凸月", phase: 0.625 },
  { key: "last-quarter", label: "下弦月", phase: 0.75 },
  { key: "waning-crescent", label: "残月", phase: 0.875 },
];

function normalizeDeg(deg) {
  return ((deg % 360) + 360) % 360;
}

/**
 * 将 Date 转为儒略日（JD，UTC 基准）。
 */
export function toJulianDay(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const ms = Number.isNaN(d.getTime()) ? Date.now() : d.getTime();
  return ms / 86400000 + 2440587.5;
}

/**
 * 计算太阳视黄经（单位：度，0° = 春分，90° = 夏至，180° = 秋分，270° = 冬至）。
 * 采用 Meeus《Astronomical Algorithms》Ch.25 公式，精度约 0.01°。
 */
export function getSolarLongitude(date = new Date()) {
  const jd = toJulianDay(date);
  const T = (jd - 2451545.0) / 36525.0;

  // 太阳平黄经 L0 与平近点角 M
  const L0 = normalizeDeg(280.46646 + 36000.76983 * T + 0.0003032 * T * T);
  const M = normalizeDeg(357.52911 + 35999.05029 * T - 0.0001537 * T * T);
  const Mrad = M * DEG2RAD;

  // 中心差 C
  const C =
    (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(Mrad) +
    (0.019993 - 0.000101 * T) * Math.sin(2 * Mrad) +
    0.000289 * Math.sin(3 * Mrad);

  const trueLon = L0 + C;
  // 章动与光行差修正
  const omega = (125.04 - 1934.136 * T) * DEG2RAD;
  const apparentLon = trueLon - 0.00569 - 0.00478 * Math.sin(omega);

  return normalizeDeg(apparentLon);
}

/**
 * 计算月球地心黄经（单位：度），采用 Meeus Ch.47 主导周期项，精度约 0.3°（足以精准表达月相）。
 */
export function getLunarLongitude(date = new Date()) {
  const jd = toJulianDay(date);
  const T = (jd - 2451545.0) / 36525.0;

  // 月球平黄经 Lp、日地月距角 D、太阳平近点角 M、月球平近点角 Mp、纬度引数 F
  const Lp = normalizeDeg(218.3164477 + 481267.88123421 * T);
  const D = normalizeDeg(297.8501921 + 445267.1114034 * T) * DEG2RAD;
  const M = normalizeDeg(357.5291092 + 35999.0502909 * T) * DEG2RAD;
  const Mp = normalizeDeg(134.9633964 + 477198.8675055 * T) * DEG2RAD;
  const F = normalizeDeg(93.272095 + 483202.0175233 * T) * DEG2RAD;

  const deltaLon =
    6.288774 * Math.sin(Mp) +
    1.274027 * Math.sin(2 * D - Mp) +
    0.658314 * Math.sin(2 * D) +
    0.213618 * Math.sin(2 * Mp) -
    0.185116 * Math.sin(M) -
    0.114332 * Math.sin(2 * F) +
    0.058793 * Math.sin(2 * D - 2 * Mp) +
    0.057066 * Math.sin(2 * D - M - Mp) +
    0.053322 * Math.sin(2 * D + Mp) +
    0.045758 * Math.sin(2 * D - M);

  return normalizeDeg(Lp + deltaLon);
}

/**
 * 根据归一化月相角（0..1，0=新月，0.5=满月）映射为 8 阶中文月相名称与键值。
 */
export function classifyMoonPhase(phase) {
  const p = ((Number(phase) % 1) + 1) % 1;
  const deg = p * 360;
  if (deg < 12 || deg >= 348) return { key: "new", label: "新月" };
  if (deg < 78) return { key: "waxing-crescent", label: "蛾眉月" };
  if (deg < 102) return { key: "first-quarter", label: "上弦月" };
  if (deg < 168) return { key: "waxing-gibbous", label: "盈凸月" };
  if (deg < 192) return { key: "full", label: "满月" };
  if (deg < 258) return { key: "waning-gibbous", label: "亏凸月" };
  if (deg < 282) return { key: "last-quarter", label: "下弦月" };
  return { key: "waning-crescent", label: "残月" };
}

/**
 * 计算指定时刻的真实月相信息（支持传入 phaseOverride 供本地预览器切换 8 阶月相）。
 */
export function computeMoonPhase(date = new Date(), { phaseOverride } = {}) {
  let phase;
  if (typeof phaseOverride === "number" && Number.isFinite(phaseOverride)) {
    phase = ((phaseOverride % 1) + 1) % 1;
  } else {
    const sunLon = getSolarLongitude(date);
    const moonLon = getLunarLongitude(date);
    const elongation = normalizeDeg(moonLon - sunLon);
    phase = elongation / 360;
  }

  const angleRad = phase * 2 * Math.PI;
  const illumination = Number(((1 - Math.cos(angleRad)) / 2).toFixed(3));
  const ageDays = Number((phase * SYNODIC_MONTH_DAYS).toFixed(2));
  const { key, label } = classifyMoonPhase(phase);

  return {
    key,
    label,
    phase: Number(phase.toFixed(4)),
    illumination,
    ageDays,
    waxing: phase < 0.5,
  };
}

/**
 * 计算北京时间当日的二十四节气（含是否恰逢交节当日）。
 */
export function computeSolarTerm(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;

  // 算出该时刻所在北京时间自然日的起止 UTC 时间戳
  const cstMs = valid.getTime() + 8 * 3600 * 1000;
  const cstDay = new Date(cstMs);
  const startUtcMs =
    Date.UTC(cstDay.getUTCFullYear(), cstDay.getUTCMonth(), cstDay.getUTCDate(), 0, 0, 0) -
    8 * 3600 * 1000;
  const endUtcMs = startUtcMs + 24 * 3600 * 1000 - 1000;

  const startIdx = Math.floor(getSolarLongitude(new Date(startUtcMs)) / 15) % 24;
  const endIdx = Math.floor(getSolarLongitude(new Date(endUtcMs)) / 15) % 24;
  const nowIdx = Math.floor(getSolarLongitude(valid) / 15) % 24;

  // 若北京时间当日跨越 15° 整倍黄经，则当日即交节日，优先显示新交节气
  const isTermDay = startIdx !== endIdx;
  const index = isTermDay ? endIdx : nowIdx;

  return {
    index,
    name: SOLAR_TERMS[index],
    isTermDay,
  };
}

/**
 * 按北半球视角生成真实月相受光面 SVG 路径：
 * - 新月（phase 接近 0/1）：返回 kind="new"，由调用方绘制微弱地照暗环；
 * - 满月（phase 接近 0.5）：返回 kind="full"，由调用方绘制满圆；
 * - 其余阶段：外圆弧 + 椭圆明暗界线（Terminator）精确围合受光月面。
 */
export function buildMoonPhaseGeometry({ cx, cy, r = 4.8, phase = 0.125 }) {
  const p = ((Number(phase) % 1) + 1) % 1;
  if (p < 0.03 || p > 0.97) {
    return { kind: "new", litPath: "" };
  }
  if (Math.abs(p - 0.5) < 0.03) {
    return { kind: "full", litPath: "" };
  }

  const angle = p * 2 * Math.PI;
  const cosA = Math.cos(angle);
  const rx = Math.abs(cosA) * r;
  const x = cx.toFixed(2);
  const yTop = (cy - r).toFixed(2);
  const yBot = (cy + r).toFixed(2);
  const rStr = r.toFixed(2);
  const rxStr = rx.toFixed(2);

  const waxing = p < 0.5;
  // 上半月右侧受光（外弧顺时针 sweep=1）；下半月左侧受光（外弧逆时针 sweep=0）
  const outerSweep = waxing ? 1 : 0;

  let terminatorSegment;
  if (rx < 0.18) {
    // 接近上/下弦月时用直线避免退化椭圆弧
    terminatorSegment = `L ${x} ${yTop}`;
  } else {
    // 上半月：峨眉月（cosA>0）界线右凸 -> 底到顶逆时针 0；盈凸月（cosA<0）界线左凸 -> 顺时针 1
    // 下半月：亏凸月（cosA<0）界线右凸 -> 底到顶逆时针 0；残月（cosA>0）界线左凸 -> 顺时针 1
    const innerSweep = waxing ? (cosA > 0 ? 0 : 1) : cosA < 0 ? 0 : 1;
    terminatorSegment = `A ${rxStr} ${rStr} 0 0 ${innerSweep} ${x} ${yTop}`;
  }

  const litPath = `M ${x} ${yTop} A ${rStr} ${rStr} 0 0 ${outerSweep} ${x} ${yBot} ${terminatorSegment} Z`;
  return { kind: "phase", litPath };
}

/**
 * 将小时小数（0..24）格式化为 HH:MM（自动四舍五入到最近分钟并处理进位）。
 */
export function formatHourClock(hourFloat) {
  const safe = Number.isFinite(hourFloat) ? ((hourFloat % 24) + 24) % 24 : 0;
  const totalMins = Math.round(safe * 60) % (24 * 60);
  const hh = String(Math.floor(totalMins / 60)).padStart(2, "0");
  const mm = String(totalMins % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * 解析 ISO 本地时间串（如 "2026-12-15T07:14"）或 "HH:MM" 为小时小数（0..24）。
 */
export function parseClockToHour(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value >= 0 && value <= 24 ? value : null;
  }
  const str = String(value ?? "").trim();
  const matched = str.match(/(?:T|\s|^)(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!matched) return null;
  const hh = Number(matched[1]);
  const mm = Number(matched[2]);
  const ss = Number(matched[3] ?? 0);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh + mm / 60 + ss / 3600;
}

/**
 * 基于 NOAA / Meeus 太阳赤纬与均时差公式，计算指定日期在给定经纬度的真实日出、太阳正午与日落时刻。
 * 默认坐标为山东泰安（36.19°N, 117.12°E, UTC+8），大气折射按标准太阳上缘 -0.833° 计算，精度约 ±1 分钟。
 */
export function computeSunTimes(
  date = new Date(),
  { lat = 36.19, lon = 117.12, tzOffsetHours = 8 } = {}
) {
  const d = date instanceof Date ? date : new Date(date);
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;

  // 取北京时间当日 12:00 作为历元基准，避免跨 UTC 零点导致日期偏差
  const shifted = new Date(valid.getTime() + tzOffsetHours * 3600 * 1000);
  const noonUtcMs =
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(), 12, 0, 0) -
    tzOffsetHours * 3600 * 1000;
  const jd = noonUtcMs / 86400000 + 2440587.5;
  const T = (jd - 2451545.0) / 36525.0;

  // 太阳几何平黄经 L0、平近点角 M、地球轨道偏心率 e
  const L0 = normalizeDeg(280.46646 + T * (36000.76983 + 0.0003032 * T));
  const M = normalizeDeg(357.52911 + T * (35999.05029 - 0.0001537 * T));
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const Mrad = M * DEG2RAD;

  // 中心差与太阳视黄经
  const C =
    Math.sin(Mrad) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * Mrad) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * Mrad) * 0.000289;
  const trueLon = L0 + C;
  const omega = (125.04 - 1934.136 * T) * DEG2RAD;
  const apparentLon = (trueLon - 0.00569 - 0.00478 * Math.sin(omega)) * DEG2RAD;

  // 真黄赤交角（含章动修正）
  const meanObliq =
    23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const obliqCorr = (meanObliq + 0.00256 * Math.cos(omega)) * DEG2RAD;

  // 太阳赤纬 δ
  const sinDec = Math.sin(obliqCorr) * Math.sin(apparentLon);
  const dec = Math.asin(Math.max(-1, Math.min(1, sinDec)));

  // 均时差（单位：分钟）
  const y = Math.tan(obliqCorr / 2) ** 2;
  const L0rad = L0 * DEG2RAD;
  const eqTimeMin =
    4 *
    (180 / Math.PI) *
    (y * Math.sin(2 * L0rad) -
      2 * e * Math.sin(Mrad) +
      4 * e * y * Math.sin(Mrad) * Math.cos(2 * L0rad) -
      0.5 * y * y * Math.sin(4 * L0rad) -
      1.25 * e * e * Math.sin(2 * Mrad));

  // 真太阳正午（本地标准时小时）
  const solarNoonHour = (720 - 4 * lon - eqTimeMin + tzOffsetHours * 60) / 60;

  // 日出/日落半日弧时角（天顶距 90.833°）
  const latRad = lat * DEG2RAD;
  const zenithRad = 90.833 * DEG2RAD;
  const cosHA =
    Math.cos(zenithRad) / (Math.cos(latRad) * Math.cos(dec)) - Math.tan(latRad) * Math.tan(dec);
  const clampedCosHA = Math.max(-1, Math.min(1, cosHA));
  const haDeg = Math.acos(clampedCosHA) / DEG2RAD;
  const halfDayHours = (haDeg * 4) / 60;

  const sunriseHour = Math.max(0.5, Math.min(11.5, solarNoonHour - halfDayHours));
  const sunsetHour = Math.max(12.5, Math.min(23.0, solarNoonHour + halfDayHours));

  return {
    sunriseHour: Number(sunriseHour.toFixed(4)),
    solarNoonHour: Number(solarNoonHour.toFixed(4)),
    sunsetHour: Number(sunsetHour.toFixed(4)),
    sunrise: formatHourClock(sunriseHour),
    solarNoon: formatHourClock(solarNoonHour),
    sunset: formatHourClock(sunsetHour),
    source: "astronomy",
  };
}

/**
 * 合并 Open-Meteo 实时日出日落与本地天文算法：
 * 优先采用实时 API 返回的泰安日出/日落，并以日照中点作为太阳正午；无实时数据时无缝回退本地 NOAA 天文解。
 */
export function resolveSunTimes({
  now = new Date(),
  sunrise = null,
  sunset = null,
  lat = 36.19,
  lon = 117.12,
  tzOffsetHours = 8,
} = {}) {
  const liveRise = parseClockToHour(sunrise);
  const liveSet = parseClockToHour(sunset);
  if (
    liveRise !== null &&
    liveSet !== null &&
    liveRise >= 3 &&
    liveRise <= 10 &&
    liveSet >= 14 &&
    liveSet <= 22 &&
    liveSet - liveRise >= 6
  ) {
    const noon = (liveRise + liveSet) / 2;
    return {
      sunriseHour: Number(liveRise.toFixed(4)),
      solarNoonHour: Number(noon.toFixed(4)),
      sunsetHour: Number(liveSet.toFixed(4)),
      sunrise: formatHourClock(liveRise),
      solarNoon: formatHourClock(noon),
      sunset: formatHourClock(liveSet),
      source: "live",
    };
  }
  return computeSunTimes(now, { lat, lon, tzOffsetHours });
}
