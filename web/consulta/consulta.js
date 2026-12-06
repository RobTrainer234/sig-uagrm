(function () {
  'use strict';

  const root = typeof globalThis !== 'undefined' ? globalThis : window;
  const ConsultaData = root.ConsultaData || (typeof require === 'function' ? require('./consulta-data.js') : null);
  const SurveyData = root.SurveyData || (typeof require === 'function' ? require('../shared/survey-data.js') : null);
  const UagrmRouting = root.UagrmRouting || (typeof require === 'function' ? require('../shared/routing.js') : null);

  const STORAGE_KEY = 'uagrm-field-survey-v1';
  const SIG_MAP_TYPE = 'consulta-sig';
  const ROUTE_STREET_STYLES = [
    { featureType: 'poi.business', stylers: [{ visibility: 'off' }] },
    { featureType: 'transit', stylers: [{ visibility: 'off' }] },
    { featureType: 'road', elementType: 'geometry', stylers: [{ saturation: -65 }, { lightness: 12 }] }
  ];
  const ACCESS_LABEL = { yes: 'Sí, accesible', no: 'No accesible', unknown: 'No verificada' };

  const state = {
    buildings: [],
    sites: [],
    pathways: { type: 'FeatureCollection', features: [] },
    records: [],
    origin: null,
    originMarker: null,
    pickingOrigin: false,
    pendingRouteTarget: null,
    activeRouteTarget: null,
    routePolyline: null,
    routeCasing: null,
    routeDestinationMarker: null,
    routeReturnBasemap: null,
    routeStreetStyle: false,
    selected: null,
    selectedBuilding: null,
    highlightedRecordId: null,
    category: 'all',
    site: 'all',
    basemap: 'gis',
    satelliteLoadTimer: null,
    suggestions: [],
    activeSuggestionIndex: -1,
    map: null,
    dataLayer: null,
    mapFeatures: new Map(),
    labels: new Map(),
    markerMode: 'selected',
    layers: {
      boundaries: true,
      buildings: true,
      pathways: false,
      bathrooms: true,
      parking: true
    },
    intent: { category: 'all', accessibility: 'all', scope: 'all' },
    aiPlan: null,
    aiRequest: null,
    gptEnabled: false
  };

  const $ = id => document.getElementById(id);

  function getJson(url) {
    return fetch(url).then(response => {
      if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
      return response.json();
    });
  }

  function readRecords(seed) {
    try {
      const saved = root.localStorage && root.localStorage.getItem(STORAGE_KEY);
      if (!saved) return { records: ConsultaData.visibleRecords(seed.features || []), scope: 'base local' };
      const parsed = JSON.parse(saved);
      const valid = SurveyData ? SurveyData.validateCollection(parsed) : parsed;
      const merged = SurveyData ? SurveyData.migrateRegionalFacilities(valid, seed) : valid;
      return { records: ConsultaData.visibleRecords(merged.features || []), scope: 'guardados en este navegador' };
    } catch (error) {
      return { records: ConsultaData.visibleRecords(seed.features || []), scope: 'base local (guardado no válido)' };
    }
  }

  function setStatusBanner(message, tone) {
    const banner = $('location-status');
    if (!banner) return;
    banner.textContent = message;
    if (tone) banner.dataset.tone = tone;
    else delete banner.dataset.tone;
  }

  function coordinatesOf(feature) {
    return ConsultaData.toPoint(feature);
  }

  function eachCoordinate(coords, visit) {
    if (Array.isArray(coords) && typeof coords[0] === 'number') visit(coords);
    else if (Array.isArray(coords)) coords.forEach(item => eachCoordinate(item, visit));
  }

  function boundsFor(features) {
    const bounds = new google.maps.LatLngBounds();
    (features || []).forEach(feature => eachCoordinate(feature?.geometry?.coordinates, pair => bounds.extend({ lng: pair[0], lat: pair[1] })));
    return bounds;
  }

  function keyFor(feature) {
    return feature.properties?.building_id || feature.properties?.id || feature.properties?.site_id || `${ConsultaData.featureKind(feature)}-${Math.random()}`;
  }

  function layerVisible(kind) {
    return ({
      boundary: state.layers.boundaries,
      building: state.layers.buildings,
      pathway: state.layers.pathways,
      bathroom: state.layers.bathrooms,
      parking: state.layers.parking
    })[kind] !== false;
  }

  function facilityMatchesActiveFilters(feature) {
    const kind = feature.getProperty('category') || feature.getProperty('kind');
    if (kind !== 'bathroom' && kind !== 'parking') return true;
    if (state.category !== 'all' && kind !== state.category) return false;
    return ConsultaData.matchesSite(feature.getProperty('site'), state.site);
  }

  function markerIcon(kind, isHighlighted) {
    if (kind === 'bathroom') {
      return {
        path: google.maps.SymbolPath.CIRCLE,
        fillColor: isHighlighted ? '#005440' : '#0f6e56',
        fillOpacity: 1,
        strokeColor: '#ffffff',
        strokeWeight: 2,
        scale: isHighlighted ? 6 : 4
      };
    }
    return {
      path: google.maps.SymbolPath.CIRCLE,
      fillColor: isHighlighted ? '#7d280e' : '#a73918',
      fillOpacity: 1,
      strokeColor: '#ffffff',
      strokeWeight: 1.5,
      scale: isHighlighted ? 6 : 4
    };
  }

  function styleFeature(feature) {
    const kind = feature.getProperty('category') || feature.getProperty('kind') || 'other';
    const id = feature.getProperty('__consultaId');
    const recordId = feature.getProperty('id');
    const isHighlighted = Boolean(recordId && recordId === state.highlightedRecordId);
    const routing = Boolean(state.routePolyline);
    if (!layerVisible(kind) || !facilityMatchesActiveFilters(feature)) return { visible: false };
    if (routing && state.basemap === 'roadmap') return { visible: false };
    if (routing && ['bathroom', 'parking', 'pathway'].includes(kind)) return { visible: false };
    if (kind === 'boundary') {
      return { fillColor: '#72a982', fillOpacity: routing ? 0 : 0.1, strokeColor: '#005440', strokeOpacity: routing ? 0.3 : 1, strokeWeight: routing ? 1 : 2.5, clickable: true, zIndex: 1 };
    }
    if (kind === 'building') {
      const selected = id === state.selected;
      return {
        fillColor: selected ? '#2b5d73' : '#7594ad',
        fillOpacity: routing ? 0.14 : selected ? 0.82 : 0.58,
        strokeColor: selected ? '#133a4c' : '#466780',
        strokeOpacity: routing ? 0.35 : 1,
        strokeWeight: !routing && selected ? 3 : 1,
        clickable: true,
        zIndex: 3
      };
    }
    if (kind === 'pathway') {
      return { strokeColor: '#5e7d6c', strokeOpacity: 0.85, strokeWeight: 2, clickable: false, zIndex: 2 };
    }
    if (kind === 'bathroom') {
      return { icon: markerIcon(kind, isHighlighted), clickable: true, zIndex: isHighlighted ? 12 : 8 };
    }
    if (kind === 'parking') {
      const geometryType = feature.getGeometry()?.getType();
      if (geometryType === 'Point') return { icon: markerIcon(kind, isHighlighted), clickable: true, zIndex: isHighlighted ? 12 : 8 };
      return {
        fillColor: isHighlighted ? '#a73918' : '#d4653b',
        fillOpacity: isHighlighted ? 0.48 : 0.23,
        strokeColor: '#a73918',
        strokeWeight: isHighlighted ? 2 : 1,
        clickable: true,
        zIndex: isHighlighted ? 6 : 4
      };
    }
    return { visible: false };
  }

  function addFeature(feature) {
    const featureKey = keyFor(feature);
    const source = {
      type: 'FeatureCollection',
      features: [{ ...feature, properties: { ...feature.properties, __consultaId: featureKey } }]
    };
    const added = state.dataLayer.addGeoJson(source)[0];
    state.mapFeatures.set(featureKey, { source: feature, mapFeature: added });
    return added;
  }

  function labelStyle(text) {
    return {
      text,
      color: state.basemap === 'satellite' ? '#ffffff' : '#18372c',
      fontSize: '11px',
      fontWeight: '600'
    };
  }

  function buildingName(feature) {
    const { name, building_id: id } = feature.properties || {};
    return name || (id ? `Edificio ${id}` : 'Edificio sin nombre');
  }

  function addLabel(feature) {
    const isSite = ConsultaData.featureKind(feature) === 'boundary';
    const siteId = feature.properties?.site_id;
    const name = isSite ? feature.properties?.name || ConsultaData.siteLabel(siteId) : buildingName(feature);
    const point = coordinatesOf(feature);
    if (!name || !point) return;
    const id = keyFor(feature);
    const marker = new google.maps.Marker({
      map: null,
      position: { lng: point[0], lat: point[1] },
      label: labelStyle(name),
      title: name,
      clickable: true,
      optimized: false
    });
    marker.addListener('click', event => {
      if (state.pickingOrigin) {
        handleLatLngOriginPick(event?.latLng || marker.getPosition());
        return;
      }
      if (isSite) selectSite(siteId);
      else selectBuilding(feature);
    });
    state.labels.set(id, { marker, isSite, siteId });
  }

  function refreshLabelStyles() {
    state.labels.forEach(({ marker }) => {
      const title = typeof marker.getTitle === 'function' ? marker.getTitle() : '';
      if (title && typeof marker.setLabel === 'function') marker.setLabel(labelStyle(title));
    });
  }

  function setBasemap(mode) {
    if (!['gis', 'roadmap', 'satellite'].includes(mode)) return;
    state.basemap = mode;
    document.querySelectorAll('[data-basemap]').forEach(button => {
      const active = button.dataset.basemap === mode;
      button.setAttribute('aria-pressed', String(active));
      button.classList.toggle('is-active', active);
    });
    if (!state.map) return;
    const useRouteStyles = state.routeReturnBasemap !== null && mode === 'roadmap';
    if (useRouteStyles !== state.routeStreetStyle) {
      state.map.setOptions({ styles: useRouteStyles ? ROUTE_STREET_STYLES : null });
      state.routeStreetStyle = useRouteStyles;
    }
    const type = mode === 'gis' ? SIG_MAP_TYPE : mode;
    if (state.map.getMapTypeId() !== type) {
      clearTimeout(state.satelliteLoadTimer);
      const status = $('basemap-status');
      status.textContent = mode === 'satellite' ? 'Cargando imágenes satelitales…' : '';
      if (mode === 'satellite') {
        state.satelliteLoadTimer = setTimeout(() => {
          status.textContent = 'Las imágenes satelitales tardan en cargar. Puedes seguir usando Capas SIG o Calles.';
        }, 10000);
      }
      state.map.setMapTypeId(type);
    }
    refreshLabelStyles();
  }

  function syncCategoryTabs(category) {
    const normalized = ['all', 'bathroom', 'parking'].includes(category) ? category : 'all';
    state.category = normalized;
    document.querySelectorAll('[data-category]').forEach(button => {
      const active = button.dataset.category === normalized;
      button.setAttribute('aria-pressed', String(active));
      button.classList.toggle('is-active', active);
    });
  }

  function renderOriginMarker() {
    if (!state.map || !state.origin) return;
    const position = { lng: state.origin[0], lat: state.origin[1] };
    if (state.originMarker) {
      state.originMarker.setPosition(position);
      state.originMarker.setMap(state.map);
      return;
    }
    state.originMarker = new google.maps.Marker({
      map: state.map,
      position,
      title: 'Punto de partida',
      clickable: false,
      zIndex: 16,
      icon: {
        path: google.maps.SymbolPath.CIRCLE,
        fillColor: '#1769dc',
        fillOpacity: 1,
        strokeColor: '#ffffff',
        strokeWeight: 3,
        scale: 6
      }
    });
  }

  function setOriginPickMode(active) {
    state.pickingOrigin = Boolean(active);
    if (state.routePolyline) $('location-status').hidden = !state.pickingOrigin;
    const button = $('pick-origin');
    if (button) {
      button.setAttribute('aria-pressed', String(state.pickingOrigin));
      button.classList.toggle('is-active', state.pickingOrigin);
      button.textContent = state.pickingOrigin ? 'Cancelar inicio' : 'Elegir inicio en mapa';
    }
    if (state.map) {
      state.map.setOptions({ draggableCursor: state.pickingOrigin ? 'crosshair' : null });
    }
  }

  function extractCoordinates(latLng) {
    if (!latLng) return null;
    const lng = typeof latLng.lng === 'function' ? latLng.lng() : latLng.lng;
    const lat = typeof latLng.lat === 'function' ? latLng.lat() : latLng.lat;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    return [lng, lat];
  }

  function handleLatLngOriginPick(latLng) {
    const coords = extractCoordinates(latLng);
    if (!coords) return;
    applyOriginCoordinates(coords, 'Punto de partida seleccionado en el mapa.');
  }

  function applyOriginCoordinates(coords, message) {
    setOriginPickMode(false);
    state.origin = [coords[0], coords[1]];
    renderOriginMarker();
    refreshCurrentView();
    if (state.pendingRouteTarget) {
      const target = state.pendingRouteTarget;
      state.pendingRouteTarget = null;
      calculateRoute(target);
      return;
    }
    if (state.activeRouteTarget) {
      calculateRoute(state.activeRouteTarget);
      return;
    }
    setStatusBanner(message, 'info');
    if ($('map-status')) $('map-status').textContent = message;
  }

  function clearRouteOverlays() {
    for (const key of ['routePolyline', 'routeCasing', 'routeDestinationMarker']) {
      state[key]?.setMap(null);
      state[key] = null;
    }
  }

  function showRouteCard(details) {
    const visible = Boolean(details);
    if (!visible && state.routeReturnBasemap !== null) {
      const previous = state.routeReturnBasemap;
      state.routeReturnBasemap = null;
      setBasemap(previous);
    }
    $('route-card').hidden = !visible;
    $('clear-route').hidden = !visible;
    $('map-stage').classList.toggle('is-routing', visible);
    $('map-status').hidden = visible;
    $('location-status').hidden = visible && !state.pickingOrigin;
    if (!visible) return;
    $('route-mode').textContent = details.mode;
    $('route-destination').textContent = details.destination;
    $('route-metrics').textContent = details.metrics;
    $('route-note').textContent = details.note || '';
    $('route-note').hidden = !details.note;
  }

  function drawRouteOverlays(coordinates, destination, targetName, reference = false) {
    if (!state.map) return;
    if (state.routeReturnBasemap === null) {
      state.routeReturnBasemap = state.basemap;
      setBasemap('roadmap');
    }
    const path = coordinates.map(([lng, lat]) => ({ lat, lng }));
    const options = { map: state.map, path, geodesic: true, clickable: false };
    if (!reference) {
      state.routeCasing = new google.maps.Polyline({ ...options, strokeColor: '#1b2c89', strokeOpacity: 1, strokeWeight: 7, zIndex: 13 });
    }
    const lineStyle = reference ? {
      strokeOpacity: 0, strokeWeight: 4,
      icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, strokeColor: '#b45309', scale: 4 }, offset: '0', repeat: '14px' }]
    } : { strokeColor: '#3b60ef', strokeOpacity: 1, strokeWeight: 5 };
    state.routePolyline = new google.maps.Polyline({ ...options, ...lineStyle, zIndex: 14 });
    state.routeDestinationMarker = new google.maps.Marker({
      map: state.map,
      position: { lng: destination[0], lat: destination[1] },
      title: `Llegada: ${targetName}`,
      clickable: false,
      zIndex: 17
    });
    renderOriginMarker();
    const bounds = new google.maps.LatLngBounds();
    path.forEach(point => bounds.extend(point));
    if (!bounds.isEmpty()) state.map.fitBounds(bounds, 72);
  }

  function clearRoute() {
    clearRouteOverlays();
    showRouteCard(null);
    state.activeRouteTarget = null;
    state.pendingRouteTarget = null;
    setOriginPickMode(false);
    const msg = state.origin
      ? 'Ruta quitada. Tu punto de partida sigue disponible para otro recorrido.'
      : 'Ruta quitada.';
    setStatusBanner(msg, 'neutral');
    if ($('map-status')) $('map-status').textContent = msg;
    refreshCurrentView();
    refreshMap();
  }

  function fitSiteBounds(siteValue) {
    if (!state.map || !state.sites.length) return;
    const targetKey = ConsultaData.normalizeSiteKey(siteValue);
    const matchingSites = (!targetKey || targetKey === 'all')
      ? state.sites
      : state.sites.filter(site => ConsultaData.matchesSite(site.properties?.site_id || site.properties?.sigla, targetKey));
    if (!matchingSites.length) return;
    const bounds = boundsFor(matchingSites);
    if (!bounds.isEmpty()) state.map.fitBounds(bounds, 32);
  }

  function selectSite(siteValue) {
    state.site = ConsultaData.normalizeSiteKey(siteValue) || 'all';
    if ($('site-filter')) $('site-filter').value = state.site;
    state.selected = null;
    state.selectedBuilding = null;
    $('building-detail').hidden = true;
    applyQuery({ focusBuilding: false });
    fitSiteBounds(state.site);
  }

  function initMap() {
    const controlPos = google.maps.ControlPosition;
    state.map = new google.maps.Map($('map'), {
      center: { lat: -17.7762, lng: -63.194 },
      zoom: 15,
      mapTypeId: SIG_MAP_TYPE,
      backgroundColor: '#eef3f0',
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: true,
      fullscreenControlOptions: controlPos ? { position: controlPos.LEFT_TOP } : undefined,
      zoomControlOptions: controlPos ? { position: controlPos.RIGHT_BOTTOM } : undefined,
      clickableIcons: false,
      gestureHandling: 'greedy'
    });
    // SIG is a tile-free map type, so its styling cannot carry over to Google imagery.
    state.map.mapTypes.set(SIG_MAP_TYPE, {
      tileSize: new google.maps.Size(256, 256),
      minZoom: 0,
      maxZoom: 22,
      getTile: (_coord, _zoom, ownerDocument) => ownerDocument.createElement('div')
    });
    state.map.addListener('tilesloaded', () => {
      if (state.basemap !== 'satellite' || state.map.getMapTypeId() !== 'satellite') return;
      clearTimeout(state.satelliteLoadTimer);
      $('basemap-status').textContent = '';
    });
    setBasemap(state.basemap);

    state.dataLayer = new google.maps.Data({ map: state.map });
    state.dataLayer.setStyle(styleFeature);

    state.map.addListener('click', event => {
      if (state.pickingOrigin && event?.latLng) {
        handleLatLngOriginPick(event.latLng);
      }
    });

    state.dataLayer.addListener('click', event => {
      if (state.pickingOrigin && event?.latLng) {
        handleLatLngOriginPick(event.latLng);
        return;
      }
      const id = event.feature.getProperty('__consultaId');
      const item = state.mapFeatures.get(id);
      if (!item) return;
      const kind = ConsultaData.featureKind(item.source);
      if (kind === 'building') selectBuilding(item.source);
      else if (kind === 'boundary') selectSite(item.source.properties?.site_id);
      else if (kind === 'bathroom' || kind === 'parking') focusRecordFromMap(item.source);
    });

    const pathwayFeatures = state.pathways.features || [];
    [...state.sites, ...state.buildings, ...pathwayFeatures, ...state.records].forEach(feature => {
      addFeature(feature);
      const kind = ConsultaData.featureKind(feature);
      if (kind === 'building' || kind === 'boundary') addLabel(feature);
    });
    refreshMap();

    if (state.site !== 'all') {
      fitSiteBounds(state.site);
    } else {
      const centralSites = state.sites.filter(site => ['CAMPUS', 'MODULOS'].includes(site.properties?.site_id));
      const initialFeatures = centralSites.length ? centralSites : [...state.sites, ...state.buildings, ...pathwayFeatures, ...state.records];
      const bounds = boundsFor(initialFeatures);
      if (!bounds.isEmpty()) state.map.fitBounds(bounds, 30);
    }

    if (state.origin) renderOriginMarker();
    if (state.activeRouteTarget && state.origin) calculateRoute(state.activeRouteTarget);
    if (state.pickingOrigin) state.map.setOptions({ draggableCursor: 'crosshair' });
    $('map-status').textContent = 'Capas locales cargadas en Google Maps.';
  }

  function refreshMap() {
    if (!state.map || !state.dataLayer) return;
    state.dataLayer.setStyle(styleFeature);
    state.labels.forEach(({ marker, isSite, siteId }, id) => {
      const visible = !state.routePolyline && state.markerMode !== 'none' && (isSite
        ? state.layers.boundaries && (state.markerMode === 'all' || (!state.selected && state.site === siteId))
        : state.layers.buildings && (state.markerMode === 'all' || id === state.selected));
      marker.setMap(visible ? state.map : null);
    });
  }

  function focusFeature(feature) {
    if (!state.map || !feature) return;
    const bounds = boundsFor([feature]);
    if (!bounds.isEmpty()) state.map.fitBounds(bounds, 80);
  }

  function focusRecordOnMap(record) {
    state.highlightedRecordId = record.properties?.id || null;
    focusFeature(record);
    refreshCurrentView();
    refreshMap();
    if (root.matchMedia && root.matchMedia('(max-width: 800px)').matches) {
      $('map')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function focusRecordFromMap(record) {
    state.highlightedRecordId = record.properties?.id || null;
    focusFeature(record);
    const list = $('results-list');
    const recordId = record.properties?.id;
    const existingCard = recordId && list ? list.querySelector(`[data-record-id="${CSS.escape ? CSS.escape(recordId) : recordId}"]`) : null;
    if (existingCard) {
      refreshCurrentView();
      const updatedCard = list.querySelector(`[data-record-id="${CSS.escape ? CSS.escape(recordId) : recordId}"]`);
      updatedCard?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    } else {
      renderResults(ConsultaData.queryRecords([record], { origin: state.origin }));
    }
    refreshMap();
  }

  function requestRoute(feature) {
    if (feature.properties?.operational_status === 'out_of_service') return;
    const targetName = feature.properties?.name || labelFor(feature);
    state.highlightedRecordId = feature.properties?.id || null;
    if (!state.origin) {
      state.pendingRouteTarget = feature;
      setOriginPickMode(true);
      const message = `Selecciona tu punto de partida en el mapa o usa «Usar mi ubicación» para trazar la ruta hacia ${targetName}.`;
      setStatusBanner(message, 'info');
      if ($('map-status')) $('map-status').textContent = message;
      if (state.map) {
        const point = coordinatesOf(feature);
        if (point) state.map.panTo({ lng: point[0], lat: point[1] });
      }
      if (root.matchMedia && root.matchMedia('(max-width: 800px)').matches) {
        $('map')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      }
      refreshCurrentView();
      refreshMap();
      return;
    }
    calculateRoute(feature);
  }

  function calculateRoute(feature) {
    const targetName = feature.properties?.name || labelFor(feature);
    state.highlightedRecordId = feature.properties?.id || null;
    try {
      if (!UagrmRouting) throw new Error('Routing module unavailable.');
      const destination = UagrmRouting.representativeCoordinate(feature);
      const route = UagrmRouting.routeBetween(state.pathways, state.origin, destination, {
        maxSnapDistanceMeters: 150,
        buildings: state.buildings,
        bridgeGapMeters: 22
      });
      clearRouteOverlays();
      state.activeRouteTarget = feature;
      drawRouteOverlays(route.coordinates, destination, targetName);
      const distanceMeters = Math.round(route.distanceMeters);
      const walkingMinutes = Math.max(1, Math.round(distanceMeters / 72));
      const summary = `Ruta peatonal hacia ${targetName}: ${distanceMeters} m · aprox. ${walkingMinutes} min a pie.`;
      showRouteCard({ mode: 'Ruta a pie', destination: targetName, metrics: `${distanceMeters} m · ${walkingMinutes} min aprox.` });
      setStatusBanner(summary, 'route');
      if ($('map-status')) $('map-status').textContent = summary;
      refreshCurrentView();
      refreshMap();
    } catch (error) {
      clearRouteOverlays();
      const isDisconnected = /no connected path/i.test(String(error?.message || ''));
      let destination = null;
      try { destination = UagrmRouting ? UagrmRouting.representativeCoordinate(feature) : null; } catch (_) { destination = null; }
      const canDrawReference = Boolean(state.origin && destination);
      let referenceText = '';
      const reason = isDisconnected
        ? 'No hay conexión peatonal interna continua en los senderos mapeados.'
        : 'El punto de inicio o el destino está a más de 150 m de los senderos internos mapeados.';
      if (canDrawReference) {
        const straightMeters = Math.round(ConsultaData.distanceMeters(state.origin, destination) || 0);
        referenceText = ` Se muestra una línea de referencia en línea recta: ${straightMeters} m.`;
        state.activeRouteTarget = feature;
        drawRouteOverlays([state.origin, destination], destination, targetName, true);
        showRouteCard({ mode: 'Referencia en línea recta', destination: targetName, metrics: `${straightMeters} m en línea recta`, note: reason });
      } else {
        state.activeRouteTarget = null;
        showRouteCard(null);
        focusFeature(feature);
      }
      const warning = `${reason}${referenceText || ' Se centró el destino en el mapa.'}`;
      setStatusBanner(warning, 'warning');
      if ($('map-status')) $('map-status').textContent = warning;
      refreshCurrentView();
      refreshMap();
    }
  }

  function buildingRecords(building) {
    return state.records.filter(record => ConsultaData.associateFacility(record, [building]).building === building);
  }

  function effectiveAccessibility() {
    const selectedAccess = $('access') ? $('access').value : 'all';
    return selectedAccess === 'all' && !state.aiPlan ? state.intent.accessibility : selectedAccess;
  }

  function selectBuilding(building, { contextOnly = false } = {}) {
    state.selected = keyFor(building);
    state.selectedBuilding = building;
    const detail = $('building-detail');
    if (contextOnly) {
      detail.hidden = true;
      $('map-note').textContent = 'Servicios encontrados en el SIG para el edificio seleccionado.';
      if (!state.routePolyline) focusFeature(building);
      refreshMap();
      return;
    }
    const associated = buildingRecords(building);
    $('map-note').textContent = 'Asociación espacial referencial por geometría; no prueba pertenencia institucional.';
    while (detail.firstChild) detail.removeChild(detail.firstChild);
    detail.hidden = false;
    const title = document.createElement('strong');
    title.textContent = buildingName(building);
    detail.appendChild(title);
    const info = document.createElement('p');
    info.textContent = `${associated.length} registro(s) asociado(s) espacialmente. Conteo disponible en la aplicación; no es un total oficial.`;
    detail.appendChild(info);
    const items = ConsultaData.queryRecords(associated, {
      category: state.category,
      accessibility: effectiveAccessibility(),
      site: state.site,
      scope: 'all',
      origin: state.origin
    });
    renderResults(items);
    if (!state.routePolyline) focusFeature(building);
    refreshMap();
  }

  function labelFor(record) {
    return record.properties?.category === 'bathroom' ? 'Baño' : 'Estacionamiento';
  }

  function renderResults(items, emptyMessage) {
    const list = $('results-list');
    while (list.firstChild) list.removeChild(list.firstChild);
    $('result-count').textContent = `${items.length} resultado(s)`;

    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = emptyMessage || 'No hay registros que coincidan. Prueba otra búsqueda, recinto, categoría o estado.';
      list.appendChild(empty);
      return;
    }

    items.forEach(item => {
      const p = item.feature.properties || {};
      const isBathroom = p.category === 'bathroom';
      const accessKey = ['yes', 'no', 'unknown'].includes(p.accessibility) ? p.accessibility : 'unknown';
      const isActive = Boolean(p.id && p.id === state.highlightedRecordId);
      const isRouted = state.activeRouteTarget === item.feature;

      const article = document.createElement('article');
      article.className = 'result';
      if (isActive || isRouted) article.classList.add('is-active');
      if (isRouted) article.classList.add('is-routed');
      if (p.id) article.dataset.recordId = p.id;

      const heading = document.createElement('strong');
      heading.className = 'result-title';
      heading.textContent = p.name || labelFor(item.feature);
      article.appendChild(heading);

      const badges = document.createElement('div');
      badges.className = 'badge-row';

      const categoryBadge = document.createElement('span');
      categoryBadge.className = `badge badge-category ${isBathroom ? 'is-bathroom' : 'is-parking'}`;
      categoryBadge.textContent = labelFor(item.feature);
      badges.appendChild(categoryBadge);

      const accessBadge = document.createElement('span');
      accessBadge.className = `badge badge-access is-${accessKey}`;
      accessBadge.textContent = ACCESS_LABEL[accessKey];
      badges.appendChild(accessBadge);

      const siteBadge = document.createElement('span');
      siteBadge.className = 'badge badge-site';
      siteBadge.textContent = ConsultaData.siteLabel(p.site);
      badges.appendChild(siteBadge);

      const associatedBuilding = ConsultaData.associateFacility(item.feature, state.buildings).building;
      if (associatedBuilding?.properties?.name) {
        const buildingBadge = document.createElement('span');
        buildingBadge.className = 'badge badge-building';
        buildingBadge.textContent = associatedBuilding.properties.name;
        badges.appendChild(buildingBadge);
      }

      if (Number.isSafeInteger(p.building_floor_count) && p.building_floor_count > 0) {
        const floorBadge = document.createElement('span');
        floorBadge.className = 'badge badge-floors';
        floorBadge.textContent = `${p.building_floor_count} ${p.building_floor_count === 1 ? 'piso' : 'pisos'}`;
        badges.appendChild(floorBadge);
      }

      article.appendChild(badges);

      if (isBathroom && SurveyData) {
        const floors = SurveyData.bathroomFloorSummary(p.building_floor_count);
        if (floors) {
          const summary = document.createElement('p');
          summary.className = 'result-meta';
          summary.textContent = floors;
          article.appendChild(summary);
        }
      }

      if (item.distanceMeters != null && !isRouted) {
        const distanceLine = document.createElement('p');
        distanceLine.className = 'result-distance';
        distanceLine.textContent = `≈ ${Math.round(item.distanceMeters)} m en línea recta`;
        article.appendChild(distanceLine);
      }

      if (p.notes) {
        const note = document.createElement('p');
        note.className = 'hint result-notes';
        note.textContent = p.notes;
        article.appendChild(note);
      }

      const actions = document.createElement('div');
      actions.className = 'result-actions';

      const routeButton = document.createElement('button');
      routeButton.type = 'button';
      routeButton.className = 'btn-route primary';
      routeButton.disabled = p.operational_status === 'out_of_service';
      routeButton.textContent = routeButton.disabled ? 'Fuera de servicio' : 'Cómo llegar';
      routeButton.addEventListener('click', () => requestRoute(item.feature));
      actions.appendChild(routeButton);

      const focusButton = document.createElement('button');
      focusButton.type = 'button';
      focusButton.className = 'btn-focus secondary';
      focusButton.textContent = 'Ver en mapa';
      focusButton.addEventListener('click', () => focusRecordOnMap(item.feature));
      actions.appendChild(focusButton);

      article.appendChild(actions);
      list.appendChild(article);
    });
  }

  function refreshCurrentView() {
    if (state.aiPlan) {
      applyQuery();
      return;
    }
    if (state.selectedBuilding && !$('building-detail')?.hidden) {
      const associated = buildingRecords(state.selectedBuilding);
      const items = ConsultaData.queryRecords(associated, {
        category: state.category,
        accessibility: effectiveAccessibility(),
        site: state.site,
        scope: 'all',
        origin: state.origin
      });
      renderResults(items);
      return;
    }
    applyQuery();
  }

  function applyQuery({ focusBuilding = true } = {}) {
    const query = $('search').value.trim();
    const found = ConsultaData.searchText(state.records, state.buildings, state.aiPlan?.query ?? query, { site: state.site });
    state.intent = state.aiPlan ?? found.plan;

    const scope = found.buildings.length && !state.aiPlan ? 'all' : state.intent.scope;
    if (found.buildings.length !== 1 || scope === 'nearby') {
      state.selected = null;
      state.selectedBuilding = null;
      $('building-detail').hidden = true;
    }

    const textMatchedRecords = found.records.map(item => item.feature || item);
    let candidateRecords = textMatchedRecords;
    if (found.buildings.length) {
      const buildingRecords = state.records.filter(record => found.buildings.some(building => ConsultaData.associateFacility(record, [building]).building === building));
      const seen = new Set();
      candidateRecords = [...textMatchedRecords, ...buildingRecords].filter(record => {
        const key = record.properties?.id || record;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }

    const nearbyWithoutOrigin = scope === 'nearby' && !state.origin;
    const access = effectiveAccessibility();
    const items = ConsultaData.queryRecords(candidateRecords, {
      category: state.category,
      accessibility: access,
      site: state.site,
      scope,
      origin: state.origin
    });

    if (nearbyWithoutOrigin) {
      setStatusBanner('Para buscar servicios cercanos, activa «Usar mi ubicación» o elige un inicio en el mapa.', 'info');
    }

    const emptyMessage = nearbyWithoutOrigin
      ? 'Para ver servicios cercanos, usa tu ubicación o elige un inicio en el mapa.'
      : state.aiPlan && access !== 'all' ? 'No hay registros con ese filtro de accesibilidad. Puedes seleccionar «Todos los estados» para ampliar la búsqueda.' : undefined;
    if (state.aiPlan) {
      const building = found.buildings.length === 1 ? found.buildings[0] : null;
      const place = building
        ? (ConsultaData.queryPlan(state.aiPlan.query).text === 'ficct' ? 'FICCT' : buildingName(building))
        : state.site !== 'all' ? ConsultaData.siteLabel(state.site) : '';
      const type = state.category === 'bathroom' ? ['baño', 'baños'] : state.category === 'parking' ? ['parqueo', 'parqueos'] : ['servicio', 'servicios'];
      const count = items.length;
      const context = place ? ` para ${place}` : '';
      const message = count
        ? `${count} ${count === 1 ? `registro de ${type[0]}` : `registros de ${type[1]}`}${context}.`
        : emptyMessage || `No encontramos registros de ${type[1]}${context}.`;
      aiStatus(message, count ? 'success' : 'info', count > 0);
    }
    renderResults(items, emptyMessage);
    refreshMap();
    if (focusBuilding && found.buildings.length === 1 && scope !== 'nearby') {
      selectBuilding(found.buildings[0], { contextOnly: Boolean(state.aiPlan) });
    } else if (query && state.map && !state.routePolyline) {
      if (items.length === 1) {
        state.highlightedRecordId = items[0].properties?.id || null;
        focusFeature(items[0].feature);
        refreshMap();
      } else if (items.length > 1 && items.length <= 12) {
        const bounds = boundsFor(items.map(item => item.feature));
        if (!bounds.isEmpty()) state.map.fitBounds(bounds, 60);
      }
    }
  }

  function hideSuggestions() {
    state.suggestions = [];
    state.activeSuggestionIndex = -1;
    const list = $('search-suggestions');
    if (list) {
      while (list.firstChild) list.removeChild(list.firstChild);
      list.hidden = true;
    }
    if ($('search')) $('search').setAttribute('aria-expanded', 'false');
  }

  function updateActiveSuggestion() {
    const list = $('search-suggestions');
    if (!list) return;
    Array.from(list.children || []).forEach((node, index) => {
      const active = index === state.activeSuggestionIndex;
      node.classList.toggle('is-active', active);
      node.setAttribute('aria-selected', String(active));
    });
  }

  function appendHighlightedLabel(container, label, matchText) {
    const text = String(label || '');
    const foldedText = ConsultaData.foldText(text);
    const words = ConsultaData.foldText(matchText || '').split(/\s+/).filter(Boolean);
    const firstMatch = words
      .map(word => ({ word, idx: foldedText.indexOf(word) }))
      .filter(entry => entry.idx >= 0)
      .sort((a, b) => a.idx - b.idx)[0];
    if (!firstMatch) {
      container.appendChild(document.createTextNode(text));
      return;
    }
    const start = firstMatch.idx;
    const end = start + firstMatch.word.length;
    if (start > 0) container.appendChild(document.createTextNode(text.slice(0, start)));
    const strong = document.createElement('strong');
    strong.textContent = text.slice(start, end);
    container.appendChild(strong);
    if (end < text.length) container.appendChild(document.createTextNode(text.slice(end)));
  }

  function selectSuggestion(item) {
    if (!item) return;
    resetAiSearch();
    hideSuggestions();
    if (item.type === 'query') {
      $('search').value = item.query;
      commitSearch();
      return;
    }
    $('search').value = item.label;
    state.intent = ConsultaData.normalizeQueryIntent(item.label);
    if (item.type === 'building') {
      state.highlightedRecordId = null;
      selectBuilding(item.feature);
      return;
    }
    state.selected = null;
    state.selectedBuilding = null;
    if ($('building-detail')) $('building-detail').hidden = true;
    state.highlightedRecordId = item.feature.properties?.id || null;
    focusFeature(item.feature);
    renderResults(ConsultaData.queryRecords([item.feature], { origin: state.origin }));
    refreshMap();
  }

  function renderSuggestions(rawQuery) {
    const trimmed = String(rawQuery || '').trim();
    const list = $('search-suggestions');
    if (!list || !trimmed) {
      hideSuggestions();
      return;
    }
    const matches = typeof ConsultaData.suggest === 'function'
      ? ConsultaData.suggest(state.records, state.buildings, trimmed, { site: state.site, category: state.category, limit: 6 })
      : [];
    const items = [
      {
        type: 'query',
        query: trimmed,
        label: trimmed,
        sublabel: 'Presiona Enter para ver todos los resultados'
      },
      ...matches
    ];
    state.suggestions = items;
    state.activeSuggestionIndex = -1;
    while (list.firstChild) list.removeChild(list.firstChild);

    items.forEach((item, index) => {
      const li = document.createElement('li');
      li.className = 'suggestion-item';
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');

      const icon = document.createElement('span');
      icon.className = `suggestion-icon is-${item.type}`;
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = item.type === 'query' ? '⌕' : item.type === 'bathroom' ? 'B' : item.type === 'parking' ? 'P' : 'E';
      li.appendChild(icon);

      const body = document.createElement('div');
      body.className = 'suggestion-body';

      const title = document.createElement('span');
      title.className = 'suggestion-title';
      if (item.type === 'query') {
        title.textContent = item.label;
      } else {
        appendHighlightedLabel(title, item.label, item.matchText);
      }
      body.appendChild(title);

      const sub = document.createElement('span');
      sub.className = 'suggestion-sub';
      sub.textContent = item.sublabel;
      body.appendChild(sub);

      li.appendChild(body);
      li.addEventListener('mousedown', event => {
        event.preventDefault?.();
        selectSuggestion(items[index]);
      });
      li.addEventListener('click', () => {
        selectSuggestion(items[index]);
      });
      list.appendChild(li);
    });

    list.hidden = false;
    $('search').setAttribute('aria-expanded', 'true');
  }

  function commitSearch() {
    resetAiSearch();
    hideSuggestions();
    const nextIntent = ConsultaData.normalizeQueryIntent($('search').value);
    state.intent = nextIntent;
    if (nextIntent.category !== 'all') syncCategoryTabs(nextIntent.category);
    applyQuery();
  }

  function aiStatus(message, tone = 'info', hasResults = false) {
    const status = $('ai-status');
    status.textContent = message;
    status.hidden = !message;
    const feedback = $('ai-feedback');
    feedback.hidden = !message;
    feedback.dataset.tone = tone;
    $('ai-results-link').hidden = !hasResults;
  }

  function resetAiSearch() {
    if (state.aiPlan) {
      syncCategoryTabs('all');
      $('access').value = 'all';
    }
    state.aiPlan = null;
    state.aiRequest?.abort();
    state.aiRequest = null;
    $('interpret').disabled = false;
    aiStatus('');
  }

  async function interpret() {
    const query = $('search').value.trim();
    if (!state.gptEnabled || state.aiRequest) return;
    if (!query || [...query].length > 1000) {
      aiStatus(query ? 'Escribe una consulta de hasta 1000 caracteres.' : 'Escribe qué quieres encontrar en el campus.');
      $('search').focus();
      return;
    }
    hideSuggestions();
    const request = new AbortController();
    const timeout = setTimeout(() => request.abort(), 12000);
    state.aiRequest = request;
    $('interpret').disabled = true;
    aiStatus('Buscando en el SIG…');
    try {
      const response = await fetch('/api/consulta/interpretar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
        signal: request.signal
      });
      if (!response.ok || response.headers.get('X-Consulta-Source') !== 'gpt') throw new Error('interpretation unavailable');
      const result = await response.json();
      if (state.aiRequest !== request) return;
      if (
        typeof result?.query !== 'string' || [...result.query].length > 200 ||
        !['all', 'bathroom', 'parking'].includes(result.category) ||
        !['all', 'yes', 'no', 'unknown'].includes(result.accessibility) ||
        !['all', 'nearby'].includes(result.scope)
      ) {
        throw new Error('malformed interpretation');
      }
      state.aiPlan = result;
      syncCategoryTabs(result.category);
      $('access').value = result.accessibility;
      applyQuery();
    } catch {
      if (state.aiRequest !== request) return;
      state.aiRequest = null;
      commitSearch();
      aiStatus('GPT no está disponible en este momento. Se muestran los resultados de la búsqueda local.');
    } finally {
      clearTimeout(timeout);
      if (state.aiRequest === request) {
        state.aiRequest = null;
        $('interpret').disabled = false;
      }
    }
  }

  function locate() {
    if (!navigator.geolocation) {
      setStatusBanner('Este navegador no ofrece geolocalización; puedes elegir tu inicio en el mapa.', 'warning');
      return;
    }
    setStatusBanner('Solicitando ubicación…', 'info');
    navigator.geolocation.getCurrentPosition(
      position => {
        const coords = [position.coords.longitude, position.coords.latitude];
        const accuracy = Math.round(position.coords.accuracy);
        applyOriginCoordinates(coords, `Ubicación aproximada activa (precisión reportada: ${accuracy} m).`);
      },
      () => {
        setStatusBanner('No se concedió la ubicación. Puedes usar «Elegir inicio en mapa» o consultar sin GPS.', 'warning');
      }
    );
  }

  function loadGoogleMaps() {
    const key = root.GOOGLE_MAPS_API_KEY;
    if (!key || key === 'PEGAR_LA_API_KEY_AQUI') {
      $('map-status').textContent = 'Google Maps no está configurado; las listas siguen disponibles.';
      return;
    }
    root.initConsultaMap = initMap;
    const script = document.createElement('script');
    const source = new URL('https://maps.googleapis.com/maps/api/js');
    source.searchParams.set('key', key);
    source.searchParams.set('callback', 'initConsultaMap');
    source.searchParams.set('loading', 'async');
    source.searchParams.set('v', 'weekly');
    script.src = source.toString();
    script.async = true;
    script.onerror = () => {
      $('map-status').textContent = 'Google Maps no pudo cargarse; las listas siguen disponibles.';
    };
    document.head.appendChild(script);
  }

  async function start() {
    try {
      const [seed, sites, buildings, pathways] = await Promise.all([
        getJson('data/field-survey.geojson'),
        getJson('data/uagrm-sites.geojson'),
        getJson('data/uagrm-buildings.geojson'),
        getJson('data/uagrm-pathways.geojson')
      ]);
      const loaded = readRecords(seed);
      state.records = loaded.records;
      state.sites = sites.features || [];
      state.buildings = buildings.features || [];
      state.pathways = { type: 'FeatureCollection', features: pathways.features || [] };
      $('scope').textContent = `Alcance: registros ${loaded.scope} · Solo lectura.`;
    } catch (error) {
      $('scope').textContent = 'No se pudieron cargar las capas locales; las listas disponibles no fueron inventadas.';
    }
    applyQuery();
    loadGoogleMaps();
    try {
      const config = await getJson('/api/consulta/config');
      state.gptEnabled = config.gptEnabled === true;
      $('interpret').hidden = !state.gptEnabled;
    } catch (error) {
      $('interpret').hidden = true;
    }
  }

  function bindEvents() {
    $('search').addEventListener('input', () => {
      resetAiSearch();
      renderSuggestions($('search').value);
    });

    $('search').addEventListener('search', () => {
      if (!$('search').value.trim()) {
        hideSuggestions();
        commitSearch();
      }
    });

    $('search').addEventListener('keydown', event => {
      const list = $('search-suggestions');
      const isOpen = Boolean(list && !list.hidden && state.suggestions.length);
      if (event.key === 'ArrowDown') {
        event.preventDefault?.();
        if (!isOpen) {
          renderSuggestions($('search').value);
          return;
        }
        state.activeSuggestionIndex = (state.activeSuggestionIndex + 1) % state.suggestions.length;
        updateActiveSuggestion();
      } else if (event.key === 'ArrowUp' && isOpen) {
        event.preventDefault?.();
        state.activeSuggestionIndex = state.activeSuggestionIndex <= 0
          ? state.suggestions.length - 1
          : state.activeSuggestionIndex - 1;
        updateActiveSuggestion();
      } else if (event.key === 'Escape' && isOpen) {
        event.preventDefault?.();
        hideSuggestions();
      } else if (event.key === 'Enter') {
        if (isOpen && state.activeSuggestionIndex >= 0) {
          event.preventDefault?.();
          selectSuggestion(state.suggestions[state.activeSuggestionIndex]);
        } else if (!$('search-form')) {
          event.preventDefault?.();
          commitSearch();
        }
      }
    });

    if ($('search-form')) {
      $('search-form').addEventListener('submit', event => {
        event.preventDefault?.();
        const list = $('search-suggestions');
        const isOpen = Boolean(list && !list.hidden && state.suggestions.length);
        if (isOpen && state.activeSuggestionIndex >= 0) {
          selectSuggestion(state.suggestions[state.activeSuggestionIndex]);
          return;
        }
        commitSearch();
      });
    }

    if (typeof document.addEventListener === 'function') {
      document.addEventListener('click', event => {
        const form = $('search-form');
        if (!form || !event?.target) return;
        if (typeof form.contains === 'function' && !form.contains(event.target)) {
          hideSuggestions();
        }
      });
    }

    document.querySelectorAll('[data-category]').forEach(button => {
      button.addEventListener('click', () => {
        syncCategoryTabs(button.dataset.category);
        refreshCurrentView();
        refreshMap();
      });
    });

    if ($('site-filter')) {
      $('site-filter').addEventListener('change', event => selectSite(event.target.value));
    }

    $('marker-mode')?.addEventListener('change', event => {
      state.markerMode = event.target.value;
      refreshMap();
    });

    $('access').addEventListener('change', () => {
      refreshCurrentView();
    });

    $('locate').addEventListener('click', locate);

    if ($('pick-origin')) {
      $('pick-origin').addEventListener('click', () => {
        if (state.pickingOrigin) {
          state.pendingRouteTarget = null;
          setOriginPickMode(false);
          setStatusBanner(
            state.origin ? 'Punto de partida activo.' : 'Selección de inicio cancelada.',
            'neutral'
          );
          return;
        }
        setOriginPickMode(true);
        const target = state.pendingRouteTarget;
        const msg = target
          ? `Selecciona tu punto de partida en el mapa para ir hacia ${target.properties?.name || labelFor(target)}.`
          : 'Haz clic en cualquier punto del mapa para fijar tu inicio.';
        setStatusBanner(msg, 'info');
        if ($('map-status')) $('map-status').textContent = msg;
      });
    }

    if ($('clear-route')) {
      $('clear-route').addEventListener('click', clearRoute);
    }

    $('interpret').addEventListener('click', interpret);
    $('ai-results-link').addEventListener('click', event => {
      event.preventDefault();
      const toggle = $('results-toggle');
      if (toggle.getAttribute('aria-expanded') === 'false') toggle.click();
      $('results').scrollIntoView?.({ block: 'start' });
    });

    document.querySelectorAll('[data-basemap]').forEach(button => {
      button.addEventListener('click', () => {
        const mode = button.dataset.basemap;
        if (state.routeReturnBasemap !== null) state.routeReturnBasemap = mode;
        setBasemap(mode);
        if (state.routePolyline) refreshMap();
      });
    });

    [
      ['layer-boundaries', 'boundaries'],
      ['layer-buildings', 'buildings'],
      ['layer-pathways', 'pathways'],
      ['layer-bathrooms', 'bathrooms'],
      ['layer-parking', 'parking']
    ].forEach(([id, key]) => {
      const input = $(id);
      if (!input) return;
      input.addEventListener('change', event => {
        state.layers[key] = event.target.checked;
        refreshMap();
      });
    });

    $('results-toggle').addEventListener('click', event => {
      const expanded = event.currentTarget.getAttribute('aria-expanded') === 'true';
      event.currentTarget.setAttribute('aria-expanded', String(!expanded));
      event.currentTarget.textContent = expanded ? 'Mostrar resultados' : 'Ocultar resultados';
      $('results').classList.toggle('is-collapsed', expanded);
    });

    const resultsContainer = $('results-toggle').closest('.results');
    if (resultsContainer) resultsContainer.id = 'results';
  }

  if (typeof document !== 'undefined' && $('search')) {
    bindEvents();
    start();
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { readRecords };
  }
})();
