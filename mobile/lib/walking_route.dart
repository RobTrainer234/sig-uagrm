import 'dart:math' as math;
import 'dart:ui';

import 'sig_data.dart';

double metersBetween(Offset a, Offset b) {
  const radians = math.pi / 180;
  final x = math.sin((b.dx - a.dx) * radians / 2);
  final y = math.sin((b.dy - a.dy) * radians / 2);
  final h = y * y + x * x * math.cos(a.dy * radians) * math.cos(b.dy * radians);
  return 12742017.6 * math.asin(math.sqrt(h.clamp(0, 1)));
}

class WalkingRoute {
  const WalkingRoute(this.points, this.meters, {this.reference = false});
  final List<Offset> points;
  final double meters;
  final bool reference;
  int get minutes => math.max(1, (meters / 72).round());
}

class WalkingRouter {
  WalkingRouter(SigData data) {
    _obstacles = {for (final b in data.buildings) b: b.bounds};
    for (final path in data.paths) {
      for (final line in path.parts.expand((part) => part)) {
        for (var i = 1; i < line.length; i++) {
          _join(_node(line[i - 1]), _node(line[i]));
        }
      }
    }
    final components = _components();
    for (var a = 0; a < _points.length; a++) {
      for (var b = a + 1; b < _points.length; b++) {
        if (components[a] != components[b] &&
            metersBetween(_points[a], _points[b]) <= 22 &&
            !_blocked(_points[a], _points[b])) {
          _join(a, b);
        }
      }
    }
    _groups = _components();
  }

  final _points = <Offset>[];
  final _edges = <Map<int, double>>[];
  final _ids = <(int, int), int>{};
  late final Map<Feature, Rect> _obstacles;
  late final List<int> _groups;

  int _node(Offset p) =>
      _ids.putIfAbsent(((p.dx * 1e7).round(), (p.dy * 1e7).round()), () {
        _points.add(p);
        _edges.add({});
        return _points.length - 1;
      });

  void _join(int a, int b) {
    if (a == b) return;
    final meters = metersBetween(_points[a], _points[b]);
    _edges[a][b] = _edges[b][a] = meters;
  }

  List<int> _components() {
    final groups = List.filled(_points.length, -1);
    for (var i = 0; i < groups.length; i++) {
      if (groups[i] != -1) continue;
      final pending = [i];
      groups[i] = i;
      while (pending.isNotEmpty) {
        for (final next in _edges[pending.removeLast()].keys) {
          if (groups[next] != -1) continue;
          groups[next] = i;
          pending.add(next);
        }
      }
    }
    return groups;
  }

  bool _blocked(Offset a, Offset b, [Set<Feature> ignored = const {}]) {
    if (a == b) return false;
    final segment = Rect.fromPoints(a, b).inflate(1e-10);
    for (final entry in _obstacles.entries) {
      if (ignored.contains(entry.key) || !entry.value.overlaps(segment)) {
        continue;
      }
      for (final ring in entry.key.parts.expand((part) => part)) {
        for (var i = 0; i < ring.length; i++) {
          final c = ring[i], d = ring[(i + 1) % ring.length];
          if (c == d ||
              !segment.overlaps(Rect.fromPoints(c, d).inflate(1e-10))) {
            continue;
          }
          double cross(Offset p, Offset q, Offset r) =>
              (q.dx - p.dx) * (r.dy - p.dy) - (q.dy - p.dy) * (r.dx - p.dx);
          if (cross(a, b, c) * cross(a, b, d) <= 0 &&
              cross(c, d, a) * cross(c, d, b) <= 0) {
            return true;
          }
        }
      }
    }
    return false;
  }

  Map<int, List<(int, double)>> _candidates(Offset point) {
    final ignored = _obstacles.entries
        .where((e) => e.value.contains(point) && e.key.contains(point))
        .map((e) => e.key)
        .toSet();
    final close = <(int, double)>[];
    for (var i = 0; i < _points.length; i++) {
      final distance = metersBetween(point, _points[i]);
      if (distance <= 150) close.add((i, distance));
    }
    final clear = close
        .where((c) => !_blocked(point, _points[c.$1], ignored))
        .toList();
    final ordered = (clear.isEmpty ? close : clear)
      ..sort((a, b) => a.$2.compareTo(b.$2));
    final groups = <int, List<(int, double)>>{};
    for (final c in ordered) {
      final group = groups.putIfAbsent(_groups[c.$1], () => []);
      if (group.isEmpty ||
          (c.$2 <= 60 &&
              group.length < 12 &&
              group.every(
                (n) => metersBetween(_points[n.$1], _points[c.$1]) >= 10,
              ))) {
        group.add(c);
      }
    }
    return groups;
  }

  WalkingRoute route(Offset origin, Offset destination) {
    final direct = metersBetween(origin, destination);
    final ends = _candidates(destination);
    var best = double.infinity;
    WalkingRoute? result;
    for (final entry in _candidates(origin).entries) {
      final targets = ends[entry.key];
      if (targets == null) continue;
      for (final (start, initial) in entry.value) {
        final distances = {start: 0.0};
        final parents = <int, int>{};
        final queue = {start};
        final remaining = targets
            .map((t) => t.$1)
            .where((n) => n != start || direct <= 40)
            .toSet();
        while (queue.isNotEmpty && remaining.isNotEmpty) {
          final next = queue.reduce(
            (a, b) => distances[a]! <= distances[b]! ? a : b,
          );
          queue.remove(next);
          remaining.remove(next);
          for (final edge in _edges[next].entries) {
            final distance = distances[next]! + edge.value;
            if (distance >= (distances[edge.key] ?? double.infinity)) continue;
            distances[edge.key] = distance;
            parents[edge.key] = next;
            queue.add(edge.key);
          }
        }
        for (final (end, last) in targets) {
          final distance = distances[end];
          if (distance == null || (start == end && direct > 40)) continue;
          final score = distance + (initial + last) * 2.5;
          if (score >= best) continue;
          final points = [_points[end]];
          for (var node = end; node != start;) {
            node = parents[node]!;
            points.add(_points[node]);
          }
          best = score;
          result = WalkingRoute([
            origin,
            ...points.reversed,
            destination,
          ], distance + initial + last);
        }
      }
    }
    return result ??
        WalkingRoute([origin, destination], direct, reference: true);
  }
}
