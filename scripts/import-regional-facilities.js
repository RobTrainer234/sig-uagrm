const { readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const SurveyData = require('../web/shared/survey-data');
const ConsultaData = require('../web/consulta/consulta-data');

const root = resolve(__dirname, '..');
const filename = resolve(root, 'data/field-survey.geojson');
const source = resolve(root, process.argv[2] || 'CAPAS DE BAÑOS Y PARQUEOS');
const files = ['finor', 'FICH', 'FIVC', 'FINI', 'FAICHI', 'FINE'];
const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const base = read(filename);
const sites = read(resolve(root, 'data/uagrm-sites.geojson')).features;
const originals = new Map();
const seen = new Map(SurveyData.validateCollection(base).features.map(f => [f.properties.id, f]));
const additions = [];
for (const file of files) {
  for (const feature of SurveyData.validateCollection(read(resolve(source, `${file}.geojson`))).features) {
    const p = { ...feature.properties };
    if (originals.has(p.id) && !isDeepStrictEqual(originals.get(p.id), feature)) {
      throw new Error(`Registros incompatibles para ${p.id} en ${file}`);
    }
    originals.set(p.id, feature);
    if (seen.has(p.id)) continue;
    const declared = ConsultaData.normalizeSiteKey(p.site);
    const containing = sites.filter(site => ConsultaData.pointInFeature(ConsultaData.toPoint(feature), site));
    if (!containing.some(site => site.properties.site_id === declared)) {
      if (containing.length !== 1) throw new Error(`Recinto ambiguo para ${p.id} (${p.site})`);
      p.source_site = p.site;
      p.site = containing[0].properties.site_id;
    }
    p.source_batch = 'regional-facilities-v1';
    const imported = { ...feature, properties: p };
    additions.push(imported);
    seen.set(p.id, imported);
  }
}
if (additions.length) {
  const note = ' Incluye además los baños y parqueos de las exportaciones de recintos regionales del equipo.';
  const raw = readFileSync(filename, 'utf8');
  const end = raw.lastIndexOf(']');
  const header = base.regional_seed_revision === 1 ? raw : raw.replace(
    /^(  "notes": ).*,\r?$/m,
    (_line, prefix) => `${prefix}${JSON.stringify(base.notes + note)},\n  "regional_seed_revision": 1,`
  );
  const suffix = raw.slice(end);
  const output = `${header.slice(0, header.length - suffix.length).trimEnd()},\n${additions.map(f => JSON.stringify(f, null, 2).split('\n').map(line => `    ${line}`).join('\n')).join(',\n')}\n  ${suffix}`;
  const result = JSON.parse(output);
  if (result.regional_seed_revision !== 1 || result.features.length !== base.features.length + additions.length) throw new Error('Salida inesperada');
  writeFileSync(filename, output);
}
console.log(`Añadidos: ${additions.length}; total: ${seen.size}`);
