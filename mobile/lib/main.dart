import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'consulta_api.dart';
import 'location_fix.dart';
import 'sig_data.dart';
import 'sig_map.dart';
import 'spatial_query.dart';
import 'walking_route.dart';

void main() => runApp(const SigApp());

const _defaultApi = 'http://127.0.0.1:8765';
const _layerNames = {
  Layer.sites: 'Recintos',
  Layer.buildings: 'Edificios',
  Layer.paths: 'Senderos',
  Layer.bathrooms: 'Baños',
  Layer.parking: 'Parqueos',
};
const _access = {
  'yes': 'Accesible',
  'no': 'No accesible',
  'unknown': 'Accesibilidad no verificada',
};
IconData _icon(Layer layer) => switch (layer) {
  Layer.bathrooms => Icons.wc_rounded,
  Layer.parking => Icons.local_parking_rounded,
  Layer.sites => Icons.location_city_rounded,
  _ => Icons.apartment_rounded,
};

class SigApp extends StatefulWidget {
  const SigApp({super.key});
  @override
  State<SigApp> createState() => _SigAppState();
}

class _SigAppState extends State<SigApp> {
  late Future<SigData> data = SigData.load();
  String api = _defaultApi;

  @override
  void initState() {
    super.initState();
    SharedPreferences.getInstance().then((prefs) {
      if (mounted) {
        setState(() => api = prefs.getString('sig_api_base') ?? _defaultApi);
      }
    });
  }

  Future<void> editServer(BuildContext context) async {
    var value = api;
    final result = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Servidor de IA'),
        content: TextFormField(
          initialValue: value,
          keyboardType: TextInputType.url,
          decoration: const InputDecoration(labelText: 'URL del servidor'),
          onChanged: (text) => value = text,
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancelar'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, value.trim()),
            child: const Text('Guardar'),
          ),
        ],
      ),
    );
    if (result == null) return;
    final uri = Uri.tryParse(result);
    if (uri == null ||
        !['http', 'https'].contains(uri.scheme) ||
        uri.host.isEmpty) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Ingresá una URL válida.')),
        );
      }
      return;
    }
    await (await SharedPreferences.getInstance()).setString(
      'sig_api_base',
      result,
    );
    if (mounted) setState(() => api = result);
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'SIG UAGRM',
    debugShowCheckedModeBanner: false,
    theme: ThemeData(
      useMaterial3: true,
      colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xff005440)),
    ),
    home: Scaffold(
      body: SafeArea(
        child: FutureBuilder<SigData>(
          future: data,
          builder: (context, snapshot) {
            if (snapshot.hasError) {
              return Center(
                child: FilledButton(
                  onPressed: () => setState(() => data = SigData.load()),
                  child: const Text('Reintentar carga del mapa'),
                ),
              );
            }
            if (!snapshot.hasData) {
              return const Center(child: CircularProgressIndicator());
            }
            return Consultation(
              data: snapshot.data!,
              apiBase: api,
              onSettings: () => editServer(context),
            );
          },
        ),
      ),
    ),
  );
}

typedef MapBuilder =
    Widget Function(
      Rect bounds,
      List<Feature> features,
      Feature? selected,
      ValueChanged<Feature> onFeature,
    );

class Consultation extends StatefulWidget {
  const Consultation({
    super.key,
    required this.data,
    this.mapBuilder,
    this.apiBase = _defaultApi,
    this.checkApi = true,
    this.onSettings,
  });
  final SigData data;
  final MapBuilder? mapBuilder;
  final String apiBase;
  final bool checkApi;
  final VoidCallback? onSettings;
  @override
  State<Consultation> createState() => _ConsultationState();
}

class _ConsultationState extends State<Consultation> {
  final search = TextEditingController();
  final sheet = DraggableScrollableController();
  final visible = {
    Layer.sites,
    Layer.buildings,
    Layer.bathrooms,
    Layer.parking,
  };
  late Feature cameraSite = widget.data.sites.firstWhere(
    (s) => s.site == 'MODULOS',
    orElse: () => widget.data.sites.first,
  );
  late Rect bounds = cameraSite.bounds;
  WalkingRouter? router;
  Feature? siteFilter, selected;
  Layer? category;
  String? access, aiMessage;
  GptIntent? intent;
  Offset? origin;
  Offset? spatialCenter;
  double? spatialAccuracy;
  int spatialRadius = 300;
  bool pickingSpatial = false;
  WalkingRoute? route;
  Basemap basemap = Basemap.sig;
  bool picking = false, locating = false, interpreting = false;
  int revision = 0;

  List<Feature> get results {
    final found = widget.data.search(
      intent?.query ?? search.text,
      category: category,
      access: access,
      site: siteFilter,
    );
    if (spatialCenter case final center?) {
      return facilitiesWithin(
        found,
        center,
        spatialRadius,
      ).map((hit) => hit.feature).toList();
    }
    if (intent?.scope != 'nearby' || origin == null) return found;
    final p = origin!;
    return found.where((f) => metersBetween(p, f.anchor) <= 2000).toList()
      ..sort(
        (a, b) =>
            metersBetween(p, a.anchor).compareTo(metersBetween(p, b.anchor)),
      );
  }

  @override
  void dispose() {
    search.dispose();
    sheet.dispose();
    super.dispose();
  }

  void panel(double extent) {
    if (sheet.isAttached) {
      sheet.animateTo(
        extent,
        duration: const Duration(milliseconds: 220),
        curve: Curves.easeOutCubic,
      );
    }
  }

  void clearRoute() {
    picking = false;
    pickingSpatial = false;
    route = null;
  }

  void setSpatialCenter(Offset point, {double? accuracy}) {
    setState(() {
      clearRoute();
      selected = null;
      origin = point;
      spatialCenter = point;
      spatialAccuracy = accuracy;
      bounds = radiusBounds(point, spatialRadius);
      if (category == null || category == Layer.bathrooms) {
        visible.add(Layer.bathrooms);
      }
      if (category == null || category == Layer.parking) {
        visible.add(Layer.parking);
      }
    });
    panel(.29);
  }

  void changeRadius(int meters) {
    final center = spatialCenter;
    if (center == null) return;
    setState(() {
      spatialRadius = meters;
      bounds = radiusBounds(center, meters);
    });
  }

  Future<void> spatialOptions() async {
    if (locating) return;
    FocusScope.of(context).unfocus();
    final choice = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const ListTile(
              title: Text('Consulta espacial'),
              subtitle: Text('Elegí desde dónde buscar baños y parqueos.'),
            ),
            ListTile(
              leading: const Icon(Icons.my_location),
              title: const Text('Usar mi ubicación'),
              onTap: () => Navigator.pop(context, 'gps'),
            ),
            ListTile(
              leading: const Icon(Icons.touch_app_outlined),
              title: const Text('Marcar punto en el mapa'),
              onTap: () => Navigator.pop(context, 'map'),
            ),
            if (origin != null && spatialCenter == null)
              ListTile(
                leading: const Icon(Icons.trip_origin),
                title: const Text('Usar el último punto de partida'),
                onTap: () => Navigator.pop(context, 'saved'),
              ),
            if (spatialCenter != null)
              ListTile(
                leading: const Icon(Icons.close),
                title: const Text('Quitar consulta espacial'),
                onTap: () => Navigator.pop(context, 'clear'),
              ),
          ],
        ),
      ),
    );
    if (!mounted || choice == null) return;
    if (choice == 'saved' && origin != null) setSpatialCenter(origin!);
    if (choice == 'clear') {
      setState(() {
        spatialCenter = null;
        spatialAccuracy = null;
        bounds = cameraSite.bounds;
      });
    }
    if (choice == 'map') beginSpatialPick();
    if (choice == 'gps') await locate(spatial: true);
  }

  void beginSpatialPick() {
    setState(() {
      clearRoute();
      picking = true;
      pickingSpatial = true;
    });
    panel(.14);
  }

  void choose(Feature feature) {
    FocusScope.of(context).unfocus();
    setState(() {
      clearRoute();
      selected = feature;
      visible.add(feature.layer);
      bounds = feature.bounds.inflate(.00020);
    });
    panel(.32);
  }

  void changed(String value) {
    setState(() {
      revision++;
      if (intent != null) {
        category = null;
        access = null;
      }
      intent = null;
      aiMessage = null;
      clearRoute();
      selected = null;
    });
  }

  Future<void> askAi() async {
    final query = search.text.trim();
    if (!widget.checkApi || interpreting || query.isEmpty) return;
    FocusScope.of(context).unfocus();
    final request = ++revision;
    final base = widget.apiBase;
    setState(() {
      interpreting = true;
      aiMessage = 'Interpretando la consulta…';
    });
    try {
      final answer = await ConsultaApi(base).interpret(query);
      if (!mounted || request != revision || base != widget.apiBase) return;
      setState(() {
        intent = answer;
        access = answer.accessibility == 'all' ? null : answer.accessibility;
        category = switch (answer.category) {
          'bathroom' => Layer.bathrooms,
          'parking' => Layer.parking,
          _ => null,
        };
        if (category case final layer?) visible.add(layer);
        clearRoute();
        selected = null;
        final found = results;
        if (found.isNotEmpty && found.length <= 12) {
          bounds = found
              .map((f) => f.bounds)
              .reduce((a, b) => a.expandToInclude(b))
              .inflate(.00020);
        }
        if (answer.scope == 'nearby' && origin == null) picking = true;
        aiMessage = answer.scope == 'nearby' && origin == null
            ? 'Elegí un inicio para filtrar por cercanía.'
            : '${found.length} coincidencias en los datos del SIG';
      });
      panel(picking ? .14 : .38);
    } catch (_) {
      if (!mounted || request != revision) return;
      setState(() {
        intent = null;
        aiMessage = 'IA no disponible. Mostrando búsqueda local.';
      });
      panel(.38);
    } finally {
      if (mounted) setState(() => interpreting = false);
    }
  }

  Future<void> directions() async {
    if (selected == null || selected!.outOfService || locating) return;
    final option = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              title: Text(
                'Cómo llegar',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              subtitle: Text(selected!.name),
            ),
            if (origin != null)
              ListTile(
                leading: const Icon(Icons.trip_origin),
                title: const Text('Usar el último punto de partida'),
                onTap: () => Navigator.pop(context, 'saved'),
              ),
            ListTile(
              leading: const Icon(Icons.my_location),
              title: const Text('Usar mi ubicación'),
              onTap: () => Navigator.pop(context, 'gps'),
            ),
            ListTile(
              leading: const Icon(Icons.touch_app_outlined),
              title: const Text('Elegir inicio en el mapa'),
              onTap: () => Navigator.pop(context, 'map'),
            ),
          ],
        ),
      ),
    );
    if (!mounted || option == null) return;
    if (option == 'saved') walkFrom(origin!);
    if (option == 'map') {
      setState(() => picking = true);
      panel(.14);
    }
    if (option == 'gps') await locate();
  }

  Future<void> locate({bool spatial = false}) async {
    final destination = selected;
    var locationMessage = 'No se obtuvo tu ubicación. Tocá un punto del mapa.';
    setState(() => locating = true);
    try {
      if (!await Geolocator.isLocationServiceEnabled()) {
        throw StateError('GPS desactivado');
      }
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
      }
      if (permission != LocationPermission.always &&
          permission != LocationPermission.whileInUse) {
        throw StateError('Sin permiso');
      }
      if (spatial &&
          await Geolocator.getLocationAccuracy() ==
              LocationAccuracyStatus.reduced) {
        locationMessage =
            'Android está dando una ubicación aproximada. Activá «Ubicación precisa» en permisos o tocá tu posición en el mapa.';
        throw StateError('Ubicación aproximada');
      }
      final startedAt = DateTime.now();
      final p = spatial
          ? await bestRecentPosition(
              Geolocator.getPositionStream(
                locationSettings: const LocationSettings(
                  accuracy: LocationAccuracy.best,
                ),
              ),
              startedAt: startedAt,
            )
          : await Geolocator.getCurrentPosition(
              locationSettings: const LocationSettings(
                timeLimit: Duration(seconds: 12),
              ),
            );
      if (p == null || spatial && p.accuracy > maximumAccuracyMeters) {
        if (p != null) {
          locationMessage =
              'Margen GPS estimado: ±${p.accuracy.round()} m. Tocá tu ubicación en el mapa para ajustar el centro.';
        }
        throw StateError('Sin lectura suficientemente precisa');
      }
      if (mounted && selected == destination) {
        final point = Offset(p.longitude, -p.latitude);
        if (spatial) {
          setSpatialCenter(point, accuracy: p.accuracy);
        } else {
          walkFrom(point);
        }
      }
    } catch (_) {
      if (mounted && selected == destination) {
        if (spatial) {
          beginSpatialPick();
        } else {
          setState(() => picking = true);
          panel(.14);
        }
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(locationMessage)));
      }
    } finally {
      if (mounted) setState(() => locating = false);
    }
  }

  void walkFrom(Offset point) {
    final target = selected;
    if (target == null) {
      if (!picking) return;
      setState(() {
        origin = point;
        picking = false;
        aiMessage = '${results.length} coincidencias cerca del inicio';
      });
      panel(.38);
      return;
    }
    final path = (router ??= WalkingRouter(
      widget.data,
    )).route(point, target.arrival);
    setState(() {
      origin = point;
      route = path;
      picking = false;
      bounds = path.points
          .map((p) => Rect.fromPoints(p, p))
          .reduce((a, b) => a.expandToInclude(b))
          .inflate(.00008);
    });
    panel(.26);
  }

  void options() {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (modal) => StatefulBuilder(
        builder: (context, update) {
          void change(VoidCallback fn) {
            setState(fn);
            update(() {});
          }

          return SafeArea(
            child: FractionallySizedBox(
              heightFactor: .78,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
                children: [
                  Text(
                    'Mapa y filtros',
                    style: Theme.of(context).textTheme.headlineSmall,
                  ),
                  const SizedBox(height: 14),
                  Wrap(
                    spacing: 8,
                    children: [
                      for (final mode in Basemap.values)
                        ChoiceChip(
                          label: Text(basemapLabels[mode]!),
                          selected: basemap == mode,
                          onSelected: (_) => change(() => basemap = mode),
                        ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  DropdownButtonFormField<Feature>(
                    initialValue: siteFilter,
                    isExpanded: true,
                    decoration: const InputDecoration(labelText: 'Recinto'),
                    items: [
                      const DropdownMenuItem(
                        value: null,
                        child: Text('Todos los recintos'),
                      ),
                      for (final site in widget.data.sites)
                        DropdownMenuItem(
                          value: site,
                          child: Text(
                            site.name,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                    ],
                    onChanged: (site) => change(() {
                      siteFilter = site;
                      if (site != null) cameraSite = site;
                      bounds = cameraSite.bounds;
                      selected = null;
                      clearRoute();
                    }),
                  ),
                  DropdownButtonFormField<String>(
                    initialValue: access ?? '',
                    decoration: const InputDecoration(
                      labelText: 'Accesibilidad',
                    ),
                    items: [
                      const DropdownMenuItem(
                        value: '',
                        child: Text('Todos los estados'),
                      ),
                      for (final a in _access.entries)
                        DropdownMenuItem(value: a.key, child: Text(a.value)),
                    ],
                    onChanged: (value) =>
                        change(() => access = value == '' ? null : value),
                  ),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 8,
                    children: [
                      for (final layer in Layer.values)
                        FilterChip(
                          label: Text(_layerNames[layer]!),
                          selected: visible.contains(layer),
                          onSelected: (on) => change(() {
                            if (on) {
                              visible.add(layer);
                            } else {
                              visible.remove(layer);
                            }
                          }),
                        ),
                    ],
                  ),
                  if (widget.onSettings != null)
                    TextButton.icon(
                      icon: const Icon(Icons.settings_outlined),
                      label: const Text('Servidor de IA'),
                      onPressed: () {
                        Navigator.pop(modal);
                        widget.onSettings!();
                      },
                    ),
                  const Text(
                    'El fondo SIG y los senderos guardados funcionan sin conexión.',
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final data = widget.data;
    final found = results;
    final active = selected;
    final path = route;
    final center = spatialCenter;
    final layers = [
      for (final feature in [
        ...data.sites,
        ...data.buildings,
        ...data.paths,
        ...data.services,
      ])
        if (visible.contains(feature.layer) &&
            (category == null ||
                feature.layer != Layer.bathrooms &&
                    feature.layer != Layer.parking ||
                feature.layer == category) &&
            (feature.layer != Layer.bathrooms &&
                    feature.layer != Layer.parking ||
                found.contains(feature) ||
                feature == active))
          feature,
    ];
    return Stack(
      children: [
        Positioned.fill(
          child:
              widget.mapBuilder?.call(bounds, layers, active, choose) ??
              SigMap(
                bounds: bounds,
                features: layers,
                selected: active,
                onFeature: choose,
                basemap: basemap,
                route: path,
                spatialCenter: center,
                spatialAccuracy: spatialAccuracy,
                spatialRadius: spatialRadius,
                padding: const EdgeInsets.fromLTRB(26, 118, 26, 205),
                onOrigin: picking
                    ? (pickingSpatial ? setSpatialCenter : walkFrom)
                    : null,
              ),
        ),
        Positioned(
          top: 10,
          left: 14,
          right: 14,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Material(
                elevation: 3,
                color: theme.colorScheme.surface,
                borderRadius: BorderRadius.circular(32),
                child: Row(
                  children: [
                    const SizedBox(width: 14),
                    const Icon(Icons.search, size: 22),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextField(
                        controller: search,
                        onChanged: changed,
                        textInputAction: TextInputAction.search,
                        onSubmitted: (_) => panel(.44),
                        decoration: const InputDecoration(
                          hintText: 'Buscá en el campus',
                          border: InputBorder.none,
                        ),
                      ),
                    ),
                    if (search.text.isNotEmpty)
                      IconButton(
                        tooltip: 'Limpiar búsqueda',
                        icon: const Icon(Icons.close),
                        onPressed: () {
                          search.clear();
                          changed('');
                        },
                      ),
                    if (widget.checkApi)
                      IconButton(
                        tooltip: 'Buscar con IA',
                        icon: interpreting
                            ? const SizedBox.square(
                                dimension: 18,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : const Icon(Icons.auto_awesome_outlined),
                        onPressed: search.text.trim().isEmpty || interpreting
                            ? null
                            : askAi,
                      ),
                    IconButton(
                      tooltip: 'Mapa y filtros',
                      icon: const Icon(Icons.tune_rounded),
                      onPressed: options,
                    ),
                  ],
                ),
              ),
              if (!picking && path == null)
                Wrap(
                  spacing: 8,
                  children: [
                    for (final layer in [Layer.bathrooms, Layer.parking])
                      ChoiceChip(
                        label: Text(_layerNames[layer]!),
                        avatar: Icon(_icon(layer), size: 17),
                        backgroundColor: theme.colorScheme.surface,
                        selected: category == layer,
                        onSelected: (on) {
                          FocusScope.of(context).unfocus();
                          setState(() {
                            revision++;
                            category = on ? layer : null;
                            selected = null;
                            clearRoute();
                            visible.add(layer);
                          });
                          panel(.28);
                        },
                      ),
                    ActionChip(
                      avatar: const Icon(Icons.radar, size: 17),
                      label: Text(
                        locating
                            ? 'Buscando GPS…'
                            : center == null
                            ? 'Cerca de mí'
                            : 'Cambiar punto',
                      ),
                      backgroundColor: theme.colorScheme.surface,
                      onPressed: locating ? null : spatialOptions,
                    ),
                  ],
                ),
            ],
          ),
        ),
        DraggableScrollableSheet(
          controller: sheet,
          initialChildSize: .20,
          minChildSize: .14,
          maxChildSize: .72,
          snap: true,
          snapSizes: const [.32, .52],
          builder: (context, scroll) => Material(
            color: theme.colorScheme.surface,
            elevation: 10,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(26)),
            clipBehavior: Clip.antiAlias,
            child: ListView(
              controller: scroll,
              padding: const EdgeInsets.fromLTRB(18, 8, 18, 16),
              children: [
                Center(
                  child: Container(
                    width: 36,
                    height: 4,
                    decoration: BoxDecoration(
                      color: theme.colorScheme.outlineVariant,
                      borderRadius: BorderRadius.circular(6),
                    ),
                  ),
                ),
                if (picking)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(
                      pickingSpatial
                          ? 'Tocá el centro de la búsqueda'
                          : 'Tocá tu punto de partida',
                    ),
                    trailing: IconButton(
                      tooltip: 'Cancelar inicio',
                      icon: const Icon(Icons.close),
                      onPressed: () {
                        setState(() {
                          picking = false;
                          pickingSpatial = false;
                        });
                        panel(.32);
                      },
                    ),
                  ),
                if (!picking && active != null) ...[
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: Icon(
                      _icon(active.layer),
                      color: layerColors[active.layer],
                    ),
                    title: Text(
                      active.name,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.titleLarge,
                    ),
                    subtitle: Text(
                      path == null
                          ? '${active.siteName} · ${_access[active.text('accessibility')] ?? 'Accesibilidad no verificada'}'
                          : path.reference
                          ? '${path.meters.round()} m en línea recta · Sin sendero conectado'
                          : '${path.meters.round()} m · ${path.minutes} min aprox. a pie',
                    ),
                    trailing: IconButton(
                      tooltip: 'Cerrar detalle',
                      icon: const Icon(Icons.close),
                      onPressed: () {
                        setState(() {
                          clearRoute();
                          selected = null;
                        });
                        panel(.20);
                      },
                    ),
                  ),
                  if (active.layer == Layer.bathrooms ||
                      active.layer == Layer.parking)
                    FilledButton.icon(
                      onPressed: locating || active.outOfService
                          ? null
                          : path == null
                          ? directions
                          : () {
                              setState(clearRoute);
                              panel(.32);
                            },
                      icon: Icon(
                        path == null
                            ? Icons.directions_walk_rounded
                            : Icons.close,
                      ),
                      label: Text(
                        active.outOfService
                            ? 'Fuera de servicio'
                            : locating
                            ? 'Buscando ubicación…'
                            : path == null
                            ? 'Cómo llegar'
                            : 'Quitar ruta',
                      ),
                    ),
                  if (path == null)
                    if (active.floorCount case final floors?)
                      Text(
                        '$floors ${floors == 1 ? 'piso' : 'pisos'} · un baño por piso registrado',
                      ),
                  if (path == null && active.text('notes').isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Text(active.text('notes')),
                    ),
                ],
                if (!picking && active == null) ...[
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(
                      center == null
                          ? 'Resultados · ${found.length}'
                          : 'Cerca · ${found.length}',
                      style: theme.textTheme.titleLarge,
                    ),
                    subtitle: Text(
                      center != null
                          ? spatialAccuracy == null
                                ? 'Punto elegido · Distancias en línea recta'
                                : 'GPS ±${spatialAccuracy!.round()} m · Distancias en línea recta'
                          : aiMessage ??
                                (siteFilter?.name ?? 'Deslizá para explorar'),
                    ),
                    trailing: IconButton(
                      tooltip: 'Ampliar resultados',
                      icon: const Icon(Icons.keyboard_arrow_up_rounded),
                      onPressed: () {
                        FocusScope.of(context).unfocus();
                        panel(.52);
                      },
                    ),
                  ),
                  if (center != null)
                    Wrap(
                      spacing: 6,
                      children: [
                        for (final meters in spatialRadii)
                          ChoiceChip(
                            label: Text(meters == 1000 ? '1 km' : '$meters m'),
                            selected: spatialRadius == meters,
                            onSelected: (_) => changeRadius(meters),
                          ),
                      ],
                    ),
                  if (found.isEmpty)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      child: Text(
                        center == null
                            ? 'No hay coincidencias. Probá otro recinto, texto o filtro.'
                            : 'No hay coincidencias en $spatialRadius m. Probá un radio mayor o ajustá los filtros.',
                      ),
                    ),
                  for (final feature in found)
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      leading: Icon(
                        _icon(feature.layer),
                        color: layerColors[feature.layer],
                      ),
                      title: Text(feature.name),
                      subtitle: Text(
                        [
                          feature.siteName,
                          if (center != null)
                            '${facilityDistance(center, feature).round()} m',
                          if (feature.outOfService) 'Fuera de servicio',
                        ].join(' · '),
                      ),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: () => choose(feature),
                    ),
                ],
              ],
            ),
          ),
        ),
      ],
    );
  }
}
