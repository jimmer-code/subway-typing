#!/usr/bin/env python3
"""Snap clearly interpolated runtime station coordinates to cached OSM stops.

This is an explicit source-data maintenance tool, not part of normal scene
generation. It uses the same accepted relations and robust projection as the
map-scene builder, then changes only stations whose existing coordinates exceed
the requested residual threshold.
"""

from __future__ import annotations

import argparse
import json
import math
from collections import defaultdict

import generate_city_map_scenes as scenes


def corrected_city_data(
    city: str,
    threshold: float,
) -> tuple[dict, dict[str, tuple[float, float, float, float]]]:
    metro_path, _, routes_cache, _ = scenes.city_paths(city)
    if not routes_cache.exists():
        raise RuntimeError(
            f"Missing {routes_cache}; generate the city scene once before "
            "correcting station coordinates"
        )

    city_data = json.loads(metro_path.read_text(encoding="utf-8"))
    route_payload = json.loads(routes_cache.read_text(encoding="utf-8"))
    nodes, ways, relations = scenes.parse_elements(route_payload)
    runtime_lines = {
        line["id"]: {station["name"] for station in line["stations"]}
        for line in city_data["lines"]
    }
    groups = scenes.build_line_groups(
        city,
        relations,
        runtime_lines,
        nodes,
        ways,
    )
    accepted_relations = {
        relation["id"]: relation
        for group in groups.values()
        for relation in group
    }
    osm_points: dict[str, list[tuple[float, float]]] = defaultdict(list)
    for relation in accepted_relations.values():
        sequence = scenes.canonicalize_station_names(
            city,
            scenes.extract_station_sequence(relation, nodes, ways),
        )
        for name, latitude, longitude in sequence:
            osm_points[scenes.station_match_key(name)].append(
                (longitude, latitude)
            )
    averaged_osm_points = {
        name: scenes.average_points(points)
        for name, points in osm_points.items()
    }

    corrections: dict[str, tuple[float, float, float, float]] = {}
    sorted_relations = [
        accepted_relations[key] for key in sorted(accepted_relations)
    ]
    for _ in range(8):
        project, _ = scenes.build_projection(
            city,
            city_data,
            sorted_relations,
            nodes,
            ways,
        )
        iteration_changed = False
        for line in city_data["lines"]:
            for station in line["stations"]:
                key = scenes.station_match_key(station["name"])
                osm_point = averaged_osm_points.get(key)
                if not osm_point:
                    continue
                projected = project(*osm_point)
                original = (float(station["x"]), float(station["y"]))
                if math.dist(original, projected) <= threshold:
                    continue
                corrected = (round(projected[0], 1), round(projected[1], 1))
                station["x"], station["y"] = corrected
                first_original = corrections.get(key, (*original, *corrected))[:2]
                corrections[key] = (*first_original, *corrected)
                iteration_changed = True
        if not iteration_changed:
            break
    else:
        raise RuntimeError("Coordinate correction did not converge after 8 passes")
    return city_data, corrections


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--city", required=True, choices=scenes.SUPPORTED_CITIES)
    parser.add_argument("--threshold", type=float, default=120.0)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    if args.threshold <= 0:
        parser.error("--threshold must be positive")

    city_data, corrections = corrected_city_data(args.city, args.threshold)
    print(
        f"{args.city}: {len(corrections)} unique stations exceed "
        f"{args.threshold:g} coordinate units"
    )
    for name, (old_x, old_y, new_x, new_y) in sorted(corrections.items()):
        print(f"  {name}: ({old_x:g}, {old_y:g}) -> ({new_x:g}, {new_y:g})")
    if args.dry_run or not corrections:
        return

    metro_path, _, _, _ = scenes.city_paths(args.city)
    metro_path.write_text(
        json.dumps(city_data, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"updated {metro_path}")


if __name__ == "__main__":
    main()
