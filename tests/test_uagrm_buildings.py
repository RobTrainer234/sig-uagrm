import json
import subprocess
import sys
import tempfile
import unittest
from importlib.util import find_spec
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data' / 'uagrm-buildings.geojson'
SCRIPT = ROOT / 'scripts' / 'convert_uagrm_buildings.py'
SOURCE = ROOT / 'proyecto_sigseven_UAGRM' / 'proyecto sigseven' / 'UAGRM.gdb'
EXPECTED_SITES = {'CAMPUS', 'MODULOS', 'FINOR', 'FICH', 'FIVC', 'FINI', 'FAICHI', 'FINE'}


class UagrmBuildingsContract(unittest.TestCase):
    def test_generated_collection_has_225_valid_wgs84_multipolygons(self):
        collection = json.loads(DATA.read_text(encoding='utf-8'))
        self.assertEqual(collection['type'], 'FeatureCollection')
        self.assertEqual(collection['crs']['properties']['name'], 'urn:ogc:def:crs:OGC:1.3:CRS84')
        self.assertEqual(len(collection['features']), 225)
        self.assertEqual({f['properties']['site_id'] for f in collection['features']}, EXPECTED_SITES)
        for feature in collection['features']:
            self.assertEqual(feature['geometry']['type'], 'MultiPolygon')
            self.assertTrue(feature['geometry']['coordinates'])
            self.assertEqual(feature['properties']['source_crs'], 'EPSG:32720')
            self.assertEqual(feature['properties']['coordinate_reference'], 'WGS 84 / EPSG:4326')
            self.assertEqual(feature['properties']['kind'], 'building')

    def test_converter_reproduces_generated_geojson(self):
        if not SOURCE.is_dir():
            self.skipTest('The original UAGRM.gdb is not included in the public repository')
        if any(find_spec(module) is None for module in ('pyogrio', 'shapely')):
            self.skipTest('Regenerating buildings requires pyogrio and shapely')
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / 'buildings.geojson'
            result = subprocess.run([sys.executable, str(SCRIPT), '--output', str(output)], cwd=ROOT, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(output.read_text(encoding='utf-8')), json.loads(DATA.read_text(encoding='utf-8')))


if __name__ == '__main__':
    unittest.main()
