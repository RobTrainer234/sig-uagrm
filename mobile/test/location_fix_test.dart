import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:sig_uagrm/location_fix.dart';

void main() {
  final start = DateTime.utc(2026, 12, 5, 12);
  Position position(double meters, int seconds) => Position(
    longitude: -63.195,
    latitude: -17.776,
    timestamp: start.add(Duration(seconds: seconds)),
    accuracy: meters,
    altitude: 0,
    altitudeAccuracy: 0,
    heading: 0,
    headingAccuracy: 0,
    speed: 0,
    speedAccuracy: 0,
  );

  test(
    'rejects a precise cached fix and waits for a better fresh fix',
    () async {
      final result = await bestRecentPosition(
        Stream.fromIterable([
          position(3, -60),
          position(65, 0),
          position(10, 3),
        ]),
        startedAt: start,
      );
      expect(result?.accuracy, 10);
      expect(result?.timestamp, start.add(const Duration(seconds: 3)));
    },
  );
}
