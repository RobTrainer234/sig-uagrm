import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EDITOR = ROOT / 'web' / 'editor'
SHARED = ROOT / 'web' / 'shared'


class AppRouteContract(unittest.TestCase):
    def test_route_controls_and_local_path_engine_are_wired_without_routes_api(self):
        html = (EDITOR / 'index.html').read_text(encoding='utf-8')
        app = (EDITOR / 'app.js').read_text(encoding='utf-8')
        self.assertIn('id="show-pathways"', html)
        self.assertIn('id="pick-origin"', html)
        self.assertIn('id="locate-me"', html)
        self.assertIn("dataset.action = 'route'", app)
        self.assertIn('UagrmRouting.routeBetween(pathwayData', app)
        self.assertNotIn('DirectionsService', app)
        self.assertNotIn('Routes API', app)
        app_script = 'src="app.js?v=bathroom-floors-3"'
        self.assertIn(app_script, html)
        self.assertIn('href="styles.css?v=polygon-deform-2"', html)
        self.assertLess(html.index('src="routing.js"'), html.index(app_script))
        self.assertTrue((SHARED / 'routing.js').is_file())

    def test_app_has_the_requested_gis_only_display_mode(self):
        html = (EDITOR / 'index.html').read_text(encoding='utf-8')
        app = (EDITOR / 'app.js').read_text(encoding='utf-8')
        self.assertIn('<option value="gis" selected>Solo capas SIG</option>', html)
        self.assertIn('const HIDDEN_BASEMAP', app)
        self.assertIn('styles: HIDDEN_BASEMAP', app)

    def test_rectangle_workflow_contract_uses_project_owned_overlay(self):
        html = (EDITOR / 'index.html').read_text(encoding='utf-8')
        app = (EDITOR / 'app.js').read_text(encoding='utf-8')
        self.assertIn('id="add-rectangle-parking"', html)
        self.assertIn('Dibujar rectángulo', html)
        self.assertIn('Deformar polígono', html)
        self.assertIn('startRectangleDeformation', app)
        self.assertIn('Confirmar rectángulo', app)
        self.assertIn('rectangle-surface', app)
        self.assertIn('rectangle-handle', app)
        self.assertNotIn('google.maps.Rectangle', app)
        self.assertIn('fromContainerPixelToLatLng', app)


if __name__ == '__main__':
    unittest.main()
