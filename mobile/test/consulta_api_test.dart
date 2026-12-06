import 'package:flutter_test/flutter_test.dart';
import 'package:sig_uagrm/consulta_api.dart';

void main() {
  test('accepts the server intent contract and rejects malformed values', () {
    final intent = GptIntent.fromJson({
      'query': 'veterinaria',
      'category': 'parking',
      'accessibility': 'all',
      'scope': 'all',
    });
    expect(intent, isNotNull);
    expect(intent!.query, 'veterinaria');
    expect(intent.category, 'parking');

    expect(
      GptIntent.fromJson({
        'query': 'x',
        'category': 'bad',
        'accessibility': 'all',
        'scope': 'all',
      }),
      isNull,
    );
    expect(GptIntent.fromJson({'query': 'x'}), isNull);
  });
}
