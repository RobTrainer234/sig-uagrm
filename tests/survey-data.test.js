const test = require('node:test');
const assert = require('node:assert/strict');
const SurveyData = require('../web/shared/survey-data.js');

const options = { idFactory: () => 'survey-1', dateFactory: () => '2026-10-01' };

test('creates a bathroom point with human-readable attributes and survey provenance', () => {
  const feature = SurveyData.createFacility({
    category: 'bathroom', name: 'Baño módulo 201', site: 'UV-13',
    accessibility: 'unknown', notes: 'Acceso por la entrada norte',
    geometry: { type: 'Point', coordinates: [-63.19, -17.77] }
  }, options);
  assert.equal(feature.geometry.type, 'Point');
  assert.deepEqual(feature.geometry.coordinates, [-63.19, -17.77]);
  assert.equal(feature.properties.category, 'bathroom');
  assert.equal(feature.properties.name, 'Baño módulo 201');
  assert.equal(feature.properties.survey_date, '2026-10-01');
  assert.equal(feature.properties.verification, 'field-survey');
});

test('closes a surveyed parking polygon and records it as an area', () => {
  const feature = SurveyData.createFacility({
    category: 'parking', name: 'Parqueo norte', site: 'UV-32',
    geometry: { type: 'Polygon', coordinates: [[[-63.2, -17.77], [-63.19, -17.77], [-63.19, -17.78], [-63.2, -17.78]]] }
  }, options);
  const ring = feature.geometry.coordinates[0];
  assert.deepEqual(ring[0], ring[ring.length - 1]);
  assert.equal(feature.properties.category, 'parking');
  assert.deepEqual(feature.properties.entrance_coordinates, [-63.2, -17.77]);
});

test('rejects bathroom polygons and parking shapes with fewer than three vertices', () => {
  assert.throws(() => SurveyData.createFacility({
    category: 'bathroom', name: 'Baño', site: 'UV-13',
    geometry: { type: 'Polygon', coordinates: [] }
  }, options), /point/i);
  assert.throws(() => SurveyData.createFacility({
    category: 'parking', name: 'Parqueo', site: 'UV-13',
    geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 1]]] }
  }, options), /three distinct vertices/i);
});

test('merges imported records by id without mutating the prior collection', () => {
  const existing = { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { id: 'a', category: 'bathroom', name: 'Old', site: 'UV-13' }, geometry: { type: 'Point', coordinates: [-63.19, -17.77] } }
  ] };
  const incoming = { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { id: 'a', category: 'bathroom', name: 'Updated', site: 'UV-13' }, geometry: { type: 'Point', coordinates: [-63.18, -17.77] } },
    { type: 'Feature', properties: { id: 'b', category: 'parking', name: 'P', site: 'UV-13' }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } }
  ] };
  const merged = SurveyData.mergeCollections(existing, incoming);
  assert.equal(existing.features[0].properties.name, 'Old');
  assert.equal(merged.features.length, 2);
  assert.equal(merged.features.find(item => item.properties.id === 'a').properties.name, 'Updated');
});

test('preserves the rectangle drawing method for saved parking areas', () => {
  const feature = SurveyData.createFacility({
    category: 'parking', name: 'Parqueo rectangular', site: 'UV-13', drawing_method: 'rectangle',
    geometry: { type: 'Polygon', coordinates: [[[-63.2, -17.77], [-63.19, -17.77], [-63.19, -17.78], [-63.2, -17.78]]] }
  }, options);
  assert.equal(feature.properties.drawing_method, 'rectangle');
});

test('rejects invalid coordinates instead of accepting malformed field input', () => {
  assert.throws(() => SurveyData.createFacility({
    category: 'bathroom', name: 'Baño', site: 'UV-13',
    geometry: { type: 'Point', coordinates: [-200, 5] }
  }, options), /longitude or latitude/i);
});
