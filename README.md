# Mapa SIG UAGRM · baños y estacionamientos

Prototipo web adaptable a celular para consultar el plano SIG de la UAGRM y levantar baños y estacionamientos en terreno. El mapa usa Google Maps JavaScript API como renderizador; las geometrías de referencia vienen de OpenStreetMap (OSM), no de imágenes de Google.

## Estado y cobertura

- Contornos OSM de la UV-32 (Campus Universitario) y UV-13 (Ciudadela Universitaria / módulos), con 172 huellas de edificios OSM en el extract utilizado.
- Un punto OSM de FINOR, Montero. No hay perímetro verificado de FINOR en este prototipo.
- La Facultad de Ciencias Agrícolas/Agronomía y otras sedes aún no tienen geometrías detalladas verificadas aquí.
- No hay baños ni estacionamientos reales precargados; el equipo debe relevarlos. No se debe concluir que un servicio no existe porque no aparezca en el mapa.
- El prototipo descargó 111 vías peatonales/servicio de OSM para UV-13/UV-32. Calcula recorridos localmente con Dijkstra; no llama a Google Routes/Directions. La red es comunitaria e incompleta; verificá cada ruta en terreno.

Los límites y edificios centrales son geometría comunitaria OSM, no un plano oficial ni catastro de la UAGRM. Validar el perímetro y las huellas con la universidad y en terreno antes de presentarlos como definitivos.

## Configurar Google Maps

1. En Google Cloud, habilitá **Maps JavaScript API** y configurá la facturación. Revisá los precios y límites gratuitos vigentes: <https://developers.google.com/maps/billing-and-pricing/pricing>.
2. Restringí la clave a Maps JavaScript API y a los orígenes HTTP que usarán. Para el servidor local indicado abajo, autorizá `http://localhost:8765/*` (y `http://127.0.0.1:8765/*` si entrás por esa dirección). Añadí el dominio de producción cuando exista.
3. En `config.local.js`, reemplazá `PEGAR_LA_API_KEY_AQUI` por la clave, manteniendo las comillas.
4. No compartas la clave en capturas o repositorios. `config.local.js` está excluido en `.gitignore`. La clave de Maps en una aplicación web se descarga al navegador; por eso debe restringirse por dominio y API, no tratarse como un secreto de servidor.

La vista inicial oculta los detalles cartográficos para dar estilo de capas SIG; el selector permite mostrar el mapa de calles o satélite. No se trazaron contornos desde imágenes de Google.

## Ejecutar en computadora o celular

Requisitos: Python 3.10+ para servir los archivos y conexión a internet para Google Maps.

Desde esta carpeta ejecutá:

```sh
python -m http.server 8765
```

Abrí <http://localhost:8765>. Para ver desde un celular conectado a la misma red Wi-Fi, abrí `http://IP-DE-LA-COMPUTADORA:8765` y agregá ese origen a las restricciones de la clave. El navegador requiere un servidor HTTP porque la app carga GeoJSON local.

## Relevar baños y estacionamientos

- **Baño:** pulsá `Marcar baño`, tocá el mapa en la entrada y completá nombre/referencia, recinto, accesibilidad y observaciones verificadas.
- **Estacionamiento:** pulsá `Dibujar parqueo`, marcá primero su entrada (será el destino de la ruta), tocá después al menos dos vértices más del perímetro y seleccioná `Cerrar polígono`; luego completá los atributos.
- `Usar mi ubicación como inicio` centra el mapa en la posición del dispositivo e informa la precisión GPS estimada. También podés establecer el inicio tocando `Elegir inicio en mapa`. En edificios el GPS puede desviarse; contrastá con referencias y no prometas precisión centimétrica.
- Los registros se guardan en el almacenamiento local de **ese navegador/dispositivo**. No se sincronizan entre integrantes ni se escriben automáticamente en el archivo del proyecto.
- Usá `Exportar GeoJSON` para hacer respaldo y compartir datos. En otro dispositivo, `Importar y combinar` agrega registros; si un ID coincide, el registro importado lo reemplaza. Revisen el resultado y conserven una copia antes de combinar.
- Los archivos GeoJSON usan coordenadas WGS84 en orden `[longitud, latitud]`. Un baño es un `Point`; un estacionamiento se guarda como `Polygon`.

La tabla presenta la información alfanumérica, permite filtrar y centrar el mapa en un registro. `Elegir inicio en mapa` o `Usar mi ubicación como inicio` establece el origen; el botón `Ruta` de un baño/estacionamiento calcula un recorrido sobre las vías OSM disponibles. Solo se muestra si origen y destino están conectados y a menos de 150 m de una vía mapeada. El cálculo no valida portones cerrados, permisos de acceso ni estado actual de senderos. Las capas pueden ocultarse para ver solo el contorno o la categoría elegida.

## Datos fuente y atribución

- Extracto OSM: <https://api.openstreetmap.org/api/0.6/map?bbox=-63.200,-17.781,-63.189,-17.772>; se descarga con `python scripts/fetch_osm_data.py`.
- Senderos/vías de recorrido: `data/uagrm-pathways.geojson`, 111 líneas peatonales o de servicio seleccionadas dentro de UV-13/UV-32. El prototipo usa Dijkstra local sobre coordenadas OSM y no llama al servicio de rutas de Google.
- Límites: [UV-32, way 165843591](https://www.openstreetmap.org/way/165843591), [UV-13, way 326801503](https://www.openstreetmap.org/way/326801503); relación UAGRM [3366971](https://www.openstreetmap.org/relation/3366971).
- Red peatonal: 111 vías de OSM extraídas del mismo bbox; se excluyen áreas `highway=pedestrian` y vías marcadas como `access=no/private` salvo acceso peatonal específico. La extracción vuelve a actualizarse con `python scripts/fetch_osm_data.py`.
- FINOR: [OSM node 3147571776](https://www.openstreetmap.org/node/3147571776), punto solamente.
- Datos OSM: [ODbL](https://www.openstreetmap.org/copyright); atribución mostrada: `© OpenStreetMap contributors`. Mantené la atribución y verificá las obligaciones ODbL antes de redistribuir la base derivada.

## Comprobaciones

```sh
python -m unittest discover -s tests
node --test tests/survey-data.test.js
node --test tests/routing.test.js
node --check app.js
```
