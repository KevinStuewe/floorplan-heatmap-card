import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeConfig, safeId } from '../src/model.js';

const rect = (w, h, x = 0, y = 0) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

test('safeId lässt harmlose IDs unberührt und entfernt alles, was HTML/Selektoren sprengen kann', () => {
  assert.equal(safeId('wz', 'r'), 'wz');
  assert.equal(safeId('room_1:2.a-b', 'r'), 'room_1:2.a-b');
  assert.equal(safeId(42, 'r'), '42');
  const cleaned = safeId('"><img src=x onerror=alert(1)>', 'r');
  assert.match(cleaned, /^[\w:.-]+$/);
  assert.ok(!/["'<>= ]/.test(cleaned));
  assert.match(safeId('', 'r'), /^r/);
  assert.match(safeId(null, 'o'), /^o/);
  assert.match(safeId('"<>', 's'), /^s/);
  assert.ok(safeId('x'.repeat(500), 'r').length <= 64);
});

test('normalizeConfig säubert IDs von Räumen, Wänden, Öffnungen und Sensoren', () => {
  const evil = '"><img src=x onerror=alert(1)>';
  const cfg = normalizeConfig({
    floorplan: {
      rooms: [{ id: evil, name: 'A', points: rect(100, 100) }],
      walls: [{ id: evil, x1: 0, y1: 0, x2: 10, y2: 0 }],
      openings: [{ id: evil, x: 0, y: 0 }],
      sensors: [{ id: evil, x: 1, y: 1, entity: 'sensor.a' }],
    },
  });
  const ids = [
    cfg.floorplan.rooms[0].id, cfg.floorplan.walls[0].id,
    cfg.floorplan.openings[0].id, cfg.floorplan.sensors[0].id,
  ];
  for (const id of ids) assert.match(id, /^[\w:.-]+$/, `unsafe id survived: ${id}`);
});
