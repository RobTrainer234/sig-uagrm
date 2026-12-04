const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const UagrmRouting = require('../web/shared/routing.js');
const ConsultaData = require('../web/consulta/consulta-data.js');
const SurveyData = require('../web/shared/survey-data.js');

const html = fs.readFileSync('web/consulta/consulta.html', 'utf8');
const js = fs.readFileSync('web/consulta/consulta.js', 'utf8');

test('consultation view is read-only and uses safe DOM APIs', () => {
  assert.match(html, /lang="es"/);
  assert.doesNotMatch(html, /editor|importar|exportar/i);
  assert.match(js, /textContent/);
  assert.doesNotMatch(js, /innerHTML\s*\+/);
  assert.doesNotMatch(js, /localStorage\.setItem/);
});

test('the map-and-results artboard uses a 380px desktop sidebar and keeps the map separate', () => {
  const sidebar = html.match(/<aside\b[^>]*>[\s\S]*?<\/aside>/)?.[0];
  assert.ok(sidebar);
  assert.match(sidebar, /id="search"/);
  assert.match(sidebar, /id="results-list"/);
  assert.doesNotMatch(sidebar, /id="map"/);
  assert.match(html, /<\/aside>\s*<section class="map-card"/);
  assert.match(fs.readFileSync('web/consulta/consulta.css', 'utf8'), /grid-template-columns:\s*380px/);
});

test('mobile consultation exposes a keyboard-accessible collapsible results sheet', () => {
  assert.match(html, /id="results-toggle"[^>]*aria-controls="results-content"[^>]*aria-expanded="true"/);
  assert.match(html, /id="results-content"/);
  assert.match(js, /results-toggle/);
  assert.match(js, /aria-expanded/);
  assert.match(fs.readFileSync('web/consulta/consulta.css', 'utf8'), /\.results\.is-collapsed/);
});

test('consultation surfaces use local design tokens without external font or UI dependencies', () => {
  const css = fs.readFileSync('web/consulta/consulta.css', 'utf8');
  assert.match(css, /--primary:\s*#005440/i);
  assert.match(css, /--secondary:\s*#a73918/i);
  assert.match(css, /Manrope.*system-ui|system-ui.*Manrope/i);
  assert.doesNotMatch(html, /cdn\.tailwindcss|fonts\.googleapis|material-symbols/i);
});

test('GPS is requested only from an explicit action and interpreter sends query only', () => {
  assert.match(js, /getCurrentPosition/);
  assert.match(js, /api\/consulta\/interpretar/);
  assert.match(js, /JSON\.stringify\(\{ query: query \}\)/);
  const payloadLine = js.split('\n').find(line => line.includes('JSON.stringify({ query: query })'));
  assert.ok(payloadLine);
  assert.doesNotMatch(payloadLine, /latitude|longitude|records|coordinates/);
});

test('production consultation uses Google Maps and real local geographic layers, not illustrative SVG', () => {
  assert.match(html, /config\.local\.js/);
  assert.match(js, /initConsultaMap/);
  assert.match(js, /google\.maps\.Map/);
  assert.match(js, /data\/uagrm-sites\.geojson/);
  assert.match(js, /data\/uagrm-pathways\.geojson/);
  assert.match(js, /fitBounds/);
  assert.doesNotMatch(js, /M35 45 L850 35/);
  assert.doesNotMatch(html, /viewBox="0 0 900 500"/);
});

test('loads shared routing module before consultation script and wires walking routes', () => {
  const routingIndex = html.indexOf('src="routing.js"');
  const consultaIndex = html.indexOf('consulta.js');
  assert.ok(routingIndex > -1, 'routing.js script tag should exist');
  assert.ok(routingIndex < consultaIndex, 'routing.js must load before consulta.js');
  assert.match(html, /id="pick-origin"/);
  assert.match(html, /id="clear-route"/);
  assert.match(js, /UagrmRouting\.representativeCoordinate/);
  assert.match(js, /UagrmRouting\.routeBetween/);
  assert.match(js, /google\.maps\.Polyline/);
  assert.match(js, /Cómo llegar/);
  assert.match(js, /Ver en mapa/);
});

test('exposes segmented category tabs, site filter selector, basemap switcher and map legend', () => {
  for (const cat of ['all', 'bathroom', 'parking']) {
    assert.match(html, new RegExp(`data-category="${cat}"[^>]*aria-pressed=`));
  }
  assert.match(html, /id="site-filter"/);
  for (const site of ['all', 'MODULOS', 'CAMPUS', 'FINOR', 'FICH', 'FIVC', 'FINI', 'FAICHI', 'FINE']) {
    assert.match(html, new RegExp(`<option value="${site}">`));
  }

  const mapStage = html.match(/<div class="map-stage">[\s\S]*?<\/section>/)?.[0];
  assert.ok(mapStage);
  assert.match(mapStage, /id="map"/);
  for (const mode of ['gis', 'roadmap', 'satellite']) {
    assert.match(mapStage, new RegExp(`data-basemap="${mode}"[^>]*aria-pressed=`));
  }
  assert.match(mapStage, /class="map-legend"/);
  for (const label of ['Baño', 'Parqueo', 'Edificio', 'Ruta peatonal']) {
    assert.match(mapStage, new RegExp(label));
  }
});

test('calculates walking route on real UAGRM pathways for visible survey facilities', () => {
  const pathways = JSON.parse(fs.readFileSync('data/uagrm-pathways.geojson', 'utf8'));
  const survey = JSON.parse(fs.readFileSync('data/field-survey.geojson', 'utf8'));
  const visible = ConsultaData.visibleRecords(survey.features);
  assert.ok(visible.length > 0);

  const target = visible[0];
  const destination = UagrmRouting.representativeCoordinate(target);
  const nearbyPath = pathways.features.find(feature =>
    feature.geometry?.type === 'LineString' &&
    feature.geometry.coordinates.length >= 2 &&
    UagrmRouting.distanceMeters(feature.geometry.coordinates[0], destination) <= 120
  );
  assert.ok(nearbyPath, 'expected a mapped pedestrian path within 120 m of survey facility');

  const origin = nearbyPath.geometry.coordinates[0];
  const route = UagrmRouting.routeBetween(pathways, origin, destination, { maxSnapDistanceMeters: 150 });
  assert.ok(route.coordinates.length >= 2);
  assert.ok(route.distanceMeters > 0);
  const walkingMinutes = Math.max(1, Math.round(route.distanceMeters / 72));
  assert.ok(walkingMinutes >= 1);

  assert.throws(
    () => UagrmRouting.routeBetween(pathways, [-63.255, -17.342], destination, { maxSnapDistanceMeters: 150 }),
    /too far from mapped paths/i
  );
});

function bootConsultaVm(customFixtures = {}, extraSandbox = {}) {
  function makeNode(tag, id = '', extra = {}) {
    const listeners = {};
    const classes = new Set(extra.classes || []);
    const attrs = { ...(extra.attrs || {}) };
    return {
      tagName: tag.toUpperCase(),
      id,
      value: extra.value ?? '',
      checked: extra.checked ?? false,
      hidden: extra.hidden ?? false,
      dataset: { ...(extra.dataset || {}) },
      textContent: '',
      get className() { return [...classes].join(' '); },
      set className(val) {
        classes.clear();
        String(val || '').split(/\s+/).filter(Boolean).forEach(n => classes.add(n));
      },
      children: [],
      get firstChild() { return this.children[0] || null; },
      appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        return child;
      },
      classList: {
        add(...names) { names.forEach(n => classes.add(n)); },
        remove(...names) { names.forEach(n => classes.delete(n)); },
        toggle(name, force) {
          const shouldAdd = force === undefined ? !classes.has(name) : Boolean(force);
          if (shouldAdd) classes.add(name); else classes.delete(name);
          return shouldAdd;
        },
        contains(name) { return classes.has(name); }
      },
      setAttribute(name, val) { attrs[name] = String(val); },
      getAttribute(name) { return Object.hasOwn(attrs, name) ? attrs[name] : null; },
      addEventListener(type, fn) { listeners[type] = fn; },
      dispatch(type, event = {}) { listeners[type]?.({ target: this, currentTarget: this, ...event }); },
      click(event = {}) { this.dispatch('click', event); },
      closest() { return resultsSection; },
      querySelector() { return null; },
      contains() { return false; }
    };
  }

  const resultsSection = makeNode('section', 'results');
  const ids = {
    'search-form': makeNode('form', 'search-form'),
    search: makeNode('input', 'search', { value: '' }),
    'search-suggestions': makeNode('ul', 'search-suggestions', { hidden: true }),
    'site-filter': makeNode('select', 'site-filter', { value: 'all' }),
    access: makeNode('select', 'access', { value: 'all' }),
    locate: makeNode('button', 'locate'),
    'pick-origin': makeNode('button', 'pick-origin', { attrs: { 'aria-pressed': 'false' } }),
    'clear-route': makeNode('button', 'clear-route', { hidden: true }),
    interpret: makeNode('button', 'interpret', { hidden: true }),
    'location-status': makeNode('p', 'location-status'),
    'layer-boundaries': makeNode('input', 'layer-boundaries', { checked: true }),
    'layer-buildings': makeNode('input', 'layer-buildings', { checked: true }),
    'layer-labels': makeNode('input', 'layer-labels', { checked: true }),
    'layer-pathways': makeNode('input', 'layer-pathways', { checked: false }),
    'layer-bathrooms': makeNode('input', 'layer-bathrooms', { checked: true }),
    'layer-parking': makeNode('input', 'layer-parking', { checked: true }),
    results: resultsSection,
    'results-toggle': makeNode('button', 'results-toggle', { attrs: { 'aria-expanded': 'true' } }),
    'results-content': makeNode('div', 'results-content'),
    'result-count': makeNode('span', 'result-count'),
    'building-detail': makeNode('div', 'building-detail', { hidden: true }),
    'results-list': makeNode('div', 'results-list'),
    map: makeNode('div', 'map'),
    'map-note': makeNode('p', 'map-note'),
    'map-status': makeNode('div', 'map-status'),
    scope: makeNode('div', 'scope')
  };

  const categoryButtons = ['all', 'bathroom', 'parking'].map((cat, idx) =>
    makeNode('button', `tab-${cat}`, {
      dataset: { category: cat },
      attrs: { 'aria-pressed': idx === 0 ? 'true' : 'false' }
    })
  );
  const basemapButtons = ['gis', 'roadmap', 'satellite'].map((mode, idx) =>
    makeNode('button', `bm-${mode}`, {
      dataset: { basemap: mode },
      attrs: { 'aria-pressed': idx === 0 ? 'true' : 'false' }
    })
  );

  const fitBoundsCalls = [];
  const mapOptionUpdates = [];
  const polylines = [];
  const markers = [];
  const mapListeners = {};
  const dataListeners = {};
  const addedDataFeatures = [];
  let currentDataLayer = null;

  class LatLngBounds {
    constructor() { this.points = []; }
    extend(pt) { this.points.push(pt); }
    isEmpty() { return this.points.length === 0; }
  }
  class Marker {
    constructor(opts) { Object.assign(this, opts); markers.push(this); }
    addListener() {}
    setMap(m) { this.map = m; }
    setPosition(p) { this.position = p; }
    getTitle() { return this.title || ''; }
    setLabel(l) { this.label = l; }
  }
  class Polyline {
    constructor(opts) { Object.assign(this, opts); polylines.push(this); }
    setMap(m) { this.map = m; }
  }
  class DataLayer {
    constructor() { currentDataLayer = this; }
    setStyle(fn) { this.styleFn = fn; }
    addListener(name, fn) { dataListeners[name] = fn; }
    addGeoJson(col) {
      return col.features.map(f => {
        const wrapped = {
          getProperty: k => f.properties?.[k],
          getGeometry: () => ({ getType: () => f.geometry?.type })
        };
        addedDataFeatures.push(wrapped);
        return wrapped;
      });
    }
  }
  class GoogleMap {
    constructor(el, opts) { this.el = el; this.opts = opts; }
    setOptions(opts) { mapOptionUpdates.push(opts); Object.assign(this.opts, opts); }
    fitBounds(bounds, pad) { fitBoundsCalls.push({ points: bounds.points, pad }); }
    panTo(pos) { this.center = pos; }
    addListener(name, fn) { mapListeners[name] = fn; }
  }

  const defaultFixtures = {
    'data/field-survey.geojson': {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { id: 'b-mod', category: 'bathroom', name: 'Baño Módulos', site: 'UV-13', accessibility: 'yes', building_floor_count: 3 },
          geometry: { type: 'Point', coordinates: [-63.1951, -17.7764] }
        },
        {
          type: 'Feature',
          properties: { id: 'p-mod', category: 'parking', name: 'Parqueo Módulos', site: 'UV-13', accessibility: 'unknown', entrance_coordinates: [-63.1950, -17.7762] },
          geometry: { type: 'Polygon', coordinates: [[[-63.1950, -17.7762], [-63.1948, -17.7762], [-63.1948, -17.7760], [-63.1950, -17.7762]]] }
        },
        {
          type: 'Feature',
          properties: { id: 'b-finor', category: 'bathroom', name: 'Baño FINOR', site: 'FINOR', accessibility: 'no' },
          geometry: { type: 'Point', coordinates: [-63.255, -17.342] }
        }
      ]
    },
    'data/uagrm-sites.geojson': {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { kind: 'boundary', site_id: 'MODULOS', sigla: 'MODULOS' },
          geometry: { type: 'Polygon', coordinates: [[[-63.198, -17.779], [-63.193, -17.779], [-63.193, -17.774], [-63.198, -17.779]]] }
        },
        {
          type: 'Feature',
          properties: { kind: 'boundary', site_id: 'FINOR', sigla: 'FINOR' },
          geometry: { type: 'Polygon', coordinates: [[[-63.257, -17.344], [-63.253, -17.344], [-63.253, -17.340], [-63.257, -17.344]]] }
        }
      ]
    },
    'data/uagrm-buildings.geojson': { type: 'FeatureCollection', features: [] },
    'data/uagrm-pathways.geojson': {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { kind: 'pathway' },
          geometry: { type: 'LineString', coordinates: [[-63.1958, -17.7768], [-63.1954, -17.7766], [-63.1951, -17.7764]] }
        }
      ]
    },
    '/api/consulta/config': { gptEnabled: false }
  };

  const fixtures = { ...defaultFixtures, ...customFixtures };
  const head = makeNode('head');
  const sandbox = {
    GOOGLE_MAPS_API_KEY: 'test-key',
    ConsultaData,
    SurveyData,
    UagrmRouting,
    CSS: { escape: v => v },
    URL,
    fetch: url => Promise.resolve({ ok: true, json: () => Promise.resolve(fixtures[url]) }),
    google: {
      maps: {
        Map: GoogleMap,
        Data: DataLayer,
        Marker,
        Polyline,
        LatLngBounds,
        SymbolPath: { CIRCLE: 'circle' },
        ControlPosition: { LEFT_TOP: 1, RIGHT_BOTTOM: 2 }
      }
    },
    document: {
      head,
      getElementById: id => ids[id] || null,
      createElement: tag => makeNode(tag),
      createTextNode: text => ({ nodeType: 3, textContent: String(text) }),
      querySelectorAll: selector => {
        if (selector === '[data-category]') return categoryButtons;
        if (selector === '[data-basemap]') return basemapButtons;
        return [];
      }
    },
    ...extraSandbox
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(js, sandbox);
  return {
    sandbox,
    ids,
    categoryButtons,
    basemapButtons,
    fitBoundsCalls,
    mapOptionUpdates,
    polylines,
    markers,
    mapListeners,
    dataListeners,
    addedDataFeatures,
    getDataLayer: () => currentDataLayer
  };
}

test('interactive consultation flow handles category tabs, site fitBounds, basemap switching and map-picked walking route', async () => {
  const {
    sandbox,
    ids,
    categoryButtons,
    basemapButtons,
    fitBoundsCalls,
    mapOptionUpdates,
    polylines,
    markers,
    mapListeners
  } = bootConsultaVm();

  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof sandbox.initConsultaMap, 'function');
  sandbox.initConsultaMap();

  assert.equal(ids['results-list'].children.length, 3);

  // Category tab filtering -> Parking only
  categoryButtons[2].click();
  assert.equal(categoryButtons[2].getAttribute('aria-pressed'), 'true');
  assert.equal(categoryButtons[0].getAttribute('aria-pressed'), 'false');
  assert.equal(ids['results-list'].children.length, 1);

  // Category tab -> All
  categoryButtons[0].click();
  assert.equal(ids['results-list'].children.length, 3);

  // Site filter -> MODULOS matches UV-13 records and calls fitBounds on MODULOS polygon
  const fitsBeforeSite = fitBoundsCalls.length;
  ids['site-filter'].value = 'MODULOS';
  ids['site-filter'].dispatch('change');
  assert.equal(ids['results-list'].children.length, 2);
  assert.ok(fitBoundsCalls.length > fitsBeforeSite);

  // Basemap switcher -> satellite & roadmap
  basemapButtons[2].click();
  assert.equal(basemapButtons[2].getAttribute('aria-pressed'), 'true');
  assert.equal(mapOptionUpdates.at(-1).mapTypeId, 'satellite');
  basemapButtons[1].click();
  assert.equal(mapOptionUpdates.at(-1).mapTypeId, 'roadmap');
  assert.equal(mapOptionUpdates.at(-1).styles.length, 0);

  // Click "Cómo llegar" on first card without origin -> activates origin pick mode, then map click computes route
  const firstCard = ids['results-list'].children[0];
  const actionsRow = firstCard.children.find(ch => ch.classList.contains('result-actions'));
  const routeBtn = actionsRow.children[0];
  assert.equal(routeBtn.textContent, 'Cómo llegar');
  routeBtn.click();
  assert.equal(ids['pick-origin'].getAttribute('aria-pressed'), 'true');

  mapListeners.click({ latLng: { lat: () => -17.7768, lng: () => -63.1958 } });
  assert.equal(ids['pick-origin'].getAttribute('aria-pressed'), 'false');
  assert.equal(polylines.length, 1);
  assert.equal(polylines[0].strokeColor, '#005440');
  assert.equal(polylines[0].clickable, false);
  const originMarker = markers.find(m => m.title === 'Punto de partida');
  assert.ok(originMarker);
  assert.equal(originMarker.clickable, false);
  assert.equal(ids['clear-route'].hidden, false);
  assert.match(ids['location-status'].textContent, /Ruta peatonal hacia Baño Módulos:.*min a pie/);

  // Clear route hides button and detaches polyline
  ids['clear-route'].click();
  assert.equal(ids['clear-route'].hidden, true);
  assert.equal(polylines[0].map, null);

  // Provincial FINOR facility without pathways within 150 m shows clear fallback message
  ids['site-filter'].value = 'FINOR';
  ids['site-filter'].dispatch('change');
  assert.equal(ids['results-list'].children.length, 1);
  const finorCard = ids['results-list'].children[0];
  const finorRouteBtn = finorCard.children.find(ch => ch.classList.contains('result-actions')).children[0];
  finorRouteBtn.click();
  // No mapped pathway nearby: a dashed straight-line reference is drawn and can be cleared
  assert.equal(ids['clear-route'].hidden, false);
  assert.match(ids['location-status'].textContent, /punto de inicio o el destino.*150 m/i);
  assert.match(ids['location-status'].textContent, /línea de referencia en línea recta/i);
  const referenceLine = polylines[polylines.length - 1];
  assert.equal(referenceLine.clickable, false);
  assert.equal(referenceLine.strokeOpacity, 0);
  assert.equal(referenceLine.icons?.[0]?.icon?.path, 'M 0,-1 0,1');
});

test('handles layer checkbox independence, GPS pending route, disconnected pathways and multi-building search transitions', async () => {
  let gpsCallback = null;
  const {
    sandbox,
    ids,
    categoryButtons,
    fitBoundsCalls,
    polylines,
    mapListeners,
    addedDataFeatures,
    getDataLayer
  } = bootConsultaVm(
    {
      'data/uagrm-buildings.geojson': {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {
              kind: 'building',
              building_id: 'FICCT-1',
              site_id: 'MODULOS',
              name: 'Facultad de Ingeniería en Ciencias de la Computación y Telecomunicaciones'
            },
            geometry: {
              type: 'Polygon',
              coordinates: [[[-63.1953, -17.7766], [-63.1949, -17.7766], [-63.1949, -17.7763], [-63.1953, -17.7763], [-63.1953, -17.7766]]]
            }
          },
          {
            type: 'Feature',
            properties: {
              kind: 'building',
              building_id: 'FCET-1',
              site_id: 'MODULOS',
              name: 'Facultad de Ciencias Exactas y Tecnología'
            },
            geometry: {
              type: 'Polygon',
              coordinates: [[[-63.1951, -17.7763], [-63.1947, -17.7763], [-63.1947, -17.7759], [-63.1951, -17.7759], [-63.1951, -17.7763]]]
            }
          }
        ]
      },
      'data/uagrm-pathways.geojson': {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { kind: 'pathway' },
            geometry: { type: 'LineString', coordinates: [[-63.1958, -17.7768], [-63.1954, -17.7766], [-63.1951, -17.7764]] }
          },
          {
            type: 'Feature',
            properties: { kind: 'pathway' },
            geometry: { type: 'LineString', coordinates: [[-63.1915, -17.7775], [-63.1910, -17.7772]] }
          }
        ]
      }
    },
    {
      navigator: {
        geolocation: {
          getCurrentPosition(success) {
            gpsCallback = success;
          }
        }
      }
    }
  );

  await new Promise(resolve => setImmediate(resolve));
  sandbox.initConsultaMap();
  const dataLayer = getDataLayer();

  // (a) #layer-bathrooms / #layer-parking change events remain independent from [data-category] tabs
  categoryButtons[1].click(); // Baños tab active
  assert.equal(categoryButtons[1].getAttribute('aria-pressed'), 'true');
  const bathroomMapFeature = addedDataFeatures.find(f => f.getProperty('id') === 'b-mod');
  const parkingMapFeature = addedDataFeatures.find(f => f.getProperty('id') === 'p-mod');
  assert.notEqual(dataLayer.styleFn(bathroomMapFeature).visible, false);

  ids['layer-bathrooms'].checked = false;
  ids['layer-bathrooms'].dispatch('change');
  assert.equal(dataLayer.styleFn(bathroomMapFeature).visible, false);
  assert.equal(categoryButtons[1].getAttribute('aria-pressed'), 'true');
  assert.equal(ids['results-list'].children.length, 2); // list still reflects Baños tab

  ids['layer-bathrooms'].checked = true;
  ids['layer-bathrooms'].dispatch('change');
  assert.notEqual(dataLayer.styleFn(bathroomMapFeature).visible, false);

  categoryButtons[0].click(); // Back to Todos tab
  ids['layer-parking'].checked = false;
  ids['layer-parking'].dispatch('change');
  assert.equal(dataLayer.styleFn(parkingMapFeature).visible, false);
  assert.equal(categoryButtons[0].getAttribute('aria-pressed'), 'true');
  ids['layer-parking'].checked = true;
  ids['layer-parking'].dispatch('change');

  // (b) #locate resolves a pendingRouteTarget into an automatic route
  const bModCard = ids['results-list'].children.find(c => c.dataset.recordId === 'b-mod');
  const bModRouteBtn = bModCard.children.find(ch => ch.classList.contains('result-actions')).children[0];
  bModRouteBtn.click();
  assert.equal(ids['pick-origin'].getAttribute('aria-pressed'), 'true');
  assert.equal(polylines.length, 0);

  ids.locate.click();
  assert.equal(typeof gpsCallback, 'function');
  gpsCallback({ coords: { longitude: -63.1958, latitude: -17.7768, accuracy: 12 } });
  assert.equal(ids['pick-origin'].getAttribute('aria-pressed'), 'false');
  assert.equal(polylines.length, 1);
  assert.equal(ids['clear-route'].hidden, false);
  assert.match(ids['location-status'].textContent, /Ruta peatonal hacia Baño Módulos/);

  // (c) Disconnected pathways (origin on UV-32 Campus component, destination on UV-13 Módulos component)
  ids['pick-origin'].click();
  mapListeners.click({ latLng: { lat: () => -17.7775, lng: () => -63.1915 } });
  assert.equal(ids['clear-route'].hidden, false);
  assert.match(ids['location-status'].textContent, /No hay conexión peatonal interna continua/);
  assert.match(ids['location-status'].textContent, /línea de referencia en línea recta/i);

  // (d) Typing shows suggestions without moving the map; submitting executes search & focuses
  const fitCountBeforeTyping = fitBoundsCalls.length;
  const resultsBeforeTyping = ids['results-list'].children.length;
  ids.search.value = 'FICCT';
  ids.search.dispatch('input');
  assert.equal(ids['search-suggestions'].hidden, false);
  assert.ok(ids['search-suggestions'].children.length >= 2); // query row + FICCT building
  assert.equal(fitBoundsCalls.length, fitCountBeforeTyping);
  assert.equal(ids['results-list'].children.length, resultsBeforeTyping);

  // Keyboard ArrowDown x2 highlights FICCT suggestion and Enter selects it
  ids.search.dispatch('keydown', { key: 'ArrowDown', preventDefault() {} });
  ids.search.dispatch('keydown', { key: 'ArrowDown', preventDefault() {} });
  ids.search.dispatch('keydown', { key: 'Enter', preventDefault() {} });
  assert.equal(ids['search-suggestions'].hidden, true);
  assert.equal(ids['building-detail'].hidden, false);
  assert.equal(ids['results-list'].children.length, 1); // only b-mod inside FICCT-1

  // Typing "Facultad" shows suggestions without clearing FICCT until Enter/submit
  ids.search.value = 'Facultad';
  ids.search.dispatch('input');
  assert.equal(ids['search-suggestions'].hidden, false);
  assert.equal(ids['building-detail'].hidden, false);

  ids['search-form'].dispatch('submit', { preventDefault() {} });
  assert.equal(ids['search-suggestions'].hidden, true);
  assert.equal(ids['building-detail'].hidden, true);
  assert.equal(ids['results-list'].children.length, 2); // b-mod (FICCT-1) + p-mod (FCET-1)

  // Clicking a category tab after multi-building search must filter across both "Facultad" buildings, not stale FICCT
  categoryButtons[2].click(); // Estacionamientos tab
  assert.equal(ids['building-detail'].hidden, true);
  assert.equal(ids['results-list'].children.length, 1);
  assert.equal(ids['results-list'].children[0].dataset.recordId, 'p-mod');

  // Escape closes open suggestions
  ids.search.value = 'Módulos';
  ids.search.dispatch('input');
  assert.equal(ids['search-suggestions'].hidden, false);
  ids.search.dispatch('keydown', { key: 'Escape', preventDefault() {} });
  assert.equal(ids['search-suggestions'].hidden, true);
});
