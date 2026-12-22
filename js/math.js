/**
 * Ksheet Surveying Math Engine (Pure functions, zero dependencies)
 * Internal canonical coordinates:
 *   e = Easting (m)
 *   n = Northing (m)
 *   z = Level / Elevation (m) or null
 * Whole-circle bearing (BRG): clockwise from North (+n), range [0, 360).
 */
(function (global) {
  'use strict';

  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;
  const EPS = 1e-12;

  function isFiniteNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function normalizeDeg(deg) {
    if (!isFiniteNum(deg)) return NaN;
    let r = deg % 360;
    if (r < 0) r += 360;
    // Eliminate -0 or tiny 360 floating edge
    if (Math.abs(r) < 1e-12 || Math.abs(r - 360) < 1e-12) return 0;
    return r;
  }

  function degToRad(deg) {
    return deg * DEG2RAD;
  }

  function radToDeg(rad) {
    return rad * RAD2DEG;
  }

  /**
   * Format degrees as DMS with exact integer rounding & carry-over (never shows 60.0").
   * @param {number} deg
   * @param {number} secDecimals default 1
   * @param {boolean} wrap360 default true (wraps to [0, 360))
   * @returns {string}
   */
  function formatDMS(deg, secDecimals = 1, wrap360 = true) {
    if (!isFiniteNum(deg)) return '—';
    const dDec = Math.max(0, Math.min(6, Math.floor(secDecimals)));
    const factor = Math.pow(10, dDec);

    let sign = '';
    let value = deg;
    if (wrap360) {
      value = normalizeDeg(value);
    } else if (value < 0) {
      sign = '-';
      value = Math.abs(value);
    }

    // Round total seconds at target precision first to guarantee correct carry-over
    let totalScaledSec = Math.round(value * 3600 * factor);
    if (wrap360) {
      const fullCircleScaled = 360 * 3600 * factor;
      totalScaledSec = ((totalScaledSec % fullCircleScaled) + fullCircleScaled) % fullCircleScaled;
    }

    const secUnits = Math.floor(totalScaledSec / factor);
    const fracUnits = totalScaledSec % factor;
    const d = Math.floor(secUnits / 3600);
    const m = Math.floor((secUnits % 3600) / 60);
    const s = secUnits % 60;

    const mStr = String(m).padStart(2, '0');
    const sIntStr = String(s).padStart(2, '0');
    const sStr = dDec > 0 ? `${sIntStr}.${String(fracUnits).padStart(dDec, '0')}` : sIntStr;
    return `${sign}${d}°${mStr}′${sStr}″`;
  }

  /**
   * Format degrees as packed DDD.MMSS (surveying / Casio / total-station style).
   * Example: 131°53'45.0" -> "131.5345" (exact integer-second rounding with carry-over).
   * When secDecimals > 0, appends fractional seconds digits (e.g. "131.53450").
   * @param {number} deg
   * @param {number} secDecimals default 0 (whole seconds)
   * @param {boolean} wrap360 default true (wraps to [0, 360))
   * @returns {string}
   */
  function formatPackedDMS(deg, secDecimals = 0, wrap360 = true) {
    if (!isFiniteNum(deg)) return '—';
    const dDec = Math.max(0, Math.min(4, Math.floor(secDecimals)));
    const factor = Math.pow(10, dDec);

    let sign = '';
    let value = deg;
    if (wrap360) {
      value = normalizeDeg(value);
    } else if (value < 0) {
      sign = '-';
      value = Math.abs(value);
    }

    let totalScaledSec = Math.round(value * 3600 * factor);
    if (wrap360) {
      const fullCircleScaled = 360 * 3600 * factor;
      totalScaledSec = ((totalScaledSec % fullCircleScaled) + fullCircleScaled) % fullCircleScaled;
    }

    const secUnits = Math.floor(totalScaledSec / factor);
    const fracUnits = totalScaledSec % factor;
    const d = Math.floor(secUnits / 3600);
    const m = Math.floor((secUnits % 3600) / 60);
    const s = secUnits % 60;

    const mStr = String(m).padStart(2, '0');
    const sStr = String(s).padStart(2, '0');
    const fracStr = dDec > 0 ? String(fracUnits).padStart(dDec, '0') : '';
    return `${sign}${d}.${mStr}${sStr}${fracStr}`;
  }

  /**
   * Parse flexible angle string into decimal degrees.
   * mode: 'packed' | 'dms' | 'deg' | 'rad'
   * Examples in packed mode (DDD.MMSS):
   *   131.5345 -> 131°53'45"   |   261.16379 -> 261°16'37.9"
   * Examples in dms mode:
   *   261°16'37.9"  |  261 16 37.9  |  261-16-37.9  |  261:16:37.9  |  261°16.5'
   *   Single token like "261.2772" is treated as decimal degrees.
   */
  function parseAngle(input, mode = 'dms') {
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) return NaN;
      if (mode === 'rad') return radToDeg(input);
      if (mode !== 'packed') return input;
    }
    const raw = String(input ?? '').trim();
    if (!raw) return NaN;

    if (mode === 'packed') {
      const cleanedPacked = raw.replace(/[°\s]/g, '');
      const match = cleanedPacked.match(/^([+-]?)(\d+)(?:\.(\d+))?$/);
      if (!match) return NaN;
      const sign = match[1] === '-' ? -1 : 1;
      const d = Number(match[2]);
      const frac = (match[3] || '').padEnd(4, '0');
      const m = Number(frac.slice(0, 2));
      const sInt = Number(frac.slice(2, 4));
      const sFrac = frac.length > 4 ? Number('0.' + frac.slice(4)) : 0;
      const s = sInt + sFrac;
      if (m >= 60 || s >= 60) return NaN;
      return sign * (d + m / 60 + s / 3600);
    }

    if (mode === 'deg') {
      const n = Number(raw.replace(/[°\s]/g, ''));
      return Number.isFinite(n) ? n : NaN;
    }
    if (mode === 'rad') {
      const n = Number(raw.replace(/rad/gi, '').trim());
      return Number.isFinite(n) ? radToDeg(n) : NaN;
    }

    // DMS mode
    const cleaned = raw
      .replace(/[″”"sS]/g, ' ')
      .replace(/[′’'mM]/g, ' ')
      .replace(/[°ºdD]/g, ' ')
      .replace(/[:]/g, ' ')
      .trim();

    let sign = 1;
    let body = cleaned;
    if (body.startsWith('-')) {
      sign = -1;
      body = body.slice(1).trim();
    } else if (body.startsWith('+')) {
      body = body.slice(1).trim();
    }

    // Replace dash delimiters between numbers (after leading sign is stripped)
    body = body.replace(/[-–—]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!body) return NaN;

    const parts = body.split(' ').map(Number);
    if (parts.some((p) => !Number.isFinite(p) || p < 0)) return NaN;
    if (parts.length === 1) return sign * parts[0];
    if (parts.length === 2) return sign * (parts[0] + parts[1] / 60);
    if (parts.length === 3) return sign * (parts[0] + parts[1] / 60 + parts[2] / 3600);
    return NaN;
  }

  /**
   * NE -> OS (Coordinate Inverse Calculation)
   * Returns HD, BRG, Back BRG, dE, dN, dZ, dZmm, SD, gradePct, slopeRatio
   */
  function calcNEtoOS(a, b) {
    if (!a || !b || !isFiniteNum(a.e) || !isFiniteNum(a.n) || !isFiniteNum(b.e) || !isFiniteNum(b.n)) {
      return { valid: false, error: '请输入有效的起点和终点坐标' };
    }
    const dE = b.e - a.e;
    const dN = b.n - a.n;
    const hd = Math.hypot(dE, dN);
    const samePoint = hd < 1e-9;
    const bearingDeg = samePoint ? null : normalizeDeg(radToDeg(Math.atan2(dE, dN)));
    const backBearingDeg = samePoint ? null : normalizeDeg(bearingDeg + 180);

    const hasZ = isFiniteNum(a.z) && isFiniteNum(b.z);
    const dZ = hasZ ? b.z - a.z : null;
    const dZmm = hasZ ? dZ * 1000 : null;
    const sd = hasZ ? Math.hypot(hd, dZ) : hd;
    const gradePct = hasZ && !samePoint ? (dZ / hd) * 100 : null;
    const slopeRatio = hasZ && Math.abs(dZ) > 1e-9 ? hd / Math.abs(dZ) : null;

    return {
      valid: true,
      samePoint,
      dE,
      dN,
      hd,
      bearingDeg,
      backBearingDeg,
      hasZ,
      dZ,
      dZmm,
      sd,
      gradePct,
      slopeRatio
    };
  }

  /**
   * OS -> NE (Coordinate Forward / Setting-out Calculation)
   */
  function calcOStoNE(origin, bearingDeg, hd, dZ = null) {
    if (!origin || !isFiniteNum(origin.e) || !isFiniteNum(origin.n)) {
      return { valid: false, error: '请输入有效的起点坐标' };
    }
    if (!isFiniteNum(bearingDeg)) {
      return { valid: false, error: '请输入有效的方位角' };
    }
    if (!isFiniteNum(hd) || hd < 0) {
      return { valid: false, error: '水平距离必须是非负数值' };
    }
    const brg = normalizeDeg(bearingDeg);
    const rad = degToRad(brg);
    const dE = hd * Math.sin(rad);
    const dN = hd * Math.cos(rad);
    const e = origin.e + dE;
    const n = origin.n + dN;
    const hasZ = isFiniteNum(origin.z) && isFiniteNum(dZ);
    const z = hasZ ? origin.z + dZ : (isFiniteNum(origin.z) ? origin.z : null);

    return {
      valid: true,
      bearingDeg: brg,
      hd,
      dE,
      dN,
      dZ: isFiniteNum(dZ) ? dZ : null,
      target: { e, n, z }
    };
  }

  /**
   * Point-to-Line Projection (Chainage & Offset)
   * Right of line A->B is positive (+), Left is negative (-).
   */
  function calcLineOffset(a, b, p) {
    if (
      !a || !b || !p ||
      !isFiniteNum(a.e) || !isFiniteNum(a.n) ||
      !isFiniteNum(b.e) || !isFiniteNum(b.n) ||
      !isFiniteNum(p.e) || !isFiniteNum(p.n)
    ) {
      return { valid: false, error: '请输入有效的基线 A、B 和检查点 P 坐标' };
    }
    const dE = b.e - a.e;
    const dN = b.n - a.n;
    const baseLen = Math.hypot(dE, dN);
    if (baseLen < 1e-9) {
      return { valid: false, error: '基线起点 A 与终点 B 重合，无法计算偏距' };
    }
    const uE = dE / baseLen;
    const uN = dN / baseLen;
    // Clockwise 90° normal (Right side positive)
    const rE = uN;
    const rN = -uE;

    const pE = p.e - a.e;
    const pN = p.n - a.n;

    const chainage = pE * uE + pN * uN;
    const offset = pE * rE + pN * rN;
    const foot = {
      e: a.e + chainage * uE,
      n: a.n + chainage * uN,
      z: (isFiniteNum(a.z) && isFiniteNum(b.z))
        ? a.z + (chainage / baseLen) * (b.z - a.z)
        : null
    };
    const bearingAB = normalizeDeg(radToDeg(Math.atan2(dE, dN)));
    const distAP = Math.hypot(pE, pN);
    const remainToB = baseLen - chainage;
    const dZvsDesign = (isFiniteNum(p.z) && isFiniteNum(foot.z)) ? (p.z - foot.z) : null;

    return {
      valid: true,
      baseLen,
      bearingAB,
      chainage,
      remainToB,
      offset,
      side: Math.abs(offset) < 1e-6 ? 'on' : (offset > 0 ? 'right' : 'left'),
      foot,
      distAP,
      dZvsDesign
    };
  }

  /**
   * Polygon Area & Perimeter (Shoelace formula shifted to origin for high precision)
   */
  function calcPolygonArea(points) {
    if (!Array.isArray(points) || points.length < 3) {
      return { valid: false, error: '至少需要 3 个顶点才能计算面积' };
    }
    for (let i = 0; i < points.length; i++) {
      if (!isFiniteNum(points[i].e) || !isFiniteNum(points[i].n)) {
        return { valid: false, error: `第 ${i + 1} 个顶点坐标无效` };
      }
    }
    const e0 = points[0].e;
    const n0 = points[0].n;
    let sum = 0;
    let perimeter = 0;
    const edges = [];

    for (let i = 0; i < points.length; i++) {
      const p1 = points[i];
      const p2 = points[(i + 1) % points.length];
      const x1 = p1.e - e0;
      const y1 = p1.n - n0;
      const x2 = p2.e - e0;
      const y2 = p2.n - n0;
      sum += x1 * y2 - x2 * y1;
      const len = Math.hypot(p2.e - p1.e, p2.n - p1.n);
      perimeter += len;
      edges.push(len);
    }
    const areaSqm = Math.abs(sum) / 2;
    return {
      valid: true,
      areaSqm,
      areaSqft: areaSqm * 10.763910416709722,
      areaHa: areaSqm / 10000,
      areaMu: areaSqm / (2000 / 3),
      perimeter,
      edges,
      isCW: sum < 0 // In E(x), N(y) plane, negative shoelace = clockwise
    };
  }

  /**
   * Intersection of two infinite lines defined by (A, B) and (C, D)
   */
  function calcLineIntersection(a, b, c, d) {
    const pts = [a, b, c, d];
    if (pts.some((p) => !p || !isFiniteNum(p.e) || !isFiniteNum(p.n))) {
      return { valid: false, error: '请输入 4 个有效点坐标' };
    }
    const rE = b.e - a.e;
    const rN = b.n - a.n;
    const sE = d.e - c.e;
    const sN = d.n - c.n;

    if (Math.hypot(rE, rN) < 1e-9 || Math.hypot(sE, sN) < 1e-9) {
      return { valid: false, error: '直线两端点不能重合' };
    }

    const denom = rE * sN - rN * sE;
    if (Math.abs(denom) < EPS * Math.hypot(rE, rN) * Math.hypot(sE, sN)) {
      return { valid: false, error: '两直线平行或重合，无唯一交点' };
    }

    const qpE = c.e - a.e;
    const qpN = c.n - a.n;
    const t = (qpE * sN - qpN * sE) / denom;
    const u = (qpE * rN - qpN * rE) / denom;

    const point = {
      e: a.e + t * rE,
      n: a.n + t * rN,
      z: null
    };

    const brgAB = normalizeDeg(radToDeg(Math.atan2(rE, rN)));
    const brgCD = normalizeDeg(radToDeg(Math.atan2(sE, sN)));
    let angleBetween = Math.abs(brgCD - brgAB);
    if (angleBetween > 180) angleBetween = 360 - angleBetween;

    return {
      valid: true,
      point,
      t,
      u,
      onSegmentAB: t >= -1e-9 && t <= 1 + 1e-9,
      onSegmentCD: u >= -1e-9 && u <= 1 + 1e-9,
      angleBetween,
      brgAB,
      brgCD
    };
  }

  /**
   * Level / Gradient Interpolation between A(d=0, zA) and B(d=L, zB)
   */
  function calcGradeInterp(zA, zB, distAB, targetDist) {
    if (!isFiniteNum(zA) || !isFiniteNum(zB) || !isFiniteNum(distAB) || distAB <= 0) {
      return { valid: false, error: '请输入有效的高程与正水平距离' };
    }
    const dZ = zB - zA;
    const gradePct = (dZ / distAB) * 100;
    const slopeRatio = Math.abs(dZ) > 1e-9 ? distAB / Math.abs(dZ) : null;
    const zTarget = isFiniteNum(targetDist) ? zA + (targetDist / distAB) * dZ : null;
    return {
      valid: true,
      dZ,
      dZmm: dZ * 1000,
      gradePct,
      slopeRatio,
      zTarget
    };
  }

  /**
   * Format height diff in mm with directional arrows matching Ksheet style
   */
  function formatHeightDiffMM(dZmm) {
    if (!isFiniteNum(dZmm)) return { text: '—', arrow: '', dir: 'none' };
    const rounded = Math.round(dZmm);
    if (rounded === 0) return { text: '0 mm', arrow: '→', dir: 'flat' };
    const sign = rounded > 0 ? '+' : '';
    return {
      text: `${sign}${rounded} mm`,
      arrow: rounded > 0 ? '↑↑↑' : '↓↓↓',
      dir: rounded > 0 ? 'up' : 'down'
    };
  }

  /**
   * Map user-entered (x, y) to internal (e, n) according to convention.
   * 'EN' = X(East), Y(North) [default, matches user screenshot]
   * 'NE' = X(North), Y(East) [mainland China CGCS2000 convention]
   */
  function xyToEN(x, y, convention = 'EN') {
    return convention === 'NE' ? { e: y, n: x } : { e: x, n: y };
  }

  function enToXY(e, n, convention = 'EN') {
    return convention === 'NE' ? { x: n, y: e } : { x: e, y: n };
  }

  /**
   * Circular Arc Chainage & Radial Offset (Left negative, Right positive)
   * @param {{e:number,n:number,z?:number|null}} a Arc start point
   * @param {{e:number,n:number,z?:number|null}} b Arc end point
   * @param {number} radius Circle radius (m), must be >= chord/2
   * @param {'R'|'L'} turnDir Curve turn direction from A to B ('R'=clockwise/right, 'L'=CCW/left)
   * @param {{e:number,n:number,z?:number|null}} p Measured point P
   */
  function calcArcOffset(a, b, radius, turnDir, p) {
    if (!a || !b || !p || !isFiniteNum(a.e) || !isFiniteNum(a.n) || !isFiniteNum(b.e) || !isFiniteNum(b.n) || !isFiniteNum(p.e) || !isFiniteNum(p.n)) {
      return { valid: false, error: '请输入有效的弧起点 A、终点 B 和测点 P 坐标' };
    }
    if (!isFiniteNum(radius) || radius <= 0) {
      return { valid: false, error: '圆曲线半径 R 必须大于 0' };
    }
    const dir = turnDir === 'L' ? 'L' : 'R';
    const dE = b.e - a.e;
    const dN = b.n - a.n;
    const chord = Math.hypot(dE, dN);
    if (chord < 1e-6) {
      return { valid: false, error: '弧起点 A 与终点 B 重合，无法确定圆曲线' };
    }
    if (chord > 2 * radius + 1e-6) {
      return { valid: false, error: `A→B 弦长 (${chord.toFixed(3)} m) 大于圆直径 2R (${(2 * radius).toFixed(3)} m)` };
    }

    const midE = (a.e + b.e) / 2;
    const midN = (a.n + b.n) / 2;
    // Right unit normal to A->B vector (dE, dN) is (dN/c, -dE/c)
    const rE = dN / chord;
    const rN = -dE / chord;
    const h = Math.sqrt(Math.max(0, radius * radius - (chord / 2) * (chord / 2)));
    const sign = dir === 'R' ? 1 : -1;
    const center = {
      e: midE + sign * h * rE,
      n: midN + sign * h * rN
    };

    const azA = normalizeDeg(radToDeg(Math.atan2(a.e - center.e, a.n - center.n)));
    const azB = normalizeDeg(radToDeg(Math.atan2(b.e - center.e, b.n - center.n)));
    const distP = Math.hypot(p.e - center.e, p.n - center.n);
    if (distP < 1e-9) {
      return { valid: false, error: '测点 P 与圆心重合，无法唯一确定弧上投影点' };
    }
    const azP = normalizeDeg(radToDeg(Math.atan2(p.e - center.e, p.n - center.n)));

    const centralAngleDeg = dir === 'R' ? normalizeDeg(azB - azA) : normalizeDeg(azA - azB);
    const arcLen = radius * degToRad(centralAngleDeg);

    // Map angular sweep from A to P so points slightly before A yield negative chainage
    let sweepAP = dir === 'R' ? normalizeDeg(azP - azA) : normalizeDeg(azA - azP);
    if (sweepAP > centralAngleDeg + (360 - centralAngleDeg) / 2) {
      sweepAP -= 360;
    }
    const chainage = radius * degToRad(sweepAP);
    const remainToB = arcLen - chainage;

    // Right turn: center is on right side -> inside arc (distP < R) is right (+), outside is left (-)
    // Left turn: center is on left side -> inside arc (distP < R) is left (-), outside is right (+)
    const offset = dir === 'R' ? radius - distP : distP - radius;
    const side = Math.abs(offset) < 1e-4 ? 'on' : offset > 0 ? 'right' : 'left';

    const foot = {
      e: center.e + radius * ((p.e - center.e) / distP),
      n: center.n + radius * ((p.n - center.n) / distP)
    };
    const tangentBearing = dir === 'R' ? normalizeDeg(azP + 90) : normalizeDeg(azP - 90);

    let designZ = null;
    let dZvsDesign = null;
    if (isFiniteNum(a.z) && isFiniteNum(b.z) && arcLen > 1e-9) {
      designZ = a.z + (chainage / arcLen) * (b.z - a.z);
      if (isFiniteNum(p.z)) {
        dZvsDesign = p.z - designZ;
      }
    }

    return {
      valid: true,
      turnDir: dir,
      radius,
      chord,
      center,
      centralAngleDeg,
      arcLen,
      chainage,
      remainToB,
      offset,
      side,
      foot,
      tangentBearing,
      designZ,
      dZvsDesign
    };
  }

  /**
   * Free Station / Distance-Distance Resection from two known control points A and B.
   * Returns both Right-side and Left-side solutions relative to directed baseline A -> B.
   */
  function calcResectionDist(a, b, distA, distB) {
    if (!a || !b || !isFiniteNum(a.e) || !isFiniteNum(a.n) || !isFiniteNum(b.e) || !isFiniteNum(b.n)) {
      return { valid: false, error: '请输入有效的已知点 A 和 B 坐标' };
    }
    if (!isFiniteNum(distA) || !isFiniteNum(distB) || distA <= 0 || distB <= 0) {
      return { valid: false, error: '测站到 A、B 的水平距离必须大于 0' };
    }
    const dE = b.e - a.e;
    const dN = b.n - a.n;
    const d = Math.hypot(dE, dN);
    if (d < 1e-6) {
      return { valid: false, error: '已知点 A 与 B 重合，无法交会' };
    }
    if (distA + distB < d - 1e-4) {
      return { valid: false, error: `两距离之和 (${(distA + distB).toFixed(3)} m) 小于 A-B 基线长 (${d.toFixed(3)} m)，无解` };
    }
    if (Math.abs(distA - distB) > d + 1e-4) {
      return { valid: false, error: `两距离之差 (${Math.abs(distA - distB).toFixed(3)} m) 大于 A-B 基线长 (${d.toFixed(3)} m)，无解` };
    }

    const uE = dE / d;
    const uN = dN / d;
    const rE = uN;
    const rN = -uE;

    const x = (d * d + distA * distA - distB * distB) / (2 * d);
    const hSq = distA * distA - x * x;
    const h = Math.sqrt(Math.max(0, hSq));

    const makeSol = (sideSign) => {
      const pt = {
        e: a.e + x * uE + sideSign * h * rE,
        n: a.n + x * uN + sideSign * h * rN,
        z: null
      };
      const brgToA = normalizeDeg(radToDeg(Math.atan2(a.e - pt.e, a.n - pt.n)));
      const brgToB = normalizeDeg(radToDeg(Math.atan2(b.e - pt.e, b.n - pt.n)));
      return { point: pt, brgToA, brgToB };
    };

    const cosGamma = Math.max(-1, Math.min(1, (distA * distA + distB * distB - d * d) / (2 * distA * distB)));
    const intersectionAngleDeg = radToDeg(Math.acos(cosGamma));
    const weakGeometry = intersectionAngleDeg < 30 || intersectionAngleDeg > 150;

    return {
      valid: true,
      baseLen: d,
      intersectionAngleDeg,
      weakGeometry,
      right: makeSol(1),
      left: makeSol(-1)
    };
  }

  global.SurveyMath = {
    normalizeDeg,
    degToRad,
    radToDeg,
    formatDMS,
    formatPackedDMS,
    parseAngle,
    calcNEtoOS,
    calcOStoNE,
    calcLineOffset,
    calcArcOffset,
    calcResectionDist,
    calcPolygonArea,
    calcLineIntersection,
    calcGradeInterp,
    formatHeightDiffMM,
    xyToEN,
    enToXY
  };
})(typeof window !== 'undefined' ? window : globalThis);
