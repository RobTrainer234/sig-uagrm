#!/usr/bin/env python3
"""Convert the eight reviewed UAGRM WGS84 polygon shapefiles to one GeoJSON.

Stdlib-only and deterministic: source geometry and DBF attributes are copied,
while unselected aggregate/pending layers remain untouched and are not read.
"""
import argparse
import json
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE_DIR = ROOT / 'proyecto_sigseven_UAGRM' / 'proyecto sigseven'
STEMS = ('campus_universitario', 'modulos_universitarios', 'finor_montero',
         'fich_camiri', 'fivc_vallegrande', 'fini_yapacani',
         'faichi_san_ignacio', 'fine_san_julian')


def dbf_record(path):
    data = path.read_bytes()
    count, header_len, record_len = struct.unpack('<IHH', data[4:12])
    fields = []
    for offset in range(32, header_len - 1, 32):
        name = data[offset:offset + 11].split(b'\0', 1)[0].decode('ascii')
        fields.append((name, chr(data[offset + 11]), data[offset + 16], data[offset + 17]))
    if count != 1:
        raise ValueError(f'{path}: expected one polygon record, got {count}')
    raw = data[header_len:header_len + record_len]
    values = {}
    for index, (name, kind, length, decimals) in enumerate(fields):
        value = raw[1 + sum(item[2] for item in fields[:index]):][:length]
        if kind == 'C':
            parsed = value.rstrip(b' \0').decode('utf-8', errors='replace')
        elif kind in 'NFI':
            text = value.decode('ascii', errors='ignore').strip()
            parsed = None if not text else (float(text) if decimals else int(text))
        else:
            parsed = value.decode('utf-8', errors='replace').strip() or None
        values[name] = parsed
    return values, [field[0] for field in fields]


def polygon_from_shp(path):
    data = path.read_bytes()
    shape_type = struct.unpack('<i', data[32:36])[0]
    if shape_type != 5:
        raise ValueError(f'{path}: expected Polygon shape type 5, got {shape_type}')
    offset = 100
    record_number, content_words = struct.unpack('>2i', data[offset:offset + 8])
    content = data[offset + 8:offset + 8 + content_words * 2]
    shape = struct.unpack('<i', content[:4])[0]
    parts_count, points_count = struct.unpack('<2i', content[36:44])
    if shape != 5 or parts_count != 1:
        raise ValueError(f'{path}: expected one polygon part, got {parts_count}')
    starts = struct.unpack('<i', content[44:48])[0]
    if starts != 0:
        raise ValueError(f'{path}: unexpected part start')
    points_offset = 48
    points = [list(struct.unpack('<2d', content[points_offset + i * 16:points_offset + (i + 1) * 16])) for i in range(points_count)]
    if points[0] != points[-1]:
        points.append(points[0])
    return points


def feature(stem):
    attrs, fields = dbf_record(SOURCE_DIR / f'{stem}.dbf')
    geometry = polygon_from_shp(SOURCE_DIR / f'{stem}.shp')
    return {
        'type': 'Feature',
        'properties': {
            'kind': 'boundary', 'category': 'boundary', 'site_id': attrs['ID_SEDE'].strip(),
            'source_stem': stem, 'name': attrs['NOMBRE'], 'sigla': attrs['SIGLA'].strip(),
            'municipality': attrs['MUNICIPIO'], 'province': attrs['PROVINCIA'],
            'source': attrs['FUENTE'], 'verification': attrs['ESTADO_VER'],
            'method': attrs['METODO'], 'observation': attrs['OBS'],
            'dbf_fields': {key: value for key, value in attrs.items() if value is not None},
            'source_file': f'{stem}.shp', 'coordinate_reference': 'WGS 84 / EPSG:4326'
        },
        'geometry': {'type': 'Polygon', 'coordinates': [geometry]}
    }


def convert(output):
    collection = {
        'type': 'FeatureCollection',
        'name': 'uagrm-sites',
        'crs': {'type': 'name', 'properties': {'name': 'urn:ogc:def:crs:OGC:1.3:CRS84'}},
        'features': [feature(stem) for stem in STEMS]
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(collection, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, default=ROOT / 'data' / 'uagrm-sites.geojson')
    args = parser.parse_args()
    convert(args.output)
