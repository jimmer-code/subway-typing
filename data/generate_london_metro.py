#!/usr/bin/env python3
"""Generate London Underground gameplay data from TfL's Unified API.

TfL remains the station/route source of truth. The generator stores one
playable line per complete ordered route so branched Underground services can
be played from end to end without inventing an order at junctions.
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import math
import os
import re
import time
import unicodedata
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUT_PATH = ROOT / "src" / "data" / "london-metro.json"
CACHE_DIR = Path(__file__).resolve().parent / ".tfl-cache"
TFL_API_BASE = "https://api.tfl.gov.uk"

LINE_COLORS = {
    "bakerloo": "#B36305",
    "central": "#E32017",
    "circle": "#FFD300",
    "district": "#00782A",
    "hammersmith-city": "#F3A9BB",
    "jubilee": "#A0A5A9",
    "metropolitan": "#9B0056",
    "northern": "#000000",
    "piccadilly": "#003688",
    "victoria": "#0098D4",
    "waterloo-city": "#95CDBA",
}

LINE_CODES = {
    "bakerloo": "BAK",
    "central": "CEN",
    "circle": "CIR",
    "district": "DIS",
    "hammersmith-city": "HAC",
    "jubilee": "JUB",
    "metropolitan": "MET",
    "northern": "NOR",
    "piccadilly": "PIC",
    "victoria": "VIC",
    "waterloo-city": "WAC",
}


def english_input_target(name: str) -> str:
    """Return the case/spacing/punctuation-free English typing target."""

    decomposed = unicodedata.normalize("NFKD", name)
    return "".join(
        character.lower()
        for character in decomposed
        if character.isascii() and character.isalnum()
    )


def station_display_name(name: str) -> str:
    """Remove TfL's mode suffix while retaining disambiguating qualifiers."""

    return re.sub(
        r"\s+Underground Station$",
        "",
        re.sub(r"\s+", " ", name).strip(),
        flags=re.IGNORECASE,
    )


def slugify(value: str) -> str:
    words = re.findall(r"[a-z0-9]+", unicodedata.normalize("NFKD", value).lower())
    return "-".join(words)


def route_id(line_id: str, route: dict, duplicate_endpoints: set[tuple[str, str]]) -> str:
    ids = route["naptanIds"]
    endpoints = (ids[0], ids[-1])
    first = slugify(station_display_name(route["_stations"][0]["name"]))
    last = slugify(station_display_name(route["_stations"][-1]["name"]))
    identifier = f"{line_id}-{first}-{last}"
    if endpoints in duplicate_endpoints:
        route_name = html.unescape(route.get("name") or "")
        via_match = re.search(r"\bvia\s+(.+?)\s*$", route_name, flags=re.IGNORECASE)
        if via_match:
            identifier += f"-via-{slugify(via_match.group(1))}"
        else:
            digest = hashlib.sha1("\0".join(ids).encode()).hexdigest()[:7]
            identifier += f"-{digest}"
    return identifier


def request_url(path: str) -> str:
    url = f"{os.environ.get('TFL_API_BASE', TFL_API_BASE).rstrip('/')}{path}"
    app_key = os.environ.get("TFL_APP_KEY")
    if app_key:
        separator = "&" if "?" in url else "?"
        url = f"{url}{separator}{urllib.parse.urlencode({'app_key': app_key})}"
    return url


def fetch_json(url: str, attempts: int = 4) -> dict | list:
    last_error: Exception | None = None
    for attempt in range(attempts):
        try:
            request = urllib.request.Request(
                url,
                headers={
                    "Accept": "application/json",
                    "User-Agent": "subway-typing-tfl-generator/1.0",
                },
            )
            with urllib.request.urlopen(request, timeout=45) as response:
                return json.loads(response.read())
        except Exception as error:
            last_error = error
            if attempt + 1 < attempts:
                time.sleep(1 + attempt)
    raise RuntimeError(f"TfL request failed after {attempts} attempts: {url}") from last_error


def load_payload(cache_name: str, path: str, refresh: bool) -> dict | list:
    cache_path = CACHE_DIR / cache_name
    if cache_path.exists() and not refresh:
        return json.loads(cache_path.read_text(encoding="utf-8"))
    payload = fetch_json(request_url(path))
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    return payload


def project_stations(stations: dict[str, dict]) -> dict[str, tuple[float, float]]:
    latitudes = [station["lat"] for station in stations.values()]
    longitudes = [station["lon"] for station in stations.values()]
    average_latitude = sum(latitudes) / len(latitudes)
    longitude_scale = math.cos(math.radians(average_latitude)) or 1.0
    raw_width = max((max(longitudes) - min(longitudes)) * longitude_scale, 1e-9)
    raw_height = max(max(latitudes) - min(latitudes), 1e-9)
    canvas_width, canvas_height = 14400.0, 9000.0
    padding_x, padding_y = 600.0, 500.0
    scale = min(
        (canvas_width - 2 * padding_x) / raw_width,
        (canvas_height - 2 * padding_y) / raw_height,
    )
    used_width = raw_width * scale
    used_height = raw_height * scale
    offset_x = (canvas_width - used_width) / 2
    offset_y = (canvas_height - used_height) / 2

    return {
        station_id: (
            round(
                offset_x
                + (station["lon"] - min(longitudes)) * longitude_scale * scale,
                1,
            ),
            round(offset_y + (max(latitudes) - station["lat"]) * scale, 1),
        )
        for station_id, station in stations.items()
    }


def collect_stations(sequence_payloads: dict[str, dict]) -> dict[str, dict]:
    stations: dict[str, dict] = {}
    for payload in sequence_payloads.values():
        for sequence in payload.get("stopPointSequences", []):
            for station in sequence.get("stopPoint", []):
                station_id = station.get("id")
                if (
                    station_id
                    and isinstance(station.get("name"), str)
                    and isinstance(station.get("lat"), (int, float))
                    and isinstance(station.get("lon"), (int, float))
                ):
                    stations[station_id] = station
    return stations


def build_city_data(line_payload: list[dict], sequence_payloads: dict[str, dict]) -> dict:
    available_lines = {
        line["id"]: line
        for line in line_payload
        if line.get("id") in LINE_COLORS
    }
    if set(available_lines) != set(LINE_COLORS):
        missing = sorted(set(LINE_COLORS) - set(available_lines))
        raise ValueError(f"TfL response is missing Underground lines: {', '.join(missing)}")

    stations = collect_stations(sequence_payloads)
    coordinates = project_stations(stations)
    playable_lines = []
    station_official_lines: dict[str, set[str]] = defaultdict(set)

    for line_id in LINE_COLORS:
        line = available_lines[line_id]
        routes = [
            route
            for route in sequence_payloads[line_id].get("orderedLineRoutes", [])
            if route.get("serviceType") == "Regular" and len(route.get("naptanIds", [])) >= 2
        ]
        if not routes:
            raise ValueError(f"TfL returned no regular ordered routes for {line_id}")

        endpoint_counts: dict[tuple[str, str], int] = defaultdict(int)
        for route in routes:
            ids = route["naptanIds"]
            endpoint_counts[(ids[0], ids[-1])] += 1
        duplicate_endpoints = {
            endpoints for endpoints, count in endpoint_counts.items() if count > 1
        }

        for route_index, route in enumerate(routes, start=1):
            missing_ids = [
                station_id
                for station_id in route["naptanIds"]
                if station_id not in stations
            ]
            if missing_ids:
                raise ValueError(
                    f"{line_id} route references unknown stations: {', '.join(missing_ids)}"
                )
            route["_stations"] = [stations[station_id] for station_id in route["naptanIds"]]
            station_records = []
            for station_id, station in zip(route["naptanIds"], route["_stations"]):
                name = station_display_name(station["name"])
                x, y = coordinates[station_id]
                station_records.append(
                    {
                        "name": name,
                        "pinyin": english_input_target(name),
                        "fullPinyin": name,
                        "x": x,
                        "y": y,
                    }
                )
                station_official_lines[name].update(
                    item["name"]
                    for item in station.get("lines", [])
                    if item.get("id") in LINE_COLORS and item.get("name")
                )

            route_name = re.sub(
                r"\s+",
                " ",
                html.unescape(route.get("name") or "").replace("↔", " ↔ "),
            ).strip()
            via_match = re.search(
                r"\bvia\s+(.+?)\s*$",
                route_name,
                flags=re.IGNORECASE,
            )
            display_name = line["name"]
            if len(routes) > 1 and via_match:
                display_name = f"{line['name']} · via {via_match.group(1)}"
            short_name = LINE_CODES[line_id]
            if len(routes) > 1:
                short_name += str(route_index)
            playable_lines.append(
                {
                    "id": line_id
                    if len(routes) == 1
                    else route_id(line_id, route, duplicate_endpoints),
                    "shortName": short_name,
                    "sourceLineId": line_id,
                    "name": display_name,
                    "nameEn": line["name"],
                    "color": LINE_COLORS[line_id],
                    "stations": station_records,
                }
            )

    transfers = [
        {"station": station, "lines": sorted(lines)}
        for station, lines in sorted(station_official_lines.items())
        if len(lines) > 1
    ]
    result = {
        "city": "伦敦",
        "cityPinyin": "london",
        "lines": playable_lines,
        "transfers": transfers,
    }
    validate_city_data(result)
    return result


def validate_city_data(city_data: dict) -> None:
    lines = city_data["lines"]
    line_ids = [line["id"] for line in lines]
    if len(lines) < len(LINE_COLORS):
        raise ValueError("playable route count is smaller than the official line count")
    if len(line_ids) != len(set(line_ids)):
        raise ValueError("playable route IDs are not unique")
    if any(not station["pinyin"] for line in lines for station in line["stations"]):
        raise ValueError("one or more stations have an empty English input target")
    if any(
        not (0 <= station["x"] <= 14400 and 0 <= station["y"] <= 9000)
        for line in lines
        for station in line["stations"]
    ):
        raise ValueError("one or more projected stations are outside the runtime canvas")


def generate(refresh: bool = False, output_path: Path = OUT_PATH) -> dict:
    line_payload = load_payload("tube-lines.json", "/Line/Mode/tube", refresh)
    if not isinstance(line_payload, list):
        raise ValueError("TfL /Line/Mode/tube did not return a list")
    sequence_payloads = {
        line_id: load_payload(
            f"{line_id}-inbound.json",
            f"/Line/{line_id}/Route/Sequence/inbound"
            "?serviceTypes=Regular&excludeCrowding=true",
            refresh,
        )
        for line_id in LINE_COLORS
    }
    city_data = build_city_data(line_payload, sequence_payloads)
    output_path.write_text(
        json.dumps(city_data, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    station_count = len(
        {
            station["name"]
            for line in city_data["lines"]
            for station in line["stations"]
        }
    )
    print(
        f"Wrote {output_path}: {len(LINE_COLORS)} official lines, "
        f"{len(city_data['lines'])} playable routes, {station_count} stations"
    )
    return city_data


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--refresh",
        action="store_true",
        help="Ignore cached TfL responses and fetch current data",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=OUT_PATH,
        help="Output JSON path",
    )
    args = parser.parse_args(argv)
    generate(args.refresh, args.output)


if __name__ == "__main__":
    main()
