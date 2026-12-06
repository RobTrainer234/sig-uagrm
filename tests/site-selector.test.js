const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'web', 'editor', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'web', 'editor', 'app.js'), 'utf8');
const seedParking = JSON.parse(fs.readFileSync(path.join(root, 'data', 'field-survey.geojson'), 'utf8'))
  .features.filter(feature => feature.properties.category === 'parking');

function makeElement(id, extra = {}) {
  const listeners = {};
  return {
    id, value: extra.value || '', checked: extra.checked ?? false, hidden: false, disabled: false,
    dataset: extra.dataset || {}, textContent: '', open: false,
    classList: { add() {}, remove() {}, toggle() {} }, style: {},
    addEventListener(type, handler) { listeners[type] = handler; },
    dispatch(type, event = {}) { listeners[type]?.({ preventDefault() {}, stopPropagation() {}, target: this, currentTarget: this, ...event }); },
    replaceChildren(...children) { this.children = children; },
    append(...children) { this.children = [...(this.children || []), ...children]; children.forEach(child => { child.parentNode = this; }); },
    click() { if (!this.disabled) listeners.click?.({ target: this, currentTarget: this }); },
    getBoundingClientRect() { return extra.rect || { left: 0, top: 0, width: 800, height: 600 }; },
    setPointerCapture() {},
    focus() {},
    setAttribute(name, value) { this.attributes = this.attributes || {}; this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes?.[name] || null; },
    remove() { this.removed = true; },
    showModal() { this.open = true; }, close() { this.open = false; },
    ...extra
  };
}

function makeRuntime(savedSurvey = null, projectionReady = true, projectionFailure = false) {
  const ids = ['map-wrap', 'drawing-layer', 'map', 'map-status', 'show-boundaries', 'show-buildings', 'show-pathways', 'show-bathrooms', 'show-parking', 'map-style', 'add-bathroom', 'add-parking', 'add-freehand-parking', 'add-rectangle-parking', 'finish-parking', 'cancel-survey', 'locate-me', 'pick-origin', 'clear-route', 'facility-form', 'facility-name', 'facility-site', 'facility-accessibility', 'facility-notes', 'discard-facility', 'close-dialog', 'export-data', 'import-data', 'import-file', 'record-filter', 'inventory-body', 'finish-parking', 'survey-hint', 'origin-status', 'facility-dialog', 'bathroom-count', 'parking-count', 'confirm-polygon-edit', 'deform-rectangle'];
  ids.push('bathroom-fields', 'facility-bathroom-floors', 'bathroom-floors-summary');
  const created = [];
  const elements = new Map(ids.map(id => [id, makeElement(id, { checked: id !== 'show-pathways', value: id === 'map-style' ? 'gis' : id === 'record-filter' ? 'all' : '', rect: id === 'map' ? { left: 0, top: 0, width: 800, height: 600 } : undefined })]));
  const sites = ['CAMPUS', 'MODULOS', 'FINOR', 'FICH', 'FIVC', 'FINI', 'FAICHI', 'FINE'].map(site => makeElement(`site-${site}`, { dataset: { site } }));
  const added = [];
  const fits = [];
  const mapEvents = {};
  const layerEvents = {};
  const popup = { opens: 0, setContent() {}, setPosition() {}, open() { this.opens++; }, close() {} };
  const markers = [];
  class Marker {
    constructor(options) { Object.assign(this, options); this.events = {}; markers.push(this); }
    addListener(name, handler) { this.events[name] = handler; }
    setMap(value) { this.map = value; }
  }
  const boundsClass = class {
    constructor() { this.points = []; }
    extend(point) { this.points.push(point); }
    isEmpty() { return this.points.length === 0; }
  };
  const map = {
    options: {},
    get(name) { return this.options[name]; },
    data: {
      added,
      addGeoJson(collection) { collection.features.forEach(feature => added.push(feature)); return collection.features; },
      remove() {}, setStyle(style) { this.style = style; this.styleCalls = (this.styleCalls || 0) + 1; }, addListener(name, handler) { layerEvents[name] = handler; }
    },
    fitBounds(bounds, padding) { fits.push({ bounds, padding }); },
    getCenter() { return { lat: () => -17.7762, lng: () => -63.194 }; },
    setCenter() {}, setZoom() {}, setOptions(options) { Object.assign(this.options, options); }, addListener(name, handler) { mapEvents[name] = handler; }
  };
  let projectionAvailable = projectionReady;
  let projectionOverlay;
  class OverlayView {
    constructor() { if (projectionFailure) throw new Error('OverlayView unavailable'); }
    setMap(mapValue) {
      if (mapValue && projectionAvailable) { this.onAdd?.(); this.draw?.(); }
      projectionOverlay = this;
    }
    getProjection() {
      if (!projectionAvailable) return null;
      return { fromContainerPixelToLatLng(point) { return { lng: () => -63.2 + point.x / 10000, lat: () => -17.78 + point.y / 10000 }; } };
    }
  }
  const fetch = async url => {
    const relative = url.replace(/^data\//, 'data/');
    const body = JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
    return { ok: true, async json() { return body; } };
  };
  let storedSurvey = savedSurvey ? JSON.stringify(savedSurvey) : null;
  const writes = [];
  elements.get('map-wrap').append(elements.get('map'), elements.get('drawing-layer'));
  const context = {
    console, fetch, URL, Blob, FileReader: class {}, setTimeout, clearTimeout,
    localStorage: {
      getItem() { return storedSurvey; },
      setItem(key, value) { writes.push({ key, value }); storedSurvey = value; }
    },
    confirm() { return true; },
    document: { getElementById(id) { return elements.get(id) || makeElement(id); }, querySelectorAll(selector) { return selector === '.site-button' ? sites : []; }, createElement() { const element = makeElement(`created-${created.length}`); created.push(element); return element; }, createElementNS(namespaceURI, tagName) { const element = makeElement(`created-${created.length}`, { namespaceURI, tagName }); created.push(element); return element; } },
    google: { maps: { LatLngBounds: boundsClass, Map: function () { return map; }, MapTypeId: { ROADMAP: 'roadmap', SATELLITE: 'satellite' }, InfoWindow: function () {}, OverlayView, Point: function (x, y) { this.x = x; this.y = y; }, Marker: function () {}, Polygon: function (options) { Object.assign(this, options); this.setMap = function () {}; }, Polyline: function () {}, Rectangle: function (options) { Object.assign(this, options); this.listeners = {}; this.addListener = (name, handler) => { this.listeners[name] = handler; }; this.getBounds = () => ({ getSouthWest: () => ({ lat: () => this.bounds.south, lng: () => this.bounds.west }), getNorthEast: () => ({ lat: () => this.bounds.north, lng: () => this.bounds.east }) }); this.setMap = function () {}; }, SymbolPath: { CIRCLE: 0 } } },
    SurveyData: require(path.join(root, 'web', 'shared', 'survey-data.js')), Freehand: require(path.join(root, 'web', 'shared', 'freehand.js')),
    window: {}, crypto: { randomUUID: () => 'test-id' }
  };
  context.google.maps.Marker = Marker;
  context.google.maps.InfoWindow = function () { return popup; };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(app, context, { filename: 'app.js' });
  return {
    context, elements, sites, added, fits, map, writes, created, mapEvents, layerEvents, popup, markers,
    setProjectionReady(value) { projectionAvailable = value; if (value) projectionOverlay?.draw?.(); },
    getStoredSurvey: () => storedSurvey ? JSON.parse(storedSurvey) : null
  };
}

test('freehand VM events suspend Maps gestures only during capture and restore them on every exit', () => {
  const runtime = makeRuntime();
  const { context, elements, map } = runtime;
  vm.runInContext('map = google.maps.Map(); fieldSurvey = SurveyData.emptyCollection(); bindControls();', context);
  assert.equal(elements.get('map').parentNode, elements.get('map-wrap'));
  vm.runInContext("startSurvey('parking-freehand')", context);
  const surface = runtime.created.find(element => element.className === 'freehand-surface');
  assert.equal(surface.parentNode, elements.get('drawing-layer'));
  assert.equal(map.options.gestureHandling, 'none');
  surface.dispatch('pointerdown', { pointerId: 7, clientX: 10, clientY: 10 });
  surface.dispatch('pointercancel', { pointerId: 7, clientX: 10, clientY: 10 });
  assert.equal(map.options.gestureHandling, 'greedy');
  vm.runInContext("startSurvey('parking-freehand')", context);
  const valid = runtime.created.filter(element => element.className === 'freehand-surface')[1];
  valid.dispatch('pointerdown', { pointerId: 8, clientX: 10, clientY: 10 });
  for (const [clientX, clientY] of [[60, 10], [60, 60], [10, 60]]) valid.dispatch('pointermove', { pointerId: 8, clientX, clientY });
  valid.dispatch('pointerup', { pointerId: 8, clientX: 12, clientY: 12 });
  assert.equal(map.options.gestureHandling, 'greedy');
});

test('freehand click waits for async OverlayView projection without locking the map', async () => {
  const runtime = makeRuntime(null, false);
  const { context, created, map, elements } = runtime;
  vm.runInContext('map = google.maps.Map(); fieldSurvey = SurveyData.emptyCollection(); bindControls();', context);

  const control = elements.get('add-freehand-parking');
  assert.equal(control.disabled, false, 'binding enables retryable freehand control');
  control.click();
  assert.equal(map.options.gestureHandling, undefined, 'map gestures stay untouched before projection readiness');
  assert.equal(created.some(element => element.className === 'freehand-surface'), false);
  assert.equal(control.getAttribute('aria-pressed'), 'true');
  assert.match(elements.get('map-status').textContent, /preparando/i);

  runtime.setProjectionReady(true);
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(created.some(element => element.className === 'freehand-surface'), true, 'the same click arms after readiness');
  const surface = created.find(element => element.className === 'freehand-surface');
  surface.dispatch('pointerdown', { pointerId: 21, clientX: 10, clientY: 10 });
  for (const [clientX, clientY] of [[60, 10], [60, 60], [10, 60]]) surface.dispatch('pointermove', { pointerId: 21, clientX, clientY });
  surface.dispatch('pointerup', { pointerId: 21, clientX: 12, clientY: 12 });
  assert.equal(elements.get('facility-dialog').open, true, 'the first drag after readiness is captured');
  assert.equal(map.options.gestureHandling, 'greedy');
});

test('freehand cancellation before projection readiness prevents stale activation', async () => {
  const runtime = makeRuntime(null, false);
  const { context, created, elements, map } = runtime;
  vm.runInContext('map = google.maps.Map(); fieldSurvey = SurveyData.emptyCollection(); bindControls();', context);

  elements.get('add-freehand-parking').click();
  elements.get('cancel-survey').click();
  runtime.setProjectionReady(true);
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(created.some(element => element.className === 'freehand-surface'), false);
  assert.equal(map.options.gestureHandling, undefined, 'cancelled pending activation never locks navigation');
  assert.equal(elements.get('add-freehand-parking').getAttribute('aria-pressed'), 'false');
});

test('freehand preview uses native SVG namespace, grows during drag, and is removed on exit', () => {
  const runtime = makeRuntime();
  const { context, created } = runtime;
  vm.runInContext('map = google.maps.Map(); fieldSurvey = SurveyData.emptyCollection(); bindControls(); startSurvey(\'parking-freehand\')', context);
  const surface = created.find(element => element.className === 'freehand-surface');
  assert.ok(surface, 'freehand surface is created');
  const svg = surface.children.find(element => element.tagName === 'svg');
  assert.ok(svg, 'preview SVG is created');
  const svgNamespace = 'http://www.w3.org/2000/svg';
  assert.equal(svg.namespaceURI, svgNamespace);
  const previewShapes = svg.children;
  assert.ok(previewShapes.length >= 3, 'preview contains fill, stroke, and closure shapes');
  for (const shape of previewShapes) assert.equal(shape.namespaceURI, svgNamespace);
  assert.ok(previewShapes.some(shape => shape.tagName === 'polyline'));
  assert.ok(previewShapes.some(shape => shape.tagName === 'polygon'));
  assert.ok(previewShapes.some(shape => shape.tagName === 'line'));
  surface.dispatch('pointerdown', { pointerId: 31, clientX: 10, clientY: 10 });
  surface.dispatch('pointermove', { pointerId: 31, clientX: 60, clientY: 10 });
  const movingLine = previewShapes.find(shape => shape.tagName === 'polyline');
  assert.match(movingLine.getAttribute('points'), /10,10/);
  assert.match(movingLine.getAttribute('points'), /60,10/);
  surface.dispatch('pointercancel', { pointerId: 31, clientX: 60, clientY: 10 });
  assert.equal(surface.removed, true, 'cancel removes the live preview');
});

test('freehand VM events cleanly exit invalid/cancelled strokes and save a projected preview', () => {
  const runtime = makeRuntime();
  const { context, created, elements, writes } = runtime;
  vm.runInContext('map = google.maps.Map(); fieldSurvey = SurveyData.emptyCollection(); bindControls();', context);

  vm.runInContext("startSurvey('parking-freehand')", context);
  const invalidSurface = created.find(element => element.className === 'freehand-surface');
  invalidSurface.dispatch('pointerdown', { pointerId: 1, clientX: 10, clientY: 10 });
  invalidSurface.dispatch('pointermove', { pointerId: 1, clientX: 20, clientY: 20 });
  invalidSurface.dispatch('pointerup', { pointerId: 1, clientX: 20, clientY: 20 });
  assert.equal(invalidSurface.removed, true, 'invalid release must restore map interaction');
  assert.match(elements.get('survey-hint').textContent, /Dibujar|perímetro/i);

  vm.runInContext("startSurvey('parking-freehand')", context);
  const cancelledSurface = created.filter(element => element.className === 'freehand-surface')[1];
  cancelledSurface.dispatch('pointerdown', { pointerId: 2, clientX: 10, clientY: 10 });
  cancelledSurface.dispatch('pointercancel', { pointerId: 2, clientX: 10, clientY: 10 });
  assert.equal(cancelledSurface.removed, true, 'pointercancel must restore map interaction');

  vm.runInContext("startSurvey('parking-freehand')", context);
  const validSurface = created.filter(element => element.className === 'freehand-surface')[2];
  validSurface.dispatch('pointerdown', { pointerId: 3, clientX: 10, clientY: 10 });
  for (const [clientX, clientY] of [[60, 10], [60, 60], [10, 60]]) validSurface.dispatch('pointermove', { pointerId: 3, clientX, clientY });
  assert.ok(validSurface.children?.length, 'drag must show a traced preview on the drawing surface');
  assert.match(validSurface.children[0].children?.[0]?.getAttribute?.('points') || validSurface.children[0].getAttribute?.('points') || '', /10/);
  validSurface.dispatch('pointerup', { pointerId: 3, clientX: 12, clientY: 12 });
  assert.equal(elements.get('facility-dialog').open, true, 'valid drag must open confirmation preview');
  assert.equal(writes.length, 0, 'preview must not write storage');
  elements.get('facility-name').value = 'Parqueo remoto';
  elements.get('facility-site').value = 'UV-13';
  elements.get('facility-form').dispatch('submit');
  assert.equal(writes.length, 1, `save writes exactly once: ${elements.get('map-status').textContent}`);
  const saved = runtime.getStoredSurvey().features[0];
  assert.equal(saved.properties.source, 'Trazado sobre mapa');
  assert.equal(saved.properties.verification, 'No verificado en campo');
  assert.equal(Object.hasOwn(saved.properties, 'entrance_coordinates'), false);
  assert.equal(saved.geometry.coordinates[0][0].join(','), saved.geometry.coordinates[0].at(-1).join(','));
});

test('rectangle overlay moves a handle and saves projected closed polygon without native Rectangle', () => {
  const runtime = makeRuntime();
  const { context, elements, writes, created } = runtime;
  vm.runInContext('map = google.maps.Map(); fieldSurvey = SurveyData.emptyCollection(); bindControls();', context);
  elements.get('add-bathroom').click();
  vm.runInContext('handleMapClick({ latLng: { lng: () => -63.194, lat: () => -17.776 } })', context);
  assert.equal(elements.get('bathroom-fields').hidden, false);
  elements.get('discard-facility').click();
  elements.get('add-rectangle-parking').click();
  const surface = created.find(element => element.className === 'rectangle-surface');
  assert.ok(surface);
  const svg = surface.children.find(element => element.tagName === 'svg');
  assert.equal(svg?.namespaceURI, 'http://www.w3.org/2000/svg');
  assert.ok(svg.children.some(element => element.tagName === 'rect' && element.namespaceURI === svg.namespaceURI));
  const east = surface.children.find(element => element.dataset?.handle === 'e');
  const before = vm.runInContext('({ ...rectangleModel })', context);
  vm.runInContext(`handleRectanglePointerDown({ preventDefault() {}, stopPropagation() {}, pointerId: 4, clientX: ${before.right}, clientY: ${(before.top + before.bottom) / 2}, target: rectangleHandles.find(handle => handle.dataset.handle === 'e') })`, context);
  vm.runInContext(`handleRectanglePointerMove({ preventDefault() {}, stopPropagation() {}, pointerId: 4, clientX: ${before.right + 40}, clientY: ${(before.top + before.bottom) / 2} })`, context);
  vm.runInContext(`resetRectangleDrag({ preventDefault() {}, stopPropagation() {}, pointerId: 4 })`, context);
  const after = vm.runInContext('({ ...rectangleModel })', context);
  assert.ok(after.right >= before.right);
  assert.ok(after.right - after.left >= 12, 'handle drag preserves minimum width');
  assert.equal(runtime.map.options.gestureHandling, 'none');
  elements.get('confirm-polygon-edit').click();
  assert.equal(vm.runInContext('temporaryShape instanceof google.maps.Polygon', context), true);
  assert.equal(elements.get('facility-dialog').open, true);
  assert.equal(elements.get('bathroom-fields').hidden, true);
  elements.get('facility-name').value = 'Parqueo rectangular'; elements.get('facility-site').value = 'UV-13';
  elements.get('facility-form').dispatch('submit');
  assert.equal(writes.length, 1);
  const saved = runtime.getStoredSurvey().features[0];
  assert.equal(saved.geometry.coordinates[0].length, 5);
  assert.equal(saved.geometry.coordinates[0][0].join(','), saved.geometry.coordinates[0][4].join(','));
  assert.equal(saved.properties.drawing_method, 'rectangle');
  assert.equal(Object.hasOwn(saved.properties, 'entrance_coordinates'), false);
});

test('rectangle deformation adds independent vertices and rejects crossing without writing', () => {
  const runtime = makeRuntime();
  const { context, elements, created, writes, map } = runtime;
  vm.runInContext('map = google.maps.Map(); fieldSurvey = SurveyData.emptyCollection(); bindControls();', context);
  elements.get('add-rectangle-parking').click();
  assert.equal(vm.runInContext('surveyMode', context), 'parking-rectangle');
  elements.get('deform-rectangle').click();
  assert.equal(vm.runInContext('surveyMode', context), 'parking-deform');
  const surface = created.find(element => element.className?.includes('deform-surface'));
  assert.ok(surface, 'deform editor is project-owned');
  const midpoint = surface.children.find(element => element.dataset?.midpoint === '0');
  assert.ok(midpoint, 'mid-edge handle is visible');
  const captures = [];
  surface.setPointerCapture = pointerId => captures.push(pointerId);
  surface.dispatch('pointerdown', { pointerId: 12, clientX: 400, clientY: 230, target: midpoint });
  assert.equal(vm.runInContext('deformPoints.length', context), 5);
  assert.deepEqual(captures, [12], 'stable editor surface owns capture after the midpoint is replaced');
  surface.dispatch('pointerup', { pointerId: 12, clientX: 400, clientY: 230 });
  const vertex = surface.children.find(element => element.dataset?.vertex === '1');
  surface.dispatch('pointerdown', { pointerId: 13, clientX: 400, clientY: 230, target: vertex });
  surface.dispatch('pointermove', { pointerId: 13, clientX: 430, clientY: 340 });
  surface.dispatch('pointerup', { pointerId: 13, clientX: 430, clientY: 340 });
  assert.equal(vm.runInContext('deformPoints[1].x', context), 430);
  elements.get('confirm-polygon-edit').click();
  assert.equal(elements.get('facility-dialog').open, true);
  elements.get('facility-name').value = 'Parqueo irregular'; elements.get('facility-site').value = 'UV-13';
  elements.get('facility-form').dispatch('submit');
  assert.equal(writes.length, 1);
  assert.equal(runtime.getStoredSurvey().features[0].geometry.coordinates[0].length, 6);

  const invalid = makeRuntime();
  vm.runInContext('map = google.maps.Map(); fieldSurvey = SurveyData.emptyCollection(); bindControls();', invalid.context);
  invalid.elements.get('add-rectangle-parking').click(); invalid.elements.get('deform-rectangle').click();
  vm.runInContext('deformPoints = [{x:100,y:100},{x:300,y:300},{x:100,y:300},{x:300,y:100}]; renderDeformationEditor()', invalid.context);
  invalid.elements.get('confirm-polygon-edit').click();
  assert.equal(invalid.writes.length, 0, 'invalid crossing is not saved');
  assert.match(invalid.elements.get('map-status').textContent, /cruz|inválid|degener/i);
  assert.equal(invalid.created.find(element => element.className?.includes('deform-surface')).removed, undefined);
});

test('rectangle overlay cancellation and lost capture clean up without saving', () => {
  const runtime = makeRuntime();
  const { context, elements, created, writes, map } = runtime;
  vm.runInContext('map = google.maps.Map(); fieldSurvey = SurveyData.emptyCollection(); bindControls();', context);
  elements.get('add-rectangle-parking').click();
  const surface = created.find(element => element.className === 'rectangle-surface');
  surface.dispatch('pointerdown', { pointerId: 8, clientX: 300, clientY: 300 });
  surface.dispatch('lostpointercapture', { pointerId: 8 });
  assert.equal(vm.runInContext('rectanglePointerId', context), null);
  elements.get('cancel-survey').click();
  assert.equal(surface.removed, true);
  assert.equal(map.options.gestureHandling, 'greedy');
  assert.equal(writes.length, 0);
});

test('site selector exposes all eight sourced UAGRM perimeters', () => {
  for (const site of ['CAMPUS', 'MODULOS', 'FINOR', 'FICH', 'FIVC', 'FINI', 'FAICHI', 'FINE']) {
    assert.match(html, new RegExp(`data-site="${site}"`));
  }
  assert.match(app, /data\/uagrm-sites\.geojson/);
  assert.match(app, /data\/uagrm-buildings\.geojson/);
  assert.match(app, /siteBounds\.get\(button\.dataset\.site\)/);
  assert.match(app, /map\.fitBounds\(bounds/);
});

test('projection overlay failure does not abort ordinary map startup', async () => {
  const runtime = makeRuntime(null, true, true);
  await assert.doesNotReject(() => vm.runInContext('initMap()', runtime.context));
  assert.equal(runtime.elements.get('map-status').textContent, '');
  assert.ok(runtime.elements.get('inventory-body').children.length > 0, 'inventory still renders');
  assert.ok(runtime.added.some(feature => feature.properties?.kind === 'boundary'), 'sites still load');
  assert.equal(runtime.elements.get('add-freehand-parking').disabled, false, 'unsupported projection keeps the control retryable');
  vm.runInContext('fieldSurvey = SurveyData.emptyCollection(); bindControls(); startSurvey(\'parking\')', runtime.context);
  assert.equal(runtime.map.options.gestureHandling, undefined, 'ordinary click mode does not lock gestures');
  assert.equal(runtime.writes.length, 0);
});

test('Marcar baño captures a point on a GIS feature and saves it locally', async () => {
  const { context, elements, layerEvents, mapEvents, markers, popup, getStoredSurvey, writes } = makeRuntime();
  await vm.runInContext('initMap()', context);
  const point = [-63.1945, -17.7765];
  const event = {
    latLng: { lng: () => point[0], lat: () => point[1] },
    feature: { forEachProperty(callback) { callback('Edificio de prueba', 'name'); } },
    stop() {}
  };
  layerEvents.click(event);
  assert.equal(popup.opens, 1, 'normal clicks still show feature details');
  elements.get('add-bathroom').click();
  layerEvents.click(event);
  assert.equal(elements.get('facility-dialog').open, true, 'clicking a GIS feature opens the bathroom form');
  assert.equal(popup.opens, 1, 'no feature popup while capturing');
  mapEvents.click({ latLng: { lng: () => -63.19, lat: () => -17.77 } });
  elements.get('facility-name').value = 'Baño de prueba';
  elements.get('facility-site').value = 'UV-13';
  const floors = elements.get('facility-bathroom-floors');
  assert.equal(elements.get('bathroom-fields').hidden, false);
  floors.value = '5';
  floors.dispatch('input');
  assert.equal(elements.get('bathroom-floors-summary').textContent, 'Total en el edificio: 5 baños (1 por piso)');
  elements.get('facility-form').dispatch('submit');
  const saved = getStoredSurvey().features.find(feature => feature.properties.name === 'Baño de prueba');
  assert.equal(saved.properties.category, 'bathroom');
  assert.equal(saved.properties.building_floor_count, 5);
  assert.deepEqual(saved.geometry, { type: 'Point', coordinates: point });
  assert.equal(elements.get('facility-dialog').open, false);
  layerEvents.click(event);
  assert.equal(popup.opens, 2);

  const badge = markers.find(marker => marker.title === 'Estacionamiento de la facultad' && marker.map);
  elements.get('add-bathroom').click();
  badge.events.click(event);
  assert.equal(elements.get('facility-dialog').open, true, 'parking badges also allow bathroom capture');
  assert.equal(popup.opens, 2);
  const draft = markers.at(-1);
  elements.get('facility-dialog').dispatch('cancel');
  assert.equal(draft.map, null, 'cancel removes the temporary pin');
  assert.equal(writes.length, 1, 'cancel creates no new record');
  badge.events.click(event);
  assert.equal(popup.opens, 3);

  const row = elements.get('inventory-body').children.find(row => row.children[0].textContent === 'Baño de prueba');
  const edit = row.children[6].children[3];
  elements.get('inventory-body').dispatch('click', { target: { closest: () => edit } });
  assert.equal(floors.value, '5');
  floors.value = '2.5';
  floors.dispatch('input');
  assert.match(elements.get('bathroom-floors-summary').textContent, /cantidad entera/);
  elements.get('facility-form').dispatch('submit');
  assert.equal(writes.length, 1, 'invalid floor counts do not overwrite the saved record');
  floors.value = '1';
  elements.get('facility-form').dispatch('submit');
  assert.equal(getStoredSurvey().features.find(feature => feature.properties.id === saved.properties.id).properties.building_floor_count, 1);
});

test('loadAllData and selector clicks work with local startup stubs and retain survey behavior', async () => {
  const runtime = makeRuntime();
  const { context, elements, sites, added, fits, map } = runtime;
  await vm.runInContext('initMap()', context);

  assert.equal(elements.get('map-status').textContent, '');
  const inventoryNames = elements.get('inventory-body').children.map(row => row.children[0].textContent);
  assert.ok(inventoryNames.includes('Baño de hombres'));
  assert.ok(inventoryNames.includes('Baño de mujeres'));
  const bathrooms = added.filter(feature => feature.properties?.category === 'bathroom');
  const parking = added.filter(feature => feature.properties?.category === 'parking');
  assert.deepEqual(parking.map(feature => feature.properties.id), seedParking.map(feature => feature.properties.id));
  assert.equal(parking[0].properties.site, 'UV-13');
  assert.equal(Object.hasOwn(parking[0].properties, 'entrance_coordinates'), false);
  assert.match(parking[0].properties.notes, /entrada permanece sin especificar/);
  assert.deepEqual(parking.filter(feature => feature.properties.id.startsWith('uagrm-veterinaria-parking-')).map(feature => feature.properties.name), [
    'Parqueo Veterinaria 1', 'Parqueo Veterinaria 2', 'Parqueo Veterinaria 3',
    'Parqueo Veterinaria 4', 'Parqueo Veterinaria 5'
  ]);
  for (const [name, coordinates] of [
    ['Baño de hombres', [-63.1951015, -17.7764329]],
    ['Baño de mujeres', [-63.1950743, -17.7764243]],
  ]) {
    const matches = bathrooms.filter(feature => feature.properties.name === name);
    assert.equal(matches.length, 1, name);
    assert.deepEqual(matches[0].geometry, { type: 'Point', coordinates });
  }
  const siteFeatures = added.filter(feature => feature.properties?.kind === 'boundary');
  assert.equal(siteFeatures.length, 8);
  assert.deepEqual(new Set(siteFeatures.map(feature => feature.properties.site_id)).size, 8);
  assert.equal(added.filter(feature => feature.properties?.kind === 'campus-marker').length, 0);
  assert.equal(added.filter(feature => feature.properties?.kind === 'boundary').length, 8);
  assert.equal(added.filter(feature => feature.properties?.kind === 'building').length, 225);
  const buildingToggle = elements.get('show-buildings');
  buildingToggle.checked = false;
  buildingToggle.dispatch('change');
  assert.equal(map.data.styleCalls, 3);
  buildingToggle.checked = true;
  buildingToggle.dispatch('change');
  assert.equal(map.data.styleCalls, 4);

  for (const button of sites) button.click();
  assert.equal(fits.length, 9, 'one initial central fit plus one fit per site');
  assert.equal(fits.slice(1).every(({ bounds }) => !bounds.isEmpty()), true);
});

test('startup adds seed batches to an existing survey once without overwriting or persisting on load', async () => {
  const existing = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { id: 'uagrm-cu-parking-gps-01', category: 'parking', name: 'Parqueo guardado', site: 'UV-13', accessibility: 'unknown' },
        geometry: { type: 'Polygon', coordinates: [[[-63.2, -17.78], [-63.201, -17.78], [-63.2, -17.781], [-63.2, -17.78]]] }
      },
      {
        type: 'Feature',
        properties: { id: 'uagrm-cu-hombres-gps-01', category: 'bathroom', name: 'Baño editado', site: 'UV-13', accessibility: 'yes' },
        geometry: { type: 'Point', coordinates: [-63.2, -17.78] }
      }
    ]
  };
  const runtime = makeRuntime(existing);
  await vm.runInContext('initMap()', runtime.context);

  let bathrooms = runtime.added.filter(feature => feature.properties?.category === 'bathroom');
  assert.equal(bathrooms.length, 59);
  assert.equal(runtime.added.filter(feature => feature.properties?.category === 'parking').length, seedParking.length);
  assert.equal(bathrooms.filter(feature => feature.properties.id === 'uagrm-cu-hombres-gps-01').length, 1);
  assert.equal(bathrooms.find(feature => feature.properties.id === 'uagrm-cu-hombres-gps-01').properties.name, 'Baño editado');
  const visibleParkingCount = seedParking.filter(feature => feature.properties.id !== 'uagrm-veterinaria-parking-05').length;
  assert.equal(runtime.elements.get('inventory-body').children.length, visibleParkingCount + 59);
  assert.equal(runtime.writes.length, 0);

  const femaleRow = runtime.elements.get('inventory-body').children.find(row => row.children[0]?.textContent === 'Baño de mujeres');
  const deleteButton = femaleRow.children[6].children[2];
  runtime.elements.get('inventory-body').dispatch('click', { target: { closest: () => deleteButton } });
  assert.equal(runtime.writes.length, 1);
  const savedAfterDelete = runtime.getStoredSurvey();
  assert.equal(savedAfterDelete.features.some(feature => feature.properties.id === 'uagrm-cu-mujeres-gps-01'), false);

  const reloaded = makeRuntime(savedAfterDelete);
  await vm.runInContext('initMap()', reloaded.context);
  bathrooms = reloaded.added.filter(feature => feature.properties?.category === 'bathroom');
  assert.equal(bathrooms.length, 58);
  assert.equal(bathrooms.find(feature => feature.properties.id === 'uagrm-cu-hombres-gps-01').properties.name, 'Baño editado');
  assert.equal(reloaded.elements.get('inventory-body').children.length, visibleParkingCount + 58);
  assert.equal(new Set(reloaded.added.filter(feature => feature.properties?.id).map(feature => feature.properties.id)).size,
    reloaded.added.filter(feature => feature.properties?.id).length);
});

test('v1 migration adds only parking and does not resurrect a bathroom deleted under v1', async () => {
  const legacy = {
    type: 'FeatureCollection', field_seed_revision: 'bathroom-points-v1',
    features: [{
      type: 'Feature',
      properties: { id: 'uagrm-cu-hombres-gps-01', category: 'bathroom', name: 'Baño editado', site: 'UV-13', accessibility: 'unknown' },
      geometry: { type: 'Point', coordinates: [-63.2, -17.78] }
    }]
  };
  const runtime = makeRuntime(legacy);
  await vm.runInContext('initMap()', runtime.context);
  assert.equal(runtime.added.filter(feature => feature.properties?.category === 'bathroom').length, 58);
  assert.equal(runtime.added.filter(feature => feature.properties?.category === 'parking').length, 14);
  assert.equal(runtime.added.some(feature => feature.properties?.id === 'uagrm-cu-mujeres-gps-01'), false);
  assert.equal(runtime.writes.length, 0);
  const parkingRow = runtime.elements.get('inventory-body').children.find(row => row.children[0]?.textContent === 'Estacionamiento de la facultad');
  assert.ok(parkingRow);
  const deleteButton = parkingRow.children[6].children[2];
  runtime.elements.get('inventory-body').dispatch('click', { target: { closest: () => deleteButton } });
  const saved = runtime.getStoredSurvey();
  assert.equal(saved.field_seed_revision, 'bathroom-parking-veterinaria-v3');
  assert.equal(saved.regional_seed_revision, 3);
  assert.equal(saved.features.some(feature => feature.properties.id === 'uagrm-cu-parking-gps-01'), false);
  const reloaded = makeRuntime(saved);
  await vm.runInContext('initMap()', reloaded.context);
  assert.equal(reloaded.added.filter(feature => feature.properties?.category === 'parking').length, 13);
});

test('bathroom-parking-v2 migration adds only new veterinary parking and preserves deletions', async () => {
  const saved = {
    type: 'FeatureCollection', field_seed_revision: 'bathroom-parking-v2',
    features: [{
      type: 'Feature',
      properties: { id: 'uagrm-cu-hombres-gps-01', category: 'bathroom', name: 'Baño editado', site: 'UV-13', accessibility: 'unknown' },
      geometry: { type: 'Point', coordinates: [-63.2, -17.78] }
    }]
  };
  const runtime = makeRuntime(saved);
  await vm.runInContext('initMap()', runtime.context);
  const parking = runtime.added.filter(feature => feature.properties?.category === 'parking' && !feature.properties.source_batch);
  assert.equal(parking.length, 5);
  assert.deepEqual(parking.map(feature => feature.properties.id), [
    'uagrm-veterinaria-parking-01', 'uagrm-veterinaria-parking-02',
    'uagrm-veterinaria-parking-03', 'uagrm-veterinaria-parking-04',
    'uagrm-veterinaria-parking-05'
  ]);
  assert.equal(runtime.added.some(feature => feature.properties.id === 'uagrm-cu-parking-gps-01'), false);
  assert.equal(runtime.writes.length, 0);

  const edited = runtime.added.find(feature => feature.properties.id === 'uagrm-veterinaria-parking-03');
  assert.equal(edited.properties.name, 'Parqueo Veterinaria 3');
});

test('hides pending veterinary parking from presentation while retaining saved geometry', async () => {
  const saved = {
    type: 'FeatureCollection', field_seed_revision: 'bathroom-parking-veterinaria-v3', features: [{
      type: 'Feature', properties: { id: 'uagrm-veterinaria-parking-05', category: 'parking', name: 'Parqueo Veterinaria 5', site: 'UV-13', accessibility: 'unknown' },
      geometry: { type: 'Polygon', coordinates: [[[-63.2, -17.78], [-63.201, -17.78], [-63.2, -17.781], [-63.2, -17.78]]] }
    }]
  };
  const runtime = makeRuntime(saved);
  await vm.runInContext('initMap()', runtime.context);
  assert.ok(runtime.added.some(feature => feature.properties?.id === 'uagrm-veterinaria-parking-05'));
  assert.equal(runtime.elements.get('inventory-body').children.some(row => row.children[0]?.textContent === 'Parqueo Veterinaria 5'), false);
  assert.equal(runtime.elements.get('parking-count').textContent, '13 relevados');
  const hiddenStyle = runtime.map.data.style({ getProperty: key => ({ id: 'uagrm-veterinaria-parking-05', category: 'parking' }[key]), getGeometry: () => ({ getType: () => 'Polygon' }) });
  assert.equal(hiddenStyle.visible, false);
  runtime.elements.get('inventory-body').dispatch('click', { target: { closest: () => ({ dataset: { action: 'route', recordId: 'uagrm-veterinaria-parking-05' } }) } });
  assert.equal(runtime.getStoredSurvey().features[0].geometry.coordinates[0].length, 4);
});

test('renders saved bathrooms as small blue dots that remain clickable', async () => {
  const { context, map, added } = makeRuntime();
  await vm.runInContext('initMap()', context);
  const bathroom = added.find(feature => feature.properties.category === 'bathroom');
  const style = map.data.style({ getProperty: key => bathroom.properties[key] });
  assert.equal(style.icon.scale, 4);
  assert.equal(style.icon.strokeWeight, 1);
  assert.equal(style.icon.fillColor, '#416bd1');
  assert.equal(style.clickable, true);
});

test('parking survey keeps click vertices and exposes the freehand selection', () => {
  assert.match(html, /id="add-parking"[^>]*>[^<]*Dibujar parqueo por puntos/);
  assert.match(html, /id="add-freehand-parking"[^>]*>[^<]*Dibujar a mano alzada/);
  assert.match(app, /pointerdown/);
  assert.match(app, /pointercancel/);
  assert.match(app, /fromContainerPixelToLatLng/);
  assert.match(app, /function handleMapClick/);
  assert.match(app, /pendingParking\.push\(event\.latLng\)/);
});

test('selector does not retain the legacy FINOR marker fallback', () => {
  assert.doesNotMatch(app, /setZoom\(17\)/);
  assert.match(app, /site\.properties\.site_id/);
});
