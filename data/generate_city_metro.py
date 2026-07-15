#!/usr/bin/env python3
"""
Generate beijing / shanghai / guangzhou metro JSON from OpenStreetMap Overpass.

Output: src/data/{city}-metro.json
  - stations with pinyin + projected x/y in [0,14400]×[0,9000]
  - line colors (best-effort from OSM colour tags or palette fallback)
"""

from __future__ import annotations

import json
import math
import re
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

from pypinyin import Style, pinyin

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "src" / "data"

# Approximate admin bboxes (south, west, north, east) for Overpass
CITY_BBOX = {
    "beijing": (39.4, 115.7, 41.1, 117.6),
    "shanghai": (30.7, 120.85, 31.55, 122.05),
    "guangzhou": (22.75, 112.9, 23.6, 113.8),
}

CITY_META = {
    "beijing": {"city": "北京", "cityPinyin": "beijing", "area_name": "北京市"},
    "shanghai": {"city": "上海", "cityPinyin": "shanghai", "area_name": "上海市"},
    "guangzhou": {"city": "广州", "cityPinyin": "guangzhou", "area_name": "广州市"},
}

# Prefer known line colours when OSM missing
LINE_COLORS = {
    # Beijing
    "1": "#A4343A",
    "2": "#004B87",
    "4": "#008C95",
    "5": "#AA0061",
    "6": "#B58500",
    "7": "#FFC56E",
    "8": "#009B6B",
    "9": "#97D700",
    "10": "#0092BC",
    "13": "#F9E700",
    "14": "#CA9A8E",
    "15": "#653279",
    "16": "#6BA539",
    "17": "#00A9A5",
    "19": "#D6A461",
    "batong": "#A4343A",
    "capital": "#A192B2",
    "daxing": "#008C95",
    "fangshan": "#D86018",
    "changping": "#D986BA",
    "yizhuang": "#D1006C",
    "s1": "#A45A2A",
    "yanfang": "#D86018",
    # Shanghai
    "sh1": "#E4002B",
    "sh2": "#8CC220",
    "sh3": "#FCD600",
    "sh4": "#5A2B8D",
    "sh5": "#A87B2D",
    "sh6": "#D9027D",
    "sh7": "#F6A600",
    "sh8": "#0094D8",
    "sh9": "#87CAED",
    "sh10": "#C6AFD4",
    "sh11": "#871C2B",
    "sh12": "#007A33",
    "sh13": "#E999C5",
    "sh14": "#616020",
    "sh15": "#BCA886",
    "sh16": "#98D1C0",
    "sh17": "#F08B63",
    "sh18": "#D6A461",
    # Guangzhou
    "gz1": "#F3D03E",
    "gz2": "#00629B",
    "gz3": "#ECA154",
    "gz4": "#00843D",
    "gz5": "#C5003E",
    "gz6": "#80225F",
    "gz7": "#97D700",
    "gz8": "#008C95",
    "gz9": "#71CC98",
    "gz11": "#6E6B4C",
    "gz13": "#8E8C13",
    "gz14": "#81312F",
    "gz18": "#0047BB",
    "gz21": "#201747",
    "gf": "#C4D600",
    "apm": "#00B5E2",
}

PALETTE = [
    "#E74C3C",
    "#3498DB",
    "#2ECC71",
    "#9B59B6",
    "#F39C12",
    "#1ABC9C",
    "#E67E22",
    "#2980B9",
    "#8E44AD",
    "#16A085",
    "#C0392B",
    "#27AE60",
    "#D35400",
    "#7F8C8D",
    "#2C3E50",
    "#F1C40F",
]

MAP_W, MAP_H = 14400.0, 9000.0
PAD = 0.04


def get_pinyin_pair(name: str) -> tuple[str, str]:
    # strip parenthetical suffixes for pinyin of display name base
    base = re.sub(r"[（(].*?[）)]", "", name).strip() or name
    py_list = pinyin(base, style=Style.NORMAL, errors="ignore")
    syllables = [p[0] for p in py_list if p and p[0]]
    if not syllables:
        return "station", "station"
    full = " ".join(syllables)
    condensed = "".join(syllables)
    return condensed, full


def overpass(query: str) -> dict:
    endpoints = [
        "https://overpass-api.de/api/interpreter",
        "https://overpass.kumi.systems/api/interpreter",
    ]
    data = urllib.parse.urlencode({"data": query}).encode()
    last_err = None
    for url in endpoints:
        try:
            req = urllib.request.Request(
                url,
                data=data,
                headers={"User-Agent": "subway-typing-metro-gen/1.0"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=180) as resp:
                return json.loads(resp.read())
        except Exception as e:
            last_err = e
            print(f"  overpass fail {url}: {e}")
            time.sleep(2)
    raise RuntimeError(f"Overpass failed: {last_err}")


def fetch_routes(city_key: str) -> list[dict]:
    s, w, n, e = CITY_BBOX[city_key]
    # subway + light_rail routes with stations in bbox
    q = f"""
    [out:json][timeout:150];
    (
      relation["route"="subway"]({s},{w},{n},{e});
      relation["route"="light_rail"]({s},{w},{n},{e});
    );
    out body;
    >;
    out skel qt;
    """
    print(f"  querying Overpass for {city_key}...")
    return overpass(q)["elements"]


def parse_elements(elements: list[dict]):
    nodes = {}
    ways = {}
    rels = []
    for el in elements:
        t = el["type"]
        if t == "node":
            nodes[el["id"]] = el
        elif t == "way":
            ways[el["id"]] = el
        elif t == "relation":
            tags = el.get("tags") or {}
            if tags.get("route") in ("subway", "light_rail"):
                rels.append(el)
    return nodes, ways, rels


def station_name(tags: dict) -> str | None:
    for k in ("name:zh", "name:zh-Hans", "name", "name:en"):
        v = tags.get(k)
        if v and re.search(r"[\u4e00-\u9fff]", v):
            # drop platform suffixes
            v = re.sub(r"\s+", "", v)
            v = re.sub(r"(站台|站$)", lambda m: "" if m.group(0) == "站台" else m.group(0), v)
            if v.endswith("站") and len(v) > 2:
                # keep 站 for 火车站 etc.; strip generic 站 for metro?
                # Keep as-is for Chinese metro names (usually without 站)
                pass
            return v
    return None


def normalize_line_name(tags: dict) -> tuple[str, str, str]:
    """Return (id_hint, display_name, name_en)."""
    ref = (tags.get("ref") or "").strip()
    name = tags.get("name:zh") or tags.get("name") or tags.get("name:en") or ref or "线路"
    name_en = tags.get("name:en") or tags.get("ref") or name
    # clean
    name = re.sub(r"\s+", "", name)
    # prefer short Chinese line name
    m = re.search(r"(\d+)号线", name)
    if m:
        return m.group(1), f"{m.group(1)}号线", f"Line {m.group(1)}"
    m = re.search(r"Line\s*(\d+)", name_en, re.I)
    if m:
        return m.group(1), f"{m.group(1)}号线", f"Line {m.group(1)}"
    if ref and re.match(r"^\d+[A-Za-z]?$", ref):
        return ref.lower(), f"{ref}号线" if ref.isdigit() else ref, f"Line {ref}"
    # named lines
    short = name
    for prefix in ("北京地铁", "上海地铁", "广州地铁", "地铁", "轨道交通"):
        short = short.replace(prefix, "")
    short = short or name
    id_hint = re.sub(r"[^0-9a-zA-Z\u4e00-\u9fff]", "", short).lower() or "line"
    return id_hint[:24], short, name_en


def extract_station_sequence(rel: dict, nodes: dict, ways: dict) -> list[tuple[str, float, float]]:
    """Ordered list of (name, lat, lon) from relation members with role stop/platform."""
    seq = []
    seen = set()
    for mem in rel.get("members") or []:
        role = (mem.get("role") or "").lower()
        if role not in ("stop", "station", "platform", ""):
            # still allow empty role nodes if railway=station later
            if mem.get("type") != "node":
                continue
        if mem.get("type") != "node":
            continue
        node = nodes.get(mem["ref"])
        if not node:
            continue
        tags = node.get("tags") or {}
        # filter non-stations if role empty
        if role == "" and not (
            tags.get("railway") in ("station", "halt", "stop")
            or tags.get("station") == "subway"
            or tags.get("public_transport") in ("station", "stop_position")
        ):
            continue
        if role == "platform" and tags.get("public_transport") == "platform":
            # prefer stop over platform; skip pure platforms if we already have stops
            pass
        nm = station_name(tags)
        if not nm:
            continue
        # normalize: remove trailing 站 for consistency with SZ data style? SZ uses 机场东 without 站
        if nm.endswith("站") and not nm.endswith(("火车站", "汽车站", "客运站", "南站", "北站", "东站", "西站")):
            # 北京南站 keep; 西直门站 → 西直门
            if len(nm) > 2 and nm not in ("火车站",):
                # only strip bare X站 where X is short station name
                base = nm[:-1]
                if not base.endswith(("南", "北", "东", "西")) or len(base) >= 3:
                    # Keep 北京南站 etc.: if ends with 南站/北站 keep full
                    if nm.endswith(("南站", "北站", "东站", "西站")) and len(nm) >= 4:
                        pass
                    else:
                        nm = base
        lat, lon = node.get("lat"), node.get("lon")
        if lat is None or lon is None:
            continue
        key = nm
        if key in seen:
            continue
        # platforms often duplicate stops — dedupe by name keeping first (route order)
        seen.add(key)
        seq.append((nm, float(lat), float(lon)))
    return seq


def project_coords(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """lat/lon → map x/y with equirectangular, y flipped, fit to MAP_W×MAP_H with pad."""
    if not points:
        return []
    lats = [p[0] for p in points]
    lons = [p[1] for p in points]
    min_lat, max_lat = min(lats), max(lats)
    min_lon, max_lon = min(lons), max(lons)
    mid_lat = (min_lat + max_lat) / 2
    cos_lat = math.cos(math.radians(mid_lat)) or 1.0
    # raw projection
    raw = []
    for lat, lon in points:
        x = (lon - min_lon) * cos_lat
        y = max_lat - lat  # north up → smaller y
        raw.append((x, y))
    xs = [p[0] for p in raw]
    ys = [p[1] for p in raw]
    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    w = max(max_x - min_x, 1e-9)
    h = max(max_y - min_y, 1e-9)
    # fit with padding
    usable_w = MAP_W * (1 - 2 * PAD)
    usable_h = MAP_H * (1 - 2 * PAD)
    scale = min(usable_w / w, usable_h / h)
    ox = (MAP_W - w * scale) / 2
    oy = (MAP_H - h * scale) / 2
    return [(round(ox + (x - min_x) * scale, 1), round(oy + (y - min_y) * scale, 1)) for x, y in raw]


def color_for_line(tags: dict, id_hint: str, idx: int) -> str:
    c = tags.get("colour") or tags.get("color") or ""
    if c:
        if not c.startswith("#"):
            # named colours skip
            if re.match(r"^#[0-9A-Fa-f]{3,8}$", "#" + c):
                c = "#" + c
        if re.match(r"^#[0-9A-Fa-f]{3,8}$", c):
            return c.upper() if len(c) <= 7 else c[:7].upper()
    # try known
    for k, v in LINE_COLORS.items():
        if k == id_hint or k.endswith(id_hint) or id_hint in k:
            return v
    return PALETTE[idx % len(PALETTE)]


def merge_directions(sequences: list[list[tuple[str, float, float]]]) -> list[tuple[str, float, float]]:
    """Pick longest stop sequence among variants (forward/backward/branches)."""
    if not sequences:
        return []
    sequences = [s for s in sequences if len(s) >= 2]
    if not sequences:
        return []
    # reverse-normalize: start from the end that has lexicographically smaller first station
    # Prefer longest unique coverage
    best = max(sequences, key=len)
    return best


def build_city(city_key: str) -> dict:
    meta = CITY_META[city_key]
    elements = fetch_routes(city_key)
    nodes, ways, rels = parse_elements(elements)
    print(f"  nodes={len(nodes)} ways={len(ways)} routes={len(rels)}")

    # group relations by line id_hint
    groups: dict[str, list[dict]] = defaultdict(list)
    meta_by_id: dict[str, dict] = {}
    for rel in rels:
        tags = rel.get("tags") or {}
        # skip bus etc.
        if tags.get("route") not in ("subway", "light_rail"):
            continue
        # skip construction
        if tags.get("construction") or tags.get("proposed"):
            continue
        id_hint, display, name_en = normalize_line_name(tags)
        # filter out non-main city if name clearly other city
        nm = tags.get("name") or ""
        if city_key == "beijing" and any(x in nm for x in ("天津", "雄安")):
            continue
        if city_key == "shanghai" and any(x in nm for x in ("苏州", "昆山", "无锡")):
            # allow 11 花桥 section — keep Shanghai Metro
            if "苏州地铁" in nm or "昆山" in nm and "上海" not in nm:
                continue
        if city_key == "guangzhou" and any(x in nm for x in ("佛山地铁", "深圳")):
            if "广佛" not in nm and "佛山" in nm and "广州" not in nm:
                continue
        groups[id_hint].append(rel)
        meta_by_id[id_hint] = {
            "name": display,
            "nameEn": name_en,
            "tags": tags,
        }

    lines_out = []
    all_xy_points: list[tuple[float, float]] = []
    station_coords_ll: dict[str, tuple[float, float]] = {}
    station_lines: dict[str, list[str]] = defaultdict(list)

    # First pass: gather sequences + latlon
    prepared = []
    for idx, (id_hint, rel_list) in enumerate(sorted(groups.items(), key=lambda x: x[0])):
        seqs = []
        for rel in rel_list:
            seq = extract_station_sequence(rel, nodes, ways)
            if len(seq) >= 2:
                seqs.append(seq)
        best = merge_directions(seqs)
        if len(best) < 2:
            continue
        info = meta_by_id[id_hint]
        color = color_for_line(info["tags"], id_hint, idx)
        prepared.append((id_hint, info, color, best))
        for nm, lat, lon in best:
            # average if duplicate
            if nm in station_coords_ll:
                plat, plon = station_coords_ll[nm]
                station_coords_ll[nm] = ((plat + lat) / 2, (plon + lon) / 2)
            else:
                station_coords_ll[nm] = (lat, lon)

    # Project all station coords together for consistent city map
    names_sorted = list(station_coords_ll.keys())
    ll_list = [station_coords_ll[n] for n in names_sorted]
    xy_list = project_coords(ll_list)
    name_to_xy = {n: xy for n, xy in zip(names_sorted, xy_list)}

    for id_hint, info, color, best in prepared:
        stations = []
        for nm, lat, lon in best:
            x, y = name_to_xy.get(nm, (0.0, 0.0))
            condensed, full_py = get_pinyin_pair(nm)
            stations.append(
                {
                    "name": nm,
                    "pinyin": condensed,
                    "fullPinyin": full_py,
                    "x": x,
                    "y": y,
                }
            )
            if id_hint not in station_lines[nm]:
                station_lines[nm].append(id_hint)

        lines_out.append(
            {
                "id": id_hint,
                "name": info["name"],
                "nameEn": info["nameEn"],
                "color": color,
                "stations": stations,
            }
        )

    # sort lines: numeric first
    def line_sort_key(l):
        m = re.match(r"^(\d+)", l["id"])
        if m:
            return (0, int(m.group(1)), l["id"])
        return (1, 0, l["id"])

    lines_out.sort(key=line_sort_key)

    transfers = []
    for st, lids in sorted(station_lines.items()):
        uniq = []
        for x in lids:
            if x not in uniq:
                uniq.append(x)
        if len(uniq) > 1:
            transfers.append({"station": st, "lines": uniq})

    result = {
        "city": meta["city"],
        "cityPinyin": meta["cityPinyin"],
        "lines": lines_out,
        "transfers": transfers,
    }
    return result


def main():
    import sys

    cities = sys.argv[1:] or ["beijing", "shanghai", "guangzhou"]
    for city in cities:
        print(f"=== {city} ===")
        data = build_city(city)
        out = OUT_DIR / f"{city}-metro.json"
        out.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        n_st = len({s["name"] for l in data["lines"] for s in l["stations"]})
        print(
            f"  wrote {out} lines={len(data['lines'])} unique_stations={n_st} transfers={len(data['transfers'])}"
        )
        for l in data["lines"][:8]:
            print(f"    {l['id']} {l['name']} ({len(l['stations'])} st)")
        if len(data["lines"]) > 8:
            print(f"    ... +{len(data['lines'])-8} more")


if __name__ == "__main__":
    main()
