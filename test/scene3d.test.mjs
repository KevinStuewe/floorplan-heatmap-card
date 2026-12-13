/**
 * Checks the 2.5D geometry without a browser: what is left of a wall
 * when a door, a window or a passage sits in it.
 *
 * renderScene also gets a mock context — it at least catches typos and
 * wrong calls in the drawing path, which could not be exercised
 * anywhere else.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { wallSolids, renderScene, GEOMETRY } from '../src/scene3d.js';
import { createProjection, DEG } from '../src/projection.js';
import { normalizeConfig } from '../src/model.js';
import { HeatField } from '../src/solver.js';

const PX_PER_M = 50;
const WALL_H = 2.5;
const HEIGHT_PX = WALL_H * PX_PER_M;

function plan(openings = []) {
  return normalizeConfig({
    px_per_meter: PX_PER_M,
    cell_size: 10,
    floorplan: {
      rooms: [
        { id: 'l', name: 'Left', points: [[0, 0], [300, 0], [300, 400], [0, 400]] },
        { id: 'r', name: 'Right', points: [[300, 0], [600, 0], [600, 400], [300, 400]] },
      ],
      openings,
      sensors: [
        { id: 'a', x: 100, y: 200, entity: 'sensor.a' },
        { id: 'b', x: 500, y: 200, entity: 'sensor.b' },
      ],
    },
  }).floorplan;
}

const solids = (openings) => wallSolids(plan(openings), { pxPerMeter: PX_PER_M, wallHeight: WALL_H });

/** The solids that sit on the dividing wall at x = 300. */
const onDivider = (list) => list.filter((s) => Math.round(s.x1) === 300 && Math.round(s.x2) === 300);

/** Is there anything on the dividing wall at position y and this height? */
function solidAt(list, y, z) {
  return onDivider(list).some((s) => {
    const lo = Math.min(s.y1, s.y2), hi = Math.max(s.y1, s.y2);
    return !s.glass && y >= lo - 0.01 && y <= hi + 0.01 && z >= s.z0 - 0.01 && z <= s.z1 + 0.01;
  });
}

const doorAt = (type) => [{ id: 'o', x: 300, y: 200, angle: Math.PI / 2, width: 90, type }];

test('a wall without openings is one continuous full-height box', () => {
  const divider = onDivider(solids([]));
  assert.equal(divider.length, 1);
  assert.equal(divider[0].z0, 0);
  assert.ok(Math.abs(divider[0].z1 - HEIGHT_PX) < 1e-9);
});

test('a passage removes the wall there completely', () => {
  const list = solids(doorAt('passage'));
  assert.ok(!solidAt(list, 200, 10), 'the opening must be clear at the bottom');
  assert.ok(!solidAt(list, 200, HEIGHT_PX - 10), 'and at the top too — a passage goes up to the ceiling');
  assert.ok(solidAt(list, 40, 10), 'the wall continues next to the opening');
  assert.ok(solidAt(list, 360, 10), 'on the other side as well');
});

test('a door leaves only the lintel above it', () => {
  const list = solids(doorAt('door'));
  const doorTop = GEOMETRY.doorHeight * PX_PER_M;
  assert.ok(!solidAt(list, 200, doorTop - 10), 'the wall is open below door height');
  assert.ok(solidAt(list, 200, doorTop + 10), 'the lintel sits above');
  assert.ok(solidAt(list, 40, 10), 'the wall remains next to the door');
});

test('a window gets a sill, a lintel and a pane in between', () => {
  const list = solids(doorAt('window'));
  const sill = GEOMETRY.windowSill * PX_PER_M;
  const head = GEOMETRY.windowHead * PX_PER_M;

  assert.ok(solidAt(list, 200, sill / 2), 'the sill stands below the window');
  assert.ok(!solidAt(list, 200, (sill + head) / 2), 'the wall is open at window height');
  assert.ok(solidAt(list, 200, head + 5), 'the lintel sits above it');

  const panes = onDivider(list).filter((s) => s.glass);
  assert.equal(panes.length, 1, 'exactly one pane');
  assert.ok(Math.abs(panes[0].z0 - sill) < 1e-9 && Math.abs(panes[0].z1 - head) < 1e-9);
});

test('exterior walls are thicker than interior walls', () => {
  const list = solids([]);
  const inner = onDivider(list)[0];
  const outer = list.find((s) => s.exterior);
  assert.ok(outer, 'the outer edges must be recognized as such');
  assert.ok(outer.halfT > inner.halfT, `exterior ${outer.halfT} must be thicker than interior ${inner.halfT}`);
});

test('wall height carries through to the wall geometry', () => {
  const low = wallSolids(plan([]), { pxPerMeter: PX_PER_M, wallHeight: 2.0 });
  assert.ok(Math.abs(onDivider(low)[0].z1 - 100) < 1e-9);
});

/* --- Smoke test of the drawing path -------------------------------- */

/** Mock drawing context: only counts what was called. */
function mockContext() {
  const counts = {};
  const record = (name) => (...args) => { counts[name] = (counts[name] || 0) + 1; return args; };
  const ctx = {
    counts,
    canvas: { ownerDocument: { createElement: () => ({ getContext: () => ctx }) } },
  };
  for (const name of [
    'save', 'restore', 'transform', 'setTransform', 'clip', 'drawImage', 'beginPath',
    'moveTo', 'lineTo', 'closePath', 'fill', 'stroke', 'ellipse', 'arc',
    'fillText', 'strokeText', 'clearRect', 'putImageData',
  ]) ctx[name] = record(name);
  return ctx;
}

function scene(openings, overrides = {}) {
  const floorplan = plan(openings);
  const config = normalizeConfig({ px_per_meter: PX_PER_M, cell_size: 10, floorplan });
  const field = new HeatField(floorplan, {
    cellSize: 10, pxPerMeter: PX_PER_M,
    sensorRadius: config.sensor_radius, transmittance: config.transmittance,
  });
  field.solve([24, 18]);

  const projection = createProjection({
    floorplan, yaw: -22 * DEG, pitch: 58 * DEG,
    wallHeight: HEIGHT_PX, width: 800, height: 500, padding: 10,
  });

  const ctx = mockContext();
  const result = renderScene(ctx, {
    floorplan,
    field,
    isotherms: [{ level: 21, segments: [[10, 10, 20, 20]] }],
    projection,
    buffer: { width: field.cols, height: field.rows },
    clipPath: null,
    opacity: 0.85,
    pxPerMeter: PX_PER_M,
    wallHeight: WALL_H,
    showWalls: true,
    showRoomLabels: true,
    colors: {
      wallExterior: [150, 160, 176], wallInterior: [186, 194, 206],
      glass: 'rgba(0,0,0,.2)', glassEdge: '#fff', isotherm: '#fff',
      label: '#fff', labelHalo: '#000', stem: '#fff',
    },
    ...overrides,
  });
  return { ctx, result, projection, floorplan };
}

test('renderScene runs and draws floor, walls and labels', () => {
  const { ctx, result } = scene([]);
  assert.equal(ctx.counts.drawImage, 1, 'the heatmap is laid onto the floor exactly once');
  assert.equal(ctx.counts.transform, 1, 'and the floor matrix is set exactly once for it');
  assert.ok(ctx.counts.fill > 10, 'the wall faces must be filled');
  assert.equal(ctx.counts.fillText, 2, 'one room name per room');
  assert.equal(result.sensors.length, 2);
});

test('returned sensor points sit at measurement height above their base point', () => {
  const { result, projection, floorplan } = scene([]);
  floorplan.sensors.forEach((s, i) => {
    const expected = projection.project(s.x, s.y, GEOMETRY.sensorHeight * PX_PER_M);
    assert.ok(Math.abs(result.sensors[i].x - expected.x) < 1e-9);
    assert.ok(Math.abs(result.sensors[i].y - expected.y) < 1e-9);
    assert.ok(result.sensors[i].y < result.sensors[i].floorY, 'the chip sits above the floor point');
  });
});

test('without walls, much less is drawn', () => {
  const withWalls = scene([]).ctx.counts.fill;
  const without = scene([], { showWalls: false }).ctx.counts.fill || 0;
  assert.ok(without < withWalls, `${without} must be less than ${withWalls}`);
});

test('a window adds glass faces', () => {
  const plain = scene([]).ctx.counts.fill;
  const glazed = scene(doorAt('window')).ctx.counts.fill;
  assert.ok(glazed > plain, `with window ${glazed} vs. without ${plain}`);
});
