const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PolygonInterpreter = require('../web/shared/polygon-interpreter.js');
const SurveyData = require('../web/shared/survey-data.js');

const root = path.join(__dirname, '..');
const sites = JSON.parse(fs.readFileSync(path.join(root, 'data/uagrm-sites.geojson'), 'utf8')).features;
const buildings = JSON.parse(fs.readFileSync(path.join(root, 'data/uagrm-buildings.geojson'), 'utf8')).features;
const pathways = JSON.parse(fs.readFileSync(path.join(root, 'data/uagrm-pathways.geojson'), 'utf8'));

test('interprets geodesic area, perimeter, capacity, and site containment inside CAMPUS', () => {
  // ~21m x 22m square around CAMPUS centroid
  const coords = [
    [-63.19175, -17.77774],
    [-63.19155, -17.77774],
    [-63.19155, -17.77754],
    [-63.19175, -17.77754]
  ];
  const info = PolygonInterpreter.interpretParkingPolygon(coords, { sites, buildings, pathways });
  assert.equal(info.valid, true);
  assert.equal(info.vertexCount, 4);
  assert.ok(info.areaM2 > 400 && info.areaM2 < 520, `unexpected area ${info.areaM2}`);
  assert.ok(info.perimeterM > 75 && info.perimeterM < 95, `unexpected perimeter ${info.perimeterM}`);
  assert.ok(info.estimatedCapacity >= 15 && info.estimatedCapacity <= 22);
  assert.equal(info.detectedSite?.siteId, 'CAMPUS');
  assert.equal(info.detectedSite?.formValue, 'UV-32');
  assert.ok(info.nearestBuilding);
  assert.ok(info.nearestPathway);
  assert.equal(PolygonInterpreter.pointInRing(info.labelPoint, coords), true);
});

test('detects MODULOS site containment and building overlap warnings', () => {
  // Directly over CAMPUS_E001 building footprint around [-63.19215, -17.77530]
  const overBuilding = [
    [-63.19220, -17.77540],
    [-63.19200, -17.77540],
    [-63.19200, -17.77520],
    [-63.19220, -17.77520]
  ];
  const infoBuilding = PolygonInterpreter.interpretParkingPolygon(overBuilding, { sites, buildings, pathways });
  assert.equal(infoBuilding.valid, true);
  assert.ok(infoBuilding.overlappingBuildings.length >= 1, 'must warn when overlapping a building');

  const inModulos = [
    [-63.19608, -17.77578],
    [-63.19590, -17.77578],
    [-63.19590, -17.77562],
    [-63.19608, -17.77562]
  ];
  const infoModulos = PolygonInterpreter.interpretParkingPolygon(inModulos, { sites, buildings, pathways });
  assert.equal(infoModulos.detectedSite?.siteId, 'MODULOS');
  assert.equal(infoModulos.detectedSite?.formValue, 'UV-13');
});

test('rejects self-intersecting bow-tie polygons and places concave interior points inside', () => {
  const bowTie = [
    [-63.1920, -17.7770],
    [-63.1918, -17.7772],
    [-63.1918, -17.7770],
    [-63.1920, -17.7772]
  ];
  const invalid = PolygonInterpreter.interpretParkingPolygon(bowTie, { sites });
  assert.equal(invalid.valid, false);
  assert.match(invalid.error, /cruzan/i);

  // C-shaped concave polygon whose centroid falls outside the ring
  const cShape = [
    [-63.1922, -17.7770],
    [-63.1918, -17.7770],
    [-63.1918, -17.7771],
    [-63.1921, -17.7771],
    [-63.1921, -17.7773],
    [-63.1918, -17.7773],
    [-63.1918, -17.7774],
    [-63.1922, -17.7774]
  ];
  const labelPt = PolygonInterpreter.interiorPoint(cShape);
  assert.equal(PolygonInterpreter.pointInRing(labelPt, cShape), true);
});

test('simplifies noisy collinear polygon edges while keeping closed ring validity', () => {
  const noisy = [
    [-63.19200, -17.77700],
    [-63.19195, -17.7770001],
    [-63.19190, -17.7770002],
    [-63.19180, -17.77700],
    [-63.19180, -17.77710],
    [-63.1918001, -17.77715],
    [-63.19180, -17.77720],
    [-63.19200, -17.77720]
  ];
  const simplified = PolygonInterpreter.simplifyRing(noisy, 1.5);
  assert.deepEqual(simplified[0], simplified[simplified.length - 1]);
  assert.ok(simplified.length < noisy.length + 1);
  assert.ok(simplified.length >= 5);
});

test('SurveyData stores interpreted parking attributes and allows omitting entrance_coordinates', () => {
  const feature = SurveyData.createFacility({
    category: 'parking',
    name: 'Parqueo Prueba',
    site: 'UV-32',
    parking_type: 'mixed',
    capacity: 18,
    estimated_capacity: 16,
    area_m2: 416.4,
    perimeter_m: 82.1,
    drawing_method: 'points',
    entrance_coordinates: null,
    geometry: {
      type: 'Polygon',
      coordinates: [[[-63.19175, -17.77774], [-63.19155, -17.77774], [-63.19155, -17.77754], [-63.19175, -17.77754]]]
    }
  }, { idFactory: () => 'park-1', dateFactory: () => '2026-12-03' });
  assert.equal(feature.properties.id, 'park-1');
  assert.equal(feature.properties.parking_type, 'mixed');
  assert.equal(feature.properties.capacity, 18);
  assert.equal(feature.properties.estimated_capacity, 16);
  assert.equal(feature.properties.area_m2, 416.4);
  assert.equal(feature.properties.drawing_method, 'points');
  assert.equal(Object.hasOwn(feature.properties, 'entrance_coordinates'), false);
});
