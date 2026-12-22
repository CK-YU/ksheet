/**
 * Ksheet Survey Toolbox PWA - Main UI Controller
 */
(function () {
  'use strict';

  const M = window.SurveyMath;
  const S = window.StationStore;
  const D = window.SurveyDiagram;

  let settings = S.loadSettings();
  let projectStore = S.loadProjectStore();
  let stations = S.getActiveProject(projectStore).stations;
  let history = S.loadHistory();
  let pendingImport = null;
  let pendingImportRawText = '';
  let importDelim = settings.importDelimiter || 'auto';
  let editingOriginalName = null;
  let areaPoints = [];
  let osAngleMode = 'packed';
  let batchMode = 'ne2os';
  let lastBatchCsv = '';
  let lastNeResult = null;
  let lastOsResult = null;
  let toastTimer = null;
  let waitingSW = null;

  const $ = (id) => document.getElementById(id);

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg, ms = 2200) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  function parseOptNum(str) {
    const clean = String(str ?? '').replace(/,/g, '').trim();
    if (clean === '') return null;
    const n = Number(clean);
    return Number.isFinite(n) ? n : NaN;
  }

  function fmtCoord(v) {
    return Number.isFinite(v) ? v.toFixed(settings.coordDecimals) : '—';
  }

  function fmtHD(v) {
    return Number.isFinite(v) ? v.toFixed(settings.hdDecimals) : '—';
  }

  function fmtAngle(deg, wrap360 = true) {
    if (!Number.isFinite(deg)) return '—';
    return settings.angleFormat === 'dms'
      ? M.formatDMS(deg, settings.secDecimals, wrap360)
      : M.formatPackedDMS(deg, settings.secDecimals, wrap360);
  }

  function parseFlexAngle(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return NaN;
    if (/[°ºdD′’'mM″”"sS:\s-]/.test(s.replace(/^[+-]/, ''))) {
      return M.parseAngle(s, 'dms');
    }
    return M.parseAngle(s, 'packed');
  }

  function getXYFromStation(st) {
    return M.enToXY(st.e, st.n, settings.convention);
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', settings.theme === 'dark' ? 'dark' : 'light');
    $('themeToggleBtn').textContent = settings.theme === 'dark' ? '☀' : '◐';
  }

  function applyConventionLabels() {
    const isEN = settings.convention === 'EN';
    const xLabel = isEN ? 'X(Easting)' : 'X(Northing)';
    const yLabel = isEN ? 'Y(Northing)' : 'Y(Easting)';
    document.querySelectorAll('[data-axis="x"]').forEach((el) => (el.textContent = xLabel));
    document.querySelectorAll('[data-axis="y"]').forEach((el) => (el.textContent = yLabel));
    document.querySelectorAll('[data-delta="x"]').forEach((el) => (el.textContent = isEN ? 'ΔX (Easting)' : 'ΔX (Northing)'));
    document.querySelectorAll('[data-delta="y"]').forEach((el) => (el.textContent = isEN ? 'ΔY (Northing)' : 'ΔY (Easting)'));
    $('convBadgeSub').textContent = `${xLabel} · ${yLabel} · Z(Reduced Level)`;
  }

  function getQuadrant(deg) {
    if (!Number.isFinite(deg)) return '';
    const d = M.normalizeDeg(deg);
    if (d === 0) return 'N';
    if (d < 90) return 'NE';
    if (d === 90) return 'E';
    if (d < 180) return 'SE';
    if (d === 180) return 'S';
    if (d < 270) return 'SW';
    if (d === 270) return 'W';
    return 'NW';
  }

  function flashButtonCopied(btn, origText) {
    btn.textContent = '✓ 已复制';
    setTimeout(() => (btn.textContent = origText), 1400);
  }

  function syncDiagramOverlay() {
    const enabled = settings.showNearbyStations !== false;
    D.setOverlayStations(stations, enabled);
    document.querySelectorAll('[data-toggle-nearby]').forEach((btn) => {
      btn.classList.toggle('active', enabled);
    });
  }

  function persistCurrentStations() {
    const active = S.getActiveProject(projectStore);
    if (active) {
      active.stations = stations.map((s) => ({ ...s }));
      active.updatedAt = Date.now();
    }
    S.saveProjectStore(projectStore);
    syncDiagramOverlay();
  }

  function renderProjectSelect() {
    const sel = $('projectSelect');
    if (!sel) return;
    sel.innerHTML = projectStore.projects
      .map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${p.stations.length})</option>`)
      .join('');
    sel.value = projectStore.activeId;
    const delBtn = $('deleteProjectBtn');
    if (delBtn) delBtn.disabled = projectStore.projects.length <= 1;
  }

  function updateStationBadge() {
    const active = S.getActiveProject(projectStore);
    const projName = active ? active.name : '默认工地';
    $('headerStnBadge').textContent = `STN ${stations.length}`;
    $('headerStnBadge').title = `当前工地：${projName}（共 ${stations.length} 站，点击管理）`;
    $('stnCountLabel').textContent = `${projName} · 共 ${stations.length} 站`;
    renderProjectSelect();
  }

  /* ==================== Navigation ==================== */
  function switchTab(tabId) {
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabId}`));
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
    // Redraw visible Canvas after tab switch so dimensions are accurate
    requestAnimationFrame(() => {
      if (tabId === 'ne2os') calcNE2OS();
      if (tabId === 'os2ne') calcOS2NE();
      if (tabId === 'offset') calcOffset();
      if (tabId === 'stations') renderStationList();
      if (tabId === 'more') renderArea();
    });
  }

  /* ==================== VLOOKUP Station Widget ==================== */
  function bindStationLookup(prefix, onChange) {
    const nameEl = $(`${prefix}-name`);
    const xEl = $(`${prefix}-x`);
    const yEl = $(`${prefix}-y`);
    const zEl = $(`${prefix}-z`);
    const statusEl = $(`${prefix}-status`);
    const acEl = $(`ac-${prefix}`);

    function setStatus(type, text) {
      statusEl.className = `stn-status ${type}`;
      statusEl.textContent = text;
    }

    function fillFromStation(st, doFlash = false) {
      const xy = getXYFromStation(st);
      xEl.value = xy.x.toFixed(settings.coordDecimals);
      yEl.value = xy.y.toFixed(settings.coordDecimals);
      zEl.value = st.z !== null && Number.isFinite(st.z) ? st.z.toFixed(settings.coordDecimals) : '';
      if (doFlash) {
        [xEl, yEl, zEl].forEach((el) => {
          el.classList.remove('coord-flash');
          void el.offsetWidth;
          el.classList.add('coord-flash');
        });
      }
      setStatus('matched', '已匹配');
      acEl.classList.remove('open');
      acIdx = -1;
    }

    let acIdx = -1;

    function renderAC(query) {
      acIdx = -1;
      const hits = S.searchStations(stations, query, 10);
      if (!hits.length) {
        acEl.innerHTML = '<div class="ac-item"><span class="ac-item-note">站库中无匹配站点，可直接手输坐标</span></div>';
        acEl.classList.add('open');
        return;
      }
      acEl.innerHTML = hits
        .map((st) => {
          const xy = getXYFromStation(st);
          const zTxt = Number.isFinite(st.z) ? `  Z:${st.z.toFixed(settings.coordDecimals)}` : '';
          return `
            <div class="ac-item" data-name="${esc(st.name)}">
              <div class="ac-item-name">
                <span>${esc(st.name)}</span>
                <span class="ac-item-note">${esc(st.note || '')}</span>
              </div>
              <div class="ac-item-coords">X:${xy.x.toFixed(settings.coordDecimals)}  Y:${xy.y.toFixed(settings.coordDecimals)}${zTxt}</div>
            </div>
          `;
        })
        .join('');
      acEl.classList.add('open');
    }

    function tryLookup() {
      const q = nameEl.value.trim();
      if (!q) {
        setStatus('empty', '');
        return false;
      }
      const st = S.findStation(stations, q);
      if (st) {
        fillFromStation(st);
        return true;
      }
      setStatus('manual', '未建站');
      return false;
    }

    nameEl.addEventListener('input', () => {
      const q = nameEl.value.trim();
      if (!q) {
        setStatus('empty', '');
        acEl.classList.remove('open');
      } else {
        const hit = S.findStation(stations, q);
        if (hit) {
          const xy = getXYFromStation(hit);
          xEl.value = xy.x.toFixed(settings.coordDecimals);
          yEl.value = xy.y.toFixed(settings.coordDecimals);
          zEl.value = hit.z !== null && Number.isFinite(hit.z) ? hit.z.toFixed(settings.coordDecimals) : '';
          setStatus('matched', '已匹配');
        } else {
          setStatus('manual', '未建站');
        }
        renderAC(q);
      }
      onChange();
    });

    nameEl.addEventListener('focus', () => {
      if (stations.length > 0) renderAC(nameEl.value);
    });

    nameEl.addEventListener('blur', () => {
      setTimeout(() => acEl.classList.remove('open'), 160);
    });

    nameEl.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        acEl.classList.remove('open');
        acIdx = -1;
        return;
      }
      const items = acEl.querySelectorAll('.ac-item[data-name]');
      if (!acEl.classList.contains('open') || !items.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        acIdx = (acIdx + 1) % items.length;
        items.forEach((it, i) => it.classList.toggle('active-opt', i === acIdx));
        items[acIdx].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        acIdx = (acIdx - 1 + items.length) % items.length;
        items.forEach((it, i) => it.classList.toggle('active-opt', i === acIdx));
        items[acIdx].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter' && acIdx >= 0 && items[acIdx]) {
        e.preventDefault();
        const st = S.findStation(stations, items[acIdx].dataset.name);
        if (st) {
          nameEl.value = st.name;
          fillFromStation(st, true);
          onChange();
        }
      } else if (e.key === 'Escape') {
        acEl.classList.remove('open');
        acIdx = -1;
      }
    });

    acEl.addEventListener('mousedown', (e) => {
      const item = e.target.closest('.ac-item[data-name]');
      if (!item) return;
      e.preventDefault();
      const st = S.findStation(stations, item.dataset.name);
      if (st) {
        nameEl.value = st.name;
        fillFromStation(st, true);
        onChange();
      }
    });

    acEl.addEventListener('click', (e) => {
      const item = e.target.closest('.ac-item[data-name]');
      if (!item) return;
      const st = S.findStation(stations, item.dataset.name);
      if (st) {
        nameEl.value = st.name;
        fillFromStation(st, true);
        onChange();
      }
    });

    // Manual coordinate editing marks as modified
    [xEl, yEl, zEl].forEach((el) => {
      el.addEventListener('input', () => {
        if (xEl.value.trim() || yEl.value.trim()) {
          setStatus('manual', '已手输');
        } else {
          setStatus('empty', '');
        }
        onChange();
      });
    });

    return {
      setStation(nameOrStation) {
        const st = typeof nameOrStation === 'string' ? S.findStation(stations, nameOrStation) : nameOrStation;
        if (!st) return;
        nameEl.value = st.name;
        fillFromStation(st);
      },
      clear() {
        nameEl.value = '';
        xEl.value = '';
        yEl.value = '';
        zEl.value = '';
        setStatus('empty', '');
      },
      getPoint() {
        const x = parseOptNum(xEl.value);
        const y = parseOptNum(yEl.value);
        const z = parseOptNum(zEl.value);
        if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
        if (z !== null && !Number.isFinite(z)) return null;
        const en = M.xyToEN(x, y, settings.convention);
        return { name: nameEl.value.trim(), e: en.e, n: en.n, z };
      },
      refreshMatch: tryLookup
    };
  }

  let neA, neB, osA, ofA, ofB, ofP;

  /* ==================== TAB 1: NE -> OS ==================== */
  function calcNE2OS() {
    const a = neA.getPoint();
    const b = neB.getPoint();
    const labelA = $('ne-a-name').value.trim() || 'Stn.A';
    const labelB = $('ne-b-name').value.trim() || 'Stn.B';
    $('ne-res-title').textContent = `${labelA} >> ${labelB}`;

    const msgEl = $('ne-msg');
    msgEl.innerHTML = '';

    if (!a || !b) {
      ['ne-res-hd', 'ne-res-brg', 'ne-res-dz', 'ne-res-back', 'ne-res-deg', 'ne-res-sd', 'ne-res-dx', 'ne-res-dy', 'ne-res-grade'].forEach(
        (id) => ($(id).textContent = '—')
      );
      $('ne-res-dz').className = 'metric-hero-val';
      $('ne-res-quad').classList.add('hidden');
      $('ne-diag-summary').innerHTML = '';
      D.drawVector($('ne-canvas'), a, b, labelA, labelB);
      lastNeResult = null;
      return;
    }

    const r = M.calcNEtoOS(a, b);
    if (!r.valid) {
      msgEl.innerHTML = `<div class="notice err">${esc(r.error)}</div>`;
      lastNeResult = null;
      return;
    }

    lastNeResult = { a, b, labelA, labelB, r };
    const hdStr = fmtHD(r.hd);
    const brgText = r.samePoint ? '重合点' : fmtAngle(r.bearingDeg, true);
    $('ne-res-hd').textContent = hdStr;

    if (r.samePoint) {
      $('ne-res-brg').textContent = '重合点';
      $('ne-res-back').textContent = '—';
      $('ne-res-deg').textContent = '—';
      $('ne-res-quad').classList.add('hidden');
      msgEl.innerHTML = '<div class="notice warn">两点坐标重合（水平距离 = 0），方位角无定义。</div>';
    } else {
      $('ne-res-brg').textContent = brgText;
      $('ne-res-back').textContent = fmtAngle(r.backBearingDeg, true);
      $('ne-res-deg').textContent = `${r.bearingDeg.toFixed(5)}°`;
      $('ne-res-quad').textContent = getQuadrant(r.bearingDeg);
      $('ne-res-quad').classList.remove('hidden');

      if (r.hd > 5000 || (r.hasZ && Math.abs(r.dZ) > 100)) {
        msgEl.innerHTML = '<div class="notice warn">⚠ 距离或高差异常偏大，请核对站名或坐标是否混用了不同工地/基准。</div>';
      }
    }

    let dzPill = '';
    if (r.hasZ) {
      const hInfo = M.formatHeightDiffMM(r.dZmm);
      $('ne-res-dz').className = `metric-hero-val ${hInfo.dir}`;
      $('ne-res-dz').innerHTML = `${hInfo.text} <span style="font-size:16px;">${hInfo.arrow}</span>`;
      $('ne-res-sd').textContent = fmtHD(r.sd);
      const pct = r.gradePct !== null ? `${r.gradePct >= 0 ? '+' : ''}${r.gradePct.toFixed(2)}%` : '—';
      const rat = r.slopeRatio !== null ? `1:${r.slopeRatio.toFixed(1)}` : '平';
      $('ne-res-grade').textContent = r.gradePct !== null ? `${pct} (${rat})` : '—';
      dzPill = `<span class="diag-pill">ΔZ <b>${esc(hInfo.text)} ${hInfo.arrow}</b></span>`;
    } else {
      $('ne-res-dz').className = 'metric-hero-val';
      $('ne-res-dz').textContent = '—';
      $('ne-res-sd').textContent = hdStr;
      $('ne-res-grade').textContent = '—';
    }

    const dXY = M.enToXY(r.dE, r.dN, settings.convention);
    $('ne-res-dx').textContent = `${dXY.x >= 0 ? '+' : ''}${dXY.x.toFixed(settings.coordDecimals)}`;
    $('ne-res-dy').textContent = `${dXY.y >= 0 ? '+' : ''}${dXY.y.toFixed(settings.coordDecimals)}`;

    $('ne-diag-summary').innerHTML = `
      <span class="diag-pill blue">${esc(labelA)} → ${esc(labelB)}</span>
      <span class="diag-pill">HD(m) <b>${esc(hdStr)}</b></span>
      <span class="diag-pill">BRG(DD.MMSS) <b>${esc(brgText)}</b></span>
      ${dzPill}
    `;
    D.drawVector($('ne-canvas'), a, b, labelA, labelB, r.bearingDeg, `HD ${hdStr}`);
  }

  function renderHistory() {
    const el = $('history-list');
    if (!history.length) {
      el.innerHTML = '<div style="font-size:12.5px; color:var(--text-muted); text-align:center; padding:10px 0;">暂无记录，点击「保存记录」可把常用反算留在这里</div>';
      return;
    }
    el.innerHTML = history
      .map(
        (h, i) => `
        <div class="history-item" data-idx="${i}">
          <div>
            <div class="history-main">${esc(h.labelA)} &gt;&gt; ${esc(h.labelB)}</div>
            <div class="history-sub">HD(m) ${esc(h.hd)} · BRG(DD.MMSS) ${esc(h.brg)}${h.dz ? ' · ΔZ ' + esc(h.dz) : ''}</div>
          </div>
          <span style="font-size:11px; color:var(--text-muted);">${esc(h.time)}</span>
        </div>
      `
      )
      .join('');
  }

  /* ==================== TAB 2: OS -> NE ==================== */
  function calcOS2NE() {
    const origin = osA.getPoint();
    const brgDeg = M.parseAngle($('os-brg').value, osAngleMode);
    const hd = parseOptNum($('os-hd').value);
    const dZ = parseOptNum($('os-dz').value);
    const msgEl = $('os-msg');
    msgEl.innerHTML = '';

    if (!origin || !Number.isFinite(brgDeg) || hd === null || !Number.isFinite(hd) || (dZ !== null && !Number.isFinite(dZ))) {
      ['os-res-x', 'os-res-y', 'os-res-z', 'os-res-dx', 'os-res-dy'].forEach((id) => ($(id).textContent = '—'));
      $('os-diag-summary').innerHTML = '';
      D.drawVector($('os-canvas'), origin, null, $('os-a-name').value || '起点', '目标');
      lastOsResult = null;
      return;
    }

    const r = M.calcOStoNE(origin, brgDeg, hd, dZ);
    if (!r.valid) {
      msgEl.innerHTML = `<div class="notice err">${esc(r.error)}</div>`;
      $('os-diag-summary').innerHTML = '';
      lastOsResult = null;
      return;
    }

    lastOsResult = r;
    const tXY = M.enToXY(r.target.e, r.target.n, settings.convention);
    const dXY = M.enToXY(r.dE, r.dN, settings.convention);
    $('os-res-x').textContent = fmtCoord(tXY.x);
    $('os-res-y').textContent = fmtCoord(tXY.y);
    $('os-res-z').textContent = r.target.z !== null ? fmtCoord(r.target.z) : '—';
    $('os-res-dx').textContent = `${dXY.x >= 0 ? '+' : ''}${fmtCoord(dXY.x)}`;
    $('os-res-dy').textContent = `${dXY.y >= 0 ? '+' : ''}${fmtCoord(dXY.y)}`;

    $('os-diag-summary').innerHTML = `
      <span class="diag-pill">BRG(DD.MMSS) <b>${esc(fmtAngle(r.bearingDeg, true))}</b></span>
      <span class="diag-pill">HD(m) <b>${esc(fmtHD(r.hd))}</b></span>
      <span class="diag-pill blue">X:<b>${fmtCoord(tXY.x)}</b> Y:<b>${fmtCoord(tXY.y)}</b></span>
    `;
    D.drawVector($('os-canvas'), origin, r.target, $('os-a-name').value.trim() || '起点', '目标点', r.bearingDeg, `HD ${fmtHD(r.hd)}`);
  }

  /* ==================== TAB 3: Line Offset ==================== */
  function calcOffset() {
    const a = ofA.getPoint();
    const b = ofB.getPoint();
    const p = ofP.getPoint();
    const msgEl = $('of-msg');
    msgEl.innerHTML = '';

    if (!a || !b || !p) {
      ['of-res-ch', 'of-res-off', 'of-res-len', 'of-res-rem', 'of-res-dz', 'of-res-fx', 'of-res-fy', 'of-res-brg'].forEach(
        (id) => ($(id).textContent = '—')
      );
      $('of-res-off').className = 'metric-hero-val';
      $('of-diag-summary').innerHTML = '';
      D.drawOffset($('of-canvas'), a, b, p, null);
      return;
    }

    const r = M.calcLineOffset(a, b, p);
    if (!r.valid) {
      msgEl.innerHTML = `<div class="notice err">${esc(r.error)}</div>`;
      $('of-diag-summary').innerHTML = '';
      return;
    }

    $('of-res-ch').textContent = fmtHD(r.chainage);
    const sideLabel = r.side === 'on' ? '（在线上）' : r.side === 'right' ? '（偏右 →）' : '（← 偏左）';
    const offClass = r.side === 'on' ? 'flat' : r.side === 'right' ? 'up' : 'down';
    $('of-res-off').className = `metric-hero-val ${offClass}`;
    $('of-res-off').innerHTML = `${r.offset >= 0 ? '+' : ''}${fmtHD(r.offset)}<span class="unit">${sideLabel}</span>`;

    $('of-res-len').textContent = fmtHD(r.baseLen);
    $('of-res-rem').textContent = fmtHD(r.remainToB);
    $('of-res-brg').textContent = fmtAngle(r.bearingAB, true);

    const fXY = M.enToXY(r.foot.e, r.foot.n, settings.convention);
    $('of-res-fx').textContent = fmtCoord(fXY.x);
    $('of-res-fy').textContent = fmtCoord(fXY.y);

    if (r.dZvsDesign !== null) {
      const hInfo = M.formatHeightDiffMM(r.dZvsDesign * 1000);
      $('of-res-dz').textContent = `${hInfo.text} ${hInfo.arrow}`;
    } else {
      $('of-res-dz').textContent = '—';
    }

    $('of-diag-summary').innerHTML = `
      <span class="diag-pill blue">桩距(m) <b>${esc(fmtHD(r.chainage))}</b></span>
      <span class="diag-pill">偏距(m) <b>${r.offset >= 0 ? '+' : ''}${esc(fmtHD(r.offset))} ${sideLabel}</b></span>
      <span class="diag-pill">BRG(DD.MMSS) <b>${esc(fmtAngle(r.bearingAB, true))}</b></span>
    `;
    D.drawOffset(
      $('of-canvas'),
      a,
      b,
      p,
      r.foot,
      $('of-a-name').value.trim() || 'A',
      $('of-b-name').value.trim() || 'B',
      $('of-p-name').value.trim() || 'P'
    );
  }

  /* ==================== TAB 4: Station Library & CSV ==================== */
  function renderStationList() {
    updateStationBadge();
    const q = $('stnSearchInput').value.trim();
    const filtered = S.searchStations(stations, q, 500);
    const box = $('stationListContainer');

    if (!filtered.length) {
      box.innerHTML = '<div style="text-align:center; color:var(--text-muted); padding:16px 0; font-size:13px;">没有匹配的已知站，可点击上方「导入 CSV」或「＋ 新增」。</div>';
      return;
    }

    box.innerHTML = filtered
      .map((st) => {
        const xy = getXYFromStation(st);
        const zStr = Number.isFinite(st.z) ? ` | Z: ${st.z.toFixed(settings.coordDecimals)}` : '';
        return `
          <div class="stn-card-item">
            <div class="stn-card-main">
              <div class="stn-card-name">
                <span>${esc(st.name)}</span>
                ${st.note ? `<span class="stn-card-note">${esc(st.note)}</span>` : ''}
              </div>
              <div class="stn-card-coords">X: ${xy.x.toFixed(settings.coordDecimals)} | Y: ${xy.y.toFixed(settings.coordDecimals)}${zStr}</div>
            </div>
            <div class="stn-card-actions">
              <button class="btn btn-sm" data-act="edit" data-name="${esc(st.name)}">编辑</button>
              <button class="btn btn-sm btn-danger" data-act="del" data-name="${esc(st.name)}">删</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function openStationModal(st = null, prefillName = '', prefillPoint = null) {
    editingOriginalName = st ? st.name : null;
    $('stationModalTitle').textContent = st ? `编辑站点：${st.name}` : '新增已知站';
    $('mod-stn-name').value = st ? st.name : prefillName;
    if (st) {
      const xy = getXYFromStation(st);
      $('mod-stn-x').value = xy.x.toFixed(settings.coordDecimals);
      $('mod-stn-y').value = xy.y.toFixed(settings.coordDecimals);
      $('mod-stn-z').value = Number.isFinite(st.z) ? st.z.toFixed(settings.coordDecimals) : '';
      $('mod-stn-note').value = st.note || '';
    } else if (prefillPoint) {
      const xy = getXYFromStation(prefillPoint);
      $('mod-stn-x').value = xy.x.toFixed(settings.coordDecimals);
      $('mod-stn-y').value = xy.y.toFixed(settings.coordDecimals);
      $('mod-stn-z').value = Number.isFinite(prefillPoint.z) ? prefillPoint.z.toFixed(settings.coordDecimals) : '';
      $('mod-stn-note').value = '';
    } else {
      $('mod-stn-x').value = '';
      $('mod-stn-y').value = '';
      $('mod-stn-z').value = '';
      $('mod-stn-note').value = '';
    }
    $('stationModal').classList.add('open');
  }

  function closeStationModal() {
    $('stationModal').classList.remove('open');
  }

  function saveStationFromModal() {
    const name = $('mod-stn-name').value.trim();
    const x = parseOptNum($('mod-stn-x').value);
    const y = parseOptNum($('mod-stn-y').value);
    const z = parseOptNum($('mod-stn-z').value);
    const note = $('mod-stn-note').value.trim();

    if (!name) return showToast('请输入站名');
    if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) return showToast('请输入有效的 X、Y 坐标');
    if (z !== null && !Number.isFinite(z)) return showToast('高程 Z 数值无效');

    const en = M.xyToEN(x, y, settings.convention);
    const rec = { name, e: en.e, n: en.n, z, note, updatedAt: Date.now() };

    if (editingOriginalName && editingOriginalName !== name) {
      stations = stations.filter((s) => s.name !== editingOriginalName);
    }
    const idx = stations.findIndex((s) => s.name === name);
    if (idx >= 0) stations[idx] = rec;
    else stations.push(rec);

    persistCurrentStations();
    closeStationModal();
    renderStationList();
    // Refresh lookup badges in case an active point matches
    [neA, neB, osA, ofA, ofB, ofP].forEach((w) => w && w.refreshMatch());
    calcNE2OS();
    calcOS2NE();
    calcOffset();
    showToast(`已保存站点：${name}`);
  }

  function syncImportDelimUI(delimValue) {
    importDelim = delimValue || 'auto';
    settings.importDelimiter = importDelim;
    S.saveSettings(settings);
    ['importDelimGroup', 'previewDelimGroup'].forEach((gid) => {
      const grp = $(gid);
      if (!grp) return;
      grp.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.delim === importDelim);
      });
    });
  }

  function parseAndPreviewRawText(rawText) {
    pendingImportRawText = String(rawText ?? '');
    const res = S.parseStationsText(pendingImportRawText, stations, settings.convention, {
      delimiter: importDelim
    });
    showImportPreview(res);
  }

  function showImportPreview(result) {
    const confirmBtn = $('confirmImportBtn');
    if (!result.valid) {
      pendingImport = null;
      $('importSummaryText').className = 'notice err';
      $('importSummaryText').textContent = result.error;
      $('importErrorsBox').innerHTML = result.errors && result.errors.length
        ? `<div class="notice warn">${result.errors.slice(0, 6).map(esc).join('<br>')}${result.errors.length > 6 ? `<br>… 另有 ${result.errors.length - 6} 条提示` : ''}</div>`
        : '';
      $('importPreviewBody').innerHTML = '';
      if (confirmBtn) confirmBtn.disabled = true;
      $('importPreviewPanel').classList.remove('hidden');
      showToast(result.error, 3200);
      return;
    }

    pendingImport = result;
    if (confirmBtn) confirmBtn.disabled = false;
    const existingSet = new Set(stations.map((s) => String(s.name).trim()));
    $('importSummaryText').className = 'notice info';
    $('importSummaryText').innerHTML = `解析成功（分隔符：<b>${esc(result.delim)}</b>，${result.hasHeader ? '已识别表头' : '无表头按列顺序'}）：共 <b>${result.records.length}</b> 站（新增 <b class="tag-new">${result.addCount}</b>，按站名更新 <b class="tag-upd">${result.updateCount}</b>）。`;

    $('importErrorsBox').innerHTML = result.errors.length
      ? `<div class="notice warn">${result.errors.slice(0, 6).map(esc).join('<br>')}${result.errors.length > 6 ? `<br>… 另有 ${result.errors.length - 6} 条提示` : ''}</div>`
      : '';

    $('importPreviewBody').innerHTML = result.records
      .slice(0, 50)
      .map((r) => {
        const isUpd = existingSet.has(r.name);
        const xy = getXYFromStation(r);
        return `
          <tr>
            <td class="${isUpd ? 'tag-upd' : 'tag-new'}">${isUpd ? '更新' : '新增'}</td>
            <td>${esc(r.name)}</td>
            <td>${xy.x.toFixed(settings.coordDecimals)}</td>
            <td>${xy.y.toFixed(settings.coordDecimals)}</td>
            <td>${Number.isFinite(r.z) ? r.z.toFixed(settings.coordDecimals) : ''}</td>
            <td>${esc(r.note || '')}</td>
          </tr>
        `;
      })
      .join('');

    $('importPreviewPanel').classList.remove('hidden');
  }

  /* ==================== TAB 5: More Tools ==================== */
  function syncAngleFields(deg, source) {
    if (!Number.isFinite(deg)) {
      if (source !== 'packed') $('ang-packed').value = '';
      if (source !== 'dms') $('ang-dms').value = '';
      if (source !== 'deg') $('ang-deg').value = '';
      if (source !== 'rad') $('ang-rad').value = '';
      return;
    }
    if (source !== 'packed') $('ang-packed').value = M.formatPackedDMS(deg, settings.secDecimals, false);
    if (source !== 'dms') $('ang-dms').value = M.formatDMS(deg, settings.secDecimals, false);
    if (source !== 'deg') $('ang-deg').value = deg.toFixed(5);
    if (source !== 'rad') $('ang-rad').value = M.degToRad(deg).toFixed(7);
  }

  function updateAnglesFromPacked() {
    syncAngleFields(M.parseAngle($('ang-packed').value, 'packed'), 'packed');
  }

  function updateAnglesFromDMS() {
    syncAngleFields(M.parseAngle($('ang-dms').value, 'dms'), 'dms');
  }

  function updateAnglesFromDeg() {
    const deg = parseOptNum($('ang-deg').value);
    if (!Number.isFinite(deg)) return;
    syncAngleFields(deg, 'deg');
  }

  function updateAnglesFromRad() {
    const rad = parseOptNum($('ang-rad').value);
    if (!Number.isFinite(rad)) return;
    syncAngleFields(M.radToDeg(rad), 'rad');
  }

  function updateAngleOps() {
    const a = parseFlexAngle($('ang-op-a').value);
    const b = parseFlexAngle($('ang-op-b').value);
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      $('ang-sum').textContent = '—';
      $('ang-diff').textContent = '—';
      return;
    }
    $('ang-sum').textContent = fmtAngle(a + b, true);
    $('ang-diff').textContent = fmtAngle(a - b, true);
  }

  function runBatchCalcUI() {
    const raw = $('batchInputArea').value;
    const out = $('batchResultBox');
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (!lines.length) {
      lastBatchCsv = '';
      out.innerHTML = '<div class="notice warn">请先输入至少一行待计算数据</div>';
      return;
    }

    const rowsHtml = [];
    const csvRows = [];
    let okCount = 0;

    if (batchMode === 'ne2os') {
      csvRows.push(['Stn.A', 'Stn.B', 'HD(m)', 'BRG', 'HeightDiff(mm)', 'Status'].join(','));
      for (const line of lines) {
        const parts = line.includes('\t') ? line.split('\t').map((s) => s.trim()) : line.split(/[,;]/).map((s) => s.trim());
        const nameA = parts[0] || '';
        const nameB = parts[1] || '';
        const stA = S.findStation(stations, nameA);
        const stB = S.findStation(stations, nameB);
        if (!stA || !stB) {
          const msg = !stA && !stB ? 'A/B 未在站库' : !stA ? `${nameA} 未找到` : `${nameB} 未找到`;
          rowsHtml.push(`<tr><td>${esc(nameA)}</td><td>${esc(nameB)}</td><td colspan="3" style="color:var(--danger);">${esc(msg)}</td></tr>`);
          csvRows.push([nameA, nameB, '', '', '', msg].join(','));
          continue;
        }
        const r = M.calcNEtoOS(stA, stB);
        const hdStr = fmtHD(r.hd);
        const brgStr = r.samePoint ? '重合' : fmtAngle(r.bearingDeg, true);
        const dzStr = r.hasZ ? `${M.formatHeightDiffMM(r.dZmm).text}` : '—';
        okCount++;
        rowsHtml.push(`<tr><td>${esc(stA.name)}</td><td>${esc(stB.name)}</td><td>${esc(hdStr)}</td><td>${esc(brgStr)}</td><td>${esc(dzStr)}</td></tr>`);
        csvRows.push([stA.name, stB.name, hdStr, brgStr, r.hasZ ? Math.round(r.dZmm) : '', 'OK'].join(','));
      }
      lastBatchCsv = '\uFEFF' + csvRows.join('\r\n');
      out.innerHTML = `
        <div class="notice ok">已完成批量 NE→OS 计算：成功 <b>${okCount}</b> / ${lines.length} 行</div>
        <div class="preview-table-wrap">
          <table class="preview-table">
            <thead><tr><th>Stn.A</th><th>Stn.B</th><th>HD(m)</th><th>BRG</th><th>ΔZ</th></tr></thead>
            <tbody>${rowsHtml.join('')}</tbody>
          </table>
        </div>
      `;
    } else {
      const isEN = settings.convention === 'EN';
      const xLbl = isEN ? 'X(Easting)' : 'X(Northing)';
      const yLbl = isEN ? 'Y(Northing)' : 'Y(Easting)';
      csvRows.push(['Origin', 'BRG', 'HD(m)', xLbl, yLbl, 'Z(Level)', 'Status'].join(','));
      for (const line of lines) {
        const parts = line.includes('\t') ? line.split('\t').map((s) => s.trim()) : line.split(/[,;]/).map((s) => s.trim());
        const nameA = parts[0] || '';
        const brgRaw = parts[1] || '';
        const hdVal = parseOptNum(parts[2]);
        const dzVal = parts[3] !== undefined ? parseOptNum(parts[3]) : null;
        const stA = S.findStation(stations, nameA);
        const brgDeg = parseFlexAngle(brgRaw);
        if (!stA || !Number.isFinite(brgDeg) || hdVal === null || !Number.isFinite(hdVal)) {
          const msg = !stA ? `起点 ${nameA} 未找到` : '方位角或平距无效';
          rowsHtml.push(`<tr><td>${esc(nameA)}</td><td>${esc(brgRaw)}</td><td>${esc(parts[2] || '')}</td><td colspan="3" style="color:var(--danger);">${esc(msg)}</td></tr>`);
          csvRows.push([nameA, brgRaw, parts[2] || '', '', '', '', msg].join(','));
          continue;
        }
        const r = M.calcOStoNE(stA, brgDeg, hdVal, Number.isFinite(dzVal) ? dzVal : null);
        if (!r.valid) {
          rowsHtml.push(`<tr><td>${esc(nameA)}</td><td colspan="5" style="color:var(--danger);">${esc(r.error)}</td></tr>`);
          continue;
        }
        const xy = M.enToXY(r.target.e, r.target.n, settings.convention);
        const zStr = r.target.z !== null ? fmtCoord(r.target.z) : '—';
        okCount++;
        rowsHtml.push(`<tr><td>${esc(stA.name)}</td><td>${esc(fmtAngle(r.bearingDeg, true))}</td><td>${esc(fmtHD(r.hd))}</td><td>${esc(fmtCoord(xy.x))}</td><td>${esc(fmtCoord(xy.y))}</td><td>${esc(zStr)}</td></tr>`);
        csvRows.push([stA.name, fmtAngle(r.bearingDeg, true), fmtHD(r.hd), fmtCoord(xy.x), fmtCoord(xy.y), r.target.z !== null ? fmtCoord(r.target.z) : '', 'OK'].join(','));
      }
      lastBatchCsv = '\uFEFF' + csvRows.join('\r\n');
      out.innerHTML = `
        <div class="notice ok">已完成批量 OS→NE 计算：成功 <b>${okCount}</b> / ${lines.length} 行</div>
        <div class="preview-table-wrap">
          <table class="preview-table">
            <thead><tr><th>起点</th><th>BRG</th><th>HD(m)</th><th>${esc(xLbl)}</th><th>${esc(yLbl)}</th><th>Z</th></tr></thead>
            <tbody>${rowsHtml.join('')}</tbody>
          </table>
        </div>
      `;
    }
  }

  function calcArcUI() {
    const out = $('arc-result');
    const aName = $('arc-a').value.trim();
    const bName = $('arc-b').value.trim();
    const pName = $('arc-p').value.trim();
    const a = S.findStation(stations, aName);
    const b = S.findStation(stations, bName);
    const p = S.findStation(stations, pName);
    const missing = [];
    if (!a) missing.push(aName || '起点A');
    if (!b) missing.push(bName || '终点B');
    if (!p) missing.push(pName || '测点P');
    if (missing.length) {
      out.innerHTML = `<div class="notice warn">未在当前站库中找到：${esc(missing.join('、'))}</div>`;
      return;
    }
    const radius = parseOptNum($('arc-r').value);
    const dir = $('arc-dir').value;
    const r = M.calcArcOffset(a, b, radius, dir, p);
    if (!r.valid) {
      out.innerHTML = `<div class="notice err">${esc(r.error)}</div>`;
      return;
    }
    const sideLabel = r.side === 'on' ? '（在弧上）' : r.side === 'right' ? '（偏右 →）' : '（← 偏左）';
    const cXY = M.enToXY(r.center.e, r.center.n, settings.convention);
    const fXY = M.enToXY(r.foot.e, r.foot.n, settings.convention);
    const dzText = r.dZvsDesign !== null
      ? `${M.formatHeightDiffMM(r.dZvsDesign * 1000).text} ${M.formatHeightDiffMM(r.dZvsDesign * 1000).arrow}`
      : '—';
    out.innerHTML = `
      <div class="metric-sub-grid" style="grid-template-columns:repeat(2, 1fr); border-radius:9px; border:1px solid var(--border);">
        <div class="metric-sub-item"><div class="k">弧长桩距 Chainage (m)</div><div class="v">${esc(fmtHD(r.chainage))}</div></div>
        <div class="metric-sub-item"><div class="k">径向偏距 Offset (m)</div><div class="v">${r.offset >= 0 ? '+' : ''}${esc(fmtHD(r.offset))} ${sideLabel}</div></div>
        <div class="metric-sub-item"><div class="k">总弧长 / 剩余弧长 (m)</div><div class="v">${esc(fmtHD(r.arcLen))} / ${esc(fmtHD(r.remainToB))}</div></div>
        <div class="metric-sub-item"><div class="k">切线方位角 / 圆心角</div><div class="v">${esc(fmtAngle(r.tangentBearing, true))} / ${r.centralAngleDeg.toFixed(2)}°</div></div>
        <div class="metric-sub-item"><div class="k">弧上垂足坐标 (X, Y)</div><div class="v">${esc(fmtCoord(fXY.x))}, ${esc(fmtCoord(fXY.y))}</div></div>
        <div class="metric-sub-item"><div class="k">圆心坐标 / 设计高差</div><div class="v">${esc(fmtCoord(cXY.x))}, ${esc(fmtCoord(cXY.y))} · ${esc(dzText)}</div></div>
      </div>
      <div class="btn-row">
        <button class="btn btn-sm btn-primary" id="saveArcFootBtn">弧上垂足存入站库</button>
        <button class="btn btn-sm" id="saveArcCenterBtn">圆心存入站库</button>
      </div>
    `;
    $('saveArcFootBtn').addEventListener('click', () => openStationModal(null, 'ARC-F', { e: r.foot.e, n: r.foot.n, z: r.designZ }));
    $('saveArcCenterBtn').addEventListener('click', () => openStationModal(null, 'ARC-O', { e: r.center.e, n: r.center.n, z: null }));
  }

  function calcResectionUI() {
    const out = $('resection-result');
    const aName = $('res-a').value.trim();
    const bName = $('res-b').value.trim();
    const a = S.findStation(stations, aName);
    const b = S.findStation(stations, bName);
    const missing = [];
    if (!a) missing.push(aName || '已知点A');
    if (!b) missing.push(bName || '已知点B');
    if (missing.length) {
      out.innerHTML = `<div class="notice warn">未在当前站库中找到：${esc(missing.join('、'))}</div>`;
      return;
    }
    const dA = parseOptNum($('res-da').value);
    const dB = parseOptNum($('res-db').value);
    const r = M.calcResectionDist(a, b, dA, dB);
    if (!r.valid) {
      out.innerHTML = `<div class="notice err">${esc(r.error)}</div>`;
      return;
    }
    const rXY = M.enToXY(r.right.point.e, r.right.point.n, settings.convention);
    const lXY = M.enToXY(r.left.point.e, r.left.point.n, settings.convention);
    const warnHtml = r.weakGeometry
      ? `<div class="notice warn">交会角为 ${r.intersectionAngleDeg.toFixed(1)}°（建议 30°~150°），图形强度较弱，请核查现场条件。</div>`
      : `<div class="notice ok">基线 A→B 长 ${esc(fmtHD(r.baseLen))} m · 交会角 ${r.intersectionAngleDeg.toFixed(1)}°（几何图形良好）</div>`;

    out.innerHTML = `
      ${warnHtml}
      <div class="res-sol-grid">
        <div class="res-sol-card">
          <div class="res-sol-title">解 1：基线 A→B 右侧解</div>
          <div class="res-sol-coords">X: ${esc(fmtCoord(rXY.x))}<br>Y: ${esc(fmtCoord(rXY.y))}</div>
          <div class="res-sol-meta">P→A BRG: ${esc(fmtAngle(r.right.brgToA, true))}<br>P→B BRG: ${esc(fmtAngle(r.right.brgToB, true))}</div>
          <button class="btn btn-sm btn-primary" style="margin-top:7px;" id="saveResRightBtn">存右侧解入站库</button>
        </div>
        <div class="res-sol-card">
          <div class="res-sol-title">解 2：基线 A→B 左侧解</div>
          <div class="res-sol-coords">X: ${esc(fmtCoord(lXY.x))}<br>Y: ${esc(fmtCoord(lXY.y))}</div>
          <div class="res-sol-meta">P→A BRG: ${esc(fmtAngle(r.left.brgToA, true))}<br>P→B BRG: ${esc(fmtAngle(r.left.brgToB, true))}</div>
          <button class="btn btn-sm btn-primary" style="margin-top:7px;" id="saveResLeftBtn">存左侧解入站库</button>
        </div>
      </div>
    `;
    $('saveResRightBtn').addEventListener('click', () => openStationModal(null, 'FS-R', r.right.point));
    $('saveResLeftBtn').addEventListener('click', () => openStationModal(null, 'FS-L', r.left.point));
  }

  function renderArea() {
    const listEl = $('area-pt-list');
    if (!areaPoints.length) {
      listEl.innerHTML = '<div style="font-size:12px; color:var(--text-muted); padding:6px 0;">请依次添加多边形顶点（至少 3 个）</div>';
    } else {
      listEl.innerHTML = areaPoints
        .map(
          (pt, idx) => `
          <div class="poly-pt-row">
            <span>${idx + 1}. <b>${esc(pt.name)}</b> (${fmtCoord(getXYFromStation(pt).x)}, ${fmtCoord(getXYFromStation(pt).y)})</span>
            <button class="btn btn-sm btn-danger" data-del-poly="${idx}">移除</button>
          </div>
        `
        )
        .join('');
    }

    const r = M.calcPolygonArea(areaPoints);
    if (!r.valid) {
      ['area-sqm', 'area-sqft', 'area-ha', 'area-perim'].forEach((id) => ($(id).textContent = '—'));
      D.drawPolygon($('area-canvas'), areaPoints);
      return;
    }
    $('area-sqm').textContent = `${r.areaSqm.toFixed(2)} m²`;
    $('area-sqft').textContent = `${r.areaSqft.toFixed(1)} ft²`;
    $('area-ha').textContent = `${r.areaHa.toFixed(4)} ha / ${r.areaMu.toFixed(3)} 亩`;
    $('area-perim').textContent = `${r.perimeter.toFixed(3)} m`;
    D.drawPolygon($('area-canvas'), areaPoints);
  }

  function calcIntersectionUI() {
    const names = ['int-a', 'int-b', 'int-c', 'int-d'].map((id) => $(id).value.trim());
    const pts = names.map((n) => S.findStation(stations, n));
    const out = $('inter-result');
    const missing = names.filter((n, i) => !pts[i]);
    if (missing.length) {
      out.innerHTML = `<div class="notice warn">未在站库中找到：${esc(missing.join('、'))}</div>`;
      return;
    }
    const r = M.calcLineIntersection(pts[0], pts[1], pts[2], pts[3]);
    if (!r.valid) {
      out.innerHTML = `<div class="notice err">${esc(r.error)}</div>`;
      return;
    }
    const xy = M.enToXY(r.point.e, r.point.n, settings.convention);
    const inSeg = r.onSegmentAB && r.onSegmentCD ? '在线段内' : '在延长线上';
    out.innerHTML = `
      <div class="notice ok">
        <div><b>交点坐标</b>（${inSeg}，夹角 ${r.angleBetween.toFixed(2)}°）</div>
        <div style="font-family:var(--mono); margin-top:4px; font-weight:700;">
          X: ${xy.x.toFixed(settings.coordDecimals)} &nbsp;&nbsp; Y: ${xy.y.toFixed(settings.coordDecimals)}
        </div>
        <button class="btn btn-sm btn-primary" style="margin-top:7px;" id="saveInterPtBtn">将交点存入站库</button>
      </div>
    `;
    $('saveInterPtBtn').addEventListener('click', () => openStationModal(null, 'INT-01', r.point));
  }

  function calcGradeUI() {
    const zA = parseOptNum($('grd-za').value);
    const zB = parseOptNum($('grd-zb').value);
    const dist = parseOptNum($('grd-dist').value);
    const target = parseOptNum($('grd-target').value);
    const r = M.calcGradeInterp(zA, zB, dist, target);
    if (!r.valid) {
      ['grd-dz', 'grd-pct', 'grd-ratio', 'grd-zt'].forEach((id) => ($(id).textContent = '—'));
      return;
    }
    const hInfo = M.formatHeightDiffMM(r.dZmm);
    $('grd-dz').textContent = `${hInfo.text} ${hInfo.arrow}`;
    $('grd-pct').textContent = `${r.gradePct >= 0 ? '+' : ''}${r.gradePct.toFixed(3)}%`;
    $('grd-ratio').textContent = r.slopeRatio !== null ? `1 : ${r.slopeRatio.toFixed(2)}` : '水平';
    $('grd-zt').textContent = r.zTarget !== null ? `${r.zTarget.toFixed(settings.coordDecimals)} m` : '—';
  }

  /* ==================== Init ==================== */
  function init() {
    applyTheme();
    applyConventionLabels();
    syncDiagramOverlay();
    syncImportDelimUI(importDelim);
    updateStationBadge();

    function refreshAllViewsAfterStationChange() {
      syncDiagramOverlay();
      renderStationList();
      [neA, neB, osA, ofA, ofB, ofP].forEach((w) => w && w.refreshMatch());
      calcNE2OS();
      calcOS2NE();
      calcOffset();
      renderArea();
    }

    // Navigation
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    $('headerStnBadge').addEventListener('click', () => switchTab('stations'));
    $('themeToggleBtn').addEventListener('click', () => {
      settings.theme = settings.theme === 'dark' ? 'light' : 'dark';
      S.saveSettings(settings);
      applyTheme();
      calcNE2OS();
      calcOS2NE();
      calcOffset();
      renderArea();
    });

    // Bind lookup widgets
    neA = bindStationLookup('ne-a', calcNE2OS);
    neB = bindStationLookup('ne-b', calcNE2OS);
    osA = bindStationLookup('os-a', calcOS2NE);
    ofA = bindStationLookup('of-a', calcOffset);
    ofB = bindStationLookup('of-b', calcOffset);
    ofP = bindStationLookup('of-p', calcOffset);

    // Preload screenshot example on first open
    if (S.findStation(stations, '1.000') && S.findStation(stations, '2.000')) {
      neA.setStation('1.000');
      neB.setStation('2.000');
      osA.setStation('1.000');
      ofA.setStation('1.000');
      ofB.setStation('2.000');
      if (S.findStation(stations, '3.000')) {
        ofP.setStation('3.000');
        areaPoints = ['1.000', '2.000', '3.000'].map((n) => S.findStation(stations, n)).filter(Boolean);
      }
    }

    // Tab 1 buttons
    $('swapABBtn').addEventListener('click', () => {
      const fields = ['name', 'x', 'y', 'z'];
      fields.forEach((f) => {
        const tmp = $(`ne-a-${f}`).value;
        $(`ne-a-${f}`).value = $(`ne-b-${f}`).value;
        $(`ne-b-${f}`).value = tmp;
      });
      neA.refreshMatch();
      neB.refreshMatch();
      calcNE2OS();
      showToast('已互换 A ↔ B');
    });

    $('clearABBtn').addEventListener('click', () => {
      neA.clear();
      neB.clear();
      calcNE2OS();
    });

    $('neSaveHistoryBtn').addEventListener('click', () => {
      if (!lastNeResult) return showToast('请先输入有效的两点坐标');
      const { labelA, labelB, a, b, r } = lastNeResult;
      const now = new Date();
      const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      history.unshift({
        labelA,
        labelB,
        a,
        b,
        hd: fmtHD(r.hd),
        brg: r.samePoint ? '重合' : fmtAngle(r.bearingDeg, true),
        dz: r.hasZ ? M.formatHeightDiffMM(r.dZmm).text : '',
        time
      });
      history = history.slice(0, 60);
      S.saveHistory(history);
      renderHistory();
      showToast('已保存到计算记录');
    });

    $('neCopyBtn').addEventListener('click', async () => {
      if (!lastNeResult) return showToast('暂无可复制结果');
      const { labelA, labelB, r } = lastNeResult;
      const text = `${labelA} >> ${labelB}\nHD(m): ${fmtHD(r.hd)}\nBRG(DD.MMSS): ${r.samePoint ? '重合' : fmtAngle(r.bearingDeg, true)}\nHeight Diff: ${r.hasZ ? M.formatHeightDiffMM(r.dZmm).text + ' ' + M.formatHeightDiffMM(r.dZmm).arrow : '—'}`;
      try {
        await navigator.clipboard.writeText(text);
        flashButtonCopied($('neCopyBtn'), '复制结果');
      } catch {
        showToast('当前环境不支持自动复制');
      }
    });

    $('neSavePtBtn').addEventListener('click', () => {
      const bPt = neB.getPoint();
      const aPt = neA.getPoint();
      const pick = bPt && !S.findStation(stations, $('ne-b-name').value) ? { pt: bPt, name: $('ne-b-name').value.trim() } : { pt: aPt, name: $('ne-a-name').value.trim() };
      if (!pick.pt) return showToast('请先输入有效的坐标');
      openStationModal(null, pick.name, pick.pt);
    });

    $('history-list').addEventListener('click', (e) => {
      const item = e.target.closest('.history-item');
      if (!item) return;
      const h = history[Number(item.dataset.idx)];
      if (!h) return;
      const xyA = getXYFromStation(h.a);
      const xyB = getXYFromStation(h.b);
      $('ne-a-name').value = h.labelA;
      $('ne-a-x').value = xyA.x.toFixed(settings.coordDecimals);
      $('ne-a-y').value = xyA.y.toFixed(settings.coordDecimals);
      $('ne-a-z').value = Number.isFinite(h.a.z) ? h.a.z.toFixed(settings.coordDecimals) : '';
      $('ne-b-name').value = h.labelB;
      $('ne-b-x').value = xyB.x.toFixed(settings.coordDecimals);
      $('ne-b-y').value = xyB.y.toFixed(settings.coordDecimals);
      $('ne-b-z').value = Number.isFinite(h.b.z) ? h.b.z.toFixed(settings.coordDecimals) : '';
      neA.refreshMatch();
      neB.refreshMatch();
      calcNE2OS();
      showToast(`已载入 ${h.labelA} >> ${h.labelB}`);
    });

    $('exportHistoryCsvBtn').addEventListener('click', () => {
      if (!history.length) return showToast('暂无可导出的历史记录');
      const csv = S.exportHistoryCSV(history, settings.convention, settings.coordDecimals);
      S.triggerDownload(csv, `ksheet_history_${new Date().toISOString().slice(0, 10)}.csv`);
      showToast(`已导出 ${history.length} 条计算记录`);
    });

    $('clearHistoryBtn').addEventListener('click', () => {
      history = [];
      S.saveHistory(history);
      renderHistory();
    });

    // Tab 2 events
    document.querySelectorAll('#os-angle-mode .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#os-angle-mode .seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        osAngleMode = btn.dataset.mode;
        $('os-brg').placeholder = osAngleMode === 'packed' ? '例如：131.5345 或 261.1638' : osAngleMode === 'dms' ? '例如：261 16 38' : '例如：261.27719';
        calcOS2NE();
      });
    });
    ['os-brg', 'os-hd', 'os-dz'].forEach((id) => $(id).addEventListener('input', calcOS2NE));
    $('osSaveTargetBtn').addEventListener('click', () => {
      if (!lastOsResult) return showToast('请先算出有效的目标点');
      openStationModal(null, `SO-${stations.length + 1}`, lastOsResult.target);
    });
    $('osCopyBtn').addEventListener('click', async () => {
      if (!lastOsResult) return showToast('暂无可复制结果');
      const xy = M.enToXY(lastOsResult.target.e, lastOsResult.target.n, settings.convention);
      const text = `X: ${fmtCoord(xy.x)}, Y: ${fmtCoord(xy.y)}${lastOsResult.target.z !== null ? ', Z: ' + fmtCoord(lastOsResult.target.z) : ''}`;
      try {
        await navigator.clipboard.writeText(text);
        flashButtonCopied($('osCopyBtn'), '复制坐标');
      } catch {
        showToast('当前环境不支持自动复制');
      }
    });

    // Tab 4: Multi-site Projects, Stations & CSV/TXT Import
    $('projectSelect').addEventListener('change', (e) => {
      const res = S.switchProject(projectStore, e.target.value);
      if (!res.ok) return showToast(res.error);
      projectStore = res.store;
      stations = S.getActiveProject(projectStore).stations;
      pendingImport = null;
      pendingImportRawText = '';
      $('importPreviewPanel').classList.add('hidden');
      refreshAllViewsAfterStationChange();
      showToast(`已切换工地：${S.getActiveProject(projectStore).name}`);
    });

    $('addProjectBtn').addEventListener('click', () => {
      const name = prompt('请输入新工地/项目名称（例如：机场北段 / B区基坑）：');
      if (name === null) return;
      const res = S.createProject(projectStore, name, []);
      if (!res.ok) return showToast(res.error);
      projectStore = res.store;
      stations = S.getActiveProject(projectStore).stations;
      refreshAllViewsAfterStationChange();
      showToast(`已新建并切换到：${res.project.name}`);
    });

    $('renameProjectBtn').addEventListener('click', () => {
      const active = S.getActiveProject(projectStore);
      if (!active) return;
      const nextName = prompt('重命名当前工地项目：', active.name);
      if (nextName === null) return;
      const res = S.renameProject(projectStore, active.id, nextName);
      if (!res.ok) return showToast(res.error);
      projectStore = res.store;
      updateStationBadge();
      showToast(`已重命名为：${nextName.trim()}`);
    });

    $('deleteProjectBtn').addEventListener('click', () => {
      const active = S.getActiveProject(projectStore);
      if (!active) return;
      if (projectStore.projects.length <= 1) return showToast('至少保留一个工地项目');
      if (!confirm(`确定删除工地「${active.name}」（含 ${active.stations.length} 个站点）吗？建议先做 JSON 备份。`)) return;
      const res = S.deleteProject(projectStore, active.id);
      if (!res.ok) return showToast(res.error);
      projectStore = res.store;
      stations = S.getActiveProject(projectStore).stations;
      refreshAllViewsAfterStationChange();
      showToast(`已删除工地：${active.name}`);
    });

    // Delimiter selector (both main bar & live preview bar)
    ['importDelimGroup', 'previewDelimGroup'].forEach((gid) => {
      const grp = $(gid);
      if (!grp) return;
      grp.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn[data-delim]');
        if (!btn) return;
        syncImportDelimUI(btn.dataset.delim);
        if (!$('importPreviewPanel').classList.contains('hidden') && pendingImportRawText) {
          parseAndPreviewRawText(pendingImportRawText);
        }
      });
    });

    $('stnSearchInput').addEventListener('input', renderStationList);
    $('openAddStationBtn').addEventListener('click', () => openStationModal());
    $('closeStationModalBtn').addEventListener('click', closeStationModal);
    $('saveStationModalBtn').addEventListener('click', saveStationFromModal);
    $('stationModal').addEventListener('click', (e) => {
      if (e.target === $('stationModal')) closeStationModal();
    });

    $('stationListContainer').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const name = btn.dataset.name;
      if (btn.dataset.act === 'edit') {
        const st = S.findStation(stations, name);
        if (st) openStationModal(st);
      } else if (btn.dataset.act === 'del') {
        if (!confirm(`确定删除站点「${name}」吗？`)) return;
        stations = stations.filter((s) => s.name !== name);
        persistCurrentStations();
        refreshAllViewsAfterStationChange();
        showToast(`已删除：${name}`);
      }
    });

    $('csvFileInput').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await S.readCsvFile(file);
        parseAndPreviewRawText(text);
      } catch (err) {
        showToast(err.message || '读取文件失败', 3000);
      }
    });

    $('togglePasteImportBtn').addEventListener('click', () => {
      $('pasteImportPanel').classList.toggle('hidden');
    });
    $('cancelPasteBtn').addEventListener('click', () => $('pasteImportPanel').classList.add('hidden'));
    $('parsePastedBtn').addEventListener('click', () => {
      parseAndPreviewRawText($('pasteCsvArea').value);
    });

    $('cancelImportBtn').addEventListener('click', () => {
      pendingImport = null;
      pendingImportRawText = '';
      $('importPreviewPanel').classList.add('hidden');
    });

    $('confirmImportBtn').addEventListener('click', () => {
      if (!pendingImport) return;
      const mode = document.querySelector('input[name="importMode"]:checked').value;
      stations = S.mergeStations(stations, pendingImport.records, mode);
      persistCurrentStations();
      const count = pendingImport.records.length;
      pendingImport = null;
      pendingImportRawText = '';
      $('importPreviewPanel').classList.add('hidden');
      $('pasteImportPanel').classList.add('hidden');
      $('pasteCsvArea').value = '';
      refreshAllViewsAfterStationChange();
      showToast(mode === 'replace' ? `已替换为 ${count} 个新站点` : `已导入/更新 ${count} 个站点`);
    });

    $('exportCsvBtn').addEventListener('click', () => {
      const active = S.getActiveProject(projectStore);
      const csv = S.exportStationsCSV(stations, settings.convention, settings.coordDecimals);
      const safeProj = (active ? active.name : 'stations').replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
      S.triggerDownload(csv, `${safeProj}_${new Date().toISOString().slice(0, 10)}.csv`);
      showToast('已导出 CSV（逗号分隔）');
    });

    $('exportTxtBtn').addEventListener('click', () => {
      const active = S.getActiveProject(projectStore);
      const txt = S.exportStationsTXT(stations, settings.convention, settings.coordDecimals);
      const safeProj = (active ? active.name : 'stations').replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
      S.triggerDownload(txt, `${safeProj}_${new Date().toISOString().slice(0, 10)}.txt`, 'text/plain;charset=utf-8;');
      showToast('已导出 TXT（Tab 分隔）');
    });

    $('downloadTemplateBtn').addEventListener('click', () => {
      const isTab = importDelim === 'tab' || importDelim === '\t';
      const tpl = isTab
        ? S.exportStationsTXT(S.DEFAULT_STATIONS, settings.convention, settings.coordDecimals)
        : S.exportStationsCSV(S.DEFAULT_STATIONS, settings.convention, settings.coordDecimals);
      S.triggerDownload(
        tpl,
        isTab ? 'stations_template_tab.txt' : 'stations_template.csv',
        isTab ? 'text/plain;charset=utf-8;' : 'text/csv;charset=utf-8;'
      );
      showToast(isTab ? '已下载 Tab 分隔 TXT 模板' : '已下载逗号分隔 CSV 模板');
    });

    $('exportBackupJsonBtn').addEventListener('click', () => {
      persistCurrentStations();
      const json = S.exportBackupJSON(projectStore, settings, history);
      S.triggerDownload(json, `ksheet_full_backup_${new Date().toISOString().slice(0, 10)}.json`, 'application/json;charset=utf-8;');
      showToast('已导出整库 JSON 备份');
    });

    $('importBackupJsonInput').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await S.readCsvFile(file);
        const parsed = S.parseBackupJSON(text);
        if (!parsed.valid) return showToast(parsed.error, 3500);
        if (!confirm(`确认从备份恢复 ${parsed.projectCount} 个工地（共 ${parsed.totalStations} 个站点）吗？这将覆盖当前本地数据。`)) return;
        projectStore = parsed.projectStore;
        S.saveProjectStore(projectStore);
        stations = S.getActiveProject(projectStore).stations;
        if (parsed.settings) {
          settings = { ...S.DEFAULT_SETTINGS, ...parsed.settings };
          S.saveSettings(settings);
          applyTheme();
          applyConventionLabels();
          syncImportDelimUI(settings.importDelimiter || 'auto');
        }
        if (parsed.history) {
          history = parsed.history;
          S.saveHistory(history);
          renderHistory();
        }
        refreshAllViewsAfterStationChange();
        showToast(`已恢复 ${parsed.projectCount} 个工地共 ${parsed.totalStations} 站`);
      } catch (err) {
        showToast(err.message || '读取备份失败', 3000);
      }
    });

    // Tab 5: More tools
    document.querySelectorAll('#morePillNav button').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#morePillNav button').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.more-section').forEach((s) => s.classList.remove('active'));
        btn.classList.add('active');
        $(btn.dataset.target).classList.add('active');
        if (btn.dataset.target === 'more-area') renderArea();
      });
    });

    $('ang-packed').addEventListener('input', updateAnglesFromPacked);
    $('ang-dms').addEventListener('input', updateAnglesFromDMS);
    $('ang-deg').addEventListener('input', updateAnglesFromDeg);
    $('ang-rad').addEventListener('input', updateAnglesFromRad);
    $('ang-op-a').addEventListener('input', updateAngleOps);
    $('ang-op-b').addEventListener('input', updateAngleOps);

    // Batch calculator events
    $('batchModeGroup').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn[data-bmode]');
      if (!btn) return;
      batchMode = btn.dataset.bmode;
      $('batchModeGroup').querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      if (batchMode === 'ne2os') {
        $('batchInputHint').textContent = '每行输入：起点站名, 终点站名（逗号或 Tab 分隔）';
        $('batchInputArea').value = '1.000, 2.000\n1.000, 3.000\n2.000, CP-01';
      } else {
        $('batchInputHint').textContent = '每行输入：起点站名, 方位角(DD.MMSS或DMS), 平距HD(m), [可选高差dZ(m)]';
        $('batchInputArea').value = '1.000, 261.1638, 24.444, -0.500\n1.000, 90.0000, 15.000';
      }
      runBatchCalcUI();
    });
    $('runBatchCalcBtn').addEventListener('click', runBatchCalcUI);
    $('exportBatchCsvBtn').addEventListener('click', () => {
      if (!lastBatchCsv) runBatchCalcUI();
      if (!lastBatchCsv) return showToast('暂无可导出的批量结果');
      S.triggerDownload(lastBatchCsv, `ksheet_batch_${batchMode}_${new Date().toISOString().slice(0, 10)}.csv`);
      showToast('已导出批量计算 CSV');
    });

    // Arc & Resection tools
    $('calcArcBtn').addEventListener('click', calcArcUI);
    $('calcResectionBtn').addEventListener('click', calcResectionUI);

    // Area tool
    const areaInput = $('area-add-name');
    const areaAC = $('ac-area-add');
    areaInput.addEventListener('input', () => {
      const hits = S.searchStations(stations, areaInput.value, 8);
      areaAC.innerHTML = hits
        .map((st) => `<div class="ac-item" data-name="${esc(st.name)}"><div class="ac-item-name"><span>${esc(st.name)}</span><span class="ac-item-note">${esc(st.note || '')}</span></div></div>`)
        .join('');
      areaAC.classList.toggle('open', hits.length > 0);
    });
    areaInput.addEventListener('blur', () => setTimeout(() => areaAC.classList.remove('open'), 150));
    areaAC.addEventListener('mousedown', (e) => {
      const item = e.target.closest('.ac-item[data-name]');
      if (!item) return;
      e.preventDefault();
      areaInput.value = item.dataset.name;
      areaAC.classList.remove('open');
    });
    $('areaAddBtn').addEventListener('click', () => {
      const st = S.findStation(stations, areaInput.value);
      if (!st) return showToast('站库中未找到该站名');
      areaPoints.push(st);
      areaInput.value = '';
      renderArea();
    });
    $('area-pt-list').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-del-poly]');
      if (!btn) return;
      areaPoints.splice(Number(btn.dataset.delPoly), 1);
      renderArea();
    });
    $('areaClearBtn').addEventListener('click', () => {
      areaPoints = [];
      renderArea();
    });

    $('calcInterBtn').addEventListener('click', calcIntersectionUI);
    ['grd-za', 'grd-zb', 'grd-dist', 'grd-target'].forEach((id) => $(id).addEventListener('input', calcGradeUI));

    // Settings
    $('set-convention').value = settings.convention;
    $('set-angle-fmt').value = settings.angleFormat || 'packed';
    $('set-coord-dec').value = String(settings.coordDecimals);
    $('set-hd-dec').value = String(settings.hdDecimals);
    $('set-sec-dec').value = String(settings.secDecimals);

    $('set-convention').addEventListener('change', (e) => {
      settings.convention = e.target.value;
      S.saveSettings(settings);
      applyConventionLabels();
      refreshAllViewsAfterStationChange();
      showToast('已切换坐标轴习惯');
    });
    $('set-angle-fmt').addEventListener('change', (e) => {
      settings.angleFormat = e.target.value;
      S.saveSettings(settings);
      calcNE2OS();
      calcOS2NE();
      calcOffset();
      updateAngleOps();
      showToast(settings.angleFormat === 'packed' ? '已切换为 131.5345 格式' : '已切换为 131°53′45″ 格式');
    });
    ['set-coord-dec', 'set-hd-dec', 'set-sec-dec'].forEach((id) => {
      $(id).addEventListener('change', () => {
        settings.coordDecimals = Number($('set-coord-dec').value);
        settings.hdDecimals = Number($('set-hd-dec').value);
        settings.secDecimals = Number($('set-sec-dec').value);
        S.saveSettings(settings);
        calcNE2OS();
        calcOS2NE();
        calcOffset();
        renderStationList();
        updateAnglesFromPacked();
        updateAngleOps();
      });
    });

    $('resetDemoStationsBtn').addEventListener('click', () => {
      if (!confirm('确认将当前工地恢复为示例站库吗？（不会影响其他工地或已导出文件）')) return;
      stations = S.DEFAULT_STATIONS.map((s) => ({ ...s }));
      persistCurrentStations();
      renderStationList();
      neA.setStation('1.000');
      neB.setStation('2.000');
      calcNE2OS();
      calcOS2NE();
      calcOffset();
      showToast('已恢复示例站库');
    });

    // Initial renders
    calcNE2OS();
    calcOS2NE();
    calcOffset();
    renderHistory();
    renderStationList();
    updateAnglesFromPacked();
    updateAngleOps();
    renderArea();
    calcGradeUI();
    runBatchCalcUI();

    // Redraw diagrams on resize/orientation change
    window.addEventListener('resize', () => {
      calcNE2OS();
      calcOS2NE();
      calcOffset();
      renderArea();
    });

    // Diagram Zoom / Reset / Nearby Control Points Overlay toolbar controls
    document.querySelectorAll('[data-toggle-nearby]').forEach((btn) => {
      btn.addEventListener('click', () => {
        settings.showNearbyStations = settings.showNearbyStations === false ? true : false;
        S.saveSettings(settings);
        syncDiagramOverlay();
        calcNE2OS();
        calcOS2NE();
        calcOffset();
        renderArea();
        showToast(settings.showNearbyStations ? '已开启图纸站库控制点叠加' : '已隐藏图纸站库控制点');
      });
    });
    document.querySelectorAll('[data-zoom-canvas]').forEach((btn) => {
      btn.addEventListener('click', () => {
        D.zoomBy($(btn.dataset.zoomCanvas), Number(btn.dataset.zoom) || 1.2);
      });
    });
    document.querySelectorAll('[data-reset-canvas]').forEach((btn) => {
      btn.addEventListener('click', () => D.resetView($(btn.dataset.resetCanvas)));
    });

    // Safe Service Worker registration + smooth update banner
    const swBanner = $('swUpdateBanner');
    const swApplyBtn = $('swApplyUpdateBtn');
    if (swApplyBtn) {
      swApplyBtn.addEventListener('click', () => {
        if (waitingSW) {
          waitingSW.postMessage({ type: 'SKIP_WAITING' });
        } else {
          location.reload();
        }
      });
    }

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      let refreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (refreshing) return;
        refreshing = true;
        location.reload();
      });

      const showUpdatePrompt = (worker) => {
        waitingSW = worker;
        if (swBanner) swBanner.classList.remove('hidden');
      };

      navigator.serviceWorker
        .register('./sw.js')
        .then((reg) => {
          $('sysStatusText').textContent = 'OFFLINE';
          if (reg.waiting && navigator.serviceWorker.controller) {
            showUpdatePrompt(reg.waiting);
          }
          reg.addEventListener('updatefound', () => {
            const newWorker = reg.installing;
            if (!newWorker) return;
            newWorker.addEventListener('statechange', () => {
              if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                showUpdatePrompt(newWorker);
              }
            });
          });
        })
        .catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
