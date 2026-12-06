import 'dart:convert';

import 'package:flutter/services.dart';

enum Layer { sites, buildings, paths, bathrooms, parking }

const siteLabels = {
  'UV-13': 'Módulos',
  'MODULOS': 'Módulos',
  'UV-32': 'Campus',
  'CAMPUS': 'Campus',
};

String normalize(String text) {
  const original = 'áéíóúüñ';
  const ascii = 'aeiouun';
  final lower = text.toLowerCase();
  return lower.replaceAllMapped(
    RegExp('[$original]'),
    (m) => ascii[original.indexOf(m[0]!)],
  );
}

class Feature {
  const Feature(this.layer, this.properties, this.parts);

  final Layer layer;
  final Map<String, dynamic> properties;
  // Each part is a polygon (outer ring and holes), a line or a point.
  final List<List<List<Offset>>> parts;

  String text(String key) => properties[key]?.toString().trim() ?? '';
  String get site => text('site_id').isEmpty ? text('site') : text('site_id');
  String get siteName => siteLabels[site] ?? site;
  bool get outOfService => text('operational_status') == 'out_of_service';
  String get name => text('name').isNotEmpty
      ? text('name')
      : switch (layer) {
          Layer.buildings => 'Edificio ${text('building_id')}',
          Layer.paths => 'Sendero',
          _ => siteName,
        };
  int? get floorCount {
    final value = properties['building_floor_count'];
    return layer == Layer.bathrooms && value is int && value > 0 ? value : null;
  }

  Iterable<Offset> get vertices =>
      parts.expand((part) => part.expand((ring) => ring));
  Rect get bounds {
    final points = vertices;
    if (points.isEmpty) return Rect.zero;
    return points.fold(
      Rect.fromPoints(points.first, points.first),
      (bounds, point) => bounds.expandToInclude(Rect.fromPoints(point, point)),
    );
  }

  Offset get anchor => bounds.center;

  Offset get arrival {
    final entrance = properties['entrance_coordinates'];
    if (entrance is List &&
        entrance.length >= 2 &&
        entrance[0] is num &&
        entrance[1] is num) {
      return Offset(
        (entrance[0] as num).toDouble(),
        -(entrance[1] as num).toDouble(),
      );
    }
    if (layer != Layer.parking ||
        isPoint ||
        parts.isEmpty ||
        parts.first.isEmpty ||
        parts.first.first.length < 3) {
      return anchor;
    }
    final ring = parts.first.first;
    final o = ring.first;
    var area = 0.0, x = 0.0, y = 0.0;
    for (var i = 0; i < ring.length; i++) {
      final a = ring[i] - o, b = ring[(i + 1) % ring.length] - o;
      final cross = a.dx * b.dy - b.dx * a.dy;
      area += cross;
      x += (a.dx + b.dx) * cross;
      y += (a.dy + b.dy) * cross;
    }
    return area.abs() < 1e-15
        ? anchor
        : o + Offset(x / (3 * area), y / (3 * area));
  }

  bool contains(Offset point) {
    bool inRing(List<Offset> ring) {
      var inside = false;
      for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        final a = ring[i], b = ring[j];
        if ((a.dy > point.dy) != (b.dy > point.dy) &&
            point.dx <
                (b.dx - a.dx) * (point.dy - a.dy) / (b.dy - a.dy) + a.dx) {
          inside = !inside;
        }
      }
      return inside;
    }

    return parts.any(
      (part) =>
          part.isNotEmpty && inRing(part.first) && !part.skip(1).any(inRing),
    );
  }

  bool get isPoint =>
      parts.length == 1 &&
      parts.first.length == 1 &&
      parts.first.first.length == 1;

  static Feature fromJson(Map<String, dynamic> json, Layer layer) {
    final geometry = json['geometry'] as Map<String, dynamic>;
    final coordinates = geometry['coordinates'] as List;
    Offset point(List coordinates) => Offset(
      (coordinates[0] as num).toDouble(),
      -(coordinates[1] as num).toDouble(),
    );
    List<Offset> line(List values) => values.cast<List>().map(point).toList();
    List<List<Offset>> polygon(List values) =>
        values.cast<List>().map(line).toList();

    final parts = switch (geometry['type']) {
      'Point' => [
        [
          [point(coordinates)],
        ],
      ],
      'LineString' => [
        [line(coordinates)],
      ],
      'MultiLineString' =>
        coordinates.cast<List>().map((p) => [line(p)]).toList(),
      'Polygon' => [polygon(coordinates)],
      'MultiPolygon' => coordinates.cast<List>().map(polygon).toList(),
      final type => throw FormatException('Geometría no admitida: $type'),
    };
    return Feature(layer, json['properties'] as Map<String, dynamic>, parts);
  }
}

class SigData {
  const SigData(this.sites, this.buildings, this.paths, this.services);

  final List<Feature> sites, buildings, paths, services;

  static Future<SigData> load() async {
    Future<List<Map<String, dynamic>>> read(String name) async {
      final data = jsonDecode(
        await rootBundle.loadString('assets/sig/$name.geojson'),
      );
      return (data['features'] as List).cast<Map<String, dynamic>>();
    }

    final data = await Future.wait([
      read('uagrm-sites'),
      read('uagrm-buildings'),
      read('uagrm-pathways'),
      read('field-survey'),
    ]);
    List<Feature> parse(List<Map<String, dynamic>> json, Layer layer) =>
        json.map((feature) => Feature.fromJson(feature, layer)).toList();
    final services = <Feature>[];
    for (final feature in data[3]) {
      final props = feature['properties'] as Map<String, dynamic>;
      if (props['id'] == 'uagrm-veterinaria-parking-05') continue;
      final layer = switch (props['category']) {
        'bathroom' => Layer.bathrooms,
        'parking' => Layer.parking,
        _ => null,
      };
      if (layer != null) services.add(Feature.fromJson(feature, layer));
    }
    return SigData(
      parse(data[0], Layer.sites),
      parse(data[1], Layer.buildings),
      parse(data[2], Layer.paths),
      services,
    );
  }

  List<Feature> search(
    String query, {
    Layer? category,
    String? access,
    Feature? site,
  }) {
    const stopWords = {
      'de',
      'del',
      'en',
      'la',
      'el',
      'las',
      'los',
      'hay',
      'por',
      'favor',
      'cerca',
      'cercas',
      'cercano',
      'cercanos',
      'cercana',
      'cercanas',
      'proximo',
      'proxima',
      'proximos',
      'proximas',
      'ubicacion',
      'posicion',
      'alrededor',
      'mi',
      'mis',
      'accesible',
      'accesibles',
      'inaccesible',
      'inaccesibles',
      'accesibilidad',
      'acceso',
      'con',
      'sin',
      'verificada',
      'verificado',
      'verificacion',
      'verificar',
      'desconocida',
      'desconocido',
      'cuantos',
      'cuantas',
      'cuanto',
      'cuanta',
      'donde',
      'puedo',
    };
    final input = normalize(
      query,
    ).replaceAll(RegExp(r'\bf\s*\.\s*i\s*\.\s*c\s*\.\s*c\s*\.\s*t\b'), 'ficct');
    final terms = input
        .split(RegExp(r'[^a-z0-9-]+'))
        .where((term) => term.isNotEmpty && !stopWords.contains(term))
        .toList();
    final pool = terms.isNotEmpty && category == null && access == null
        ? [...services, ...buildings, ...sites]
        : services;
    final nameTerms = terms
        .where(
          (term) => !const {
            'bano',
            'banos',
            'sanitario',
            'sanitarios',
            'parqueo',
            'parqueos',
            'estacionamiento',
            'estacionamientos',
            'parking',
          }.contains(term),
        )
        .toList();
    const ficct =
        'facultad de ingenieria en ciencias de la computacion y telecomunicaciones';
    final matches = nameTerms.isEmpty
        ? <Feature>[]
        : buildings.where((b) {
            final name = normalize(b.name);
            return nameTerms.every(
              (term) =>
                  name.contains(term) || (term == 'ficct' && name == ficct),
            );
          }).toList();
    return pool.where((feature) {
      if (site != null &&
          siteLabels[site.site] != feature.siteName &&
          site.site != feature.site) {
        return false;
      }
      if (category != null && feature.layer != category) return false;
      if (access != null && feature.text('accessibility') != access) {
        return false;
      }
      final words = normalize(
        '${feature.name} ${feature.siteName} ${feature.site} '
        '${feature.text('notes')} ${feature.layer == Layer.bathrooms ? 'baños sanitarios' : ''} '
        '${feature.layer == Layer.parking ? 'parqueos estacionamientos' : ''}',
      );
      if (terms.every(words.contains)) return true;
      if (feature.layer == Layer.buildings) {
        return terms.length == nameTerms.length && matches.contains(feature);
      }
      final service =
          feature.layer == Layer.bathrooms || feature.layer == Layer.parking;
      return service &&
          terms.where((t) => !nameTerms.contains(t)).every(words.contains) &&
          matches.any(
            (b) =>
                b.bounds.contains(feature.anchor) && b.contains(feature.anchor),
          );
    }).toList();
  }
}
