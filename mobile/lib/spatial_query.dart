import 'dart:math' as math;
import 'dart:ui';

import 'sig_data.dart';
import 'walking_route.dart';

const spatialRadii = [100, 300, 500, 1000];
const _metersPerDegree = 6371008.8 * math.pi / 180;

double _longitudeScale(Offset center) =>
    _metersPerDegree *
    math.cos(center.dy * math.pi / 180).abs().clamp(.000001, 1);

Rect radiusBounds(Offset center, int meters) => Rect.fromCenter(
  center: center,
  width: 2 * meters / _longitudeScale(center),
  height: 2 * meters / _metersPerDegree,
);

double facilityDistance(Offset center, Feature feature) {
  if (feature.isPoint) return metersBetween(center, feature.anchor);
  if (feature.contains(center)) return 0;

  // Work in a local tangent plane for short campus distances and use the
  // actual polygon, including the boundaries of its holes.
  final sx = _longitudeScale(center);
  Offset project(Offset point) => Offset(
    (point.dx - center.dx) * sx,
    (point.dy - center.dy) * _metersPerDegree,
  );
  var nearest = double.infinity;
  for (final ring in feature.parts.expand((part) => part)) {
    for (var i = 0; i < ring.length; i++) {
      final a = project(ring[i]);
      final delta = project(ring[(i + 1) % ring.length]) - a;
      final t = delta.distanceSquared == 0
          ? 0.0
          : (-(a.dx * delta.dx + a.dy * delta.dy) / delta.distanceSquared)
                .clamp(0.0, 1.0);
      nearest = math.min(nearest, (a + delta * t).distance);
    }
  }
  return nearest;
}

List<({Feature feature, double meters})> facilitiesWithin(
  Iterable<Feature> features,
  Offset center,
  int radius,
) {
  final hits = [
    for (final feature in features)
      if (feature.layer == Layer.bathrooms || feature.layer == Layer.parking)
        (feature: feature, meters: facilityDistance(center, feature)),
  ]..removeWhere((hit) => hit.meters > radius);
  return hits..sort((a, b) => a.meters.compareTo(b.meters));
}
