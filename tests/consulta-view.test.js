const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync('web/consulta/consulta.html', 'utf8');
const js = fs.readFileSync('web/consulta/consulta.js', 'utf8');

test('consultation view is read-only and uses safe DOM APIs', () => {
  assert.match(html, /lang="es"/);
  assert.doesNotMatch(html, /editor|importar|exportar/i);
  assert.match(js, /textContent/);
  assert.doesNotMatch(js, /innerHTML\s*\+/);
  assert.doesNotMatch(js, /localStorage\.setItem/);
});

test('the map-and-results artboard uses a 380px desktop sidebar and keeps the map separate', () => {
  const sidebar = html.match(/<aside\b[^>]*>[\s\S]*?<\/aside>/)?.[0];
  assert.ok(sidebar);
  assert.match(sidebar, /id="search"/);
  assert.match(sidebar, /id="results-list"/);
  assert.doesNotMatch(sidebar, /id="map"/);
  assert.match(html, /<\/aside>\s*<section class="map-card"/);
  assert.match(fs.readFileSync('web/consulta/consulta.css', 'utf8'), /grid-template-columns:\s*380px/);
});

test('mobile consultation exposes a keyboard-accessible collapsible results sheet', () => {
  assert.match(html, /id="results-toggle"[^>]*aria-controls="results-content"[^>]*aria-expanded="true"/);
  assert.match(html, /id="results-content"/);
  assert.match(js, /results-toggle/);
  assert.match(js, /aria-expanded/);
  assert.match(fs.readFileSync('web/consulta/consulta.css', 'utf8'), /\.results\.is-collapsed/);
});

test('consultation surfaces use local design tokens without external font or UI dependencies', () => {
  const css = fs.readFileSync('web/consulta/consulta.css', 'utf8');
  assert.match(css, /--primary:\s*#005440/i);
  assert.match(css, /--secondary:\s*#a73918/i);
  assert.match(css, /Manrope.*system-ui|system-ui.*Manrope/i);
  assert.doesNotMatch(html, /cdn\.tailwindcss|fonts\.googleapis|material-symbols/i);
});

test('GPS is requested only from an explicit action and interpreter sends query only', () => {
  assert.match(js, /getCurrentPosition/);
  assert.match(js, /api\/consulta\/interpretar/);
  assert.match(js, /JSON\.stringify\(\{ query: query \}\)/);
  const payloadLine = js.split('\n').find(line => line.includes('JSON.stringify({ query: query })'));
  assert.ok(payloadLine);
  assert.doesNotMatch(payloadLine, /latitude|longitude|records|coordinates/);
});

test('production consultation uses Google Maps and real local geographic layers, not illustrative SVG', () => {
  assert.match(html, /config\.local\.js/);
  assert.match(js, /initConsultaMap/);
  assert.match(js, /google\.maps\.Map/);
  assert.match(js, /data\/uagrm-sites\.geojson/);
  assert.match(js, /data\/uagrm-pathways\.geojson/);
  assert.match(js, /fitBounds/);
  assert.doesNotMatch(js, /M35 45 L850 35/);
  assert.doesNotMatch(html, /viewBox="0 0 900 500"/);
});
