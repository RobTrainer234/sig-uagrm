(function () {
  'use strict';

  const root = typeof globalThis !== 'undefined' ? globalThis : window;
  const ConsultaData = root.ConsultaData || (typeof require === 'function' ? require('./consulta-data.js') : null);
  const SurveyData = root.SurveyData || (typeof require === 'function' ? require('../shared/survey-data.js') : null);
  const UagrmRouting = root.UagrmRouting || (typeof require === 'function' ? require('../shared/routing.js') : null);

  const STORAGE_KEY = 'uagrm-field-survey-v1';
  const HIDDEN_BASEMAP = [{ featureType: 'all', elementType: 'all', stylers: [{ visibility: 'off' }] }];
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
    lastRoute: null,
    routePolyline: null,
    selected: null,
    selectedBuilding: null,
    highlightedRecordId: null,
    category: 'all',
    site: 'all',
    basemap: 'gis',
    suggestions: [],
    activeSuggestionIndex: -1,
    map: null,
    dataLayer: null,
    mapFeatures: new Map(),
    labels: new Map(),
    layers: {
      boundaries: true,
      buildings: true,
      labels: true,
      pathways: false,
      bathrooms: true,
      parking: true
    },
    intent: { category: 'all', accessibility: 'all', scope: 'all' },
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
      return { records: ConsultaData.visibleRecords(valid.features || []), scope: 'guardados en este navegador' };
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
        strokeWeight: 2.5,
        scale: isHighlighted ? 8.5 : 6.5
      };
    }
    return {
      path: google.maps.SymbolPath.CIRCLE,
      fillColor: isHighlighted ? '#7d280e' : '#a73918',
      fillOpacity: 1,
      strokeColor: '#ffffff',
      strokeWeight: 2.5,
      scale: isHighlighted ? 8.5 : 7
    };
  }

  function styleFeature(feature) {
    const kind = feature.getProperty('category') || feature.getProperty('kind') || 'other';
    const id = feature.getProperty('__consultaId');
    const recordId = feature.getProperty('id');
    const isHighlighted = Boolean(recordId && recordId === state.highlightedRecordId);
    if (!layerVisible(kind) || !facilityMatchesActiveFilters(feature)) return { visible: false };
    if (kind === 'boundary') {
      return { fillColor: '#72a982', fillOpacity: 0.1, strokeColor: '#005440', strokeWeight: 2.5, clickable: false, zIndex: 1 };
    }
    if (kind === 'building') {
      const selected = id === state.selected;
      return {
        fillColor: selected ? '#2b5d73' : '#7594ad',
        fillOpacity: selected ? 0.82 : 0.58,
        strokeColor: selected ? '#133a4c' : '#466780',
        strokeWeight: selected ? 3 : 1,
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
        fillOpacity: isHighlighted ? 0.62 : 0.44,
        strokeColor: '#a73918',
        strokeWeight: isHighlighted ? 3 : 2,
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

  function addLabel(feature) {
    const name = feature.properties?.name;
    const point = coordinatesOf(feature);
    if (!name || !point) return;
    const id = keyFor(feature);
    const marker = new google.maps.Marker({
      map: state.layers.labels && state.layers.buildings ? state.map : null,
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
      selectBuilding(feature);
    });
    state.labels.set(id, marker);
  }

  function refreshLabelStyles() {
    state.labels.forEach(marker => {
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
    if (mode === 'gis') {
      state.map.setOptions({ mapTypeId: 'roadmap', styles: HIDDEN_BASEMAP, backgroundColor: '#eef3f0' });
    } else if (mode === 'roadmap') {
      state.map.setOptions({ mapTypeId: 'roadmap', styles: [] });
    } else {
      state.map.setOptions({ mapTypeId: 'satellite', styles: [] });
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
        fillColor: '#1e5f74',
        fillOpacity: 1,
        strokeColor: '#ffffff',
        strokeWeight: 3,
        scale: 7.5
      }
    });
  }

  function setOriginPickMode(active) {
    state.pickingOrigin = Boolean(active);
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

  function clearRoutePolyline() {
    if (state.routePolyline) {
      state.routePolyline.setMap(null);
      state.routePolyline = null;
    }
  }

  function clearRoute() {
    clearRoutePolyline();
    state.activeRouteTarget = null;
    state.pendingRouteTarget = null;
    state.lastRoute = null;
    setOriginPickMode(false);
    if ($('clear-route')) $('clear-route').hidden = true;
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

  function initMap() {
    const controlPos = google.maps.ControlPosition;
    state.map = new google.maps.Map($('map'), {
      center: { lat: -17.7762, lng: -63.194 },
      zoom: 15,
      mapTypeId: 'roadmap',
      styles: state.basemap === 'gis' ? HIDDEN_BASEMAP : [],
      backgroundColor: '#eef3f0',
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: true,
      fullscreenControlOptions: controlPos ? { position: controlPos.LEFT_TOP } : undefined,
      zoomControlOptions: controlPos ? { position: controlPos.RIGHT_BOTTOM } : undefined,
      clickableIcons: false,
      gestureHandling: 'greedy'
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
      else if (kind === 'bathroom' || kind === 'parking') focusRecordFromMap(item.source);
    });

    const pathwayFeatures = state.pathways.features || [];
    [...state.sites, ...state.buildings, ...pathwayFeatures, ...state.records].forEach(feature => {
      addFeature(feature);
      if (ConsultaData.featureKind(feature) === 'building') addLabel(feature);
    });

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
    state.labels.forEach(marker => marker.setMap(state.layers.labels && state.layers.buildings ? state.map : null));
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
      clearRoutePolyline();
      state.activeRouteTarget = feature;
      state.lastRoute = route;
      if (state.map) {
        state.routePolyline = new google.maps.Polyline({
          map: state.map,
          path: route.coordinates.map(([lng, lat]) => ({ lat, lng })),
          geodesic: true,
          strokeColor: '#005440',
          strokeOpacity: 0.94,
          strokeWeight: 5,
          clickable: false,
          zIndex: 14
        });
        renderOriginMarker();
        const routeBounds = new google.maps.LatLngBounds();
        route.coordinates.forEach(([lng, lat]) => routeBounds.extend({ lat, lng }));
        if (!routeBounds.isEmpty()) state.map.fitBounds(routeBounds, 56);
      }
      if ($('clear-route')) $('clear-route').hidden = false;
      const distanceMeters = Math.round(route.distanceMeters);
      const walkingMinutes = Math.max(1, Math.round(distanceMeters / 72));
      const summary = `Ruta peatonal hacia ${targetName}: ${distanceMeters} m · aprox. ${walkingMinutes} min a pie.`;
      setStatusBanner(summary, 'route');
      if ($('map-status')) $('map-status').textContent = summary;
      refreshCurrentView();
      refreshMap();
    } catch (error) {
      clearRoutePolyline();
      state.lastRoute = null;
      const isDisconnected = /no connected path/i.test(String(error?.message || ''));
      let destination = null;
      try { destination = UagrmRouting ? UagrmRouting.representativeCoordinate(feature) : null; } catch (_) { destination = null; }
      const canDrawReference = Boolean(state.origin && destination);
      let referenceText = '';
      if (canDrawReference) {
        const straightMeters = Math.round(ConsultaData.distanceMeters(state.origin, destination) || 0);
        const straightMinutes = Math.max(1, Math.round(straightMeters / 72));
        referenceText = ` Se muestra una línea de referencia en línea recta: ${straightMeters} m · aprox. ${straightMinutes} min a pie.`;
        state.activeRouteTarget = feature;
        if (state.map) {
          const path = [
            { lng: state.origin[0], lat: state.origin[1] },
            { lng: destination[0], lat: destination[1] }
          ];
          state.routePolyline = new google.maps.Polyline({
            map: state.map,
            path,
            geodesic: true,
            strokeColor: '#a73918',
            strokeOpacity: 0,
            strokeWeight: 4,
            clickable: false,
            zIndex: 14,
            icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.95, strokeColor: '#a73918', scale: 4 }, offset: '0', repeat: '14px' }]
          });
          renderOriginMarker();
          const referenceBounds = new google.maps.LatLngBounds();
          path.forEach(point => referenceBounds.extend(point));
          if (!referenceBounds.isEmpty()) state.map.fitBounds(referenceBounds, 72);
        }
        if ($('clear-route')) $('clear-route').hidden = false;
      } else {
        state.activeRouteTarget = null;
        if ($('clear-route')) $('clear-route').hidden = true;
        focusFeature(feature);
      }
      const warning = isDisconnected
        ? `No hay conexión peatonal interna continua hasta ${targetName} en los senderos mapeados (puede requerir cruce externo).${referenceText || ' Se centró el destino en el mapa.'}`
        : `El punto de inicio o el destino (${targetName}) está a más de 150 m de los senderos internos mapeados.${referenceText || ' Se centró el destino en el mapa.'}`;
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
    return selectedAccess === 'all' ? state.intent.accessibility : selectedAccess;
  }

  function selectBuilding(building) {
    state.selected = keyFor(building);
    state.selectedBuilding = building;
    const associated = buildingRecords(building);
    $('map-note').textContent = 'Asociación espacial referencial por geometría; no prueba pertenencia institucional.';
    const detail = $('building-detail');
    while (detail.firstChild) detail.removeChild(detail.firstChild);
    detail.hidden = false;
    const title = document.createElement('strong');
    title.textContent = building.properties?.name || 'Edificio sin nombre';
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
    focusFeature(building);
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

      if (item.distanceMeters != null) {
        const distanceLine = document.createElement('p');
        distanceLine.className = 'result-distance';
        distanceLine.textContent = `≈ ${Math.round(item.distanceMeters)} m en línea recta`;
        article.appendChild(distanceLine);
      }

      if (isRouted && state.lastRoute) {
        const routeMeters = Math.round(state.lastRoute.distanceMeters);
        const routeMins = Math.max(1, Math.round(routeMeters / 72));
        const routeLine = document.createElement('p');
        routeLine.className = 'result-route-summary';
        routeLine.textContent = `Ruta peatonal: ${routeMeters} m · aprox. ${routeMins} min a pie`;
        article.appendChild(routeLine);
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
      routeButton.textContent = 'Cómo llegar';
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

  function applyQuery() {
    const query = $('search').value.trim();
    const found = ConsultaData.searchText(state.records, state.buildings, query, { site: state.site });
    state.intent = found.plan || ConsultaData.normalizeQueryIntent(query);

    if (found.buildings.length !== 1) {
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

    const scope = found.buildings.length ? 'all' : state.intent.scope;
    const nearbyWithoutOrigin = scope === 'nearby' && !state.origin;
    const items = ConsultaData.queryRecords(candidateRecords, {
      category: state.category,
      accessibility: effectiveAccessibility(),
      site: state.site,
      scope,
      origin: state.origin
    });

    if (nearbyWithoutOrigin) {
      setStatusBanner('Para buscar servicios cercanos, activa «Usar mi ubicación» o elige un inicio en el mapa.', 'info');
    }

    renderResults(
      items,
      nearbyWithoutOrigin
        ? 'La consulta de proximidad requiere un punto de partida. Puedes usar tu ubicación o elegir inicio en el mapa.'
        : undefined
    );
    refreshMap();
    if (found.buildings.length === 1) {
      selectBuilding(found.buildings[0]);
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
    hideSuggestions();
    const nextIntent = ConsultaData.normalizeQueryIntent($('search').value);
    state.intent = nextIntent;
    if (nextIntent.category !== 'all') syncCategoryTabs(nextIntent.category);
    applyQuery();
  }

  async function interpret() {
    const query = $('search').value.trim();
    if (!query) return;
    try {
      const response = await fetch('/api/consulta/interpretar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: query })
      });
      if (!response.ok) throw new Error('interpretation unavailable');
      const result = await response.json();
      if (
        !['all', 'bathroom', 'parking'].includes(result.category) ||
        !['all', 'yes', 'no', 'unknown'].includes(result.accessibility) ||
        !['all', 'nearby'].includes(result.scope)
      ) {
        throw new Error('malformed interpretation');
      }
      state.intent = result;
      syncCategoryTabs(result.category);
      if (result.query) $('search').value = result.query;
      $('access').value = result.accessibility;
      applyQuery();
    } catch (error) {
      const fallback = ConsultaData.normalizeQueryIntent(query);
      state.intent = fallback;
      if (fallback.category !== 'all') syncCategoryTabs(fallback.category);
      applyQuery();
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
      $('site-filter').addEventListener('change', event => {
        state.site = event.target.value || 'all';
        state.selected = null;
        state.selectedBuilding = null;
        if ($('building-detail')) $('building-detail').hidden = true;
        applyQuery();
        fitSiteBounds(state.site);
      });
    }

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

    document.querySelectorAll('[data-basemap]').forEach(button => {
      button.addEventListener('click', () => setBasemap(button.dataset.basemap));
    });

    [
      ['layer-boundaries', 'boundaries'],
      ['layer-buildings', 'buildings'],
      ['layer-labels', 'labels'],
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
