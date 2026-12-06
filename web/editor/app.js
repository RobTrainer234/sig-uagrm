const MAP_CENTER = { lat: -17.7762, lng: -63.194 };
const HIDDEN_BASEMAP = [{ featureType: 'all', elementType: 'all', stylers: [{ visibility: 'off' }] }];
const STORAGE_KEY = 'uagrm-field-survey-v1';
const FIELD_SEED_REVISION = 'bathroom-parking-veterinaria-v3';
const LEGACY_FIELD_SEED_REVISION = 'bathroom-points-v1';
const PRIOR_FIELD_SEED_REVISION = 'bathroom-parking-v2';
const OLD_PARKING_SEED_ID = 'uagrm-cu-parking-gps-01';
const PENDING_VERIFICATION_PARKING_ID = 'uagrm-veterinaria-parking-05';
const FIELD_SEED_POINTS = {
  'uagrm-cu-hombres-gps-01': [-63.1951015, -17.7764329],
  'uagrm-cu-mujeres-gps-01': [-63.1950743, -17.7764243]
};
const layerVisibility = { boundary: true, building: true, pathway: false, bathroom: true, parking: true, 'campus-marker': true };
let map;
let infoWindow;
let allFeatures = [];
let siteFeaturesList = [];
let buildingFeaturesList = [];
let pathwayData = { type: 'FeatureCollection', features: [] };
let fieldSurvey = SurveyData.emptyCollection();
let fieldMapFeatures = [];
let parkingBadgeMarkers = [];
let centralBounds;
let siteBounds = new Map();
let surveyMode = null;
let pendingParking = [];
let pendingVertexMarkers = [];
let rubberBandLine = null;
let pendingGeometry = null;
let pendingEntrance = undefined;
let pendingDrawingMethod = null;
let lastInterpretation = null;
let editingRecordId = null;
let editingOriginalProperties = null;
let temporaryShape = null;
let userOrigin = null;
let originMarker = null;
let routeOverlay = null;
let drawingSurface = null;
let drawingProjection = null;
let drawingProjectionReady = false;
let freehandActivationToken = 0;
let freehandPoints = [];
let freehandPointerId = null;
let freehandPreview = null;
let freehandHaloPreview = null;
let freehandFillPreview = null;
let freehandClosePreview = null;
let rectangleModel = null;
let rectangleSvg = null;
let rectanglePointerId = null;
let rectangleDrag = null;
let rectangleHandles = [];
let deformPoints = [];
let deformOriginalPoints = [];
let deformOriginalCoordinates = [];
let deformSvg = null;
let deformVertexHandles = [];
let deformMidHandles = [];
let gestureHandlingBeforeDrawing = null;
let doubleClickZoomBeforeDrawing = null;

function initMap() {
  map = new google.maps.Map(document.getElementById('map'), {
    center: MAP_CENTER,
    zoom: 16,
    mapTypeId: google.maps.MapTypeId.ROADMAP,
    styles: HIDDEN_BASEMAP,
    backgroundColor: '#f4f6f2',
    mapTypeControl: false,
    streetViewControl: false,
    fullscreenControl: true,
    clickableIcons: false,
    gestureHandling: 'greedy'
  });
  infoWindow = new google.maps.InfoWindow();
  initializeDrawingProjection();
  map.data.setStyle(styleFeature);
  map.data.addListener('click', showFeatureInfo);
  map.addListener('click', handleMapClick);
  map.addListener('mousemove', handleMapMouseMove);
  map.addListener('dblclick', handleMapDoubleClick);
  bindControls();
  return loadAllData();
}
window.initMap = initMap;

function kindOf(properties) { return properties.category || properties.kind || 'other'; }
function isPendingVerificationFeature(feature) {
  return feature.getProperty('id') === PENDING_VERIFICATION_PARKING_ID;
}
function styleFeature(feature) {
  const kind = kindOf({ category: feature.getProperty('category'), kind: feature.getProperty('kind') });
  if (isPendingVerificationFeature(feature)) return { visible: false, clickable: false };
  if (layerVisibility[kind] === false) return { visible: false };
  if (kind === 'boundary') return { fillColor: '#72a982', fillOpacity: 0.12, strokeColor: '#32794e', strokeOpacity: 0.95, strokeWeight: 3, clickable: true, zIndex: 2 };
  if (kind === 'building') return { fillColor: '#7594ad', fillOpacity: 0.68, strokeColor: '#466780', strokeOpacity: 0.95, strokeWeight: 1, clickable: true, zIndex: 3 };
  if (kind === 'pathway') return { strokeColor: '#829989', strokeOpacity: 0.82, strokeWeight: 1.5, clickable: true, zIndex: 1 };
  if (kind === 'bathroom') return { icon: { path: google.maps.SymbolPath.CIRCLE, fillColor: '#416bd1', fillOpacity: 1, strokeColor: '#ffffff', strokeWeight: 1, scale: 4 }, clickable: true, zIndex: 8 };
  if (kind === 'parking') {
    if (feature.getGeometry()?.getType() === 'Point') return { icon: markerSymbol('#c57a2b', 'P'), clickable: true, zIndex: 8 };
    return { fillColor: '#e4a65f', fillOpacity: 0.48, strokeColor: '#b76d25', strokeOpacity: 1, strokeWeight: 2, clickable: true, zIndex: 4 };
  }
  if (kind === 'campus-marker') return { icon: markerSymbol('#8057a5', 'F'), clickable: true, zIndex: 7 };
  return { visible: false };
}
function markerSymbol(color, label, scale = 10) {
  return {
    path: google.maps.SymbolPath.CIRCLE,
    fillColor: color,
    fillOpacity: 1,
    strokeColor: '#ffffff',
    strokeWeight: 2,
    scale,
    label: label ? { text: label, color: '#ffffff', fontSize: '10px', fontWeight: '700' } : undefined
  };
}
function clearMapItem(item) {
  if (item && typeof item.setMap === 'function') item.setMap(null);
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function parkingTypeLabel(value) {
  return ({ cars: 'Autos', motorcycles: 'Motos', mixed: 'Mixto (autos y motos)', bikes: 'Bicicletas' })[value] || '';
}
function buildFeatureInfoHtml(properties) {
  const title = properties.name || properties.ref || (properties.category === 'bathroom' ? 'Baño' : properties.category === 'parking' ? 'Estacionamiento' : 'Ubicación');
  const rows = [
    properties.site && `Recinto: ${siteLabel(properties.site)}`,
    properties.building && `Tipo de edificio: ${properties.building}`,
    properties.levels && `Niveles: ${properties.levels}`,
    properties.area_m2 && `Superficie: ${Math.round(properties.area_m2)} m²`,
    properties.parking_type && `Tipo: ${parkingTypeLabel(properties.parking_type)}`,
    properties.capacity ? `Capacidad: ${properties.capacity} plazas` : (properties.estimated_capacity ? `Capacidad estimada: ~${properties.estimated_capacity} plazas` : ''),
    properties.accessibility && `Accesibilidad: ${accessibilityLabel(properties.accessibility)}`,
    properties.category === 'bathroom' && SurveyData.bathroomFloorSummary(properties.building_floor_count),
    properties.notes,
    properties.verification && `Verificación: ${properties.verification}`,
    properties.survey_date && `Relevado: ${properties.survey_date}`
  ].filter(Boolean).map(value => `<div>${escapeHtml(value)}</div>`).join('');
  const source = properties.osm_url
    ? `<a href="${escapeHtml(properties.osm_url)}" target="_blank" rel="noreferrer">Fuente OSM ${escapeHtml(properties.osm_id)}</a>`
    : escapeHtml(properties.source || 'Relevamiento de campo');
  return `<div class="popup-title">${escapeHtml(title)}</div><div class="popup-meta">${rows}<div>${source}</div></div>`;
}
function showFeatureInfo(event) {
  if (handleBathroomOverlayClick(event)) return;
  const properties = {};
  event.feature.forEachProperty((value, name) => { properties[name] = value; });
  infoWindow.setContent(buildFeatureInfoHtml(properties));
  infoWindow.setPosition(event.latLng);
  infoWindow.open({ map });
}
function handleBathroomOverlayClick(event) {
  if (surveyMode !== 'bathroom') return false;
  event?.stop?.();
  handleMapClick(event);
  return true;
}
async function loadCollection(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}
async function loadOptionalCollection(url) {
  try {
    return await loadCollection(url);
  } catch (error) {
    console.warn(`Optional layer unavailable: ${url}`, error);
    return { type: 'FeatureCollection', features: [] };
  }
}
async function loadAllData() {
  const status = document.getElementById('map-status');
  try {
    const [campus, otherSites, paths, fieldSeed, sites, buildings] = await Promise.all([
      loadCollection('data/uagrm-campus.geojson'),
      loadCollection('data/uagrm-other-sites.geojson'),
      loadCollection('data/uagrm-pathways.geojson'),
      loadCollection('data/field-survey.geojson'),
      loadCollection('data/uagrm-sites.geojson'),
      loadOptionalCollection('data/uagrm-buildings.geojson')
    ]);
    pathwayData = paths;
    siteFeaturesList = sites.features || [];
    buildingFeaturesList = buildings.features || [];
    siteBounds = new Map(sites.features.map(site => [site.properties.site_id, boundsForFeatures([site])]));
    const centralFeatures = campus.features.filter(feature => !['boundary', 'building'].includes(feature.properties?.kind));
    const retainedOtherSites = otherSites.features.filter(feature => !['campus-marker', 'building'].includes(feature.properties?.kind));
    allFeatures = [...sites.features, ...buildings.features, ...centralFeatures, ...retainedOtherSites, ...paths.features];
    allFeatures.forEach(feature => map.data.addGeoJson({ type: 'FeatureCollection', features: [feature] }));
    centralBounds = boundsForFeatures(sites.features.filter(feature => ['CAMPUS', 'MODULOS'].includes(feature.properties?.site_id)));
    fieldSurvey = readStoredSurvey(fieldSeed);
    refreshFieldLayer();
    renderInventory();
    updateCounts();
    if (centralBounds && !centralBounds.isEmpty()) map.fitBounds(centralBounds, 28);
    status.textContent = '';
    status.classList.add('hidden');
  } catch (error) {
    console.error(error);
    status.textContent = 'No se pudieron cargar las capas locales. Revisá que la app esté abierta desde un servidor web.';
    status.classList.add('error');
  }
}
function readStoredSurvey(fallback) {
  try {
    const seeded = SurveyData.validateCollection(fallback);
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return seeded;
    const upgraded = migrateFieldSeed(SurveyData.validateCollection(JSON.parse(saved)), seeded);
    return SurveyData.migrateRegionalFacilities(upgraded, seeded);
  } catch (error) {
    console.warn('Stored survey data is invalid or local storage is unavailable.', error);
    showStatus('No se pudo leer el relevamiento guardado; se cargó el archivo base vacío.', 'error');
    return SurveyData.validateCollection(fallback);
  }
}
function migrateFieldSeed(saved, fallback) {
  const revision = saved.field_seed_revision;
  if (revision === FIELD_SEED_REVISION) return saved;
  if (Object.prototype.hasOwnProperty.call(saved, 'field_seed_revision') &&
      ![LEGACY_FIELD_SEED_REVISION, PRIOR_FIELD_SEED_REVISION].includes(revision)) return saved;

  const seedFeatures = fallback.features.filter(feature => {
    const id = feature.properties.id;
    if (!revision) return true;
    if (revision === LEGACY_FIELD_SEED_REVISION) return id === OLD_PARKING_SEED_ID;
    if (revision === PRIOR_FIELD_SEED_REVISION) return id.startsWith('uagrm-veterinaria-parking-');
    return false;
  });
  const savedIds = new Set(saved.features.map(feature => feature.properties.id));
  const additions = seedFeatures.filter(feature => !savedIds.has(feature.properties.id));
  const merged = SurveyData.mergeCollections(saved, { type: 'FeatureCollection', features: additions });
  return { ...merged, field_seed_revision: FIELD_SEED_REVISION };
}
function boundsForFeatures(features) {
  const bounds = new google.maps.LatLngBounds();
  const visit = coordinates => {
    if (typeof coordinates?.[0] === 'number' && typeof coordinates?.[1] === 'number') {
      bounds.extend({ lat: coordinates[1], lng: coordinates[0] });
      return;
    }
    if (Array.isArray(coordinates)) coordinates.forEach(visit);
  };
  features.forEach(feature => visit(feature.geometry?.coordinates));
  return bounds;
}
function setMapStyleMode(style) {
  if (!map) return;
  if (style === 'gis') map.setOptions({ mapTypeId: google.maps.MapTypeId.ROADMAP, styles: HIDDEN_BASEMAP });
  else if (style === 'roadmap') map.setOptions({ mapTypeId: google.maps.MapTypeId.ROADMAP, styles: [] });
  else map.setOptions({ mapTypeId: google.maps.MapTypeId.SATELLITE, styles: [] });
  const select = document.getElementById('map-style');
  if (select && select.value !== style) select.value = style;
  updateSatelliteToggleButton();
}
function updateSatelliteToggleButton() {
  const button = document.getElementById('toggle-satellite-draw');
  if (!button) return;
  const current = document.getElementById('map-style')?.value || 'gis';
  const isSatellite = current === 'satellite';
  button.textContent = isSatellite ? 'Capas SIG' : 'Satélite';
  button.classList.toggle('active', isSatellite);
}
function bindControls() {
  const layerIds = { 'show-boundaries': 'boundary', 'show-buildings': 'building', 'show-pathways': 'pathway', 'show-bathrooms': 'bathroom', 'show-parking': 'parking' };
  Object.entries(layerIds).forEach(([inputId, kind]) => {
    document.getElementById(inputId).addEventListener('change', event => {
      layerVisibility[kind] = event.target.checked;
      map.data.setStyle(styleFeature);
      if (kind === 'parking') syncParkingBadgesVisibility();
    });
  });
  document.getElementById('map-style').addEventListener('change', event => {
    setMapStyleMode(event.target.value);
  });
  document.querySelectorAll('.site-button').forEach(button => {
    button.addEventListener('click', () => {
      document.querySelectorAll('.site-button').forEach(item => item.classList.toggle('active', item === button));
      const bounds = siteBounds.get(button.dataset.site);
      if (bounds && !bounds.isEmpty()) map.fitBounds(bounds, 28);
    });
  });
  document.getElementById('add-bathroom').addEventListener('click', () => startSurvey('bathroom'));
  document.getElementById('add-parking').addEventListener('click', () => startSurvey('parking'));
  const freehandControl = document.getElementById('add-freehand-parking');
  freehandControl.addEventListener('click', () => startSurvey('parking-freehand'));
  document.getElementById('add-rectangle-parking').addEventListener('click', () => startSurvey('parking-rectangle'));
  // Projection readiness is checked at click time; this control must remain retryable.
  freehandControl.disabled = false;
  document.getElementById('undo-parking-point').addEventListener('click', undoLastParkingVertex);
  document.getElementById('finish-parking').addEventListener('click', finishParkingShape);
  document.getElementById('cancel-survey').addEventListener('click', cancelSurvey);
  document.getElementById('toolbar-undo-vertex').addEventListener('click', undoLastParkingVertex);
  document.getElementById('toolbar-finish-parking').addEventListener('click', finishParkingShape);
  document.getElementById('confirm-polygon-edit').addEventListener('click', confirmPolygonAdjustment);
  document.getElementById('deform-rectangle').addEventListener('click', startRectangleDeformation);
  document.getElementById('toolbar-cancel-draw').addEventListener('click', cancelSurvey);
  document.getElementById('toggle-satellite-draw').addEventListener('click', () => {
    const current = document.getElementById('map-style')?.value || 'gis';
    setMapStyleMode(current === 'satellite' ? 'gis' : 'satellite');
  });
  document.getElementById('adjust-polygon').addEventListener('click', startPolygonAdjustment);
  document.getElementById('use-suggested-name').addEventListener('click', () => {
    if (lastInterpretation?.suggestedName) {
      document.getElementById('facility-name').value = lastInterpretation.suggestedName;
    }
  });
  document.getElementById('pick-parking-entrance').addEventListener('click', startParkingEntranceSelection);
  document.getElementById('locate-me').addEventListener('click', locateMe);
  document.getElementById('pick-origin').addEventListener('click', startOriginSelection);
  document.getElementById('clear-route').addEventListener('click', clearRoute);
  document.getElementById('facility-form').addEventListener('submit', saveFacility);
  document.getElementById('facility-bathroom-floors').addEventListener('input', updateBathroomFloorSummary);
  document.getElementById('discard-facility').addEventListener('click', closeFacilityDialog);
  document.getElementById('close-dialog').addEventListener('click', closeFacilityDialog);
  document.getElementById('facility-dialog').addEventListener('cancel', event => {
    event.preventDefault();
    closeFacilityDialog();
  });
  document.getElementById('export-data').addEventListener('click', exportSurvey);
  document.getElementById('import-data').addEventListener('click', () => document.getElementById('import-file').click());
  document.getElementById('import-file').addEventListener('change', importSurvey);
  document.getElementById('record-filter').addEventListener('change', renderInventory);
  document.getElementById('inventory-body').addEventListener('click', handleInventoryClick);
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('keydown', handleDrawingKeyDown);
  }
}
function handleDrawingKeyDown(event) {
  if (!surveyMode) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    cancelSurvey();
    return;
  }
  if (surveyMode === 'parking' && (event.key === 'Backspace' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z'))) {
    if (document.getElementById('facility-dialog')?.open) return;
    event.preventDefault();
    undoLastParkingVertex();
  }
}
function handleMapClick(event) {
  if (!event?.latLng) return;
  if (surveyMode === 'origin') {
    setOrigin([event.latLng.lng(), event.latLng.lat()], 'Punto marcado en el mapa');
    finishSurveyMode();
    return;
  }
  if (surveyMode === 'parking-entrance') {
    pendingEntrance = [event.latLng.lng(), event.latLng.lat()];
    finishSurveyMode();
    reopenParkingDialog();
    showStatus('Punto de entrada marcado.', 'success');
    return;
  }
  if (surveyMode === 'bathroom') {
    if (document.getElementById('facility-dialog').open) return;
    pendingGeometry = { type: 'Point', coordinates: [event.latLng.lng(), event.latLng.lat()] };
    temporaryShape = new google.maps.Marker({ map, position: event.latLng, icon: markerSymbol('#416bd1', 'B'), title: 'Baño pendiente de guardar', clickable: false });
    openFacilityDialog('bathroom');
  } else if (surveyMode === 'parking') {
    pendingParking.push(event.latLng);
    drawPendingParking();
    updatePointDrawingMetrics();
  }
}
function handleMapMouseMove(event) {
  if (surveyMode !== 'parking' || !pendingParking.length || !event?.latLng) return;
  const path = pendingParking.length >= 2
    ? [pendingParking[pendingParking.length - 1], event.latLng, pendingParking[0]]
    : [pendingParking[0], event.latLng];
  clearMapItem(rubberBandLine);
  rubberBandLine = new google.maps.Polyline({
    map,
    path,
    strokeColor: '#b76d25',
    strokeOpacity: 0.55,
    strokeWeight: 2,
    clickable: false,
    zIndex: 10
  });
}
function handleMapDoubleClick(event) {
  if (surveyMode !== 'parking' || pendingParking.length < 3) return;
  if (event?.stop) event.stop();
  finishParkingShape();
}
function undoLastParkingVertex() {
  if (surveyMode !== 'parking' || !pendingParking.length) return;
  pendingParking.pop();
  clearMapItem(rubberBandLine);
  rubberBandLine = null;
  drawPendingParking();
  updatePointDrawingMetrics();
}
function updatePointDrawingMetrics() {
  const count = pendingParking.length;
  const canClose = count >= 3;
  document.getElementById('finish-parking').disabled = !canClose;
  document.getElementById('toolbar-finish-parking').disabled = !canClose;
  document.getElementById('undo-parking-point').disabled = count === 0;
  document.getElementById('toolbar-undo-vertex').disabled = count === 0;

  let metricsText = `Vértices: ${count}`;
  if (canClose && typeof PolygonInterpreter !== 'undefined') {
    const coords = pendingParking.map(p => [p.lng(), p.lat()]);
    const info = PolygonInterpreter.interpretParkingPolygon(coords, getInterpreterContext());
    if (info.valid) {
      metricsText = `${count} vértices · ${Math.round(info.areaM2)} m² · ~${info.estimatedCapacity} plazas`;
      setHint(`${metricsText}. Tocá otro vértice, arrastralos para ajustar, o cerrá el polígono (doble clic o clic en “E”).`);
    } else {
      metricsText = `${count} vértices · ¡bordes se cruzan!`;
      setHint(info.error);
    }
  } else {
    setHint(`Vértices: ${count}. Marcá al menos 3 esquinas del estacionamiento; la primera (“E”) indica la entrada.`);
  }
  document.getElementById('draw-metrics').textContent = metricsText;
}
function getInterpreterContext() {
  return {
    sites: siteFeaturesList,
    buildings: buildingFeaturesList,
    pathways: pathwayData,
    existingParking: fieldSurvey.features,
    excludeId: editingRecordId
  };
}
function showDrawingToolbar(mode) {
  const toolbar = document.getElementById('drawing-toolbar');
  const badge = document.getElementById('draw-mode-badge');
  const undoBtn = document.getElementById('toolbar-undo-vertex');
  const finishBtn = document.getElementById('toolbar-finish-parking');
  const confirmEditBtn = document.getElementById('confirm-polygon-edit');
  const metrics = document.getElementById('draw-metrics');
  if (!toolbar) return;
  toolbar.hidden = false;
  updateSatelliteToggleButton();
  undoBtn.hidden = mode !== 'parking';
  finishBtn.hidden = mode !== 'parking';
  confirmEditBtn.hidden = !['parking-edit', 'parking-rectangle', 'parking-deform'].includes(mode);
  confirmEditBtn.textContent = mode === 'parking-rectangle' ? 'Confirmar rectángulo' : 'Confirmar polígono';
  const deformBtn = document.getElementById('deform-rectangle');
  if (deformBtn) deformBtn.hidden = mode !== 'parking-rectangle';
  if (mode === 'parking') {
    badge.textContent = 'POR PUNTOS';
    metrics.textContent = 'Tocá el mapa para marcar la entrada (“E”) y las esquinas';
  } else if (mode === 'parking-freehand') {
    badge.textContent = 'MANO ALZADA';
    metrics.textContent = 'Mantené presionado y trazá el contorno completo';
  } else if (mode === 'parking-edit') {
    badge.textContent = 'EDITAR POLÍGONO';
    metrics.textContent = 'Arrastrá los vértices para ajustar el contorno';
  } else if (mode === 'parking-rectangle') {
    badge.textContent = 'RECTÁNGULO';
    metrics.textContent = 'Arrastrá las esquinas o el cuerpo para ajustar el parqueo';
  } else if (mode === 'parking-deform') {
    badge.textContent = 'DEFORMAR POLÍGONO';
    metrics.textContent = 'Arrastrá vértices; tocá un punto medio para agregarlo';
  } else if (mode === 'parking-entrance') {
    badge.textContent = 'ENTRADA';
    metrics.textContent = 'Tocá el mapa para marcar el punto de entrada';
  }
}
function hideDrawingToolbar() {
  const toolbar = document.getElementById('drawing-toolbar');
  if (toolbar) toolbar.hidden = true;
}
function startSurvey(category) {
  cancelSurvey();
  surveyMode = category;
  document.getElementById('cancel-survey').hidden = false;
  if (category === 'bathroom') {
    infoWindow?.close?.();
    setHint('Tocá el mapa en la entrada del baño. Podés mover o acercar el mapa antes de marcar.');
  } else if (category === 'parking-freehand') {
    setHint('Mantené presionado y trazá el perímetro completo. Al soltar se cierra, se interpreta y se previsualiza.');
    document.getElementById('add-freehand-parking').setAttribute('aria-pressed', 'true');
    showDrawingToolbar('parking-freehand');
    beginFreehandDrawing();
  } else if (category === 'parking-rectangle') {
    startRectangleDrawing();
  } else if (category === 'parking') {
    suspendDoubleClickZoom();
    document.getElementById('finish-parking').hidden = false;
    document.getElementById('finish-parking').disabled = true;
    document.getElementById('undo-parking-point').hidden = false;
    document.getElementById('undo-parking-point').disabled = true;
    showDrawingToolbar('parking');
    setHint('Empezá marcando la entrada del estacionamiento (“E”); después tocá las esquinas para dibujar el contorno.');
  }
}
function suspendDoubleClickZoom() {
  if (!map || doubleClickZoomBeforeDrawing !== null) return;
  doubleClickZoomBeforeDrawing = typeof map.get === 'function' ? map.get('disableDoubleClickZoom') : false;
  try { map.setOptions({ disableDoubleClickZoom: true }); } catch (error) { doubleClickZoomBeforeDrawing = null; }
}
function restoreDoubleClickZoom() {
  if (!map || doubleClickZoomBeforeDrawing === null) return;
  const previous = doubleClickZoomBeforeDrawing;
  doubleClickZoomBeforeDrawing = null;
  try { map.setOptions({ disableDoubleClickZoom: Boolean(previous) }); } catch (error) { console.error(error); }
}
function suspendMapGestures() {
  if (gestureHandlingBeforeDrawing !== null) return;
  gestureHandlingBeforeDrawing = typeof map.get === 'function' ? map.get('gestureHandling') : 'greedy';
  if (gestureHandlingBeforeDrawing === undefined) gestureHandlingBeforeDrawing = 'greedy';
  try {
    map.setOptions({ gestureHandling: 'none' });
  } catch (error) {
    gestureHandlingBeforeDrawing = null;
    throw error;
  }
}
function restoreMapGestures() {
  if (gestureHandlingBeforeDrawing === null) return;
  const previous = gestureHandlingBeforeDrawing;
  gestureHandlingBeforeDrawing = null;
  try { map.setOptions({ gestureHandling: previous }); } catch (error) { console.error(error); }
}
function initializeDrawingProjection() {
  if (drawingProjection || !map) return;
  try {
    const projectionOverlay = new google.maps.OverlayView();
    projectionOverlay.onAdd = function () {};
    projectionOverlay.draw = function () {
      const projection = projectionOverlay.getProjection();
      drawingProjectionReady = Boolean(projection && typeof projection.fromContainerPixelToLatLng === 'function');
    };
    projectionOverlay.onRemove = function () { drawingProjectionReady = false; };
    drawingProjection = projectionOverlay;
    drawingProjection.setMap(map);
  } catch (error) {
    drawingProjection = null;
    drawingProjectionReady = false;
    console.warn('Freehand drawing projection unavailable; keeping drawing retryable.', error);
  }
}
function getDrawingProjection() {
  const projection = drawingProjection?.getProjection?.();
  return projection && typeof projection.fromContainerPixelToLatLng === 'function' ? projection : null;
}
function waitForDrawingProjection(token, timeoutMs = 3000) {
  const started = Date.now();
  return new Promise(resolve => {
    const check = () => {
      if (token !== freehandActivationToken || surveyMode !== 'parking-freehand') return resolve(null);
      const projection = getDrawingProjection();
      if (projection) return resolve(projection);
      if (Date.now() - started >= timeoutMs) return resolve(null);
      window.setTimeout(check, 50);
    };
    check();
  });
}
async function beginFreehandDrawing() {
  const drawingLayer = document.getElementById('drawing-layer');
  const token = ++freehandActivationToken;
  try {
    initializeDrawingProjection();
    let projection = getDrawingProjection();
    if (!projection) {
      showStatus('El mapa está preparando la superficie de dibujo…', 'info');
      setHint('Esperando la superficie de dibujo. Podés cancelar o esperar; el mapa sigue navegable.');
      projection = await waitForDrawingProjection(token);
    }
    if (!projection || token !== freehandActivationToken || surveyMode !== 'parking-freehand') {
      if (token === freehandActivationToken && surveyMode === 'parking-freehand') {
        finishSurveyMode();
        showStatus('No se pudo preparar la superficie de dibujo. Verificá el mapa y volvé a intentarlo.', 'error');
      }
      return;
    }
    drawingProjectionReady = true;
    const control = document.getElementById('add-freehand-parking');
    if (control?.setAttribute) control.setAttribute('aria-pressed', 'true');
    showStatus('Dibujo listo: mantené presionado y trazá el perímetro.', 'info');
    suspendMapGestures();
    drawingSurface = document.createElement('div');
    drawingSurface.className = 'freehand-surface';
    drawingSurface.setAttribute('aria-label', 'Superficie para dibujar el perímetro');
    drawingLayer.append(drawingSurface);
    drawingSurface.addEventListener('pointerdown', handleFreehandPointerDown);
    drawingSurface.addEventListener('pointermove', handleFreehandPointerMove);
    drawingSurface.addEventListener('pointerup', handleFreehandPointerUp);
    drawingSurface.addEventListener('pointercancel', handleFreehandPointerCancel);
    drawingSurface.addEventListener('lostpointercapture', handleFreehandPointerCancel);
    const svgNamespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNamespace, 'svg');
    svg.setAttribute('class', 'freehand-preview');
    svg.setAttribute('aria-hidden', 'true');
    const fillPoly = document.createElementNS(svgNamespace, 'polygon');
    fillPoly.setAttribute('class', 'freehand-preview-fill');
    const halo = document.createElementNS(svgNamespace, 'polyline');
    halo.setAttribute('class', 'freehand-preview-halo');
    const polyline = document.createElementNS(svgNamespace, 'polyline');
    polyline.setAttribute('class', 'freehand-preview-line');
    const closeLine = document.createElementNS(svgNamespace, 'line');
    closeLine.setAttribute('class', 'freehand-preview-close');
    svg.append(fillPoly, halo, polyline, closeLine);
    drawingSurface.append(svg);
    freehandPreview = polyline;
    freehandHaloPreview = halo;
    freehandFillPreview = fillPoly;
    freehandClosePreview = closeLine;
  } catch (error) {
    if (drawingSurface) { drawingSurface.remove(); drawingSurface = null; }
    restoreMapGestures();
    finishSurveyMode();
    showStatus('No se pudo activar el dibujo. Podés intentarlo nuevamente.', 'error');
  }
}
function screenPoint(event) {
  const rect = document.getElementById('map').getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}
function updateFreehandPreview() {
  const pointsAttr = freehandPoints.map(point => `${point.x},${point.y}`).join(' ');
  if (freehandPreview) freehandPreview.setAttribute('points', pointsAttr);
  if (freehandHaloPreview) freehandHaloPreview.setAttribute('points', pointsAttr);
  if (freehandFillPreview) {
    freehandFillPreview.setAttribute('points', freehandPoints.length >= 3 ? pointsAttr : '');
  }
  if (freehandClosePreview) {
    if (freehandPoints.length >= 2) {
      const first = freehandPoints[0];
      const last = freehandPoints[freehandPoints.length - 1];
      freehandClosePreview.setAttribute('x1', String(last.x));
      freehandClosePreview.setAttribute('y1', String(last.y));
      freehandClosePreview.setAttribute('x2', String(first.x));
      freehandClosePreview.setAttribute('y2', String(first.y));
    } else {
      freehandClosePreview.setAttribute('x1', '0');
      freehandClosePreview.setAttribute('y1', '0');
      freehandClosePreview.setAttribute('x2', '0');
      freehandClosePreview.setAttribute('y2', '0');
    }
  }
  const metrics = document.getElementById('draw-metrics');
  if (metrics && surveyMode === 'parking-freehand' && freehandPoints.length > 1) {
    metrics.textContent = `Trazando contorno (${freehandPoints.length} muestras)… soltá para cerrar`;
  }
}
function addFreehandPoint(point, terminal = false) {
  const previous = freehandPoints[freehandPoints.length - 1];
  if (previous && Math.hypot(point.x - previous.x, point.y - previous.y) < 3) return false;
  if (freehandPoints.length >= Freehand.MAX_POINTS) {
    if (Math.hypot(point.x - freehandPoints[0].x, point.y - freehandPoints[0].y) <= 12) return false;
    if (terminal) throw new Error('El trazo superó el límite de puntos; volvé a dibujar un contorno más simple.');
    return false;
  }
  freehandPoints.push(point);
  updateFreehandPreview();
  return true;
}
function handleFreehandPointerDown(event) {
  if (surveyMode !== 'parking-freehand' || !getDrawingProjection()) return;
  event.preventDefault();
  event.stopPropagation();
  freehandPointerId = event.pointerId;
  freehandPoints = [screenPoint(event)];
  updateFreehandPreview();
  drawingSurface.setPointerCapture(event.pointerId);
}
function handleFreehandPointerMove(event) {
  if (event.pointerId !== freehandPointerId) return;
  event.preventDefault();
  event.stopPropagation();
  addFreehandPoint(screenPoint(event));
}
function exitFreehandDrawing(retryMessage) {
  if (drawingSurface) { drawingSurface.remove(); drawingSurface = null; }
  freehandPointerId = null;
  freehandPoints = [];
  freehandPreview = null;
  freehandHaloPreview = null;
  freehandFillPreview = null;
  freehandClosePreview = null;
  clearMapItem(temporaryShape);
  temporaryShape = null;
  pendingGeometry = null;
  finishSurveyMode();
  if (retryMessage) setHint(retryMessage);
}
function handleFreehandPointerUp(event) {
  if (event.pointerId !== freehandPointerId) return;
  event.preventDefault();
  event.stopPropagation();
  try {
    addFreehandPoint(screenPoint(event), true);
    const points = freehandPoints;
    freehandPointerId = null;
    freehandPoints = [];
    freehandPreview = null;
    freehandHaloPreview = null;
    freehandFillPreview = null;
    freehandClosePreview = null;
    const ring = Freehand.finishStroke(points);
    const projection = drawingProjection.getProjection();
    if (!projection) throw new Error('La proyección del mapa todavía no está disponible; volvé a intentarlo.');
    const rawCoordinates = ring.map(point => {
      const latLng = projection.fromContainerPixelToLatLng(new google.maps.Point(point.x, point.y));
      return [latLng.lng(), latLng.lat()];
    });
    const coordinates = typeof PolygonInterpreter !== 'undefined'
      ? PolygonInterpreter.simplifyRing(rawCoordinates, 1.2)
      : rawCoordinates;
    pendingGeometry = { type: 'Polygon', coordinates: [coordinates] };
    pendingEntrance = null;
    pendingDrawingMethod = 'freehand';
    drawPendingFreehand(coordinates);
    restoreMapGestures();
    drawingSurface.remove();
    drawingSurface = null;
    finishSurveyMode();
    openFacilityDialog('parking', true);
  } catch (error) {
    exitFreehandDrawing('Contorno inválido. Hacé clic en “Dibujar a mano alzada” para intentar nuevamente.');
    showStatus(error.message, 'error');
  }
}
function handleFreehandPointerCancel(event) {
  if (event.pointerId === freehandPointerId) {
    event.preventDefault();
    event.stopPropagation();
    exitFreehandDrawing('Dibujo cancelado. Hacé clic en “Dibujar a mano alzada” para intentar nuevamente.');
    showStatus('Dibujo cancelado. Podés intentarlo nuevamente.', 'info');
  }
}
function drawPendingFreehand(coordinates, editable = false) {
  clearMapItem(temporaryShape);
  temporaryShape = new google.maps.Polygon({
    map,
    paths: coordinates.map(([lng, lat]) => ({ lng, lat })),
    strokeColor: '#b76d25',
    strokeWeight: 3,
    fillColor: '#e4a65f',
    fillOpacity: 0.34,
    editable,
    draggable: editable,
    clickable: editable
  });
}
function clearPendingVertexMarkers() {
  pendingVertexMarkers.forEach(clearMapItem);
  pendingVertexMarkers = [];
  clearMapItem(rubberBandLine);
  rubberBandLine = null;
}
function drawPendingParking() {
  clearMapItem(temporaryShape);
  temporaryShape = null;
  clearPendingVertexMarkers();

  pendingParking.forEach((latLng, index) => {
    const isStart = index === 0;
    const marker = new google.maps.Marker({
      map,
      position: latLng,
      draggable: true,
      icon: isStart
        ? markerSymbol('#276143', 'E', 10)
        : { path: google.maps.SymbolPath.CIRCLE, fillColor: '#ffffff', fillOpacity: 1, strokeColor: '#b76d25', strokeWeight: 2.5, scale: 6 },
      title: isStart ? 'Entrada / inicio (clic para cerrar cuando haya ≥3 vértices)' : `Vértice ${index + 1} (arrastrá para mover)`,
      zIndex: isStart ? 12 : 11
    });
    if (typeof marker.addListener === 'function') {
      marker.addListener('drag', event => {
        if (!event?.latLng) return;
        pendingParking[index] = event.latLng;
        updateTemporaryParkingShapeOnly();
      });
      marker.addListener('dragend', () => updatePointDrawingMetrics());
      if (isStart) {
        marker.addListener('click', () => {
          if (surveyMode === 'parking' && pendingParking.length >= 3) finishParkingShape();
        });
      }
    }
    pendingVertexMarkers.push(marker);
  });

  updateTemporaryParkingShapeOnly();
}
function updateTemporaryParkingShapeOnly() {
  clearMapItem(temporaryShape);
  if (pendingParking.length >= 3) {
    temporaryShape = new google.maps.Polygon({ map, paths: pendingParking, strokeColor: '#b76d25', strokeWeight: 2.5, fillColor: '#e4a65f', fillOpacity: 0.28, clickable: false });
  } else if (pendingParking.length === 2) {
    temporaryShape = new google.maps.Polyline({ map, path: pendingParking, strokeColor: '#b76d25', strokeWeight: 3, clickable: false });
  } else {
    temporaryShape = null;
  }
}
function finishParkingShape() {
  if (pendingParking.length < 3) return;
  const rawRing = pendingParking.map(point => [point.lng(), point.lat()]);
  if (typeof PolygonInterpreter !== 'undefined') {
    const check = PolygonInterpreter.interpretParkingPolygon(rawRing, getInterpreterContext());
    if (!check.valid) {
      showStatus(check.error, 'error');
      return;
    }
  }
  const closedRing = [...rawRing, [...rawRing[0]]];
  pendingGeometry = { type: 'Polygon', coordinates: [closedRing] };
  pendingEntrance = [...rawRing[0]];
  pendingDrawingMethod = 'points';
  clearPendingVertexMarkers();
  finishSurveyMode();
  drawPendingFreehand(closedRing, false);
  openFacilityDialog('parking', false);
}
function extractPathCoordinates(polygon) {
  if (!polygon || typeof polygon.getPath !== 'function') return null;
  const path = polygon.getPath();
  if (!path || typeof path.getLength !== 'function') return null;
  const coords = [];
  for (let i = 0; i < path.getLength(); i += 1) {
    const pt = path.getAt(i);
    coords.push([pt.lng(), pt.lat()]);
  }
  if (coords.length >= 3) coords.push([...coords[0]]);
  return coords;
}
function coordinatesToDeformationPoints(ring) {
  const projection = getDrawingProjection();
  if (!projection || typeof projection.fromLatLngToContainerPixel !== 'function') return null;
  const openRing = ring?.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]
    ? ring.slice(0, -1) : ring;
  return openRing.map(([lng, lat]) => {
    const latLng = typeof google.maps.LatLng === 'function' ? new google.maps.LatLng(lat, lng) : { lat: () => lat, lng: () => lng };
    const point = projection.fromLatLngToContainerPixel(latLng);
    return { x: point.x, y: point.y };
  });
}
function startPolygonAdjustment() {
  if (!pendingGeometry || pendingGeometry.type !== 'Polygon') return;
  const points = coordinatesToDeformationPoints(pendingGeometry.coordinates[0]);
  if (!points) {
    showStatus('La vista del mapa todavía no está lista para editar este polígono. Esperá a que termine de asentarse y volvé a intentarlo.', 'error');
    return;
  }
  const dialog = document.getElementById('facility-dialog');
  if (dialog.open) dialog.close();
  suspendMapGestures();
  surveyMode = 'parking-edit';
  document.getElementById('cancel-survey').hidden = false;
  showDrawingToolbar('parking-edit');
  createDeformationEditor(points, pendingGeometry.coordinates[0]);
  setHint('Arrastrá los vértices blancos para ajustar el polígono; los puntos amarillos agregan vértices. Confirmá cuando termines.');
}
function rectangleScreenCorners() {
  if (!rectangleModel) return null;
  return [{ x: rectangleModel.left, y: rectangleModel.top }, { x: rectangleModel.right, y: rectangleModel.top },
    { x: rectangleModel.right, y: rectangleModel.bottom }, { x: rectangleModel.left, y: rectangleModel.bottom }];
}
function updateRectanglePreview() {
  if (!rectangleModel || !rectangleSvg) return;
  rectangleSvg.setAttribute('x', String(rectangleModel.left));
  rectangleSvg.setAttribute('y', String(rectangleModel.top));
  rectangleSvg.setAttribute('width', String(rectangleModel.right - rectangleModel.left));
  rectangleSvg.setAttribute('height', String(rectangleModel.bottom - rectangleModel.top));
  rectangleHandles.forEach(handle => {
    const point = rectangleHandlePoint(handle.dataset.handle);
    handle.style.left = `${point.x}px`;
    handle.style.top = `${point.y}px`;
  });
}
function rectangleHandlePoint(handle) {
  const midX = (rectangleModel.left + rectangleModel.right) / 2;
  const midY = (rectangleModel.top + rectangleModel.bottom) / 2;
  return ({ nw: { x: rectangleModel.left, y: rectangleModel.top }, n: { x: midX, y: rectangleModel.top }, ne: { x: rectangleModel.right, y: rectangleModel.top },
    e: { x: rectangleModel.right, y: midY }, se: { x: rectangleModel.right, y: rectangleModel.bottom }, s: { x: midX, y: rectangleModel.bottom }, sw: { x: rectangleModel.left, y: rectangleModel.bottom }, w: { x: rectangleModel.left, y: midY } })[handle];
}
function clampRectangle() {
  const rect = document.getElementById('map').getBoundingClientRect();
  const min = 12;
  rectangleModel.left = Math.max(0, Math.min(rect.width - min, rectangleModel.left));
  rectangleModel.right = Math.max(rectangleModel.left + min, Math.min(rect.width, rectangleModel.right));
  rectangleModel.top = Math.max(0, Math.min(rect.height - min, rectangleModel.top));
  rectangleModel.bottom = Math.max(rectangleModel.top + min, Math.min(rect.height, rectangleModel.bottom));
}
function handleRectanglePointerDown(event) {
  if (surveyMode !== 'parking-rectangle' || rectanglePointerId !== null) return;
  event.preventDefault(); event.stopPropagation();
  rectanglePointerId = event.pointerId;
  const point = screenPoint(event);
  const handle = event.target.dataset?.handle || 'body';
  rectangleDrag = { handle, start: point, model: { ...rectangleModel } };
  event.target.setPointerCapture?.(event.pointerId);
}
function handleRectanglePointerMove(event) {
  if (event.pointerId !== rectanglePointerId || !rectangleDrag) return;
  event.preventDefault(); event.stopPropagation();
  const point = screenPoint(event);
  const dx = point.x - rectangleDrag.start.x, dy = point.y - rectangleDrag.start.y;
  const start = rectangleDrag.model;
  if (rectangleDrag.handle === 'body') {
    rectangleModel = { left: start.left + dx, right: start.right + dx, top: start.top + dy, bottom: start.bottom + dy };
  } else {
    rectangleModel = { ...start };
    if (rectangleDrag.handle.includes('w')) rectangleModel.left = Math.min(point.x, start.right - 12);
    if (rectangleDrag.handle.includes('e')) rectangleModel.right = Math.max(point.x, start.left + 12);
    if (rectangleDrag.handle.includes('n')) rectangleModel.top = Math.min(point.y, start.bottom - 12);
    if (rectangleDrag.handle.includes('s')) rectangleModel.bottom = Math.max(point.y, start.top + 12);
  }
  clampRectangle(); updateRectanglePreview();
}
function resetRectangleDrag(event) {
  if (event.pointerId !== rectanglePointerId) return;
  event.preventDefault(); event.stopPropagation(); rectanglePointerId = null; rectangleDrag = null;
}
function rectangleCoordinates() {
  const projection = drawingProjection?.getProjection?.();
  const corners = rectangleScreenCorners();
  if (!projection || !corners) return null;
  const coordinates = corners.map(point => {
    const latLng = projection.fromContainerPixelToLatLng(new google.maps.Point(point.x, point.y));
    return [latLng.lng(), latLng.lat()];
  });
  coordinates.push([...coordinates[0]]);
  return coordinates;
}
function startRectangleDrawing() {
  surveyMode = 'parking-rectangle';
  const form = document.getElementById('facility-form'); form.dataset.category = 'parking'; form.dataset.freehand = 'false';
  document.getElementById('cancel-survey').hidden = false; showDrawingToolbar('parking-rectangle');
  initializeDrawingProjection();
  const rect = document.getElementById('map').getBoundingClientRect();
  const width = Math.min(160, Math.max(12, rect.width - 24));
  const height = Math.min(140, Math.max(12, rect.height - 24));
  rectangleModel = { left: Math.max(0, (rect.width - width) / 2), top: Math.max(0, (rect.height - height) / 2), right: Math.min(rect.width, (rect.width + width) / 2), bottom: Math.min(rect.height, (rect.height + height) / 2) };
  suspendMapGestures();
  const layer = document.getElementById('drawing-layer');
  drawingSurface = document.createElement('div'); drawingSurface.className = 'rectangle-surface'; drawingSurface.setAttribute('aria-label', 'Editor de rectángulo');
  drawingSurface.addEventListener('pointerdown', handleRectanglePointerDown); drawingSurface.addEventListener('pointermove', handleRectanglePointerMove); drawingSurface.addEventListener('pointerup', resetRectangleDrag); drawingSurface.addEventListener('pointercancel', resetRectangleDrag); drawingSurface.addEventListener('lostpointercapture', resetRectangleDrag);
  const ns = 'http://www.w3.org/2000/svg';
  const canvas = document.createElementNS(ns, 'svg');
  canvas.setAttribute('class', 'rectangle-canvas');
  canvas.setAttribute('aria-hidden', 'true');
  rectangleSvg = document.createElementNS(ns, 'rect');
  rectangleSvg.setAttribute('class', 'rectangle-preview');
  canvas.append(rectangleSvg);
  drawingSurface.append(canvas);
  rectangleHandles = [];
  ['nw','n','ne','e','se','s','sw','w'].forEach(name => { const handle = document.createElement('button'); handle.className = 'rectangle-handle'; handle.dataset.handle = name; handle.setAttribute('aria-label', `Ajustar lado ${name}`); handle.type = 'button'; rectangleHandles.push(handle); drawingSurface.append(handle); });
  layer.append(drawingSurface); updateRectanglePreview();
  setHint('Arrastrá los controles amarillos para agrandar o achicar el rectángulo, o el centro para moverlo. Confirmá cuando termines.');
}
function clearDeformationEditor() {
  if (drawingSurface) { drawingSurface.remove(); drawingSurface = null; }
  deformPoints = []; deformOriginalPoints = []; deformOriginalCoordinates = []; deformSvg = null; deformVertexHandles = []; deformMidHandles = [];
}
function createDeformationEditor(points, originalCoordinates = null) {
  if (drawingSurface) drawingSurface.remove();
  deformPoints = points.map(point => ({ x: point.x, y: point.y }));
  deformOriginalPoints = points.map(point => ({ x: point.x, y: point.y }));
  deformOriginalCoordinates = originalCoordinates
    ? (originalCoordinates[0][0] === originalCoordinates.at(-1)[0] && originalCoordinates[0][1] === originalCoordinates.at(-1)[1]
      ? originalCoordinates.slice(0, -1).map(point => [...point]) : originalCoordinates.map(point => [...point]))
    : [];
  drawingSurface = document.createElement('div');
  drawingSurface.className = 'rectangle-surface deform-surface';
  drawingSurface.setAttribute('aria-label', 'Editor para deformar polígono');
  drawingSurface.addEventListener('pointerdown', handleDeformationPointerDown);
  drawingSurface.addEventListener('pointermove', handleDeformationPointerMove);
  drawingSurface.addEventListener('pointerup', resetDeformationDrag);
  drawingSurface.addEventListener('pointercancel', resetDeformationDrag);
  drawingSurface.addEventListener('lostpointercapture', resetDeformationDrag);
  const ns = 'http://www.w3.org/2000/svg';
  const canvas = document.createElementNS(ns, 'svg');
  canvas.setAttribute('class', 'rectangle-canvas');
  deformSvg = document.createElementNS(ns, 'polygon');
  deformSvg.setAttribute('class', 'deform-preview');
  canvas.append(deformSvg); drawingSurface.append(canvas);
  document.getElementById('drawing-layer').append(drawingSurface);
  renderDeformationEditor();
}
function deformPointFromEvent(event) {
  const point = screenPoint(event);
  const rect = document.getElementById('map').getBoundingClientRect();
  return { x: Math.max(0, Math.min(rect.width, point.x)), y: Math.max(0, Math.min(rect.height, point.y)) };
}
function updateDeformationEditor() {
  if (!deformSvg) return;
  const points = deformPoints.map(point => `${point.x},${point.y}`).join(' ');
  deformSvg.setAttribute('points', points);
  deformVertexHandles.forEach((handle, index) => {
    const point = deformPoints[index]; handle.style.left = `${point.x}px`; handle.style.top = `${point.y}px`;
  });
  deformMidHandles.forEach((handle, index) => {
    const a = deformPoints[index], b = deformPoints[(index + 1) % deformPoints.length];
    handle.style.left = `${(a.x + b.x) / 2}px`; handle.style.top = `${(a.y + b.y) / 2}px`;
  });
  document.getElementById('draw-metrics').textContent = `${deformPoints.length} vértices · arrastrá para deformar`;
}
function handleDeformationPointerDown(event) {
  if (!['parking-deform', 'parking-edit'].includes(surveyMode) || rectanglePointerId !== null) return;
  event.preventDefault(); event.stopPropagation();
  const target = event.target;
  let index = Number(target.dataset.vertex);
  if (target.dataset.midpoint !== undefined) {
    if (deformPoints.length >= 24) { setHint('Máximo de 24 vértices para conservar una edición manejable.'); return; }
    const edge = Number(target.dataset.midpoint);
    const a = deformPoints[edge], b = deformPoints[(edge + 1) % deformPoints.length];
    deformPoints.splice(edge + 1, 0, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    deformOriginalPoints.splice(edge + 1, 0, null);
    deformOriginalCoordinates.splice(edge + 1, 0, null);
    index = edge + 1;
    renderDeformationEditor();
  }
  if (!Number.isInteger(index)) return;
  rectanglePointerId = event.pointerId;
  rectangleDrag = { handle: `vertex-${index}`, start: deformPointFromEvent(event), model: { ...deformPoints[index] } };
  drawingSurface.setPointerCapture(event.pointerId);
}
function handleDeformationPointerMove(event) {
  if (!['parking-deform', 'parking-edit'].includes(surveyMode) || event.pointerId !== rectanglePointerId || !rectangleDrag) return;
  event.preventDefault(); event.stopPropagation();
  const point = deformPointFromEvent(event), index = Number(rectangleDrag.handle.split('-')[1]);
  deformPoints[index] = point; updateDeformationEditor();
}
function resetDeformationDrag(event) {
  if (event.pointerId !== rectanglePointerId) return;
  event.preventDefault(); event.stopPropagation(); rectanglePointerId = null; rectangleDrag = null;
}
function renderDeformationEditor() {
  if (!drawingSurface) return;
  deformVertexHandles.forEach(handle => handle.remove()); deformMidHandles.forEach(handle => handle.remove());
  deformVertexHandles = []; deformMidHandles = [];
  deformPoints.forEach((point, index) => {
    const handle = document.createElement('button'); handle.type = 'button'; handle.className = 'deform-vertex-handle';
    handle.dataset.vertex = String(index); handle.setAttribute('aria-label', `Vértice ${index + 1}`); drawingSurface.append(handle); deformVertexHandles.push(handle);
  });
  deformPoints.forEach((point, index) => {
    const handle = document.createElement('button'); handle.type = 'button'; handle.className = 'deform-midpoint-handle';
    handle.dataset.midpoint = String(index); handle.setAttribute('aria-label', 'Agregar vértice en el lado'); drawingSurface.append(handle); deformMidHandles.push(handle);
  });
  updateDeformationEditor();
}
function startRectangleDeformation() {
  if (surveyMode !== 'parking-rectangle' || !rectangleModel) return;
  const points = rectangleScreenCorners();
  createDeformationEditor(points);
  rectangleModel = null; rectangleHandles = [];
  surveyMode = 'parking-deform'; showDrawingToolbar('parking-deform');
  setHint('Arrastrá cualquier vértice en dos ejes. Los puntos medios, en amarillo, agregan vértices al lado.');
}
function deformationCoordinates() {
  const projection = getDrawingProjection();
  if (!projection || deformPoints.length < 3) return null;
  const coords = deformPoints.map((point, index) => {
    const original = deformOriginalCoordinates[index];
    const screen = deformOriginalPoints[index];
    if (original && screen && point.x === screen.x && point.y === screen.y) return [...original];
    const latLng = projection.fromContainerPixelToLatLng(new google.maps.Point(point.x, point.y));
    return [latLng.lng(), latLng.lat()];
  });
  coords.push([...coords[0]]); return coords;
}
function localPolygonCheck(coords) {
  const ring = coords?.length && coords[0]?.[0] === coords.at(-1)?.[0] && coords[0]?.[1] === coords.at(-1)?.[1] ? coords.slice(0, -1) : coords;
  if (!ring || ring.length < 3) return 'El polígono debe conservar al menos 3 vértices.';
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const intersects = (a, b, c, d) => {
    const ab1 = cross(a, b, c), ab2 = cross(a, b, d), cd1 = cross(c, d, a), cd2 = cross(c, d, b);
    return ((ab1 > 0 && ab2 < 0) || (ab1 < 0 && ab2 > 0)) && ((cd1 > 0 && cd2 < 0) || (cd1 < 0 && cd2 > 0));
  };
  for (let i = 0; i < ring.length; i += 1) for (let j = i + 1; j < ring.length; j += 1) {
    if (j === i + 1 || (i === 0 && j === ring.length - 1)) continue;
    if (intersects(ring[i], ring[(i + 1) % ring.length], ring[j], ring[(j + 1) % ring.length])) return 'Los bordes del polígono se cruzan entre sí. Ajustá los vértices para formar un área válida.';
  }
  let area = 0; ring.forEach((point, index) => { const next = ring[(index + 1) % ring.length]; area += point[0] * next[1] - next[0] * point[1]; });
  return Math.abs(area) < 1e-12 ? 'El área dibujada es demasiado pequeña para un parqueo.' : null;
}
function confirmPolygonAdjustment() {
  const usingDeformation = surveyMode === 'parking-deform' || surveyMode === 'parking-edit';
  const coords = surveyMode === 'parking-rectangle' ? rectangleCoordinates()
    : usingDeformation ? deformationCoordinates() : (extractPathCoordinates(temporaryShape) || pendingGeometry?.coordinates?.[0]);
  if (!coords || coords.length < 4) {
    showStatus('El polígono debe conservar al menos 3 vértices.', 'error');
    return;
  }
  const localError = localPolygonCheck(coords);
  if (localError) { showStatus(localError, 'error'); return; }
  if (typeof PolygonInterpreter !== 'undefined') {
    const info = PolygonInterpreter.interpretParkingPolygon(coords, getInterpreterContext());
    if (!info.valid) {
      showStatus(info.error, 'error');
      return;
    }
  }
  pendingGeometry = { type: 'Polygon', coordinates: [coords] };
  if (surveyMode === 'parking-rectangle' || surveyMode === 'parking-deform') {
    pendingEntrance = null;
    pendingDrawingMethod = 'rectangle';
    clearDeformationEditor();
    rectangleModel = null; rectangleSvg = null; rectanglePointerId = null; rectangleDrag = null; rectangleHandles = [];
    drawPendingFreehand(coords, false);
  } else {
    clearDeformationEditor();
    drawPendingFreehand(coords, false);
  }
  finishSurveyMode();
  reopenParkingDialog();
}
function startParkingEntranceSelection() {
  const dialog = document.getElementById('facility-dialog');
  if (dialog.open) dialog.close();
  surveyMode = 'parking-entrance';
  document.getElementById('cancel-survey').hidden = false;
  showDrawingToolbar('parking-entrance');
  setHint('Tocá el borde o ingreso del estacionamiento para marcar el punto de entrada de la ruta.');
}
function reopenParkingDialog() {
  const form = document.getElementById('facility-form');
  const isFreehand = form.dataset.freehand === 'true';
  refreshDialogInterpretation(isFreehand, true);
  document.getElementById('facility-dialog').showModal();
}
function refreshDialogInterpretation(freehand = false, preserveInputs = false) {
  const isParking = pendingGeometry?.type === 'Polygon';
  document.getElementById('bathroom-fields').hidden = pendingGeometry?.type !== 'Point';
  const card = document.getElementById('interpretation-card');
  const parkingFields = document.getElementById('parking-fields');
  const list = document.getElementById('interpretation-list');
  const warningsEl = document.getElementById('interpretation-warnings');
  const entranceSummary = document.getElementById('entrance-summary');

  if (!isParking) {
    card.hidden = true;
    parkingFields.hidden = true;
    lastInterpretation = null;
    document.getElementById('geometry-summary').textContent =
      `Punto: ${pendingGeometry.coordinates[1].toFixed(6)}, ${pendingGeometry.coordinates[0].toFixed(6)}`;
    return;
  }

  const ring = pendingGeometry.coordinates[0];
  const info = typeof PolygonInterpreter !== 'undefined'
    ? PolygonInterpreter.interpretParkingPolygon(ring, getInterpreterContext())
    : { valid: true, vertexCount: ring.length, areaM2: 0, perimeterM: 0, estimatedCapacity: 0, overlappingBuildings: [], overlappingParking: [], summaryLines: [] };
  lastInterpretation = info;

  document.getElementById('geometry-summary').textContent = info.areaM2
    ? `Polígono de ${info.vertexCount} vértices · ${Math.round(info.areaM2)} m² · Perímetro ${Math.round(info.perimeterM)} m.`
    : `Área dibujada con ${ring.length} vértices.`;

  parkingFields.hidden = false;
  card.hidden = false;
  list.replaceChildren();
  const items = [
    info.detectedSite
      ? `Recinto interpretado: ${info.detectedSite.name}`
      : 'Recinto: fuera de los 8 perímetros UAGRM cargados',
    info.areaM2
      ? `Dimensiones aprox.: ${Math.round(info.dimensions.widthM)} × ${Math.round(info.dimensions.lengthM)} m · Capacidad estimada: ~${info.estimatedCapacity} plazas`
      : null,
    info.nearestBuilding
      ? `Edificio más cercano: ${info.nearestBuilding.name} (~${Math.round(info.nearestBuilding.distanceM)} m)`
      : null,
    info.nearestPathway
      ? (info.nearestPathway.withinRouteLimit
        ? `Acceso peatonal OSM a ${Math.round(info.nearestPathway.distanceM)} m (apto para rutas)`
        : `Sendero OSM más cercano a ${Math.round(info.nearestPathway.distanceM)} m (>150 m)`)
      : null
  ].filter(Boolean);
  items.forEach(text => {
    const li = document.createElement('li');
    li.textContent = text;
    list.append(li);
  });

  const warnings = [];
  if (info.overlappingBuildings?.length) {
    warnings.push(`⚠ Superposición con edificio(s): ${info.overlappingBuildings.map(b => b.name).slice(0, 2).join(', ')}. Podés usar “Ajustar polígono en mapa”.`);
  }
  if (info.overlappingParking?.length) {
    warnings.push(`⚠ Se superpone con parqueo existente: ${info.overlappingParking.map(p => p.name).join(', ')}.`);
  }
  if (warnings.length) {
    warningsEl.textContent = warnings.join(' ');
    warningsEl.hidden = false;
  } else {
    warningsEl.textContent = '';
    warningsEl.hidden = true;
  }

  if (pendingEntrance) {
    entranceSummary.textContent = `Entrada definida (${pendingEntrance[1].toFixed(5)}, ${pendingEntrance[0].toFixed(5)})`;
  } else {
    entranceSummary.textContent = 'Entrada: sin especificar (no inventa destino de ruta)';
  }

  if (!preserveInputs) {
    if (info.detectedSite?.formValue) {
      document.getElementById('facility-site').value = info.detectedSite.formValue;
    }
    const nameInput = document.getElementById('facility-name');
    if (info.suggestedName) nameInput.placeholder = `Ej. ${info.suggestedName}`;
    const capInput = document.getElementById('facility-capacity');
    capInput.placeholder = info.estimatedCapacity ? `Est. ~${info.estimatedCapacity}` : 'Opcional';
    document.getElementById('facility-verification').value = freehand ? 'No verificado en campo' : 'Verificado en terreno';
  }
  const useSuggestedBtn = document.getElementById('use-suggested-name');
  if (useSuggestedBtn) {
    useSuggestedBtn.hidden = !info.suggestedName;
  }
}
function verificationFormValue(value) {
  return value === 'Verificado en terreno' || value === 'field-survey'
    ? 'Verificado en terreno' : 'No verificado en campo';
}
function updateBathroomFloorSummary() {
  const input = document.getElementById('facility-bathroom-floors');
  const summary = document.getElementById('bathroom-floors-summary');
  try {
    if (input.validity?.badInput) throw new Error('Indicá una cantidad entera de pisos, de 1 en adelante.');
    summary.textContent = SurveyData.bathroomFloorSummary(SurveyData.parseBuildingFloorCount(input.value));
    input.setAttribute('aria-invalid', 'false');
  } catch (error) {
    summary.textContent = error.message;
    input.setAttribute('aria-invalid', 'true');
  }
}
function openFacilityDialog(category, freehand = false, existingFeature = null) {
  const isEditing = Boolean(existingFeature);
  document.getElementById('dialog-kicker').textContent = isEditing ? 'EDITAR REGISTRO' : 'NUEVO REGISTRO';
  document.getElementById('dialog-title').textContent = isEditing
    ? (category === 'bathroom' ? 'Editar baño' : 'Editar estacionamiento')
    : (category === 'bathroom' ? 'Registrar baño' : 'Registrar estacionamiento');
  const form = document.getElementById('facility-form');
  form.dataset.category = category;
  form.dataset.freehand = freehand ? 'true' : 'false';
  document.getElementById('facility-bathroom-floors').value = category === 'bathroom'
    ? String(existingFeature?.properties.building_floor_count ?? '')
    : '';
  updateBathroomFloorSummary();

  if (existingFeature) {
    const p = existingFeature.properties;
    document.getElementById('facility-name').value = p.name || '';
    document.getElementById('facility-site').value = p.site || 'UV-13';
    document.getElementById('facility-accessibility').value = p.accessibility || 'unknown';
    document.getElementById('facility-notes').value = p.notes || '';
    document.getElementById('facility-parking-type').value = p.parking_type || 'unknown';
    document.getElementById('facility-capacity').value = p.capacity ? String(p.capacity) : '';
    document.getElementById('facility-verification').value = verificationFormValue(p.verification);
    refreshDialogInterpretation(freehand, true);
  } else {
    document.getElementById('facility-name').value = '';
    document.getElementById('facility-site').value = 'UV-13';
    document.getElementById('facility-accessibility').value = 'unknown';
    document.getElementById('facility-notes').value = '';
    document.getElementById('facility-parking-type').value = 'unknown';
    document.getElementById('facility-capacity').value = '';
    refreshDialogInterpretation(freehand, false);
  }
  document.getElementById('facility-dialog').showModal();
  document.getElementById('facility-name').focus();
}
function saveFacility(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const category = form.dataset.category;
  const isFreehand = form.dataset.freehand === 'true';
  const isRectangle = pendingDrawingMethod === 'rectangle' || (pendingDrawingMethod === null && pendingGeometry?.type === 'Polygon' && pendingEntrance === null);
  const existing = editingRecordId
    ? fieldSurvey.features.find(feature => feature.properties.id === editingRecordId)
    : null;
  try {
    const capacityRaw = document.getElementById('facility-capacity').value;
    const capacityValue = capacityRaw ? Number.parseInt(capacityRaw, 10) : null;
    const verificationSelect = document.getElementById('facility-verification').value;
    const input = {
      id: existing?.properties?.id,
      survey_date: existing?.properties?.survey_date,
      category,
      name: document.getElementById('facility-name').value,
      site: document.getElementById('facility-site').value,
      accessibility: document.getElementById('facility-accessibility').value,
      notes: document.getElementById('facility-notes').value,
      geometry: pendingGeometry
    };
    if (category === 'bathroom') {
      input.building_floor_count = SurveyData.parseBuildingFloorCount(document.getElementById('facility-bathroom-floors').value);
    }
    if (category === 'parking') {
      input.parking_type = document.getElementById('facility-parking-type').value;
      if (Number.isInteger(capacityValue) && capacityValue > 0) input.capacity = capacityValue;
      if (lastInterpretation?.valid) {
        input.area_m2 = lastInterpretation.areaM2;
        input.perimeter_m = lastInterpretation.perimeterM;
        input.estimated_capacity = lastInterpretation.estimatedCapacity;
      }
      if (pendingDrawingMethod || (!isFreehand && !isRectangle)) input.drawing_method = pendingDrawingMethod || 'points';
      if (pendingEntrance === null) {
        input.entrance_coordinates = null;
      } else if (Array.isArray(pendingEntrance)) {
        input.entrance_coordinates = pendingEntrance;
      }
      if (isFreehand || isRectangle) {
        input.source = existing?.properties?.source || 'Trazado sobre mapa';
        input.verification = verificationSelect || 'No verificado en campo';
      } else {
        input.source = existing?.properties?.source || 'field-survey';
        input.verification = existing?.properties?.verification || (verificationSelect === 'Verificado en terreno' ? 'Verificado en terreno' : (verificationSelect || 'field-survey'));
      }
    }
    let feature = SurveyData.createFacility(input);
    if (existing && category === 'bathroom') {
      const properties = { ...existing.properties, ...feature.properties };
      for (const key of ['source', 'survey_date', 'verification']) {
        if (Object.hasOwn(existing.properties, key)) properties[key] = existing.properties[key];
        else delete properties[key];
      }
      if (input.building_floor_count === undefined) delete properties.building_floor_count;
      feature = SurveyData.validateFeature({ ...feature, properties });
    }
    if (existing && category === 'parking') {
      const properties = { ...existing.properties, ...feature.properties };
      const keepOriginal = ['source', 'survey_date'];
      if (verificationSelect === verificationFormValue(existing.properties.verification)) {
        keepOriginal.push('verification');
      } else {
        properties.verification = verificationSelect;
      }
      for (const key of keepOriginal) {
        if (Object.hasOwn(existing.properties, key)) properties[key] = existing.properties[key];
        else delete properties[key];
      }
      if (!capacityRaw) delete properties.capacity;
      if (input.parking_type === 'unknown') delete properties.parking_type;
      if (pendingEntrance === null && !Array.isArray(existing.properties.entrance_coordinates)) delete properties.entrance_coordinates;
      feature = SurveyData.validateFeature({ ...feature, properties });
    }
    if (category === 'parking' && (isFreehand || isRectangle) && pendingEntrance === null) {
      delete feature.properties.entrance_coordinates;
      if (!existing) {
        feature.properties.source = 'Trazado sobre mapa';
        feature.properties.verification = 'No verificado en campo';
      }
    }
    fieldSurvey = SurveyData.mergeCollections(fieldSurvey, { type: 'FeatureCollection', features: [feature] });
    persistSurvey();
    refreshFieldLayer();
    renderInventory();
    updateCounts();
    closeFacilityDialog();
    finishSurveyMode();
    focusFeature(feature);
    showStatus(existing
      ? 'Registro actualizado en este navegador.'
      : 'Ubicación guardada en este navegador. Exportá el GeoJSON para compartirla.', 'success');
  } catch (error) {
    showStatus(error.message, 'error');
  }
}
function closeFacilityDialog() {
  const dialog = document.getElementById('facility-dialog');
  if (dialog.open) dialog.close();
  if (drawingSurface) { drawingSurface.remove(); drawingSurface = null; }
  rectangleModel = null; rectangleSvg = null; rectanglePointerId = null; rectangleDrag = null; rectangleHandles = [];
  freehandPreview = null;
  freehandHaloPreview = null;
  freehandFillPreview = null;
  freehandClosePreview = null;
  clearPendingVertexMarkers();
  clearMapItem(temporaryShape);
  temporaryShape = null;
  pendingGeometry = null;
  pendingEntrance = undefined;
  pendingDrawingMethod = null;
  lastInterpretation = null;
  editingRecordId = null;
  editingOriginalProperties = null;
  pendingParking = [];
  finishSurveyMode();
}
function cancelSurvey() {
  const dialog = document.getElementById('facility-dialog');
  if (dialog.open) dialog.close();
  if (drawingSurface) { drawingSurface.remove(); drawingSurface = null; }
  rectangleModel = null; rectangleSvg = null; rectanglePointerId = null; rectangleDrag = null; rectangleHandles = [];
  freehandPointerId = null;
  freehandPoints = [];
  freehandPreview = null;
  freehandHaloPreview = null;
  freehandFillPreview = null;
  freehandClosePreview = null;
  clearPendingVertexMarkers();
  clearMapItem(temporaryShape);
  temporaryShape = null;
  pendingGeometry = null;
  pendingEntrance = undefined;
  pendingDrawingMethod = null;
  lastInterpretation = null;
  editingRecordId = null;
  editingOriginalProperties = null;
  pendingParking = [];
  finishSurveyMode();
}
function finishSurveyMode() {
  freehandActivationToken += 1;
  restoreMapGestures();
  restoreDoubleClickZoom();
  hideDrawingToolbar();
  surveyMode = null;
  const freehandBtn = document.getElementById('add-freehand-parking');
  if (freehandBtn?.setAttribute) freehandBtn.setAttribute('aria-pressed', 'false');
  document.getElementById('finish-parking').hidden = true;
  document.getElementById('undo-parking-point').hidden = true;
  document.getElementById('cancel-survey').hidden = true;
  document.getElementById('survey-hint').hidden = true;
  const freehandControl = document.getElementById('add-freehand-parking');
  if (freehandControl) freehandControl.setAttribute('aria-pressed', 'false');
}
function setHint(message) {
  const hint = document.getElementById('survey-hint');
  hint.textContent = message;
  hint.hidden = false;
}
function clearParkingBadges() {
  parkingBadgeMarkers.forEach(clearMapItem);
  parkingBadgeMarkers = [];
}
function syncParkingBadgesVisibility() {
  parkingBadgeMarkers.forEach(marker => {
    if (marker && typeof marker.setVisible === 'function') {
      marker.setVisible(layerVisibility.parking);
    }
  });
}
function refreshFieldLayer() {
  fieldMapFeatures.forEach(feature => map.data.remove(feature));
  fieldMapFeatures = map.data.addGeoJson({ type: 'FeatureCollection', features: fieldSurvey.features });
  map.data.setStyle(styleFeature);
  clearParkingBadges();
  visibleFieldRecords().forEach(feature => {
    if (feature.properties.category !== 'parking' || feature.geometry?.type !== 'Polygon') return;
    const center = typeof PolygonInterpreter !== 'undefined'
      ? PolygonInterpreter.interiorPoint(feature.geometry.coordinates[0])
      : feature.geometry.coordinates[0][0];
    if (!center) return;
    const position = { lat: center[1], lng: center[0] };
    const badge = new google.maps.Marker({
      map: layerVisibility.parking ? map : null,
      position,
      icon: markerSymbol('#b76d25', 'P', 9),
      title: feature.properties.name || 'Estacionamiento',
      zIndex: 7
    });
    if (typeof badge.addListener === 'function') {
      badge.addListener('click', event => {
        if (handleBathroomOverlayClick(event)) return;
        infoWindow.setContent(buildFeatureInfoHtml(feature.properties));
        infoWindow.setPosition(position);
        infoWindow.open({ map });
      });
    }
    parkingBadgeMarkers.push(badge);
  });
}
function persistSurvey() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fieldSurvey));
  } catch (error) {
    console.error(error);
    showStatus('El navegador no permitió guardar localmente. Exportá el GeoJSON para no perder este registro.', 'error');
  }
}
function visibleFieldRecords() {
  return fieldSurvey.features.filter(feature => feature.properties.id !== PENDING_VERIFICATION_PARKING_ID);
}
function updateCounts() {
  const records = visibleFieldRecords();
  document.getElementById('bathroom-count').textContent = `${records.filter(feature => feature.properties.category === 'bathroom').length} relevados`;
  document.getElementById('parking-count').textContent = `${records.filter(feature => feature.properties.category === 'parking').length} relevados`;
}
function renderInventory() {
  const body = document.getElementById('inventory-body');
  const filter = document.getElementById('record-filter').value;
  const records = visibleFieldRecords().filter(feature => filter === 'all' || feature.properties.category === filter);
  body.replaceChildren();
  if (!records.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 7;
    cell.className = 'empty-row';
    cell.textContent = filter === 'all' ? 'Todavía no hay ubicaciones relevadas. Usá “Marcar baño” o “Dibujar parqueo”.' : 'No hay registros para esta categoría.';
    row.append(cell);
    body.append(row);
    return;
  }
  records.forEach(feature => {
    const p = feature.properties;
    const row = document.createElement('tr');
    const geometryLabel = feature.geometry.type === 'Point'
      ? 'Punto'
      : (p.area_m2 ? `Polígono · ${Math.round(p.area_m2)} m²` : 'Polígono');
    [p.name, p.category === 'bathroom' ? 'Baño' : 'Estacionamiento', siteLabel(p.site), geometryLabel, accessibilityLabel(p.accessibility), p.survey_date || '—'].forEach(value => {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    });
    const actions = document.createElement('td');
    const focus = document.createElement('button');
    focus.type = 'button'; focus.className = 'row-action'; focus.dataset.action = 'focus'; focus.dataset.recordId = p.id; focus.textContent = 'Ver';
    const route = document.createElement('button');
    route.type = 'button'; route.className = 'row-action route-action'; route.dataset.action = 'route'; route.dataset.recordId = p.id; route.textContent = 'Ruta';
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'row-action danger'; remove.dataset.action = 'delete'; remove.dataset.recordId = p.id; remove.textContent = 'Eliminar';
    const edit = document.createElement('button');
    edit.type = 'button'; edit.className = 'row-action edit-action'; edit.dataset.action = 'edit'; edit.dataset.recordId = p.id; edit.textContent = 'Editar';
    actions.append(focus, route, remove, edit); row.append(actions); body.append(row);
  });
}
function startEditingFeature(feature) {
  cancelSurvey();
  editingRecordId = feature.properties.id;
  editingOriginalProperties = JSON.parse(JSON.stringify(feature.properties));
  pendingGeometry = JSON.parse(JSON.stringify(feature.geometry));
  pendingEntrance = Array.isArray(feature.properties.entrance_coordinates)
    ? [...feature.properties.entrance_coordinates]
    : (feature.properties.category === 'parking' ? null : undefined);
  pendingDrawingMethod = feature.properties.drawing_method || (feature.properties.source === 'Trazado sobre mapa' ? 'freehand' : 'points');
  focusFeature(feature);
  if (feature.geometry.type === 'Polygon') {
    drawPendingFreehand(feature.geometry.coordinates[0], false);
  }
  const isFreehand = feature.properties.source === 'Trazado sobre mapa' || feature.properties.drawing_method === 'freehand';
  openFacilityDialog(feature.properties.category, isFreehand, feature);
}
function handleInventoryClick(event) {
  const button = event.target.closest('button[data-record-id]');
  if (!button) return;
  const index = fieldSurvey.features.findIndex(feature => feature.properties.id === button.dataset.recordId);
  if (index < 0 || fieldSurvey.features[index].properties.id === PENDING_VERIFICATION_PARKING_ID) return;
  if (button.dataset.action === 'focus') focusFeature(fieldSurvey.features[index]);
  if (button.dataset.action === 'route') routeToFeature(fieldSurvey.features[index]);
  if (button.dataset.action === 'edit') startEditingFeature(fieldSurvey.features[index]);
  if (button.dataset.action === 'delete' && window.confirm('¿Eliminar este registro de este navegador? Exportá primero si necesitás conservar una copia.')) {
    fieldSurvey = { ...fieldSurvey, features: fieldSurvey.features.filter((_, itemIndex) => itemIndex !== index) };
    persistSurvey(); refreshFieldLayer(); renderInventory(); updateCounts();
  }
}
function focusFeature(feature) {
  const bounds = boundsForFeatures([feature]);
  if (feature.geometry.type === 'Point') {
    map.setCenter({ lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0] });
    map.setZoom(19);
  } else if (!bounds.isEmpty()) map.fitBounds(bounds, 36);
}
function exportSurvey() {
  const blob = new Blob([JSON.stringify(fieldSurvey, null, 2)], { type: 'application/geo+json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = 'uagrm-field-survey.geojson'; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showStatus(`${fieldSurvey.features.length} registros exportados como GeoJSON.`, 'success');
}
function importSurvey(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const imported = SurveyData.validateCollection(JSON.parse(String(reader.result)));
      fieldSurvey = SurveyData.mergeCollections(fieldSurvey, imported);
      persistSurvey(); refreshFieldLayer(); renderInventory(); updateCounts();
      showStatus(`Importación combinada: ${fieldSurvey.features.length} registros. Si un ID ya existía, se reemplazó.`, 'success');
    } catch (error) {
      showStatus(`No se importó el archivo: ${error.message}`, 'error');
    } finally { event.target.value = ''; }
  };
  reader.onerror = () => showStatus('No se pudo leer el archivo GeoJSON.', 'error');
  reader.readAsText(file);
}
function locateMe() {
  if (!navigator.geolocation) { showStatus('Este dispositivo no ofrece geolocalización en el navegador.', 'error'); return; }
  navigator.geolocation.getCurrentPosition(position => {
    setOrigin([position.coords.longitude, position.coords.latitude], `Mi ubicación GPS · precisión ±${Math.round(position.coords.accuracy)} m`);
    map.setZoom(19);
  }, error => showStatus(`No se pudo obtener la ubicación: ${error.message}`, 'error'), { enableHighAccuracy: true, timeout: 12000, maximumAge: 10000 });
}
function setOrigin(coordinates, description) {
  clearRoute();
  userOrigin = [coordinates[0], coordinates[1]];
  const position = { lat: userOrigin[1], lng: userOrigin[0] };
  map.setCenter(position);
  clearMapItem(originMarker);
  originMarker = new google.maps.Marker({ map, position, title: 'Punto de inicio' });
  document.getElementById('origin-status').textContent = description;
  showStatus('Origen establecido. Elegí “Ruta” junto a un baño o estacionamiento.', 'success');
}
function startOriginSelection() {
  cancelSurvey();
  surveyMode = 'origin';
  document.getElementById('cancel-survey').hidden = false;
  setHint('Tocá el mapa donde comienza el recorrido. También podés usar la ubicación GPS del dispositivo.');
}
function routeToFeature(feature) {
  if (!userOrigin) { showStatus('Primero establecé el origen con GPS o “Elegir inicio en mapa”.', 'error'); return; }
  try {
    const destination = UagrmRouting.representativeCoordinate(feature);
    const route = UagrmRouting.routeBetween(pathwayData, userOrigin, destination, { maxSnapDistanceMeters: 150 });
    clearMapItem(routeOverlay);
    routeOverlay = new google.maps.Polyline({
      map,
      path: route.coordinates.map(([lng, lat]) => ({ lat, lng })),
      geodesic: true, strokeColor: '#e75f43', strokeOpacity: 0.95, strokeWeight: 5, zIndex: 12
    });
    const bounds = new google.maps.LatLngBounds();
    route.coordinates.forEach(([lng, lat]) => bounds.extend({ lat, lng }));
    map.fitBounds(bounds, 44);
    document.getElementById('clear-route').disabled = false;
    const minutes = Math.max(1, Math.ceil(route.distanceMeters / 1.2 / 60));
    showStatus(`Ruta referencial: ${Math.round(route.distanceMeters)} m · aproximadamente ${minutes} min a pie. Verificá el recorrido en terreno.`, 'success');
  } catch (error) {
    showStatus(error.message, 'error');
  }
}
function clearRoute() {
  clearMapItem(routeOverlay);
  routeOverlay = null;
  document.getElementById('clear-route').disabled = true;
}
function showStatus(message, kind = 'info') {
  const status = document.getElementById('map-status');
  status.textContent = message;
  status.classList.remove('hidden', 'error', 'success');
  if (kind !== 'info') status.classList.add(kind);
  window.clearTimeout(showStatus.timeout);
  showStatus.timeout = window.setTimeout(() => status.classList.add('hidden'), kind === 'error' ? 6500 : 4000);
}
function siteLabel(value) {
  return ({
    'UV-13': 'Módulos · UV-13',
    'UV-32': 'Campus · UV-32',
    FINOR: 'FINOR · Montero',
    FICH: 'FICH · Camiri',
    FIVC: 'FIVC · Vallegrande',
    FINI: 'FINI · Yapacaní',
    FAICHI: 'FAICHI · San Ignacio',
    FINE: 'FINE · San Julián',
    otro: 'Otro recinto'
  })[value] || String(value || '—');
}
function accessibilityLabel(value) { return ({ yes: 'Accesible', no: 'No accesible', unknown: 'No verificada' })[value] || 'No verificada'; }
