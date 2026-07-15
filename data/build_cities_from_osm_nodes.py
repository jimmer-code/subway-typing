#!/usr/bin/env python3
"""Match static line lists to OSM station nodes → city metro JSON."""

from __future__ import annotations

import json
import math
import re
from collections import defaultdict
from pathlib import Path

from pypinyin import Style, pinyin

from city_lines_raw import CITIES

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "src" / "data"
MAP_W, MAP_H = 14400.0, 9000.0
PAD = 0.05

NODE_FILES = {
    "beijing": Path("/tmp/beijing-nodes.json"),
    "shanghai": Path("/tmp/shanghai-nodes.json"),
    "guangzhou": Path("/tmp/guangzhou-nodes.json"),
}


def get_pinyin_pair(name: str) -> tuple[str, str]:
    base = re.sub(r"[（(].*?[）)]", "", name).strip() or name
    base = base.replace("·", "")
    py_list = pinyin(base, style=Style.NORMAL, errors="ignore")
    syllables = [p[0] for p in py_list if p and p[0]]
    if not syllables:
        return "station", "station"
    return "".join(syllables), " ".join(syllables)


def normalize_name(n: str) -> str:
    n = re.sub(r"\s+", "", n or "")
    n = n.replace("站", "") if n.endswith("站") and not n.endswith(
        ("南站", "北站", "东站", "西站", "火车站")
    ) else n
    # if ends with bare 站 of short name
    if n.endswith("站") and len(n) <= 4 and not n.endswith(("南站", "北站", "东站", "西站")):
        n = n[:-1]
    n = n.replace("·", "")
    return n


def load_osm_index(path: Path) -> dict[str, list[tuple[float, float]]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    idx: dict[str, list[tuple[float, float]]] = defaultdict(list)
    for el in data.get("elements", []):
        tags = el.get("tags") or {}
        lat, lon = el.get("lat"), el.get("lon")
        if lat is None or lon is None:
            continue
        for key in ("name", "name:zh", "name:zh-Hans", "alt_name", "official_name"):
            raw = tags.get(key)
            if not raw:
                continue
            for part in re.split(r"[;/；、]", raw):
                part = part.strip()
                if not part:
                    continue
                idx[part].append((float(lat), float(lon)))
                idx[normalize_name(part)].append((float(lat), float(lon)))
    # average duplicates
    out: dict[str, tuple[float, float]] = {}
    for k, pts in idx.items():
        la = sum(p[0] for p in pts) / len(pts)
        lo = sum(p[1] for p in pts) / len(pts)
        out[k] = (la, lo)
    return out  # type: ignore


def project(name_ll: dict[str, tuple[float, float]]) -> dict[str, tuple[float, float]]:
    if not name_ll:
        return {}
    lats = [v[0] for v in name_ll.values()]
    lons = [v[1] for v in name_ll.values()]
    min_lat, max_lat = min(lats), max(lats)
    min_lon, max_lon = min(lons), max(lons)
    mid = (min_lat + max_lat) / 2
    cos_lat = math.cos(math.radians(mid)) or 1.0
    raw = {
        n: ((lon - min_lon) * cos_lat, max_lat - lat)
        for n, (lat, lon) in name_ll.items()
    }
    xs = [p[0] for p in raw.values()]
    ys = [p[1] for p in raw.values()]
    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    w = max(max_x - min_x, 1e-9)
    h = max(max_y - min_y, 1e-9)
    scale = min(MAP_W * (1 - 2 * PAD) / w, MAP_H * (1 - 2 * PAD) / h)
    ox = (MAP_W - w * scale) / 2
    oy = (MAP_H - h * scale) / 2
    return {
        n: (round(ox + (x - min_x) * scale, 1), round(oy + (y - min_y) * scale, 1))
        for n, (x, y) in raw.items()
    }


def lookup(osm: dict, name: str) -> tuple[float, float] | None:
    for cand in (
        name,
        normalize_name(name),
        name + "站",
        normalize_name(name) + "站",
        name.replace("·", ""),
        name.replace("一大会址·", ""),
    ):
        if cand in osm:
            return osm[cand]
    # fuzzy contains
    target = normalize_name(name)
    for k, v in osm.items():
        kn = normalize_name(k)
        if kn == target or kn.endswith(target) or target.endswith(kn):
            if abs(len(kn) - len(target)) <= 2:
                return v
    return None


def interpolate(lines, name_xy):
    xy = dict(name_xy)
    for lid, info in lines.items():
        clean = []
        for s in info["stations"]:
            if not clean or clean[-1] != s:
                clean.append(s)
        for i, s in enumerate(clean):
            if s in xy:
                continue
            prev = next((j for j in range(i - 1, -1, -1) if clean[j] in xy), None)
            nxt = next((j for j in range(i + 1, len(clean)) if clean[j] in xy), None)
            if prev is not None and nxt is not None:
                t = (i - prev) / max(nxt - prev, 1)
                x0, y0 = xy[clean[prev]]
                x1, y1 = xy[clean[nxt]]
                xy[s] = (round(x0 + (x1 - x0) * t, 1), round(y0 + (y1 - y0) * t, 1))
            elif prev is not None:
                x0, y0 = xy[clean[prev]]
                xy[s] = (x0 + 50, y0 + 15)
            elif nxt is not None:
                x1, y1 = xy[clean[nxt]]
                xy[s] = (x1 - 50, y1 - 15)
            else:
                xy[s] = (7200.0, 4500.0)
    return xy


def dedupe(stations):
    out = []
    for s in stations:
        if not out or out[-1] != s:
            out.append(s)
    if len(out) >= 2 and out[0] == out[-1]:
        out = out[:-1]
    return out


def build(city_key: str) -> dict:
    raw = CITIES[city_key]
    node_path = NODE_FILES[city_key]
    if not node_path.exists():
        raise SystemExit(f"missing {node_path}")
    osm = load_osm_index(node_path)
    print(f"{city_key}: osm index keys={len(osm)}")

    all_names = []
    for info in raw["lines"].values():
        all_names.extend(info["stations"])
    unique = sorted(set(all_names))

    name_ll = {}
    miss = []
    for n in unique:
        ll = lookup(osm, n)
        if ll:
            name_ll[n] = ll
        else:
            miss.append(n)
    print(f"  matched {len(name_ll)}/{len(unique)} miss={len(miss)}")
    if miss:
        print(f"  missing sample: {miss[:15]}")

    name_xy = project(name_ll)
    name_xy = interpolate(raw["lines"], name_xy)

    lines_out = []
    station_lines = defaultdict(list)
    for lid, info in raw["lines"].items():
        sts = dedupe(info["stations"])
        stations = []
        for nm in sts:
            x, y = name_xy.get(nm, (7200.0, 4500.0))
            condensed, full_py = get_pinyin_pair(nm)
            stations.append(
                {
                    "name": nm,
                    "pinyin": condensed,
                    "fullPinyin": full_py,
                    "x": float(x),
                    "y": float(y),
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

    def sk(l):
        m = re.match(r"^(\d+)", l["id"])
        return (0, int(m.group(1)), l["id"]) if m else (1, 0, l["id"])

    lines_out.sort(key=sk)
    transfers = [
        {"station": st, "lines": lids}
        for st, lids in sorted(station_lines.items())
        if len(lids) > 1
    ]
    return {
        "city": raw["city"],
        "cityPinyin": raw["cityPinyin"],
        "lines": lines_out,
        "transfers": transfers,
    }


def main():
    import sys

    cities = sys.argv[1:] or list(CITIES.keys())
    for ck in cities:
        data = build(ck)
        out = OUT_DIR / f"{ck}-metro.json"
        out.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        n = len({s["name"] for l in data["lines"] for s in l["stations"]})
        print(f"  wrote {out} lines={len(data['lines'])} stations={n} transfers={len(data['transfers'])}")


if __name__ == "__main__":
    main()
