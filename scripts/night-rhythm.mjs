import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildMoonPhaseGeometry,
  computeMoonPhase,
  formatHourClock,
  resolveSunTimes,
} from "./almanac.mjs";
import { resolveTimePeriod } from "./scene-engine.mjs";
import {
  CARD_RADIUS,
  FONT_MONO,
  FONT_SANS,
  THEME_TOKENS,
  escapeXml,
} from "./theme-tokens.mjs";

const WIDTH = 840;
const HEIGHT = 158;

const PERIOD_META = {
  dawn: {
    label: "破晓",
    darkGlow: "#f0b484",
    lightGlow: "#d6844b",
    celestialDark: "#f5c28b",
    celestialLight: "#cf7d3e",
    skyDarkTop: "#25293a",
    skyLightTop: "#f7ede2",
  },
  day: {
    label: "白昼",
    darkGlow: "#e6a96b",
    lightGlow: "#c27b3c",
    celestialDark: "#f2c97d",
    celestialLight: "#d48d36",
    skyDarkTop: "#221e19",
    skyLightTop: "#fbf3e8",
  },
  dusk: {
    label: "黄昏",
    darkGlow: "#e8925a",
    lightGlow: "#c96d38",
    celestialDark: "#f09b62",
    celestialLight: "#c86a34",
    skyDarkTop: "#281e2a",
    skyLightTop: "#f7e8dc",
  },
  night: {
    label: "深夜",
    darkGlow: "#5b8ce6",
    lightGlow: "#3c5f9e",
    celestialDark: "#74b3ff",
    celestialLight: "#2d6bb3",
    skyDarkTop: "#11192a",
    skyLightTop: "#eaeff7",
  },
};

const WEATHER_LABELS = {
  clear: "晴",
  cloudy: "阴",
  fog: "雾",
  rain: "雨",
  snow: "雪",
};

/**
 * 判断北京时间小时数是否属于深夜时段（22:00–04:59）。
 */
export function isNightHour(hour) {
  return hour >= 22 || hour < 5;
}

/**
 * 按北京时间（UTC+8）统计 0–23 每个小时的提交分布、峰值小时与深夜占比。
 */
export function computeHourlyDistribution(commits = []) {
  const buckets = new Array(24).fill(0);
  let total = 0;
  let nightTotal = 0;

  for (const commit of commits) {
    const d = new Date(commit?.date);
    if (Number.isNaN(d.getTime())) continue;
    const cstHour = (d.getUTCHours() + 8) % 24;
    buckets[cstHour] += 1;
    total += 1;
    if (isNightHour(cstHour)) {
      nightTotal += 1;
    }
  }

  let peakHour = 0;
  let peakCount = 0;
  for (let h = 0; h < 24; h += 1) {
    if (buckets[h] > peakCount) {
      peakCount = buckets[h];
      peakHour = h;
    }
  }

  return {
    buckets,
    total,
    nightTotal,
    nightRatio: total > 0 ? Math.round((nightTotal / total) * 100) : 0,
    peakHour,
    peakCount,
  };
}

/**
 * 使用 Fritsch-Carlson 单调三次 Hermite 样条平滑连接 24 小时节点，
 * 彻底消除零基线处的下冲凹陷与尖刺过冲，保证曲线贴合地平线且过渡自然。
 */
function buildMonotoneCurvePath(points) {
  const n = points.length;
  if (n === 0) return "";
  if (n === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;

  const dx = [];
  const slopes = [];
  for (let i = 0; i < n - 1; i += 1) {
    const stepX = points[i + 1].x - points[i].x;
    dx.push(stepX);
    slopes.push((points[i + 1].y - points[i].y) / stepX);
  }

  const tangents = new Array(n).fill(0);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i += 1) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (slopes[i - 1] + slopes[i]) / 2;
    }
  }

  // Fritsch-Carlson 单调性限幅，防止任意区间产生非单调鼓包
  for (let i = 0; i < n - 1; i += 1) {
    const s = slopes[i];
    if (s === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / s;
      const b = tangents[i + 1] / s;
      const norm = Math.hypot(a, b);
      if (norm > 3) {
        const scale = 3 / norm;
        tangents[i] = scale * a * s;
        tangents[i + 1] = scale * b * s;
      }
    }
  }

  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const h = dx[i];
    const cp1x = p1.x + h / 3;
    const cp1y = p1.y + (tangents[i] * h) / 3;
    const cp2x = p2.x - h / 3;
    const cp2y = p2.y - (tangents[i + 1] * h) / 3;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

/**
 * 计算北京时间的小数小时（0..24），用于在天球轨道上定位当前实时天体。
 */
function getCstFloatHour(now) {
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) return 0;
  const shifted = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  return shifted.getUTCHours() + shifted.getUTCMinutes() / 60;
}

/**
 * 从实时气象文本（如 "泰安 18:10 · 小雨 7°C"）中提取简洁天气词（如 "小雨"），避免顶部遥测过长。
 */
function extractShortWeather(weatherNote, fallbackKind) {
  const text = String(weatherNote ?? "").trim();
  const matched = text.match(/·\s*([^\s·\d-]+)/);
  if (matched && matched[1]) {
    return matched[1];
  }
  return WEATHER_LABELS[fallbackKind] ?? "晴";
}

/**
 * 构建天穹气象微动效图层：与封面/尾封共用泰安实时时段与 5 种天气状态。
 */
function buildSkyAtmosphereLayer({
  theme,
  timePeriod,
  weatherKind,
  leftX,
  rightX,
  baseY,
  blurCloudId,
  blurFogId,
  snowGradId,
  rainGradId,
}) {
  const isDark = theme !== "light";
  const layers = [];

  // 1. 晴朗或夜晚背景微弱星尘（仅在夜间区域或深夜全天穹呈现）
  if (weatherKind === "clear" || (timePeriod === "night" && weatherKind === "cloudy")) {
    const nightOnlyStars = [
      [58, 52, 1.0, 4.1, -1.2],
      [96, 66, 0.85, 5.3, -3.4],
      [142, 49, 1.15, 4.7, -0.8],
      [182, 62, 0.8, 6.1, -2.5],
      [718, 54, 0.9, 4.9, -1.9],
      [756, 47, 1.15, 5.7, -4.1],
      [792, 65, 0.95, 4.3, -0.4],
    ];
    const midSkyStars =
      timePeriod === "night" && weatherKind === "clear"
        ? [
            [274, 48, 0.9, 5.1, -2.1],
            [356, 56, 1.05, 4.4, -3.2],
            [452, 46, 0.85, 5.9, -1.0],
            [548, 53, 1.0, 4.6, -2.8],
            [638, 49, 0.9, 5.5, -0.6],
          ]
        : [];
    const stars = [...nightOnlyStars, ...midSkyStars];
    const starColor = isDark ? "#dbe9ff" : "#5a7db5";
    const starBaseOpacity = isDark ? 0.58 : 0.34;
    layers.push(
      `<g class="rhythm-stars">${stars
        .map(
          ([x, y, r, dur, delay]) =>
            `<circle class="rhythm-star" cx="${x}" cy="${y}" r="${r}" fill="${starColor}" opacity="${starBaseOpacity}" style="animation-duration:${dur}s;animation-delay:${delay}s" />`
        )
        .join("")}</g>`
    );
  }

  // 2. 多云 / 阴天：柔和飘移的高空薄云层
  if (weatherKind === "cloudy") {
    const cloudFill = isDark ? "#9fb3cc" : "#8b9cb5";
    const cloudOpacity = isDark ? 0.14 : 0.2;
    layers.push(`<g class="rhythm-wx-cloudy" filter="url(#${blurCloudId})">
      <ellipse class="rhythm-cloud-a" cx="210" cy="54" rx="115" ry="13" fill="${cloudFill}" opacity="${cloudOpacity}" />
      <ellipse class="rhythm-cloud-b" cx="520" cy="48" rx="145" ry="15" fill="${cloudFill}" opacity="${(cloudOpacity * 0.9).toFixed(2)}" />
      <ellipse class="rhythm-cloud-a" cx="725" cy="60" rx="95" ry="12" fill="${cloudFill}" opacity="${(cloudOpacity * 0.8).toFixed(2)}" />
    </g>`);
  }

  // 3. 雾天：贴近地平线缓缓呼吸漂移的低空薄雾带
  if (weatherKind === "fog") {
    const fogFill = isDark ? "#b8c7db" : "#a3b0c2";
    layers.push(`<g class="rhythm-wx-fog" filter="url(#${blurFogId})">
      <ellipse class="rhythm-fog-a" cx="290" cy="${baseY - 12}" rx="250" ry="16" fill="${fogFill}" opacity="${isDark ? "0.17" : "0.24"}" />
      <ellipse class="rhythm-fog-b" cx="590" cy="${baseY - 18}" rx="230" ry="15" fill="${fogFill}" opacity="${isDark ? "0.14" : "0.20"}" />
    </g>`);
  }

  // 4. 雨天：11° 微斜雨丝 + 地平线细微水晕（与封面/尾封雨景呼应）
  if (weatherKind === "rain") {
    const drops = [
      [88, 16, 1.35, -0.4, 0.42],
      [148, 22, 1.15, -0.9, 0.56],
      [212, 18, 1.55, -1.2, 0.46],
      [276, 24, 1.22, -0.2, 0.58],
      [344, 15, 1.68, -1.5, 0.38],
      [412, 21, 1.28, -0.7, 0.54],
      [478, 17, 1.48, -1.1, 0.44],
      [542, 23, 1.18, -0.5, 0.6],
      [608, 16, 1.62, -1.4, 0.4],
      [672, 20, 1.32, -0.3, 0.52],
      [738, 18, 1.44, -0.8, 0.48],
      [786, 15, 1.58, -1.3, 0.4],
    ];
    const rippleColor = isDark ? "#8cc2ff" : "#3a76bd";
    const ripples = [
      [176, 2.6, -0.5],
      [438, 3.1, -1.8],
      [684, 2.8, -1.1],
    ];
    layers.push(`<g class="rhythm-wx-rain">${drops
      .map(([x, len, dur, delay, op]) => {
        const dx = -(len * 0.194).toFixed(1);
        return `<line class="rhythm-raindrop" x1="${x}" y1="36" x2="${(x + Number(dx)).toFixed(1)}" y2="${36 + len}" stroke="url(#${rainGradId})" stroke-width="${len > 20 ? "1.15" : "0.85"}" stroke-linecap="round" opacity="${isDark ? op : (op * 0.85).toFixed(2)}" style="animation-duration:${dur}s;animation-delay:${delay}s" />`;
      })
      .join("")}${ripples
      .map(
        ([rx, dur, delay]) =>
          `<ellipse class="rhythm-ripple" cx="${rx}" cy="${baseY}" rx="7" ry="1.8" fill="none" stroke="${rippleColor}" stroke-width="0.9" style="animation-duration:${dur}s;animation-delay:${delay}s" />`
      )
      .join("")}</g>`);
  }

  // 5. 雪天：柔焦径向渐变雪粒轻缓飘落（无硬圆点）
  if (weatherKind === "snow") {
    const flakes = [
      [74, 2.4, 6.8, -1.2, "a"],
      [154, 3.1, 7.9, -4.5, "b"],
      [236, 2.2, 6.2, -2.8, "a"],
      [318, 3.6, 8.6, -5.9, "b"],
      [402, 2.5, 7.1, -0.7, "a"],
      [486, 3.2, 8.3, -3.6, "b"],
      [564, 2.3, 6.5, -2.1, "a"],
      [646, 3.5, 9.1, -6.4, "b"],
      [722, 2.6, 7.4, -1.5, "a"],
      [784, 2.9, 8.0, -4.8, "b"],
    ];
    layers.push(`<g class="rhythm-wx-snow">${flakes
      .map(
        ([x, r, dur, delay, kind]) =>
          `<circle class="rhythm-flake-${kind}" cx="${x}" cy="34" r="${r}" fill="url(#${snowGradId})" opacity="${isDark ? "0.78" : "0.68"}" style="animation-duration:${dur}s;animation-delay:${delay}s" />`
      )
      .join("")}</g>`);
  }

  return layers.join("\n  ");
}

/**
 * 渲染实时天体图标：深夜按天文算法精确绘制今晚真实月相（新月地照环 / 8 阶盈亏 / 满月）；
 * 破晓、白昼与黄昏绘制微光太阳。
 */
function renderCelestialMarker({ x, y, timePeriod, color, isDark, moonPhase }) {
  const cx = x.toFixed(1);
  const cy = y.toFixed(1);

  if (timePeriod === "night") {
    const phaseInfo = moonPhase ?? computeMoonPhase();
    const r = 4.8;
    const geo = buildMoonPhaseGeometry({ cx: x, cy: y, r, phase: phaseInfo.phase });
    const shadowFill = isDark ? "#141d2e" : "#dfe6f0";
    const rimStroke = color;
    const haloScale = geo.kind === "new" ? 0.55 : geo.kind === "full" ? 1.15 : 1.0;

    let moonBody;
    if (geo.kind === "new") {
      // 新月：微弱地照暗圆 + 细腻轮廓光环，保证在天轨上清晰可辨
      moonBody = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${shadowFill}" stroke="${rimStroke}" stroke-width="0.95" stroke-opacity="0.72" />`;
    } else if (geo.kind === "full") {
      moonBody = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" />
    <circle cx="${(x - 1.1).toFixed(1)}" cy="${(y - 1.0).toFixed(1)}" r="1.9" fill="#ffffff" opacity="${isDark ? "0.28" : "0.42"}" />`;
    } else {
      moonBody = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${shadowFill}" stroke="${rimStroke}" stroke-width="0.6" stroke-opacity="0.32" />
    <path class="rhythm-moon-lit" d="${geo.litPath}" fill="${color}" />`;
    }

    return `<g class="rhythm-celestial" data-moon-phase="${phaseInfo.key}">
    <circle class="rhythm-pulse-outer" cx="${cx}" cy="${cy}" r="11.5" fill="${color}" opacity="${(
      (isDark ? 0.14 : 0.12) * haloScale
    ).toFixed(2)}" />
    <circle class="rhythm-pulse-inner" cx="${cx}" cy="${cy}" r="7.2" fill="${color}" opacity="${(
      (isDark ? 0.22 : 0.18) * haloScale
    ).toFixed(2)}" />
    ${moonBody}
  </g>`;
  }

  // 破晓 / 白昼 / 黄昏：太阳核心 + 双层呼吸光晕
  const coreR = timePeriod === "day" ? 3.8 : 4.1;
  return `<g class="rhythm-celestial">
    <circle class="rhythm-pulse-outer" cx="${cx}" cy="${cy}" r="12.5" fill="${color}" opacity="${isDark ? "0.14" : "0.12"}" />
    <circle class="rhythm-pulse-inner" cx="${cx}" cy="${cy}" r="7.5" fill="${color}" opacity="${isDark ? "0.24" : "0.20"}" />
    <circle cx="${cx}" cy="${cy}" r="${coreR}" fill="${color}" />
    <circle cx="${cx}" cy="${cy}" r="${(coreR * 0.5).toFixed(1)}" fill="#ffffff" opacity="${isDark ? "0.62" : "0.75"}" />
  </g>`;
}

/**
 * 渲染「24h 昼夜星轨」SVG（明暗独立双版 + 泰安实时时段/天气联动）：
 * - 单调三次 Hermite 样条平滑呈现真实 24 小时提交频次，零基线紧贴地平线无下冲；
 * - 背景天穹与实时天体（日/月）联动泰安当前时段与天气，同步呈现晴/阴/雾/雨/雪微动效；
 * - 实时子午线精准标出当前北京时间位置，并自动避让峰值星标避免重叠；
 * - 内置一次性的光轨绘制出场动画与柔和星芒呼吸，完整支持 prefers-reduced-motion。
 */
export function renderNightRhythmSvg(
  commits = [],
  {
    theme = "dark",
    now = new Date(),
    timePeriod,
    weatherKind = "clear",
    weatherNote = "",
    moonPhaseOverride,
    sunrise = null,
    sunset = null,
  } = {}
) {
  const isDark = theme !== "light";
  const palette = isDark ? THEME_TOKENS.dark : THEME_TOKENS.light;
  const dist = computeHourlyDistribution(commits);
  const maxVal = Math.max(dist.peakCount, 1);

  const sunTimes = resolveSunTimes({ now, sunrise, sunset });
  const resolvedPeriod =
    timePeriod && PERIOD_META[timePeriod]
      ? timePeriod
      : resolveTimePeriod(now, sunTimes);
  const resolvedWeather = WEATHER_LABELS[weatherKind] ? weatherKind : "clear";
  const periodMeta = PERIOD_META[resolvedPeriod];
  const moonPhase = computeMoonPhase(now, { phaseOverride: moonPhaseOverride });

  const leftX = 32;
  const rightX = 808;
  const plotW = rightX - leftX;
  const baseY = 124;
  const maxAmp = 54;

  const hourToX = (h) => leftX + (h / 23) * plotW;
  // 天球弧线以当日真实太阳正午（solarNoonHour）为天顶 y=52
  const orbitY = (h) =>
    77 - 25 * Math.cos((Math.PI * 2 * (h - sunTimes.solarNoonHour)) / 24);
  const isDaylightHour = (h) => h >= sunTimes.sunriseHour && h <= sunTimes.sunsetHour;

  // 1. 当前北京时间与实时天体坐标（坐标钳位在 [0, 23] 轴内，时钟显示精准无浮点截断）
  const rawCstFloat = getCstFloatHour(now);
  const cstFloat = Math.min(23, Math.max(0, rawCstFloat));
  const nowX = hourToX(cstFloat);
  const nowY = orbitY(cstFloat);
  const nowClock = formatHourClock(rawCstFloat);
  const celestialColor = isDark ? periodMeta.celestialDark : periodMeta.celestialLight;
  const glowColor = isDark ? periodMeta.darkGlow : periodMeta.lightGlow;

  // 2. 天球轨道拆分：已走过（实线微亮）+ 未到达（虚线）
  const splitSamples = 64;
  const elapsedPts = [];
  const futurePts = [];
  for (let i = 0; i <= splitSamples; i += 1) {
    const h = (i / splitSamples) * 23;
    const pt = `${hourToX(h).toFixed(1)} ${orbitY(h).toFixed(1)}`;
    if (h <= cstFloat) {
      elapsedPts.push(pt);
    } else {
      futurePts.push(pt);
    }
  }
  const nowPtStr = `${nowX.toFixed(1)} ${nowY.toFixed(1)}`;
  elapsedPts.push(nowPtStr);
  const elapsedOrbitPath =
    elapsedPts.length >= 2 ? `M ${elapsedPts.join(" L ")}` : "";
  const futureOrbitPath =
    futurePts.length >= 1 ? `M ${nowPtStr} L ${futurePts.join(" L ")}` : "";

  // 3. 24 小时真实提交数据点与单调三次平滑光轨
  const dataPoints = dist.buckets.map((count, hour) => ({
    hour,
    count,
    x: hourToX(hour),
    y: count === 0 ? baseY : baseY - Math.max(10, (count / maxVal) * maxAmp),
  }));

  const strokePath = buildMonotoneCurvePath(dataPoints);
  const areaPath = `${strokePath} L ${rightX} ${baseY} L ${leftX} ${baseY} Z`;

  // 4. 活跃星点（带柔和光晕 + 轻微呼吸闪烁；峰值绘制四角星芒）
  const starNodes = dataPoints
    .filter((pt) => pt.count > 0)
    .map((pt, idx) => {
      // 依据泰安当日真实日出/日落区分昼夜配色：夜间蓝色，日间橙色
      const color = isDaylightHour(pt.hour) ? palette.warm : palette.accent;
      const isPeak = dist.total > 0 && pt.hour === dist.peakHour;
      const rCore = +(2.3 + (pt.count / maxVal) * 1.6).toFixed(1);
      const rHalo = +(rCore * 2.6).toFixed(1);
      const dur = (4.2 + ((idx * 7) % 5) * 0.55).toFixed(2);
      const delay = -(idx * 0.65).toFixed(2);
      const cx = pt.x.toFixed(1);
      const cy = pt.y.toFixed(1);

      if (isPeak) {
        // 峰值星标：光晕 + 四角星芒
        const dStar = [
          `M ${cx} ${(pt.y - 6.5).toFixed(1)}`,
          `Q ${cx} ${cy} ${(pt.x + 6.5).toFixed(1)} ${cy}`,
          `Q ${cx} ${cy} ${cx} ${(pt.y + 6.5).toFixed(1)}`,
          `Q ${cx} ${cy} ${(pt.x - 6.5).toFixed(1)} ${cy}`,
          `Q ${cx} ${cy} ${cx} ${(pt.y - 6.5).toFixed(1)} Z`,
        ].join(" ");
        return `<g class="rhythm-node" style="animation-delay:${(0.35 + idx * 0.04).toFixed(2)}s">
    <circle cx="${cx}" cy="${cy}" r="${(rHalo + 2).toFixed(1)}" fill="${color}" opacity="${isDark ? "0.24" : "0.18"}" />
    <path d="${dStar}" fill="${color}" />
    <circle cx="${cx}" cy="${cy}" r="1.8" fill="#ffffff" opacity="0.88" />
  </g>`;
      }

      return `<g class="rhythm-node" style="animation-delay:${(0.28 + idx * 0.04).toFixed(2)}s">
    <circle cx="${cx}" cy="${cy}" r="${rHalo}" fill="${color}" opacity="${isDark ? "0.20" : "0.16"}" />
    <circle class="rhythm-star" cx="${cx}" cy="${cy}" r="${rCore}" fill="${color}" style="animation-duration:${dur}s;animation-delay:${delay}s" />
  </g>`;
    })
    .join("\n  ");

  // 5. 峰值标注与实时时刻标注（自动避让，杜绝文字碰撞）
  let peakMarkup = "";
  let peakX = -999;
  if (dist.total > 0) {
    const peakPt = dataPoints[dist.peakHour];
    peakX = peakPt.x;
    const peakColor = isDaylightHour(peakPt.hour) ? palette.warm : palette.accent;
    const peakText = `峰值 ${String(peakPt.hour).padStart(2, "0")}:00`;
    const pillW = 66;
    const pillX = Math.max(leftX, Math.min(rightX - pillW, peakPt.x - pillW / 2));
    const pillY = Math.max(40, peakPt.y - 29);
    peakMarkup = `<g class="rhythm-node" style="animation-delay:0.55s">
    <line x1="${peakPt.x.toFixed(1)}" y1="${(peakPt.y - 7).toFixed(1)}" x2="${peakPt.x.toFixed(1)}" y2="${(pillY + 15).toFixed(1)}" stroke="${peakColor}" stroke-width="1" opacity="0.72" />
    <rect x="${pillX.toFixed(1)}" y="${pillY.toFixed(1)}" width="${pillW}" height="15" rx="4" fill="${isDark ? "#131b26" : "#ffffff"}" stroke="${peakColor}" stroke-opacity="0.45" stroke-width="0.9" />
    <text class="peak-label" x="${(pillX + pillW / 2).toFixed(1)}" y="${(pillY + 10.6).toFixed(1)}" text-anchor="middle" fill="${peakColor}">${peakText}</text>
  </g>`;
  }

  // 实时「此刻」胶囊位置：优先贴在天体右侧，靠右边界或靠近峰值时自动翻到左侧
  const nowTagText = `此刻 ${nowClock}`;
  const nowTagW = 58;
  const nearPeakRight = Math.abs(nowX + 12 + nowTagW / 2 - peakX) < 58;
  const placeLeft = nowX > rightX - 78 || (nearPeakRight && nowX > leftX + 78);
  const nowTagX = placeLeft ? nowX - 11 - nowTagW : nowX + 11;
  const nowTagY = Math.max(42, Math.min(baseY - 22, nowY - 7.5));

  // 6. 依据真实日出/日落划分夜间翼区、晨昏虚线与 24 小时精密刻度尺
  const sunriseXNum = hourToX(sunTimes.sunriseHour);
  const solarNoonXNum = hourToX(sunTimes.solarNoonHour);
  const sunsetXNum = hourToX(sunTimes.sunsetHour);
  const nightLeftW = Math.max(0, sunriseXNum - leftX).toFixed(1);
  const nightRightX = sunsetXNum.toFixed(1);
  const nightRightW = Math.max(0, rightX - sunsetXNum).toFixed(1);

  // 水平昼夜渐变的实时百分比拐点（±2.5% 晨昏柔和过渡）
  const sunrisePct = (sunTimes.sunriseHour / 23) * 100;
  const sunsetPct = (sunTimes.sunsetHour / 23) * 100;
  const riseStartPct = Math.max(2, sunrisePct - 2.5).toFixed(1);
  const riseEndPct = Math.min(48, sunrisePct + 2.5).toFixed(1);
  const setStartPct = Math.max(52, sunsetPct - 2.5).toFixed(1);
  const setEndPct = Math.min(98, sunsetPct + 2.5).toFixed(1);

  const minorRulerTicks = Array.from({ length: 24 }, (_, h) => {
    const x = hourToX(h).toFixed(1);
    return `<line x1="${x}" y1="${baseY}" x2="${x}" y2="${baseY + 2.5}" stroke="${palette.divider}" stroke-width="1" opacity="0.72" />`;
  }).join("");

  const majorTickHours = [0, sunTimes.sunriseHour, sunTimes.solarNoonHour, sunTimes.sunsetHour, 23];
  const majorRulerTicks = majorTickHours
    .map((h) => {
      const x = hourToX(h).toFixed(1);
      return `<line x1="${x}" y1="${baseY}" x2="${x}" y2="${baseY + 5.2}" stroke="${palette.muted}" stroke-width="1.1" opacity="0.75" />`;
    })
    .join("");
  const rulerTicks = `${minorRulerTicks}${majorRulerTicks}`;

  const dawnX = sunriseXNum.toFixed(1);
  const duskX = sunsetXNum.toFixed(1);
  const tickSpecs = [
    [0, "00:00 午夜", "start", resolvedPeriod === "night"],
    [sunTimes.sunriseHour, `${sunTimes.sunrise} 日出`, "middle", resolvedPeriod === "dawn"],
    [sunTimes.solarNoonHour, `${sunTimes.solarNoon} 正午`, "middle", resolvedPeriod === "day"],
    [sunTimes.sunsetHour, `${sunTimes.sunset} 日落`, "middle", resolvedPeriod === "dusk"],
    [23, "23:00 深夜", "end", resolvedPeriod === "night"],
  ];
  const tickItems = tickSpecs
    .map(
      ([h, label, anchor, active]) =>
        `<text class="${active ? "tick-active" : "tick"}" x="${hourToX(h).toFixed(1)}" y="143" text-anchor="${anchor}"${active ? ` fill="${celestialColor}"` : ""}>${label}</text>`
    )
    .join("\n  ");

  // 7. 顶部极简副标题（说明曲线数值含义）与右侧紧凑遥测（深夜自动附带真实月相名）
  const shortWeather = extractShortWeather(weatherNote, resolvedWeather);
  const subtitleText = "近期提交时段分布 · UTC+8";
  const sceneSummary =
    resolvedPeriod === "night"
      ? `${periodMeta.label} · ${shortWeather} · ${moonPhase.label}`
      : `${periodMeta.label} · ${shortWeather}`;
  const metaRight =
    dist.total > 0
      ? `深夜 ${dist.nightRatio}% · 峰值 ${String(dist.peakHour).padStart(2, "0")}:00 · ${sceneSummary}`
      : `${sceneSummary} · 暂无近期提交样本`;
  const descSummary = `${sceneSummary} · 此刻 ${nowClock}`;

  // 唯一 ID，避免同一页面内联暗/浅双版产生 SVG id 冲突
  const skyGradId = `rhythm-sky-${theme}`;
  const domeGlowId = `rhythm-dome-${theme}`;
  const meridianGradId = `rhythm-meridian-${theme}`;
  const gradStrokeId = `rhythm-stroke-${theme}`;
  const gradFillId = `rhythm-fill-${theme}`;
  const maskVertId = `rhythm-fade-${theme}`;
  const areaMaskId = `rhythm-mask-${theme}`;
  const cardClipId = `rhythm-clip-${theme}`;
  const blurCloudId = `rhythm-blur-cloud-${theme}`;
  const blurFogId = `rhythm-blur-fog-${theme}`;
  const snowGradId = `rhythm-snow-flake-${theme}`;
  const rainGradId = `rhythm-rain-streak-${theme}`;

  const skyAtmosphere = buildSkyAtmosphereLayer({
    theme,
    timePeriod: resolvedPeriod,
    weatherKind: resolvedWeather,
    leftX,
    rightX,
    baseY,
    blurCloudId,
    blurFogId,
    snowGradId,
    rainGradId,
  });

  const domeOpacity =
    resolvedWeather === "rain" || resolvedWeather === "fog"
      ? isDark
        ? "0.14"
        : "0.10"
      : isDark
        ? "0.22"
        : "0.15";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-labelledby="title description">
  <title id="title">24h 昼夜提交星轨（UTC+8）</title>
  <desc id="description">${escapeXml(`近期提交时段分布（${descSummary}），${metaRight}`)}</desc>
  <defs>
    <clipPath id="${cardClipId}">
      <rect x="1" y="1" width="${WIDTH - 2}" height="${HEIGHT - 2}" rx="${CARD_RADIUS - 0.5}" />
    </clipPath>
    <!-- 顶部天穹时段渐变 -->
    <linearGradient id="${skyGradId}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${isDark ? periodMeta.skyDarkTop : periodMeta.skyLightTop}" stop-opacity="${isDark ? "0.78" : "0.72"}" />
      <stop offset="58%" stop-color="${palette.cardBg}" stop-opacity="0" />
    </linearGradient>
    <!-- 跟随当前天体坐标的局部天光晕染 -->
    <radialGradient id="${domeGlowId}" cx="${(nowX / WIDTH).toFixed(3)}" cy="${(nowY / HEIGHT).toFixed(3)}" r="0.34">
      <stop offset="0%" stop-color="${glowColor}" stop-opacity="${domeOpacity}" />
      <stop offset="55%" stop-color="${glowColor}" stop-opacity="${(Number(domeOpacity) * 0.28).toFixed(3)}" />
      <stop offset="100%" stop-color="${glowColor}" stop-opacity="0" />
    </radialGradient>
    <!-- 实时子午线垂直渐变 -->
    <linearGradient id="${meridianGradId}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${celestialColor}" stop-opacity="0.72" />
      <stop offset="100%" stop-color="${celestialColor}" stop-opacity="0.08" />
    </linearGradient>
    <!-- 沿 24 小时水平渐变：00:00-日出 夜间蓝 -> 日出-日落 日间橙 -> 日落-23:00 夜间蓝 -->
    <linearGradient id="${gradStrokeId}" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${palette.accent}" />
      <stop offset="${riseStartPct}%" stop-color="${palette.accent}" />
      <stop offset="${riseEndPct}%" stop-color="${palette.warm}" />
      <stop offset="${setStartPct}%" stop-color="${palette.warm}" />
      <stop offset="${setEndPct}%" stop-color="${palette.accent}" />
      <stop offset="100%" stop-color="${palette.accent}" />
    </linearGradient>
    <linearGradient id="${gradFillId}" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${palette.accent}" stop-opacity="${isDark ? "0.34" : "0.24"}" />
      <stop offset="${riseStartPct}%" stop-color="${palette.accent}" stop-opacity="${isDark ? "0.28" : "0.20"}" />
      <stop offset="${riseEndPct}%" stop-color="${palette.warm}" stop-opacity="${isDark ? "0.25" : "0.18"}" />
      <stop offset="${setStartPct}%" stop-color="${palette.warm}" stop-opacity="${isDark ? "0.25" : "0.18"}" />
      <stop offset="${setEndPct}%" stop-color="${palette.accent}" stop-opacity="${isDark ? "0.30" : "0.22"}" />
      <stop offset="100%" stop-color="${palette.accent}" stop-opacity="${isDark ? "0.34" : "0.24"}" />
    </linearGradient>
    <linearGradient id="${maskVertId}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="1" />
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.03" />
    </linearGradient>
    <mask id="${areaMaskId}">
      <rect x="${leftX}" y="40" width="${plotW}" height="${baseY - 40}" fill="url(#${maskVertId})" />
    </mask>
    <!-- 气象微动效滤镜与渐变 -->
    <filter id="${blurCloudId}" x="-40%" y="-80%" width="180%" height="260%">
      <feGaussianBlur stdDeviation="5" />
    </filter>
    <filter id="${blurFogId}" x="-40%" y="-80%" width="180%" height="260%">
      <feGaussianBlur stdDeviation="6.5" />
    </filter>
    <radialGradient id="${snowGradId}" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${isDark ? "#eef6ff" : "#7b93b3"}" stop-opacity="0.95" />
      <stop offset="55%" stop-color="${isDark ? "#d6e8ff" : "#8fa6c4"}" stop-opacity="0.45" />
      <stop offset="100%" stop-color="${isDark ? "#d6e8ff" : "#8fa6c4"}" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="${rainGradId}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${isDark ? "#9ecbff" : "#3a76bd"}" stop-opacity="0" />
      <stop offset="65%" stop-color="${isDark ? "#b8dcff" : "#3a76bd"}" stop-opacity="0.85" />
      <stop offset="100%" stop-color="${isDark ? "#e3f2ff" : "#255ea3"}" stop-opacity="0.2" />
    </linearGradient>
  </defs>
  <style>
    .card { fill: ${palette.cardBg}; stroke: ${palette.border}; }
    .title { fill: ${palette.title}; font: 600 13.5px ${FONT_SANS}; }
    .subtitle { fill: ${palette.muted}; font: 400 10.5px ${FONT_SANS}; }
    .meta { fill: ${palette.muted}; font: 500 10.5px ${FONT_MONO}; font-variant-numeric: tabular-nums; }
    .tick { fill: ${palette.muted}; font: 400 9.5px ${FONT_MONO}; }
    .tick-active { font: 600 9.5px ${FONT_MONO}; }
    .peak-label { font: 600 9.5px ${FONT_MONO}; }
    .now-label { font: 600 9px ${FONT_MONO}; }

    /* 光轨绘制与节点渐显（一次性优雅出场） */
    .rhythm-curve-stroke {
      stroke-dasharray: 1200;
      stroke-dashoffset: 1200;
      animation: rhythm-draw 1.15s cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    .rhythm-curve-area {
      opacity: 0;
      animation: rhythm-fade-in 0.85s ease-out 0.25s forwards;
    }
    .rhythm-node {
      opacity: 0;
      animation: rhythm-fade-in 0.55s ease-out forwards;
    }

    /* 天体呼吸光晕（纯透明度，无坐标漂移） */
    .rhythm-pulse-outer { animation: rhythm-breathe-outer 4.2s ease-in-out infinite; }
    .rhythm-pulse-inner { animation: rhythm-breathe-inner 4.2s ease-in-out infinite; }
    .rhythm-star { animation: rhythm-twinkle 4.8s ease-in-out infinite; }

    /* 天穹气象微动效 */
    .rhythm-cloud-a { animation: rhythm-cloud-drift-a 26s ease-in-out infinite alternate; }
    .rhythm-cloud-b { animation: rhythm-cloud-drift-b 32s ease-in-out infinite alternate; }
    .rhythm-fog-a { animation: rhythm-fog-sway-a 16s ease-in-out infinite alternate; }
    .rhythm-fog-b { animation: rhythm-fog-sway-b 20s ease-in-out infinite alternate; }
    .rhythm-raindrop { animation: rhythm-rain-fall 1.4s linear infinite; }
    .rhythm-ripple { animation: rhythm-ripple-fade 2.8s ease-out infinite; }
    .rhythm-flake-a { animation: rhythm-snow-a 7.2s linear infinite; }
    .rhythm-flake-b { animation: rhythm-snow-b 8.4s linear infinite; }

    @keyframes rhythm-draw { to { stroke-dashoffset: 0; } }
    @keyframes rhythm-fade-in { to { opacity: 1; } }
    @keyframes rhythm-breathe-outer {
      0%, 100% { opacity: 0.09; }
      50% { opacity: 0.22; }
    }
    @keyframes rhythm-breathe-inner {
      0%, 100% { opacity: 0.16; }
      50% { opacity: 0.32; }
    }
    @keyframes rhythm-twinkle {
      0%, 100% { opacity: 0.32; }
      50% { opacity: 0.92; }
    }
    @keyframes rhythm-cloud-drift-a {
      0% { transform: translateX(-28px); }
      100% { transform: translateX(34px); }
    }
    @keyframes rhythm-cloud-drift-b {
      0% { transform: translateX(26px); }
      100% { transform: translateX(-32px); }
    }
    @keyframes rhythm-fog-sway-a {
      0% { transform: translateX(-24px); opacity: 0.12; }
      100% { transform: translateX(26px); opacity: 0.22; }
    }
    @keyframes rhythm-fog-sway-b {
      0% { transform: translateX(20px); opacity: 0.18; }
      100% { transform: translateX(-22px); opacity: 0.10; }
    }
    @keyframes rhythm-rain-fall {
      0% { transform: translate(0px, -10px); opacity: 0; }
      12% { opacity: 0.65; }
      84% { opacity: 0.55; }
      100% { transform: translate(-17px, 88px); opacity: 0; }
    }
    @keyframes rhythm-ripple-fade {
      0% { opacity: 0; }
      25% { opacity: 0.42; }
      100% { opacity: 0; }
    }
    @keyframes rhythm-snow-a {
      0% { transform: translate(0px, -6px); opacity: 0; }
      15% { opacity: 0.78; }
      50% { transform: translate(-8px, 44px); }
      85% { opacity: 0.65; }
      100% { transform: translate(5px, 90px); opacity: 0; }
    }
    @keyframes rhythm-snow-b {
      0% { transform: translate(0px, -6px); opacity: 0; }
      15% { opacity: 0.72; }
      50% { transform: translate(9px, 44px); }
      85% { opacity: 0.6; }
      100% { transform: translate(-6px, 90px); opacity: 0; }
    }

    @media (prefers-reduced-motion: reduce) {
      .rhythm-curve-stroke { stroke-dashoffset: 0; animation: none; }
      .rhythm-curve-area, .rhythm-node { opacity: 1; animation: none; }
      .rhythm-pulse-outer, .rhythm-pulse-inner, .rhythm-star,
      .rhythm-cloud-a, .rhythm-cloud-b, .rhythm-fog-a, .rhythm-fog-b,
      .rhythm-raindrop, .rhythm-ripple, .rhythm-flake-a, .rhythm-flake-b {
        animation: none;
      }
    }
  </style>

  <!-- 卡片底板 -->
  <rect class="card" x="0.5" y="0.5" width="${WIDTH - 1}" height="${HEIGHT - 1}" rx="${CARD_RADIUS}" />

  <!-- 裁剪在圆角卡片内的实时天穹氛围层 -->
  <g clip-path="url(#${cardClipId})">
    <rect x="1" y="1" width="${WIDTH - 2}" height="${HEIGHT - 2}" fill="url(#${skyGradId})" />
    <rect x="1" y="1" width="${WIDTH - 2}" height="${HEIGHT - 2}" fill="url(#${domeGlowId})" />
    <!-- 实时夜间静谧翼区（00:00–日出 & 日落–23:59，夜间蓝微弱底纹） -->
    <rect x="${leftX}" y="40" width="${nightLeftW}" height="${baseY - 40}" fill="${palette.accent}" opacity="${isDark ? "0.055" : "0.045"}" />
    <rect x="${nightRightX}" y="40" width="${nightRightW}" height="${baseY - 40}" fill="${palette.accent}" opacity="${isDark ? "0.055" : "0.045"}" />
    <!-- 实时气象微动效（晴/阴/雾/雨/雪） -->
    ${skyAtmosphere}
  </g>

  <!-- 顶部标题 + 曲线数值说明 + 右侧紧凑统计与实况 -->
  <text class="title" x="24" y="25.5">24h 昼夜星轨</text>
  <text class="subtitle" x="116" y="25.2">${subtitleText}</text>
  <text class="meta" x="816" y="25" text-anchor="end">${escapeXml(metaRight)}</text>

  <!-- 晨昏分隔虚线与天球弧线（已走过实线 + 未到达虚线） -->
  <line x1="${dawnX}" y1="42" x2="${dawnX}" y2="${baseY}" stroke="${palette.divider}" stroke-width="1" stroke-dasharray="2 3" opacity="0.85" />
  <line x1="${duskX}" y1="42" x2="${duskX}" y2="${baseY}" stroke="${palette.divider}" stroke-width="1" stroke-dasharray="2 3" opacity="0.85" />
  ${elapsedOrbitPath ? `<path d="${elapsedOrbitPath}" fill="none" stroke="${celestialColor}" stroke-width="1.15" opacity="${isDark ? "0.42" : "0.38"}" />` : ""}
  ${futureOrbitPath ? `<path d="${futureOrbitPath}" fill="none" stroke="${palette.border}" stroke-width="1" stroke-dasharray="3 4" opacity="0.72" />` : ""}

  <!-- 地平基准线与 24 小时刻度尺 -->
  <line x1="${leftX}" y1="${baseY}" x2="${rightX}" y2="${baseY}" stroke="${palette.divider}" stroke-width="1" />
  ${rulerTicks}

  <!-- 提交光轨面积与平滑描边 -->
  <path class="rhythm-curve-area" d="${areaPath}" fill="url(#${gradFillId})" mask="url(#${areaMaskId})" />
  <path class="rhythm-curve-stroke" d="${strokePath}" fill="none" stroke="url(#${gradStrokeId})" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />

  <!-- 实时子午光束、天体图标（日/月）与此刻标牌 -->
  <line x1="${nowX.toFixed(1)}" y1="${(nowY + 6).toFixed(1)}" x2="${nowX.toFixed(1)}" y2="${baseY}" stroke="url(#${meridianGradId})" stroke-width="1.1" stroke-dasharray="2 2.5" />
  <circle cx="${nowX.toFixed(1)}" cy="${baseY}" r="2.2" fill="${celestialColor}" />
  ${renderCelestialMarker({ x: nowX, y: nowY, timePeriod: resolvedPeriod, color: celestialColor, isDark, moonPhase })}
  <rect x="${nowTagX.toFixed(1)}" y="${nowTagY.toFixed(1)}" width="${nowTagW}" height="15" rx="4" fill="${isDark ? "#141c27" : "#ffffff"}" stroke="${celestialColor}" stroke-opacity="0.45" stroke-width="0.9" />
  <text class="now-label" x="${(nowTagX + nowTagW / 2).toFixed(1)}" y="${(nowTagY + 10.5).toFixed(1)}" text-anchor="middle" fill="${celestialColor}">${nowTagText}</text>

  <!-- 活跃星点与峰值标注 -->
  ${starNodes}
  ${peakMarkup}
  ${tickItems}
</svg>
`;
}

/**
 * 写入明暗双版 24 小时昼夜星轨 SVG（兼容旧签名传入 Date，或新签名传入实时气象上下文对象）。
 */
export async function writeNightRhythmSvgs(
  commits = [],
  outputDirectory,
  contextOrNow = new Date()
) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const output = outputDirectory
    ? path.resolve(outputDirectory)
    : path.resolve(scriptDir, "../assets/generated");
  await fs.mkdir(output, { recursive: true });

  const opts =
    contextOrNow instanceof Date
      ? { now: contextOrNow }
      : { now: new Date(), ...(contextOrNow ?? {}) };

  const darkPath = path.join(output, "night-rhythm-dark.svg");
  const lightPath = path.join(output, "night-rhythm-light.svg");

  await Promise.all([
    fs.writeFile(darkPath, renderNightRhythmSvg(commits, { ...opts, theme: "dark" }), "utf8"),
    fs.writeFile(lightPath, renderNightRhythmSvg(commits, { ...opts, theme: "light" }), "utf8"),
  ]);

  return [darkPath, lightPath];
}
