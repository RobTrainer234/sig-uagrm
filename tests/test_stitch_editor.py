import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EDITOR = ROOT / "web" / "editor"


class StitchEditorStructure(unittest.TestCase):
    def test_editor_identity_public_link_and_critical_controls_remain(self):
        html = (EDITOR / "index.html").read_text(encoding="utf-8")
        css = (EDITOR / "styles.css").read_text(encoding="utf-8")

        self.assertIn("EDITOR DE RELEVAMIENTO", html)
        self.assertIn("Editor SIG UAGRM", html)
        self.assertIn('href="consulta.html"', html)
        self.assertIn('target="_blank"', html)
        self.assertIn('rel="noopener noreferrer"', html)
        for control_id in (
            "map", "drawing-layer", "drawing-toolbar", "show-boundaries",
            "show-buildings", "show-pathways", "show-bathrooms", "show-parking",
            "add-bathroom", "add-parking", "add-freehand-parking",
            "add-rectangle-parking", "locate-me", "pick-origin", "clear-route",
            "export-data", "import-data", "inventory-body", "facility-dialog",
        ):
            self.assertIn(f'id="{control_id}"', html)
        self.assertNotIn("fonts.googleapis.com", css)
        self.assertIn("@media(max-width:760px)", css)


if __name__ == "__main__":
    unittest.main()
