'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadStationStore(initialStorage = {}) {
  const mem = new Map(Object.entries(initialStorage));
  const localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k)
  };
  const ctx = { localStorage, console };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  const code = fs.readFileSync(path.join(__dirname, '..', 'js', 'stations.js'), 'utf8');
  vm.runInNewContext(code, ctx);
  return { S: ctx.StationStore, mem };
}

test('TXT/CSV import supports explicit Tab and Comma delimiter selection', () => {
  const { S } = loadStationStore();

  const tabTxt = [
    'Station\tX(Easting)\tY(Northing)\tZ(Reduced Level)\tNote',
    'T-01\t843100.123\t832200.456\t9.500\tTab点1',
    'T-02\t843120.000\t832210.000\t\tTab点2'
  ].join('\r\n');

  const commaTxt = [
    'Station,X(Easting),Y(Northing),Z(Reduced Level),Note',
    'C-01,843200.123,832300.456,10.250,逗号点1',
    'C-02,843220.000,832310.000,11.000,"含,逗号备注"'
  ].join('\n');

  // Explicit Tab on tabTxt -> valid
  const rTab = S.parseStationsText(tabTxt, [], 'EN', { delimiter: 'tab' });
  assert.equal(rTab.valid, true);
  assert.equal(rTab.delimCode, '\t');
  assert.equal(rTab.records.length, 2);
  assert.equal(rTab.records[0].name, 'T-01');
  assert.equal(rTab.records[0].e, 843100.123);
  assert.equal(rTab.records[1].z, null);

  // Wrong explicit delimiter (Comma on tabTxt) -> clear failure
  const rTabWrong = S.parseStationsText(tabTxt, [], 'EN', { delimiter: ',' });
  assert.equal(rTabWrong.valid, false);
  assert.match(rTabWrong.error, /逗号/);

  // Explicit Comma on commaTxt -> valid (including quoted comma inside Note)
  const rComma = S.parseStationsText(commaTxt, [], 'EN', { delimiter: ',' });
  assert.equal(rComma.valid, true);
  assert.equal(rComma.delimCode, ',');
  assert.equal(rComma.records.length, 2);
  assert.equal(rComma.records[1].note, '含,逗号备注');

  // Wrong explicit delimiter (Tab on commaTxt) -> clear failure
  const rCommaWrong = S.parseStationsText(commaTxt, [], 'EN', { delimiter: '\t' });
  assert.equal(rCommaWrong.valid, false);
  assert.match(rCommaWrong.error, /Tab/);

  // Auto mode handles both seamlessly
  assert.equal(S.parseStationsText(tabTxt, [], 'EN', { delimiter: 'auto' }).delimCode, '\t');
  assert.equal(S.parseStationsText(commaTxt, [], 'EN', { delimiter: 'auto' }).delimCode, ',');
});

test('TXT import without header respects EN and NE coordinate conventions', () => {
  const { S } = loadStationStore();
  const raw = 'P1\t100.5\t200.5\t5.0\t测试\n';

  const enRes = S.parseStationsText(raw, [], 'EN', { delimiter: '\t' });
  assert.equal(enRes.valid, true);
  assert.equal(enRes.hasHeader, false);
  assert.equal(enRes.records[0].e, 100.5);
  assert.equal(enRes.records[0].n, 200.5);

  const neRes = S.parseStationsText(raw, [], 'NE', { delimiter: '\t' });
  assert.equal(neRes.valid, true);
  assert.equal(neRes.records[0].n, 100.5);
  assert.equal(neRes.records[0].e, 200.5);
});

test('VLOOKUP station lookup supports numeric equivalence and case insensitivity', () => {
  const { S } = loadStationStore();
  const list = S.DEFAULT_STATIONS;
  assert.equal(S.findStation(list, '1').name, '1.000');
  assert.equal(S.findStation(list, 'cp-01').name, 'CP-01');
  assert.equal(S.findStation(list, 'UNKNOWN'), null);
});

test('Multi-project store migrates legacy data and supports create/switch/rename/delete', () => {
  const legacy = [{ name: 'OLD-1', e: 500, n: 600, z: 1.5, note: '旧站' }];
  const { S } = loadStationStore({ ksheet_survey_stations_v1: JSON.stringify(legacy) });

  let store = S.loadProjectStore();
  assert.equal(store.projects.length, 1);
  assert.equal(S.getActiveProject(store).stations[0].name, 'OLD-1');

  const created = S.createProject(store, '二期工地', [{ name: 'N-1', e: 10, n: 20, z: null, note: '' }]);
  assert.equal(created.ok, true);
  store = created.store;
  assert.equal(store.projects.length, 2);
  assert.equal(S.getActiveProject(store).name, '二期工地');

  const renamed = S.renameProject(store, created.project.id, '二期基坑');
  assert.equal(renamed.ok, true);
  store = renamed.store;
  assert.equal(S.getActiveProject(store).name, '二期基坑');

  const switched = S.switchProject(store, 'default');
  assert.equal(switched.ok, true);
  store = switched.store;
  assert.equal(S.getActiveProject(store).stations[0].name, 'OLD-1');

  const deleted = S.deleteProject(store, created.project.id);
  assert.equal(deleted.ok, true);
  store = deleted.store;
  assert.equal(store.projects.length, 1);

  // Cannot delete last remaining project
  const failDel = S.deleteProject(store, store.activeId);
  assert.equal(failDel.ok, false);
});

test('TXT export, history CSV export, and full JSON backup round-trip cleanly', () => {
  const { S } = loadStationStore();
  const txt = S.exportStationsTXT(S.DEFAULT_STATIONS, 'EN', 3);
  const reParsed = S.parseStationsText(txt, [], 'EN', { delimiter: 'tab' });
  assert.equal(reParsed.valid, true);
  assert.equal(reParsed.records.length, S.DEFAULT_STATIONS.length);

  const histCsv = S.exportHistoryCSV(
    [{ time: '09:30', labelA: '1.000', labelB: '2.000', a: { e: 1, n: 2, z: 3 }, b: { e: 4, n: 5, z: 6 }, hd: '4.243', brg: '45.0000', dz: '+3000 mm' }],
    'EN',
    3
  );
  assert.match(histCsv, /Stn\.A/);
  assert.match(histCsv, /1\.000/);

  const store = S.loadProjectStore();
  const json = S.exportBackupJSON(store, S.DEFAULT_SETTINGS, []);
  const restored = S.parseBackupJSON(json);
  assert.equal(restored.valid, true);
  assert.equal(restored.projectCount, 1);
  assert.equal(restored.totalStations, S.DEFAULT_STATIONS.length);
});
