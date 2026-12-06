# SIG UAGRM para Android

Primera versión nativa de **Consulta** en Flutter. Incluye el mapa vectorial de los recintos, edificios, senderos, baños y parqueos; búsqueda de lugares, filtros de accesibilidad, capas y fichas. Los datos se incluyen en la APK, así que esta versión de consulta funciona sin conexión.

El mapa permite elegir el fondo **SIG** (capas sin conexión), **Calles** (OpenStreetMap) o **Satélite** (Esri World Imagery). Calles y Satélite requieren internet. Desde **Cerca de mí** podés marcar un punto o usar la ubicación del teléfono y elegir un radio de 100 m, 300 m, 500 m o 1 km. La distancia es en línea recta; **Cómo llegar** usa los senderos empaquetados y, cuando no hay conexión peatonal, muestra una referencia punteada sin estimar duración.

## Preparar y compilar

Requisitos: Flutter 3.44 (Dart 3.12), Android SDK, Java y Python 3. Desde la raíz del repositorio:

```powershell
python scripts/prepare_flutter_data.py
cd mobile
flutter pub get
flutter analyze
flutter test
flutter build apk --release
```

La APK de prueba queda en `mobile/build/app/outputs/flutter-apk/app-release.apk`. Podés transferirla a un Android o instalarla con `adb install -r` en un dispositivo conectado. Esta compilación usa firma de desarrollo; para distribuir en una tienda hace falta configurar una firma de producción.

El script copia exclusivamente los cuatro GeoJSON publicados desde `data/`. Para reflejar cambios en las capas, ejecutá de nuevo el script y recompilá. La aplicación incluye las atribuciones SIG UAGRM y OpenStreetMap en el mapa.

## Consulta con GPT

La app no incluye la clave de OpenAI. La consulta con IA usa el mismo servidor local `server.py` de la web: la clave se lee desde `.env` en la computadora y el teléfono solo envía el texto y recibe la intención clasificada.

Con el teléfono conectado por USB y la depuración activa:

```powershell
python server.py
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" -s <serie> reverse tcp:8765 tcp:8765
```

La app usa por defecto `http://127.0.0.1:8765`, que con `adb reverse` llega al servidor de la computadora. El botón **Buscar con IA** (destellos junto al buscador) envía la consulta al servidor; si no está disponible, se mantiene la búsqueda local. La URL se puede cambiar en **Mapa y filtros → Servidor de IA** y queda guardada en el teléfono.

Para ofrecer IA sin USB, la app necesita un backend HTTPS seguro y accesible. `server.py` es un servidor local que escucha solo en loopback. La clave de OpenAI permanece en el servidor.
