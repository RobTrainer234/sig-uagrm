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
  function nearestNode(graph, coordinate, maximumDistance) {
    if (!validCoordinate(coordinate)) throw new Error('Start or destination has invalid coordinates.');
    let nearest = null;
    graph.nodes.forEach((candidate, key) => {
      const distance = distanceMeters(coordinate, candidate);
      if (!nearest || distance < nearest.distanceMeters) nearest = { key, coordinate: candidate, distanceMeters: distance };
    });
    if (!nearest || nearest.distanceMeters > maximumDistance) throw new Error('Start or destination is too far from mapped paths.');
    return nearest;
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
    const start = nearestNode(graph, origin, maximum);
    const end = nearestNode(graph, destination, maximum);
    const route = shortestPath(graph, start.key, end.key);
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
      distanceMeters: route.distanceMeters + start.distanceMeters + end.distanceMeters,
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
