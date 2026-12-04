const test = require('node:test');
const assert = require('node:assert/strict');
const Freehand = require('../web/shared/freehand.js');

test('freehand closes a sampled contour and rejects degenerate strokes', () => {
  const stroke = Freehand.finishStroke([
    { x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }
  ]);
  assert.deepEqual(stroke.map(point => [point.x, point.y]), [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]]);
  assert.throws(() => Freehand.finishStroke([{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }]), /área|contorno/i);
});

test('freehand snaps only a near-start terminal return, while keeping bow-ties invalid', () => {
  const closed = Freehand.finishStroke([
    { x: 5, y: 5 }, { x: 100, y: 5 }, { x: 100, y: 80 }, { x: 5, y: 80 }, { x: 5, y: 5 }
  ]);
  assert.deepEqual(closed[0], closed.at(-1));
  assert.equal(closed.length, 5);

  const overshot = Freehand.finishStroke([
    { x: 5, y: 5 }, { x: 100, y: 5 }, { x: 100, y: 80 }, { x: 5, y: 80 }, { x: 5, y: 5 }, { x: 8, y: 7 }
  ]);
  assert.deepEqual(overshot[0], overshot.at(-1));
  assert.equal(overshot.length, 5);

  assert.throws(() => Freehand.finishStroke([
    { x: 0, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }, { x: 20, y: 0 }
  ]), /cruza/i);
});

test('freehand filters duplicate samples and bounds sampling', () => {
  const points = Array.from({ length: 600 }, (_, index) => ({ x: index, y: index % 2 }));
  assert.equal(Freehand.samplePoint(points, 500).length, 500);
});
