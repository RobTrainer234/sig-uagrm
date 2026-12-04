const test = require('node:test');
const assert = require('node:assert/strict');
const ConsultaData = require('../web/consulta/consulta-data.js');

const building = { type: 'Feature', properties: { building_id: 'FICCT-1', name: 'Facultad de Ingeniería en Ciencias de la Computación y Telecomunicaciones' }, geometry: { type: 'Polygon', coordinates: [[[-63.2, -17.78], [-63.19, -17.78], [-63.19, -17.77], [-63.2, -17.77], [-63.2, -17.78]]] } };
const bathroom = (id, coords, accessibility = 'unknown') => ({ type: 'Feature', properties: { id, category: 'bathroom', name: id, site: 'MODULOS', accessibility }, geometry: { type: 'Point', coordinates: coords } });

test('matches a point to a building by geometry and reports spatial reference', () => {
  const result = ConsultaData.associateFacility(bathroom('b1', [-63.195, -17.775]), [building]);
  assert.equal(result.building, building);
  assert.equal(result.relation, 'spatial reference');
});

test('does not count an unmatched point as a confirmed building member', () => {
  const result = ConsultaData.associateFacility(bathroom('b2', [-63.21, -17.79]), [building]);
  assert.equal(result.building, null);
  assert.equal(result.relation, 'unmatched');
});

test('queries category, accessibility and distance without mutating records', () => {
  const records = [bathroom('yes', [-63.195, -17.775], 'yes'), bathroom('no', [-63.196, -17.775], 'no')];
  const result = ConsultaData.queryRecords(records, { category: 'bathroom', accessibility: 'yes', origin: [-63.195, -17.775] });
  assert.equal(result.length, 1);
  assert.equal(result[0].properties.id, 'yes');
  assert.ok(result[0].distanceMeters >= 0);
});

test('hides the pending Veterinaria record', () => {
  const records = [bathroom('ok', [0, 0]), bathroom('uagrm-veterinaria-parking-05', [0, 0])];
  assert.equal(ConsultaData.visibleRecords(records).length, 1);
});

test('interprets a natural Spanish bathroom question deterministically', () => {
  assert.deepEqual(ConsultaData.normalizeQueryIntent('cuántos baños hay cerca de la facultad de ciencias de la computación'), {
    category: 'bathroom', accessibility: 'all', scope: 'nearby'
  });
});

test('FICCT alias matches only the established source building name', () => {
  assert.equal(ConsultaData.searchText([], [building], 'FICCT').buildings.length, 1);
  assert.equal(ConsultaData.searchText([], [{ ...building, properties: { ...building.properties, name: 'Otro edificio' } }], 'FICCT').buildings.length, 0);
});

test('removes semantic nearby words without losing the bathroom intent', () => {
  assert.deepEqual(ConsultaData.queryPlan('baños cerca de mi'), { text: '', category: 'bathroom', accessibility: 'all', scope: 'nearby' });
});

test('preserves a named faculty term in the query plan', () => {
  const plan = ConsultaData.queryPlan('cuántos baños hay en la facultad de ciencias de la computación');
  assert.equal(plan.category, 'bathroom');
  assert.match(plan.text, /facultad.*ciencias.*computación/);
});
