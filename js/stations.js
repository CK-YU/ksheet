/**
 * Station Library & Smart CSV Importer/Exporter (Excel VLOOKUP style)
 * Stores stations canonically as { name, e (East), n (North), z (Level|null), note, updatedAt }.
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'ksheet_survey_stations_v1';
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
    theme: 'dark' // 'dark' (instrument tech default) | 'light' (daylight engineering)
  };

  function safeParse(raw, fallback) {
    try {
      const val = JSON.parse(raw);
      return val === null || val === undefined ? fallback : val;
    } catch {
      return fallback;
    }
  }

  function loadStations() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        saveStations(DEFAULT_STATIONS);
        return DEFAULT_STATIONS.map((s) => ({ ...s }));
      }
      const list = safeParse(raw, []);
      return Array.isArray(list) ? list : [];
    } catch {
      return DEFAULT_STATIONS.map((s) => ({ ...s }));
    }
  }

  function saveStations(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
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

  /**
   * Parse CSV / Excel-pasted text into station records with validation report.
   */
  function parseStationsText(text, existingStations = [], convention = 'EN') {
    const cleanText = String(text || '').replace(/^\uFEFF/, '');
    const rawLines = cleanText.split(/\r?\n/);
    const nonEmpty = rawLines
      .map((line, idx) => ({ line: line.trim(), lineNo: idx + 1 }))
      .filter((x) => x.line.length > 0);

    if (nonEmpty.length === 0) {
      return { valid: false, error: '内容为空，请先选择 CSV 文件或粘贴表格数据。', records: [], errors: [] };
    }

    const delim = detectDelimiter(nonEmpty.map((x) => x.line));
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
      return {
        valid: false,
        error: '没有解析出任何有效站点，请检查列顺序是否为：站名, East(X), North(Y), Level(Z), 备注',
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
      delim: delim === '\t' ? 'Tab' : delim,
      records,
      addCount,
      updateCount,
      errors
    };
  }

  /**
   * Read uploaded File with UTF-8 first and automatic GBK fallback for Windows Excel CSVs.
   */
  function readCsvFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const buffer = reader.result;
          let text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
          // If replacement chars appear, retry with GBK (common for Chinese Excel CSV)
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

  function exportStationsCSV(stations, convention = 'EN', coordDecimals = 3) {
    const header = convention === 'EN'
      ? ['Station', 'X(Easting)', 'Y(Northing)', 'Z(Reduced Level)', 'Note']
      : ['Station', 'X(Northing)', 'Y(Easting)', 'Z(Reduced Level)', 'Note'];
    const lines = [header.join(',')];
    for (const s of stations) {
      const x = convention === 'EN' ? s.e : s.n;
      const y = convention === 'EN' ? s.n : s.e;
      const z = (typeof s.z === 'number' && Number.isFinite(s.z)) ? s.z.toFixed(coordDecimals) : '';
      lines.push([
        csvEscape(s.name),
        Number(x).toFixed(coordDecimals),
        Number(y).toFixed(coordDecimals),
        z,
        csvEscape(s.note || '')
      ].join(','));
    }
    // Prepend UTF-8 BOM so Microsoft Excel opens Chinese notes cleanly
    return '\uFEFF' + lines.join('\r\n');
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
    exportStationsCSV,
    triggerDownload
  };
})(typeof window !== 'undefined' ? window : globalThis);
