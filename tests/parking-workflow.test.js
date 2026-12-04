const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const appCode = fs.readFileSync(path.join(root, 'web', 'editor', 'app.js'), 'utf8');

function makeElement(id, extra = {}) {
  const listeners = {};
  return {
    id, value: extra.value || '', checked: extra.checked ?? false, hidden: false, disabled: false,
    dataset: extra.dataset || {}, textContent: '', placeholder: '', open: false, style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, handler) { listeners[type] = handler; },
    dispatch(type, event = {}) { listeners[type]?.({ preventDefault() {}, stopPropagation() {}, target: this, currentTarget: this, ...event }); },
    replaceChildren(...children) { this.children = children; },
    append(...children) { this.children = [...(this.children || []), ...children]; children.forEach(child => { child.parentNode = this; }); },
    click() { listeners.click?.({ target: this, currentTarget: this }); },
    getBoundingClientRect() { return extra.rect || { left: 0, top: 0, width: 800, height: 600 }; },
    setPointerCapture() {},
    focus() {},
    setAttribute(name, value) { this.attributes = this.attributes || {}; this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes?.[name] || null; },
    remove() { this.removed = true; },
    showModal() { this.open = true; },
    close() { this.open = false; },
    ...extra
  };
}

function makeParkingRuntime() {
  const ids = [
    'map-wrap', 'drawing-layer', 'map', 'map-status', 'show-boundaries', 'show-buildings',
    'show-pathways', 'show-bathrooms', 'show-parking', 'map-style', 'add-bathroom',
    'add-parking', 'add-freehand-parking', 'undo-parking-point', 'finish-parking', 'cancel-survey',
    'drawing-toolbar', 'draw-mode-badge', 'draw-metrics', 'toggle-satellite-draw',
    'toolbar-undo-vertex', 'toolbar-finish-parking', 'confirm-polygon-edit', 'toolbar-cancel-draw',
    'locate-me', 'pick-origin', 'clear-route', 'facility-form', 'facility-name', 'facility-site',
    'facility-accessibility', 'facility-notes', 'facility-parking-type', 'facility-capacity',
    'facility-verification', 'discard-facility', 'close-dialog', 'export-data', 'import-data',
    'import-file', 'record-filter', 'inventory-body', 'survey-hint', 'origin-status',
    'facility-dialog', 'dialog-kicker', 'dialog-title', 'geometry-summary', 'interpretation-card',
    'interpretation-list', 'interpretation-warnings', 'parking-fields', 'entrance-summary',
    'use-suggested-name', 'adjust-polygon', 'pick-parking-entrance', 'bathroom-count', 'parking-count',
    'bathroom-fields', 'facility-bathroom-floors', 'bathroom-floors-summary'
  ];
  const elements = new Map(ids.map(id => [id, makeElement(id, {
    checked: id !== 'show-pathways',
    value: id === 'map-style' ? 'gis' : id === 'record-filter' ? 'all' : id === 'facility-parking-type' ? 'unknown' : id === 'facility-verification' ? 'No verificado en campo' : '',
    rect: id === 'map' ? { left: 0, top: 0, width: 800, height: 600 } : undefined
  })]));
  const sites = ['CAMPUS', 'MODULOS', 'FINOR', 'FICH', 'FIVC', 'FINI', 'FAICHI', 'FINE'].map(site => makeElement(`site-${site}`, { dataset: { site } }));
  const markersCreated = [];
  const mapListeners = {};
  const boundsClass = class {
    constructor() { this.points = []; }
    extend(point) { this.points.push(point); }
    isEmpty() { return this.points.length === 0; }
  };
  const map = {
    options: {},
    get(name) { return this.options[name]; },
    data: { added: [], addGeoJson(c) { c.features.forEach(f => this.added.push(f)); return c.features; }, remove() {}, setStyle() {}, addListener() {} },
    fitBounds() {}, setCenter() {}, setZoom() {},
    setOptions(options) { Object.assign(this.options, options); },
    addListener(name, handler) { mapListeners[name] = handler; }
  };
  const fetch = async url => ({ ok: true, async json() { return JSON.parse(fs.readFileSync(path.join(root, url), 'utf8')); } });
  let storedSurvey = null;
  const writes = [];
  const context = {
    console, fetch, URL, Blob, FileReader: class {}, setTimeout, clearTimeout,
    localStorage: {
      getItem() { return storedSurvey; },
      setItem(key, value) { writes.push({ key, value }); storedSurvey = value; }
    },
    confirm() { return true; },
    document: {
      getElementById(id) { return elements.get(id) || makeElement(id); },
      querySelectorAll(selector) { return selector === '.site-button' ? sites : []; },
      createElement() { return makeElement('created'); },
      createElementNS(namespaceURI, tagName) { return makeElement('created-svg', { namespaceURI, tagName }); },
      addEventListener() {}
    },
    google: {
      maps: {
        LatLngBounds: boundsClass,
        Map: function () { return map; },
        MapTypeId: { ROADMAP: 'roadmap', SATELLITE: 'satellite' },
        InfoWindow: function () { this.setContent = function () {}; this.setPosition = function () {}; this.open = function () {}; },
        OverlayView: class { setMap() {} getProjection() { return null; } },
        Point: function (x, y) { this.x = x; this.y = y; },
        Marker: function (opts) { const m = { ...opts, setMap() {}, setVisible() {}, addListener() {} }; markersCreated.push(m); return m; },
        Polygon: function (opts) {
          const path = Array.isArray(opts.paths[0]) ? opts.paths[0] : opts.paths;
          return {
            ...opts,
            setMap() {},
            getPath() {
              return {
                getLength: () => path.length,
                getAt: index => {
                  const point = path[index];
                  return typeof point.lng === 'function' ? point : { lng: () => point.lng, lat: () => point.lat };
                }
              };
            }
          };
        },
        Polyline: function (opts) { return { ...opts, setMap() {} }; },
        SymbolPath: { CIRCLE: 0 }
      }
    },
    SurveyData: require(path.join(root, 'web', 'shared', 'survey-data.js')),
    Freehand: require(path.join(root, 'web', 'shared', 'freehand.js')),
    PolygonInterpreter: require(path.join(root, 'web', 'shared', 'polygon-interpreter.js')),
    window: {},
    crypto: { randomUUID: () => 'parking-vm-1' }
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(appCode, context, { filename: 'app.js' });
  return { context, elements, mapListeners, markersCreated, writes, getStoredSurvey: () => storedSurvey ? JSON.parse(storedSurvey) : null };
}

function latLng(lng, lat) {
  return { lng: () => lng, lat: () => lat };
}

test('existing parking inventory edit uses DOM handles, keeps draft-only confirm/cancel, and saves the same record with metadata', async () => {
  const runtime = makeParkingRuntime();
  const { context, elements, writes } = runtime;
  await vm.runInContext('initMap()', context);
  const existing = context.SurveyData.createFacility({
    id: 'parking-existing-7', category: 'parking', name: 'Parqueo existente', site: 'UV-13',
    accessibility: 'yes', notes: 'nota', parking_type: 'cars', capacity: 12,
    survey_date: '2024-01-02', source: 'fuente-original', verification: 'No verificado en campo',
    entrance_coordinates: [-63.19, -17.77], drawing_method: 'points',
    geometry: { type: 'Polygon', coordinates: [[[-63.19, -17.77], [-63.189, -17.77], [-63.189, -17.769], [-63.19, -17.769], [-63.19, -17.77]]] }
  });
  existing.properties.codigo = 'COD-7';
  existing.properties.custom_attribution = 'equipo original';
  vm.runInContext(`fieldSurvey = SurveyData.validateCollection(${JSON.stringify({ type: 'FeatureCollection', features: [existing] })}); renderInventory();`, context);
  vm.runInContext(`drawingProjection = { getProjection() { return {
    fromLatLngToContainerPixel(value) { return { x: (value.lng() + 63.2) * 1000, y: (value.lat() + 17.8) * 1000 }; },
    fromContainerPixelToLatLng(point) { return { lng: () => -63.2 + point.x / 1000, lat: () => -17.8 + point.y / 1000 }; }
  }; } };`, context);
  const row = elements.get('inventory-body').children[0];
  const editButton = row.children[6].children[3];
  elements.get('inventory-body').dispatch('click', { target: { closest: () => editButton } });
  elements.get('adjust-polygon').click();
  assert.equal(vm.runInContext('surveyMode', context), 'parking-edit');
  assert.equal(writes.length, 0);
  const vertex = vm.runInContext('deformVertexHandles[0]', context);
  vertex.dispatch('pointerdown', { pointerId: 4, clientX: 10, clientY: 30 });
  vertex.dispatch('pointermove', { pointerId: 4, clientX: 20, clientY: 30 });
  vertex.dispatch('pointerup', { pointerId: 4, clientX: 20, clientY: 30 });
  assert.equal(writes.length, 0);
  elements.get('confirm-polygon-edit').click();
  assert.equal(writes.length, 0);
  elements.get('cancel-survey').click();
  assert.equal(writes.length, 0);

  vm.runInContext(`fieldSurvey = SurveyData.validateCollection(${JSON.stringify({ type: 'FeatureCollection', features: [existing] })}); renderInventory();`, context);
  elements.get('inventory-body').dispatch('click', { target: { closest: () => elements.get('inventory-body').children[0].children[6].children[3] } });
  elements.get('adjust-polygon').click();
  const secondVertex = vm.runInContext('deformVertexHandles[0]', context);
  secondVertex.dispatch('pointerdown', { pointerId: 5, clientX: 10, clientY: 20 });
  secondVertex.dispatch('pointermove', { pointerId: 5, clientX: 20, clientY: 20 });
  secondVertex.dispatch('pointerup', { pointerId: 5, clientX: 20, clientY: 20 });
  elements.get('confirm-polygon-edit').click();
  elements.get('facility-form').dispatch('submit');
  assert.equal(writes.length, 1);
  const saved = runtime.getStoredSurvey().features[0];
  assert.equal(saved.properties.id, 'parking-existing-7');
  assert.equal(saved.properties.codigo, 'COD-7');
  assert.equal(saved.properties.custom_attribution, 'equipo original');
  assert.equal(saved.properties.source, 'fuente-original');
  assert.equal(saved.properties.verification, 'No verificado en campo');
  assert.equal(saved.properties.survey_date, '2024-01-02');
  assert.deepEqual(saved.properties.entrance_coordinates, [-63.19, -17.77]);
  assert.deepEqual(saved.geometry.coordinates[0].slice(2), existing.geometry.coordinates[0].slice(2));
});

test('editing a legacy parking record does not invent a survey date or replace its verification note', async () => {
  const runtime = makeParkingRuntime();
  const { context, elements, writes } = runtime;
  await vm.runInContext('initMap()', context);
  const existing = {
    type: 'Feature',
    properties: { id: 'old-parking', category: 'parking', name: 'Parqueo anterior', site: 'UV-13', verification: 'Perímetro pendiente de control' },
    geometry: { type: 'Polygon', coordinates: [[[-63.19, -17.77], [-63.189, -17.77], [-63.189, -17.769], [-63.19, -17.77]]] }
  };
  vm.runInContext(`fieldSurvey = SurveyData.validateCollection(${JSON.stringify({ type: 'FeatureCollection', features: [existing] })}); renderInventory();`, context);
  const edit = elements.get('inventory-body').children[0].children[6].children[3];
  elements.get('inventory-body').dispatch('click', { target: { closest: () => edit } });
  elements.get('facility-form').dispatch('submit');
  assert.equal(writes.length, 1);
  const { properties } = runtime.getStoredSurvey().features[0];
  assert.equal(Object.hasOwn(properties, 'survey_date'), false);
  assert.equal(Object.hasOwn(properties, 'source'), false);
  assert.equal(properties.verification, existing.properties.verification);
});

test('point-by-point drawing supports undo, interprets CAMPUS site/area, saves parking, and edits without duplication', async () => {
  const runtime = makeParkingRuntime();
  const { context, elements, mapListeners, markersCreated, writes } = runtime;
  await vm.runInContext('initMap()', context);

  // Start point-by-point parking drawing
  elements.get('add-parking').click();
  assert.equal(elements.get('drawing-toolbar').hidden, false);
  assert.equal(elements.get('undo-parking-point').hidden, false);

  // Click 4 points inside CAMPUS, plus an accidental 5th point that we undo
  mapListeners.click({ latLng: latLng(-63.19175, -17.77774) });
  mapListeners.click({ latLng: latLng(-63.19155, -17.77774) });
  mapListeners.click({ latLng: latLng(-63.19155, -17.77754) });
  mapListeners.click({ latLng: latLng(-63.19175, -17.77754) });
  mapListeners.click({ latLng: latLng(-63.19180, -17.77760) });
  elements.get('toolbar-undo-vertex').click();

  assert.match(elements.get('draw-metrics').textContent, /4 vértices/);
  assert.equal(elements.get('toolbar-finish-parking').disabled, false);

  // Finish polygon -> interprets CAMPUS (UV-32), area, capacity, and opens dialog
  elements.get('toolbar-finish-parking').click();
  assert.equal(elements.get('facility-dialog').open, true);
  assert.equal(elements.get('facility-site').value, 'UV-32');
  assert.equal(elements.get('interpretation-card').hidden, false);
  assert.ok(elements.get('interpretation-list').children.length >= 2);
  assert.match(elements.get('geometry-summary').textContent, /m²/);

  // Apply suggested name or custom name and save with parking metadata
  elements.get('use-suggested-name').click();
  assert.ok(elements.get('facility-name').value.length > 0);
  elements.get('facility-name').value = 'Parqueo Central Campus';
  elements.get('facility-parking-type').value = 'cars';
  elements.get('facility-capacity').value = '18';
  elements.get('facility-form').dispatch('submit');

  assert.equal(writes.length, 1);
  const saved = runtime.getStoredSurvey().features.find(f => f.properties.name === 'Parqueo Central Campus');
  assert.ok(saved);
  const savedId = saved.properties.id;
  assert.equal(saved.properties.site, 'UV-32');
  assert.equal(saved.properties.parking_type, 'cars');
  assert.equal(saved.properties.capacity, 18);
  assert.ok(saved.properties.area_m2 > 400);
  assert.deepEqual(saved.properties.entrance_coordinates, [-63.19175, -17.77774]);
  assert.ok(markersCreated.some(m => m.icon?.label?.text === 'P' && m.title === 'Parqueo Central Campus'));

  // Edit the newly saved parking record without duplicating
  const row = elements.get('inventory-body').children.find(r => r.children[0]?.textContent === 'Parqueo Central Campus');
  assert.ok(row);
  const editButton = row.children[6].children[3];
  assert.equal(editButton.dataset.action, 'edit');
  elements.get('inventory-body').dispatch('click', { target: { closest: () => editButton } });
  assert.equal(elements.get('facility-dialog').open, true);
  assert.equal(elements.get('facility-name').value, 'Parqueo Central Campus');

  elements.get('facility-name').value = 'Parqueo Central Renovado';
  elements.get('facility-capacity').value = '20';
  elements.get('facility-form').dispatch('submit');

  const updatedMatches = runtime.getStoredSurvey().features.filter(f => f.properties.id === savedId);
  assert.equal(updatedMatches.length, 1);
  assert.equal(updatedMatches[0].properties.name, 'Parqueo Central Renovado');
  assert.equal(updatedMatches[0].properties.capacity, 20);
});
