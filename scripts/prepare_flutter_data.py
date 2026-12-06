"""Copy only the public GIS layers used by the Flutter consultation app."""

from pathlib import Path
from shutil import copyfile


ROOT = Path(__file__).resolve().parents[1]
FILES = ('uagrm-sites.geojson', 'uagrm-buildings.geojson',
         'uagrm-pathways.geojson', 'field-survey.geojson')


def main():
    destination = ROOT / 'mobile' / 'assets' / 'sig'
    destination.mkdir(parents=True, exist_ok=True)
    for name in FILES:
        copyfile(ROOT / 'data' / name, destination / name)


if __name__ == '__main__':
    main()
