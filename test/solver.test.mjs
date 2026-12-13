/**
 * Checks the card's core promise: walls damp, openings let heat
 * through — measurably, not just visually.
 *
 *   node --test test/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { HeatField } from '../src/solver.js';
import { normalizeConfig, buildWalls } from '../src/model.js';
import { computeIsotherms } from '../src/isotherms.js';

/**
 * Two equally sized rooms side by side, sharing a wall at x = 300.
 * A 24 °C sensor on the left, an 18 °C sensor on the right.
 *
 *   0        300        600
 *   ┌─────────┬─────────┐  0
 *   │  24 °C  │  18 °C  │
 *   └─────────┴─────────┘  400
 */
function twoRooms(openings = []) {
  return normalizeConfig({
    cell_size: 8,
    px_per_meter: 50,
    floorplan: {
      rooms: [
        { id: 'left', name: 'Left', points: [[0, 0], [300, 0], [300, 400], [0, 400]] },
        { id: 'right', name: 'Right', points: [[300, 0], [600, 0], [600, 400], [300, 400]] },
      ],
      walls: [],
      openings,
      sensors: [
        { id: 's1', x: 100, y: 200, entity: 'sensor.a', name: 'Left' },
        { id: 's2', x: 500, y: 200, entity: 'sensor.b', name: 'Right' },
      ],
    },
  });
}

function fieldFor(config) {
  const field = new HeatField(config.floorplan, {
    cellSize: config.cell_size,
    pxPerMeter: config.px_per_meter,
    sensorRadius: config.sensor_radius,
    transmittance: config.transmittance,
  });
  assert.equal(field.solve([24, 18]), true, 'field should be solvable');
  return field;
}

test('room edges are automatically classified as interior or exterior walls', () => {
  const walls = buildWalls(twoRooms().floorplan);
  const shared = walls.filter(
    (w) => Math.round(w.x1) === 300 && Math.round(w.x2) === 300
  );
  assert.ok(shared.length >= 1, 'the shared wall at x=300 must exist');
  assert.ok(
    shared.every((w) => w.type === 'interior'),
    'a wall between two rooms is an interior wall'
  );

  const outer = walls.find((w) => Math.round(w.y1) === 0 && Math.round(w.y2) === 0 && w.x1 < 300);
  assert.equal(outer.type, 'exterior', 'the top edge borders nothing → exterior wall');
});

test('coincident room edges are not counted twice', () => {
  const walls = buildWalls(twoRooms().floorplan);
  const shared = walls.filter((w) => Math.round(w.x1) === 300 && Math.round(w.x2) === 300);
  assert.equal(shared.length, 1, 'the shared wall must appear only once in the list');
});

test('a closed interior wall keeps the rooms close to their sensors', () => {
  const field = fieldFor(twoRooms());
  // Measured directly left and right of the dividing wall.
  const left = field.sample(280, 200);
  const right = field.sample(320, 200);

  assert.ok(left > 23.0, `left of the wall should stay warm, was ${left.toFixed(2)}`);
  assert.ok(right < 19.0, `right of the wall should stay cool, was ${right.toFixed(2)}`);
  assert.ok(left - right > 3.5, `there must be a clear jump across the wall, was ${(left - right).toFixed(2)}`);
});

test('an open passage noticeably couples the rooms', () => {
  const closed = fieldFor(twoRooms());
  const open = fieldFor(
    twoRooms([{ id: 'o1', x: 300, y: 200, angle: Math.PI / 2, width: 90, type: 'passage' }])
  );

  const jumpClosed = closed.sample(280, 200) - closed.sample(320, 200);
  const jumpOpen = open.sample(280, 200) - open.sample(320, 200);

  assert.ok(
    jumpOpen < jumpClosed * 0.5,
    `the passage must at least halve the jump: to ${jumpOpen.toFixed(2)} instead of ${jumpClosed.toFixed(2)}`
  );
});

test('a door lies between an open passage and a closed wall', () => {
  const at = (type) =>
    fieldFor(twoRooms([{ id: 'o1', x: 300, y: 200, angle: Math.PI / 2, width: 90, type }]));
  const jump = (f) => f.sample(280, 200) - f.sample(320, 200);

  const passage = jump(at('passage'));
  const door = jump(at('door'));
  const closed = jump(fieldFor(twoRooms()));

  assert.ok(passage < door, `passage must be more permeable than door (${passage.toFixed(2)} < ${door.toFixed(2)})`);
  assert.ok(door < closed, `door must be more permeable than a solid wall (${door.toFixed(2)} < ${closed.toFixed(2)})`);
});

test('an opening takes effect even when it sits on only one of the two room edges', () => {
  // Both rooms have their own polygon edge at x=300. Because openings
  // are standalone geometry, a single door has to open both.
  const field = fieldFor(
    twoRooms([{ id: 'o1', x: 300, y: 200, angle: Math.PI / 2, width: 90, type: 'passage' }])
  );
  const jump = field.sample(280, 200) - field.sample(320, 200);
  assert.ok(jump < 1.5, `hardly any jump may remain through the passage, was ${jump.toFixed(2)}`);
});

test('the field stays between the sensor values — no overshoot or undershoot', () => {
  const field = fieldFor(twoRooms());
  for (let i = 0; i < field.n; i++) {
    if (!field.inside[i] || !field.reach[i]) continue;
    assert.ok(
      field.T[i] >= 18 - 1e-3 && field.T[i] <= 24 + 1e-3,
      `cell ${i} at ${field.T[i].toFixed(3)} lies outside [18, 24]`
    );
  }
});

test('the field equals the sensor value at the sensor', () => {
  const field = fieldFor(twoRooms());
  assert.ok(Math.abs(field.sample(100, 200) - 24) < 0.05);
  assert.ok(Math.abs(field.sample(500, 200) - 18) < 0.05);
});

test('areas outside the rooms yield no value', () => {
  const field = fieldFor(twoRooms());
  assert.ok(Number.isNaN(field.sample(-100, 200)), 'outside to the left');
  assert.ok(Number.isNaN(field.sample(300, 600)), 'below');
});

test('a single sensor fills the area with its value', () => {
  const config = normalizeConfig({
    cell_size: 8,
    floorplan: {
      rooms: [{ id: 'r', name: 'Room', points: [[0, 0], [200, 0], [200, 200], [0, 200]] }],
      sensors: [{ id: 's', x: 100, y: 100, entity: 'sensor.a' }],
    },
  });
  const field = new HeatField(config.floorplan, {
    cellSize: config.cell_size,
    transmittance: config.transmittance,
    pxPerMeter: config.px_per_meter,
    sensorRadius: config.sensor_radius,
  });
  assert.equal(field.solve([21.5]), true);
  assert.ok(Math.abs(field.sample(20, 20) - 21.5) < 0.01, 'in the corner too');
});

test('without usable readings there is no field', () => {
  const config = twoRooms();
  const field = new HeatField(config.floorplan, {
    cellSize: config.cell_size,
    transmittance: config.transmittance,
    pxPerMeter: config.px_per_meter,
    sensorRadius: config.sensor_radius,
  });
  assert.equal(field.solve([NaN, NaN]), false);
  assert.equal(field.T, null);
});

test('a room without a sensor behind a sealed wall stays unreachable', () => {
  const config = normalizeConfig({
    cell_size: 8,
    transmittance: { exterior: 0, interior: 0, door: 0, window: 0, passage: 1 },
    floorplan: {
      rooms: [
        { id: 'a', name: 'A', points: [[0, 0], [200, 0], [200, 200], [0, 200]] },
        { id: 'b', name: 'B', points: [[400, 0], [600, 0], [600, 200], [400, 200]] },
      ],
      sensors: [{ id: 's', x: 100, y: 100, entity: 'sensor.a' }],
    },
  });
  const field = new HeatField(config.floorplan, {
    cellSize: config.cell_size,
    transmittance: config.transmittance,
    pxPerMeter: config.px_per_meter,
    sensorRadius: config.sensor_radius,
  });
  assert.equal(field.solve([22]), true);
  assert.ok(Number.isNaN(field.sample(500, 100)), 'room B must not get an invented value');
});

test('a warm restart gives the same result as a cold run', () => {
  const config = twoRooms();
  const field = fieldFor(config);
  const cold = field.sample(320, 200);

  field.solve([24, 18]); // second run, this time warm-started
  const warm = field.sample(320, 200);
  assert.ok(Math.abs(cold - warm) < 0.02, `warm ${warm.toFixed(3)} vs. kalt ${cold.toFixed(3)}`);
});

test('the wall effect does not depend on grid resolution', () => {
  // Without the conversion "wall = so many meters of air", a wall would
  // get relatively weaker on a finer grid, because the air in front of it
  // consists of more cells while the wall is always just one edge.
  const jumps = [4, 6, 8, 12, 16].map((cell) => {
    const config = twoRooms();
    config.cell_size = cell;
    const field = fieldFor(config);
    return field.sample(280, 200) - field.sample(320, 200);
  });

  const min = Math.min(...jumps), max = Math.max(...jumps);
  assert.ok(
    max - min < 0.5,
    `the jump at the wall should barely vary across resolutions, was ${jumps.map((j) => j.toFixed(2)).join(' / ')}`
  );
});

test('a wall on a line of cell centers does not damp twice', () => {
  // With cell_size 8, the dividing wall at x = 300 falls exactly on a
  // line of cell centers. If both adjacent grid edges picked up the wall,
  // the insulation there would suddenly be twice as strong.
  const aligned = twoRooms();
  aligned.cell_size = 8;
  const offset = twoRooms();
  offset.cell_size = 7;

  const jump = (config) => {
    const field = fieldFor(config);
    return field.sample(280, 200) - field.sample(320, 200);
  };
  assert.ok(
    Math.abs(jump(aligned) - jump(offset)) < 0.3,
    'incidental grid alignment must not shift the result'
  );
});

test('isotherms lie within the value range of the field', () => {
  const field = fieldFor(twoRooms());
  const bands = computeIsotherms(field, 0.5);
  assert.ok(bands.length > 3, `es sollten mehrere Isothermen entstehen, waren ${bands.length}`);
  for (const band of bands) {
    assert.ok(band.level >= field.stats.min - 0.5 && band.level <= field.stats.max + 0.5);
    assert.ok(band.segments.length > 0);
  }
});
