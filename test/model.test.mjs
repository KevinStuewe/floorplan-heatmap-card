/**
 * Checks the dimension derivations for rooms — the basis for entering
 * dimensions in the floor plan editor.
 *
 *   node --test test/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeConfig,
  roomAreaSqm,
  roomSizeMeters,
  resizeRoomPoints,
} from '../src/model.js';

const PPM = 50;
const rect = (w, h, x = 0, y = 0) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const close = (actual, expected, eps = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < eps, `${actual} ≉ ${expected}`);

test('roomSizeMeters returns the outer dimensions in meters', () => {
  const size = roomSizeMeters({ points: rect(150, 200, 20, 40) }, PPM);
  close(size.width, 3);
  close(size.height, 4);
});

test('roomSizeMeters measures the bounding box for non-rectangular rooms too', () => {
  // L shape within 200 × 100 px.
  const size = roomSizeMeters({ points: [[0, 0], [200, 0], [200, 50], [100, 50], [100, 100], [0, 100]] }, PPM);
  close(size.width, 4);
  close(size.height, 2);
});

test('resizeRoomPoints sets exact dimensions and keeps the top-left corner fixed', () => {
  const room = { points: rect(150, 200, 20, 40) };
  room.points = resizeRoomPoints(room.points, 5 * PPM, 2.5 * PPM);

  assert.deepEqual(room.points[0], [20, 40]);
  const size = roomSizeMeters(room, PPM);
  close(size.width, 5);
  close(size.height, 2.5);
  close(roomAreaSqm(room, PPM), 12.5, 1e-9);
});

test('resizeRoomPoints scales a polygon proportionally', () => {
  const points = [[0, 0], [200, 0], [200, 50], [100, 50], [100, 100], [0, 100]];
  const scaled = resizeRoomPoints(points, 400, 200);

  assert.deepEqual(scaled, [[0, 0], [400, 0], [400, 100], [200, 100], [200, 200], [0, 200]]);
});

test('resizeRoomPoints leaves an axis untouched when it has no extent or no target size', () => {
  // Degenerate: all points on a horizontal line — height stays 0.
  const flat = resizeRoomPoints([[0, 10], [100, 10], [50, 10]], 200, 300);
  assert.deepEqual(flat, [[0, 10], [200, 10], [100, 10]]);

  // No (or invalid) target size for Y ⇒ only X is scaled.
  const onlyX = resizeRoomPoints(rect(100, 100), 300, 0);
  assert.deepEqual(onlyX, [[0, 0], [300, 0], [300, 100], [0, 100]]);
});

test('timeline settings have backwards-compatible defaults', () => {
  const config = normalizeConfig({});

  assert.equal(config.show_timeline, false);
  assert.equal(config.history_hours, 24);
  assert.equal(config.history_step_minutes, 15);
});

test('timeline settings are normalized to safe limits', () => {
  const config = normalizeConfig({
    show_timeline: true,
    history_hours: 999,
    history_step_minutes: 0,
  });

  assert.equal(config.show_timeline, true);
  assert.equal(config.history_hours, 168);
  assert.equal(config.history_step_minutes, 15);

  const minimums = normalizeConfig({
    history_hours: -5,
    history_step_minutes: -10,
  });

  assert.equal(minimums.history_hours, 1);
  assert.equal(minimums.history_step_minutes, 1);
});
test('allow_rotation is on by default and only an explicit false turns it off', () => {
  assert.equal(normalizeConfig({}).allow_rotation, true);
  assert.equal(normalizeConfig({ allow_rotation: true }).allow_rotation, true);
  assert.equal(normalizeConfig({ allow_rotation: false }).allow_rotation, false);
  // Garbage in the YAML must not suddenly lock an existing card.
  assert.equal(normalizeConfig({ allow_rotation: null }).allow_rotation, true);
  assert.equal(normalizeConfig({ allow_rotation: 0 }).allow_rotation, true);
});
