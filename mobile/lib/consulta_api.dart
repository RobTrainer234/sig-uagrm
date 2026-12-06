import 'dart:convert';

import 'package:http/http.dart' as http;

/// Intent returned by the server-side GPT classifier.
class GptIntent {
  const GptIntent({
    required this.query,
    required this.category,
    required this.accessibility,
    required this.scope,
  });

  final String query;
  final String category;
  final String accessibility;
  final String scope;

  static GptIntent? fromJson(Object? value) {
    if (value is! Map<String, dynamic>) return null;
    final query = value['query'];
    final category = value['category'];
    final accessibility = value['accessibility'];
    final scope = value['scope'];
    if (query is! String || query.length > 200) return null;
    if (!const {'all', 'bathroom', 'parking'}.contains(category)) return null;
    if (!const {'all', 'yes', 'no', 'unknown'}.contains(accessibility)) {
      return null;
    }
    if (!const {'all', 'nearby'}.contains(scope)) return null;
    return GptIntent(
      query: query,
      category: category as String,
      accessibility: accessibility as String,
      scope: scope as String,
    );
  }
}

class ConsultaApiException implements Exception {
  const ConsultaApiException(this.message);

  final String message;

  @override
  String toString() => message;
}

/// Client for the local `server.py` endpoint. The OpenAI key stays on the
/// server; this app only sends the search text and receives a classified plan.
class ConsultaApi {
  ConsultaApi(String baseUrl)
    : baseUrl = baseUrl.trim().replaceFirst(RegExp(r'/+$'), '');

  final String baseUrl;

  Uri _uri(String path) => Uri.parse('$baseUrl$path');

  Future<bool> gptEnabled() async {
    final response = await http
        .get(_uri('/api/consulta/config'))
        .timeout(const Duration(seconds: 5));
    if (response.statusCode != 200) return false;
    final body = jsonDecode(response.body);
    return body is Map<String, dynamic> && body['gptEnabled'] == true;
  }

  Future<GptIntent> interpret(String query) async {
    final response = await http
        .post(
          _uri('/api/consulta/interpretar'),
          headers: const {'Content-Type': 'application/json'},
          body: jsonEncode({'query': query}),
        )
        .timeout(const Duration(seconds: 12));
    if (response.statusCode != 200) {
      throw ConsultaApiException('HTTP ${response.statusCode}');
    }
    if (response.headers['x-consulta-source'] == 'local') {
      throw const ConsultaApiException('IA no disponible');
    }
    final intent = GptIntent.fromJson(
      jsonDecode(utf8.decode(response.bodyBytes)),
    );
    if (intent == null) {
      throw const ConsultaApiException('Respuesta inválida');
    }
    return intent;
  }
}
