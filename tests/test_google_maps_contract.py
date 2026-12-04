import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EDITOR = ROOT / "web" / "editor"


class GoogleMapsIntegrationContract(unittest.TestCase):
    def test_local_key_is_loaded_without_being_embedded_in_app_code(self):
        html = (EDITOR / "index.html").read_text(encoding="utf-8")
        script = (EDITOR / "app.js").read_text(encoding="utf-8")
        self.assertIn('src="config.local.js"', html)
        self.assertIn("maps.googleapis.com/maps/api/js", html)
        self.assertIn("GOOGLE_MAPS_API_KEY", html)
        self.assertNotIn("GOOGLE_MAPS_API_KEY", script)

    def test_google_map_initializes_and_retains_sourced_geojson(self):
        script = (EDITOR / "app.js").read_text(encoding="utf-8")
        self.assertIn("window.initMap = initMap", script)
        self.assertIn("new google.maps.Map", script)
        self.assertIn("data/uagrm-campus.geojson", script)
        self.assertIn("© OpenStreetMap contributors", (EDITOR / "index.html").read_text(encoding="utf-8"))

    def test_local_key_is_excluded_from_version_control(self):
        ignore = (ROOT / ".gitignore").read_text(encoding="utf-8")
        self.assertIn("config.local.js", ignore)


if __name__ == "__main__":
    unittest.main()
