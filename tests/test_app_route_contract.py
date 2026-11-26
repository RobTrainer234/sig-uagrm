import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class AppRouteContract(unittest.TestCase):
    def test_route_controls_and_local_path_engine_are_wired_without_routes_api(self):
        html = (ROOT / 'index.html').read_text(encoding='utf-8')
        app = (ROOT / 'app.js').read_text(encoding='utf-8')
        self.assertIn('id="show-pathways"', html)
        self.assertIn('id="pick-origin"', html)
        self.assertIn('id="locate-me"', html)
        self.assertIn("dataset.action = 'route'", app)
        self.assertIn('UagrmRouting.routeBetween(pathwayData', app)
        self.assertNotIn('DirectionsService', app)
        self.assertNotIn('Routes API', app)
        self.assertLess(html.index('src="routing.js"'), html.index('src="app.js"'))

    def test_app_has_the_requested_gis_only_display_mode(self):
        html = (ROOT / 'index.html').read_text(encoding='utf-8')
        app = (ROOT / 'app.js').read_text(encoding='utf-8')
        self.assertIn('<option value="gis" selected>Solo capas SIG</option>', html)
        self.assertIn('const HIDDEN_BASEMAP', app)
        self.assertIn('styles: HIDDEN_BASEMAP', app)


if __name__ == '__main__':
    unittest.main()
