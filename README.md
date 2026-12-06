# Mapa SIG UAGRM · baños y estacionamientos

Prototipo web adaptable a celular para consultar el plano SIG de la UAGRM y levantar baños y estacionamientos en terreno. El mapa usa Google Maps JavaScript API como renderizador; las geometrías de referencia vienen de OpenStreetMap (OSM), no de imágenes de Google.

## Estado y cobertura

- Ocho perímetros UAGRM y 225 huellas de edificios provenientes de la GDB `proyecto_sigseven_UAGRM/proyecto sigseven/UAGRM.gdb`: Campus, Módulos, FINOR, FICH, FIVC, FINI, FAICHI y FINE. La capa `edificios` es MultiPolygon EPSG:32720 y se publica reproyectada a WGS84/EPSG:4326; el selector del panel centra cada recinto usando su geometría real.
- El extracto OSM conserva 172 huellas centrales heredadas como referencia y no reemplaza las huellas oficiales de la GDB cuando están disponibles. La casilla **Edificios UAGRM** controla todas las huellas cargadas.
- El punto OSM histórico de FINOR y los límites OSM duplicados no se renderizan; el nuevo perímetro SIG es la única frontera de cada sede. No se incorporan el agregado duplicado `facultades_integrales` ni `predios_pendientes_ref`.
- La fuente, estado de verificación y observaciones del DBF se conservan en `data/uagrm-sites.geojson`. Esto documenta procedencia, pero no convierte las geometrías en catastro oficial; FINE, FINI y FAICHI mantienen sus observaciones y pendientes de validación institucional/catastral.
- Hay dos baños y un perímetro de estacionamiento precargados en Módulos (UV-13), a partir de coordenadas compartidas por el equipo y sin verificación de campo registrada. El estacionamiento tiene código provisional `TEMP-PAR-001`; su entrada sigue sin especificar y cualquier ruta usa un destino aproximado dentro del polígono. También se agregan cinco áreas de Veterinaria en MODULOS (UV-13), con 20 vértices en total y nombres `Parqueo Veterinaria 1` a `Parqueo Veterinaria 5`; se conservaron los cuatro vértices de cada grupo y se cerraron los anillos sin inventar puntos. El grupo 5 conserva un vértice aproximado derivado del Plus Code abreviado `6RF3+QJ4` (completo `57JR6RF3+QJ4`), no un GPS exacto. No se registran capacidad, acceso ni fecha de verificación. **Parqueo Veterinaria 5 queda en espera de verificación:** se conservan sus coordenadas, geometría y registro en el GeoJSON/Excel, pero por ahora no se presenta en el mapa, inventario, recuento ni acciones de ruta; los otros parqueos y baños no cambian. Si tu navegador ya tenía un relevamiento guardado, la app agrega selectivamente la nueva tanda sin sobrescribir tus registros o ediciones; una eliminación posterior no vuelve a crear un registro y no se escribe en el arranque. También podés combinar el archivo anterior de baños, el estacionamiento aislado `levantamiento/parqueo-google-maps.geojson` o solo los nuevos parqueos `levantamiento/parqueos-veterinaria.geojson` usando **Importar y combinar**.
- El prototipo descargó 111 vías peatonales/servicio de OSM para UV-13/UV-32. Calcula recorridos localmente con Dijkstra; no llama a Google Routes/Directions. La red es comunitaria e incompleta; verificá cada ruta en terreno.

Los perímetros y edificios de la GDB son fuente SIG UAGRM, pero no constituyen por sí solos un catastro oficial; validarlos con la universidad y en terreno antes de presentarlos como definitivos. Los senderos internos siguen siendo OSM y solo cubren UV-13/UV-32; no hay cobertura de rutas para las nuevas sedes. Como diagnóstico, los polígonos de Veterinaria intersectan o tocan huellas de edificios oficiales en los recuentos 6, 13, 9, 18 y 18 para los grupos 1–5 respectivamente; la geometría entregada por el equipo se conserva sin corregir y requiere revisión visual/catastral.

La base incluye además 22 estacionamientos trazados sobre el mapa, sin verificación en campo. Si ya tenés un relevamiento guardado, podés ver la base actualizada desde una ventana privada. Para incorporarla a tu relevamiento, exportá primero un respaldo y después usá **Importar y combinar** con `data/field-survey.geojson`; se reemplazan los registros con IDs coincidentes.

## Configurar Google Maps

1. En Google Cloud, habilitá **Maps JavaScript API** y configurá la facturación. Revisá los precios y límites gratuitos vigentes: <https://developers.google.com/maps/billing-and-pricing/pricing>.
2. Restringí la clave a Maps JavaScript API y a los orígenes HTTP que usarán. Para el servidor local indicado abajo, autorizá `http://localhost:8765/*` (y `http://127.0.0.1:8765/*` si entrás por esa dirección). Añadí el dominio de producción cuando exista.
3. Creá la configuración local a partir de la plantilla pública:

   ```sh
   cp config.example.js config.local.js
   ```

   Luego reemplazá `PEGAR_LA_API_KEY_AQUI` por tu clave, manteniendo las comillas. `config.local.js` está excluido en `.gitignore`.
4. No compartas la clave en capturas o repositorios. La clave de Maps en una aplicación web se descarga al navegador; por eso debe restringirse por dominio y API, no tratarse como un secreto de servidor.

La vista inicial oculta los detalles cartográficos para dar estilo de capas SIG; el selector permite mostrar el mapa de calles o satélite. No se trazaron contornos desde imágenes de Google.

## Ejecutar la web en tu computadora

Requisitos: Python 3.10+ (sin paquetes Python adicionales para ejecutar la aplicación), un navegador moderno y conexión a internet solo para cargar Google Maps. La clave de Google Maps es necesaria para el mapa; la consulta, sus listas y el relevamiento siguen siendo datos locales. No hace falta ninguna clave GPT: el servidor usa el buscador determinista cuando `OPENAI_API_KEY` no está configurada.

Desde esta carpeta ejecutá:

```sh
cp config.example.js config.local.js
# Editá config.local.js y colocá tu clave restringida de Google Maps.
python server.py
```

La organización rápida del clon es:

```text
web/
├── editor/   # index.html, styles.css y app.js
├── consulta/ # consulta.html, consulta.css, consulta.js y consulta-data.js
└── shared/   # survey-data.js, routing.js, freehand.js y polygon-interpreter.js
data/         # GeoJSON derivados publicados
server.py     # servidor loopback con manifiesto explícito
scripts/      # conversiones y herramientas
tests/        # pruebas Node y Python
```
Los nombres HTTP históricos se mantienen: `/` y `/consulta.html` siguen siendo las entradas, y los scripts/estilos continúan solicitándose con sus nombres públicos anteriores. `server.py` los mapea al árbol `web/` sin servir directorios genéricos.

Abrí [Consulta web](http://localhost:8765/consulta.html) para buscar servicios, o [Relevamiento](http://localhost:8765/) para editar tus datos. También podés usar [Consulta en 127.0.0.1](http://127.0.0.1:8765/consulta.html) y [Relevamiento en 127.0.0.1](http://127.0.0.1:8765/). Usá el mismo host en ambos para conservar los registros de ese navegador. El servidor escucha solo en esta computadora; no publica los relevamientos ni los sincroniza con otros dispositivos.

Si vas a configurar GPT de forma opcional, consultá [Servidor local y clave privada](docs/consulta-servidor.md). No sirvas la raíz del proyecto con un servidor estático genérico: `server.py` limita los archivos publicados y no expone el archivo de credenciales.

## App móvil para Android

La [app Flutter de Consulta](mobile/README.md) incluye búsqueda de baños y parqueos, rutas a pie y consulta espacial de **100 m, 300 m, 500 m o 1 km**. El fondo SIG, la búsqueda local y el cálculo de rutas funcionan con las capas empaquetadas. El instructivo móvil indica cómo generar esas capas desde `data/` y compilar el APK.

## Relevar baños y estacionamientos

- **Baño:** pulsá `Marcar baño`, tocá el mapa en la entrada y completá nombre/referencia, recinto, accesibilidad y observaciones verificadas. Opcionalmente, indicá la **Cantidad de pisos del edificio**. La ficha cuenta un baño por piso: si ingresás `3`, muestra `3 baños`. La cantidad de pisos se incluye en el GeoJSON.
- **Estacionamiento por puntos:** pulsá `Dibujar parqueo por puntos`, marcá primero su entrada (será el destino de la ruta), tocá después al menos dos vértices más del perímetro y seleccioná `Cerrar polígono`; luego completá los atributos.
- **Estacionamiento rectangular:** pulsá `Dibujar rectángulo`. La app coloca un rectángulo visible centrado en la vista actual; usá sus controles amarillos para arrastrar esquinas/lados y el cuerpo para redimensionarlo o moverlo. Si necesitás una forma irregular, elegí `Deformar polígono`: los vértices se mueven de forma independiente y los controles cuadrados de mitad de lado agregan vértices (hasta 24), incluso para formas cóncavas. La barra muestra `Confirmar polígono` y `Cancelar`; el editor pertenece a la aplicación y no depende de los controles nativos de Google Maps. Al confirmar se valida la geometría real (incluida la detección de cruces y degeneración) y se abre la ficha previa; `Guardar registro` lo persiste en localStorage con fuente `Trazado sobre mapa`, sin GPS ni entrada inventada y con verificación pendiente. Los límites inválidos se rechazan sin cambiar los vértices.
- **Estacionamiento a mano alzada:** pulsá `Dibujar a mano alzada` (el control queda disponible para reintentar aunque Google Maps todavía esté preparando la proyección), mantené presionado el mouse o dedo sobre el mapa, trazá el perímetro y soltá. El control espera a que Google Maps entregue la proyección de píxeles del contenedor antes de aceptar el trazo; así el primer arrastre no se pierde mientras el mapa termina de dibujarse. La app cierra el anillo y muestra una vista previa; durante la captura suspende temporalmente el paneo nativo de Google Maps y lo restaura al soltar, cancelar o salir del modo. Confirmá con `Guardar registro` después de completar los atributos. El modo funciona sobre **Satélite** sin GPS ni estar en el lugar. Los trazos degenerados o que se cruzan se rechazan para que puedas reintentarlos; no se corrigen silenciosamente. Este registro remoto no inventa una entrada, por lo que no agrega un destino de ruta; queda identificado con fuente **Trazado sobre mapa** y verificación **No verificado en campo**, incluso si la vista está en Satélite. El botón de pantalla completa es el control nativo de Google Maps; su disponibilidad y comportamiento dependen del navegador/dispositivo.
- `Usar mi ubicación como inicio` centra el mapa en la posición del dispositivo e informa la precisión GPS estimada. También podés establecer el inicio tocando `Elegir inicio en mapa`. En edificios el GPS puede desviarse; contrastá con referencias y no prometas precisión centimétrica.
- Los registros se guardan en el almacenamiento local de **ese navegador/dispositivo**. No se sincronizan entre integrantes ni se escriben automáticamente en el archivo del proyecto.
- Usá `Exportar GeoJSON` para hacer respaldo y compartir datos. En otro dispositivo, `Importar y combinar` agrega registros; si un ID coincide, el registro importado lo reemplaza. Revisen el resultado y conserven una copia antes de combinar.
- Los archivos GeoJSON usan coordenadas WGS84 en orden `[longitud, latitud]`. Un baño es un `Point`; un estacionamiento se guarda como `Polygon`.

La tabla presenta la información alfanumérica, permite filtrar y centrar el mapa en un registro. Para corregir un estacionamiento ya guardado, elegí **Editar** y luego **Ajustar polígono en mapa**: el editor estable muestra controles DOM/SVG para mover vértices o agregar puntos medios; **Confirmar polígono** solo prepara el borrador y **Guardar registro** reemplaza el mismo ID sin duplicarlo. Cancelar o una geometría inválida no escribe cambios. La edición espera una proyección asentada del mapa y conserva los atributos y metadatos existentes que no se cambien. `Elegir inicio en mapa` o `Usar mi ubicación como inicio` establece el origen; el botón `Ruta` de un baño/estacionamiento calcula un recorrido sobre las vías OSM disponibles. Solo se muestra si origen y destino están conectados y a menos de 150 m de una vía mapeada. El cálculo no valida portones cerrados, permisos de acceso ni estado actual de senderos. Las capas pueden ocultarse para ver solo el contorno o la categoría elegida.

## Conversión de perímetros UAGRM

`python scripts/convert_uagrm_sites.py` usa únicamente la biblioteca estándar de Python para leer los ocho pares `.shp/.dbf` WGS84 confirmados (tipo 5, un anillo cerrado por archivo) y regenerar `data/uagrm-sites.geojson` de forma reproducible. No modifica los GIS originales y no lee el agregado duplicado ni la capa de predios pendientes.

`python scripts/convert_uagrm_buildings.py` usa `pyogrio.raw` y `shapely` del entorno local para leer la capa `edificios` MultiPolygon EPSG:32720 y generar las 225 huellas en `data/uagrm-buildings.geojson` EPSG:4326. La capa es opcional durante el arranque: si el archivo no está disponible, perímetros, senderos y relevamiento continúan cargando.

El GeoJSON conserva `source`, `verification`, `method`, `observation` y `dbf_fields`. Los edificios y senderos centrales siguen siendo datos OSM y mantienen sus IDs/enlaces y atribución ODbL; los perímetros nuevos son fuente SIG UAGRM independiente. No se hicieron llamadas en vivo a Google Maps ni a APIs externas durante esta integración.

El repositorio de ejecución contiene los GeoJSON derivados, no los GIS originales: se excluyen la GDB, los shapefiles/DBF, MXD, PDFs, imágenes y demás material de trabajo de `DATOS DE SIG/` y `proyecto_sigseven_UAGRM/`. Para regenerar `data/uagrm-sites.geojson` se necesitan los ocho pares `.shp/.dbf` originales; para regenerar `data/uagrm-buildings.geojson` se necesita `UAGRM.gdb/` y, además, `pyogrio` y `shapely`. Por eso los tests de conversión reproducen los derivados solo en el entorno que conserva esas fuentes crudas; una copia mínima del repositorio puede ejecutar la aplicación, pero no esas regeneraciones.

## Entrega mínima y datos fuente

Para ejecutar ambas vistas solo se necesitan el código web, `server.py`, `config.example.js` (para crear el archivo local ignorado), los datos derivados de `data/` y la documentación enlazada. No se deben incluir `config.local.js`, `.env`, relevamientos privados, respaldos, diseños, PDFs, videos ni las fuentes GIS crudas. Las entradas de usuario del navegador viven en `localStorage` y no forman parte de la entrega.

## Datos fuente y atribución

- Extracto OSM: <https://api.openstreetmap.org/api/0.6/map?bbox=-63.200,-17.781,-63.189,-17.772>; se descarga con `python scripts/fetch_osm_data.py`.
- Senderos/vías de recorrido: `data/uagrm-pathways.geojson`, 111 líneas peatonales o de servicio seleccionadas dentro de UV-13/UV-32. El prototipo usa Dijkstra local sobre coordenadas OSM y no llama al servicio de rutas de Google. Esta cobertura no se extiende a FINOR, FICH, FIVC, FINI, FAICHI ni FINE.
- Límites: [UV-32, way 165843591](https://www.openstreetmap.org/way/165843591), [UV-13, way 326801503](https://www.openstreetmap.org/way/326801503); relación UAGRM [3366971](https://www.openstreetmap.org/relation/3366971).
- Red peatonal: 111 vías de OSM extraídas del mismo bbox; se excluyen áreas `highway=pedestrian` y vías marcadas como `access=no/private` salvo acceso peatonal específico. La extracción vuelve a actualizarse con `python scripts/fetch_osm_data.py`.
- FINOR: [OSM node 3147571776](https://www.openstreetmap.org/node/3147571776), punto solamente.
- Datos OSM: [ODbL](https://www.openstreetmap.org/copyright); atribución mostrada: `© OpenStreetMap contributors`. Mantené la atribución y verificá las obligaciones ODbL antes de redistribuir la base derivada.

## Comprobaciones

```sh
python -m unittest discover -s tests
python -m unittest tests/test_uagrm_sites.py
node --test tests/site-selector.test.js
node --test tests/survey-data.test.js
node --test tests/routing.test.js
node --check web/editor/app.js
```
