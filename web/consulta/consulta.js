(function () {
  'use strict';
  const STORAGE_KEY = 'uagrm-field-survey-v1';
  const state = { buildings: [], sites: [], pathways: [], records: [], origin: null, selected: null, map: null, dataLayer: null, mapFeatures: new Map(), labels: new Map(), layers: { boundaries: true, buildings: true, labels: true, pathways: false, bathrooms: true, parking: true }, intent: { category: 'all', accessibility: 'all', scope: 'all' }, gptEnabled: false };
  const $ = id => document.getElementById(id);
  const ACCESS_LABEL = { yes: 'Sí, accesible', no: 'No accesible', unknown: 'No verificada' };
  function getJson(url) { return fetch(url).then(response => { if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`); return response.json(); }); }
  function readRecords(seed) {
    try {
      const saved = window.localStorage && window.localStorage.getItem(STORAGE_KEY);
      if (!saved) return { records: ConsultaData.visibleRecords(seed.features || []), scope: 'base local' };
      const parsed = JSON.parse(saved);
      const valid = window.SurveyData ? SurveyData.validateCollection(parsed) : parsed;
      return { records: ConsultaData.visibleRecords(valid.features || []), scope: 'guardados en este navegador' };
    } catch (error) { return { records: ConsultaData.visibleRecords(seed.features || []), scope: 'base local (guardado no válido)' }; }
  }
  function coordinatesOf(feature) { return ConsultaData.toPoint(feature); }
  function eachCoordinate(coords, visit) { if (Array.isArray(coords) && typeof coords[0] === 'number') visit(coords); else if (Array.isArray(coords)) coords.forEach(item => eachCoordinate(item, visit)); }
  function boundsFor(features) { const bounds = new google.maps.LatLngBounds(); (features || []).forEach(feature => eachCoordinate(feature.geometry?.coordinates, pair => bounds.extend({ lng: pair[0], lat: pair[1] }))); return bounds; }
  function keyFor(feature) { return feature.properties?.building_id || feature.properties?.id || feature.properties?.site_id || `${ConsultaData.featureKind(feature)}-${Math.random()}`; }
  function layerVisible(kind) { return ({ boundary: state.layers.boundaries, building: state.layers.buildings, pathway: state.layers.pathways, bathroom: state.layers.bathrooms, parking: state.layers.parking })[kind] !== false; }
  function markerIcon(kind) {
    if (kind === 'bathroom') return { path: google.maps.SymbolPath.CIRCLE, fillColor: '#416bd1', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2, scale: 6 };
    return { path: google.maps.SymbolPath.CIRCLE, fillColor: '#c57a2b', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2, scale: 7 };
  }
  function styleFeature(feature) {
    const kind = feature.getProperty('category') || feature.getProperty('kind') || 'other';
    const id = feature.getProperty('__consultaId');
    if (!layerVisible(kind)) return { visible: false };
    if (kind === 'boundary') return { fillColor: '#72a982', fillOpacity: .12, strokeColor: '#32794e', strokeWeight: 3, clickable: true, zIndex: 2 };
    if (kind === 'building') return { fillColor: id === state.selected ? '#426c84' : '#7594ad', fillOpacity: id === state.selected ? .82 : .62, strokeColor: id === state.selected ? '#17435a' : '#466780', strokeWeight: id === state.selected ? 3 : 1, clickable: true, zIndex: 3 };
    if (kind === 'pathway') return { strokeColor: '#829989', strokeOpacity: .82, strokeWeight: 2, clickable: false, zIndex: 1 };
    if (kind === 'bathroom') return { icon: markerIcon(kind), clickable: true, zIndex: 8 };
    if (kind === 'parking') {
      const geometryType = feature.getGeometry()?.getType();
      if (geometryType === 'Point') return { icon: markerIcon(kind), clickable: true, zIndex: 8 };
      return { fillColor: '#e4a65f', fillOpacity: .48, strokeColor: '#b76d25', strokeWeight: 2, clickable: true, zIndex: 4 };
    }
    return { visible: false };
  }
  function addFeature(feature) {
    const source = { type: 'FeatureCollection', features: [{ ...feature, properties: { ...feature.properties, __consultaId: keyFor(feature) } }] };
    const added = state.dataLayer.addGeoJson(source)[0];
    state.mapFeatures.set(feature.properties?.__consultaId || keyFor(feature), { source: feature, mapFeature: added });
    return added;
  }
  function addLabel(feature) {
    const name = feature.properties?.name;
    const point = coordinatesOf(feature);
    if (!name || !point) return;
    const id = keyFor(feature);
    const marker = new google.maps.Marker({ map: state.layers.labels && state.layers.buildings ? state.map : null, position: { lng: point[0], lat: point[1] }, label: { text: name, color: '#18372c', fontSize: '11px', fontWeight: '600' }, title: name, clickable: true, optimized: false });
    marker.addListener('click', () => selectBuilding(feature));
    state.labels.set(id, marker);
  }
  function initMap() {
    state.map = new google.maps.Map($('map'), { center: { lat: -17.7762, lng: -63.194 }, zoom: 15, mapTypeControl: true, streetViewControl: false, fullscreenControl: true, clickableIcons: false, gestureHandling: 'greedy' });
    state.dataLayer = new google.maps.Data({ map: state.map });
    state.dataLayer.setStyle(styleFeature);
    state.dataLayer.addListener('click', event => {
      const id = event.feature.getProperty('__consultaId');
      const item = state.mapFeatures.get(id);
      if (!item) return;
      if (ConsultaData.featureKind(item.source) === 'building') selectBuilding(item.source);
      else showRecord(item.source);
    });
    [...state.sites, ...state.buildings, ...state.pathways, ...state.records].forEach(feature => { addFeature(feature); if (ConsultaData.featureKind(feature) === 'building') addLabel(feature); });
    const all = [...state.sites, ...state.buildings, ...state.pathways, ...state.records];
    const bounds = boundsFor(all);
    if (!bounds.isEmpty()) state.map.fitBounds(bounds, 30);
    $('map-status').textContent = 'Capas locales cargadas en Google Maps.';
  }
  function refreshMap() {
    if (!state.map) return;
    state.dataLayer.setStyle(styleFeature);
    state.labels.forEach(marker => marker.setMap(state.layers.labels && state.layers.buildings ? state.map : null));
  }
  function focusFeature(feature) {
    if (!state.map) return;
    const bounds = boundsFor([feature]);
    if (!bounds.isEmpty()) state.map.fitBounds(bounds, 80);
  }
  function buildingRecords(building) { return state.records.filter(record => ConsultaData.associateFacility(record, [building]).building === building); }
  function selectBuilding(building) {
    state.selected = keyFor(building);
    const associated = buildingRecords(building);
    $('map-note').textContent = 'Asociación espacial referencial por geometría; no prueba pertenencia institucional.';
    const detail = $('building-detail'); while (detail.firstChild) detail.removeChild(detail.firstChild); detail.hidden = false;
    const title = document.createElement('strong'); title.textContent = building.properties?.name || 'Edificio sin nombre'; detail.appendChild(title);
    const info = document.createElement('p'); info.textContent = `${associated.length} registro(s) asociado(s) espacialmente. Conteo disponible en la aplicación; no es un total oficial.`; detail.appendChild(info);
    const items = ConsultaData.queryRecords(associated, { category: state.intent.category, accessibility: $('access').value === 'all' ? state.intent.accessibility : $('access').value, scope: 'all', origin: state.origin });
    renderResults(items); focusFeature(building); refreshMap();
  }
  function labelFor(record) { return record.properties.category === 'bathroom' ? 'Baño' : 'Estacionamiento'; }
  function showRecord(record) { renderResults(ConsultaData.queryRecords([record], { origin: state.origin })); focusFeature(record); }
  function renderResults(items, emptyMessage) {
    const list = $('results-list'); while (list.firstChild) list.removeChild(list.firstChild); $('result-count').textContent = `${items.length} resultado(s)`;
    if (!items.length) { const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = emptyMessage || 'No hay registros que coincidan. Probá otra búsqueda, capa o estado.'; list.appendChild(empty); return; }
    items.forEach(item => {
      const p = item.feature.properties || {};
      const article = document.createElement('article'); article.className = 'result';
      const heading = document.createElement('strong'); heading.textContent = p.name || labelFor(item.feature); article.appendChild(heading);
      const meta = document.createElement('span'); meta.className = 'badge'; meta.textContent = labelFor(item.feature); article.appendChild(meta);
      const access = document.createElement('span'); access.className = 'badge'; access.textContent = ACCESS_LABEL[p.accessibility] || ACCESS_LABEL.unknown; article.appendChild(access);
      const detail = document.createElement('p');
      const distance = item.distanceMeters == null ? 'Distancia desconocida' : `≈ ${Math.round(item.distanceMeters)} m en línea recta`;
      detail.textContent = `${p.site || 'Recinto no especificado'} · ${distance}`; article.appendChild(detail);
      if (p.category === 'bathroom') {
        const floors = SurveyData.bathroomFloorSummary(p.building_floor_count);
        if (floors) { const summary = document.createElement('p'); summary.textContent = floors; article.appendChild(summary); }
      }
      const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Enfocar en mapa'; button.addEventListener('click', () => showRecord(item.feature)); article.appendChild(button);
      if (p.notes) { const note = document.createElement('p'); note.className = 'hint'; note.textContent = p.notes; article.appendChild(note); }
      list.appendChild(article);
    });
  }
  function applyQuery() {
    const query = $('search').value.trim();
    const found = ConsultaData.searchText(state.records, state.buildings, query);
    state.intent = found.plan || ConsultaData.normalizeQueryIntent(query);
    if (!found.buildings.length) { state.selected = null; $('building-detail').hidden = true; }
    const candidateRecords = found.buildings.length ? state.records.filter(record => found.buildings.some(building => ConsultaData.associateFacility(record, [building]).building === building)) : found.records.map(item => item.feature || item);
    const scope = found.buildings.length ? 'all' : state.intent.scope;
    const nearbyWithoutOrigin = scope === 'nearby' && !state.origin;
    const items = ConsultaData.queryRecords(candidateRecords, { category: state.intent.category, accessibility: $('access').value === 'all' ? state.intent.accessibility : $('access').value, scope, origin: state.origin });
    if (nearbyWithoutOrigin) $('location-status').textContent = 'Para buscar lugares cerca de vos, permití tu ubicación con “Usar mi ubicación”.';
    renderResults(items, nearbyWithoutOrigin ? 'La consulta “cerca de mi” necesita tu ubicación. Podés activarla arriba o buscar sin proximidad.' : undefined); refreshMap(); if (found.buildings.length === 1) selectBuilding(found.buildings[0]);
  }
  async function interpret() {
    const query = $('search').value.trim(); if (!query) return;
    try { const response = await fetch('/api/consulta/interpretar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: query }) }); if (!response.ok) throw new Error('interpretation unavailable'); const result = await response.json(); if (!['all', 'bathroom', 'parking'].includes(result.category) || !['all', 'yes', 'no', 'unknown'].includes(result.accessibility) || !['all', 'nearby'].includes(result.scope)) throw new Error('malformed interpretation'); state.intent = result; if (result.query) $('search').value = result.query; $('access').value = result.accessibility; applyQuery(); } catch (error) { state.intent = ConsultaData.normalizeQueryIntent(query); applyQuery(); }
  }
  function locate() { if (!navigator.geolocation) { $('location-status').textContent = 'Este navegador no ofrece ubicación; podés buscar manualmente.'; return; } $('location-status').textContent = 'Solicitando ubicación…'; navigator.geolocation.getCurrentPosition(position => { state.origin = [position.coords.longitude, position.coords.latitude]; $('location-status').textContent = `Ubicación aproximada activa (precisión indicada por el navegador: ${Math.round(position.coords.accuracy)} m).`; applyQuery(); }, () => { $('location-status').textContent = 'No se concedió la ubicación. La consulta sigue disponible sin GPS.'; }); }
  function loadGoogleMaps() {
    const key = window.GOOGLE_MAPS_API_KEY;
    if (!key || key === 'PEGAR_LA_API_KEY_AQUI') { $('map-status').textContent = 'Google Maps no está configurado; las listas siguen disponibles.'; return; }
    window.initConsultaMap = initMap;
    const script = document.createElement('script'); const source = new URL('https://maps.googleapis.com/maps/api/js'); source.searchParams.set('key', key); source.searchParams.set('callback', 'initConsultaMap'); source.searchParams.set('loading', 'async'); source.searchParams.set('v', 'weekly'); script.src = source.toString(); script.async = true; script.onerror = () => { $('map-status').textContent = 'Google Maps no pudo cargarse; las listas siguen disponibles.'; }; document.head.appendChild(script);
  }
  async function start() {
    try { const [seed, sites, buildings, pathways] = await Promise.all([getJson('data/field-survey.geojson'), getJson('data/uagrm-sites.geojson'), getJson('data/uagrm-buildings.geojson'), getJson('data/uagrm-pathways.geojson')]); const loaded = readRecords(seed); state.records = loaded.records; state.sites = sites.features || []; state.buildings = buildings.features || []; state.pathways = pathways.features || []; $('scope').textContent = `Alcance: registros ${loaded.scope}. Solo esta vista de consulta; cambios no se escriben.`; } catch (error) { $('scope').textContent = 'No se pudieron cargar las capas locales; las listas disponibles no fueron inventadas.'; }
    applyQuery(); loadGoogleMaps();
    try { const config = await getJson('/api/consulta/config'); state.gptEnabled = config.gptEnabled === true; $('interpret').hidden = !state.gptEnabled; } catch (error) { $('interpret').hidden = true; }
  }
  $('search').addEventListener('input', () => { state.intent = ConsultaData.normalizeQueryIntent($('search').value); applyQuery(); }); $('access').addEventListener('change', applyQuery); $('locate').addEventListener('click', locate); $('interpret').addEventListener('click', interpret);
  [['layer-boundaries', 'boundaries'], ['layer-buildings', 'buildings'], ['layer-labels', 'labels'], ['layer-pathways', 'pathways'], ['layer-bathrooms', 'bathrooms'], ['layer-parking', 'parking']].forEach(([id, key]) => $(id).addEventListener('change', event => { state.layers[key] = event.target.checked; refreshMap(); }));
  $('results-toggle').addEventListener('click', event => { const expanded = event.currentTarget.getAttribute('aria-expanded') === 'true'; event.currentTarget.setAttribute('aria-expanded', String(!expanded)); event.currentTarget.textContent = expanded ? 'Mostrar resultados' : 'Ocultar resultados'; $('results').classList.toggle('is-collapsed', expanded); });
  $('results-toggle').closest('.results').id = 'results';
  start();
  if (typeof module !== 'undefined' && module.exports) module.exports = { readRecords };
})();
