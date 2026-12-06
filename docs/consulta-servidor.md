# Servidor local de consulta UAGRM

El servidor genérico de archivos estático debe reemplazarse por `server.py`. Antes de usar una clave, detén el servidor anterior y comprueba directamente que rutas privadas como `/.env` responden 404.

```text
python server.py
```

Escucha únicamente en `127.0.0.1:8765` y conserva el editor en `/`. La organización del clon separa las vistas web:

```text
web/editor/   index.html · styles.css · app.js
web/consulta/ consulta.html · consulta.css · consulta.js · consulta-data.js
web/shared/   survey-data.js · routing.js · freehand.js · polygon-interpreter.js
data/         GeoJSON derivados
server.py     manifiesto URL → ruta física
```

La lista de recursos y los seis GeoJSON publicados están codificados en `server.py`; no hay listado de directorios. Los nombres públicos heredados (`/index.html`, `/consulta.html`, `/app.js`, etc.) se conservan mediante un manifiesto explícito que apunta a `web/`; no se cambia el origen, `localStorage` ni el comportamiento de `/` y `/consulta.html`. El servidor rechaza hosts ajenos, traversal (incluido codificado en la consulta), dotfiles, rutas de `levantamiento`, `docs`, `scripts` y `tests`, y escapes mediante symlink. Se valida cada componente resuelto, por lo que una carpeta o archivo symlink tampoco puede apuntar a material privado o fuera del repositorio.

## GPT privado opcional

La configuración del navegador solo recibe `{ "gptEnabled": true|false }`. La clave se lee únicamente en el servidor desde `OPENAI_API_KEY` o desde el archivo local `.env`; nunca se imprime ni se entrega al navegador. Usa un endpoint HTTPS oficial fijo y límites de tiempo, tamaño, concurrencia, tasa y respuesta.

El modelo predeterminado es `gpt-6-luna`. Para usar otro modelo compatible con Chat Completions, configura `OPENAI_MODEL` como variable de entorno del proceso antes de iniciar el servidor.

No se distribuye un archivo de credenciales. Con el servidor seguro en uso, creá un archivo local llamado `.env` junto a `server.py`, escribí lo siguiente y pegá tu clave después del signo igual. No compartas el archivo, no pegues la clave en el chat y reiniciá `server.py` al terminar.

```dotenv
OPENAI_API_KEY=
```

Sin esa clave, la consulta funciona con las reglas locales y no llama a GPT.

`POST /api/consulta/interpretar` acepta exclusivamente JSON con `{ "query": "..." }`. No se envían GPS, registros, secretos ni instrucciones para ejecutar herramientas. GPT solo clasifica una intención. Si no hay clave, falla, excede los límites o devuelve una forma inválida, el servidor usa una respuesta local segura y la aplicación puede continuar sin red.

El contrato devuelve una categoría (`all`, `bathroom`, `parking`), accesibilidad (`all`, `yes`, `no`, `unknown`), alcance (`all`, `nearby`) y un término de búsqueda. Las cantidades, edificios, accesibilidad y hechos geográficos siguen siendo responsabilidad de los datos deterministas del navegador.

## Límites de desarrollo local

Esto no es un despliegue público ni un control de autorización. Los cambios del editor pertenecen al navegador actual y no se prometen como compartidos con otras ventanas. El servidor no debe exponerse fuera de loopback. No se debe crear un `.env` vivo hasta haber detenido el servidor genérico y pasado la prueba directa de denegación.
