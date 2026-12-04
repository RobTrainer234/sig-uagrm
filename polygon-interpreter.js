(function exposePolygonInterpreter(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PolygonInterpreter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createPolygonInterpreter() {
  const EARTH_RADIUS_METERS = 6371008.8;
  const SQM_PER_CAR_STALL = 26;
  const SITE_ID_TO_FORM_VALUE = {
    MODULOS: 'UV-13',
    CAMPUS: 'UV-32',
    FINOR: 'FINOR',
    FICH: 'FICH',
    FIVC: 'FIVC',
    FINI: 'FINI',
    FAICHI: 'FAICHI',
    FINE: 'FINE'
  };

  function validCoord(coord) {
    return Array.isArray(coord) && coord.length >= 2 &&
      Number.isFinite(coord[0]) && Number.isFinite(coord[1]) &&
      coord[0] >= -180 && coord[0] <= 180 &&
      coord[1] >= -90 && coord[1] <= 90;
  }

  function sameCoord(a, b) {
    return Math.abs(a[0] - b[0]) < 1e-11 && Math.abs(a[1] - b[1]) < 1e-11;
  }

  function normalizeRing(coordinates) {
    if (!Array.isArray(coordinates)) return [];
    const cleaned = [];
    for (const pair of coordinates) {
      if (!validCoord(pair)) continue;
      const point = [pair[0], pair[1]];
      if (!cleaned.length || !sameCoord(cleaned[cleaned.length - 1], point)) {
        cleaned.push(point);
      }
    }
    if (cleaned.length > 1 && sameCoord(cleaned[0], cleaned[cleaned.length - 1])) {
      cleaned.pop();
    }
    return cleaned;
  }

  function distanceMeters(a, b) {
    const rad = value => value * Math.PI / 180;
    const lat1 = rad(a[1]);
    const lat2 = rad(b[1]);
    const dLat = lat2 - lat1;
    const dLon = rad(b[0] - a[0]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function meanOrigin(ring) {
    let lng = 0;
    let lat = 0;
    for (const point of ring) {
      lng += point[0];
      lat += point[1];
    }
    return [lng / ring.length, lat / ring.length];
  }

  function projectPoint(point, origin) {
    const rad = Math.PI / 180;
    const cosLat = Math.cos(origin[1] * rad);
    return {
      x: (point[0] - origin[0]) * rad * EARTH_RADIUS_METERS * cosLat,
      y: (point[1] - origin[1]) * rad * EARTH_RADIUS_METERS
    };
  }

  function unprojectPoint(xy, origin) {
    const rad = Math.PI / 180;
    const cosLat = Math.cos(origin[1] * rad) || 1;
    return [
      origin[0] + xy.x / (rad * EARTH_RADIUS_METERS * cosLat),
      origin[1] + xy.y / (rad * EARTH_RADIUS_METERS)
    ];
  }

  function ringAreaMeters2(coordinates) {
    const ring = normalizeRing(coordinates);
    if (ring.length < 3) return 0;
    const origin = meanOrigin(ring);
    const pts = ring.map(p => projectPoint(p, origin));
    let sum = 0;
    for (let i = 0; i < pts.length; i += 1) {
      const next = pts[(i + 1) % pts.length];
      sum += pts[i].x * next.y - next.x * pts[i].y;
    }
    return Math.abs(sum) / 2;
  }

  function ringPerimeterMeters(coordinates) {
    const ring = normalizeRing(coordinates);
    if (ring.length < 2) return 0;
    let total = 0;
    for (let i = 0; i < ring.length; i += 1) {
      total += distanceMeters(ring[i], ring[(i + 1) % ring.length]);
    }
    return total;
  }

  function cross2d(a, b, c) {
    return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  }

  function onSegment2d(a, b, c) {
    return Math.min(a.x, b.x) - 1e-9 <= c.x && c.x <= Math.max(a.x, b.x) + 1e-9 &&
      Math.min(a.y, b.y) - 1e-9 <= c.y && c.y <= Math.max(a.y, b.y) + 1e-9;
  }

  function segmentsIntersect2d(a, b, c, d) {
    const abC = cross2d(a, b, c);
    const abD = cross2d(a, b, d);
    const cdA = cross2d(c, d, a);
    const cdB = cross2d(c, d, b);
    if (Math.abs(abC) < 1e-9 && onSegment2d(a, b, c)) return true;
    if (Math.abs(abD) < 1e-9 && onSegment2d(a, b, d)) return true;
    if (Math.abs(cdA) < 1e-9 && onSegment2d(c, d, a)) return true;
    if (Math.abs(cdB) < 1e-9 && onSegment2d(c, d, b)) return true;
    return (abC > 0) !== (abD > 0) && (cdA > 0) !== (cdB > 0);
  }

  function hasSelfIntersection(coordinates) {
    const ring = normalizeRing(coordinates);
    if (ring.length < 4) return false;
    const origin = meanOrigin(ring);
    const pts = ring.map(p => projectPoint(p, origin));
    const n = pts.length;
    for (let i = 0; i < n; i += 1) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      for (let j = i + 1; j < n; j += 1) {
        if (j === i || j === (i + 1) % n || (i === 0 && j === n - 1)) continue;
        const c = pts[j];
        const d = pts[(j + 1) % n];
        if (segmentsIntersect2d(a, b, c, d)) return true;
      }
    }
    return false;
  }

  function pointInRing(point, coordinates) {
    const ring = normalizeRing(coordinates);
    if (ring.length < 3 || !validCoord(point)) return false;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      const intersect = ((yi > point[1]) !== (yj > point[1])) &&
        (point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function pointInFeature(point, feature) {
    const geometry = feature?.geometry;
    if (!geometry || !Array.isArray(geometry.coordinates)) return false;
    if (geometry.type === 'Polygon') {
      if (!pointInRing(point, geometry.coordinates[0])) return false;
      for (let h = 1; h < geometry.coordinates.length; h += 1) {
        if (pointInRing(point, geometry.coordinates[h])) return false;
      }
      return true;
    }
    if (geometry.type === 'MultiPolygon') {
      return geometry.coordinates.some(poly => {
        if (!Array.isArray(poly) || !pointInRing(point, poly[0])) return false;
        for (let h = 1; h < poly.length; h += 1) {
          if (pointInRing(point, poly[h])) return false;
        }
        return true;
      });
    }
    return false;
  }

  function polygonCentroid(coordinates) {
    const ring = normalizeRing(coordinates);
    if (!ring.length) return null;
    if (ring.length < 3) return meanOrigin(ring);
    const origin = meanOrigin(ring);
    const pts = ring.map(p => projectPoint(p, origin));
    let area2 = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < pts.length; i += 1) {
      const next = pts[(i + 1) % pts.length];
      const factor = pts[i].x * next.y - next.x * pts[i].y;
      area2 += factor;
      cx += (pts[i].x + next.x) * factor;
      cy += (pts[i].y + next.y) * factor;
    }
    if (Math.abs(area2) < 1e-6) return origin;
    return unprojectPoint({ x: cx / (3 * area2), y: cy / (3 * area2) }, origin);
  }

  function interiorPoint(coordinates) {
    const ring = normalizeRing(coordinates);
    if (ring.length < 3) return ring[0] || null;
    const centroid = polygonCentroid(ring);
    if (centroid && pointInRing(centroid, ring)) return centroid;

    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const [, lat] of ring) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    const scanYs = [0.5, 0.35, 0.65, 0.2, 0.8].map(t => minLat + (maxLat - minLat) * t);
    let bestSpan = -1;
    let bestPoint = centroid || meanOrigin(ring);

    for (const y of scanYs) {
      const xs = [];
      for (let i = 0; i < ring.length; i += 1) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) {
          xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
        }
      }
      xs.sort((u, v) => u - v);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const span = xs[i + 1] - xs[i];
        if (span > bestSpan) {
          bestSpan = span;
          bestPoint = [(xs[i] + xs[i + 1]) / 2, y];
        }
      }
    }
    return bestPoint;
  }

  function boundingDimensionsMeters(coordinates) {
    const ring = normalizeRing(coordinates);
    if (ring.length < 2) return { widthM: 0, lengthM: 0 };
    const origin = meanOrigin(ring);
    const pts = ring.map(p => projectPoint(p, origin));
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const dx = maxX - minX;
    const dy = maxY - minY;
    return { widthM: Math.min(dx, dy), lengthM: Math.max(dx, dy) };
  }

  function ringsBoundingBoxesDisjoint(ringA, ringB) {
    let minAx = Infinity, maxAx = -Infinity, minAy = Infinity, maxAy = -Infinity;
    for (const [x, y] of ringA) {
      if (x < minAx) minAx = x; if (x > maxAx) maxAx = x;
      if (y < minAy) minAy = y; if (y > maxAy) maxAy = y;
    }
    let minBx = Infinity, maxBx = -Infinity, minBy = Infinity, maxBy = -Infinity;
    for (const [x, y] of ringB) {
      if (x < minBx) minBx = x; if (x > maxBx) maxBx = x;
      if (y < minBy) minBy = y; if (y > maxBy) maxBy = y;
    }
    return maxAx < minBx || maxBx < minAx || maxAy < minBy || maxBy < minAy;
  }

  function ringsOverlap(coordsA, coordsB) {
    const ringA = normalizeRing(coordsA);
    const ringB = normalizeRing(coordsB);
    if (ringA.length < 3 || ringB.length < 3) return false;
    if (ringsBoundingBoxesDisjoint(ringA, ringB)) return false;
    if (ringA.some(pt => pointInRing(pt, ringB))) return true;
    if (ringB.some(pt => pointInRing(pt, ringA))) return true;
    const origin = meanOrigin(ringA);
    const ptsA = ringA.map(p => projectPoint(p, origin));
    const ptsB = ringB.map(p => projectPoint(p, origin));
    for (let i = 0; i < ptsA.length; i += 1) {
      for (let j = 0; j < ptsB.length; j += 1) {
        if (segmentsIntersect2d(ptsA[i], ptsA[(i + 1) % ptsA.length], ptsB[j], ptsB[(j + 1) % ptsB.length])) {
          return true;
        }
      }
    }
    return false;
  }

  function featureOuterRings(feature) {
    const geometry = feature?.geometry;
    if (!geometry || !Array.isArray(geometry.coordinates)) return [];
    if (geometry.type === 'Polygon') return geometry.coordinates[0] ? [geometry.coordinates[0]] : [];
    if (geometry.type === 'MultiPolygon') {
      return geometry.coordinates.map(poly => poly?.[0]).filter(Boolean);
    }
    return [];
  }

  function closestPointOnSegmentMeters(point, a, b, origin) {
    const p = projectPoint(point, origin);
    const sa = projectPoint(a, origin);
    const sb = projectPoint(b, origin);
    const dx = sb.x - sa.x;
    const dy = sb.y - sa.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - sa.x) * dx + (p.y - sa.y) * dy) / len2)) : 0;
    const closestXY = { x: sa.x + t * dx, y: sa.y + t * dy };
    return {
      point: unprojectPoint(closestXY, origin),
      distanceM: Math.hypot(p.x - closestXY.x, p.y - closestXY.y)
    };
  }

  function perpendicularDistance2d(point, lineStart, lineEnd) {
    const dx = lineEnd.x - lineStart.x;
    const dy = lineEnd.y - lineStart.y;
    const len = Math.hypot(dx, dy);
    if (len === 0) return Math.hypot(point.x - lineStart.x, point.y - lineStart.y);
    return Math.abs(dy * point.x - dx * point.y + lineEnd.x * lineStart.y - lineEnd.y * lineStart.x) / len;
  }

  function rdp2d(points, epsilon) {
    if (points.length <= 2) return points;
    let maxDist = 0;
    let index = 0;
    for (let i = 1; i < points.length - 1; i += 1) {
      const dist = perpendicularDistance2d(points[i], points[0], points[points.length - 1]);
      if (dist > maxDist) {
        maxDist = dist;
        index = i;
      }
    }
    if (maxDist > epsilon) {
      const left = rdp2d(points.slice(0, index + 1), epsilon);
      const right = rdp2d(points.slice(index), epsilon);
      return [...left.slice(0, -1), ...right];
    }
    return [points[0], points[points.length - 1]];
  }

  function simplifyRing(coordinates, toleranceMeters = 1.4) {
    const ring = normalizeRing(coordinates);
    if (ring.length <= 5) return ring.length ? [...ring, [...ring[0]]] : [];
    const origin = meanOrigin(ring);
    const projected = ring.map((coord, idx) => ({ ...projectPoint(coord, origin), coord, idx }));

    // Split along the pair furthest from start to preserve closed shape symmetry
    let splitIdx = 0;
    let maxDist = -1;
    for (let i = 1; i < projected.length; i += 1) {
      const dist = Math.hypot(projected[i].x - projected[0].x, projected[i].y - projected[0].y);
      if (dist > maxDist) {
        maxDist = dist;
        splitIdx = i;
      }
    }
    const firstHalf = rdp2d(projected.slice(0, splitIdx + 1), toleranceMeters);
    const secondHalf = rdp2d([...projected.slice(splitIdx), projected[0]], toleranceMeters);
    const simplified = [...firstHalf.slice(0, -1), ...secondHalf.slice(0, -1)].map(item => item.coord);
    if (simplified.length >= 3 && !hasSelfIntersection(simplified)) {
      return [...simplified, [...simplified[0]]];
    }
    return [...ring, [...ring[0]]];
  }

  function detectSiteForPolygon(ring, centroid, sites = []) {
    for (const site of sites) {
      if (pointInFeature(centroid, site)) {
        const siteId = site.properties?.site_id || site.properties?.sigla || '';
        return {
          siteId,
          formValue: SITE_ID_TO_FORM_VALUE[siteId] || siteId || 'otro',
          name: site.properties?.name || siteId
        };
      }
    }
    const counts = new Map();
    for (const site of sites) {
      const hits = ring.filter(pt => pointInFeature(pt, site)).length;
      if (hits > 0) {
        const siteId = site.properties?.site_id || site.properties?.sigla || '';
        counts.set(site, {
          hits,
          siteId,
          formValue: SITE_ID_TO_FORM_VALUE[siteId] || siteId || 'otro',
          name: site.properties?.name || siteId
        });
      }
    }
    let best = null;
    counts.forEach(entry => {
      if (!best || entry.hits > best.hits) best = entry;
    });
    return best ? { siteId: best.siteId, formValue: best.formValue, name: best.name } : null;
  }

  function analyzeBuildings(ring, centroid, buildings = []) {
    const overlappingBuildings = [];
    let nearestBuilding = null;
    for (const building of buildings) {
      const rings = featureOuterRings(building);
      if (!rings.length) continue;
      const p = building.properties || {};
      const label = p.name || p.building_id || p.building_type || 'Edificio';
      const overlaps = rings.some(bRing => ringsOverlap(ring, bRing));
      if (overlaps) {
        overlappingBuildings.push({
          id: p.building_id || p.osm_id || label,
          name: label,
          buildingType: p.building_type || ''
        });
      }
      const bCenter = polygonCentroid(rings[0]);
      if (bCenter) {
        const dist = distanceMeters(centroid, bCenter);
        if (!nearestBuilding || dist < nearestBuilding.distanceM) {
          nearestBuilding = {
            id: p.building_id || p.osm_id || label,
            name: label,
            buildingType: p.building_type || '',
            distanceM: dist
          };
        }
      }
    }
    return { overlappingBuildings, nearestBuilding };
  }

  function analyzeNearestPathway(ring, centroid, pathways) {
    const features = Array.isArray(pathways?.features) ? pathways.features : (Array.isArray(pathways) ? pathways : []);
    if (!features.length || !ring.length) return null;
    let best = null;
    for (const feature of features) {
      if (feature?.geometry?.type !== 'LineString' || !Array.isArray(feature.geometry.coordinates)) continue;
      const coords = feature.geometry.coordinates.filter(validCoord);
      for (let i = 1; i < coords.length; i += 1) {
        const a = coords[i - 1];
        const b = coords[i];
        for (const vertex of ring) {
          const hit = closestPointOnSegmentMeters(vertex, a, b, centroid);
          if (!best || hit.distanceM < best.distanceM) {
            best = {
              distanceM: hit.distanceM,
              snapPoint: hit.point,
              polygonPoint: vertex,
              withinRouteLimit: hit.distanceM <= 150
            };
          }
        }
      }
    }
    return best;
  }

  function analyzeExistingParking(ring, existingParking = [], excludeId = null) {
    const overlaps = [];
    for (const feature of existingParking) {
      const p = feature?.properties || {};
      if (excludeId && p.id === excludeId) continue;
      if (p.category !== 'parking' || feature?.geometry?.type !== 'Polygon') continue;
      if (ringsOverlap(ring, feature.geometry.coordinates[0])) {
        overlaps.push({ id: p.id, name: p.name || 'Parqueo registrado' });
      }
    }
    return overlaps;
  }

  function interpretParkingPolygon(coordinates, context = {}) {
    const ring = normalizeRing(coordinates);
    if (ring.length < 3) {
      return {
        valid: false,
        error: 'El polígono necesita al menos 3 vértices distintos.',
        vertexCount: ring.length,
        areaM2: 0,
        perimeterM: 0,
        estimatedCapacity: 0
      };
    }
    if (hasSelfIntersection(ring)) {
      return {
        valid: false,
        error: 'Los bordes del polígono se cruzan entre sí. Ajustá los vértices para formar un área válida.',
        vertexCount: ring.length,
        areaM2: 0,
        perimeterM: 0,
        estimatedCapacity: 0
      };
    }
    const areaM2 = ringAreaMeters2(ring);
    if (areaM2 < 4) {
      return {
        valid: false,
        error: 'El área dibujada es demasiado pequeña para un parqueo.',
        vertexCount: ring.length,
        areaM2,
        perimeterM: ringPerimeterMeters(ring),
        estimatedCapacity: 0
      };
    }
    const perimeterM = ringPerimeterMeters(ring);
    const centroid = polygonCentroid(ring);
    const labelPoint = interiorPoint(ring);
    const dimensions = boundingDimensionsMeters(ring);
    const estimatedCapacity = Math.max(1, Math.round(areaM2 / SQM_PER_CAR_STALL));

    const detectedSite = detectSiteForPolygon(ring, centroid, context.sites || []);
    const { overlappingBuildings, nearestBuilding } = analyzeBuildings(ring, centroid, context.buildings || []);
    const overlappingParking = analyzeExistingParking(ring, context.existingParking || [], context.excludeId || null);
    const nearestPathway = analyzeNearestPathway(ring, centroid, context.pathways);

    const suggestedName = nearestBuilding && nearestBuilding.distanceM <= 120
      ? `Parqueo junto a ${nearestBuilding.name}`
      : detectedSite
        ? `Parqueo ${detectedSite.name}`
        : 'Estacionamiento';

    const summaryLines = [
      `Área: ${Math.round(areaM2)} m² · Perímetro: ${Math.round(perimeterM)} m (${ring.length} vértices)`,
      `Capacidad estimada por área: ~${estimatedCapacity} plazas (referencial)`
    ];
    if (detectedSite) summaryLines.push(`Recinto detectado: ${detectedSite.name}`);
    else summaryLines.push('Recinto: fuera de los 8 perímetros UAGRM cargados');
    if (nearestBuilding) {
      summaryLines.push(`Referencia cercana: ${nearestBuilding.name} (~${Math.round(nearestBuilding.distanceM)} m)`);
    }
    if (overlappingBuildings.length) {
      summaryLines.push(`Aviso: se superpone con ${overlappingBuildings.length} edificio(s) (${overlappingBuildings.map(b => b.name).slice(0, 2).join(', ')})`);
    }
    if (overlappingParking.length) {
      summaryLines.push(`Aviso: se superpone con parqueo existente (${overlappingParking[0].name})`);
    }

    return {
      valid: true,
      error: null,
      vertexCount: ring.length,
      areaM2: Math.round(areaM2 * 10) / 10,
      perimeterM: Math.round(perimeterM * 10) / 10,
      estimatedCapacity,
      centroid,
      labelPoint,
      dimensions: {
        widthM: Math.round(dimensions.widthM * 10) / 10,
        lengthM: Math.round(dimensions.lengthM * 10) / 10
      },
      detectedSite,
      overlappingBuildings,
      nearestBuilding,
      overlappingParking,
      nearestPathway,
      suggestedName,
      summaryLines
    };
  }

  return {
    SITE_ID_TO_FORM_VALUE,
    normalizeRing,
    distanceMeters,
    ringAreaMeters2,
    ringPerimeterMeters,
    hasSelfIntersection,
    pointInRing,
    pointInFeature,
    polygonCentroid,
    interiorPoint,
    simplifyRing,
    interpretParkingPolygon
  };
});
