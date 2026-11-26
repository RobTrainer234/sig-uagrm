#!/usr/bin/env python3
"""Fetch public OSM map geometry and export a small UAGRM GeoJSON prototype.

OSM data is ODbL. Keep the attribution and source IDs in generated files.
"""
from __future__ import annotations

import json
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
BBOX = "-63.200,-17.781,-63.189,-17.772"
MAP_URL = f"https://api.openstreetmap.org/api/0.6/map?bbox={BBOX}"
FINOR_URL = "https://api.openstreetmap.org/api/0.6/node/3147571776"
USER_AGENT = "UAGRM-Open-Map-Class-Prototype/0.1 (academic project)"
BOUNDARIES = {
    "165843591": ("Campus Universitario · UV-32", "campus"),
    "326801503": ("Ciudadela Universitaria · UV-13", "modules"),
}
WALKABLE_HIGHWAYS = {"footway", "path", "pedestrian", "steps", "service"}
ALLOWED_PRIVATE_FOOT = {"yes", "designated", "permissive"}


def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read()


def tags(element: ET.Element) -> dict[str, str]:
    return {item.attrib["k"]: item.attrib["v"] for item in element.findall("tag")}


def point_in_ring(point: tuple[float, float], ring: list[list[float]]) -> bool:
    x, y = point
    inside = False
    previous = ring[-1]
    for current in ring:
        x1, y1 = previous
        x2, y2 = current
        if (y1 > y) != (y2 > y):
            crossing_x = (x2 - x1) * (y - y1) / (y2 - y1) + x1
            if x < crossing_x:
                inside = not inside
        previous = current
    return inside


def way_ring(way: ET.Element, nodes: dict[str, list[float]]) -> list[list[float]]:
    return [nodes[item.attrib["ref"]] for item in way.findall("nd") if item.attrib["ref"] in nodes]


def feature(geometry: dict, properties: dict) -> dict:
    return {"type": "Feature", "geometry": geometry, "properties": properties}


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    root = ET.fromstring(fetch(MAP_URL))
    nodes = {
        item.attrib["id"]: [float(item.attrib["lon"]), float(item.attrib["lat"])]
        for item in root.findall("node")
    }
    ways = root.findall("way")
    boundary_rings: dict[str, list[list[float]]] = {}
    features: list[dict] = []

    for way in ways:
        way_id = way.attrib["id"]
        if way_id not in BOUNDARIES:
            continue
        ring = way_ring(way, nodes)
        if len(ring) < 4 or ring[0] != ring[-1]:
            continue
        boundary_rings[way_id] = ring
        title, site = BOUNDARIES[way_id]
        way_tags = tags(way)
        features.append(feature(
            {"type": "Polygon", "coordinates": [ring]},
            {"kind": "boundary", "name": title, "site": site,
             "osm_id": way_id, "osm_type": "way",
             "osm_url": f"https://www.openstreetmap.org/way/{way_id}",
             "uagrm_id": way_tags.get("uagrm:id"),
             "source": "OpenStreetMap", "verification": "community-mapped; not institutionally verified"},
        ))

    buildings_added = 0
    for way in ways:
        way_id = way.attrib["id"]
        way_tags = tags(way)
        if "building" not in way_tags:
            continue
        ring = way_ring(way, nodes)
        if len(ring) < 4 or ring[0] != ring[-1]:
            continue
        open_ring = ring[:-1]
        sample = (sum(p[0] for p in open_ring) / len(open_ring),
                  sum(p[1] for p in open_ring) / len(open_ring))
        containing = [site for boundary_id, (_, site) in BOUNDARIES.items()
                      if boundary_id in boundary_rings and point_in_ring(sample, boundary_rings[boundary_id])]
        if not containing:
            continue
        site = containing[0]
        name = way_tags.get("name") or way_tags.get("ref") or f"Edificio OSM {way_id}"
        features.append(feature(
            {"type": "Polygon", "coordinates": [ring]},
            {"kind": "building", "name": name, "site": site,
             "building": way_tags.get("building"), "levels": way_tags.get("building:levels"),
             "osm_id": way_id, "osm_type": "way",
             "osm_url": f"https://www.openstreetmap.org/way/{way_id}",
             "source": "OpenStreetMap", "verification": "community-mapped; verify name and footprint in field"},
        ))
        buildings_added += 1

    pathway_features: list[dict] = []
    for way in ways:
        way_id = way.attrib["id"]
        way_tags = tags(way)
        highway = way_tags.get("highway")
        if highway not in WALKABLE_HIGHWAYS or way_tags.get("area") == "yes" or way_tags.get("foot") == "no":
            continue
        if way_tags.get("access") in {"no", "private"} and way_tags.get("foot") not in ALLOWED_PRIVATE_FOOT:
            continue
        line = way_ring(way, nodes)
        if len(line) < 2:
            continue
        inside_count = sum(
            any(boundary_id in boundary_rings and point_in_ring(point, boundary_rings[boundary_id])
                for boundary_id in BOUNDARIES)
            for point in line
        )
        if inside_count / len(line) < 0.5:
            continue
        pathway_features.append(feature(
            {"type": "LineString", "coordinates": line},
            {"kind": "pathway", "name": way_tags.get("name", f"Vía peatonal OSM {way_id}"),
             "highway": highway, "foot": way_tags.get("foot"), "access": way_tags.get("access"),
             "osm_id": way_id, "osm_type": "way",
             "osm_url": f"https://www.openstreetmap.org/way/{way_id}",
             "source": "OpenStreetMap", "verification": "community-mapped; check access and continuity in field"},
        ))

    retrieved = datetime.now(timezone.utc).isoformat(timespec="seconds")
    collection = {
        "type": "FeatureCollection",
        "name": "UAGRM campus boundaries and OSM building footprints",
        "attribution": "© OpenStreetMap contributors",
        "license": "Open Database License (ODbL) 1.0",
        "source": MAP_URL,
        "retrieved_at": retrieved,
        "source_bbox": BBOX,
        "notes": "Community-mapped geometry, not an official UAGRM cadastral plan. Incomplete coverage; field-verify before operational use.",
        "counts": {"boundaries": len(boundary_rings), "buildings": buildings_added},
        "features": features,
    }
    (DATA_DIR / "uagrm-campus.geojson").write_text(json.dumps(collection, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    pathways = {
        "type": "FeatureCollection",
        "name": "UAGRM walkable paths from OpenStreetMap",
        "attribution": "© OpenStreetMap contributors",
        "license": "Open Database License (ODbL) 1.0",
        "source": MAP_URL,
        "retrieved_at": retrieved,
        "source_bbox": BBOX,
        "notes": "Walkable highway ways selected inside UV-13/UV-32. OSM access, gates, connectivity, and completeness must be field-verified; no private/no-access ways unless foot access is explicitly tagged.",
        "counts": {"pathways": len(pathway_features)},
        "features": pathway_features,
    }
    (DATA_DIR / "uagrm-pathways.geojson").write_text(json.dumps(pathways, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    finor_root = ET.fromstring(fetch(FINOR_URL))
    finor_node = finor_root.find("node")
    if finor_node is None:
        raise RuntimeError("The OSM FINOR node response had no node element")
    finor_tags = tags(finor_node)
    finor_id = finor_node.attrib["id"]
    finor = {
        "type": "FeatureCollection",
        "name": "FINOR location marker",
        "attribution": "© OpenStreetMap contributors",
        "license": "Open Database License (ODbL) 1.0",
        "source": FINOR_URL,
        "retrieved_at": retrieved,
        "notes": "OSM provides a point only here; no campus boundary/building geometry was verified in this prototype.",
        "features": [feature(
            {"type": "Point", "coordinates": [float(finor_node.attrib["lon"]), float(finor_node.attrib["lat"]) ]},
            {"kind": "campus-marker", "name": finor_tags.get("name", "FINOR · Montero"), "site": "finor",
             "osm_id": finor_id, "osm_type": "node", "osm_url": f"https://www.openstreetmap.org/node/{finor_id}",
             "source": "OpenStreetMap", "verification": "point only; verify exact campus perimeter in field"},
        )],
    }
    (DATA_DIR / "uagrm-other-sites.geojson").write_text(json.dumps(finor, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    print(f"Campus boundaries: {len(boundary_rings)}; buildings: {buildings_added}; pedestrian ways: {len(pathway_features)}; FINOR point: 1")
    print(f"Wrote {DATA_DIR / 'uagrm-campus.geojson'}")
    print(f"Wrote {DATA_DIR / 'uagrm-pathways.geojson'}")
    print(f"Wrote {DATA_DIR / 'uagrm-other-sites.geojson'}")


if __name__ == "__main__":
    main()
