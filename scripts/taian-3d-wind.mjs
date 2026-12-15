/**
 * 泰安 3D 真实地形 × 真实路网 × 微软天气风格三层彗尾动态风场引擎（纯 Node.js，零外部依赖）：
 * 1. 加载本地烘焙的真实地理资产 `assets/taian-geo.json`（AWS Terrarium DEM 118m–1492m + OSM 泰安路网与水系）；
 * 2. 斜轴 3D 透视相机 + 深岩板/晨纸建筑级坡面光照浮雕，与暖金路网、冰蓝风场形成三层清晰色彩分离；
 * 3. 贴地真实 OSM 泰安路网与天平湖/泮河水系；
 * 4. 基于真实风速风向 + 平滑泰山地形气动绕流（Orographic Deflection）+ <defs>/<use> 三层同步彗尾流光
 *   （柔光尾迹 + 丝绸流线 + 纯白高亮风头，静态帧与动态帧皆一眼辨明风向与流速）。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  createGradientNoise2D,
  hashSeed,
  pointsToSmoothSvgPath,
  simplifyPolyline,
} from "./flow-field.mjs";
import { describeWindDirection } from "./live-context.mjs";
import { escapeXml } from "./theme-tokens.mjs";

let cachedGeoData = null;

/**
 * 同步读取烘焙好的泰安真实高程与路网资产（带进程级内存缓存）。
 */
export function loadTaianGeoData(customPath) {
  if (!customPath && cachedGeoData) return cachedGeoData;
  const target =
    customPath ??
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../assets/taian-geo.json"
    );
  const parsed = JSON.parse(fs.readFileSync(target, "utf8"));
  if (!customPath) cachedGeoData = parsed;
  return parsed;
}

/**
 * 双线性插值查询任意归一化地理坐标 (u, v) ∈ [0,1]×[0,1] 的真实海拔（单位：米）。
 */
export function sampleElevation(dem, u, v) {
  const cu = Math.max(0, Math.min(1, u));
  const cv = Math.max(0, Math.min(1, v));
  const fx = cu * (dem.cols - 1);
  const fy = cv * (dem.rows - 1);
  const c0 = Math.floor(fx);
  const r0 = Math.floor(fy);
  const c1 = Math.min(dem.cols - 1, c0 + 1);
  const r1 = Math.min(dem.rows - 1, r0 + 1);
  const tx = fx - c0;
  const ty = fy - r0;

  const v00 = dem.values[r0 * dem.cols + c0];
  const v10 = dem.values[r0 * dem.cols + c1];
  const v01 = dem.values[r1 * dem.cols + c0];
  const v11 = dem.values[r1 * dem.cols + c1];

  const top = v00 + (v10 - v00) * tx;
  const bot = v01 + (v11 - v01) * tx;
  return top + (bot - top) * ty;
}

/**
 * 构建柔和 3×3 高斯平滑 DEM 副本，专供高空气流飞行包络面使用，
 * 避免流线随单个 90m 栅格锯齿剧烈抖动，呈现真实大气平滑爬坡绕山曲线。
 */
function buildSmoothedDem(dem, passes = 2) {
  let cur = Float32Array.from(dem.values);
  const { cols, rows } = dem;
  for (let p = 0; p < passes; p += 1) {
    const next = new Float32Array(cur.length);
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        let sum = 0;
        let wSum = 0;
        for (let dr = -1; dr <= 1; dr += 1) {
          const rr = Math.max(0, Math.min(rows - 1, r + dr));
          for (let dc = -1; dc <= 1; dc += 1) {
            const cc = Math.max(0, Math.min(cols - 1, c + dc));
            const w = dr === 0 && dc === 0 ? 4 : dr === 0 || dc === 0 ? 2 : 1;
            sum += cur[rr * cols + cc] * w;
            wSum += w;
          }
        }
        next[r * cols + c] = sum / wSum;
      }
    }
    cur = next;
  }
  return { ...dem, values: cur };
}

/**
 * 计算地形在 (u, v) 处的海拔梯度 (∂h/∂u, ∂h/∂v)，用于真实地形气动绕流计算。
 */
export function sampleElevationGradient(dem, u, v) {
  const du = 1 / (dem.cols - 1);
  const dv = 1 / (dem.rows - 1);
  const dhDu = (sampleElevation(dem, u + du, v) - sampleElevation(dem, u - du, v)) / (2 * du);
  const dhDv = (sampleElevation(dem, u, v + dv) - sampleElevation(dem, u, v - dv)) / (2 * dv);
  return [dhDu, dhDv];
}

/**
 * 3D 斜轴透视投影：将地理归一化坐标 (u, v) 与海拔 elev 映射到 SVG 展陈画框像素坐标 (x, y)。
 */
export function createTerrainProjector(dem, plate) {
  const minElev = dem.minElev ?? 118;
  const maxElev = dem.maxElev ?? 1492;
  const elevSpan = Math.max(1, maxElev - minElev);

  const yaw = -0.125; // ~-7.2° 航拍微倾视角
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const centerX = plate.x + plate.w * 0.505;
  const baseY = plate.y + plate.h * 0.685;
  const scaleX = plate.w * 2.04;
  const scaleY = plate.h * 1.15;
  const elevScale = plate.h * 0.85;

  function project(u, v, elevOverride = null, altOffsetMeters = 0) {
    const elev = (elevOverride ?? sampleElevation(dem, u, v)) + altOffsetMeters;
    const hNorm = Math.max(0, (elev - minElev) / elevSpan);
    const hVisual = Math.pow(hNorm, 0.88);

    const wx = (u - 0.5) * 1.14;
    const wy = (v - 0.5) * 0.96;
    const rx = wx * cosY - wy * sinY;
    const ry = wx * sinY + wy * cosY;

    const depth = 2.55 + ry * 0.74;
    const x = centerX + (rx / depth) * scaleX;
    const y = baseY - (ry / depth) * scaleY - (hVisual / depth) * elevScale;
    return { x, y, depth, elev, hNorm };
  }

  return { project, minElev, maxElev, elevSpan };
}

/**
 * 将访客确定性映射到泰安实景坐标（避开画布边缘，轻度排斥防堆叠），化作 3D 地形上的微光灯塔与局部风涡。
 */
export function layoutGeoVisitors(visitors = [], dem) {
  const list = Array.isArray(visitors) ? visitors : [];
  if (list.length === 0) return [];

  const ordered = [...list].reverse();
  const n = ordered.length;
  const points = ordered.map((v, idx) => {
    const h = hashSeed(v.author);
    const h2 = hashSeed(`${v.author}#geo`);
    const isNote = v.kind === "note";
    const visits = Math.max(1, Number(v.visits) || 1);

    const baseU = n === 1 ? 0.52 : 0.1 + ((idx + 0.5) / n) * 0.8;
    const jitterU = n <= 2 ? 0 : (((h & 0xff) / 255) - 0.5) * Math.min(0.08, 0.55 / n);
    const u = Math.max(0.08, Math.min(0.92, baseU + jitterU));
    const goldenV = (idx * 0.61803398875 + ((h2 & 0xff) / 255) * 0.3) % 1;
    const vCoord = 0.14 + goldenV * 0.64;

    return {
      author: v.author,
      kind: isNote ? "note" : "lamp",
      date: v.date ?? "",
      visits,
      u,
      v: vCoord,
      sign: ((h >>> 6) & 1) === 0 ? 1 : -1,
      gamma: (isNote ? 0.036 : 0.022) * (1 + 0.18 * Math.log2(visits)),
    };
  });

  const minDist = Math.max(0.045, Math.min(0.11, 0.42 / Math.sqrt(n)));
  for (let iter = 0; iter < 14; iter += 1) {
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const du = points[j].u - points[i].u;
        const dv = points[j].v - points[i].v;
        const dist = Math.hypot(du, dv) || 1e-4;
        if (dist < minDist) {
          const push = ((minDist - dist) / dist) * 0.34;
          points[i].u -= du * push;
          points[i].v -= dv * push;
          points[j].u += du * push;
          points[j].v += dv * push;
        }
      }
    }
    for (const pt of points) {
      pt.u = Math.max(0.07, Math.min(0.93, pt.u));
      pt.v = Math.max(0.12, Math.min(0.82, pt.v));
    }
  }

  return points.map((pt) => ({
    ...pt,
    elev: Math.round(sampleElevation(dem, pt.u, pt.v)),
  }));
}

/**
 * 构建贴合泰安真实地形的微软天气 / Windy 风格舒展长风带：
 * - 长弧度、低抖动、强方向一致性：以真实 Open-Meteo 风向为主导，遇到泰山平滑山体优雅绕行并翻越；
 * - Jobard-Lefer 均匀风廊采样，确保整片 25km×21km 区域风线疏密如真实气象风图般通透。
 */
export function generateTerrainWindStreams({
  dem,
  geoVisitors = [],
  weatherKind = "clear",
  timePeriod = "night",
  solarTerm = "",
  windSpeed = null,
  windDirection = null,
  maxStreams = 68,
}) {
  const smoothDem = buildSmoothedDem(dem, 3);
  const speed =
    typeof windSpeed === "number" && Number.isFinite(windSpeed)
      ? Math.max(2, Math.min(36, windSpeed))
      : 10;
  const dirDeg =
    typeof windDirection === "number" && Number.isFinite(windDirection)
      ? ((windDirection % 360) + 360) % 360
      : weatherKind === "rain"
        ? 135
        : 85;
  const toRad = ((dirDeg + 180) * Math.PI) / 180;
  const baseVx = Math.sin(toRad);
  const baseVy = Math.cos(toRad);

  const seed = hashSeed(`taian-wind:${weatherKind}:${timePeriod}:${solarTerm}`);
  const noise = createGradientNoise2D(seed);
  const turbScale =
    weatherKind === "snow"
      ? 0.22
      : weatherKind === "cloudy"
        ? 0.18
        : weatherKind === "fog"
          ? 0.11
          : 0.15;

  function sampleGeoField(u, v) {
    let vx = baseVx;
    let vy = baseVy;

    // 1. 泰山平滑山体气动绕流：迎风面优雅顺坡分流，绝不僵硬折角
    const [dhDu, dhDv] = sampleElevationGradient(smoothDem, u, v);
    const gradMag = Math.hypot(dhDu, dhDv);
    if (gradMag > 120) {
      const nx = dhDu / gradMag;
      const ny = dhDv / gradMag;
      const intoSlope = vx * nx + vy * ny;
      const deflect = Math.min(0.54, (gradMag / 4600) * 0.62);
      if (intoSlope > 0) {
        vx -= nx * intoSlope * deflect;
        vy -= ny * intoSlope * deflect;
      }
      const cross = vx * ny - vy * nx;
      const tanSign = cross >= 0 ? 1 : -1;
      vx += ny * tanSign * deflect * 0.24;
      vy += -nx * tanSign * deflect * 0.24;
    }

    // 2. 低频柔和大气波动（Curl Noise，保证流畅气动弧度）
    const eps = 0.02;
    const freq = 2.4;
    const dNdv = (noise(u * freq, (v + eps) * freq) - noise(u * freq, (v - eps) * freq)) / (2 * eps);
    const dNdu = (noise((u + eps) * freq, v * freq) - noise((u - eps) * freq, v * freq)) / (2 * eps);
    vx += dNdv * turbScale * 0.10;
    vy -= dNdu * turbScale * 0.10;

    // 3. 访客柔和微涡扰动（仅轻微弯曲邻近风丝，不破坏整体风向辨识度）
    for (let i = 0; i < geoVisitors.length; i += 1) {
      const vt = geoVisitors[i];
      const du = u - vt.u;
      const dv = v - vt.v;
      const r2 = du * du + dv * dv;
      if (r2 > 0.028 || r2 < 1e-7) continue;
      const r = Math.sqrt(r2);
      const vTheta =
        (vt.sign * vt.gamma / r) * (1 - Math.exp(-r2 / 0.0007)) * Math.exp(-r2 / 0.0048);
      vx += (-dv / r) * vTheta;
      vy += (du / r) * vTheta;
    }

    const mag = Math.hypot(vx, vy) || 1;
    return [vx / mag, vy / mag, mag];
  }

  // 更舒展的长风廊采样：长连续风带（每条横跨画幅 35%–55%），约 40–55 条彗尾粒子如微软天气般满屏流畅
  const dSep = 0.046;
  const dTest = dSep * 0.56;
  const step = 0.015;
  const maxSteps = 20;
  const gridN = Math.ceil(1 / dSep) + 2;
  const grid = Array.from({ length: gridN * gridN }, () => []);

  const inGeo = (u, v) => u >= 0.02 && u <= 0.98 && v >= 0.03 && v <= 0.97;
  const cellOf = (u, v) => [Math.floor(u / dSep), Math.floor(v / dSep)];

  function isClear(u, v, minD, lineId = -1, stepIdx = -1) {
    if (!inGeo(u, v)) return false;
    const minSq = minD * minD;
    const [cx, cy] = cellOf(u, v);
    for (let dy = -1; dy <= 1; dy += 1) {
      const ny = cy + dy;
      if (ny < 0 || ny >= gridN) continue;
      for (let dx = -1; dx <= 1; dx += 1) {
        const nx = cx + dx;
        if (nx < 0 || nx >= gridN) continue;
        const bucket = grid[ny * gridN + nx];
        for (let k = 0; k < bucket.length; k += 1) {
          const p = bucket[k];
          if (p.lineId === lineId && Math.abs(p.stepIdx - stepIdx) < 10) continue;
          const du = u - p.u;
          const dv = v - p.v;
          if (du * du + dv * dv < minSq) return false;
        }
      }
    }
    return true;
  }

  function insertPt(p) {
    const [cx, cy] = cellOf(p.u, p.v);
    if (cx >= 0 && cx < gridN && cy >= 0 && cy < gridN) {
      grid[cy * gridN + cx].push(p);
    }
  }

  function rk4(u, v, dir) {
    const h = step * dir;
    const [k1x, k1y] = sampleGeoField(u, v);
    const [k2x, k2y] = sampleGeoField(u + 0.5 * h * k1x, v + 0.5 * h * k1y);
    const [k3x, k3y] = sampleGeoField(u + 0.5 * h * k2x, v + 0.5 * h * k2y);
    const [k4x, k4y] = sampleGeoField(u + h * k3x, v + h * k3y);
    return [
      u + (h / 6) * (k1x + 2 * k2x + 2 * k3x + k4x),
      v + (h / 6) * (k1y + 2 * k2y + 2 * k3y + k4y),
    ];
  }

  const rawLines = [];

  function trace(su, sv) {
    if (rawLines.length >= maxStreams) return null;
    if (!isClear(su, sv, dSep)) return null;

    const lineId = rawLines.length;
    const seedPt = { u: su, v: sv, lineId, stepIdx: 0 };
    const forward = [];
    const backward = [];
    const inserted = [seedPt];
    insertPt(seedPt);

    let u = su;
    let v = sv;
    for (let s = 1; s <= maxSteps; s += 1) {
      const [nu, nv] = rk4(u, v, 1);
      if (!isClear(nu, nv, dTest, lineId, s)) break;
      const pt = { u: nu, v: nv, lineId, stepIdx: s };
      forward.push(pt);
      insertPt(pt);
      inserted.push(pt);
      u = nu;
      v = nv;
    }

    u = su;
    v = sv;
    for (let s = 1; s <= maxSteps; s += 1) {
      const [nu, nv] = rk4(u, v, -1);
      if (!isClear(nu, nv, dTest, lineId, -s)) break;
      const pt = { u: nu, v: nv, lineId, stepIdx: -s };
      backward.push(pt);
      insertPt(pt);
      inserted.push(pt);
      u = nu;
      v = nv;
    }

    const full = [...backward.reverse(), seedPt, ...forward];
    if (full.length < 7) {
      for (const p of inserted) {
        const [cx, cy] = cellOf(p.u, p.v);
        if (cx >= 0 && cx < gridN && cy >= 0 && cy < gridN) {
          const b = grid[cy * gridN + cx];
          const idx = b.indexOf(p);
          if (idx >= 0) b.splice(idx, 1);
        }
      }
      return null;
    }
    rawLines.push(full);
    return full;
  }

  const queue = [];
  for (const [su, sv] of [
    [0.5, 0.56],
    [0.24, 0.42],
    [0.76, 0.62],
    [0.5, 0.24],
    [0.36, 0.78],
  ]) {
    const l = trace(su, sv);
    if (l) queue.push(l);
  }

  let head = 0;
  while (head < queue.length && rawLines.length < maxStreams) {
    const line = queue[head];
    head += 1;
    for (let i = 3; i < line.length - 3; i += 4) {
      const tx = line[i + 1].u - line[i - 1].u;
      const ty = line[i + 1].v - line[i - 1].v;
      const len = Math.hypot(tx, ty) || 1;
      const nx = -ty / len;
      const ny = tx / len;
      for (const side of [1, -1]) {
        const spawned = trace(
          line[i].u + nx * dSep * 1.05 * side,
          line[i].v + ny * dSep * 1.05 * side
        );
        if (spawned) queue.push(spawned);
        if (rawLines.length >= maxStreams) break;
      }
      if (rawLines.length >= maxStreams) break;
    }
  }

  // 均匀补齐剩余空隙
  for (let sv = 0.08; sv <= 0.92; sv += dSep * 1.15) {
    for (let su = 0.08; su <= 0.92; su += dSep * 1.35) {
      if (rawLines.length >= maxStreams) break;
      trace(su, sv);
    }
  }

  return {
    speed,
    dirDeg,
    windLabel: describeWindDirection(dirDeg),
    smoothDem,
    rawLines,
  };
}

/**
 * 依据真实风速映射微软天气风格的风速色阶与彗尾滑行节奏。
 */
function resolveWindStyle(speed, isDark) {
  if (speed >= 26) {
    return {
      tier: "强风",
      levelIdx: 4,
      tail: isDark ? "#fbbf24" : "#d97706",
      body: isDark ? "#fde68a" : "#f59e0b",
      head: isDark ? "#ffffff" : "#92400e",
      baseDur: 2.5,
    };
  }
  if (speed >= 16) {
    return {
      tier: "清风",
      levelIdx: 3,
      tail: isDark ? "#2dd4bf" : "#0d9488",
      body: isDark ? "#99f6e4" : "#14b8a6",
      head: isDark ? "#ffffff" : "#115e59",
      baseDur: 3.3,
    };
  }
  if (speed >= 8) {
    return {
      tier: "和风",
      levelIdx: 2,
      tail: isDark ? "#38bdf8" : "#0284c7",
      body: isDark ? "#bae6fd" : "#0ea5e9",
      head: isDark ? "#ffffff" : "#075985",
      baseDur: 4.1,
    };
  }
  return {
    tier: "微风",
    levelIdx: 1,
    tail: isDark ? "#60a5fa" : "#2563eb",
    body: isDark ? "#bfdbfe" : "#3b82f6",
    head: isDark ? "#ffffff" : "#1e3a8a",
    baseDur: 5.2,
  };
}

/**
 * 按视觉宽度估算文本长度（ASCII 约 0.56，全角中文按 1.0）。
 */
function measureTextUnits(text) {
  let units = 0;
  for (const ch of Array.from(String(text ?? ""))) {
    units += ch.charCodeAt(0) <= 0x7f ? 0.56 : 1.0;
  }
  return units;
}

/**
 * 将访客留言按中英文视觉宽度折行（最多 maxLines 行，末行超出时加省略号）。
 */
function wrapNoteLines(text, maxUnits = 16.5, maxLines = 3) {
  const chars = Array.from(String(text ?? "").trim());
  if (chars.length === 0) return [];
  const lines = [];
  let buf = "";
  let units = 0;
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    const w = ch.charCodeAt(0) <= 0x7f ? 0.56 : 1.0;
    if (units + w > maxUnits && buf.length > 0) {
      if (lines.length === maxLines - 1) {
        lines.push(`${buf.slice(0, Math.max(1, buf.length - 1))}…`);
        return lines;
      }
      lines.push(buf);
      buf = ch;
      units = w;
    } else {
      buf += ch;
      units += w;
    }
  }
  if (buf) lines.push(buf);
  return lines;
}

/**
 * 构建 3D 泰安真实地形 + 贴地 OSM 路网 + 微软天气三层彗尾动态风场 SVG 图层组。
 */
export function buildTaian3dWindPlate({
  plate = { x: 18, y: 38, w: 804, h: 288 },
  theme = "dark",
  visitors = [],
  notes = [],
  liveContext = {},
  geoData = null,
} = {}) {
  const isDark = theme !== "light";
  const geo = geoData ?? loadTaianGeoData();
  const { dem, roads = [], water = [], landmarks = [] } = geo;
  const { project, minElev, maxElev } = createTerrainProjector(dem, plate);

  const weatherKind = liveContext?.weatherKind ?? "clear";
  const timePeriod = liveContext?.timePeriod ?? "night";
  const solarTerm = String(liveContext?.solarTerm ?? "").trim();
  const windSpeed =
    typeof liveContext?.windSpeed === "number" && Number.isFinite(liveContext.windSpeed)
      ? liveContext.windSpeed
      : null;
  const windDirection =
    typeof liveContext?.windDirection === "number" &&
    Number.isFinite(liveContext.windDirection)
      ? liveContext.windDirection
      : null;

  // 1. 3D 地形浮雕层（深冷岩板灰蓝，让前景暖金路网与高空冰蓝彗尾风场彻底分离）
  const terrainSlices = [];
  const baseFill = isDark ? "#0c111a" : "#f4f1ea";
  const lowRidgeColor = isDark ? "#1c2636" : "#d6d1c6";
  const midRidgeColor = isDark ? "#2d3c52" : "#a8b2bf";
  const highRidgeColor = isDark ? "#4d6380" : "#67778c";

  const cSW = project(0, 0, minElev);
  const cSE = project(1, 0, minElev);
  const cNE = project(1, 1, minElev);
  const cNW = project(0, 1, minElev);
  const baseSlabPath = `M${cSW.x.toFixed(1)},${cSW.y.toFixed(1)} L${cSE.x.toFixed(1)},${cSE.y.toFixed(1)} L${cNE.x.toFixed(1)},${cNE.y.toFixed(1)} L${cNW.x.toFixed(1)},${cNW.y.toFixed(1)} Z`;

  const skirtDepth = 9;
  const frontSkirtPath = `M${cSW.x.toFixed(1)},${cSW.y.toFixed(1)} L${cSE.x.toFixed(1)},${cSE.y.toFixed(1)} L${cSE.x.toFixed(1)},${(cSE.y + skirtDepth).toFixed(1)} L${cSW.x.toFixed(1)},${(cSW.y + skirtDepth).toFixed(1)} Z`;

  for (let r = dem.rows - 1; r >= 0; r -= 1) {
    const v = r / (dem.rows - 1);
    const pts = [];
    let rowMaxElev = minElev;

    for (let c = 0; c < dem.cols; c += 1) {
      const u = c / (dem.cols - 1);
      const elev = dem.values[r * dem.cols + c];
      if (elev > rowMaxElev) rowMaxElev = elev;
      pts.push(project(u, v, elev));
    }

    const simplified = simplifyPolyline(pts, 0.55);
    const ridgeD = simplified
      .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" ");
    const firstBase = project(0, v, minElev);
    const lastBase = project(1, v, minElev);
    const fillD = `${ridgeD} L${lastBase.x.toFixed(1)},${(lastBase.y + 4).toFixed(1)} L${firstBase.x.toFixed(1)},${(firstBase.y + 4).toFixed(1)} Z`;

    const elevRatio = (rowMaxElev - minElev) / Math.max(1, maxElev - minElev);
    const stroke =
      elevRatio > 0.52
        ? highRidgeColor
        : elevRatio > 0.22
          ? midRidgeColor
          : lowRidgeColor;
    const strokeOpacity = (
      isDark ? 0.26 + elevRatio * 0.44 : 0.30 + elevRatio * 0.42
    ).toFixed(2);
    const strokeW = (0.5 + elevRatio * 0.45).toFixed(2);

    terrainSlices.push(
      `<path d="${fillD}" fill="${baseFill}" fill-opacity="${isDark ? "0.95" : "0.95"}" />` +
        `<path d="${ridgeD}" fill="none" stroke="${stroke}" stroke-width="${strokeW}" stroke-opacity="${strokeOpacity}" />`
    );
  }

  // 泰山中高海拔山体柔和经线肋条，突出立体山脊骨架
  const meridianSegments = [];
  for (let c = 4; c < dem.cols - 3; c += 5) {
    const u = c / (dem.cols - 1);
    let seg = [];
    for (let r = 0; r < dem.rows; r += 2) {
      const v = r / (dem.rows - 1);
      const elev = dem.values[r * dem.cols + c];
      if (elev > 260) {
        seg.push(project(u, v, elev));
      } else if (seg.length >= 2) {
        meridianSegments.push(
          seg.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")
        );
        seg = [];
      } else {
        seg = [];
      }
    }
    if (seg.length >= 2) {
      meridianSegments.push(
        seg.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")
      );
    }
  }

  // 2. 贴地水系（天平湖 / 泮河）
  const lakePaths = [];
  const riverPaths = [];
  for (const w of water) {
    if (!Array.isArray(w.pts) || w.pts.length < 3) continue;
    const proj = w.pts.map(([u, v]) => project(u, v, null, 3));
    const simp = simplifyPolyline(proj, 0.7);
    const d = simp
      .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" ");
    if (w.kind === "lake") lakePaths.push(`${d} Z`);
    else riverPaths.push(d);
  }

  // 3. 贴地真实 OSM 泰安道路网（三层暖金光带）
  const roadBuckets = { secondary: [], primary: [], major: [] };
  for (const road of roads) {
    if (!Array.isArray(road.pts) || road.pts.length < 2) continue;
    const proj = road.pts.map(([u, v]) => project(u, v, null, 6));
    const simp = simplifyPolyline(proj, road.cls === "secondary" ? 1.0 : 0.7);
    if (simp.length < 2) continue;
    let pxLen = 0;
    for (let i = 1; i < simp.length; i += 1) {
      pxLen += Math.hypot(simp[i].x - simp[i - 1].x, simp[i].y - simp[i - 1].y);
    }
    if (pxLen < (road.cls === "secondary" ? 6.5 : 4.5)) continue;

    const segD = simp
      .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" ");
    (roadBuckets[road.cls] ?? roadBuckets.secondary).push(segD);
  }

  // 4. 访客 3D 落点与微软天气风格三层彗尾流光风场（<defs> 复用路径，零字节膨胀）
  const geoVisitors = layoutGeoVisitors(visitors, dem);
  const windData = generateTerrainWindStreams({
    dem,
    geoVisitors,
    weatherKind,
    timePeriod,
    solarTerm,
    windSpeed,
    windDirection,
  });
  const windStyle = resolveWindStyle(windData.speed, isDark);

  const staticWindGuides = [];
  const tailPaths = [];
  const bodyPaths = [];
  const headPaths = [];
  let windStreamCount = 0;

  windData.rawLines.forEach((geoPts, idx) => {
    // 沿高斯平滑包络面上方 185m 飞行高度平滑掠过泰山与泰安城，呈现真实高空气动弧线
    const screenPts = geoPts.map((p) => {
      const smoothH = sampleElevation(windData.smoothDem, p.u, p.v);
      const lift = 185 - Math.min(55, (smoothH - minElev) * 0.04);
      return project(p.u, p.v, smoothH, lift);
    });
    const simp = simplifyPolyline(screenPts, 1.15);
    if (simp.length < 3) return;

    let totalLen = 0;
    for (let i = 1; i < simp.length; i += 1) {
      totalLen += Math.hypot(simp[i].x - simp[i - 1].x, simp[i].y - simp[i - 1].y);
    }
    if (totalLen < 42) return;

    const d = pointsToSmoothSvgPath(simp);
    windStreamCount += 1;
    staticWindGuides.push(d);

    // 互质周期 + 负延迟：直接输出 <path pathLength="100"> 规避 <use> 影子 DOM 动画兼容坑，三层相位严丝合缝锁定
    const dur = (windStyle.baseDur + ((idx * 7) % 6) * 0.36).toFixed(2);
    const delay = (-((idx * 17) % 29) * 0.27).toFixed(2);
    const timing = `style="animation-duration:${dur}s;animation-delay:${delay}s"`;

    tailPaths.push(`<path class="msn-wind-tail" pathLength="100" d="${d}" ${timing} />`);
    bodyPaths.push(`<path class="msn-wind-body" pathLength="100" d="${d}" ${timing} />`);
    headPaths.push(`<path class="msn-wind-head" pathLength="100" d="${d}" ${timing} />`);
  });

  // 5. 泰安地标微注（玉皇顶 1545m / 岱庙 / 天平湖 / 泰安站）
  const landmarkMarkup = landmarks
    .map((lm) => {
      const elev = lm.kind === "peak" ? maxElev : sampleElevation(dem, lm.u, lm.v);
      const pt = project(lm.u, lm.v, elev, lm.kind === "peak" ? 18 : 10);
      const px = pt.x.toFixed(1);
      const py = pt.y.toFixed(1);
      if (lm.kind === "peak") {
        const topY = (pt.y - 20).toFixed(1);
        return `<g class="taian-landmark taian-peak">
      <line x1="${px}" y1="${py}" x2="${px}" y2="${topY}" stroke="${isDark ? "#9cc8ff" : "#2d6bb3"}" stroke-width="0.9" stroke-dasharray="1.5 1.8" opacity="0.82" />
      <polygon points="${px},${(pt.y - 4.2).toFixed(1)} ${(pt.x - 3.4).toFixed(1)},${(pt.y + 1.8).toFixed(1)} ${(pt.x + 3.4).toFixed(1)},${(pt.y + 1.8).toFixed(1)}" fill="${isDark ? "#e6a96b" : "#c27b3c"}" />
      <text class="lm-peak-text" x="${(pt.x + 5).toFixed(1)}" y="${(pt.y - 16).toFixed(1)}">${escapeXml(lm.name)}</text>
    </g>`;
      }
      const dotFill =
        lm.kind === "lake"
          ? isDark
            ? "#38bdf8"
            : "#0284c7"
          : isDark
            ? "#e6a96b"
            : "#c27b3c";
      const labelDx = lm.name === "天平湖" || lm.name === "泰安站" ? -5 : 5;
      const anchor = labelDx < 0 ? "end" : "start";
      return `<g class="taian-landmark">
      <circle cx="${px}" cy="${py}" r="1.9" fill="${dotFill}" opacity="0.9" />
      <text class="lm-city-text" x="${(pt.x + labelDx).toFixed(1)}" y="${(pt.y + 3).toFixed(1)}" text-anchor="${anchor}">${escapeXml(lm.name)}</text>
    </g>`;
    })
    .join("\n    ");

  // 6. 访客 3D 地形微光灯塔标（悬浮仅显示 @用户名，点击弹出用户名 + 留言内容卡片）
  const noteByAuthor = new Map();
  for (const item of notes) {
    if (!item?.author || !item?.message) continue;
    const key = String(item.author).toLowerCase();
    if (!noteByAuthor.has(key)) {
      noteByAuthor.set(key, item);
    }
  }

  const cardShadowId = `gb-card-shadow-${theme}`;
  const visitorMarkup = geoVisitors
    .map((vt, idx) => {
      const ground = project(vt.u, vt.v, vt.elev, 6);
      const pinH = vt.kind === "note" ? 16 : 9;
      const gx = ground.x.toFixed(1);
      const gy = ground.y.toFixed(1);
      const tipYNum = ground.y - pinH;
      const ty = tipYNum.toFixed(1);
      const color =
        vt.kind === "note"
          ? isDark
            ? "#f5b878"
            : "#c27b3c"
          : isDark
            ? "#74b3ff"
            : "#2d6bb3";
      const dur = (4.0 + (idx % 5) * 0.55).toFixed(2);
      const delay = (-(idx % 7) * 0.65).toFixed(2);

      const handle = `@${vt.author}`;
      const matchedNote = noteByAuthor.get(String(vt.author).toLowerCase());
      const rawMessage = matchedNote?.message
        ? matchedNote.message
        : vt.visits > 1
          ? `点亮了窗前的灯 · 来过 ${vt.visits} 次`
          : "路过泰安，点亮了一盏灯。";
      const dateStr = matchedNote?.date || vt.date || `海拔 ${vt.elev}m`;
      const ariaLabel = `${handle}：${rawMessage}`;

      // 悬浮小胶囊（仅用户名），自动钳位不超出画框边界
      const hoverW = Math.max(58, Math.round(measureTextUnits(handle) * 9.8 + 16));
      const hoverH = 18;
      const hoverX = Math.max(
        plate.x + 8,
        Math.min(plate.x + plate.w - hoverW - 8, ground.x - hoverW / 2)
      );
      const hoverAbove = tipYNum - hoverH - 11 >= plate.y + 6;
      const hoverY = hoverAbove ? tipYNum - hoverH - 11 : ground.y + 8;

      // 点击留言卡片（用户名 + 留言正文），自动按行高撑开并防裁切翻转
      const wrapped = wrapNoteLines(rawMessage, 16.5, 3);
      const maxLineUnits = Math.max(
        measureTextUnits(handle) + measureTextUnits(dateStr) + 2,
        ...wrapped.map((line) => measureTextUnits(line))
      );
      const cardW = Math.max(158, Math.min(232, Math.round(maxLineUnits * 10.6 + 26)));
      const lineH = 14.5;
      const cardH = Math.round(32 + wrapped.length * lineH);
      const cardX = Math.max(
        plate.x + 8,
        Math.min(plate.x + plate.w - cardW - 8, ground.x - cardW / 2)
      );
      const cardAbove = tipYNum - cardH - 14 >= plate.y + 6;
      const cardY = cardAbove
        ? tipYNum - cardH - 14
        : Math.min(plate.y + plate.h - cardH - 8, ground.y + 11);
      const arrowX = Math.max(cardX + 12, Math.min(cardX + cardW - 12, ground.x));
      const pointerPath = cardAbove
        ? `M ${(arrowX - 4.5).toFixed(1)},${(cardY + cardH - 0.5).toFixed(1)} L ${arrowX.toFixed(1)},${(cardY + cardH + 5).toFixed(1)} L ${(arrowX + 4.5).toFixed(1)},${(cardY + cardH - 0.5).toFixed(1)} Z`
        : `M ${(arrowX - 4.5).toFixed(1)},${(cardY + 0.5).toFixed(1)} L ${arrowX.toFixed(1)},${(cardY - 5).toFixed(1)} L ${(arrowX + 4.5).toFixed(1)},${(cardY + 0.5).toFixed(1)} Z`;

      const cardBg = isDark ? "#0d1522" : "#ffffff";
      const hoverBg = isDark ? "#0e1726" : "#ffffff";
      const hoverStroke = isDark ? "#334761" : "#d4cfc4";

      const noteBodyMarkup = wrapped
        .map(
          (line, lineIdx) =>
            `<text class="gb-card-body" x="${(cardX + 11).toFixed(1)}" y="${(
              cardY +
              37 +
              lineIdx * lineH
            ).toFixed(1)}">${escapeXml(line)}</text>`
        )
        .join("");

      const overlayMarkup = `<g class="gb-hover-tag" aria-hidden="true">
        <rect x="${hoverX.toFixed(1)}" y="${hoverY.toFixed(1)}" width="${hoverW}" height="${hoverH}" rx="9" fill="${hoverBg}" fill-opacity="${isDark ? "0.92" : "0.96"}" stroke="${hoverStroke}" stroke-width="0.85" />
        <text class="gb-hover-name" x="${(hoverX + hoverW / 2).toFixed(1)}" y="${(hoverY + 12.2).toFixed(1)}" text-anchor="middle" fill="${color}">${escapeXml(handle)}</text>
      </g>
      <g class="gb-note-card" filter="url(#${cardShadowId})">
        <rect x="${cardX.toFixed(1)}" y="${cardY.toFixed(1)}" width="${cardW}" height="${cardH}" rx="7" fill="${cardBg}" fill-opacity="${isDark ? "0.96" : "0.98"}" stroke="${color}" stroke-opacity="${isDark ? "0.62" : "0.55"}" stroke-width="0.95" />
        <path d="${pointerPath}" fill="${cardBg}" stroke="${color}" stroke-opacity="${isDark ? "0.62" : "0.55"}" stroke-width="0.8" />
        <text class="gb-card-author" x="${(cardX + 11).toFixed(1)}" y="${(cardY + 18).toFixed(1)}" fill="${color}">${escapeXml(handle)}</text>
        <text class="gb-card-date" x="${(cardX + cardW - 11).toFixed(1)}" y="${(cardY + 17.5).toFixed(1)}" text-anchor="end">${escapeXml(dateStr)}</text>
        <line x1="${(cardX + 11).toFixed(1)}" y1="${(cardY + 23.5).toFixed(1)}" x2="${(cardX + cardW - 11).toFixed(1)}" y2="${(cardY + 23.5).toFixed(1)}" stroke="${isDark ? "#233144" : "#ece8df"}" stroke-width="0.7" />
        ${noteBodyMarkup}
      </g>`;

      if (vt.kind === "note") {
        const arm = 4.0;
        const dStar = [
          `M ${gx} ${(tipYNum - arm).toFixed(1)}`,
          `Q ${gx} ${ty} ${(ground.x + arm).toFixed(1)} ${ty}`,
          `Q ${gx} ${ty} ${gx} ${(tipYNum + arm).toFixed(1)}`,
          `Q ${gx} ${ty} ${(ground.x - arm).toFixed(1)} ${ty}`,
          `Q ${gx} ${ty} ${gx} ${(tipYNum - arm).toFixed(1)} Z`,
        ].join(" ");
        return `<g class="gb-vortex-core" data-vortex="note" data-author="${escapeXml(vt.author)}" tabindex="0" focusable="true" role="button" aria-label="${escapeXml(ariaLabel)}">
      <circle class="gb-hit-area" cx="${gx}" cy="${ty}" r="13" fill="transparent" />
      <circle class="gb-focus-ring" cx="${gx}" cy="${ty}" r="11" fill="none" stroke="${color}" stroke-width="1.15" />
      <line x1="${gx}" y1="${gy}" x2="${gx}" y2="${ty}" stroke="${color}" stroke-width="0.9" opacity="0.62" />
      <circle cx="${gx}" cy="${gy}" r="2.2" fill="${color}" opacity="0.35" />
      <circle cx="${gx}" cy="${ty}" r="8.5" fill="${color}" opacity="${isDark ? "0.18" : "0.14"}" />
      <path class="gb-twinkle" d="${dStar}" fill="${color}" style="animation-duration:${dur}s;animation-delay:${delay}s" />
      <circle cx="${gx}" cy="${ty}" r="1.2" fill="#ffffff" opacity="0.9" />
      ${overlayMarkup}
    </g>`;
      }

      return `<g class="gb-vortex-core" data-vortex="lamp" data-author="${escapeXml(vt.author)}" tabindex="0" focusable="true" role="button" aria-label="${escapeXml(ariaLabel)}">
      <circle class="gb-hit-area" cx="${gx}" cy="${ty}" r="12" fill="transparent" />
      <circle class="gb-focus-ring" cx="${gx}" cy="${ty}" r="8.5" fill="none" stroke="${color}" stroke-width="1.05" />
      <line x1="${gx}" y1="${gy}" x2="${gx}" y2="${ty}" stroke="${color}" stroke-width="0.7" opacity="0.45" />
      <circle cx="${gx}" cy="${ty}" r="5.5" fill="${color}" opacity="${isDark ? "0.18" : "0.13"}" />
      <circle class="gb-twinkle" cx="${gx}" cy="${ty}" r="2.1" fill="${color}" style="animation-duration:${dur}s;animation-delay:${delay}s" />
      ${overlayMarkup}
    </g>`;
    })
    .join("\n    ");

  // 7. 微软天气风格右上角风向罗盘 + 风速色阶微 HUD
  const hudX = plate.x + plate.w - 134;
  const hudY = plate.y + 12;
  const compassCx = hudX + 19;
  const compassCy = hudY + 21;
  const arrowAngle = (windData.dirDeg + 180) % 360;
  const rampColors = isDark
    ? ["#60a5fa", "#38bdf8", "#2dd4bf", "#fbbf24"]
    : ["#3b82f6", "#0284c7", "#0d9488", "#d97706"];
  const rampSegments = rampColors
    .map(
      (c, i) =>
        `<rect x="${hudX + 40 + i * 19}" y="${hudY + 29}" width="17" height="3.2" rx="1.6" fill="${c}" opacity="${i < windStyle.levelIdx ? "0.95" : "0.24"}" />`
    )
    .join("");

  const msnWindHud = `<g class="msn-wind-hud">
      <rect x="${hudX}" y="${hudY}" width="122" height="42" rx="8" fill="${isDark ? "#0d1420" : "#ffffff"}" fill-opacity="${isDark ? "0.78" : "0.88"}" stroke="${isDark ? "#263447" : "#dcd7cc"}" stroke-width="0.85" />
      <circle cx="${compassCx}" cy="${compassCy}" r="11.5" fill="none" stroke="${isDark ? "#334761" : "#cbd5e1"}" stroke-width="0.85" />
      <text class="hud-n" x="${compassCx}" y="${compassCy - 12.8}" text-anchor="middle">N</text>
      <g transform="rotate(${arrowAngle} ${compassCx} ${compassCy})">
        <path d="M${compassCx},${compassCy - 7.5} L${compassCx + 3.2},${compassCy + 5.5} L${compassCx},${compassCy + 2.6} L${compassCx - 3.2},${compassCy + 5.5} Z" fill="${windStyle.tail}" />
      </g>
      <text class="hud-speed" x="${hudX + 40}" y="${hudY + 17}">${escapeXml(`${windData.windLabel} ${Math.round(windData.speed)} km/h`)}</text>
      <text class="hud-sub" x="${hudX + 40}" y="${hudY + 26}">${escapeXml(`实时风场 · ${windStyle.tier}`)}</text>
      ${rampSegments}
    </g>`;

  const plateCaption = [
    "3D DEM 118–1492m",
    "OSM 泰安路网",
    "TAIAN 36.19°N 117.12°E",
    solarTerm || null,
  ]
    .filter(Boolean)
    .join(" · ");

  const windGlowId = `msn-wind-glow-${theme}`;
  const defs = `<filter id="${windGlowId}" x="-10%" y="-15%" width="120%" height="130%">
      <feGaussianBlur stdDeviation="1.35" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
    <filter id="${cardShadowId}" x="-20%" y="-25%" width="140%" height="160%">
      <feDropShadow dx="0" dy="4" stdDeviation="5" flood-color="${isDark ? "#02060d" : "#1f242b"}" flood-opacity="${isDark ? "0.62" : "0.16"}" />
    </filter>`;

  const markup = `
    <!-- 3D 地理切块底板与前缘厚壁 -->
    <path d="${frontSkirtPath}" fill="${isDark ? "#121a27" : "#ded9ce"}" stroke="${isDark ? "#202e42" : "#ccc6ba"}" stroke-width="0.7" />
    <path d="${baseSlabPath}" fill="${baseFill}" stroke="${isDark ? "#1d2a3d" : "#d6d0c4"}" stroke-width="0.75" />

    <!-- 真实 DEM 3D 高程切片（深冷岩板层次，突显立体山脉） -->
    <g class="taian-terrain-relief">${terrainSlices.join("")}</g>
    ${meridianSegments.length ? `<path class="taian-meridians" d="${meridianSegments.join(" ")}" fill="none" stroke="${isDark ? "#4a617d" : "#6c8cb0"}" stroke-width="0.42" opacity="${isDark ? "0.18" : "0.16"}" />` : ""}

    <!-- 真实 OSM 天平湖与泮河水系 -->
    ${lakePaths.length ? `<path class="taian-water-lake" d="${lakePaths.join(" ")}" fill="${isDark ? "#19436b" : "#9ec6e6"}" fill-opacity="${isDark ? "0.68" : "0.72"}" stroke="${isDark ? "#4a89c7" : "#4b8bc2"}" stroke-width="0.65" />` : ""}
    ${riverPaths.length ? `<path class="taian-water-river" d="${riverPaths.join(" ")}" fill="none" stroke="${isDark ? "#2d6499" : "#5e9ad1"}" stroke-width="0.75" opacity="0.45" />` : ""}

    <!-- 真实 OSM 泰安路网（三级暖金夜城光带） -->
    <g class="taian-roads" fill="none" stroke-linecap="round" stroke-linejoin="round">
      ${roadBuckets.secondary.length ? `<path class="road-secondary" d="${roadBuckets.secondary.join(" ")}" stroke="${isDark ? "#6b7d94" : "#8b95a6"}" stroke-width="0.45" opacity="${isDark ? "0.24" : "0.28"}" />` : ""}
      ${roadBuckets.primary.length ? `<path class="road-primary" d="${roadBuckets.primary.join(" ")}" stroke="${isDark ? "#c49a6c" : "#a37b52"}" stroke-width="0.75" opacity="${isDark ? "0.48" : "0.46"}" />` : ""}
      ${roadBuckets.major.length ? `<path class="road-major" d="${roadBuckets.major.join(" ")}" stroke="${isDark ? "#e6a96b" : "#b87338"}" stroke-width="1.05" opacity="${isDark ? "0.68" : "0.62"}" />` : ""}
    </g>

    <!-- 微软天气风格三层同步彗尾动态风场（淡导轨 + 柔光长尾 + 丝绸亮体 + 纯白高亮风头） -->
    <g class="msn-wind-layer" fill="none" stroke-linecap="round">
      ${staticWindGuides.length ? `<path class="msn-wind-guide" d="${staticWindGuides.join(" ")}" stroke="${windStyle.tail}" stroke-width="0.6" opacity="${isDark ? "0.10" : "0.12"}" />` : ""}
      <g class="msn-wind-tails" stroke="${windStyle.tail}">${tailPaths.join("")}</g>
      <g class="msn-wind-bodies" stroke="${windStyle.body}" filter="url(#${windGlowId})">${bodyPaths.join("")}</g>
      <g class="msn-wind-heads" stroke="${windStyle.head}">${headPaths.join("")}</g>
    </g>

    <!-- 泰安地标微注、实时风向 HUD 与顶层可交互访客 3D 灯塔 -->
    ${landmarkMarkup}
    ${msnWindHud}
    <text class="plate-meta" x="${plate.x + plate.w - 10}" y="${plate.y + plate.h - 8}" text-anchor="end">${escapeXml(plateCaption)}</text>
    <g class="taian-visitors">${visitorMarkup}</g>
  `;

  // 三层彗尾相位严丝合缝锁定（周期 P = 72，单条长风廊同时呈现 1–2 道无缝循环的微软天气流光风带）：
  // Tail [0..22] (D: 22 -> -50), Body [11..22] (D: 11 -> -61), Head [19.8..22] (D: 2.2 -> -69.8)
  const css = `
    .msn-wind-tail {
      stroke-width: 2.1;
      stroke-dasharray: 22 50;
      opacity: ${isDark ? "0.24" : "0.22"};
      animation: msn-flow-tail 3.6s linear infinite;
    }
    .msn-wind-body {
      stroke-width: 1.15;
      stroke-dasharray: 11 61;
      opacity: ${isDark ? "0.80" : "0.76"};
      animation: msn-flow-body 3.6s linear infinite;
    }
    .msn-wind-head {
      stroke-width: 1.7;
      stroke-dasharray: 2.2 69.8;
      opacity: ${isDark ? "0.96" : "0.92"};
      animation: msn-flow-head 3.6s linear infinite;
    }
    .lm-peak-text { fill: ${isDark ? "#eef4ff" : "#1f242b"}; font: 600 9.5px "JetBrains Mono", "PingFang SC", sans-serif; }
    .lm-city-text { fill: ${isDark ? "#c2d0e3" : "#3a4554"}; font: 500 9px "PingFang SC", "Microsoft YaHei", sans-serif; opacity: 0.88; }
    .hud-n { fill: ${isDark ? "#8896a8" : "#6c737f"}; font: 600 6.5px monospace; }
    .hud-speed { fill: ${isDark ? "#eef2f7" : "#1f242b"}; font: 600 9.5px "JetBrains Mono", "PingFang SC", sans-serif; }
    .hud-sub { fill: ${isDark ? "#8896a8" : "#6c737f"}; font: 400 7.8px "PingFang SC", sans-serif; }
    .gb-vortex-core { cursor: pointer; outline: none; }
    .gb-hover-tag, .gb-note-card, .gb-focus-ring {
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.16s ease;
    }
    .gb-hover-name { font: 600 9.5px "JetBrains Mono", "PingFang SC", sans-serif; }
    .gb-card-author { font: 600 10px "JetBrains Mono", "PingFang SC", sans-serif; }
    .gb-card-date { fill: ${isDark ? "#8896a8" : "#6c737f"}; font: 400 8.5px "JetBrains Mono", monospace; }
    .gb-card-body { fill: ${isDark ? "#dbe5f1" : "#2f3640"}; font: 400 10px "PingFang SC", "Microsoft YaHei", sans-serif; }
    .gb-vortex-core:hover .gb-hover-tag { opacity: 1; }
    .gb-vortex-core:focus .gb-hover-tag,
    .gb-vortex-core:focus-within .gb-hover-tag,
    .gb-vortex-core.is-open .gb-hover-tag { opacity: 0; }
    .gb-vortex-core:focus .gb-note-card,
    .gb-vortex-core:focus-within .gb-note-card,
    .gb-vortex-core.is-open .gb-note-card {
      opacity: 1;
      pointer-events: auto;
    }
    .gb-vortex-core:focus .gb-focus-ring,
    .gb-vortex-core:focus-within .gb-focus-ring,
    .gb-vortex-core.is-open .gb-focus-ring { opacity: 0.78; }
    @keyframes msn-flow-tail {
      from { stroke-dashoffset: 22; }
      to { stroke-dashoffset: -50; }
    }
    @keyframes msn-flow-body {
      from { stroke-dashoffset: 11; }
      to { stroke-dashoffset: -61; }
    }
    @keyframes msn-flow-head {
      from { stroke-dashoffset: 2.2; }
      to { stroke-dashoffset: -69.8; }
    }
    @media (prefers-reduced-motion: reduce) {
      .msn-wind-tail, .msn-wind-body, .msn-wind-head { animation: none; }
      .msn-wind-tail { stroke-dashoffset: -16; opacity: 0.22; }
      .msn-wind-body { stroke-dashoffset: -27; opacity: 0.62; }
      .msn-wind-head { stroke-dashoffset: -35.8; opacity: 0.88; }
    }
  `;

  return {
    defs,
    markup,
    css,
    plateCaption,
    windSummary: `${windData.windLabel} ${Math.round(windData.speed)} km/h`,
    stats: {
      slices: terrainSlices.length,
      majorRoads: roadBuckets.major.length,
      primaryRoads: roadBuckets.primary.length,
      secondaryRoads: roadBuckets.secondary.length,
      windStreams: windStreamCount,
      visitors: geoVisitors.length,
    },
  };
}
