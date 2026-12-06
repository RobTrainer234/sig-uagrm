import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sig_uagrm/main.dart';
import 'package:sig_uagrm/sig_data.dart';
import 'package:sig_uagrm/sig_map.dart';
import 'package:sig_uagrm/spatial_query.dart';
import 'package:sig_uagrm/walking_route.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late SigData data;
  setUpAll(() async => data = await SigData.load());

  test(
    'radius includes a parking area even when its centroid falls outside',
    () {
      const center = Offset(0, 0);
      const parking = Feature(Layer.parking, {}, [
        [
          [
            Offset(.0008, -.0002),
            Offset(.004, -.0002),
            Offset(.004, .0002),
            Offset(.0008, .0002),
          ],
        ],
      ]);
      const bathroom = Feature(Layer.bathrooms, {}, [
        [
          [Offset(.0015, 0)],
        ],
      ]);
      final candidates = [bathroom, parking];
      expect(
        facilitiesWithin(candidates, center, 100).map((hit) => hit.feature),
        [parking],
      );
      expect(
        facilitiesWithin(candidates, center, 300).map((hit) => hit.feature),
        [parking, bathroom],
      );
      expect(facilityDistance(const Offset(.003, 0), parking), 0);
    },
  );

  testWidgets('manual radius changes visible facilities and the circle', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: Consultation(data: data, checkApi: false)),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cerca de mí'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Marcar punto en el mapa'));
    await tester.pumpAndSettle();
    const center = Offset(-63.19555, 17.7767);
    tester.widget<SigMap>(find.byType(SigMap)).onOrigin!(center);
    await tester.pumpAndSettle();
    final wide = tester.widget<SigMap>(find.byType(SigMap));
    expect(wide.spatialCenter, center);
    expect(wide.spatialRadius, 300);
    await tester.tap(find.text('100 m'));
    await tester.pumpAndSettle();
    final narrow = tester.widget<SigMap>(find.byType(SigMap));
    expect(narrow.spatialRadius, 100);
    expect(narrow.features.length, lessThan(wide.features.length));
  });

  test('the packaged layers support facility searches and access filters', () {
    expect(data.sites.length, 8);
    expect(data.buildings.length, 225);
    final parking = data.search('parqueos de veterinaria');
    expect(parking, isNotEmpty);
    expect(parking.every((feature) => feature.layer == Layer.parking), isTrue);
    expect(
      data.services.any((f) => f.text('id') == 'uagrm-veterinaria-parking-05'),
      isFalse,
    );
    expect(data.search('banos', category: Layer.bathrooms).length, 59);
    expect(
      data.services
          .where((f) => f.text('source_batch') == 'shared-bathrooms-v3')
          .map((f) => f.floorCount),
      [5, 4, 3, 2],
    );
    expect(
      data.search('baños de veterinaria', category: Layer.bathrooms).length,
      4,
    );
    expect(
      data
          .search('baño de comercial', category: Layer.bathrooms)
          .singleWhere(
            (f) => f.text('id') == 'uagrm-bathroom-shared-comercial-01',
          )
          .outOfService,
      isTrue,
    );
    expect(
      data.search('Baños de F.I.C.C.T.', category: Layer.bathrooms).length,
      2,
    );
    expect(
      data
          .search('', access: 'yes')
          .every((f) => f.text('accessibility') == 'yes'),
      isTrue,
    );
  });

  test(
    'routes campus facilities locally and distinguishes unmapped recintos',
    () {
      final router = WalkingRouter(data);
      final origin = const Offset(-63.19555, 17.7767);
      final target = data.services.firstWhere(
        (f) => f.name == 'Baño de hombres',
      );
      final route = router.route(origin, target.arrival);
      expect(route.reference, isFalse);
      expect(route.points.first, origin);
      expect(route.points.last, target.arrival);
      expect(route.points.length, greaterThan(2));
      expect(route.meters, inInclusiveRange(55, 65));
      final far = data.services.firstWhere((f) => f.site == 'FINE');
      expect(router.route(origin, far.arrival).reference, isTrue);
    },
  );

  testWidgets('mobile search, category filter, and result-to-map selection', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(360, 800));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Consultation(
            data: data,
            checkApi: false,
            mapBuilder: (bounds, features, selected, onFeature) =>
                const SizedBox(height: 200),
          ),
        ),
      ),
    );
    await tester.tap(find.widgetWithText(ChoiceChip, 'Baños'));
    await tester.enterText(find.byType(TextField), 'hombres');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    final result = find.text('Baño de hombres');
    expect(find.text('Resultados · 1'), findsOneWidget);
    await tester.tap(result);
    await tester.pumpAndSettle();
    expect(find.byTooltip('Cerrar detalle'), findsOneWidget);
    await tester.tap(find.text('Cómo llegar'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Elegir inicio en el mapa'));
    await tester.pumpAndSettle();
    expect(find.text('Tocá tu punto de partida'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
