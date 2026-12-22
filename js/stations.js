/**
 * Station Library & Smart CSV Importer/Exporter (Excel VLOOKUP style)
 * Stores stations canonically as { name, e (East), n (North), z (Level|null), note, updatedAt }.
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'ksheet_survey_stations_v1';
  const PROJECTS_KEY = 'ksheet_survey_projects_v1';
  const HISTORY_KEY = 'ksheet_survey_history_v1';
  const SETTINGS_KEY = 'ksheet_survey_settings_v3';
  const PREV_SETTINGS_KEY = 'ksheet_survey_settings_v2';

  const DEFAULT_STATIONS = [
    { name: '1.000', e: 843167.058, n: 832276.672, z: 8.360, note: '示例已知站 A（与截图一致）', updatedAt: Date.now() },
    { name: '2.000', e: 843142.897, n: 832272.965, z: 7.860, note: '示例已知站 B（与截图一致）', updatedAt: Date.now() },
    { name: '3.000', e: 843155.420, n: 832298.110, z: 8.120, note: '示例控制站 C', updatedAt: Date.now() },
    { name: 'CP-01', e: 843188.650, n: 832260.430, z: 8.640, note: '示例转点', updatedAt: Date.now() },
    { name: 'BM-01', e: 843130.200, n: 832285.800, z: 7.950, note: '示例水准点', updatedAt: Date.now() }
  ];

  const DEFAULT_SETTINGS = {
    convention: 'EN', // 'EN' = X(Easting), Y(Northing) | 'NE' = X(Northing), Y(Easting)
    angleFormat: 'packed', // 'packed' = DD.MMSS (131.5345) | 'dms' = 131°53′45″
    coordDecimals: 3,
    hdDecimals: 3,
    secDecimals: 0,
    theme: 'dark', // 'dark' (instrument tech default) | 'light' (daylight engineering)
    showNearbyStations: true,
    importDelimiter: 'auto' // 'auto' | ',' | '\t'
  };

  function safeParse(raw, fallback) {
    try {
      const val = JSON.parse(raw);
      return val === null || val === undefined ? fallback : val;
    } catch {
      return fallback;
    }
  }

  function cloneStations(list) {
    return Array.isArray(list) ? list.map((s) => ({ ...s })) : [];
  }

  function makeProjectId() {
    return `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function loadProjectStore() {
    try {
      const raw = localStorage.getItem(PROJECTS_KEY);
      if (raw) {
        const parsed = safeParse(raw, null);
        if (parsed && Array.isArray(parsed.projects) && parsed.projects.length > 0) {
          const validProjects = parsed.projects
            .filter((p) => p && p.id && p.name)
            .map((p) => ({
              id: String(p.id),
              name: String(p.name),
              stations: cloneStations(p.stations),
              updatedAt: Number(p.updatedAt) || Date.now()
            }));
          if (validProjects.length > 0) {
            const activeId = validProjects.some((p) => p.id === parsed.activeId)
              ? parsed.activeId
              : validProjects[0].id;
            return { activeId, projects: validProjects };
          }
        }
      }
      // Migrate legacy single-library storage seamlessly
      const legacyRaw = localStorage.getItem(STORAGE_KEY);
      const legacyStations = legacyRaw ? safeParse(legacyRaw, null) : null;
      const initialStations = Array.isArray(legacyStations)
        ? cloneStations(legacyStations)
        : cloneStations(DEFAULT_STATIONS);
      const store = {
        activeId: 'default',
        projects: [
          {
            id: 'default',
            name: '默认工地',
            stations: initialStations,
            updatedAt: Date.now()
          }
        ]
      };
      saveProjectStore(store);
      return store;
    } catch {
      return {
        activeId: 'default',
        projects: [
          {
            id: 'default',
            name: '默认工地',
            stations: cloneStations(DEFAULT_STATIONS),
            updatedAt: Date.now()
          }
        ]
      };
    }
  }

  function getActiveProject(store) {
    if (!store || !Array.isArray(store.projects) || store.projects.length === 0) return null;
    return store.projects.find((p) => p.id === store.activeId) || store.projects[0];
  }

  function saveProjectStore(store) {
    try {
      localStorage.setItem(PROJECTS_KEY, JSON.stringify(store));
      const active = getActiveProject(store);
      if (active) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(active.stations));
      }
    } catch (e) {
      console.warn('Failed to save project store:', e);
    }
  }

  function createProject(store, name, initialStations = []) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return { ok: false, error: '请输入工地/项目名称' };
    const id = makeProjectId();
    const project = {
      id,
      name: cleanName,
      stations: cloneStations(initialStations),
      updatedAt: Date.now()
    };
    const nextStore = {
      activeId: id,
      projects: [...store.projects, project]
    };
    saveProjectStore(nextStore);
    return { ok: true, store: nextStore, project };
  }

  function renameProject(store, id, newName) {
    const cleanName = String(newName || '').trim();
    if (!cleanName) return { ok: false, error: '项目名称不能为空' };
    const nextProjects = store.projects.map((p) =>
      p.id === id ? { ...p, name: cleanName, updatedAt: Date.now() } : p
    );
    const nextStore = { ...store, projects: nextProjects };
    saveProjectStore(nextStore);
    return { ok: true, store: nextStore };
  }

  function deleteProject(store, id) {
    if (!store || store.projects.length <= 1) {
      return { ok: false, error: '至少保留一个工地项目' };
    }
    const nextProjects = store.projects.filter((p) => p.id !== id);
    const nextActiveId = store.activeId === id ? nextProjects[0].id : store.activeId;
    const nextStore = { activeId: nextActiveId, projects: nextProjects };
    saveProjectStore(nextStore);
    return { ok: true, store: nextStore };
  }

  function switchProject(store, id) {
    if (!store.projects.some((p) => p.id === id)) {
      return { ok: false, error: '目标项目不存在' };
    }
    const nextStore = { ...store, activeId: id };
    saveProjectStore(nextStore);
    return { ok: true, store: nextStore };
  }

  function loadStations() {
    const store = loadProjectStore();
    const active = getActiveProject(store);
    return active ? cloneStations(active.stations) : cloneStations(DEFAULT_STATIONS);
  }

  function saveStations(list) {
    try {
      const store = loadProjectStore();
      const nextProjects = store.projects.map((p) =>
        p.id === store.activeId
          ? { ...p, stations: cloneStations(list), updatedAt: Date.now() }
          : p
      );
      saveProjectStore({ ...store, projects: nextProjects });
    } catch (e) {
      console.warn('Failed to save stations:', e);
    }
  }

  function loadHistory() {
    try {
      const list = safeParse(localStorage.getItem(HISTORY_KEY), []);
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  function saveHistory(list) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 60)));
    } catch {}
  }

  function loadSettings() {
    try {
      const saved = safeParse(localStorage.getItem(SETTINGS_KEY), null);
      if (saved) return { ...DEFAULT_SETTINGS, ...saved };
      const prev = safeParse(localStorage.getItem(PREV_SETTINGS_KEY), {});
      // Preserve user preferences while defaulting theme to new instrument dark mode
      return { ...DEFAULT_SETTINGS, ...prev, theme: 'dark' };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettings(settings) {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {}
  }

  function isNumericName(str) {
    return /^[+-]?\d+(\.\d+)?$/.test(String(str || '').trim());
  }

  /**
   * Excel VLOOKUP-style station lookup:
   * 1) Exact trimmed match
   * 2) Case-insensitive match
   * 3) Unique numeric equivalence (e.g. typing "1" matches "1.000")
   */
  function findStation(stations, query) {
    const q = String(query ?? '').trim();
    if (!q || !Array.isArray(stations)) return null;

    let hit = stations.find((s) => String(s.name).trim() === q);
    if (hit) return hit;

    const ql = q.toLowerCase();
    hit = stations.find((s) => String(s.name).trim().toLowerCase() === ql);
    if (hit) return hit;

    if (isNumericName(q)) {
      const qNum = Number(q);
      const matches = stations.filter((s) => isNumericName(s.name) && Number(s.name) === qNum);
      if (matches.length === 1) return matches[0];
    }
    return null;
  }

  function searchStations(stations, query, limit = 12) {
    const q = String(query ?? '').trim().toLowerCase();
    if (!q) return stations.slice(0, limit);
    const qNum = isNumericName(q) ? Number(q) : null;

    const scored = [];
    for (const s of stations) {
      const name = String(s.name).trim();
      const nl = name.toLowerCase();
      const note = String(s.note || '').toLowerCase();
      let score = -1;
      if (nl === q) score = 100;
      else if (qNum !== null && isNumericName(name) && Number(name) === qNum) score = 95;
      else if (nl.startsWith(q)) score = 80;
      else if (nl.includes(q)) score = 50;
      else if (note.includes(q)) score = 20;
      if (score >= 0) scored.push({ s, score });
    }
    scored.sort((a, b) => b.score - a.score || String(a.s.name).localeCompare(String(b.s.name), 'en', { numeric: true }));
    return scored.slice(0, limit).map((x) => x.s);
  }

  /**
   * Detect delimiter in delimited text (comma, tab, or semicolon)
   */
  function detectDelimiter(lines) {
    const sample = lines.slice(0, 5).join('\n');
    const counts = {
      '\t': (sample.match(/\t/g) || []).length,
      ',': (sample.match(/,/g) || []).length,
      ';': (sample.match(/;/g) || []).length
    };
    if (counts['\t'] > 0 && counts['\t'] >= counts[',']) return '\t';
    if (counts[';'] > counts[','] && counts[';'] > counts['\t']) return ';';
    return ',';
  }

  /**
   * RFC-4180 aware single-line CSV/TSV splitter
   */
  function splitDelimitedLine(line, delim) {
    if (delim === '\t') return line.split('\t').map((c) => c.trim());
    const cells = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delim && !inQuotes) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  }

  function matchHeaderColumn(headerCells, convention = 'EN') {
    const map = { name: -1, e: -1, n: -1, z: -1, note: -1 };
    const norm = headerCells.map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());

    const matchAny = (cell, patterns) => patterns.some((re) => re.test(cell));
    norm.forEach((h, i) => {
      if (map.name < 0 && matchAny(h, [/^(station|stn|st\.?|pt|point|id|name|code|点名|站名|测站|编号|点号)/])) {
        map.name = i;
      } else if (map.e < 0 && matchAny(h, [/east/, /\(e\)/, /^e$/, /东/, /^(easting)$/, ...(convention === 'EN' ? [/^x\b/, /^x\(/] : [/^y\b/, /^y\(/])])) {
        map.e = i;
      } else if (map.n < 0 && matchAny(h, [/north/, /\(n\)/, /^n$/, /北/, /^(northing)$/, ...(convention === 'EN' ? [/^y\b/, /^y\(/] : [/^x\b/, /^x\(/])])) {
        map.n = i;
      } else if (map.z < 0 && matchAny(h, [/level/, /elev/, /^z\b/, /^z\(/, /^h\b/, /^rl\b/, /高程/, /标高/, /水准/])) {
        map.z = i;
      } else if (map.note < 0 && matchAny(h, [/note/, /desc/, /remark/, /comment/, /备注/, /说明/, /描述/])) {
        map.note = i;
      }
    });
    return map;
  }

  function isLikelyHeader(cells) {
    if (cells.length < 3) return false;
    const c1 = Number(cells[1]);
    const c2 = Number(cells[2]);
    return !Number.isFinite(c1) || !Number.isFinite(c2);
  }

  function normalizeDelimiterOption(opt) {
    if (!opt || opt === 'auto') return 'auto';
    if (opt === '\t' || opt === 'tab' || opt === 'Tab' || opt === '\\t') return '\t';
    if (opt === ',' || opt === 'comma') return ',';
    if (opt === ';' || opt === 'semicolon') return ';';
    return 'auto';
  }

  function delimiterDisplayName(delim) {
    if (delim === '\t') return 'Tab 制表符';
    if (delim === ',') return '逗号 (,)';
    if (delim === ';') return '分号 (;)';
    return String(delim);
  }

  /**
   * Parse CSV / TXT / Excel-pasted text into station records with validation report.
   * @param {string} text
   * @param {Array} existingStations
   * @param {'EN'|'NE'} convention
   * @param {{ delimiter?: 'auto'|','|'\t'|'comma'|'tab' }} options
   */
  function parseStationsText(text, existingStations = [], convention = 'EN', options = {}) {
    const cleanText = String(text || '').replace(/^\uFEFF/, '');
    const rawLines = cleanText.split(/\r?\n/);
    const nonEmpty = rawLines
      .map((line, idx) => ({ line: line.replace(/\r$/, ''), lineNo: idx + 1 }))
      .filter((x) => x.line.trim().length > 0);

    const delimMode = normalizeDelimiterOption(options && options.delimiter);

    if (nonEmpty.length === 0) {
      return {
        valid: false,
        error: '内容为空，请先选择 CSV/TXT 文件或粘贴表格数据。',
        delimMode,
        records: [],
        errors: []
      };
    }

    const delim = delimMode === 'auto' ? detectDelimiter(nonEmpty.map((x) => x.line)) : delimMode;
    const firstCells = splitDelimitedLine(nonEmpty[0].line, delim);
    let hasHeader = false;
    let colMap = { name: 0, e: convention === 'EN' ? 1 : 2, n: convention === 'EN' ? 2 : 1, z: 3, note: 4 };

    if (isLikelyHeader(firstCells)) {
      const detected = matchHeaderColumn(firstCells, convention);
      if (detected.name >= 0 && detected.e >= 0 && detected.n >= 0) {
        hasHeader = true;
        colMap = detected;
      } else {
        // Fallback header skip with default column order
        hasHeader = true;
      }
    }

    const startIdx = hasHeader ? 1 : 0;
    const seen = new Map();
    const errors = [];
    const existingSet = new Set(existingStations.map((s) => String(s.name).trim()));

    for (let i = startIdx; i < nonEmpty.length; i++) {
      const { line, lineNo } = nonEmpty[i];
      const cells = splitDelimitedLine(line, delim);
      const name = String(cells[colMap.name] ?? '').trim();
      const eRaw = String(cells[colMap.e] ?? '').replace(/,/g, '').trim();
      const nRaw = String(cells[colMap.n] ?? '').replace(/,/g, '').trim();
      const zRaw = colMap.z >= 0 ? String(cells[colMap.z] ?? '').replace(/,/g, '').trim() : '';
      const note = colMap.note >= 0 ? String(cells[colMap.note] ?? '').trim() : '';

      if (!name) {
        errors.push(`第 ${lineNo} 行：缺少站名`);
        continue;
      }
      const eVal = Number(eRaw);
      const nVal = Number(nRaw);
      if (eRaw === '' || nRaw === '' || !Number.isFinite(eVal) || !Number.isFinite(nVal)) {
        errors.push(`第 ${lineNo} 行（${name}）：坐标数值无效`);
        continue;
      }
      let zVal = null;
      if (zRaw !== '') {
        const zParsed = Number(zRaw);
        if (!Number.isFinite(zParsed)) {
          errors.push(`第 ${lineNo} 行（${name}）：高程无效，已忽略高程`);
        } else {
          zVal = zParsed;
        }
      }

      seen.set(name, {
        name,
        e: eVal,
        n: nVal,
        z: zVal,
        note,
        updatedAt: Date.now()
      });
    }

    const records = Array.from(seen.values());
    if (records.length === 0) {
      const hint =
        delimMode !== 'auto'
          ? `当前指定分隔符为「${delimiterDisplayName(delim)}」，未解析出有效站点。请尝试切换分隔符（Tab / 逗号 / 自动识别）或检查列顺序：站名, East(X), North(Y), Level(Z), 备注`
          : '没有解析出任何有效站点，请检查分隔符（逗号或 Tab）及列顺序：站名, East(X), North(Y), Level(Z), 备注';
      return {
        valid: false,
        error: hint,
        delim: delimiterDisplayName(delim),
        delimCode: delim,
        delimMode,
        records: [],
        errors
      };
    }

    let addCount = 0;
    let updateCount = 0;
    for (const r of records) {
      if (existingSet.has(r.name)) updateCount++;
      else addCount++;
    }

    return {
      valid: true,
      hasHeader,
      delim: delimiterDisplayName(delim),
      delimCode: delim,
      delimMode,
      records,
      addCount,
      updateCount,
      errors
    };
  }

  /**
   * Read uploaded File with UTF-8 first and automatic GBK fallback for Windows Excel CSVs/TXTs.
   */
  function readCsvFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const buffer = reader.result;
          let text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
          // If replacement chars appear, retry with GBK (common for Chinese Excel CSV/TXT)
          if (text.includes('\uFFFD')) {
            try {
              text = new TextDecoder('gbk').decode(buffer);
            } catch {}
          }
          resolve(text);
        } catch (err) {
          reject(err);
        }
      };
      reader.onerror = () => reject(new Error('文件读取失败'));
      reader.readAsArrayBuffer(file);
    });
  }

  function mergeStations(existing, incoming, mode = 'merge') {
    if (mode === 'replace') {
      return incoming.map((s) => ({ ...s, updatedAt: Date.now() }));
    }
    const map = new Map();
    for (const s of existing) {
      map.set(String(s.name).trim(), { ...s });
    }
    for (const s of incoming) {
      map.set(String(s.name).trim(), { ...s, updatedAt: Date.now() });
    }
    return Array.from(map.values());
  }

  function csvEscape(v) {
    const str = String(v ?? '');
    if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  }

  function exportStationsDelimited(stations, convention = 'EN', coordDecimals = 3, delim = ',') {
    const header = convention === 'EN'
      ? ['Station', 'X(Easting)', 'Y(Northing)', 'Z(Reduced Level)', 'Note']
      : ['Station', 'X(Northing)', 'Y(Easting)', 'Z(Reduced Level)', 'Note'];
    const escFn = delim === '\t'
      ? (v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ')
      : csvEscape;
    const lines = [header.join(delim)];
    for (const s of stations) {
      const x = convention === 'EN' ? s.e : s.n;
      const y = convention === 'EN' ? s.n : s.e;
      const z = (typeof s.z === 'number' && Number.isFinite(s.z)) ? s.z.toFixed(coordDecimals) : '';
      lines.push([
        escFn(s.name),
        Number(x).toFixed(coordDecimals),
        Number(y).toFixed(coordDecimals),
        z,
        escFn(s.note || '')
      ].join(delim));
    }
    // Prepend UTF-8 BOM so Microsoft Excel / Notepad opens Chinese notes cleanly
    return '\uFEFF' + lines.join('\r\n');
  }

  function exportStationsCSV(stations, convention = 'EN', coordDecimals = 3) {
    return exportStationsDelimited(stations, convention, coordDecimals, ',');
  }

  function exportStationsTXT(stations, convention = 'EN', coordDecimals = 3) {
    return exportStationsDelimited(stations, convention, coordDecimals, '\t');
  }

  function exportHistoryCSV(history, convention = 'EN', coordDecimals = 3) {
    const isEN = convention === 'EN';
    const header = [
      'Time',
      'Stn.A',
      isEN ? 'A_X(East)' : 'A_X(North)',
      isEN ? 'A_Y(North)' : 'A_Y(East)',
      'A_Z(Level)',
      'Stn.B',
      isEN ? 'B_X(East)' : 'B_X(North)',
      isEN ? 'B_Y(North)' : 'B_Y(East)',
      'B_Z(Level)',
      'HD(m)',
      'BRG',
      'HeightDiff'
    ];
    const lines = [header.join(',')];
    for (const h of history || []) {
      const a = h.a || {};
      const b = h.b || {};
      const ax = isEN ? a.e : a.n;
      const ay = isEN ? a.n : a.e;
      const bx = isEN ? b.e : b.n;
      const by = isEN ? b.n : b.e;
      lines.push([
        csvEscape(h.time || ''),
        csvEscape(h.labelA || ''),
        Number.isFinite(ax) ? ax.toFixed(coordDecimals) : '',
        Number.isFinite(ay) ? ay.toFixed(coordDecimals) : '',
        Number.isFinite(a.z) ? a.z.toFixed(coordDecimals) : '',
        csvEscape(h.labelB || ''),
        Number.isFinite(bx) ? bx.toFixed(coordDecimals) : '',
        Number.isFinite(by) ? by.toFixed(coordDecimals) : '',
        Number.isFinite(b.z) ? b.z.toFixed(coordDecimals) : '',
        csvEscape(h.hd || ''),
        csvEscape(h.brg || ''),
        csvEscape(h.dz || '')
      ].join(','));
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  function exportBackupJSON(projectStore, settings, history) {
    return JSON.stringify(
      {
        format: 'ksheet-backup-v1',
        exportedAt: new Date().toISOString(),
        projectStore,
        settings,
        history
      },
      null,
      2
    );
  }

  function parseBackupJSON(rawText) {
    try {
      const data = JSON.parse(String(rawText || '').replace(/^\uFEFF/, ''));
      if (!data || data.format !== 'ksheet-backup-v1' || !data.projectStore || !Array.isArray(data.projectStore.projects)) {
        return { valid: false, error: '备份文件格式不正确，请选择由 Ksheet 导出的 JSON 备份文件。' };
      }
      const projects = data.projectStore.projects
        .filter((p) => p && p.id && p.name && Array.isArray(p.stations))
        .map((p) => ({
          id: String(p.id),
          name: String(p.name),
          stations: p.stations
            .filter((s) => s && s.name && Number.isFinite(Number(s.e)) && Number.isFinite(Number(s.n)))
            .map((s) => ({
              name: String(s.name).trim(),
              e: Number(s.e),
              n: Number(s.n),
              z: s.z !== null && s.z !== '' && Number.isFinite(Number(s.z)) ? Number(s.z) : null,
              note: String(s.note || ''),
              updatedAt: Number(s.updatedAt) || Date.now()
            })),
          updatedAt: Number(p.updatedAt) || Date.now()
        }));
      if (projects.length === 0) {
        return { valid: false, error: '备份文件中未包含有效的工地项目数据。' };
      }
      const activeId = projects.some((p) => p.id === data.projectStore.activeId)
        ? data.projectStore.activeId
        : projects[0].id;
      const totalStations = projects.reduce((sum, p) => sum + p.stations.length, 0);
      return {
        valid: true,
        projectStore: { activeId, projects },
        settings: data.settings && typeof data.settings === 'object' ? { ...DEFAULT_SETTINGS, ...data.settings } : null,
        history: Array.isArray(data.history) ? data.history.slice(0, 60) : null,
        projectCount: projects.length,
        totalStations
      };
    } catch {
      return { valid: false, error: 'JSON 解析失败，请检查文件是否损坏。' };
    }
  }

  function triggerDownload(content, filename, mime = 'text/csv;charset=utf-8;') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  global.StationStore = {
    DEFAULT_STATIONS,
    DEFAULT_SETTINGS,
    loadProjectStore,
    saveProjectStore,
    getActiveProject,
    createProject,
    renameProject,
    deleteProject,
    switchProject,
    loadStations,
    saveStations,
    loadHistory,
    saveHistory,
    loadSettings,
    saveSettings,
    findStation,
    searchStations,
    parseStationsText,
    readCsvFile,
    mergeStations,
    exportStationsDelimited,
    exportStationsCSV,
    exportStationsTXT,
    exportHistoryCSV,
    exportBackupJSON,
    parseBackupJSON,
    triggerDownload
  };
})(typeof window !== 'undefined' ? window : globalThis);
