(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ConsultaData = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const PENDING_ID = 'uagrm-veterinaria-parking-05';
  const CATEGORIES = new Set(['bathroom', 'parking']);
  const ACCESS = new Set(['yes', 'no', 'unknown']);
  const SITE_CODES = ['FINOR', 'FICH', 'FIVC', 'FINI', 'FAICHI', 'FINE'];
  const SITE_LABELS = Object.freeze({
    MODULOS: 'Módulos (UV-13)',
    CAMPUS: 'Campus (UV-32)',
    FINOR: 'FINOR · Montero',
    FICH: 'FICH · Camiri',
    FIVC: 'FIVC · Vallegrande',
    FINI: 'FINI · Yapacaní',
    FAICHI: 'FAICHI · San Ignacio',
    FINE: 'FINE · San Julián'
  });
  const SITE_ALIASES = new Map([
    ['MODULOS', 'MODULOS'],
    ['MÓDULOS', 'MODULOS'],
    ['UV-13', 'MODULOS'],
    ['UV13', 'MODULOS'],
    ['CAMPUS', 'CAMPUS'],
    ['UV-32', 'CAMPUS'],
    ['UV32', 'CAMPUS'],
    ['FINOR', 'FINOR'],
    ['FICH', 'FICH'],
    ['FIVC', 'FIVC'],
    ['FINI', 'FINI'],
    ['FAICHI', 'FAICHI'],
    ['FINE', 'FINE']
  ]);

  function foldText(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
  }

  function normalizeSiteKey(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (raw.toLowerCase() === 'all') return 'all';
    const upper = raw.toLocaleUpperCase();
    if (SITE_ALIASES.has(upper)) return SITE_ALIASES.get(upper);
    const foldedUpper = foldText(raw).toUpperCase();
    if (foldedUpper.includes('UV-13') || foldedUpper.includes('UV13') || foldedUpper.includes('MODULOS')) return 'MODULOS';
    if (foldedUpper.includes('UV-32') || foldedUpper.includes('UV32') || foldedUpper.includes('CAMPUS')) return 'CAMPUS';
    for (const code of SITE_CODES) {
      if (foldedUpper === code || foldedUpper.startsWith(`${code} `) || foldedUpper.startsWith(`${code}·`) || foldedUpper.startsWith(`${code}-`)) return code;
    }
    return upper;
  }

  function matchesSite(recordSite, filterSite) {
    const target = normalizeSiteKey(filterSite);
    if (!target || target === 'all') return true;
    const actual = normalizeSiteKey(recordSite);
    return Boolean(actual) && actual === target;
  }

  function siteLabel(value) {
    const key = normalizeSiteKey(value);
    return SITE_LABELS[key] || String(value || '').trim() || 'Recinto no especificado';
  }

  const toPoint = feature => {
    const c = feature?.geometry?.coordinates;
    if (feature?.geometry?.type === 'Point') return c;
    if (!Array.isArray(c)) return null;
    const points = [];
    const visit = value => { if (Array.isArray(value) && typeof value[0] === 'number') points.push(value); else if (Array.isArray(value)) value.forEach(visit); };
    visit(c);
    if (!points.length) return null;
    return points.reduce((a, p) => [a[0] + p[0], a[1] + p[1]], [0, 0]).map(v => v / points.length);
  };

  function rings(feature) {
    const g = feature?.geometry;
    if (g?.type === 'Polygon') return g.coordinates || [];
    if (g?.type === 'MultiPolygon') return (g.coordinates || []).flat(1);
    return [];
  }

  function pointInRing(point, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      const hit = ((yi > point[1]) !== (yj > point[1])) && point[0] < (xj - xi) * (point[1] - yi) / ((yj - yi) || Number.EPSILON) + xi;
      if (hit) inside = !inside;
    }
    return inside;
  }

  function pointInFeature(point, feature) {
    return rings(feature).some((ring, index) => pointInRing(point, ring) && index % 2 === 0);
  }

  function distanceMeters(a, b) {
    if (!a || !b) return null;
    const rad = Math.PI / 180, dLat = (b[1] - a[1]) * rad, dLon = (b[0] - a[0]) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
    return 6371008.8 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  function visibleRecords(records) { return (records || []).filter(f => f?.properties?.id !== PENDING_ID); }

  function associateFacility(facility, buildings) {
    const point = toPoint(facility);
    const building = point && (buildings || []).find(candidate => pointInFeature(point, candidate));
    return { building: building || null, relation: building ? 'spatial reference' : 'unmatched' };
  }

  function featureKind(feature) {
    return feature?.properties?.category || feature?.properties?.kind || 'other';
  }

  function normalizeQueryIntent(query) {
    const value = foldText(query);
    const category = /ban|sanitari|toilet|servicio higienic/.test(value) ? 'bathroom' : /estacion|parque|parking/.test(value) ? 'parking' : 'all';
    const accessibility = /no accesible|inaccesible|sin acceso/.test(value) ? 'no' : /no verificada|desconocida|sin verificar/.test(value) ? 'unknown' : /accesible|con acceso/.test(value) ? 'yes' : 'all';
    return { category, accessibility, scope: /cerca|cercan|proxim|ubicacion|mi posicion|alrededor/.test(value) ? 'nearby' : 'all' };
  }

  const SEMANTIC_STOPWORDS = new Set([
    'bano', 'banos', 'sanitario', 'sanitarios', 'toilet', 'toilets', 'servicio', 'higienico', 'higienicos',
    'estacionamiento', 'estacionamientos', 'parqueo', 'parqueos', 'parking',
    'cerca', 'cercas', 'cercano', 'cercanos', 'cercana', 'cercanas', 'proximo', 'proxima', 'proximos', 'proximas',
    'ubicacion', 'posicion', 'alrededor', 'mi', 'mis', 'de', 'del', 'en', 'la', 'el', 'los', 'las',
    'hay', 'cuantos', 'cuantas', 'cuanto', 'cuanta', 'por', 'favor'
  ]);
  const ACCESS_STOPWORDS = new Set([
    'accesible', 'accesibles', 'inaccesible', 'inaccesibles', 'accesibilidad', 'acceso', 'con', 'sin',
    'verificada', 'verificado', 'verificacion', 'verificar', 'desconocida', 'desconocido'
  ]);

  function queryPlan(query) {
    const raw = String(query || '').toLocaleLowerCase().replace(/\bf\s*\.\s*i\s*\.\s*c\s*\.\s*c\s*\.\s*t\b/g, 'ficct').replace(/[¿?¡!.,]/g, ' ');
    const text = raw
      .split(/\s+/)
      .filter(Boolean)
      .filter(word => {
        const folded = foldText(word);
        return !SEMANTIC_STOPWORDS.has(folded) && !ACCESS_STOPWORDS.has(folded);
      })
      .join(' ');
    return { text, ...normalizeQueryIntent(query) };
  }

  function queryRecords(records, options = {}) {
    const origin = options.origin || null;
    return visibleRecords(records).filter(feature => {
      const p = feature.properties || {};
      const categoryMatch = !options.category || options.category === 'all' || p.category === options.category;
      const accessMatch = !options.accessibility || options.accessibility === 'all' || (ACCESS.has(options.accessibility) && p.accessibility === options.accessibility);
      const siteMatch = matchesSite(p.site, options.site);
      return categoryMatch && accessMatch && siteMatch;
    }).map(feature => ({ feature, properties: feature.properties, distanceMeters: distanceMeters(origin, toPoint(feature)) }))
      .filter(item => options.scope !== 'nearby' || (item.distanceMeters != null && item.distanceMeters <= (options.radiusMeters || 2000)))
      .sort((a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity));
  }

  function buildingMatches(feature, needle) {
    const foldedNeedle = foldText(needle).trim();
    if (!foldedNeedle) return false;
    const name = foldText(feature.properties?.name);
    if (name.includes(foldedNeedle)) return true;
    // FICCT is an alias only for the exact source name, never a replacement for it.
    return foldedNeedle === 'ficct' && name === 'facultad de ingenieria en ciencias de la computacion y telecomunicaciones';
  }

  function recordSearchableText(feature) {
    const p = feature?.properties || {};
    const categorySynonyms = p.category === 'parking'
      ? 'estacionamiento estacionamientos parqueo parqueos parking'
      : p.category === 'bathroom'
        ? 'bano banos sanitario sanitarios toilet servicio higienico'
        : '';
    return foldText([
      p.name,
      p.site,
      siteLabel(p.site),
      p.notes,
      p.codigo,
      categorySynonyms
    ].filter(Boolean).join(' '));
  }

  function searchText(records, buildings, query, options = {}) {
    const plan = queryPlan(query);
    const foldedNeedle = foldText(plan.text).trim();
    const candidateBuildings = (buildings || []).filter(b => {
      const bSite = b?.properties?.site_id || b?.properties?.site;
      return !bSite || matchesSite(bSite, options.site);
    });
    if (!foldedNeedle) return { buildings: [], records: queryRecords(records, { site: options.site }), plan };
    const words = foldedNeedle.split(/\s+/).filter(Boolean);
    const matches = candidateBuildings.filter(f => {
      const foldedName = foldText(f.properties?.name);
      return buildingMatches(f, foldedNeedle) || (words.length > 0 && words.every(word => foldedName.includes(word)));
    });
    const recordsFound = visibleRecords(records).filter(f => {
      if (!matchesSite(f.properties?.site, options.site)) return false;
      const hay = recordSearchableText(f);
      return words.every(word => hay.includes(word));
    });
    return { buildings: matches, records: queryRecords(recordsFound, { site: options.site }), plan };
  }

  function suggest(records, buildings, query, options = {}) {
    const rawFolded = foldText(query).replace(/[¿?¡!.,]/g, ' ').trim();
    if (!rawFolded) return [];
    const plan = queryPlan(query);
    const planNeedle = foldText(plan.text).trim();
    const searchNeedle = planNeedle || rawFolded;
    const words = searchNeedle.split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const limit = Number.isFinite(options.limit) && options.limit > 0 ? options.limit : 6;

    const scoreCandidate = (label, hay) => {
      const foldedLabel = foldText(label);
      if (!words.every(word => hay.includes(word))) return null;
      if (foldedLabel.startsWith(searchNeedle)) return 0;
      if (words.every(word => foldedLabel.includes(word))) return 1;
      return 2;
    };

    const candidates = [];

    visibleRecords(records).forEach(feature => {
      const p = feature.properties || {};
      if (!matchesSite(p.site, options.site)) return;
      if (options.category && options.category !== 'all' && p.category !== options.category) return;
      const label = p.name || (p.category === 'bathroom' ? 'Baño' : 'Estacionamiento');
      const hay = recordSearchableText(feature);
      const score = scoreCandidate(label, hay);
      if (score === null) return;
      const categoryText = p.category === 'bathroom' ? 'Baño' : 'Estacionamiento';
      candidates.push({
        type: p.category === 'bathroom' ? 'bathroom' : 'parking',
        label,
        sublabel: `${categoryText} · ${siteLabel(p.site)}`,
        matchText: searchNeedle,
        score,
        feature
      });
    });

    (buildings || []).forEach(feature => {
      const p = feature.properties || {};
      const bSite = p.site_id || p.site;
      if (bSite && !matchesSite(bSite, options.site)) return;
      const label = p.name || '';
      if (!label) return;
      const foldedName = foldText(label);
      const aliasHit = planNeedle === 'ficct' && foldedName === 'facultad de ingenieria en ciencias de la computacion y telecomunicaciones';
      const score = aliasHit ? 0 : scoreCandidate(label, foldedName);
      if (score === null) return;
      const sublabel = bSite ? `Edificio / Facultad · ${siteLabel(bSite)}` : 'Edificio / Facultad';
      candidates.push({
        type: 'building',
        label,
        sublabel,
        matchText: searchNeedle,
        score,
        feature
      });
    });

    candidates.sort((a, b) => a.score - b.score || a.label.localeCompare(b.label, 'es'));

    const seen = new Set();
    const results = [];
    for (const item of candidates) {
      const key = `${item.type}:${item.feature.properties?.id || item.feature.properties?.building_id || item.label}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        type: item.type,
        label: item.label,
        sublabel: item.sublabel,
        matchText: item.matchText,
        feature: item.feature
      });
      if (results.length >= limit) break;
    }
    return results;
  }

  return {
    PENDING_ID,
    CATEGORIES,
    SITE_LABELS,
    foldText,
    distanceMeters,
    pointInRing,
    pointInFeature,
    visibleRecords,
    associateFacility,
    queryRecords,
    searchText,
    suggest,
    toPoint,
    featureKind,
    normalizeQueryIntent,
    queryPlan,
    normalizeSiteKey,
    matchesSite,
    siteLabel
  };
});
