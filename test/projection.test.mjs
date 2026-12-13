/**
 * The 2.5D view can't be checked by eye — so this pins down the
 * properties where a projection bug would otherwise only show up as a
 * skewed image.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createProjection, projectedAspect, clampPitch, DEG } from '../src/projection.js';
import { wallGaps, wallCovers } from '../src/renderer.js';
import { normalizeConfig } from '../src/model.js';

const FLOORPLAN = normalizeConfig({
  floorplan: {
    rooms: [
      { id: 'a', name: 'A', points: [[0, 0], [400, 0], [400, 300], [0, 300]] },
      { id: 'b', name: 'B', points: [[400, 0], [700, 0], [700, 300], [400, 300]] },
    ],
    sensors: [{ id: 's', x: 200, y: 150, entity: 'sensor.a' }],
  },
}).floorplan;

const WALL_HEIGHT = 125; // 2.5 m at 50 px/m

const make = (yawDeg, pitchDeg, width = 800, height = 500) =>
  createProjection({
    floorplan: FLOORPLAN,
    yaw: yawDeg * DEG,
    pitch: pitchDeg * DEG,
    wallHeight: WALL_HEIGHT,
    width,
    height,
    padding: 10,
  });

test('the floor matrix and project() describe the same mapping', () => {
  // Both are derived independently — the matrix analytically, project()
  // directly from the formulas. If they diverged, the heatmap would be
  // offset from the walls.
  for (const [yaw, pitch] of [[0, 90], [-22, 58], [137, 33], [-95, 71]]) {
    const p = make(yaw, pitch);
    for (const [x, y] of [[0, 0], [700, 300], [355, 120], [-50, 400]]) {
      const viaProject = p.project(x, y, 0);
      const [mx, my] = p.floorPoint(x, y);
      assert.ok(
        Math.abs(viaProject.x - mx) < 1e-6 && Math.abs(viaProject.y - my) < 1e-6,
        `yaw=${yaw} pitch=${pitch} at (${x},${y}): project=(${viaProject.x.toFixed(4)}, ${viaProject.y.toFixed(4)}) vs. Matrix=(${mx.toFixed(4)}, ${my.toFixed(4)})`
      );
    }
  }
});

test('unprojectFloor exactly inverts the floor mapping', () => {
  for (const [yaw, pitch] of [[0, 90], [-22, 58], [137, 33], [60, 15]]) {
    const p = make(yaw, pitch);
    for (const [x, y] of [[0, 0], [700, 300], [355, 120]]) {
      const screen = p.project(x, y, 0);
      const back = p.unprojectFloor(screen.x, screen.y);
      assert.ok(back, 'the matrix must be invertible');
      assert.ok(
        Math.abs(back.x - x) < 1e-4 && Math.abs(back.y - y) < 1e-4,
        `yaw=${yaw} pitch=${pitch}: (${x},${y}) → (${back.x.toFixed(4)}, ${back.y.toFixed(4)})`
      );
    }
  }
});

test('at a 90° elevation angle the view stays exactly top-down', () => {
  const p = make(0, 90);
  const floor = p.project(200, 150, 0);
  const top = p.project(200, 150, WALL_HEIGHT);
  assert.ok(Math.abs(floor.y - top.y) < 1e-9, 'without tilt, height must not shift anything');

  // And the mapping is a pure scaling: equal distances stay equal.
  const dx = p.project(400, 150, 0).x - p.project(200, 150, 0).x;
  const dy = p.project(200, 300, 0).y - p.project(200, 150, 0).y;
  assert.ok(Math.abs(dx / 200 - dy / 150) < 1e-9, 'x and y must be scaled equally');
});

test('when tilted, walls rise upward in the image', () => {
  const p = make(-22, 58);
  const floor = p.project(200, 150, 0);
  const top = p.project(200, 150, WALL_HEIGHT);
  assert.ok(top.y < floor.y - 5, `the wall top must lie above the base point (${top.y.toFixed(1)} vs. ${floor.y.toFixed(1)})`);
  assert.ok(Math.abs(top.x - floor.x) < 1e-9, 'vertical edges stay vertical');
});

test('depth increases toward the viewer', () => {
  const p = make(0, 55);
  // yaw = 0: larger y is further "front", i.e. closer to the viewer,
  // and must end up lower in the image.
  const back = p.project(200, 0, 0);
  const front = p.project(200, 300, 0);
  assert.ok(p.depthOf(200, 300) > p.depthOf(200, 0), 'depth key must increase toward the front');
  assert.ok(front.y > back.y, 'closer to the viewer means lower in the image');
});

test('the whole scene fits on the stage', () => {
  const width = 800, height = 500, padding = 10;
  for (const [yaw, pitch] of [[0, 90], [-22, 58], [137, 33], [-95, 71], [45, 15]]) {
    const p = make(yaw, pitch, width, height);
    for (const room of FLOORPLAN.rooms) {
      for (const [x, y] of room.points) {
        for (const z of [0, WALL_HEIGHT]) {
          const s = p.project(x, y, z);
          assert.ok(
            s.x >= padding - 0.01 && s.x <= width - padding + 0.01 &&
            s.y >= padding - 0.01 && s.y <= height - padding + 0.01,
            `yaw=${yaw} pitch=${pitch}: (${x},${y},${z}) lands at (${s.x.toFixed(1)}, ${s.y.toFixed(1)}) outside`
          );
        }
      }
    }
  }
});

test('projectedAspect matches the area actually used', () => {
  for (const [yaw, pitch] of [[0, 90], [-22, 58], [137, 33]]) {
    const aspect = projectedAspect({
      floorplan: FLOORPLAN, yaw: yaw * DEG, pitch: pitch * DEG, wallHeight: WALL_HEIGHT,
    });
    // A stage sized to this ratio should be mostly filled by the scene.
    // It can't be exact, because the padding is an absolute pixel value
    // that can't be folded into an aspect ratio — but a grossly wrong
    // ratio would show up here as a wide empty strip.
    const height = 400, width = height * aspect;
    const p = make(yaw, pitch, width, height);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const room of FLOORPLAN.rooms) {
      for (const [x, y] of room.points) {
        for (const z of [0, WALL_HEIGHT]) {
          const s = p.project(x, y, z);
          minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
          minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y);
        }
      }
    }
    const slackX = (width - 20) - (maxX - minX);
    const slackY = (height - 20) - (maxY - minY);
    assert.ok(slackX > -0.5 && slackY > -0.5, `scene overflows the edge (yaw=${yaw})`);
    assert.ok(
      Math.min(slackX, slackY) < 0.5,
      `at least one axis must be filled exactly (yaw=${yaw}: ${slackX.toFixed(1)} / ${slackY.toFixed(1)})`
    );
    assert.ok(
      slackX / width < 0.06 && slackY / height < 0.06,
      `zu viel Leerraum (yaw=${yaw}: ${slackX.toFixed(1)} px × ${slackY.toFixed(1)} px)`
    );
  }
});

test('a 360° rotation returns to the starting point', () => {
  const a = make(30, 58).project(355, 120, 60);
  const b = make(390, 58).project(355, 120, 60);
  assert.ok(Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6);
});

test('the elevation angle is clamped to the invertible range', () => {
  assert.equal(clampPitch(0), 12);
  assert.equal(clampPitch(-40), 12);
  assert.equal(clampPitch(140), 90);
  assert.equal(clampPitch(58), 58);
});

/* --- Wall splitting ------------------------------------------------ */

const WALL = { x1: 0, y1: 0, x2: 400, y2: 0, type: 'interior' };

test('a wall without openings is a single continuous piece', () => {
  assert.deepEqual(wallGaps(WALL, []), [[0, 1]]);
  assert.deepEqual(wallCovers(WALL, []), []);
});

test('gaps and openings split the wall without leaving gaps', () => {
  const openings = [
    { id: 'o1', x: 100, y: 0, angle: 0, width: 40, type: 'door' },
    { id: 'o2', x: 300, y: 0, angle: 0, width: 60, type: 'window' },
  ];
  const gaps = wallGaps(WALL, openings);
  const covers = wallCovers(WALL, openings);

  assert.equal(covers.length, 2, 'both openings must be assigned to the wall');
  const total =
    gaps.reduce((sum, [a, b]) => sum + (b - a), 0) +
    covers.reduce((sum, c) => sum + (c.t1 - c.t0), 0);
  assert.ok(Math.abs(total - 1) < 1e-9, `pieces and openings must add up to the whole wall, were ${total}`);
});

test('a perpendicular opening does not belong to this wall', () => {
  const crosswise = [{ id: 'o', x: 200, y: 0, angle: Math.PI / 2, width: 40, type: 'door' }];
  assert.deepEqual(wallCovers(WALL, crosswise), []);
  assert.deepEqual(wallGaps(WALL, crosswise), [[0, 1]]);
});

test('an opening away from the wall is not assigned to it', () => {
  const distant = [{ id: 'o', x: 200, y: 90, angle: 0, width: 40, type: 'door' }];
  assert.deepEqual(wallCovers(WALL, distant, 8), []);
});
