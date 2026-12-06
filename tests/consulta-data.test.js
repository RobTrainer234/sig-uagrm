const test = require('node:test');
const assert = require('node:assert/strict');
const ConsultaData = require('../web/consulta/consulta-data.js');

const building = { type: 'Feature', properties: { building_id: 'FICCT-1', name: 'Facultad de Ingeniería en Ciencias de la Computación y telecomunicaciones'.replace('telecomunicaciones', 'Telecomunicaciones') }, geometry: { type: 'Polygon', coordinates: [[[-63.2, -17.78], [-63.19, -17.78], [-63.19, -17.77], [-63.2, -17.77], [-63.2, -17.78]]] } };
const bathroom = (id, coords, accessibility = 'unknown', site = 'MODULOS') => ({ type: 'Feature', properties: { id, category: 'bathroom', name: id, site, accessibility }, geometry: { type: 'Point', coordinates: coords } });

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
  assert.equal(ConsultaData.searchText([], [building], 'Baños accesibles de F.I.C.C.T.').buildings.length, 1);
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

test('normalizes site aliases between survey records and GeoJSON site_id values', () => {
  assert.equal(ConsultaData.normalizeSiteKey('UV-13'), 'MODULOS');
  assert.equal(ConsultaData.normalizeSiteKey('MODULOS'), 'MODULOS');
  assert.equal(ConsultaData.normalizeSiteKey('UV-32'), 'CAMPUS');
  assert.equal(ConsultaData.normalizeSiteKey('CAMPUS'), 'CAMPUS');
  for (const code of ['FINOR', 'FICH', 'FIVC', 'FINI', 'FAICHI', 'FINE']) {
    assert.equal(ConsultaData.normalizeSiteKey(code), code);
    assert.equal(ConsultaData.matchesSite(code, code), true);
  }
  assert.equal(ConsultaData.matchesSite('UV-13', 'MODULOS'), true);
  assert.equal(ConsultaData.matchesSite('MODULOS', 'UV-13'), true);
  assert.equal(ConsultaData.matchesSite('UV-32', 'CAMPUS'), true);
  assert.equal(ConsultaData.matchesSite('CAMPUS', 'UV-32'), true);
  assert.equal(ConsultaData.matchesSite('UV-13', 'CAMPUS'), false);
  assert.equal(ConsultaData.matchesSite('', 'MODULOS'), false);
  assert.equal(ConsultaData.matchesSite('UV-13', 'all'), true);
});

test('filters records by site across MODULOS/UV-13, CAMPUS/UV-32, FINOR and all', () => {
  const records = [
    bathroom('mod-uv13', [-63.195, -17.776], 'yes', 'UV-13'),
    bathroom('mod-canon', [-63.1952, -17.7762], 'unknown', 'MODULOS'),
    bathroom('cam-uv32', [-63.192, -17.777], 'yes', 'UV-32'),
    bathroom('finor-1', [-63.255, -17.342], 'no', 'FINOR')
  ];

  assert.deepEqual(
    ConsultaData.queryRecords(records, { site: 'MODULOS' }).map(item => item.properties.id),
    ['mod-uv13', 'mod-canon']
  );
  assert.deepEqual(
    ConsultaData.queryRecords(records, { site: 'UV-13' }).map(item => item.properties.id),
    ['mod-uv13', 'mod-canon']
  );
  assert.deepEqual(
    ConsultaData.queryRecords(records, { site: 'CAMPUS' }).map(item => item.properties.id),
    ['cam-uv32']
  );
  assert.deepEqual(
    ConsultaData.queryRecords(records, { site: 'UV-32' }).map(item => item.properties.id),
    ['cam-uv32']
  );
  assert.deepEqual(
    ConsultaData.queryRecords(records, { site: 'FINOR' }).map(item => item.properties.id),
    ['finor-1']
  );
  assert.equal(ConsultaData.queryRecords(records, { site: 'all' }).length, 4);
  assert.equal(ConsultaData.queryRecords(records).length, 4);
});

test('search ignores accents and treats estacionamiento/parqueo as synonyms', () => {
  const parking = (id, name) => ({ type: 'Feature', properties: { id, category: 'parking', name, site: 'UV-13', accessibility: 'yes' }, geometry: { type: 'Polygon', coordinates: [[[-63.1977, -17.7762], [-63.1971, -17.7762], [-63.1971, -17.7769], [-63.1977, -17.7769], [-63.1977, -17.7762]]] } });
  const records = [parking('general', 'Parqueo general Modulos'), parking('ficct', 'Estacionamiento de la facultad')];
  const result = ConsultaData.searchText(records, [building], 'Estacionamiento General Modulos ', { site: 'all' });
  assert.deepEqual(result.buildings, []);
  assert.deepEqual(result.records.map(item => item.properties.id), ['general']);
  const accented = ConsultaData.searchText(records, [building], 'parqueo general módulos', { site: 'all' });
  assert.deepEqual(accented.records.map(item => item.properties.id), ['general']);
  const unaccentedBuilding = ConsultaData.searchText([], [building], 'ingenieria computacion', { site: 'all' });
  assert.equal(unaccentedBuilding.buildings.length, 1);
});

test('suggest returns ranked, accent-insensitive suggestions capped at limit', () => {
  const parking = (id, name, site = 'UV-13') => ({ type: 'Feature', properties: { id, category: 'parking', name, site, accessibility: 'yes' }, geometry: { type: 'Polygon', coordinates: [[[-63.1977, -17.7762], [-63.1971, -17.7762], [-63.1971, -17.7769], [-63.1977, -17.7769], [-63.1977, -17.7762]]] } });
  const records = [
    parking('general', 'Parqueo general Modulos', 'UV-13'),
    parking('vet1', 'Parqueo Veterinaria 1', 'UV-13'),
    parking('finor1', 'Parqueo FINOR', 'FINOR')
  ];
  const suggestions = ConsultaData.suggest(records, [building], 'estacionamiento modulos', { site: 'all', limit: 6 });
  assert.equal(suggestions.length, 2);
  assert.equal(suggestions[0].label, 'Parqueo general Modulos');
  assert.equal(suggestions[0].type, 'parking');

  const buildingHits = ConsultaData.suggest(records, [building], 'ficct', { site: 'all' });
  assert.equal(buildingHits.length, 1);
  assert.equal(buildingHits[0].type, 'building');
});
