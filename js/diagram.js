/**
 * CAD / Radar-Grade Interactive Surveying Diagram Engine
 * Features:
 *  - Real coordinate grid lines & Easting/Northing axis ticks (E horizontal, N vertical up)
 *  - 360° polar compass ring around Station A + clockwise bearing sweep sector
 *  - Dynamic scale bar (m)
 *  - Mini elevation profile strip (when A and B have Z / Reduced Level)
 *  - Interactive wheel zoom, drag pan, double-click / Fit reset
 */
(function (global) {
  'use strict';

  const viewStates = new WeakMap();
  const renderers = new WeakMap();
  let overlayStations = [];
  let overlayEnabled = true;

  function setOverlayStations(list, enabled) {
    if (Array.isArray(list)) overlayStations = list;
    if (typeof enabled === 'boolean') overlayEnabled = enabled;
  }

  function getState(canvas) {
    let st = viewStates.get(canvas);
    if (!st) {
      st = {
        zoom: 1,
        panX: 0,
        panY: 0,
        pointers: new Map(),
        lastPinchDist: 0,
        lastPinchMid: null,
        bound: false
      };
      viewStates.set(canvas, st);
    }
    return st;
  }

  function getPinchMetrics(pointers) {
    const pts = Array.from(pointers.values());
    const p1 = pts[0];
    const p2 = pts[1];
    return {
      dist: Math.hypot(p2.x - p1.x, p2.y - p1.y),
      midX: (p1.x + p2.x) / 2,
      midY: (p1.y + p2.y) / 2
    };
  }

  function bindInteraction(canvas) {
    const st = getState(canvas);
    if (st.bound) return;
    st.bound = true;
    canvas.style.touchAction = 'none';

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      zoomAt(canvas, factor, mx, my, rect.width, rect.height);
    }, { passive: false });

    canvas.addEventListener('pointerdown', (e) => {
      st.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (st.pointers.size === 2) {
        const m = getPinchMetrics(st.pointers);
        st.lastPinchDist = m.dist;
        st.lastPinchMid = { x: m.midX, y: m.midY };
      }
      try { canvas.setPointerCapture(e.pointerId); } catch {}
    });

    canvas.addEventListener('pointermove', (e) => {
      const prev = st.pointers.get(e.pointerId);
      if (!prev) return;
      const next = { x: e.clientX, y: e.clientY };

      if (st.pointers.size === 1) {
        st.panX += next.x - prev.x;
        st.panY += next.y - prev.y;
        st.pointers.set(e.pointerId, next);
        redraw(canvas);
      } else if (st.pointers.size >= 2) {
        st.pointers.set(e.pointerId, next);
        const m = getPinchMetrics(st.pointers);
        const rect = canvas.getBoundingClientRect();
        if (st.lastPinchMid) {
          st.panX += m.midX - st.lastPinchMid.x;
          st.panY += m.midY - st.lastPinchMid.y;
        }
        if (st.lastPinchDist > 8 && m.dist > 8) {
          const factor = m.dist / st.lastPinchDist;
          zoomAt(canvas, factor, m.midX - rect.left, m.midY - rect.top, rect.width, rect.height);
        } else {
          redraw(canvas);
        }
        st.lastPinchDist = m.dist;
        st.lastPinchMid = { x: m.midX, y: m.midY };
      }
    });

    const endPointer = (e) => {
      if (!st.pointers.has(e.pointerId)) return;
      st.pointers.delete(e.pointerId);
      if (st.pointers.size < 2) {
        st.lastPinchDist = 0;
        st.lastPinchMid = null;
      } else if (st.pointers.size === 2) {
        const m = getPinchMetrics(st.pointers);
        st.lastPinchDist = m.dist;
        st.lastPinchMid = { x: m.midX, y: m.midY };
      }
      try { canvas.releasePointerCapture(e.pointerId); } catch {}
    };
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('lostpointercapture', endPointer);

    canvas.addEventListener('dblclick', () => resetView(canvas));
  }

  function zoomAt(canvas, factor, mx, my, w, h) {
    const st = getState(canvas);
    const oldZoom = st.zoom;
    const newZoom = Math.max(0.25, Math.min(20, oldZoom * factor));
    const ratio = newZoom / oldZoom;
    const cx = w / 2;
    const cy = h / 2;
    st.panX = (mx - cx) - ratio * (mx - cx - st.panX);
    st.panY = (my - cy) - ratio * (my - cy - st.panY);
    st.zoom = newZoom;
    redraw(canvas);
  }

  function zoomBy(canvas, factor) {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    zoomAt(canvas, factor, rect.width / 2, rect.height / 2, rect.width, rect.height);
  }

  function resetView(canvas) {
    if (!canvas) return;
    const st = getState(canvas);
    st.zoom = 1;
    st.panX = 0;
    st.panY = 0;
    redraw(canvas);
  }

  function redraw(canvas) {
    const fn = renderers.get(canvas);
    if (fn) fn();
  }

  function getPalette() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    return isDark
      ? {
          bg: '#071220',
          bgGrad: '#0b1a2e',
          grid: 'rgba(56, 189, 248, 0.09)',
          gridMajor: 'rgba(56, 189, 248, 0.16)',
          axisText: 'rgba(125, 211, 252, 0.58)',
          northRay: 'rgba(56, 189, 248, 0.55)',
          compassRing: 'rgba(56, 189, 248, 0.24)',
          compassTick: 'rgba(148, 163, 184, 0.42)',
          sweepFill: 'rgba(56, 189, 248, 0.16)',
          sweepStroke: 'rgba(56, 189, 248, 0.72)',
          line: '#f59e0b',
          lineGlow: 'rgba(245, 158, 11, 0.3)',
          baseLine: '#38bdf8',
          offsetLine: '#fb7185',
          text: '#f1f5f9',
          muted: '#8297b2',
          ptA: '#38bdf8',
          ptB: '#f59e0b',
          ptP: '#fb7185',
          profBg: 'rgba(12, 24, 41, 0.9)',
          profBorder: 'rgba(56, 189, 248, 0.22)',
          profUp: '#34d399',
          profDown: '#fb7185',
          profFlat: '#38bdf8',
          labelBg: 'rgba(7, 18, 32, 0.85)',
          polyFill: 'rgba(56, 189, 248, 0.14)'
        }
      : {
          bg: '#f5f9fd',
          bgGrad: '#eaf2fa',
          grid: 'rgba(15, 39, 68, 0.075)',
          gridMajor: 'rgba(2, 132, 199, 0.16)',
          axisText: 'rgba(15, 39, 68, 0.55)',
          northRay: 'rgba(2, 132, 199, 0.5)',
          compassRing: 'rgba(2, 132, 199, 0.25)',
          compassTick: 'rgba(15, 39, 68, 0.32)',
          sweepFill: 'rgba(2, 132, 199, 0.13)',
          sweepStroke: 'rgba(2, 132, 199, 0.65)',
          line: '#d97706',
          lineGlow: 'rgba(217, 119, 6, 0.18)',
          baseLine: '#0284c7',
          offsetLine: '#dc2626',
          text: '#0f172a',
          muted: '#64748b',
          ptA: '#0284c7',
          ptB: '#d97706',
          ptP: '#dc2626',
          profBg: 'rgba(255, 255, 255, 0.92)',
          profBorder: 'rgba(2, 132, 199, 0.24)',
          profUp: '#059669',
          profDown: '#dc2626',
          profFlat: '#0284c7',
          labelBg: 'rgba(245, 249, 253, 0.9)',
          polyFill: 'rgba(2, 132, 199, 0.12)'
        };
  }

  function setupCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(240, rect.width || canvas.clientWidth || 320);
    const h = Math.max(180, rect.height || canvas.clientHeight || 240);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function niceStep(rawStep) {
    if (!Number.isFinite(rawStep) || rawStep <= 0) return 1;
    const exp = Math.floor(Math.log10(rawStep));
    const base = Math.pow(10, exp);
    const frac = rawStep / base;
    if (frac <= 1) return 1 * base;
    if (frac <= 2) return 2 * base;
    if (frac <= 5) return 5 * base;
    return 10 * base;
  }

  function drawBackdrop(ctx, w, h, p) {
    const grad = ctx.createRadialGradient(w * 0.5, h * 0.42, 10, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
    grad.addColorStop(0, p.bgGrad);
    grad.addColorStop(1, p.bg);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  function drawCoordGrid(ctx, w, h, mapH, projInfo, p) {
    const { midE, midN, scale, panX, panY } = projInfo;
    const cx = w / 2 + panX;
    const cy = mapH / 2 + panY;

    // World bounds visible in viewport
    const minE = midE - cx / scale;
    const maxE = midE + (w - cx) / scale;
    const maxN = midN + cy / scale;
    const minN = midN - (mapH - cy) / scale;

    const targetPx = 68;
    const step = niceStep(targetPx / scale);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, mapH);
    ctx.clip();

    ctx.lineWidth = 1;
    const startE = Math.floor(minE / step) * step;
    const startN = Math.floor(minN / step) * step;

    ctx.strokeStyle = p.grid;
    ctx.beginPath();
    for (let e = startE; e <= maxE; e += step) {
      const sx = cx + (e - midE) * scale;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, mapH);
    }
    for (let n = startN; n <= maxN; n += step) {
      const sy = cy - (n - midN) * scale;
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
    }
    ctx.stroke();

    // Axis ticks (real coordinates!)
    const dec = step < 1 ? 1 : 0;
    ctx.font = '10px ui-monospace, Consolas, monospace';
    ctx.fillStyle = p.axisText;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (let e = startE; e <= maxE; e += step) {
      const sx = cx + (e - midE) * scale;
      if (sx > 48 && sx < w - 34) {
        ctx.fillText(`${e.toFixed(dec)}E`, sx, mapH - 4);
      }
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let n = startN; n <= maxN; n += step) {
      const sy = cy - (n - midN) * scale;
      if (sy > 20 && sy < mapH - 22) {
        ctx.fillText(`${n.toFixed(dec)}N`, 6, sy - 6);
      }
    }
    ctx.restore();
  }

  function drawNorthRose(ctx, w, p) {
    const nx = w - 28;
    const ny = 30;
    ctx.save();
    ctx.strokeStyle = p.compassRing;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(nx, ny, 16, 0, Math.PI * 2);
    ctx.stroke();

    // North needle
    ctx.fillStyle = p.ptB;
    ctx.beginPath();
    ctx.moveTo(nx, ny - 13);
    ctx.lineTo(nx - 4, ny);
    ctx.lineTo(nx + 4, ny);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = p.muted;
    ctx.beginPath();
    ctx.moveTo(nx, ny + 12);
    ctx.lineTo(nx - 3.5, ny);
    ctx.lineTo(nx + 3.5, ny);
    ctx.closePath();
    ctx.fill();

    ctx.font = 'bold 9.5px ui-monospace, Consolas, monospace';
    ctx.fillStyle = p.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('N', nx, ny - 16);
    ctx.restore();
  }

  function drawScaleBar(ctx, w, mapH, scale, p) {
    const maxPx = 92;
    const rawMeters = maxPx / scale;
    const meters = niceStep(rawMeters * 0.65);
    const barPx = meters * scale;
    if (!Number.isFinite(barPx) || barPx < 22 || barPx > 140) return;

    const x2 = w - 12;
    const x1 = x2 - barPx;
    const y = mapH - 18;
    const label = meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters < 1 ? meters.toFixed(1) : Math.round(meters)} m`;

    ctx.save();
    ctx.strokeStyle = p.axisText;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x1, y - 4);
    ctx.lineTo(x1, y);
    ctx.lineTo(x2, y);
    ctx.lineTo(x2, y - 4);
    ctx.stroke();

    ctx.font = '10px ui-monospace, Consolas, monospace';
    ctx.fillStyle = p.axisText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(label, (x1 + x2) / 2, y - 3);
    ctx.restore();
  }

  function makeProjector(points, w, mapH, st, pad = 54) {
    let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
    for (const pt of points) {
      if (pt.e < minE) minE = pt.e;
      if (pt.e > maxE) maxE = pt.e;
      if (pt.n < minN) minN = pt.n;
      if (pt.n > maxN) maxN = pt.n;
    }
    const spanE = Math.max(maxE - minE, 1e-3);
    const spanN = Math.max(maxN - minN, 1e-3);
    const availW = Math.max(60, w - pad * 2);
    const availH = Math.max(60, mapH - pad * 2);
    const baseScale = Math.min(availW / spanE, availH / spanN);
    const scale = baseScale * st.zoom;
    const midE = (minE + maxE) / 2;
    const midN = (minN + maxN) / 2;

    const project = (pt) => ({
      x: w / 2 + st.panX + (pt.e - midE) * scale,
      y: mapH / 2 + st.panY - (pt.n - midN) * scale
    });
    return { project, midE, midN, scale, panX: st.panX, panY: st.panY };
  }

  function drawCompassRing(ctx, cx, cy, r, bearingDeg, p) {
    ctx.save();
    // Outer ring
    ctx.strokeStyle = p.compassRing;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    // Ticks every 30°, longer every 90°
    for (let deg = 0; deg < 360; deg += 30) {
      const rad = -Math.PI / 2 + (deg * Math.PI) / 180;
      const major = deg % 90 === 0;
      const rIn = r - (major ? 6 : 3);
      ctx.strokeStyle = major ? p.northRay : p.compassTick;
      ctx.lineWidth = major ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(cx + rIn * Math.cos(rad), cy + rIn * Math.sin(rad));
      ctx.lineTo(cx + r * Math.cos(rad), cy + r * Math.sin(rad));
      ctx.stroke();
    }

    // Translucent bearing sweep wedge clockwise from North
    if (Number.isFinite(bearingDeg)) {
      const start = -Math.PI / 2;
      const end = start + (bearingDeg * Math.PI) / 180;
      ctx.fillStyle = p.sweepFill;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r * 0.78, start, end, false);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = p.sweepStroke;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.78, start, end, false);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawDot(ctx, x, y, color, label, offX = 0, offY = -14, p) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fillStyle = color === p.ptA ? 'rgba(56,189,248,0.2)' : 'rgba(245,158,11,0.2)';
    ctx.fill();

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 4.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    if (label) {
      ctx.font = 'bold 11.5px ui-monospace, Consolas, monospace';
      const tw = ctx.measureText(label).width;
      const lx = x + offX;
      const ly = y + offY;
      ctx.fillStyle = p.labelBg;
      ctx.fillRect(lx - tw / 2 - 4, ly - 8, tw + 8, 16);
      ctx.fillStyle = p.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx, ly);
    }
    ctx.restore();
  }

  function drawArrowHead(ctx, x1, y1, x2, y2, color) {
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const len = 10.5;
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - len * Math.cos(ang - 0.36), y2 - len * Math.sin(ang - 0.36));
    ctx.lineTo(x2 - len * Math.cos(ang + 0.36), y2 - len * Math.sin(ang + 0.36));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawElevationStrip(ctx, w, h, stripH, a, b, labelA, labelB, p) {
    const yTop = h - stripH;
    const dZ = b.z - a.z;
    const dZmm = Math.round(dZ * 1000);
    const strokeCol = dZmm > 0 ? p.profUp : dZmm < 0 ? p.profDown : p.profFlat;
    const fillCol = dZmm > 0
      ? 'rgba(52, 211, 153, 0.14)'
      : dZmm < 0
      ? 'rgba(251, 113, 133, 0.14)'
      : 'rgba(56, 189, 248, 0.14)';

    ctx.save();
    ctx.fillStyle = p.profBg;
    ctx.fillRect(0, yTop, w, stripH);
    ctx.strokeStyle = p.profBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, yTop + 0.5);
    ctx.lineTo(w, yTop + 0.5);
    ctx.stroke();

    const padX = 24;
    const baseLineY = h - 10;
    const highY = yTop + 18;
    const lowY = h - 16;
    const ya = dZ === 0 ? (highY + lowY) / 2 : (a.z >= b.z ? highY : lowY);
    const yb = dZ === 0 ? (highY + lowY) / 2 : (b.z >= a.z ? highY : lowY);

    // Fill slope area
    ctx.fillStyle = fillCol;
    ctx.beginPath();
    ctx.moveTo(padX, baseLineY);
    ctx.lineTo(padX, ya);
    ctx.lineTo(w - padX, yb);
    ctx.lineTo(w - padX, baseLineY);
    ctx.closePath();
    ctx.fill();

    // Slope line
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(padX, ya);
    ctx.lineTo(w - padX, yb);
    ctx.stroke();

    // Endpoint dots
    ctx.fillStyle = p.ptA;
    ctx.beginPath(); ctx.arc(padX, ya, 3.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = p.ptB;
    ctx.beginPath(); ctx.arc(w - padX, yb, 3.2, 0, Math.PI * 2); ctx.fill();

    ctx.font = 'bold 10px ui-monospace, Consolas, monospace';
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`ELEV PROFILE  ${labelA} ${a.z.toFixed(3)}`, 8, yTop + 4);

    ctx.textAlign = 'right';
    ctx.fillStyle = strokeCol;
    const arrow = dZmm > 0 ? '↑↑↑' : dZmm < 0 ? '↓↓↓' : '→';
    const sign = dZmm > 0 ? '+' : '';
    ctx.fillText(`${sign}${dZmm}mm ${arrow}   ${labelB} ${b.z.toFixed(3)}`, w - 8, yTop + 4);
    ctx.restore();
  }

  function drawNearbyStations(ctx, w, mapH, projInfo, excludePts, p) {
    if (!overlayEnabled || !Array.isArray(overlayStations) || !overlayStations.length) return;
    const isNearExcluded = (st) =>
      excludePts.some((pt) => pt && Number.isFinite(pt.e) && Number.isFinite(pt.n) && Math.hypot(st.e - pt.e, st.n - pt.n) < 1e-3);

    const visible = [];
    for (const st of overlayStations) {
      if (!Number.isFinite(st.e) || !Number.isFinite(st.n) || isNearExcluded(st)) continue;
      const pt = projInfo.project(st);
      if (pt.x >= 16 && pt.x <= w - 16 && pt.y >= 16 && pt.y <= mapH - 18) {
        const distToCenter = Math.hypot(pt.x - w / 2, pt.y - mapH / 2);
        visible.push({ name: st.name, x: pt.x, y: pt.y, distToCenter });
      }
    }
    if (!visible.length) return;
    visible.sort((a, b) => a.distToCenter - b.distToCenter);
    const drawn = visible.slice(0, 40);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, mapH);
    ctx.clip();
    ctx.strokeStyle = p.northRay;
    ctx.fillStyle = p.axisText;
    ctx.lineWidth = 1.15;
    ctx.font = '10px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (const item of drawn) {
      // Hollow survey control triangle △
      const r = 4;
      ctx.beginPath();
      ctx.moveTo(item.x, item.y - r);
      ctx.lineTo(item.x + r * 0.88, item.y + r * 0.7);
      ctx.lineTo(item.x - r * 0.88, item.y + r * 0.7);
      ctx.closePath();
      ctx.stroke();
      ctx.fillText(String(item.name), item.x + 6, item.y);
    }
    ctx.restore();
  }

  /**
   * Draw A >> B CAD vector diagram with compass ring, grid ticks, scale bar, elevation strip
   */
  function drawVector(canvas, a, b, labelA = 'Stn.A', labelB = 'Stn.B', bearingDeg = null, hdText = '') {
    if (!canvas) return;
    bindInteraction(canvas);
    const draw = () => {
      const { ctx, w, h } = setupCanvas(canvas);
      const p = getPalette();
      const st = getState(canvas);
      drawBackdrop(ctx, w, h, p);

      if (!a || !b || !Number.isFinite(a.e) || !Number.isFinite(a.n) || !Number.isFinite(b.e) || !Number.isFinite(b.n)) {
        drawNorthRose(ctx, w, p);
        ctx.fillStyle = p.muted;
        ctx.font = '12.5px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('输入有效坐标后自动绘制方位图', w / 2, h / 2);
        return;
      }

      const hasElev = Number.isFinite(a.z) && Number.isFinite(b.z);
      const stripH = hasElev ? 48 : 0;
      const mapH = h - stripH;

      const projInfo = makeProjector([a, b], w, mapH, st, 58);
      drawCoordGrid(ctx, w, h, mapH, projInfo, p);
      drawNearbyStations(ctx, w, mapH, projInfo, [a, b], p);

      const pa = projInfo.project(a);
      const pb = projInfo.project(b);

      if (Math.hypot(pb.x - pa.x, pb.y - pa.y) < 1) {
        drawDot(ctx, w / 2, mapH / 2, p.ptB, `${labelA} = ${labelB}`, 0, -16, p);
        drawNorthRose(ctx, w, p);
        if (hasElev) drawElevationStrip(ctx, w, h, stripH, a, b, labelA, labelB, p);
        return;
      }

      // North dashed reference ray from A
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = p.northRay;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pa.x, Math.max(12, pa.y - 54));
      ctx.stroke();
      ctx.restore();

      // Polar compass ring & bearing sweep sector around A
      drawCompassRing(ctx, pa.x, pa.y, 40, bearingDeg, p);

      // Subtle glow + main vector line A -> B
      ctx.save();
      ctx.strokeStyle = p.lineGlow;
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();

      ctx.strokeStyle = p.line;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
      ctx.restore();
      drawArrowHead(ctx, pa.x, pa.y, pb.x, pb.y, p.line);

      // Midpoint HD label
      if (hdText) {
        const mx = (pa.x + pb.x) / 2;
        const my = (pa.y + pb.y) / 2;
        ctx.save();
        ctx.font = 'bold 11px ui-monospace, Consolas, monospace';
        const tw = ctx.measureText(hdText).width;
        ctx.fillStyle = p.labelBg;
        ctx.strokeStyle = p.compassRing;
        ctx.lineWidth = 1;
        ctx.fillRect(mx - tw / 2 - 5, my - 23, tw + 10, 17);
        ctx.strokeRect(mx - tw / 2 - 5, my - 23, tw + 10, 17);
        ctx.fillStyle = p.line;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(hdText, mx, my - 14.5);
        ctx.restore();
      }

      const offAy = pa.y >= pb.y ? 17 : -17;
      const offBy = pb.y > pa.y ? 17 : -17;
      drawDot(ctx, pa.x, pa.y, p.ptA, labelA, 0, offAy, p);
      drawDot(ctx, pb.x, pb.y, p.ptB, labelB, 0, offBy, p);

      drawScaleBar(ctx, w, mapH, projInfo.scale, p);
      drawNorthRose(ctx, w, p);
      if (hasElev) drawElevationStrip(ctx, w, h, stripH, a, b, labelA, labelB, p);
    };
    renderers.set(canvas, draw);
    draw();
  }

  /**
   * Draw Chainage / Offset CAD diagram
   */
  function drawOffset(canvas, a, b, pPt, foot, labelA = 'A', labelB = 'B', labelP = 'P') {
    if (!canvas) return;
    bindInteraction(canvas);
    const draw = () => {
      const { ctx, w, h } = setupCanvas(canvas);
      const p = getPalette();
      const st = getState(canvas);
      drawBackdrop(ctx, w, h, p);

      if (!a || !b || !pPt || !foot) {
        drawNorthRose(ctx, w, p);
        ctx.fillStyle = p.muted;
        ctx.font = '12.5px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('输入 A、B 基线和测点 P 后显示偏距图', w / 2, h / 2);
        return;
      }

      const projInfo = makeProjector([a, b, pPt, foot], w, h, st, 52);
      drawCoordGrid(ctx, w, h, h, projInfo, p);
      drawNearbyStations(ctx, w, h, projInfo, [a, b, pPt], p);

      const pa = projInfo.project(a), pb = projInfo.project(b), pp = projInfo.project(pPt), pf = projInfo.project(foot);

      // Extension dashed line
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = p.baseLine;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pf.x, pf.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
      ctx.restore();

      // Solid baseline A->B
      ctx.save();
      ctx.strokeStyle = p.baseLine;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
      ctx.restore();
      drawArrowHead(ctx, pa.x, pa.y, pb.x, pb.y, p.baseLine);

      // Offset perpendicular line Foot -> P
      ctx.save();
      ctx.strokeStyle = p.offsetLine;
      ctx.lineWidth = 2.2;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(pf.x, pf.y);
      ctx.lineTo(pp.x, pp.y);
      ctx.stroke();
      ctx.restore();

      drawDot(ctx, pf.x, pf.y, p.muted, '垂足', 0, 15, p);
      drawDot(ctx, pa.x, pa.y, p.ptA, labelA, 0, -15, p);
      drawDot(ctx, pb.x, pb.y, p.ptB, labelB, 0, -15, p);
      drawDot(ctx, pp.x, pp.y, p.ptP, labelP, 0, -15, p);

      drawScaleBar(ctx, w, h, projInfo.scale, p);
      drawNorthRose(ctx, w, p);
    };
    renderers.set(canvas, draw);
    draw();
  }

  /**
   * Draw Polygon CAD preview
   */
  function drawPolygon(canvas, points) {
    if (!canvas) return;
    bindInteraction(canvas);
    const draw = () => {
      const { ctx, w, h } = setupCanvas(canvas);
      const p = getPalette();
      const st = getState(canvas);
      drawBackdrop(ctx, w, h, p);

      if (!Array.isArray(points) || points.length < 3) {
        drawNorthRose(ctx, w, p);
        ctx.fillStyle = p.muted;
        ctx.font = '12.5px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('至少添加 3 个顶点后显示多边形', w / 2, h / 2);
        return;
      }

      const projInfo = makeProjector(points, w, h, st, 48);
      drawCoordGrid(ctx, w, h, h, projInfo, p);
      drawNearbyStations(ctx, w, h, projInfo, points, p);
      const ps = points.map(projInfo.project);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(ps[0].x, ps[0].y);
      for (let i = 1; i < ps.length; i++) ctx.lineTo(ps[i].x, ps[i].y);
      ctx.closePath();
      ctx.fillStyle = p.polyFill;
      ctx.fill();
      ctx.strokeStyle = p.baseLine;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.restore();

      points.forEach((pt, i) => {
        drawDot(ctx, ps[i].x, ps[i].y, i === 0 ? p.ptB : p.ptA, pt.name || `P${i + 1}`, 0, -14, p);
      });

      drawScaleBar(ctx, w, h, projInfo.scale, p);
      drawNorthRose(ctx, w, p);
    };
    renderers.set(canvas, draw);
    draw();
  }

  global.SurveyDiagram = {
    drawVector,
    drawOffset,
    drawPolygon,
    setOverlayStations,
    zoomBy,
    resetView
  };
})(typeof window !== 'undefined' ? window : globalThis);
