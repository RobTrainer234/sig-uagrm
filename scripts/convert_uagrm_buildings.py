#!/usr/bin/env python3
"""Export sourced UAGRM building footprints from the GDB to WGS84 GeoJSON.

The input layer is EPSG:32720 (WGS 84 / UTM zone 20S).  pyogrio raw I/O is
used so this conversion does not require geopandas; the inverse UTM transform
is the EPSG:32720/WGS84 transverse-Mercator formula applied to every vertex.
"""
import argparse
import json
import math
from pathlib import Path

from pyogrio import raw
from shapely import from_wkb
from shapely.geometry import mapping
from shapely.ops import transform

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'proyecto_sigseven_UAGRM' / 'proyecto sigseven' / 'UAGRM.gdb'
LAYER = 'edificios'

# WGS84 / UTM 20S parameters from the EPSG definition.
A = 6378137.0
E2 = 0.0066943799901413165
K0 = 0.9996
E1 = (1 - math.sqrt(1 - E2)) / (1 + math.sqrt(1 - E2))
CENTRAL_MERIDIAN = math.radians(-63.0)
FALSE_EASTING = 500000.0
FALSE_NORTHING = 10000000.0


def utm20s_to_wgs84(x, y):
    x = (x - FALSE_EASTING) / K0
    y = (y - FALSE_NORTHING) / K0
    m = y
    mu = m / (A * (1 - E2 / 4 - 3 * E2**2 / 64 - 5 * E2**3 / 256))
    e4 = E1**2
    phi1 = (mu + (3 * E1 / 2 - 27 * E1**3 / 32) * math.sin(2 * mu)
            + (21 * e4 / 16 - 55 * E1**4 / 32) * math.sin(4 * mu)
            + (151 * E1**3 / 96) * math.sin(6 * mu)
            + (1097 * E1**4 / 512) * math.sin(8 * mu))
    sin_phi = math.sin(phi1)
    cos_phi = math.cos(phi1)
    tan_phi = math.tan(phi1)
    n1 = A / math.sqrt(1 - E2 * sin_phi**2)
    r1 = A * (1 - E2) / (1 - E2 * sin_phi**2)**1.5
    t1 = tan_phi**2
    c1 = E2 / (1 - E2) * cos_phi**2
    d = x / n1
    lat = phi1 - (n1 * tan_phi / r1) * (d**2 / 2 - (5 + 3 * t1 + 10 * c1 - 4 * c1**2 - 9 * E2 / (1 - E2)) * d**4 / 24
        + (61 + 90 * t1 + 298 * c1 + 45 * t1**2 - 252 * E2 / (1 - E2) - 3 * c1**2) * d**6 / 720)
    lon = CENTRAL_MERIDIAN + (d - (1 + 2 * t1 + c1) * d**3 / 6
        + (5 - 2 * c1 + 28 * t1 - 3 * c1**2 + 8 * E2 / (1 - E2) + 24 * t1**2) * d**5 / 120) / cos_phi
    return math.degrees(lon), math.degrees(lat)


def clean_value(value):
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return None
    if hasattr(value, 'item'):
        value = value.item()
    return value


def convert(output):
    meta, _fids, geometries, columns = raw.read(SOURCE, layer=LAYER, read_geometry=True, return_fids=False)
    if meta['crs'] != 'EPSG:32720' or meta['geometry_type'] != 'MultiPolygon' or len(geometries) != 225:
        raise ValueError(f'unexpected edificios layer: {meta["crs"]}, {meta["geometry_type"]}, {len(geometries)} features')
    fields = list(meta['fields'])
    values = {name: column for name, column in zip(fields, columns)}
    features = []
    for index, wkb in enumerate(geometries):
        source_geometry = from_wkb(wkb)
        if source_geometry.geom_type != 'MultiPolygon' or source_geometry.is_empty or not source_geometry.is_valid:
            raise ValueError(f'edificios feature {index} has invalid geometry')
        geometry = transform(utm20s_to_wgs84, source_geometry)
        if not geometry.is_valid or geometry.is_empty:
            raise ValueError(f'edificios feature {index} became invalid after reprojection')
        props = {
            'kind': 'building', 'category': 'building',
            'building_id': str(values['ID_EDIF'][index]),
            'site_id': str(values['ID_SEDE'][index]).strip(),
            'name': str(values['NOMBRE'][index] or '').strip(),
            'building_type': str(values['TIPO'][index] or '').strip(),
            'levels': clean_value(values['PISOS'][index]), 'area_m2': clean_value(values['AREA_M2'][index]),
            'source': 'UAGRM.gdb · edificios', 'source_crs': 'EPSG:32720',
            'coordinate_reference': 'WGS 84 / EPSG:4326',
            'verification': str(values['ESTADO_VER'][index] or '').strip(),
            'observation': str(values['OBS'][index] or '').strip(),
        }
        features.append({'type': 'Feature', 'properties': props, 'geometry': mapping(geometry)})
    collection = {
        'type': 'FeatureCollection', 'name': 'uagrm-buildings',
        'crs': {'type': 'name', 'properties': {'name': 'urn:ogc:def:crs:OGC:1.3:CRS84'}},
        'features': features,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(collection, ensure_ascii=False, indent=2, allow_nan=False) + '\n', encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, default=ROOT / 'data' / 'uagrm-buildings.geojson')
    convert(parser.parse_args().output)
