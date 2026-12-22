'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadSurveyMath() {
  const ctx = {};
  ctx.window = ctx;
  ctx.globalThis = ctx;
  const code = fs.readFileSync(path.join(__dirname, '..', 'js', 'math.js'), 'utf8');
  vm.runInNewContext(code, ctx);
  return ctx.SurveyMath;
}

const M = loadSurveyMath();

test('NE->OS inverse calculation matches README example', () => {
  const r = M.calcNEtoOS(
    { e: 843167.058, n: 832276.672, z: 8.36 },
    { e: 843142.897, n: 832272.965, z: 7.86 }
  );
  assert.equal(r.valid, true);
  assert.equal(r.samePoint, false);
  assert.equal(r.hd.toFixed(3), '24.444');
  assert.equal(M.formatDMS(r.bearingDeg, 1), '261°16′37.9″');
  assert.equal(Math.round(r.dZmm), -500);
  assert.equal(M.formatHeightDiffMM(r.dZmm).arrow, '↓↓↓');
});

test('DMS and packed DD.MMSS carry-over at 60 seconds and 360 degrees', () => {
  assert.equal(M.formatDMS(359.999999, 1), '0°00′00.0″');
  assert.equal(M.formatPackedDMS(359.999999, 0), '0.0000');
  assert.equal(M.formatDMS(131 + 53 / 60 + 59.96 / 3600, 1), '131°54′00.0″');
  assert.equal(M.formatPackedDMS(131 + 53 / 60 + 45 / 3600, 0), '131.5345');
  assert.ok(Math.abs(M.parseAngle('131.5345', 'packed') - (131 + 53 / 60 + 45 / 3600)) < 1e-9);
});

test('OS->NE forward calculation round-trips inverse calculation', () => {
  const a = { e: 843167.058, n: 832276.672, z: 8.36 };
  const b = { e: 843142.897, n: 832272.965, z: 7.86 };
  const inv = M.calcNEtoOS(a, b);
  const fwd = M.calcOStoNE(a, inv.bearingDeg, inv.hd, inv.dZ);
  assert.equal(fwd.valid, true);
  assert.ok(Math.abs(fwd.target.e - b.e) < 1e-6);
  assert.ok(Math.abs(fwd.target.n - b.n) < 1e-6);
  assert.ok(Math.abs(fwd.target.z - b.z) < 1e-6);
});

test('Line offset follows Left-negative / Right-positive convention', () => {
  const a = { e: 0, n: 0, z: 10 };
  const b = { e: 0, n: 100, z: 12 }; // Heading North
  const rightPt = { e: 5, n: 40, z: 11 };
  const leftPt = { e: -3, n: 40, z: 10.5 };

  const rRight = M.calcLineOffset(a, b, rightPt);
  assert.equal(rRight.valid, true);
  assert.ok(Math.abs(rRight.chainage - 40) < 1e-6);
  assert.ok(Math.abs(rRight.offset - 5) < 1e-6);
  assert.equal(rRight.side, 'right');

  const rLeft = M.calcLineOffset(a, b, leftPt);
  assert.equal(rLeft.valid, true);
  assert.ok(Math.abs(rLeft.offset + 3) < 1e-6);
  assert.equal(rLeft.side, 'left');
});

test('Circular arc offset handles right-turn and left-turn curves accurately', () => {
  // Semicircle from A(0, 0) to B(0, 200) with R = 100
  // Right turn: center at (100, 0) -> wait: A(0,0) -> B(0,200) midpoint is (0,100), right normal is (+1,0), h=0 -> center=(0,100)
  // Better: quarter circle A(0,0) -> B(100,100), chord=100*sqrt(2), R=100
  // For Right turn (CW), center is at (100, 0):
  // A(0,0) is West of center (az=270°), B(100,100) is North of center (az=0°), central angle = 90°, arcLen = 50*pi
  const a = { e: 0, n: 0, z: 10 };
  const b = { e: 100, n: 100, z: 20 };

  // Point on arc midpoint: 45° clockwise from A -> az from center = 315° (NW)
  const d45 = 100 / Math.SQRT2;
  const pOnArc = { e: 100 - d45, n: d45, z: 15 };
  const rOn = M.calcArcOffset(a, b, 100, 'R', pOnArc);
  assert.equal(rOn.valid, true);
  assert.ok(Math.abs(rOn.center.e - 100) < 1e-6);
  assert.ok(Math.abs(rOn.center.n - 0) < 1e-6);
  assert.ok(Math.abs(rOn.centralAngleDeg - 90) < 1e-6);
  assert.ok(Math.abs(rOn.arcLen - Math.PI * 50) < 1e-6);
  assert.ok(Math.abs(rOn.chainage - Math.PI * 25) < 1e-6);
  assert.ok(Math.abs(rOn.offset) < 1e-6);
  assert.equal(rOn.side, 'on');
  assert.ok(Math.abs(rOn.tangentBearing - 45) < 1e-6);
  assert.ok(Math.abs(rOn.dZvsDesign) < 1e-6);

  // Point 2m inside right-turn curve (closer to center) -> positive (right) offset
  const pInside = { e: 100 - (98 / Math.SQRT2), n: 98 / Math.SQRT2, z: 15 };
  const rIn = M.calcArcOffset(a, b, 100, 'R', pInside);
  assert.ok(Math.abs(rIn.offset - 2) < 1e-6);
  assert.equal(rIn.side, 'right');

  // Point 3m outside right-turn curve -> negative (left) offset
  const pOutside = { e: 100 - (103 / Math.SQRT2), n: 103 / Math.SQRT2, z: 15 };
  const rOut = M.calcArcOffset(a, b, 100, 'R', pOutside);
  assert.ok(Math.abs(rOut.offset + 3) < 1e-6);
  assert.equal(rOut.side, 'left');

  // Chord larger than 2R returns clear error
  const rErr = M.calcArcOffset(a, b, 50, 'R', pOnArc);
  assert.equal(rErr.valid, false);
});

test('Distance-distance resection returns accurate left and right solutions', () => {
  const a = { e: 0, n: 0 };
  const b = { e: 0, n: 100 }; // Baseline North, length 100
  // P at (60, 50) has distA = hypot(60, 50), distB = hypot(60, 50)
  const dist = Math.hypot(60, 50);
  const res = M.calcResectionDist(a, b, dist, dist);
  assert.equal(res.valid, true);
  assert.equal(res.weakGeometry, false);
  assert.ok(Math.abs(res.right.point.e - 60) < 1e-6);
  assert.ok(Math.abs(res.right.point.n - 50) < 1e-6);
  assert.ok(Math.abs(res.left.point.e + 60) < 1e-6);
  assert.ok(Math.abs(res.left.point.n - 50) < 1e-6);

  // Impossible triangle distances rejected
  const bad = M.calcResectionDist(a, b, 10, 10);
  assert.equal(bad.valid, false);
});

test('Polygon area and line intersection calculations', () => {
  const sq = [
    { e: 0, n: 0 },
    { e: 10, n: 0 },
    { e: 10, n: 20 },
    { e: 0, n: 20 }
  ];
  const area = M.calcPolygonArea(sq);
  assert.equal(area.valid, true);
  assert.ok(Math.abs(area.areaSqm - 200) < 1e-6);
  assert.ok(Math.abs(area.perimeter - 60) < 1e-6);

  const inter = M.calcLineIntersection(
    { e: 0, n: 0 },
    { e: 10, n: 10 },
    { e: 0, n: 10 },
    { e: 10, n: 0 }
  );
  assert.equal(inter.valid, true);
  assert.ok(Math.abs(inter.point.e - 5) < 1e-6);
  assert.ok(Math.abs(inter.point.n - 5) < 1e-6);
});
