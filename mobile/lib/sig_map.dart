import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

import 'sig_data.dart';
import 'walking_route.dart';

const layerColors = {
  Layer.sites: Color(0xff418877),
  Layer.buildings: Color(0xff63839c),
  Layer.paths: Color(0xff687669),
  Layer.bathrooms: Color(0xff315ec7),
  Layer.parking: Color(0xffa45312),
};

enum Basemap { sig, streets, satellite }

const basemapLabels = {
  Basemap.sig: 'SIG',
  Basemap.streets: 'Calles',
  Basemap.satellite: 'Satélite',
};

const basemapCredits = {
  Basemap.sig: 'Capas SIG UAGRM',
  Basemap.streets: '© OpenStreetMap contributors',
  Basemap.satellite: 'Esri, Maxar, Earthstar Geographics',
};

LatLng _latLng(Offset point) => LatLng(-point.dy, point.dx);

class SigMap extends StatefulWidget {
  const SigMap({
    super.key,
    required this.bounds,
    required this.features,
    required this.selected,
    required this.onFeature,
    this.basemap = Basemap.sig,
    this.route,
    this.onOrigin,
    this.spatialCenter,
    this.spatialAccuracy,
    this.spatialRadius = 300,
    this.padding = const EdgeInsets.all(28),
  });

  final Rect bounds;
  final List<Feature> features;
  final Feature? selected;
  final ValueChanged<Feature> onFeature;
  final Basemap basemap;
  final WalkingRoute? route;
  final ValueChanged<Offset>? onOrigin;
  final Offset? spatialCenter;
  final double? spatialAccuracy;
  final int spatialRadius;
  final EdgeInsets padding;

  @override
  State<SigMap> createState() => _SigMapState();
}

class _SigMapState extends State<SigMap> {
  final controller = MapController();
  bool ready = false;

  @override
  void didUpdateWidget(covariant SigMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.bounds != oldWidget.bounds || widget.route != oldWidget.route) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && ready) fit();
      });
    }
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  LatLngBounds get cameraBounds => widget.bounds.isEmpty
      ? LatLngBounds(
          _latLng(widget.bounds.center),
          _latLng(widget.bounds.center),
        )
      : LatLngBounds(
          LatLng(-widget.bounds.bottom, widget.bounds.left),
          LatLng(-widget.bounds.top, widget.bounds.right),
        );

  void fit() => controller.fitCamera(
    CameraFit.bounds(bounds: cameraBounds, padding: widget.padding),
  );
  static bool ringContains(List<Offset> ring, double x, double y) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      final xi = ring[i].dx, yi = ring[i].dy;
      final xj = ring[j].dx, yj = ring[j].dy;
      if ((yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
    return inside;
  }

  void selectAt(LatLng point) {
    final x = point.longitude, y = -point.latitude;
    if (widget.onOrigin case final pick?) {
      pick(Offset(x, y));
      return;
    }
    if (widget.route != null) return;
    for (final feature in widget.features) {
      if (feature.layer != Layer.parking || feature.isPoint) continue;
      for (final part in feature.parts) {
        if (part.isEmpty || part.first.length < 3) continue;
        final insideOuter = ringContains(part.first, x, y);
        final insideHole = part
            .skip(1)
            .any((ring) => ring.length >= 3 && ringContains(ring, x, y));
        if (insideOuter && !insideHole) {
          widget.onFeature(feature);
          return;
        }
      }
    }
    Feature? nearest;
    var distance = 0.00010;
    for (final feature in widget.features) {
      if (feature.layer != Layer.bathrooms) continue;
      final anchor = _latLng(feature.anchor);
      final gap = math.sqrt(
        math.pow(anchor.latitude - point.latitude, 2) +
            math.pow(
              (anchor.longitude - point.longitude) *
                  math.cos(point.latitude * math.pi / 180),
              2,
            ),
      );
      if (gap < distance) {
        distance = gap;
        nearest = feature;
      }
    }
    if (nearest != null) widget.onFeature(nearest);
  }

  List<Polygon> buildPolygons() {
    final routing = widget.route != null;
    if (routing && widget.basemap != Basemap.sig) return [];
    final polygons = <Polygon>[];
    for (var index = 0; index < widget.features.length; index++) {
      final feature = widget.features[index];
      if (routing &&
          feature.layer != Layer.buildings &&
          feature.layer != Layer.sites) {
        continue;
      }
      final isParkingPolygon =
          feature.layer == Layer.parking && !feature.isPoint;
      if (feature.layer != Layer.sites &&
          feature.layer != Layer.buildings &&
          !isParkingPolygon) {
        continue;
      }
      final color = layerColors[feature.layer]!;
      final highlighted = feature == widget.selected;
      final alpha = routing
          ? .10
          : isParkingPolygon
          ? (highlighted ? .48 : .23)
          : highlighted
          ? 0.55
          : feature.layer == Layer.sites
          ? 0.14
          : 0.3;
      for (var part = 0; part < feature.parts.length; part++) {
        final rings = feature.parts[part];
        if (rings.isEmpty || rings.first.length < 3) continue;
        polygons.add(
          Polygon(
            points: rings.first.map(_latLng).toList(),
            holePointsList: rings
                .skip(1)
                .where((ring) => ring.length >= 3)
                .map((ring) => ring.map(_latLng).toList())
                .toList(),
            color: color.withValues(alpha: alpha),
            borderColor: routing ? color.withValues(alpha: .35) : color,
            borderStrokeWidth: routing
                ? 1
                : isParkingPolygon
                ? (highlighted ? 2 : 1)
                : highlighted
                ? 3
                : 1.4,
            label: !routing && highlighted ? feature.name : null,
            labelStyle: TextStyle(
              color: color,
              fontSize: 10,
              fontWeight: FontWeight.w700,
            ),
          ),
        );
      }
    }
    return polygons;
  }

  List<Polyline> buildPolylines() {
    if (widget.route case final route?) {
      final points = route.points.map(_latLng).toList();
      return [
        Polyline(
          points: points,
          color: route.reference
              ? const Color(0xffb45309)
              : const Color(0xff3b60ef),
          strokeWidth: route.reference ? 4 : 5,
          borderColor: const Color(0xff1b2c89),
          borderStrokeWidth: route.reference ? 0 : 1,
          pattern: route.reference
              ? StrokePattern.dashed(segments: const [8, 7])
              : const StrokePattern.solid(),
        ),
      ];
    }
    final polylines = <Polyline>[];
    for (var index = 0; index < widget.features.length; index++) {
      final feature = widget.features[index];
      if (feature.layer != Layer.paths) continue;
      final highlighted = feature == widget.selected;
      for (final part in feature.parts) {
        for (final line in part) {
          if (line.length < 2) continue;
          polylines.add(
            Polyline(
              points: line.map(_latLng).toList(),
              color: layerColors[Layer.paths]!,
              strokeWidth: highlighted ? 5 : 3,
            ),
          );
        }
      }
    }
    return polylines;
  }

  List<Marker> buildMarkers() {
    if (widget.route case final route?) {
      return [
        Marker(
          point: _latLng(route.points.first),
          width: 18,
          height: 18,
          child: const Icon(
            Icons.trip_origin,
            color: Color(0xff174ad1),
            size: 18,
          ),
        ),
        Marker(
          point: _latLng(route.points.last),
          width: 34,
          height: 34,
          alignment: Alignment.topCenter,
          child: const Icon(
            Icons.location_pin,
            size: 34,
            color: Color(0xffc7352c),
          ),
        ),
      ];
    }
    final markers = <Marker>[];
    for (final feature in widget.features) {
      final showParkingPoint =
          feature.layer == Layer.parking && feature.isPoint;
      if (feature.layer != Layer.bathrooms && !showParkingPoint) {
        continue;
      }
      final color = layerColors[feature.layer]!;
      final highlighted = feature == widget.selected;
      final size = showParkingPoint
          ? (highlighted ? 22.0 : 9.0)
          : (highlighted ? 30.0 : 13.0);
      final icon = feature.layer == Layer.bathrooms
          ? Icons.wc
          : Icons.local_parking;
      markers.add(
        Marker(
          point: _latLng(feature.anchor),
          width: 36,
          height: 36,
          child: GestureDetector(
            behavior: HitTestBehavior.translucent,
            onTap: widget.onOrigin == null
                ? () => widget.onFeature(feature)
                : null,
            child: Center(
              child: Container(
                width: size,
                height: size,
                decoration: BoxDecoration(
                  color: highlighted ? color : Colors.white,
                  shape: BoxShape.circle,
                  border: Border.all(
                    color: color,
                    width: showParkingPoint ? 1.5 : 2,
                  ),
                  boxShadow: const [
                    BoxShadow(color: Colors.black26, blurRadius: 3),
                  ],
                ),
                child: highlighted
                    ? Icon(
                        icon,
                        size: showParkingPoint ? 14 : 20,
                        color: Colors.white,
                      )
                    : null,
              ),
            ),
          ),
        ),
      );
    }
    return markers;
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final basemap = widget.route != null && widget.basemap == Basemap.satellite
        ? Basemap.streets
        : widget.basemap;
    final tileUrl = switch (basemap) {
      Basemap.streets => 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      Basemap.satellite =>
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      Basemap.sig => null,
    };
    return Stack(
      children: [
        Positioned.fill(
          child: FlutterMap(
            mapController: controller,
            options: MapOptions(
              initialCenter: _latLng(widget.bounds.center),
              initialZoom: 16,
              initialCameraFit: widget.bounds.isEmpty
                  ? null
                  : CameraFit.bounds(
                      bounds: cameraBounds,
                      padding: widget.padding,
                    ),
              minZoom: 10,
              maxZoom: 20,
              backgroundColor: const Color(0xffeaf0ea),
              interactionOptions: const InteractionOptions(
                flags: InteractiveFlag.all & ~InteractiveFlag.rotate,
              ),
              onMapReady: () {
                ready = true;
                WidgetsBinding.instance.addPostFrameCallback((_) {
                  if (mounted) fit();
                });
              },
              onTap: (_, point) => selectAt(point),
            ),
            children: [
              if (tileUrl != null)
                TileLayer(
                  key: ValueKey(basemap),
                  urlTemplate: tileUrl,
                  userAgentPackageName: 'bo.edu.uagrm.sig_uagrm',
                  maxNativeZoom: 19,
                ),
              PolygonLayer(polygons: buildPolygons()),
              if (widget.route == null && widget.spatialCenter != null)
                CircleLayer(
                  circles: [
                    CircleMarker(
                      point: _latLng(widget.spatialCenter!),
                      radius: widget.spatialRadius.toDouble(),
                      useRadiusInMeter: true,
                      color: const Color(0x244167e4),
                      borderColor: const Color(0xff4167e4),
                      borderStrokeWidth: 2,
                    ),
                    if (widget.spatialAccuracy case final accuracy?)
                      CircleMarker(
                        point: _latLng(widget.spatialCenter!),
                        radius: accuracy,
                        useRadiusInMeter: true,
                        color: const Color(0x40f1a736),
                        borderColor: const Color(0xff955800),
                        borderStrokeWidth: 1.5,
                      ),
                    CircleMarker(
                      point: _latLng(widget.spatialCenter!),
                      radius: 5,
                      color: const Color(0xff2854cf),
                      borderColor: Colors.white,
                      borderStrokeWidth: 2,
                    ),
                  ],
                ),
              PolylineLayer(polylines: buildPolylines()),
              MarkerLayer(markers: buildMarkers()),
            ],
          ),
        ),
        Positioned(
          right: 8,
          top: 112,
          child: IconButton.filledTonal(
            tooltip: 'Restablecer vista',
            icon: const Icon(Icons.center_focus_strong),
            onPressed: fit,
          ),
        ),
        Positioned(
          left: 8,
          top: 112,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.82),
              borderRadius: BorderRadius.circular(6),
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
              child: Text(
                basemapCredits[basemap]!,
                style: theme.textTheme.labelSmall,
              ),
            ),
          ),
        ),
      ],
    );
  }
}
