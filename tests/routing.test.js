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
