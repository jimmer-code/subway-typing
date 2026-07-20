#!/usr/bin/env python3
"""
Generate supported-city metro JSON from OpenStreetMap Overpass.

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

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "src" / "data"

# Approximate admin bboxes (south, west, north, east) for Overpass
CITY_BBOX = {
    "beijing": (39.4, 115.7, 41.1, 117.6),
    "shanghai": (30.7, 120.85, 31.55, 122.05),
    "guangzhou": (22.75, 112.9, 23.6, 113.8),
    # 成都：含双流/天府机场/龙泉驿/郫都
    "chengdu": (30.35, 103.7, 30.95, 104.45),
    # 西安：含西咸新区、咸阳机场与临潼
    "xian": (33.85, 108.35, 34.65, 109.35),
    # 重庆：含中心城区、江津与铜梁
    "chongqing": (28.9, 105.8, 30.3, 107.4),
    # 南京：含高淳、句容与宁马线马鞍山段
    "nanjing": (31.25, 118.2, 32.75, 119.35),
    # 杭州：含临安、富阳、萧山机场与钱塘区
    "hangzhou": (29.8, 119.5, 30.8, 120.9),
    # 长沙：含湘江新区、黄花机场与 3 号线湘潭北站段
    "changsha": (27.75, 112.55, 28.55, 113.5),
    # 青岛：含西海岸、胶州机场、即墨蓝谷与董家口
    "qingdao": (35.45, 119.35, 36.75, 121.05),
    # 武汉：含中心城区、光谷、天河机场与阳逻
    "wuhan": (29.95, 113.7, 31.4, 115.1),
}

CITY_META = {
    "beijing": {"city": "北京", "cityPinyin": "beijing", "area_name": "北京市"},
    "shanghai": {"city": "上海", "cityPinyin": "shanghai", "area_name": "上海市"},
    "guangzhou": {"city": "广州", "cityPinyin": "guangzhou", "area_name": "广州市"},
    "chengdu": {"city": "成都", "cityPinyin": "chengdu", "area_name": "成都市"},
    "xian": {"city": "西安", "cityPinyin": "xian", "area_name": "西安市"},
    "chongqing": {"city": "重庆", "cityPinyin": "chongqing", "area_name": "重庆市"},
    "nanjing": {"city": "南京", "cityPinyin": "nanjing", "area_name": "南京市"},
    "hangzhou": {"city": "杭州", "cityPinyin": "hangzhou", "area_name": "杭州市"},
    "changsha": {"city": "长沙", "cityPinyin": "changsha", "area_name": "长沙市"},
    "qingdao": {"city": "青岛", "cityPinyin": "qingdao", "area_name": "青岛市"},
    "wuhan": {"city": "武汉", "cityPinyin": "wuhan", "area_name": "武汉市"},
}

# Only passenger-carrying lines are emitted. This prevents nearby systems,
# through-services and OSM construction relations from becoming game lines.
CITY_ALLOWED_LINE_IDS = {
    "beijing": {
        "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13",
        "14", "15", "16", "17", "18", "19", "changping", "daxing", "fangshan",
        "yizhuang",
    },
    "shanghai": {
        "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13",
        "14", "15", "16", "17", "18",
    },
    "guangzhou": {
        "1", "2", "3", "3b", "4", "5", "6", "7", "8", "9", "10", "11", "12",
        "13", "14", "18", "21", "22", "apm", "gf",
    },
    "xian": {"1", "2", "3", "4", "5", "6", "8", "9", "10", "14", "15", "16"},
    "chongqing": {
        "1", "2", "3", "3-airport", "4", "5", "6", "6-east", "9", "10", "18",
        "loop", "guobo", "jiangtiao", "bitong",
    },
    "nanjing": {
        "1", "2", "3", "4", "5", "7", "10", "s1", "s2", "s3", "s6", "s7",
        "s8", "s9",
    },
    "hangzhou": {"1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "16", "19"},
    "changsha": {"1", "2", "3", "4", "5", "6"},
    "qingdao": {"1", "2", "3", "4", "6", "8", "11", "13"},
    "wuhan": {
        "1", "2", "3", "4", "5", "6", "7", "8", "11", "12", "16", "19", "21",
    },
}

# OSM occasionally extends a route relation before the extension carries
# passengers. Trim those relations to the current operating endpoints.
CITY_OPERATIONAL_ENDPOINTS = {
    "nanjing": {
        "3": ("林场", "秣周东路"),
        "10": ("雨山路", "安德门"),
    },
}

# OSM station relations sometimes omit official secondary names or carry a
# one-character typo. Canonicalize only known cases so transfers merge by the
# passenger-facing station name.
CITY_STATION_NAME_ALIASES = {
    "qingdao": {
        # Prefer half-width parentheses to match Amap / typing targets.
        "胜利桥": "胜利桥(纺织谷)",
        "仙家寨": "仙家寨(汽车北站)",
        "海泊桥": "海泊桥(海慈医疗)",
        "观象山": "观象山(市立医院)",
        "信号山": "信号山(青大附院)",
        "健身中心": "健身中心(红岛会展)",
        "赵家庙": "赵家庙(影视产业园)",
        "毛家山": "毛家山(黄海学院)",
        "钱塘江路": "钱塘江路(青职学院)",
        "扒山": "扒山(滨海学院)",
        "青岛九中": "青岛九中(幸福小镇)",
        "河洛埠": "河洛埠(中德生态园)",
        "山王河": "山王河(福莱社区)",
        "盛海路": "盛海路(世博城)",
        "菫家下庄": "董家下庄",
    },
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

# 成都单独表，避免覆盖北京同 id 的 1/2/…
CHENGDU_COLORS = {
    "1": "#1E4C9C",
    "2": "#F06B1F",
    "3": "#D91C5C",
    "4": "#1CA04C",
    "5": "#A05EB5",
    "6": "#8B5A2B",
    "7": "#6EC1E4",
    "8": "#006B5F",
    "9": "#C4A35A",
    "10": "#0033A0",
    "17": "#5B2C6F",
    "18": "#F2C12E",
    "19": "#E87722",
    "27": "#2E8B57",
    "30": "#4A90A4",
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


def _name_base_for_pinyin(name: str) -> str:
    """Prepare display name for pinyin generation.

    Keep terminal codes like (T2)/(T1/T2/T3) so quanpin targets include digits
    (players type numbers). Drop other parenthetical aliases such as (2号线)
    or (临潼校区).
    """

    def repl(match: re.Match[str]) -> str:
        inner = match.group(1).strip()
        if re.fullmatch(r"[Tt0-9/／、,，\s]+", inner):
            return re.sub(r"[/／、,，\s]+", "", inner)
        return ""

    return re.sub(r"[（(]([^）)]*)[）)]", repl, name).strip() or name


def get_pinyin_pair(name: str) -> tuple[str, str]:
    # Validation-only tools import this module for shared line helpers. Defer
    # the optional generation dependency until pinyin is actually requested.
    from pypinyin import Style, pinyin

    base = _name_base_for_pinyin(name)
    try:
        from pinyin_overrides import apply_override

        # apply after pypinyin below
        use_override = True
    except ImportError:
        use_override = False
        apply_override = None  # type: ignore

    # Tokenize so ASCII digits / T1 stay literal. pypinyin alone drops digits
    # and turns "1号2号" into "hao hao", which breaks quanpin targets.
    syllables: list[str] = []
    i = 0
    while i < len(base):
        m = re.match(r"[Tt](\d+)", base[i:])
        if m:
            syllables.append(f"t{m.group(1)}")
            i += m.end()
            continue
        m = re.match(r"\d+", base[i:])
        if m:
            syllables.append(m.group(0))
            i += m.end()
            continue
        if re.match(r"[·•・‧∙⋅．.\s/／\-—–_]", base[i]):
            i += 1
            continue
        j = i + 1
        while j < len(base) and not re.match(
            r"\d|[Tt]\d|[·•・‧∙⋅．.\s/／\-—–_]", base[j:]
        ):
            j += 1
        chunk = base[i:j]
        py_list = pinyin(chunk, style=Style.NORMAL, errors="ignore")
        syllables.extend(p[0] for p in py_list if p and p[0])
        i = j

    if not syllables:
        return "station", "station"
    full = " ".join(syllables)
    condensed = "".join(syllables)
    if use_override and apply_override:
        full, condensed = apply_override(name, full, condensed)
        full, condensed = apply_override(base, full, condensed)
    return condensed, full


def overpass(query: str) -> dict:
    endpoints = [
        "https://overpass.openstreetmap.fr/api/interpreter",
        "https://overpass.private.coffee/api/interpreter",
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
    # Subway, light rail and monorail routes with stations in bbox.
    q = f"""
    [out:json][timeout:150];
    (
      relation["route"="subway"]({s},{w},{n},{e});
      relation["route"="light_rail"]({s},{w},{n},{e});
      relation["route"="monorail"]({s},{w},{n},{e});
    )->.routes;
    .routes out body;
    node(r.routes);
    out body qt;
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
            if tags.get("route") in ("subway", "light_rail", "monorail"):
                rels.append(el)
    return nodes, ways, rels


def station_name(tags: dict) -> str | None:
    for k in ("name:zh", "name:zh-Hans", "name", "name:en"):
        v = tags.get(k)
        if v and re.search(r"[\u4e00-\u9fff]", v):
            # drop platform suffixes
            v = re.sub(r"\s+", "", v)
            v = v.replace("・", "·")
            v = v.replace("(", "（").replace(")", "）")
            v = re.sub(r"(站台|站$)", lambda m: "" if m.group(0) == "站台" else m.group(0), v)
            if v.endswith("站") and len(v) > 2:
                # keep 站 for 火车站 etc.; strip generic 站 for metro?
                # Keep as-is for Chinese metro names (usually without 站)
                pass
            return v
    # Non-Chinese systems (currently London) use the passenger-facing English
    # OSM name for build-time geometry matching.
    for k in ("name:en", "name"):
        v = tags.get(k)
        if v:
            v = re.sub(r"\s+", " ", v).strip()
            v = re.sub(r"\s+(?:Underground\s+)?Station$", "", v, flags=re.I)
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
    m = re.search(r"[Ss](\d+)号线", name)
    if m:
        line_id = f"s{m.group(1)}"
        return line_id, f"S{m.group(1)}号线", f"Line S{m.group(1)}"
    m = re.search(r"(\d+)号线", name)
    if m:
        return m.group(1), f"{m.group(1)}号线", f"Line {m.group(1)}"
    m = re.search(r"Line\s*(\d+)", name_en, re.I)
    if m:
        return m.group(1), f"{m.group(1)}号线", f"Line {m.group(1)}"
    if ref and re.match(r"^[Ss]\d+$", ref):
        ref = ref.upper()
        return ref.lower(), f"{ref}号线", f"Line {ref}"
    if ref and re.match(r"^\d+[A-Za-z]?$", ref):
        return ref.lower(), f"{ref}号线" if ref.isdigit() else ref, f"Line {ref}"
    # named lines
    short = name
    for prefix in (
        "北京地铁", "上海地铁", "广州地铁", "成都地铁", "成都轨道交通",
        "西安地铁", "重庆轨道交通", "南京地铁", "杭州地铁", "长沙地铁",
        "青岛地铁", "武汉地铁", "武汉轨道交通",
        "地铁", "轨道交通",
    ):
        short = short.replace(prefix, "")
    short = short or name
    id_hint = re.sub(r"[^0-9a-zA-Z\u4e00-\u9fff]", "", short).lower() or "line"
    return id_hint[:24], short, name_en


def canonical_line_identity(
    city_key: str,
    tags: dict,
    id_hint: str,
    display: str,
    name_en: str,
) -> tuple[str, str, str]:
    """Give branches and named lines stable runtime IDs."""
    name = tags.get("name:zh") or tags.get("name") or ""
    if city_key == "qingdao":
        if id_hint == "11":
            return "11", "蓝谷快线", "Oceantec Valley Line"
        if id_hint == "13":
            return "13", "西海岸快线", "West Coast Line"
    if city_key != "chongqing":
        return id_hint, display, name_en
    if "空港支线" in name:
        return "3-airport", "3号线空港支线", "Line 3 Airport Branch"
    if "国博支线" in name:
        return "guobo", "国博线", "International Expo Line"
    if "重庆东站" in name and (tags.get("ref") or "").strip() == "6":
        return "6-east", "6号线重庆东站支线", "Line 6 Chongqing East Branch"
    if "江跳线" in name:
        return "jiangtiao", "江跳线", "Jiangtiao Line"
    if "璧铜线" in name:
        return "bitong", "璧铜线", "Bitong Line"
    if "轨道交通环线" in name:
        return "loop", "环线", "Loop Line"
    return id_hint, display, name_en


def trim_to_operating_endpoints(
    city_key: str,
    line_id: str,
    sequence: list[tuple[str, float, float]],
) -> list[tuple[str, float, float]]:
    endpoints = CITY_OPERATIONAL_ENDPOINTS.get(city_key, {}).get(line_id)
    if not endpoints:
        return sequence
    names = [station[0] for station in sequence]
    try:
        a = names.index(endpoints[0])
        b = names.index(endpoints[1])
    except ValueError:
        return sequence
    start, end = sorted((a, b))
    return sequence[start : end + 1]


def canonicalize_station_names(
    city_key: str,
    sequence: list[tuple[str, float, float]],
) -> list[tuple[str, float, float]]:
    aliases = CITY_STATION_NAME_ALIASES.get(city_key, {})
    canonical = [(aliases.get(name, name), lat, lon) for name, lat, lon in sequence]
    if city_key != "hongkong":
        return canonical
    try:
        from zhconv import convert
    except ImportError as error:  # Generation already requires the optional data toolchain.
        raise RuntimeError(
            "Hong Kong scene generation requires zhconv for OSM station matching"
        ) from error
    return [(convert(name, "zh-cn"), lat, lon) for name, lat, lon in canonical]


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
        if (
            nm.endswith("站")
            and nm not in {"北京站", "西安站", "南京站", "青岛站"}
            and not nm.endswith(
                ("火车站", "汽车站", "客运站", "南站", "北站", "东站", "西站")
            )
        ):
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


def color_for_line(
    tags: dict, id_hint: str, idx: int, city_key: str | None = None
) -> str:
    c = tags.get("colour") or tags.get("color") or ""
    if c:
        if not c.startswith("#"):
            # named colours skip
            if re.match(r"^#[0-9A-Fa-f]{3,8}$", "#" + c):
                c = "#" + c
        if re.match(r"^#[0-9A-Fa-f]{3,8}$", c):
            return c.upper() if len(c) <= 7 else c[:7].upper()
    if city_key == "chengdu" and id_hint in CHENGDU_COLORS:
        return CHENGDU_COLORS[id_hint]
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
        if tags.get("route") not in ("subway", "light_rail", "monorail"):
            continue
        # skip construction
        if tags.get("construction") or tags.get("proposed"):
            continue
        id_hint, display, name_en = normalize_line_name(tags)
        id_hint, display, name_en = canonical_line_identity(
            city_key, tags, id_hint, display, name_en
        )
        allowed_ids = CITY_ALLOWED_LINE_IDS.get(city_key)
        if allowed_ids is not None and id_hint not in allowed_ids:
            continue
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
        if city_key == "chengdu" and any(
            x in nm for x in ("重庆", "绵阳", "德阳", "眉山", "资阳", "乐山")
        ):
            if "成都" not in nm:
                continue
        if city_key == "nanjing" and any(x in nm for x in ("芜湖", "滁州", "有轨电车")):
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
            seq = canonicalize_station_names(city_key, seq)
            if len(seq) >= 2:
                seqs.append(seq)
        best = merge_directions(seqs)
        best = trim_to_operating_endpoints(city_key, id_hint, best)
        if len(best) < 2:
            continue
        info = meta_by_id[id_hint]
        color = color_for_line(info["tags"], id_hint, idx, city_key)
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

    cities = sys.argv[1:] or [
        "beijing",
        "shanghai",
        "guangzhou",
        "chengdu",
        "xian",
        "chongqing",
        "nanjing",
        "hangzhou",
        "changsha",
        "qingdao",
        "wuhan",
    ]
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
