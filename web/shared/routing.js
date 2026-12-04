(function exposeRouting(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.UagrmRouting = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createRoutingModule() {
  const EARTH_RADIUS_METERS = 6371008.8;
  function keyFor(coordinate) { return `${coordinate[0].toFixed(7)},${coordinate[1].toFixed(7)}`; }
  function validCoordinate(coordinate) {
    return Array.isArray(coordinate) && coordinate.length >= 2 && Number.isFinite(coordinate[0]) && Number.isFinite(coordinate[1]) &&
      coordinate[0] >= -180 && coordinate[0] <= 180 && coordinate[1] >= -90 && coordinate[1] <= 90;
  }
  function distanceMeters(a, b) {
    const radians = value => value * Math.PI / 180;
    const lat1 = radians(a[1]), lat2 = radians(b[1]);
    const dLat = lat2 - lat1, dLon = radians(b[0] - a[0]);
    const haversine = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(haversine));
  }
  function buildGraph(collection) {
    if (!collection || collection.type !== 'FeatureCollection' || !Array.isArray(collection.features)) throw new Error('Walking paths must be a GeoJSON FeatureCollection.');
    const nodes = new Map();
    const adjacency = new Map();
    const addEdge = (a, b) => {
      if (!validCoordinate(a) || !validCoordinate(b)) return;
      const from = keyFor(a), to = keyFor(b);
      if (from === to) return;
      nodes.set(from, [a[0], a[1]]); nodes.set(to, [b[0], b[1]]);
      const weight = distanceMeters(a, b);
      if (!adjacency.has(from)) adjacency.set(from, new Map());
      if (!adjacency.has(to)) adjacency.set(to, new Map());
      adjacency.get(from).set(to, Math.min(weight, adjacency.get(from).get(to) ?? Infinity));
      adjacency.get(to).set(from, Math.min(weight, adjacency.get(to).get(from) ?? Infinity));
    };
    collection.features.forEach(feature => {
      const geometry = feature?.geometry;
      if (geometry?.type !== 'LineString' || !Array.isArray(geometry.coordinates)) return;
      const coordinates = geometry.coordinates.filter(validCoordinate);
      for (let index = 1; index < coordinates.length; index += 1) addEdge(coordinates[index - 1], coordinates[index]);
    });
    return { nodes, adjacency };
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
  function buildingRings(feature) {
    const geometry = feature?.geometry;
    if (geometry?.type === 'Polygon') return geometry.coordinates || [];
    if (geometry?.type === 'MultiPolygon') return (geometry.coordinates || []).flat(1);
    return [];
  }
  function pointInBuilding(point, feature) {
    return buildingRings(feature).some((ring, index) => index % 2 === 0 && pointInRing(point, ring));
  }
  function orient(a, b, c) {
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  }
  function onSegment(a, b, c) {
    return c[0] >= Math.min(a[0], b[0]) - 1e-12 && c[0] <= Math.max(a[0], b[0]) + 1e-12 &&
      c[1] >= Math.min(a[1], b[1]) - 1e-12 && c[1] <= Math.max(a[1], b[1]) + 1e-12;
  }
  function segmentsIntersect(a, b, c, d) {
    const o1 = orient(a, b, c), o2 = orient(a, b, d);
    const o3 = orient(c, d, a), o4 = orient(c, d, b);
    if ((o1 > 0 && o2 < 0 || o1 < 0 && o2 > 0) && (o3 > 0 && o4 < 0 || o3 < 0 && o4 > 0)) return true;
    if (Math.abs(o1) <= 1e-12 && onSegment(a, b, c)) return true;
    if (Math.abs(o2) <= 1e-12 && onSegment(a, b, d)) return true;
    if (Math.abs(o3) <= 1e-12 && onSegment(c, d, a)) return true;
    if (Math.abs(o4) <= 1e-12 && onSegment(c, d, b)) return true;
    return false;
  }
  function prepareObstacles(buildings) {
    return (buildings || []).map(feature => {
      const rings = buildingRings(feature);
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      rings.forEach(ring => ring.forEach(pt => {
        if (pt[0] < minX) minX = pt[0];
        if (pt[1] < minY) minY = pt[1];
        if (pt[0] > maxX) maxX = pt[0];
        if (pt[1] > maxY) maxY = pt[1];
      }));
      return { feature, rings, minX, minY, maxX, maxY };
    }).filter(item => Number.isFinite(item.minX));
  }
  function segmentCrossesObstacle(a, b, obstacle) {
    const sMinX = Math.min(a[0], b[0]), sMaxX = Math.max(a[0], b[0]);
    const sMinY = Math.min(a[1], b[1]), sMaxY = Math.max(a[1], b[1]);
    if (sMaxX < obstacle.minX || sMinX > obstacle.maxX || sMaxY < obstacle.minY || sMinY > obstacle.maxY) return false;
    return obstacle.rings.some(ring => {
      for (let i = 1; i < ring.length; i += 1) {
        if (segmentsIntersect(a, b, ring[i - 1], ring[i])) return true;
      }
      return false;
    });
  }
  function segmentCrossesAny(a, b, obstacles, ignoredSet) {
    for (const obstacle of obstacles) {
      if (ignoredSet && ignoredSet.has(obstacle.feature)) continue;
      if (segmentCrossesObstacle(a, b, obstacle)) return true;
    }
    return false;
  }
  function connectedComponents(graph) {
    const componentOf = new Map();
    let nextId = 0;
    for (const startKey of graph.nodes.keys()) {
      if (componentOf.has(startKey)) continue;
      const id = nextId++;
      const stack = [startKey];
      componentOf.set(startKey, id);
      while (stack.length) {
        const current = stack.pop();
        for (const neighbor of (graph.adjacency.get(current) || new Map()).keys()) {
          if (!componentOf.has(neighbor)) {
            componentOf.set(neighbor, id);
            stack.push(neighbor);
          }
        }
      }
    }
    return componentOf;
  }
  function bridgeNearbyComponents(graph, maxGapMeters, obstacles) {
    if (!(maxGapMeters > 0)) return;
    const keys = Array.from(graph.nodes.keys());
    const componentOf = connectedComponents(graph);
    for (let i = 0; i < keys.length; i += 1) {
      const k1 = keys[i];
      const c1 = graph.nodes.get(k1);
      const comp1 = componentOf.get(k1);
      for (let j = i + 1; j < keys.length; j += 1) {
        const k2 = keys[j];
        if (comp1 === componentOf.get(k2)) continue;
        const c2 = graph.nodes.get(k2);
        const distance = distanceMeters(c1, c2);
        if (distance > maxGapMeters) continue;
        if (obstacles.length && segmentCrossesAny(c1, c2, obstacles)) continue;
        graph.adjacency.get(k1).set(k2, Math.min(distance, graph.adjacency.get(k1).get(k2) ?? Infinity));
        graph.adjacency.get(k2).set(k1, Math.min(distance, graph.adjacency.get(k2).get(k1) ?? Infinity));
      }
    }
  }
  function candidateNodes(graph, coordinate, maximumDistance, componentOf, obstacles, ignoredObstacles) {
    if (!validCoordinate(coordinate)) throw new Error('Start or destination has invalid coordinates.');
    const clean = [];
    const fallback = [];
    let nearestDistance = Infinity;
    graph.nodes.forEach((candidate, key) => {
      const distance = distanceMeters(coordinate, candidate);
      if (distance < nearestDistance) nearestDistance = distance;
      if (distance <= maximumDistance) {
        const entry = { key, coordinate: candidate, distanceMeters: distance, componentId: componentOf.get(key) };
        if (obstacles.length && segmentCrossesAny(coordinate, candidate, obstacles, ignoredObstacles)) {
          fallback.push(entry);
        } else {
          clean.push(entry);
        }
      }
    });
    if ((!clean.length && !fallback.length) || nearestDistance > maximumDistance) {
      throw new Error('Start or destination is too far from mapped paths.');
    }
    const chosen = clean.length ? clean : fallback;
    chosen.sort((a, b) => a.distanceMeters - b.distanceMeters);
    return chosen;
  }
  function topByComponent(candidates, maxLocalSnap = 60, perCompLimit = 12, minSpacingMeters = 10) {
    const byComp = new Map();
    for (const item of candidates) {
      if (!byComp.has(item.componentId)) {
        byComp.set(item.componentId, [item]);
      } else {
        const list = byComp.get(item.componentId);
        if (item.distanceMeters <= maxLocalSnap && list.length < perCompLimit) {
          const farEnough = list.every(existing => distanceMeters(existing.coordinate, item.coordinate) >= minSpacingMeters);
          if (farEnough) list.push(item);
        }
      }
    }
    return byComp;
  }
  function heapPush(heap, item) {
    heap.push(item);
    let index = heap.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (heap[parent].distance <= item.distance) break;
      heap[index] = heap[parent]; index = parent;
    }
    heap[index] = item;
  }
  function heapPop(heap) {
    if (!heap.length) return null;
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      let index = 0;
      while (true) {
        const left = index * 2 + 1, right = left + 1;
        if (left >= heap.length) break;
        let child = left;
        if (right < heap.length && heap[right].distance < heap[left].distance) child = right;
        if (heap[child].distance >= last.distance) break;
        heap[index] = heap[child]; index = child;
      }
      heap[index] = last;
    }
    return top;
  }
  function shortestPath(graph, startKey, endKey) {
    const distances = new Map([[startKey, 0]]), previous = new Map(), visited = new Set(), queue = [];
    heapPush(queue, { key: startKey, distance: 0 });
    while (queue.length) {
      const current = heapPop(queue);
      if (visited.has(current.key)) continue;
      visited.add(current.key);
      if (current.key === endKey) break;
      for (const [neighbor, weight] of graph.adjacency.get(current.key) || []) {
        if (visited.has(neighbor)) continue;
        const candidate = current.distance + weight;
        if (candidate < (distances.get(neighbor) ?? Infinity)) {
          distances.set(neighbor, candidate); previous.set(neighbor, current.key);
          heapPush(queue, { key: neighbor, distance: candidate });
        }
      }
    }
    if (!distances.has(endKey)) throw new Error('There is no connected path between the selected locations.');
    const path = [endKey];
    while (path[0] !== startKey) {
      const parent = previous.get(path[0]);
      if (!parent) throw new Error('There is no connected path between the selected locations.');
      path.unshift(parent);
    }
    return { keys: path, distanceMeters: distances.get(endKey) };
  }
  function routeBetween(collection, origin, destination, options = {}) {
    const graph = buildGraph(collection);
    if (!graph.nodes.size) throw new Error('No pedestrian paths are available in this area.');
    const maximum = Number.isFinite(options.maxSnapDistanceMeters) ? options.maxSnapDistanceMeters : 150;
    const obstacles = prepareObstacles(options.buildings);
    const bridgeGapMeters = Number.isFinite(options.bridgeGapMeters) ? options.bridgeGapMeters : 20;
    bridgeNearbyComponents(graph, bridgeGapMeters, obstacles);

    const originIgnored = new Set((options.buildings || []).filter(b => pointInBuilding(origin, b)));
    const destIgnored = new Set((options.buildings || []).filter(b => pointInBuilding(destination, b)));
    const componentOf = connectedComponents(graph);
    const startCandidates = candidateNodes(graph, origin, maximum, componentOf, obstacles, originIgnored);
    const endCandidates = candidateNodes(graph, destination, maximum, componentOf, obstacles, destIgnored);
    const startByComp = topByComponent(startCandidates);
    const endByComp = topByComponent(endCandidates);
    const directDistance = distanceMeters(origin, destination);

    let bestChoice = null;
    for (const [compId, starts] of startByComp.entries()) {
      const ends = endByComp.get(compId);
      if (!ends) continue;
      for (const start of starts) {
        for (const end of ends) {
          const route = shortestPath(graph, start.key, end.key);
          if (route.keys.length < 2 && directDistance > 40) continue;
          const totalMeters = route.distanceMeters + start.distanceMeters + end.distanceMeters;
          const weightedScore = route.distanceMeters + (start.distanceMeters + end.distanceMeters) * 2.5;
          if (!bestChoice || weightedScore < bestChoice.weightedScore) {
            bestChoice = { start, end, route, totalMeters, weightedScore };
          }
        }
      }
    }
    if (!bestChoice) {
      throw new Error('There is no connected path between the selected locations.');
    }

    const { start, end, route, totalMeters } = bestChoice;
    const coordinates = [[origin[0], origin[1]]];
    route.keys.forEach(key => {
      const coordinate = graph.nodes.get(key);
      const previousCoordinate = coordinates[coordinates.length - 1];
      if (keyFor(previousCoordinate) !== keyFor(coordinate)) coordinates.push([...coordinate]);
    });
    const last = coordinates[coordinates.length - 1];
    if (keyFor(last) !== keyFor(destination)) coordinates.push([destination[0], destination[1]]);
    return {
      coordinates,
      distanceMeters: totalMeters,
      snappedStartMeters: start.distanceMeters,
      snappedDestinationMeters: end.distanceMeters
    };
  }
  function representativeCoordinate(feature) {
    if (!feature?.geometry) throw new Error('Destination geometry is missing.');
    if (feature.properties?.category === 'parking' && validCoordinate(feature.properties.entrance_coordinates)) return [...feature.properties.entrance_coordinates.slice(0, 2)];
    if (feature.geometry.type === 'Point' && validCoordinate(feature.geometry.coordinates)) return [...feature.geometry.coordinates.slice(0, 2)];
    if (feature.geometry.type !== 'Polygon' || !Array.isArray(feature.geometry.coordinates?.[0])) throw new Error('Destination must be a point or polygon.');
    const ring = feature.geometry.coordinates[0].filter(validCoordinate);
    if (ring.length < 3) throw new Error('Destination polygon is invalid.');
    const open = ring.length > 1 && keyFor(ring[0]) === keyFor(ring[ring.length - 1]) ? ring.slice(0, -1) : ring;
    let areaTwice = 0, x = 0, y = 0;
    for (let index = 0; index < open.length; index += 1) {
      const current = open[index], next = open[(index + 1) % open.length];
      const cross = current[0] * next[1] - next[0] * current[1];
      areaTwice += cross; x += (current[0] + next[0]) * cross; y += (current[1] + next[1]) * cross;
    }
    if (Math.abs(areaTwice) < 1e-12) return [open.reduce((sum, point) => sum + point[0], 0) / open.length, open.reduce((sum, point) => sum + point[1], 0) / open.length];
    return [x / (3 * areaTwice), y / (3 * areaTwice)];
  }
  return { buildGraph, routeBetween, representativeCoordinate, distanceMeters };
});
