import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data' / 'uagrm-sites.geojson'
SCRIPT = ROOT / 'scripts' / 'convert_uagrm_sites.py'
SOURCE_DIR = ROOT / 'proyecto_sigseven_UAGRM' / 'proyecto sigseven'
EXPECTED = ['campus_universitario', 'modulos_universitarios', 'finor_montero', 'fich_camiri', 'fivc_vallegrande', 'fini_yapacani', 'faichi_san_ignacio', 'fine_san_julian']


class UagrmSitesContract(unittest.TestCase):
    def test_generated_collection_has_eight_closed_wgs84_polygons_and_provenance(self):
        collection = json.loads(DATA.read_text(encoding='utf-8'))
        self.assertEqual(collection['type'], 'FeatureCollection')
        self.assertEqual(collection['crs']['properties']['name'], 'urn:ogc:def:crs:OGC:1.3:CRS84')
        self.assertEqual([f['properties']['source_stem'] for f in collection['features']], EXPECTED)
        for feature in collection['features']:
            self.assertEqual(feature['geometry']['type'], 'Polygon')
            self.assertEqual(len(feature['geometry']['coordinates']), 1)
            ring = feature['geometry']['coordinates'][0]
            self.assertGreaterEqual(len(ring), 4)
            self.assertEqual(ring[0], ring[-1])
            for lon, lat in ring:
                self.assertGreaterEqual(lon, -180)
                self.assertLessEqual(lon, 180)
                self.assertGreaterEqual(lat, -90)
                self.assertLessEqual(lat, 90)
            for key in ('name', 'sigla', 'source', 'verification', 'dbf_fields'):
                self.assertTrue(feature['properties'].get(key), (feature['properties'], key))

    def test_converter_reproduces_generated_geojson(self):
        if not SOURCE_DIR.is_dir():
            self.skipTest('Original GIS shapefiles are not included in the public repository')
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / 'sites.geojson'
            result = subprocess.run([sys.executable, str(SCRIPT), '--output', str(output)], cwd=ROOT, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(output.read_text(encoding='utf-8')), json.loads(DATA.read_text(encoding='utf-8')))


if __name__ == '__main__':
    unittest.main()
