#!/usr/bin/env python3
"""Build city metro JSON from static station lists + zh.wikipedia coordinates."""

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

from city_lines_raw import CITIES

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "src" / "data"
CACHE_PATH = ROOT / "data" / "wiki-coords-cache.json"

MAP_W, MAP_H = 14400.0, 9000.0
PAD = 0.05


def get_pinyin_pair(name: str) -> tuple[str, str]:
    base = re.sub(r"[（(].*?[）)]", "", name).strip() or name
    base = base.replace("·", "")
    py_list = pinyin(base, style=Style.NORMAL, errors="ignore")
    syllables = [p[0] for p in py_list if p and p[0]]
    if not syllables:
        return "station", "station"
    return "".join(syllables), " ".join(syllables)


def load_cache() -> dict:
    if CACHE_PATH.exists():
        return json.loads(CACHE_PATH.read_text(encoding="utf-8"))
    return {}


def save_cache(cache: dict) -> None:
    CACHE_PATH.write_text(json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8")


def wiki_titles_for(station: str, city: str) -> list[str]:
    """Candidate Wikipedia page titles for a metro station."""
    cands = []
    if station.endswith("站"):
        cands.append(station)
        cands.append(f"{station} (地铁)")
    else:
        cands.append(f"{station}站")
        cands.append(f"{city}地铁{station}站")
        cands.append(f"{station}站 (地铁)")
        cands.append(station)
    # special
    if "·" in station:
        cands.append(f"{station}站")
        cands.append(station.replace("·", "") + "站")
    return cands


def fetch_wiki_coords_batch(titles: list[str]) -> dict[str, tuple[float, float]]:
    """titles -> {title: (lat, lon)} for those with coordinates."""
    if not titles:
        return {}
    # Wikipedia allows 50 titles
    params = {
        "action": "query",
        "prop": "coordinates",
        "titles": "|".join(titles),
        "colimit": "50",
        "format": "json",
    }
    url = "https://zh.wikipedia.org/w/api.php?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "subway-typing/1.0 (metro typing game)"})
    with urllib.request.urlopen(req, timeout=40) as resp:
        data = json.loads(resp.read())
    out = {}
    pages = (data.get("query") or {}).get("pages") or {}
    for page in pages.values():
        title = page.get("title")
        coords = page.get("coordinates")
        if not title or not coords:
            continue
        c0 = coords[0]
        out[title] = (float(c0["lat"]), float(c0["lon"]))
    return out


def resolve_stations(stations: list[str], city: str, cache: dict) -> dict[str, tuple[float, float]]:
    """Map station display name -> (lat, lon)."""
    result: dict[str, tuple[float, float]] = {}
    pending: list[str] = []

    for st in stations:
        key = f"{city}:{st}"
        if key in cache:
            result[st] = tuple(cache[key])  # type: ignore
        else:
            pending.append(st)

    print(f"  cache hit {len(result)} / need resolve {len(pending)}")

    # Try primary title first in batches of 40
    def try_titles(st_list: list[str], title_fn) -> None:
        nonlocal pending
        still = []
        batch_titles = []
        title_to_st: dict[str, str] = {}
        for st in st_list:
            t = title_fn(st)
            batch_titles.append(t)
            title_to_st[t] = st
            # also track without pipe issues
        # chunk
        for i in range(0, len(batch_titles), 40):
            chunk = batch_titles[i : i + 40]
            try:
                found = fetch_wiki_coords_batch(chunk)
            except Exception as e:
                print(f"  wiki batch error: {e}")
                time.sleep(1)
                found = {}
            for title, ll in found.items():
                st = title_to_st.get(title)
                if st and st not in result:
                    result[st] = ll
                    cache[f"{city}:{st}"] = list(ll)
            time.sleep(0.35)
        for st in st_list:
            if st not in result:
                still.append(st)
        pending = still

    # pass 1: {name}站
    try_titles(pending, lambda s: s if s.endswith("站") else f"{s}站")
    print(f"  after pass1 remaining {len(pending)}")

    # pass 2: city+地铁+站
    try_titles(pending, lambda s: f"{city}地铁{s if s.endswith('站') else s + '站'}")
    print(f"  after pass2 remaining {len(pending)}")

    # pass 3: individual multi-candidates (slower)
    still2 = []
    for st in pending:
        got = False
        for t in wiki_titles_for(st, city):
            try:
                found = fetch_wiki_coords_batch([t])
            except Exception:
                found = {}
            if found:
                ll = next(iter(found.values()))
                result[st] = ll
                cache[f"{city}:{st}"] = list(ll)
                got = True
                break
            time.sleep(0.25)
        if not got:
            still2.append(st)
        time.sleep(0.15)
    pending = still2
    print(f"  unresolved {len(pending)}: {pending[:12]}{'...' if len(pending)>12 else ''}")
    return result


def project_coords(name_ll: dict[str, tuple[float, float]]) -> dict[str, tuple[float, float]]:
    if not name_ll:
        return {}
    lats = [v[0] for v in name_ll.values()]
    lons = [v[1] for v in name_ll.values()]
    min_lat, max_lat = min(lats), max(lats)
    min_lon, max_lon = min(lons), max(lons)
    mid_lat = (min_lat + max_lat) / 2
    cos_lat = math.cos(math.radians(mid_lat)) or 1.0
    raw = {}
    for name, (lat, lon) in name_ll.items():
        x = (lon - min_lon) * cos_lat
        y = max_lat - lat
        raw[name] = (x, y)
    xs = [p[0] for p in raw.values()]
    ys = [p[1] for p in raw.values()]
    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    w = max(max_x - min_x, 1e-9)
    h = max(max_y - min_y, 1e-9)
    usable_w = MAP_W * (1 - 2 * PAD)
    usable_h = MAP_H * (1 - 2 * PAD)
    scale = min(usable_w / w, usable_h / h)
    ox = (MAP_W - w * scale) / 2
    oy = (MAP_H - h * scale) / 2
    return {
        n: (round(ox + (x - min_x) * scale, 1), round(oy + (y - min_y) * scale, 1))
        for n, (x, y) in raw.items()
    }


def interpolate_missing(
    lines: dict,
    name_xy: dict[str, tuple[float, float]],
    name_ll: dict[str, tuple[float, float]],
) -> dict[str, tuple[float, float]]:
    """Fill missing station coords by linear interpolation along each line."""
    xy = dict(name_xy)
    for lid, info in lines.items():
        sts = info["stations"]
        # remove consecutive duplicates for layout
        clean = []
        for s in sts:
            if not clean or clean[-1] != s:
                clean.append(s)
        known_idx = [i for i, s in enumerate(clean) if s in xy]
        if not known_idx:
            # place on a horizontal fallback strip
            for i, s in enumerate(clean):
                if s not in xy:
                    xy[s] = (500 + i * 80, 4500 + (hash(lid) % 20) * 100)
            continue
        for i, s in enumerate(clean):
            if s in xy:
                continue
            # find neighbors
            prev = next((j for j in range(i - 1, -1, -1) if clean[j] in xy), None)
            nxt = next((j for j in range(i + 1, len(clean)) if clean[j] in xy), None)
            if prev is not None and nxt is not None:
                t = (i - prev) / (nxt - prev)
                x0, y0 = xy[clean[prev]]
                x1, y1 = xy[clean[nxt]]
                xy[s] = (round(x0 + (x1 - x0) * t, 1), round(y0 + (y1 - y0) * t, 1))
            elif prev is not None:
                x0, y0 = xy[clean[prev]]
                xy[s] = (round(x0 + 60, 1), round(y0 + 20, 1))
            elif nxt is not None:
                x1, y1 = xy[clean[nxt]]
                xy[s] = (round(x1 - 60, 1), round(y1 - 20, 1))
            else:
                xy[s] = (7200.0, 4500.0)
    return xy


def dedupe_loop_stations(stations: list[str]) -> list[str]:
    """For loop lines (首尾同名), keep closing station once at end only if ring."""
    if len(stations) >= 2 and stations[0] == stations[-1]:
        return stations  # keep ring close for drawing? Actually metro data usually lists once
        # For typing, duplicate end is bad. Drop last if same as first.
        return stations[:-1]
    # also collapse consecutive dups
    out = []
    for s in stations:
        if not out or out[-1] != s:
            out.append(s)
    return out


def build_city(city_key: str, cache: dict) -> dict:
    raw = CITIES[city_key]
    city = raw["city"]
    all_names = []
    for info in raw["lines"].values():
        all_names.extend(info["stations"])
    unique = sorted(set(all_names))
    print(f"=== {city} unique stations {len(unique)} ===")

    name_ll = resolve_stations(unique, city, cache)
    save_cache(cache)
    name_xy = project_coords(name_ll)
    name_xy = interpolate_missing(raw["lines"], name_xy, name_ll)

    lines_out = []
    station_lines: dict[str, list[str]] = defaultdict(list)

    for lid, info in raw["lines"].items():
        sts = dedupe_loop_stations(info["stations"])
        stations = []
        for nm in sts:
            x, y = name_xy.get(nm, (7200.0, 4500.0))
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
            if lid not in station_lines[nm]:
                station_lines[nm].append(lid)
        lines_out.append(
            {
                "id": lid,
                "name": info["name"],
                "nameEn": info["nameEn"],
                "color": info["color"],
                "stations": stations,
            }
        )

    def sort_key(l):
        m = re.match(r"^(\d+)", l["id"])
        if m:
            return (0, int(m.group(1)), l["id"])
        return (1, 0, l["id"])

    lines_out.sort(key=sort_key)

    transfers = []
    for st, lids in sorted(station_lines.items()):
        if len(lids) > 1:
            transfers.append({"station": st, "lines": lids})

    # stats
    with_real = sum(1 for n in unique if f"{city}:{n}" in cache or n in name_ll)
    print(f"  lines={len(lines_out)} transfers={len(transfers)} wiki_coords≈{len(name_ll)}")

    return {
        "city": raw["city"],
        "cityPinyin": raw["cityPinyin"],
        "lines": lines_out,
        "transfers": transfers,
    }


def main():
    import sys

    cache = load_cache()
    cities = sys.argv[1:] or list(CITIES.keys())
    for ck in cities:
        data = build_city(ck, cache)
        out = OUT_DIR / f"{ck}-metro.json"
        out.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        n = len({s["name"] for l in data["lines"] for s in l["stations"]})
        print(f"  wrote {out.name} unique={n}")
    save_cache(cache)


if __name__ == "__main__":
    main()
