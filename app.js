const MAP_CENTER = { lat: -17.7762, lng: -63.194 };
const HIDDEN_BASEMAP = [{ featureType: 'all', elementType: 'all', stylers: [{ visibility: 'off' }] }];
const STORAGE_KEY = 'uagrm-field-survey-v1';
const layerVisibility = { boundary: true, building: true, pathway: false, bathroom: true, parking: true, 'campus-marker': true };
let map;
let infoWindow;
let allFeatures = [];
let pathwayData = { type: 'FeatureCollection', features: [] };
let fieldSurvey = SurveyData.emptyCollection();
let fieldMapFeatures = [];
let centralBounds;
let surveyMode = null;
let pendingParking = [];
let pendingGeometry = null;
let temporaryShape = null;
let userOrigin = null;
let originMarker = null;
let routeOverlay = null;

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
  map.data.setStyle(styleFeature);
  map.data.addListener('click', showFeatureInfo);
  map.addListener('click', handleMapClick);
  bindControls();
  loadAllData();
}
window.initMap = initMap;

function kindOf(properties) { return properties.category || properties.kind || 'other'; }
function styleFeature(feature) {
  const kind = kindOf({ category: feature.getProperty('category'), kind: feature.getProperty('kind') });
  if (layerVisibility[kind] === false) return { visible: false };
  if (kind === 'boundary') return { fillColor: '#72a982', fillOpacity: 0.12, strokeColor: '#32794e', strokeOpacity: 0.95, strokeWeight: 3, clickable: true, zIndex: 2 };
  if (kind === 'building') return { fillColor: '#7594ad', fillOpacity: 0.68, strokeColor: '#466780', strokeOpacity: 0.95, strokeWeight: 1, clickable: true, zIndex: 3 };
  if (kind === 'pathway') return { strokeColor: '#829989', strokeOpacity: 0.82, strokeWeight: 1.5, clickable: true, zIndex: 1 };
  if (kind === 'bathroom') return { icon: markerSymbol('#416bd1', 'B'), clickable: true, zIndex: 8 };
  if (kind === 'parking') {
    if (feature.getGeometry()?.getType() === 'Point') return { icon: markerSymbol('#c57a2b', 'P'), clickable: true, zIndex: 8 };
    return { fillColor: '#e4a65f', fillOpacity: 0.48, strokeColor: '#b76d25', strokeOpacity: 1, strokeWeight: 2, clickable: true, zIndex: 4 };
  }
  if (kind === 'campus-marker') return { icon: markerSymbol('#8057a5', 'F'), clickable: true, zIndex: 7 };
  return { visible: false };
}
function markerSymbol(color, label) {
  return { path: google.maps.SymbolPath.CIRCLE, fillColor: color, fillOpacity: 1, strokeColor: '#ffffff', strokeWeight: 2, scale: 10, label: { text: label, color: '#ffffff', fontSize: '10px', fontWeight: '700' } };
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function showFeatureInfo(event) {
  const properties = {};
  event.feature.forEachProperty((value, name) => { properties[name] = value; });
  const title = properties.name || properties.ref || (properties.category === 'bathroom' ? 'Baño' : properties.category === 'parking' ? 'Estacionamiento' : 'Ubicación');
  const rows = [
    properties.site && `Recinto: ${siteLabel(properties.site)}`,
    properties.building && `Tipo de edificio: ${properties.building}`,
    properties.levels && `Niveles: ${properties.levels}`,
    properties.accessibility && `Accesibilidad: ${accessibilityLabel(properties.accessibility)}`,
    properties.notes,
    properties.verification && `Verificación: ${properties.verification}`,
    properties.survey_date && `Relevado: ${properties.survey_date}`
  ].filter(Boolean).map(value => `<div>${escapeHtml(value)}</div>`).join('');
  const source = properties.osm_url
    ? `<a href="${escapeHtml(properties.osm_url)}" target="_blank" rel="noreferrer">Fuente OSM ${escapeHtml(properties.osm_id)}</a>`
    : escapeHtml(properties.source || 'Relevamiento de campo');
  infoWindow.setContent(`<div class="popup-title">${escapeHtml(title)}</div><div class="popup-meta">${rows}<div>${source}</div></div>`);
  infoWindow.setPosition(event.latLng);
  infoWindow.open({ map });
}
async function loadCollection(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}
async function loadAllData() {
  const status = document.getElementById('map-status');
  try {
    const [campus, otherSites, paths, fieldSeed] = await Promise.all([
      loadCollection('data/uagrm-campus.geojson'),
      loadCollection('data/uagrm-other-sites.geojson'),
      loadCollection('data/uagrm-pathways.geojson'),
      loadCollection('data/field-survey.geojson')
    ]);
    pathwayData = paths;
    allFeatures = [...campus.features, ...otherSites.features, ...paths.features];
    allFeatures.forEach(feature => map.data.addGeoJson({ type: 'FeatureCollection', features: [feature] }));
    centralBounds = boundsForFeatures(campus.features.filter(feature => feature.properties?.kind === 'boundary'));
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
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return SurveyData.validateCollection(fallback);
    return SurveyData.validateCollection(JSON.parse(saved));
  } catch (error) {
    console.warn('Stored survey data is invalid or local storage is unavailable.', error);
    showStatus('No se pudo leer el relevamiento guardado; se cargó el archivo base vacío.', 'error');
    return SurveyData.validateCollection(fallback);
  }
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
function bindControls() {
  const layerIds = { 'show-boundaries': 'boundary', 'show-buildings': 'building', 'show-pathways': 'pathway', 'show-bathrooms': 'bathroom', 'show-parking': 'parking' };
  Object.entries(layerIds).forEach(([inputId, kind]) => {
    document.getElementById(inputId).addEventListener('change', event => {
      layerVisibility[kind] = event.target.checked;
      map.data.setStyle(styleFeature);
    });
  });
  document.getElementById('map-style').addEventListener('change', event => {
    const style = event.target.value;
    if (style === 'gis') map.setOptions({ mapTypeId: google.maps.MapTypeId.ROADMAP, styles: HIDDEN_BASEMAP });
    else if (style === 'roadmap') map.setOptions({ mapTypeId: google.maps.MapTypeId.ROADMAP, styles: [] });
    else map.setOptions({ mapTypeId: google.maps.MapTypeId.SATELLITE, styles: [] });
  });
  document.querySelectorAll('.site-button').forEach(button => {
    button.addEventListener('click', () => {
      document.querySelectorAll('.site-button').forEach(item => item.classList.toggle('active', item === button));
      if (button.dataset.site === 'finor') {
        const finor = allFeatures.find(feature => feature.properties?.kind === 'campus-marker' && feature.properties?.site === 'finor');
        if (finor) { map.setCenter({ lat: finor.geometry.coordinates[1], lng: finor.geometry.coordinates[0] }); map.setZoom(17); }
      } else if (centralBounds && !centralBounds.isEmpty()) map.fitBounds(centralBounds, 28);
    });
  });
  document.getElementById('add-bathroom').addEventListener('click', () => startSurvey('bathroom'));
  document.getElementById('add-parking').addEventListener('click', () => startSurvey('parking'));
  document.getElementById('finish-parking').addEventListener('click', finishParkingShape);
  document.getElementById('cancel-survey').addEventListener('click', cancelSurvey);
  document.getElementById('locate-me').addEventListener('click', locateMe);
  document.getElementById('pick-origin').addEventListener('click', startOriginSelection);
  document.getElementById('clear-route').addEventListener('click', clearRoute);
  document.getElementById('facility-form').addEventListener('submit', saveFacility);
  document.getElementById('discard-facility').addEventListener('click', closeFacilityDialog);
  document.getElementById('close-dialog').addEventListener('click', closeFacilityDialog);
  document.getElementById('export-data').addEventListener('click', exportSurvey);
  document.getElementById('import-data').addEventListener('click', () => document.getElementById('import-file').click());
  document.getElementById('import-file').addEventListener('change', importSurvey);
  document.getElementById('record-filter').addEventListener('change', renderInventory);
  document.getElementById('inventory-body').addEventListener('click', handleInventoryClick);
}
function handleMapClick(event) {
  if (surveyMode === 'origin') {
    setOrigin([event.latLng.lng(), event.latLng.lat()], 'Punto marcado en el mapa');
    finishSurveyMode();
    return;
  }
  if (surveyMode === 'bathroom') {
    pendingGeometry = { type: 'Point', coordinates: [event.latLng.lng(), event.latLng.lat()] };
    temporaryShape = new google.maps.Marker({ map, position: event.latLng, icon: markerSymbol('#416bd1', 'B'), title: 'Baño pendiente de guardar' });
    openFacilityDialog('bathroom');
  } else if (surveyMode === 'parking') {
    pendingParking.push(event.latLng);
    drawPendingParking();
    document.getElementById('finish-parking').disabled = pendingParking.length < 3;
    setHint(`Vértices: ${pendingParking.length}. Marcá el perímetro; necesitás al menos 3 vértices y luego cerrar el polígono.`);
  }
}
function startSurvey(category) {
  cancelSurvey();
  surveyMode = category;
  document.getElementById('cancel-survey').hidden = false;
  if (category === 'bathroom') setHint('Tocá el mapa en la entrada del baño. Podés mover o acercar el mapa antes de marcar.');
  else {
    document.getElementById('finish-parking').hidden = false;
    document.getElementById('finish-parking').disabled = true;
    setHint('Empezá marcando la entrada del estacionamiento; después tocá las esquinas para dibujar el contorno. La primera marca será el destino de la ruta.');
  }
}
function drawPendingParking() {
  if (temporaryShape) temporaryShape.setMap(null);
  if (pendingParking.length >= 3) {
    temporaryShape = new google.maps.Polygon({ map, paths: pendingParking, strokeColor: '#b76d25', strokeWeight: 2, fillColor: '#e4a65f', fillOpacity: 0.25, clickable: false });
  } else if (pendingParking.length === 2) {
    temporaryShape = new google.maps.Polyline({ map, path: pendingParking, strokeColor: '#b76d25', strokeWeight: 3, clickable: false });
  } else if (pendingParking.length === 1) {
    temporaryShape = new google.maps.Marker({ map, position: pendingParking[0], icon: markerSymbol('#c57a2b', 'P'), clickable: false });
  }
}
function finishParkingShape() {
  if (pendingParking.length < 3) return;
  pendingGeometry = { type: 'Polygon', coordinates: [pendingParking.map(point => [point.lng(), point.lat()])] };
  surveyMode = null;
  document.getElementById('finish-parking').hidden = true;
  openFacilityDialog('parking');
}
function openFacilityDialog(category) {
  document.getElementById('dialog-title').textContent = category === 'bathroom' ? 'Registrar baño' : 'Registrar estacionamiento';
  document.getElementById('geometry-summary').textContent = category === 'bathroom'
    ? `Punto: ${pendingGeometry.coordinates[1].toFixed(6)}, ${pendingGeometry.coordinates[0].toFixed(6)}`
    : `Área dibujada con ${pendingGeometry.coordinates[0].length} vértices.`;
  document.getElementById('facility-form').dataset.category = category;
  document.getElementById('facility-name').value = '';
  document.getElementById('facility-site').value = 'UV-13';
  document.getElementById('facility-accessibility').value = 'unknown';
  document.getElementById('facility-notes').value = '';
  document.getElementById('facility-dialog').showModal();
  document.getElementById('facility-name').focus();
}
function saveFacility(event) {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    const feature = SurveyData.createFacility({
      category: form.dataset.category,
      name: document.getElementById('facility-name').value,
      site: document.getElementById('facility-site').value,
      accessibility: document.getElementById('facility-accessibility').value,
      notes: document.getElementById('facility-notes').value,
      geometry: pendingGeometry
    });
    fieldSurvey = SurveyData.mergeCollections(fieldSurvey, { type: 'FeatureCollection', features: [feature] });
    persistSurvey();
    refreshFieldLayer();
    renderInventory();
    updateCounts();
    closeFacilityDialog();
    finishSurveyMode();
    focusFeature(feature);
    showStatus('Ubicación guardada en este navegador. Exportá el GeoJSON para compartirla.', 'success');
  } catch (error) {
    showStatus(error.message, 'error');
  }
}
function closeFacilityDialog() {
  document.getElementById('facility-dialog').close();
  if (temporaryShape) temporaryShape.setMap(null);
  temporaryShape = null;
  pendingGeometry = null;
  pendingParking = [];
  finishSurveyMode();
}
function cancelSurvey() {
  if (document.getElementById('facility-dialog').open) document.getElementById('facility-dialog').close();
  if (temporaryShape) temporaryShape.setMap(null);
  temporaryShape = null;
  pendingGeometry = null;
  pendingParking = [];
  finishSurveyMode();
}
function finishSurveyMode() {
  surveyMode = null;
  document.getElementById('finish-parking').hidden = true;
  document.getElementById('cancel-survey').hidden = true;
  document.getElementById('survey-hint').hidden = true;
}
function setHint(message) {
  const hint = document.getElementById('survey-hint');
  hint.textContent = message;
  hint.hidden = false;
}
function refreshFieldLayer() {
  fieldMapFeatures.forEach(feature => map.data.remove(feature));
  fieldMapFeatures = map.data.addGeoJson({ type: 'FeatureCollection', features: fieldSurvey.features });
  map.data.setStyle(styleFeature);
}
function persistSurvey() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fieldSurvey));
  } catch (error) {
    console.error(error);
    showStatus('El navegador no permitió guardar localmente. Exportá el GeoJSON para no perder este registro.', 'error');
  }
}
function updateCounts() {
  document.getElementById('bathroom-count').textContent = `${fieldSurvey.features.filter(feature => feature.properties.category === 'bathroom').length} relevados`;
  document.getElementById('parking-count').textContent = `${fieldSurvey.features.filter(feature => feature.properties.category === 'parking').length} relevados`;
}
function renderInventory() {
  const body = document.getElementById('inventory-body');
  const filter = document.getElementById('record-filter').value;
  const records = fieldSurvey.features.filter(feature => filter === 'all' || feature.properties.category === filter);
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
    [p.name, p.category === 'bathroom' ? 'Baño' : 'Estacionamiento', siteLabel(p.site), feature.geometry.type === 'Point' ? 'Punto' : 'Polígono', accessibilityLabel(p.accessibility), p.survey_date || '—'].forEach(value => {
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
    actions.append(focus, route, remove); row.append(actions); body.append(row);
  });
}
function handleInventoryClick(event) {
  const button = event.target.closest('button[data-record-id]');
  if (!button) return;
  const index = fieldSurvey.features.findIndex(feature => feature.properties.id === button.dataset.recordId);
  if (index < 0) return;
  if (button.dataset.action === 'focus') focusFeature(fieldSurvey.features[index]);
  if (button.dataset.action === 'route') routeToFeature(fieldSurvey.features[index]);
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
  if (originMarker) originMarker.setMap(null);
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
    if (routeOverlay) routeOverlay.setMap(null);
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
  if (routeOverlay) routeOverlay.setMap(null);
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
  return ({ 'UV-13': 'Módulos · UV-13', 'UV-32': 'Campus · UV-32', FINOR: 'FINOR · Montero', otro: 'Otro recinto' })[value] || String(value || '—');
}
function accessibilityLabel(value) { return ({ yes: 'Accesible', no: 'No accesible', unknown: 'No verificada' })[value] || 'No verificada'; }
