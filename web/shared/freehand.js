(function exposeFreehand(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.Freehand = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createFreehand() {
  const MAX_POINTS = 500;
  const MIN_AREA = 16;
  const TERMINAL_SNAP_DISTANCE = 12;
  const MAX_TERMINAL_SAMPLES = 3;

  function samplePoint(points, limit = MAX_POINTS) {
    return points.slice(0, Math.min(MAX_POINTS, limit));
  }
  function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function normalizeTerminal(ring) {
    let removed = 0;
    while (ring.length > 3 && removed < MAX_TERMINAL_SAMPLES && distance(ring[ring.length - 1], ring[0]) <= TERMINAL_SNAP_DISTANCE) {
      ring.pop();
      removed += 1;
    }
    return ring;
  }
  function cross(a, b, c) { return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); }
  function between(a, b, c) { return Math.min(a.x, b.x) <= c.x && c.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= c.y && c.y <= Math.max(a.y, b.y); }
  function intersects(a, b, c, d) {
    const ab = cross(a, b, c), ab2 = cross(a, b, d), cd = cross(c, d, a), cd2 = cross(c, d, b);
    if (ab === 0 && between(a, b, c)) return true;
    if (ab2 === 0 && between(a, b, d)) return true;
    if (cd === 0 && between(c, d, a)) return true;
    if (cd2 === 0 && between(c, d, b)) return true;
    return (ab > 0) !== (ab2 > 0) && (cd > 0) !== (cd2 > 0);
  }
  function selfCrosses(ring) {
    for (let i = 0; i < ring.length - 1; i += 1) {
      for (let j = i + 1; j < ring.length - 1; j += 1) {
        if (j === i + 1 || (i === 0 && j === ring.length - 2)) continue;
        if (intersects(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true;
      }
    }
    return false;
  }
  function finishStroke(points) {
    const ring = normalizeTerminal(samplePoint(points).filter(point => Number.isFinite(point.x) && Number.isFinite(point.y)).filter((point, index, values) => index === 0 || distance(point, values[index - 1]) > 0));
    if (ring.length < 3) throw new Error('El contorno necesita al menos tres puntos.');
    const closed = [...ring, { ...ring[0] }];
    let area = 0;
    for (let i = 0; i < ring.length; i += 1) area += ring[i].x * ring[(i + 1) % ring.length].y - ring[(i + 1) % ring.length].x * ring[i].y;
    if (selfCrosses(closed)) throw new Error('El contorno se cruza consigo mismo; volvé a dibujarlo.');
    if (Math.abs(area) / 2 < MIN_AREA) throw new Error('El contorno no encierra un área suficiente.');
    return closed;
  }
  return { MAX_POINTS, samplePoint, finishStroke };
});
