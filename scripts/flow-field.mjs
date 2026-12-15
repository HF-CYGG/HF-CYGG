/**
 * 方案 C1 核心生成艺术引擎（纯 Node.js，零外部依赖）：
 * 1. 2D 五次平滑梯度噪声（Perlin C² 连续）-> 中心差分求二维无散旋度流场（Curl Noise，∇·v = 0）；
 * 2. 联动泰安实时风速、风向与天气型态，叠加每位访客对应的 Lamb-Oseen 高斯截断无散点涡；
 * 3. Jobard-Lefer 等距流线采样 + 空间哈希网格 + 四阶 Runge-Kutta（RK4）双向积分；
 * 4. Douglas-Peucker 路径抽稀 + 中点二次贝塞尔曲线平滑，保证 SVG 锋利轻盈且不打结。
 */

const WEATHER_FIELD_PROFILES = {
  clear: { freq: 0.0052, curlAmp: 1.05, windBias: 0.56, dSep: 9.8 },
  cloudy: { freq: 0.0044, curlAmp: 1.20, windBias: 0.48, dSep: 9.6 },
  fog: { freq: 0.0035, curlAmp: 0.76, windBias: 0.72, dSep: 10.6 },
  rain: { freq: 0.0062, curlAmp: 0.90, windBias: 0.92, dSep: 9.2 },
  snow: { freq: 0.0058, curlAmp: 1.36, windBias: 0.42, dSep: 9.8 },
};

// 12 个均匀分布的二维单位梯度方向
const GRAD_DIRS = Array.from({ length: 12 }, (_, i) => {
  const a = (i * Math.PI * 2) / 12;
  return [Math.cos(a), Math.sin(a)];
});

/**
 * 确定性 32 位哈希（FNV-1a）。
 */
export function hashSeed(input) {
  let h = 2166136261;
  const text = String(input ?? "").toLowerCase();
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 构建带五次平滑插值（C² 连续）的确定性 2D 梯度噪声，供中心差分 Curl 无伪影求导。
 */
export function createGradientNoise2D(seed = 2026) {
  const rand = mulberry32(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) p[i] = i;
  for (let i = 255; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i += 1) perm[i] = p[i & 255];

  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a, b, t) => a + t * (b - a);
  const dot = (gi, x, y) => {
    const g = GRAD_DIRS[gi % 12];
    return g[0] * x + g[1] * y;
  };

  return function noise2D(x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const X = xi & 255;
    const Y = yi & 255;

    const u = fade(xf);
    const v = fade(yf);

    const aa = perm[perm[X] + Y];
    const ab = perm[perm[X] + Y + 1];
    const ba = perm[perm[X + 1] + Y];
    const bb = perm[perm[X + 1] + Y + 1];

    const x1 = lerp(dot(aa, xf, yf), dot(ba, xf - 1, yf), u);
    const x2 = lerp(dot(ab, xf, yf - 1), dot(bb, xf - 1, yf - 1), u);
    return lerp(x1, x2, v);
  };
}

/**
 * 将访客列表确定性排布为互不重叠的点涡坐标（含轻度排斥松弛，适配 1~60 位访客）。
 */
export function layoutVisitorVortices(visitors = [], bounds) {
  const list = Array.isArray(visitors) ? visitors : [];
  if (list.length === 0) return [];

  const { x0, y0, x1, y1 } = bounds;
  const width = x1 - x0;
  const height = y1 - y0;
  const padX = Math.min(54, width * 0.08);
  const padY = Math.min(34, height * 0.17);
  const innerW = Math.max(40, width - padX * 2);
  const innerH = Math.max(40, height - padY * 2);

  // 按时间从早到晚排列，使画面自然记录先后路过的轨迹
  const ordered = [...list].reverse();
  const n = ordered.length;
  const densityScale = n <= 12 ? 1 : Math.max(0.58, Math.sqrt(12 / n));

  const vortices = ordered.map((v, idx) => {
    const h = hashSeed(v.author);
    const h2 = hashSeed(`${v.author}#y`);
    const visits = Math.max(1, Number(v.visits) || 1);
    const isNote = v.kind === "note";

    // 水平分层带微扰，避免单侧堆叠；单人时落在居中略偏右的黄金分割附近
    const baseU = n === 1 ? 0.54 : (idx + 0.5) / n;
    const jitterU = n <= 2 ? 0 : (((h & 0xff) / 255) - 0.5) * Math.min(0.11, 0.72 / n);
    const u = Math.max(0.03, Math.min(0.97, baseU + jitterU));
    // 黄金比例垂直散布 + 哈希抖动，打破横排折线感
    const goldenV = ((idx * 0.61803398875 + ((h2 & 0xff) / 255) * 0.35) % 1);
    const vNorm = 0.12 + goldenV * 0.76;

    const sign = ((h >>> 7) & 1) === 0 ? 1 : -1;
    const visitFactor = 1 + 0.24 * Math.log2(visits);

    return {
      author: v.author,
      kind: isNote ? "note" : "lamp",
      date: v.date ?? "",
      visits,
      x: x0 + padX + u * innerW,
      y: y0 + padY + vNorm * innerH,
      sign,
      coreRadius: Number(((isNote ? 18 : 13.5) * densityScale).toFixed(1)),
      envelopeRadius: Number(((isNote ? 74 : 54) * densityScale).toFixed(1)),
      gamma: Number((sign * (isNote ? 155 : 96) * visitFactor * densityScale).toFixed(1)),
    };
  });

  // 轻度成对排斥松弛，确保任意访客密度下点涡核心之间均保持舒适呼吸距
  const minDist = Math.max(24, Math.min(58, Math.sqrt((innerW * innerH) / (n * 1.45))));
  for (let iter = 0; iter < 16; iter += 1) {
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const dx = vortices[j].x - vortices[i].x;
        const dy = vortices[j].y - vortices[i].y;
        const dist = Math.hypot(dx, dy) || 0.01;
        if (dist < minDist) {
          const push = ((minDist - dist) / dist) * 0.36;
          vortices[i].x -= dx * push;
          vortices[i].y -= dy * push;
          vortices[j].x += dx * push;
          vortices[j].y += dy * push;
        }
      }
    }
    for (const vt of vortices) {
      vt.x = Math.max(x0 + padX, Math.min(x1 - padX, vt.x));
      vt.y = Math.max(y0 + padY, Math.min(y1 - padY, vt.y));
    }
  }

  return vortices;
}

/**
 * 构建合成二维无散速度场：
 *   v(x,y) = Curl(fBm_noise) + 泰安实时风场均匀漂移 + ∑ 访客 Lamb-Oseen 无散点涡
 * 三项各自的散度均严格为 0，保证整个速度场在数学上无散平滑。
 */
export function createVectorField({
  vortices = [],
  weatherKind = "clear",
  timePeriod = "night",
  solarTerm = "",
  windSpeed = null,
  windDirection = null,
} = {}) {
  const profile = WEATHER_FIELD_PROFILES[weatherKind] ?? WEATHER_FIELD_PROFILES.clear;
  const seed = hashSeed(`taian:${weatherKind}:${timePeriod}:${solarTerm || "default"}`);
  const noise = createGradientNoise2D(seed);

  const freq = profile.freq;
  const curlAmp = profile.curlAmp * 85;
  const eps = 0.75;

  // 泰安实时风场：气象风向为来向角（0°=北风向南吹，90°=东风向西吹），在宽画幅上柔和压平垂直分量
  const speedVal =
    typeof windSpeed === "number" && Number.isFinite(windSpeed)
      ? Math.max(2, Math.min(35, windSpeed))
      : 9;
  const windMag = profile.windBias * (0.72 + speedVal * 0.022);

  let windVx;
  let windVy;
  if (typeof windDirection === "number" && Number.isFinite(windDirection)) {
    // 来向角转吹向角（+180°），气象角顺时针以正北为 0°：dx = sin(toRad), dy = -cos(toRad)
    const toRad = ((windDirection + 180) * Math.PI) / 180;
    const rawDx = Math.sin(toRad);
    const rawDy = -Math.cos(toRad);
    // 保持画面舒展的横向视觉流动性，避免正北/正南风把宽画幅切成生硬竖条
    const horizSign = Math.abs(rawDx) < 0.2 ? 1 : Math.sign(rawDx);
    const vx = Math.abs(rawDx) < 0.45 ? horizSign * 0.65 + rawDx * 0.35 : rawDx;
    const vy = rawDy * 0.42;
    const norm = Math.hypot(vx, vy) || 1;
    windVx = (vx / norm) * windMag;
    windVy = (vy / norm) * windMag;
  } else {
    // 缺省风向时按时段给予温和顺滑的横向夜风
    const defaultAngle = weatherKind === "rain" ? 0.24 : -0.09;
    windVx = Math.cos(defaultAngle) * windMag;
    windVy = Math.sin(defaultAngle) * windMag;
  }

  function potential(x, y) {
    const nx = x * freq;
    const ny = y * freq;
    return (noise(nx, ny) + 0.36 * noise(nx * 2.03 + 17.3, ny * 2.03 - 9.7)) * curlAmp;
  }

  function sampleRaw(x, y) {
    // 1. 中心差分 2D Curl Noise（严格无散）
    const dPsiDy = (potential(x, y + eps) - potential(x, y - eps)) / (2 * eps);
    const dPsiDx = (potential(x + eps, y) - potential(x - eps, y)) / (2 * eps);
    let vx = dPsiDy + windVx;
    let vy = -dPsiDx + windVy;

    // 2. 叠加访客 Lamb-Oseen 高斯截断切向点涡（同样严格无散）
    for (let i = 0; i < vortices.length; i += 1) {
      const vt = vortices[i];
      const dx = x - vt.x;
      const dy = y - vt.y;
      const r2 = dx * dx + dy * dy;
      const env2 = vt.envelopeRadius * vt.envelopeRadius;
      if (r2 > env2 * 7) continue;

      const r = Math.sqrt(r2);
      if (r < 1e-4) continue;
      const core2 = vt.coreRadius * vt.coreRadius;
      const vTheta =
        (vt.gamma / (2 * Math.PI * r)) *
        (1 - Math.exp(-r2 / core2)) *
        Math.exp(-r2 / env2);
      vx += (-dy / r) * vTheta;
      vy += (dx / r) * vTheta;
    }

    return [vx, vy];
  }

  function sampleUnit(x, y) {
    const [vx, vy] = sampleRaw(x, y);
    const mag = Math.hypot(vx, vy);
    if (mag < 1e-5) return [0, 0, 0];
    return [vx / mag, vy / mag, mag];
  }

  return {
    profile,
    sampleRaw,
    sampleUnit,
  };
}

/**
 * Douglas-Peucker 折线抽稀，大幅压缩 SVG 节点数同时保持亚像素曲线精度。
 */
export function simplifyPolyline(points, epsilon = 0.65) {
  if (points.length <= 2) return points;

  let maxDist = 0;
  let maxIdx = 0;
  const start = points[0];
  const end = points[points.length - 1];
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lenSq = dx * dx + dy * dy;

  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i];
    let dist;
    if (lenSq < 1e-6) {
      dist = Math.hypot(p.x - start.x, p.y - start.y);
    } else {
      const t = Math.max(0, Math.min(1, ((p.x - start.x) * dx + (p.y - start.y) * dy) / lenSq));
      dist = Math.hypot(p.x - (start.x + t * dx), p.y - (start.y + t * dy));
    }
    if (dist > maxDist) {
      maxDist = dist;
      maxIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyPolyline(points.slice(0, maxIdx + 1), epsilon);
    const right = simplifyPolyline(points.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [start, end];
}

/**
 * 将抽稀后的点列转为 C¹ 连续的中点二次贝塞尔 SVG Path（比三次贝塞尔更省字节且零过冲）。
 */
export function pointsToSmoothSvgPath(points) {
  const n = points.length;
  if (n < 2) return "";
  if (n === 2) {
    return `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)} L${points[1].x.toFixed(1)},${points[1].y.toFixed(1)}`;
  }

  let d = `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`;
  const firstMidX = (points[0].x + points[1].x) * 0.5;
  const firstMidY = (points[0].y + points[1].y) * 0.5;
  d += ` L${firstMidX.toFixed(1)},${firstMidY.toFixed(1)}`;

  for (let i = 1; i < n - 1; i += 1) {
    const p = points[i];
    const next = points[i + 1];
    const mx = (p.x + next.x) * 0.5;
    const my = (p.y + next.y) * 0.5;
    d += ` Q${p.x.toFixed(1)},${p.y.toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)}`;
  }
  const last = points[n - 1];
  d += ` L${last.x.toFixed(1)},${last.y.toFixed(1)}`;
  return d;
}

/**
 * Jobard-Lefer 等距流线核心求解器（空间哈希网格 + 四阶 Runge-Kutta 双向积分）。
 */
export function generateFlowFieldScene({
  visitors = [],
  bounds = { x0: 18, y0: 40, x1: 822, y1: 244 },
  weatherKind = "clear",
  timePeriod = "night",
  solarTerm = "",
  windSpeed = null,
  windDirection = null,
  maxStreamlines = 210,
} = {}) {
  const vortices = layoutVisitorVortices(visitors, bounds);
  const field = createVectorField({
    vortices,
    weatherKind,
    timePeriod,
    solarTerm,
    windSpeed,
    windDirection,
  });

  const dSep = field.profile.dSep;
  const dTest = dSep * 0.56;
  const stepSize = 3.2;
  const maxStepsPerDir = 85;
  const cellSize = dSep;
  const cols = Math.ceil((bounds.x1 - bounds.x0) / cellSize) + 2;
  const rows = Math.ceil((bounds.y1 - bounds.y0) / cellSize) + 2;
  const grid = Array.from({ length: cols * rows }, () => []);

  const inBounds = (x, y) =>
    x >= bounds.x0 && x <= bounds.x1 && y >= bounds.y0 && y <= bounds.y1;

  const cellCoords = (x, y) => [
    Math.floor((x - bounds.x0) / cellSize),
    Math.floor((y - bounds.y0) / cellSize),
  ];

  function isClear(x, y, minDist, currentLineId = -1, currentStep = -1) {
    if (!inBounds(x, y)) return false;
    const minDistSq = minDist * minDist;
    const [cx, cy] = cellCoords(x, y);
    for (let dy = -1; dy <= 1; dy += 1) {
      const ny = cy + dy;
      if (ny < 0 || ny >= rows) continue;
      for (let dx = -1; dx <= 1; dx += 1) {
        const nx = cx + dx;
        if (nx < 0 || nx >= cols) continue;
        const bucket = grid[ny * cols + nx];
        for (let k = 0; k < bucket.length; k += 1) {
          const pt = bucket[k];
          if (pt.lineId === currentLineId) {
            if (Math.abs(pt.step - currentStep) < 12) continue;
          }
          const ddx = x - pt.x;
          const ddy = y - pt.y;
          if (ddx * ddx + ddy * ddy < minDistSq) {
            return false;
          }
        }
      }
    }
    return true;
  }

  function insertPoint(pt) {
    const [cx, cy] = cellCoords(pt.x, pt.y);
    if (cx >= 0 && cx < cols && cy >= 0 && cy < rows) {
      grid[cy * cols + cx].push(pt);
    }
  }

  function rk4Step(x, y, dir) {
    const h = stepSize * dir;
    const [k1x, k1y, m1] = field.sampleUnit(x, y);
    if (m1 < 1e-5) return null;
    const [k2x, k2y, m2] = field.sampleUnit(x + 0.5 * h * k1x, y + 0.5 * h * k1y);
    if (m2 < 1e-5) return null;
    const [k3x, k3y, m3] = field.sampleUnit(x + 0.5 * h * k2x, y + 0.5 * h * k2y);
    if (m3 < 1e-5) return null;
    const [k4x, k4y, m4] = field.sampleUnit(x + h * k3x, y + h * k3y);
    if (m4 < 1e-5) return null;

    const dx = (h / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
    const dy = (h / 6) * (k1y + 2 * k2y + 2 * k3y + k4y);
    return { x: x + dx, y: y + dy, speed: m1 };
  }

  const rawLines = [];

  function traceStreamline(seedX, seedY) {
    if (rawLines.length >= maxStreamlines) return null;
    if (!isClear(seedX, seedY, dSep)) return null;

    const lineId = rawLines.length;
    const [, , speed0] = field.sampleUnit(seedX, seedY);
    if (speed0 < 1e-5) return null;

    const forward = [];
    const backward = [];
    const tempInserted = [];

    const seedPt = { x: seedX, y: seedY, speed: speed0, lineId, step: 0 };
    insertPoint(seedPt);
    tempInserted.push(seedPt);

    // 向前积分
    let x = seedX;
    let y = seedY;
    for (let s = 1; s <= maxStepsPerDir; s += 1) {
      const next = rk4Step(x, y, 1);
      if (!next || !isClear(next.x, next.y, dTest, lineId, s)) break;
      const pt = { x: next.x, y: next.y, speed: next.speed, lineId, step: s };
      forward.push(pt);
      insertPoint(pt);
      tempInserted.push(pt);
      x = next.x;
      y = next.y;
    }

    // 向后积分
    x = seedX;
    y = seedY;
    for (let s = 1; s <= maxStepsPerDir; s += 1) {
      const next = rk4Step(x, y, -1);
      if (!next || !isClear(next.x, next.y, dTest, lineId, -s)) break;
      const pt = { x: next.x, y: next.y, speed: next.speed, lineId, step: -s };
      backward.push(pt);
      insertPoint(pt);
      tempInserted.push(pt);
      x = next.x;
      y = next.y;
    }

    const full = [...backward.reverse(), seedPt, ...forward];
    if (full.length < 4) {
      // 过短的碎线回滚空间网格，释放留白给更舒展的流线
      for (const pt of tempInserted) {
        const [cx, cy] = cellCoords(pt.x, pt.y);
        if (cx >= 0 && cx < cols && cy >= 0 && cy < rows) {
          const bucket = grid[cy * cols + cx];
          const idx = bucket.indexOf(pt);
          if (idx >= 0) bucket.splice(idx, 1);
        }
      }
      return null;
    }

    rawLines.push(full);
    return full;
  }

  const queue = [];

  // 1. 优先在每位访客涡核外围布种（留纸条访客最先占位，确保核心涡环最清晰完整）
  const sortedVortices = [...vortices].sort(
    (a, b) => (b.kind === "note" ? 1 : 0) - (a.kind === "note" ? 1 : 0)
  );
  for (const vt of sortedVortices) {
    for (const ringMult of [0.92, 1.82]) {
      const r = dSep * ringMult;
      for (let a = 0; a < 4; a += 1) {
        const ang = (a * Math.PI) / 2 + 0.35;
        const line = traceStreamline(vt.x + Math.cos(ang) * r, vt.y + Math.sin(ang) * r);
        if (line) queue.push(line);
      }
    }
  }

  // 若暂无访客，从画布居中水平脊线起笔，让第一条风场流线贯穿全景
  if (queue.length === 0) {
    const midY = (bounds.y0 + bounds.y1) * 0.5;
    for (const frac of [0.5, 0.22, 0.78]) {
      const line = traceStreamline(bounds.x0 + (bounds.x1 - bounds.x0) * frac, midY);
      if (line) queue.push(line);
    }
  }

  // 2. 经典 Jobard-Lefer 队列：沿既有流线法向 ±dSep 生长等距流线
  let qHead = 0;
  while (qHead < queue.length && rawLines.length < maxStreamlines) {
    const line = queue[qHead];
    qHead += 1;

    for (let i = 2; i < line.length - 2; i += 4) {
      const prev = line[i - 1];
      const next = line[i + 1];
      const tx = next.x - prev.x;
      const ty = next.y - prev.y;
      const tLen = Math.hypot(tx, ty) || 1;
      const nx = -ty / tLen;
      const ny = tx / tLen;

      for (const side of [1, -1]) {
        const sx = line[i].x + nx * dSep * 1.05 * side;
        const sy = line[i].y + ny * dSep * 1.05 * side;
        const spawned = traceStreamline(sx, sy);
        if (spawned) queue.push(spawned);
        if (rawLines.length >= maxStreamlines) break;
      }
      if (rawLines.length >= maxStreamlines) break;
    }
  }

  // 3. 兜底稀疏网格扫尾，补齐孤立角落
  const sweepStep = dSep * 1.45;
  for (let sy = bounds.y0 + dSep; sy < bounds.y1 - dSep; sy += sweepStep) {
    for (let sx = bounds.x0 + dSep; sx < bounds.x1 - dSep; sx += sweepStep * 1.6) {
      if (rawLines.length >= maxStreamlines) break;
      traceStreamline(sx, sy);
    }
    if (rawLines.length >= maxStreamlines) break;
  }

  // 4. 计算每条流线与访客涡核的亲近度，分类为 note / lamp / ambient 三层视觉语汇
  const noteAnimBudget = new Map();
  const streamlines = rawLines.map((pts, idx) => {
    let minNoteDist = Infinity;
    let closestNoteAuthor = null;
    let minLampDist = Infinity;
    let avgSpeed = 0;

    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i];
      avgSpeed += p.speed;
      for (let v = 0; v < vortices.length; v += 1) {
        const vt = vortices[v];
        const d = Math.hypot(p.x - vt.x, p.y - vt.y);
        if (vt.kind === "note") {
          if (d < minNoteDist) {
            minNoteDist = d;
            closestNoteAuthor = vt.author;
          }
        } else if (d < minLampDist) {
          minLampDist = d;
        }
      }
    }
    avgSpeed /= pts.length;

    let tier = "ambient";
    let animated = false;
    if (minNoteDist <= dSep * 2.55) {
      tier = "note";
      const used = noteAnimBudget.get(closestNoteAuthor) ?? 0;
      if (used < 2 && pts.length >= 12) {
        animated = true;
        noteAnimBudget.set(closestNoteAuthor, used + 1);
      }
    } else if (minLampDist <= dSep * 2.05) {
      tier = "lamp";
    }

    const simplified = simplifyPolyline(pts, 0.65);
    return {
      id: idx,
      tier,
      animated,
      avgSpeed: Number(avgSpeed.toFixed(3)),
      pointCount: simplified.length,
      d: pointsToSmoothSvgPath(simplified),
    };
  });

  return {
    vortices,
    streamlines,
    bounds,
  };
}
