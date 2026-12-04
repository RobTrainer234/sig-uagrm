(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ConsultaData = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const PENDING_ID = 'uagrm-veterinaria-parking-05';
  const CATEGORIES = new Set(['bathroom', 'parking']);
  const ACCESS = new Set(['yes', 'no', 'unknown']);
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
    const value = String(query || '').toLocaleLowerCase();
    const category = /bañ|sanitari|toilet|servicio higiénic/.test(value) ? 'bathroom' : /estacion|parque|parking/.test(value) ? 'parking' : 'all';
    const accessibility = /no accesible|inaccesible|sin acceso/.test(value) ? 'no' : /no verificada|desconocida|sin verificar/.test(value) ? 'unknown' : /accesible|con acceso/.test(value) ? 'yes' : 'all';
    return { category, accessibility, scope: /cerca|cercan|próxim|ubicación|mi posición|alrededor/.test(value) ? 'nearby' : 'all' };
  }
  function queryPlan(query) {
    const raw = String(query || '').toLocaleLowerCase().replace(/[¿?¡!.,]/g, ' ');
    const semantic = new Set(['baño', 'baños', 'sanitario', 'sanitarios', 'toilet', 'toilets', 'servicio', 'higiénico', 'higiénicos', 'estacionamiento', 'estacionamientos', 'parqueo', 'parqueos', 'parking', 'cerca', 'cercas', 'cercano', 'cercanos', 'cercana', 'cercanas', 'próximo', 'próxima', 'próximos', 'próximas', 'ubicación', 'ubicacion', 'posición', 'posicion', 'alrededor', 'mi', 'mis', 'de', 'del', 'en', 'la', 'el', 'los', 'las', 'hay', 'cuántos', 'cuantas', 'cuántas', 'cuanto', 'cuánta', 'cuánto', 'por', 'favor']);
    const text = raw.split(/\s+/).filter(Boolean).filter(word => !semantic.has(word) && !['accesible', 'inaccesible', 'accesibilidad', 'acceso', 'con', 'sin', 'verificada', 'verificado', 'verificación', 'verificacion', 'verificar', 'desconocida', 'desconocido'].includes(word)).join(' ');
    return { text, ...normalizeQueryIntent(query) };
  }
  function queryRecords(records, options = {}) {
    const origin = options.origin || null;
    return visibleRecords(records).filter(feature => {
      const p = feature.properties || {};
      const categoryMatch = !options.category || options.category === 'all' || p.category === options.category;
      const accessMatch = !options.accessibility || options.accessibility === 'all' || (ACCESS.has(options.accessibility) && p.accessibility === options.accessibility);
      return categoryMatch && accessMatch;
    }).map(feature => ({ feature, properties: feature.properties, distanceMeters: distanceMeters(origin, toPoint(feature)) }))
      .filter(item => options.scope !== 'nearby' || (item.distanceMeters != null && item.distanceMeters <= (options.radiusMeters || 2000)))
      .sort((a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity));
  }
  function buildingMatches(feature, needle) {
    const name = String(feature.properties?.name || '').toLocaleLowerCase();
    if (name.includes(needle)) return true;
    // FICCT is an alias only for the exact source name, never a replacement for it.
    return needle === 'ficct' && name === 'facultad de ingeniería en ciencias de la computación y telecomunicaciones';
  }
  function searchText(records, buildings, query) {
    const plan = queryPlan(query);
    const needle = plan.text.trim();
    if (!needle) return { buildings: [], records: queryRecords(records), plan };
    const words = needle.split(/\s+/).filter(Boolean);
    const matches = (buildings || []).filter(f => buildingMatches(f, needle) || words.length > 0 && words.every(word => String(f.properties?.name || '').toLocaleLowerCase().includes(word)));
    const recordsFound = visibleRecords(records).filter(f => [f.properties?.name, f.properties?.site, f.properties?.notes].some(v => String(v || '').toLocaleLowerCase().includes(needle)));
    return { buildings: matches, records: queryRecords(recordsFound), plan };
  }
  return { PENDING_ID, CATEGORIES, distanceMeters, pointInRing, pointInFeature, visibleRecords, associateFacility, queryRecords, searchText, toPoint, featureKind, normalizeQueryIntent, queryPlan };
});
