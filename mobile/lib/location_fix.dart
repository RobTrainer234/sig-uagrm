import 'dart:async';

import 'package:geolocator/geolocator.dart';

const preferredAccuracyMeters = 12.0;
const maximumAccuracyMeters = 25.0;

/// Take the best recent reading in a bounded window. Poor or old fixes do not
/// prevent us from waiting for a better one, and the stream is always stopped.
Future<Position?> bestRecentPosition(
  Stream<Position> positions, {
  required DateTime startedAt,
  Duration wait = const Duration(seconds: 15),
}) async {
  final result = Completer<Position?>();
  Position? best;
  void finish() {
    if (!result.isCompleted) result.complete(best);
  }

  final timer = Timer(wait, finish);
  final subscription = positions.listen(
    (position) {
      if (result.isCompleted ||
          position.timestamp.isBefore(
            startedAt.subtract(const Duration(seconds: 4)),
          ) ||
          !position.accuracy.isFinite ||
          position.accuracy <= 0 ||
          !position.latitude.isFinite ||
          position.latitude.abs() > 90 ||
          !position.longitude.isFinite ||
          position.longitude.abs() > 180) {
        return;
      }
      if (best == null || position.accuracy < best!.accuracy) best = position;
      if (position.accuracy <= preferredAccuracyMeters) finish();
    },
    onError: (Object _) => finish(),
    onDone: finish,
  );

  try {
    return await result.future;
  } finally {
    timer.cancel();
    await subscription.cancel();
  }
}
