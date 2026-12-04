const test = require('node:test');
const assert = require('node:assert/strict');
const Routing = require('../web/shared/routing.js');

const paths = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { osm_id: '1' }, geometry: { type: 'LineString', coordinates: [[-63.000, -17.000], [-63.001, -17.000], [-63.002, -17.000]] } },
    { type: 'Feature', properties: { osm_id: '2' }, geometry: { type: 'LineString', coordinates: [[-63.001, -17.000], [-63.001, -17.001]] } },
    { type: 'Feature', properties: { osm_id: '3' }, geometry: { type: 'LineString', coordinates: [[-63.001, -17.001], [-63.002, -17.000]] } },
    { type: 'Feature', properties: { osm_id: '4' }, geometry: { type: 'LineString', coordinates: [[-63.01, -17.01], [-63.011, -17.01]] } }
  ]
};

test('finds a shortest connected walking route and includes selected endpoints', () => {
  const route = Routing.routeBetween(paths, [-63.000, -17.000], [-63.002, -17.000]);
  assert.deepEqual(route.coordinates[0], [-63.000, -17.000]);
  assert.deepEqual(route.coordinates.at(-1), [-63.002, -17.000]);
  assert.ok(route.distanceMeters > 0);
  assert.ok(route.coordinates.length >= 3);
});

test('rejects routes when start and destination are in disconnected path components', () => {
  assert.throws(() => Routing.routeBetween(paths, [-63.000, -17.000], [-63.01, -17.01]), /no connected path/i);
});

test('rejects a start or destination too far from mapped pedestrian paths', () => {
  assert.throws(() => Routing.routeBetween(paths, [-62.9, -17.0], [-63.002, -17.000], { maxSnapDistanceMeters: 50 }), /too far from mapped paths/i);
});

test('uses the surveyed parking entrance instead of routing to the polygon center', () => {
  const parking = { type: 'Feature', properties: { category: 'parking', entrance_coordinates: [-63.003, -17.004] }, geometry: { type: 'Polygon', coordinates: [[[-63.0, -17.0], [-63.01, -17.0], [-63.01, -17.01], [-63.0, -17.01], [-63.0, -17.0]]] } };
  assert.deepEqual(Routing.representativeCoordinate(parking), [-63.003, -17.004]);
});

test('ignores non-line and malformed GeoJSON features', () => {
  const mixed = { type: 'FeatureCollection', features: [...paths.features,
    { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [-63.0, -17.0] } }
  ] };
  const graph = Routing.buildGraph(mixed);
  assert.ok(graph.nodes.size >= 4);
});

test('snaps to a connected network node instead of an isolated nearer stub', () => {
  const network = { type: 'FeatureCollection', features: [
    // Isolated stub right next to the start point
    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[-63.0000, -17.0000], [-63.0001, -17.0000]] } },
    // Connected network a bit farther away (about 55 m) that reaches the destination
    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[-63.0000, -17.0005], [-63.0030, -17.0005]] } }
  ] };
  const route = Routing.routeBetween(network, [-63.00002, -17.00001], [-63.0030, -17.0005], { maxSnapDistanceMeters: 150 });
  assert.ok(route.distanceMeters > 0);
  assert.ok(route.coordinates.some(([lng, lat]) => lng === -63.0030 && lat === -17.0005));
});

test('prefers nearby pathways and avoids snapping across building footprints', () => {
  const network = { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[-63.0000, -17.0000], [-63.0000, -17.0010], [-63.0012, -17.0010]] } }
  ] };
  const buildingObstacle = {
    type: 'Feature',
    properties: { name: 'Edificio Central' },
    geometry: { type: 'Polygon', coordinates: [[[-63.0008, -17.0003], [-63.0004, -17.0003], [-63.0004, -17.0007], [-63.0008, -17.0007], [-63.0008, -17.0003]]] }
  };
  const route = Routing.routeBetween(network, [-63.00005, -17.00005], [-63.0012, -17.0010], {
    maxSnapDistanceMeters: 200,
    buildings: [buildingObstacle]
  });
  assert.ok(route.snappedStartMeters < 20);
  assert.ok(route.coordinates.some(([lng, lat]) => lng === -63.0000 && lat === -17.0010));
});
