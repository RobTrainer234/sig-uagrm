(function exposeSurveyData(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SurveyData = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createSurveyDataModule() {
  const CATEGORIES = new Set(['bathroom', 'parking']);
  const ACCESSIBILITY = new Set(['yes', 'no', 'unknown']);
  const PARKING_TYPES = new Set(['cars', 'motorcycles', 'mixed', 'bikes', 'unknown']);

  function fail(message) { throw new Error(message); }
  function validPair(pair) {
    return Array.isArray(pair) && pair.length >= 2 && Number.isFinite(pair[0]) && Number.isFinite(pair[1]) &&
      pair[0] >= -180 && pair[0] <= 180 && pair[1] >= -90 && pair[1] <= 90;
  }
  function positiveFinite(value) {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : null;
  }
  function positiveInt(value) {
    const num = Number(value);
    return Number.isInteger(num) && num > 0 ? num : null;
  }
  function normalizeGeometry(category, geometry) {
    if (!geometry || typeof geometry !== 'object') fail('A geometry is required.');
    if (category === 'bathroom') {
      if (geometry.type !== 'Point' || !validPair(geometry.coordinates)) fail('Bathrooms must use a point with valid longitude or latitude.');
      return { type: 'Point', coordinates: [geometry.coordinates[0], geometry.coordinates[1]] };
    }
    if (geometry.type !== 'Polygon' || !Array.isArray(geometry.coordinates) || !Array.isArray(geometry.coordinates[0])) {
      fail('Parking must use a polygon area.');
    }
    const ring = geometry.coordinates[0].map(pair => {
      if (!validPair(pair)) fail('Polygon coordinates contain an invalid longitude or latitude.');
      return [pair[0], pair[1]];
    });
    if (ring.length > 1 && samePair(ring[0], ring[ring.length - 1])) ring.pop();
    const distinct = new Set(ring.map(pair => `${pair[0]},${pair[1]}`));
    if (distinct.size < 3) fail('A parking polygon needs at least three distinct vertices.');
    ring.push([...ring[0]]);
    return { type: 'Polygon', coordinates: [ring] };
  }
  function samePair(a, b) { return a[0] === b[0] && a[1] === b[1]; }
  function validateBuildingFloorCount(count) {
    if (!Number.isSafeInteger(count) || count < 1) fail('Indicá una cantidad entera de pisos, de 1 en adelante.');
    return count;
  }
  function parseBuildingFloorCount(value) {
    return value === '' ? undefined : validateBuildingFloorCount(Number(value));
  }
  function bathroomFloorSummary(count) {
    if (!Number.isSafeInteger(count) || count < 1) return '';
    return `Total en el edificio: ${count} ${count === 1 ? 'baño' : 'baños'} (1 por piso)`;
  }
  function validateFeature(feature) {
    if (!feature || feature.type !== 'Feature' || !feature.properties) fail('Each record must be a GeoJSON Feature with properties.');
    const p = feature.properties;
    if (typeof p.id !== 'string' || !p.id.trim()) fail('Each record needs an id.');
    if (!CATEGORIES.has(p.category)) fail('Only bathroom and parking records are accepted.');
    if (typeof p.name !== 'string' || !p.name.trim()) fail('Each record needs a name.');
    if (typeof p.site !== 'string' || !p.site.trim()) fail('Each record needs a campus or site.');
    const geometry = normalizeGeometry(p.category, feature.geometry);
    const properties = { ...p, name: p.name.trim() };
    if (p.category === 'bathroom' && Object.hasOwn(p, 'building_floor_count')) {
      properties.building_floor_count = validateBuildingFloorCount(p.building_floor_count);
    }
    return { type: 'Feature', properties, geometry };
  }
  function validateCollection(collection) {
    if (!collection || collection.type !== 'FeatureCollection' || !Array.isArray(collection.features)) {
      fail('The file must be a GeoJSON FeatureCollection.');
    }
    return { ...collection, type: 'FeatureCollection', features: collection.features.map(validateFeature) };
  }
  function createFacility(input, options = {}) {
    if (!input || !CATEGORIES.has(input.category)) fail('Choose bathroom or parking as the category.');
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) fail('Enter a name or reference for this location.');
    const site = typeof input.site === 'string' ? input.site.trim() : '';
    if (!site) fail('Choose the campus or site.');
    const accessibility = ACCESSIBILITY.has(input.accessibility) ? input.accessibility : 'unknown';
    const idFactory = options.idFactory || (() => {
      if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
      return `uagrm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    });
    const dateFactory = options.dateFactory || (() => new Date().toISOString().slice(0, 10));
    const geometry = normalizeGeometry(input.category, input.geometry);
    const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : idFactory();
    const properties = {
      id,
      category: input.category,
      name,
      site,
      accessibility,
      notes: String(input.notes || '').trim(),
      survey_date: input.survey_date || dateFactory(),
      source: typeof input.source === 'string' && input.source.trim() ? input.source.trim() : 'field-survey',
      verification: typeof input.verification === 'string' && input.verification.trim() ? input.verification.trim() : 'field-survey'
    };
    if (input.category === 'bathroom' && input.building_floor_count !== undefined) {
      properties.building_floor_count = input.building_floor_count;
    }
    if (input.category === 'parking') {
      if (input.entrance_coordinates === null) {
        // Explicitly omitted (e.g. remote map-drawn parking without verified entrance)
      } else if (validPair(input.entrance_coordinates)) {
        properties.entrance_coordinates = [input.entrance_coordinates[0], input.entrance_coordinates[1]];
      } else {
        properties.entrance_coordinates = [...geometry.coordinates[0][0]];
      }
      if (PARKING_TYPES.has(input.parking_type) && input.parking_type !== 'unknown') {
        properties.parking_type = input.parking_type;
      }
      const capacity = positiveInt(input.capacity);
      if (capacity !== null) properties.capacity = capacity;
      const estimatedCapacity = positiveInt(input.estimated_capacity);
      if (estimatedCapacity !== null) properties.estimated_capacity = estimatedCapacity;
      const areaM2 = positiveFinite(input.area_m2);
      if (areaM2 !== null) properties.area_m2 = Math.round(areaM2 * 10) / 10;
      const perimeterM = positiveFinite(input.perimeter_m);
      if (perimeterM !== null) properties.perimeter_m = Math.round(perimeterM * 10) / 10;
      if (input.drawing_method === 'points' || input.drawing_method === 'freehand' || input.drawing_method === 'rectangle') {
        properties.drawing_method = input.drawing_method;
      }
    }
    return validateFeature({
      type: 'Feature',
      properties,
      geometry
    });
  }
  function mergeCollections(existing, incoming) {
    const current = validateCollection(existing);
    const added = validateCollection(incoming);
    const byId = new Map(current.features.map(feature => [feature.properties.id, feature]));
    added.features.forEach(feature => byId.set(feature.properties.id, feature));
    return { ...current, ...added, type: 'FeatureCollection', features: [...byId.values()] };
  }
  function migrateRegionalFacilities(saved, seed) {
    const revision = seed.regional_seed_revision;
    const current = saved.regional_seed_revision || 0;
    const batches = new Map([['regional-facilities-v1', 1], ['shared-bathrooms-v2', 2], ['shared-bathrooms-v3', 3]]);
    if (![1, 2, 3].includes(revision) || current >= revision) return saved;
    const byId = new Map(saved.features.map(feature => [feature.properties.id, feature]));
    for (const feature of seed.features) {
      const p = feature.properties;
      const batch = batches.get(p.source_batch) ?? 0;
      if (batch <= current || batch > revision) continue;
      const existing = byId.get(p.id);
      if (!existing) byId.set(p.id, feature);
      else if (p.source_site && existing.properties.site === p.source_site &&
        JSON.stringify(existing.geometry) === JSON.stringify(feature.geometry)) {
        byId.set(p.id, { ...existing, properties: { ...existing.properties, site: p.site } });
      }
    }
    return { ...saved, features: [...byId.values()], regional_seed_revision: revision };
  }
  function emptyCollection() {
    return {
      type: 'FeatureCollection',
      name: 'UAGRM field-surveyed bathrooms and parking',
      license: 'Project team field data; add source/permission details before redistribution',
      notes: 'Add only locations verified by the team.',
      features: []
    };
  }
  return { createFacility, validateFeature, validateCollection, mergeCollections, migrateRegionalFacilities, emptyCollection, parseBuildingFloorCount, bathroomFloorSummary };
});
