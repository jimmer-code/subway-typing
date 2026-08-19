#!/usr/bin/env python3
"""Generate simplified, centered city outlines for the homepage canvas.

The runtime metro coordinates are already projected independently per city.
For the homepage we keep each administrative outline north-up, preserve its
aspect ratio, and center it around the existing metro extent. Shenzhen keeps
its hand-tuned OSM outline and is intentionally not generated here.
"""

from __future__ import annotations

import argparse
import json
import math
import urllib.parse
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "src" / "data"
OUT_PATH = DATA_DIR / "city-boundaries.json"

CITY_ADCODES = {
    "hongkong": "810000",
    "beijing": "110000",
    "shanghai": "310000",
    "guangzhou": "440100",
    "chengdu": "510100",
    "xian": "610100",
    "chongqing": "500000",
    "nanjing": "320100",
    "hangzhou": "330100",
    "changsha": "430100",
    "qingdao": "370200",
    "wuhan": "420100",
    "jinan": "370100",
    "shijiazhuang": "130100",
    "fuzhou": "350100",
}

CITY_OSM_QUERIES = {
    "london": "Greater London, United Kingdom",
    "taipei": "Taipei, Taiwan",
}

SUPPORTED_CITIES = tuple((*CITY_ADCODES, *CITY_OSM_QUERIES))

OUTLINE_TO_METRO_RATIO = 1.34
SIMPLIFY_EPSILON = 34.0
MIN_ISLAND_RATIO = 0.0008

Point = tuple[float, float]


def distance_to_segment(point: Point, start: Point, end: Point) -> float:
    px, py = point
    ax, ay = start
    bx, by = end
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    qx, qy = ax + t * dx, ay + t * dy
    return math.hypot(px - qx, py - qy)


def rdp(points: list[Point], epsilon: float) -> list[Point]:
    if len(points) <= 2:
        return points
    start, end = points[0], points[-1]
    index, distance = 0, 0.0
    for i, point in enumerate(points[1:-1], start=1):
        candidate = distance_to_segment(point, start, end)
        if candidate > distance:
            index, distance = i, candidate
    if distance <= epsilon:
        return [start, end]
    left = rdp(points[: index + 1], epsilon)
    right = rdp(points[index:], epsilon)
    return left[:-1] + right


def simplify_ring(points: list[Point], epsilon: float) -> list[Point]:
    if len(points) > 1 and points[0] == points[-1]:
        points = points[:-1]
    if len(points) < 4:
        return points
    start_index = min(range(len(points)), key=lambda i: (points[i][0], points[i][1]))
    rotated = points[start_index:] + points[:start_index]
    far_index = max(
        range(1, len(rotated)),
        key=lambda i: math.hypot(
            rotated[i][0] - rotated[0][0], rotated[i][1] - rotated[0][1]
        ),
    )
    first = rdp(rotated[: far_index + 1], epsilon)
    second = rdp(rotated[far_index:] + [rotated[0]], epsilon)
    simplified = first[:-1] + second[:-1]
    return simplified if len(simplified) >= 3 else points


def ring_area(points: list[Point]) -> float:
    return abs(
        sum(
            points[i][0] * points[(i + 1) % len(points)][1]
            - points[(i + 1) % len(points)][0] * points[i][1]
            for i in range(len(points))
        )
    ) / 2


def geometry_polygons(geometry: dict) -> list[list[list[list[float]]]]:
    if geometry.get("type") == "Polygon":
        return [geometry["coordinates"]]
    if geometry.get("type") == "MultiPolygon":
        return geometry["coordinates"]
    raise ValueError(f"Unsupported geometry: {geometry.get('type')}")


def metro_bounds(city_id: str) -> tuple[float, float, float, float]:
    data = json.loads((DATA_DIR / f"{city_id}-metro.json").read_text(encoding="utf-8"))
    points = [
        (station["x"], station["y"])
        for line in data["lines"]
        for station in line["stations"]
        if station.get("x") is not None and station.get("y") is not None
    ]
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    return min(xs), max(xs), min(ys), max(ys)


def fetch_boundary(adcode: str) -> tuple[list[list[list[list[float]]]], str]:
    url = f"https://geo.datav.aliyun.com/areas_v3/bound/{adcode}.json"
    request = urllib.request.Request(url, headers={"User-Agent": "subway-typing-boundary-gen/1.0"})
    with urllib.request.urlopen(request, timeout=30) as response:
        data = json.loads(response.read())
    feature = data["features"][0]
    return geometry_polygons(feature["geometry"]), url


def fetch_osm_boundary(query: str) -> tuple[list[list[list[list[float]]]], str]:
    url = (
        "https://nominatim.openstreetmap.org/search?"
        + urllib.parse.urlencode(
            {
                "format": "jsonv2",
                "polygon_geojson": "1",
                "limit": "1",
                "q": query,
            }
        )
    )
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "subway-typing-boundary-gen/1.0"},
    )
    with urllib.request.urlopen(request, timeout=45) as response:
        data = json.loads(response.read())
    if not data or not data[0].get("geojson"):
        raise ValueError(f"Nominatim returned no boundary for {query}")
    return geometry_polygons(data[0]["geojson"]), url


def project_city_boundary(
    city_id: str,
    source_polygons: list[list[list[list[float]]]],
    source: str,
) -> dict:
    source_points = [
        point
        for polygon in source_polygons
        for ring in polygon
        for point in ring
    ]
    min_lon = min(point[0] for point in source_points)
    max_lon = max(point[0] for point in source_points)
    min_lat = min(point[1] for point in source_points)
    max_lat = max(point[1] for point in source_points)
    cos_lat = math.cos(math.radians((min_lat + max_lat) / 2)) or 1.0

    raw_width = max((max_lon - min_lon) * cos_lat, 1e-9)
    raw_height = max(max_lat - min_lat, 1e-9)
    min_x, max_x, min_y, max_y = metro_bounds(city_id)
    metro_width = max_x - min_x or 1.0
    metro_height = max_y - min_y or 1.0
    scale = min(
        metro_width * OUTLINE_TO_METRO_RATIO / raw_width,
        metro_height * OUTLINE_TO_METRO_RATIO / raw_height,
    )
    center_x = (min_x + max_x) / 2
    center_y = (min_y + max_y) / 2

    def project(point: list[float]) -> Point:
        x = (point[0] - min_lon) * cos_lat
        y = max_lat - point[1]
        return (
            center_x + (x - raw_width / 2) * scale,
            center_y + (y - raw_height / 2) * scale,
        )

    projected = []
    for polygon in source_polygons:
        exterior = simplify_ring([project(point) for point in polygon[0]], SIMPLIFY_EPSILON)
        holes = [
            simplify_ring([project(point) for point in ring], SIMPLIFY_EPSILON)
            for ring in polygon[1:]
        ]
        projected.append({"exterior": exterior, "holes": holes})

    max_area = max(ring_area(polygon["exterior"]) for polygon in projected)
    polygons = []
    for polygon in projected:
        if ring_area(polygon["exterior"]) < max_area * MIN_ISLAND_RATIO:
            continue
        polygons.append(
            {
                "exterior": [[round(x, 1), round(y, 1)] for x, y in polygon["exterior"]],
                "holes": [
                    [[round(x, 1), round(y, 1)] for x, y in ring]
                    for ring in polygon["holes"]
                    if len(ring) >= 3
                ],
            }
        )
    return {"polygons": polygons, "source": source}


def build_city(city_id: str, adcode: str) -> dict:
    source_polygons, source = fetch_boundary(adcode)
    return project_city_boundary(city_id, source_polygons, source)


def build_osm_city(city_id: str, query: str) -> dict:
    source_polygons, source = fetch_osm_boundary(query)
    return project_city_boundary(city_id, source_polygons, source)


def generate_boundaries(
    city_ids: tuple[str, ...], output_path: Path = OUT_PATH
) -> dict:
    result = {}
    if set(city_ids) != set(SUPPORTED_CITIES) and output_path.exists():
        result = json.loads(output_path.read_text(encoding="utf-8"))
    for city_id in city_ids:
        print(f"Generating {city_id} boundary...")
        if city_id in CITY_ADCODES:
            result[city_id] = build_city(city_id, CITY_ADCODES[city_id])
        else:
            result[city_id] = build_osm_city(
                city_id,
                CITY_OSM_QUERIES[city_id],
            )
    output_path.write_text(
        json.dumps(result, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"Wrote {output_path} ({output_path.stat().st_size / 1024:.1f} KiB)")
    return result


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--city",
        action="append",
        choices=SUPPORTED_CITIES,
        help="Generate only the selected city and preserve existing boundaries",
    )
    args = parser.parse_args(argv)
    generate_boundaries(tuple(args.city or SUPPORTED_CITIES))


if __name__ == "__main__":
    main()
