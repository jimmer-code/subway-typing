#!/usr/bin/env python3
"""Align project metro JSON station names/order to Amap subway maps.

Usage:
  /Users/jimmymacmini/anaconda3/bin/python data/align_metro_to_amap.py
  /Users/jimmymacmini/anaconda3/bin/python data/align_metro_to_amap.py --city wuhan
  /Users/jimmymacmini/anaconda3/bin/python data/align_metro_to_amap.py --city wuhan --add-missing
  /Users/jimmymacmini/anaconda3/bin/python data/align_metro_to_amap.py --city jinan --bootstrap
  /Users/jimmymacmini/anaconda3/bin/python data/align_metro_to_amap.py --dry-run

Only Chinese cities with Amap coverage are processed. Existing line ids, colours
and English names are preserved; station sequences follow Amap open stations
(su != "0"). When several project lines share one Amap line (e.g. Beijing 4 +
大兴, Guangzhou 3 + 北延), each keeps the Amap subsequence it already covers.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
import time
import urllib.request
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "src" / "data"
sys.path.insert(0, str(Path(__file__).resolve().parent))

try:
    import zhconv
except ImportError:  # pragma: no cover
    zhconv = None  # type: ignore

from generate_city_metro import get_pinyin_pair  # noqa: E402
from hongkong_jyutping import apply_hongkong_jyutping  # noqa: E402

UA = {"User-Agent": "subway-typing-amap-align/1.0"}

AMAP_CITIES = {
    "hongkong": "8100",
    "beijing": "1100",
    "shanghai": "3100",
    "guangzhou": "4401",
    "shenzhen": "4403",
    "chengdu": "5101",
    "xian": "6101",
    "chongqing": "5000",
    "nanjing": "3201",
    "hangzhou": "3301",
    "changsha": "4301",
    "qingdao": "3702",
    "wuhan": "4201",
    "jinan": "3701",
    "shijiazhuang": "1301",
    "fuzhou": "3501",
    "taipei": "7101",
}

AMAP_CITY_NAMES = {
    "hongkong": "香港",
    "jinan": "济南",
    "shijiazhuang": "石家庄",
    "fuzhou": "福州",
    "taipei": "台北",
}

AMAP_SOURCE_KEYS = {
    "hongkong": "xianggang",
    "taipei": "taibei",
}

# Hard renames when fuzzy match would fail or pick the wrong target.
# project_name -> amap_name (applied before matching within a city)
MANUAL_RENAMES: dict[str, dict[str, str]] = {
    "guangzhou": {
        "螗岗": "礌岗",
    },
    "nanjing": {
        "方洲广场": "方州广场",
    },
    "shanghai": {
        "浦东国际机场": "浦东1号2号航站楼",
        "徐泾东": "国家会展中心(2号线)",
        "诸光路": "国家会展中心(17号线)",
        "松江南站": "上海松江站",
        "浦电路": "向城路",  # 4 号线站名；6 号线仍有另一座浦电路
    },
}

# Skip non-metro / neighbour-city systems when auto-adding.
AMAP_SKIP_NAME_RE = re.compile(
    r"磁浮|云巴|有轨|轻轨|缆车|直达车|三莺|市域机场|杭海|绍兴|资阳线|S3\(资阳\)|佛山\d|"
    r"宁马|宁和|宁句|宁溧|宁天|宁高"  # Nanjing S-line aliases already in project
)

# These open Amap lines were intentionally removed because the current OSM
# geometry pipeline cannot draw them reliably. Keep them out of automated
# refreshes until geometry has been reviewed and this list is updated.
AMAP_AUTO_ADD_EXCLUSIONS: dict[str, set[str]] = {
    "beijing": {"yanfang", "s1", "xijiao", "capital", "daxing-airport"},
    "shanghai": {"5-fengxian"},
    "guangzhou": {"12b", "14b"},
}

# Preferred colours for newly added line ids (city-agnostic keys).
NEW_LINE_COLORS: dict[str, str] = {
    "3": "#DC143C",
    "9": "#71CC98",
    "10": "#0092BC",
    "11": "#6E6B4C",
    "12": "#2C7BB6",
    "14": "#616020",
    "15": "#BCA886",
    "18": "#F2C12E",
    "19": "#D6A461",
    "22": "#A05EB5",
    "s1": "#A45A2A",
    "capital": "#A192B2",
    "daxing-airport": "#004B87",
    "yanfang": "#D86018",
    "xijiao": "#D4A017",
    "5-fengxian": "#A87B2D",
    "11-huaqiao": "#871C2B",
    "12b": "#5B8FA8",
    "14b": "#8B7B4A",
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
]


def fetch_json(url: str, retries: int = 3):
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=40) as r:
                return json.load(r)
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(1 + i)
    raise RuntimeError(f"fetch failed {url}: {last}")


def to_simplified(name: str) -> str:
    if not name:
        return name
    if zhconv is None:
        return name
    return zhconv.convert(name, "zh-cn")


def normalize_station(name: str) -> str:
    if not name:
        return ""
    s = to_simplified(name.strip())
    s = s.replace("（", "(").replace("）", ")")
    s = s.replace("·", "").replace("・", "").replace("•", "")
    s = re.sub(r"\s+", "", s)
    s = re.sub(r"[^a-z0-9\u4e00-\u9fff()]", "", s.lower())
    return s


def station_aliases(name: str) -> set[str]:
    forms: set[str] = set()
    if not name:
        return forms
    forms.add(normalize_station(name))
    no_paren = re.sub(r"[（(][^）)]*[）)]", "", name).strip()
    forms.add(normalize_station(no_paren))
    for m in re.finditer(r"[（(]([^）)]+)[）)]", name):
        forms.add(normalize_station(m.group(1)))
    forms.discard("")
    return forms


def names_match(a: str, b: str) -> bool:
    aa, bb = station_aliases(a), station_aliases(b)
    if aa & bb:
        return True
    for x in aa:
        for y in bb:
            if len(x) >= 2 and len(y) >= 2 and (x in y or y in x):
                return True
    return False


def extract_line_number(name: str) -> str | None:
    m = re.search(r"(\d+)\s*号线", name)
    if m:
        return m.group(1)
    m = re.search(r"\b([Ss]\d+)\b", name)
    if m:
        return m.group(1).lower()
    return None


def fetch_amap(city_key: str) -> dict:
    adcode = AMAP_CITIES[city_key]
    source_key = AMAP_SOURCE_KEYS.get(city_key, city_key)
    url = f"https://map.amap.com/service/subway?srhdata={adcode}_drw_{source_key}.json"
    return fetch_json(url)


def amap_lines(data: dict) -> list[dict]:
    out = []
    for line in data.get("l", []):
        stations = [st.get("n", "") for st in line.get("st", []) if st.get("su") != "0"]
        out.append(
            {
                "id": line.get("ls", ""),
                "name": line.get("ln") or line.get("kn") or "",
                "name_alt": line.get("kn") or "",
                "stations": stations,
            }
        )
    return out


def best_line_match(proj_line: dict, ref_lines: list[dict]) -> tuple[dict | None, float]:
    pn = proj_line["name"]
    pid = str(proj_line["id"]).lower()
    pnum = extract_line_number(pn) or (pid if pid.isdigit() else None)

    best = None
    best_score = -1.0

    for rl in ref_lines:
        rn = rl["name"]
        rnum = extract_line_number(rn) or extract_line_number(rl.get("name_alt", ""))

        matched = sum(
            1
            for s in proj_line["stations"]
            if any(names_match(s["name"], rs) for rs in rl["stations"])
        )
        coverage = matched / max(len(proj_line["stations"]), 1)
        ref_matched = sum(
            1
            for rs in rl["stations"]
            if any(names_match(rs, s["name"]) for s in proj_line["stations"])
        )
        ref_cov = ref_matched / max(len(rl["stations"]), 1)
        jacc = matched / max(len(proj_line["stations"]) + len(rl["stations"]) - matched, 1)
        score = coverage * 0.55 + ref_cov * 0.25 + jacc * 0.2

        if pnum and rnum and pnum == rnum:
            score += 0.25
        if pn and rn and (pn in rn or rn in pn):
            score += 0.15

        special_pairs = [
            ("昌平", "昌平"),
            ("房山", "房山"),
            ("亦庄", "亦庄"),
            ("大兴", "大兴"),
            ("蓝谷", "蓝谷"),
            ("西海岸", "西海岸"),
            ("广佛", "广佛"),
            ("apm", "apm"),
            ("阳逻", "阳逻"),
            ("江跳", "江跳"),
            ("壁铜", "壁铜"),
            ("璧铜", "璧铜"),
            ("国博", "国博"),
            ("s1", "s1"),
            ("s2", "s2"),
            ("s3", "s3"),
            ("s6", "s6"),
            ("s7", "s7"),
            ("s8", "s8"),
            ("s9", "s9"),
            ("环线", "环线"),
            ("loop", "环"),
            ("机场", "机场"),
        ]
        pl = (pn + " " + pid).lower()
        rl_l = (rn + " " + rl.get("name_alt", "")).lower()
        for a, b in special_pairs:
            if a in pl and b in rl_l:
                score += 0.2
                break

        if score > best_score:
            best_score = score
            best = rl

    if best_score < 0.45:
        return None, best_score
    return best, best_score


def find_amap_index(name: str, amap_stations: list[str], used: set[int]) -> int | None:
    # Prefer exact simplified match, then fuzzy, skip used indices.
    target = to_simplified(name)
    for i, rs in enumerate(amap_stations):
        if i in used:
            continue
        if to_simplified(rs) == target:
            return i
    for i, rs in enumerate(amap_stations):
        if i in used:
            continue
        if names_match(name, rs):
            return i
    return None


def _unit(dx: float, dy: float) -> tuple[float, float]:
    length = (dx * dx + dy * dy) ** 0.5
    if length <= 1e-9:
        return 1.0, 0.0
    return dx / length, dy / length


def interpolate_xy(
    amap_index: int,
    amap_n: int,
    known: dict[int, tuple[float, float]],
    step: float = 80.0,
) -> tuple[float, float]:
    """Place unknown stations without stacking them on a neighbor.

    Interior gaps are linearly interpolated. Terminal extensions beyond the
    outermost known stations are extrapolated along the local line direction
    with a fixed step so consecutive new stations do not share coordinates.
    """
    if not known:
        return 7200.0, 4500.0
    if amap_index in known:
        return known[amap_index]

    left = None
    right = None
    for i in range(amap_index, -1, -1):
        if i in known:
            left = i
            break
    for i in range(amap_index, amap_n):
        if i in known:
            right = i
            break

    if left is not None and right is not None and left != right:
        t = (amap_index - left) / (right - left)
        x0, y0 = known[left]
        x1, y1 = known[right]
        return round(x0 + (x1 - x0) * t, 1), round(y0 + (y1 - y0) * t, 1)

    ordered = sorted(known.keys())
    if left is not None:
        # Past the rightmost known station: continue along prev→left.
        prevs = [i for i in ordered if i < left]
        x1, y1 = known[left]
        if prevs:
            x0, y0 = known[prevs[-1]]
            ux, uy = _unit(x1 - x0, y1 - y0)
        else:
            ux, uy = 1.0, 0.0
        dist = step * (amap_index - left)
        return round(x1 + ux * dist, 1), round(y1 + uy * dist, 1)

    if right is not None:
        # Past the leftmost known station: continue along next→right reversed.
        nexts = [i for i in ordered if i > right]
        x0, y0 = known[right]
        if nexts:
            x1, y1 = known[nexts[0]]
            ux, uy = _unit(x0 - x1, y0 - y1)
        else:
            ux, uy = -1.0, 0.0
        dist = step * (right - amap_index)
        return round(x0 + ux * dist, 1), round(y0 + uy * dist, 1)

    xs = [v[0] for v in known.values()]
    ys = [v[1] for v in known.values()]
    return round(sum(xs) / len(xs), 1), round(sum(ys) / len(ys), 1)


def make_station(name: str, x: float, y: float, template: dict | None = None) -> dict:
    if template and to_simplified(template.get("name", "")) == to_simplified(name):
        # keep existing pinyin when display name effectively same (after simplify)
        pinyin = template.get("pinyin")
        full = template.get("fullPinyin")
        if pinyin and full and template.get("name") == name:
            return {"name": name, "pinyin": pinyin, "fullPinyin": full, "x": x, "y": y}
    condensed, full_py = get_pinyin_pair(name)
    return {
        "name": name,
        "pinyin": condensed,
        "fullPinyin": full_py,
        "x": float(x),
        "y": float(y),
    }


def apply_manual_renames(city: str, stations: list[dict]) -> list[dict]:
    mapping = MANUAL_RENAMES.get(city, {})
    if not mapping:
        return stations
    out = []
    for st in stations:
        new_name = mapping.get(st["name"], st["name"])
        if new_name != st["name"]:
            st = make_station(new_name, st["x"], st["y"])
        out.append(st)
    return out


def rebuild_line_stations(
    proj_stations: list[dict],
    amap_stations: list[str],
    exclusive: bool,
    city: str,
) -> tuple[list[dict], dict]:
    """Return new station list and a change log dict."""
    # Pre-apply manual renames for matching
    renames = MANUAL_RENAMES.get(city, {})
    working = []
    for st in proj_stations:
        name = renames.get(st["name"], st["name"])
        if name != st["name"]:
            working.append(make_station(name, st["x"], st["y"]))
        else:
            # simplify traditional forms for matching / final name preference to amap
            working.append(st)

    used: set[int] = set()
    matches: list[tuple[int, dict]] = []  # (amap_idx, proj_station)
    unmatched_proj: list[str] = []

    for st in working:
        idx = find_amap_index(st["name"], amap_stations, used)
        if idx is None:
            unmatched_proj.append(st["name"])
            continue
        used.add(idx)
        matches.append((idx, st))

    if not matches:
        return list(proj_stations), {
            "skipped": True,
            "reason": "no station matches",
            "unmatched_proj": unmatched_proj,
        }

    indices = [i for i, _ in matches]
    if exclusive:
        lo, hi = 0, len(amap_stations) - 1
    else:
        lo, hi = min(indices), max(indices)

    known_xy: dict[int, tuple[float, float]] = {
        i: (float(st["x"]), float(st["y"])) for i, st in matches
    }
    # also index by name for templates
    by_amap_idx = {i: st for i, st in matches}

    new_stations: list[dict] = []
    renamed: list[str] = []
    added: list[str] = []
    removed = list(unmatched_proj)

    for i in range(lo, hi + 1):
        amap_name = amap_stations[i]
        trad_name = to_traditional_station_name(city, amap_name)
        if i in by_amap_idx:
            old = by_amap_idx[i]
            x, y = float(old["x"]), float(old["y"])
            if old["name"] != trad_name:
                renamed.append(f"{old['name']}→{trad_name}")
            new_stations.append(make_station(trad_name, x, y, template=old))
        else:
            x, y = interpolate_xy(i, len(amap_stations), known_xy)
            new_stations.append(make_station(trad_name, x, y))
            added.append(trad_name)
            known_xy[i] = (x, y)

    # Prefer project direction when it was reverse of Amap and exclusive=False
    # with only partial coverage? User asked to follow Amap → keep Amap order.

    return new_stations, {
        "skipped": False,
        "amap_range": [lo, hi],
        "exclusive": exclusive,
        "renamed": renamed,
        "added": added,
        "removed": removed,
        "before": len(proj_stations),
        "after": len(new_stations),
    }


def build_transfers(lines: list[dict]) -> list[dict]:
    by_station: dict[str, list[str]] = defaultdict(list)
    for line in lines:
        lid = line["id"]
        seen = set()
        for st in line["stations"]:
            name = st["name"]
            if name in seen:
                continue
            seen.add(name)
            by_station[name].append(lid)
    transfers = []
    for name in sorted(by_station.keys()):
        lids = by_station[name]
        if len(lids) >= 2:
            transfers.append({"station": name, "lines": lids})
    return transfers


def should_skip_amap_line(name: str) -> bool:
    if not name:
        return True
    if AMAP_SKIP_NAME_RE.search(name):
        return True
    # Pure airport express names without 地铁/号线 (handled explicitly below)
    return False


def is_auto_add_excluded(city: str, line_id: str) -> bool:
    return line_id in AMAP_AUTO_ADD_EXCLUSIONS.get(city, set())


def suggest_new_line_id(amap_name: str, stations: list[str], used: set[str]) -> str | None:
    """Map an unused Amap open line to a stable project line id."""
    n = amap_name.strip()
    if should_skip_amap_line(n):
        return None

    if n == "东铁线":
        branch = "eal-lokmachau" if "落马洲" in stations else "eal-lowu"
        return branch if branch not in used else None
    if n == "将军澳线":
        branch = "tkl-lohas" if "康城" in stations else "tkl-polam"
        return branch if branch not in used else None
    if "中和新芦" in n:
        branch = "o-huilong" if "回龙" in stations else "o-luzhou"
        return branch if branch not in used else None
    if "新北投" in n:
        return "r-xinbeitou" if "r-xinbeitou" not in used else None
    if "小碧潭" in n:
        return "g-xiaobitan" if "g-xiaobitan" not in used else None
    if "淡水信义" in n:
        return "r" if "r" not in used else None
    if "松山新店" in n:
        return "g" if "g" not in used else None
    if "板南" in n:
        return "bl" if "bl" not in used else None
    if "文湖" in n:
        return "br" if "br" not in used else None
    if "环状" in n:
        return "y" if "y" not in used else None
    if "机场线普通" in n or "机场线" in n:
        return "airport" if "airport" not in used else None

    # Named systems
    named = [
        ("迪士尼", "drl"),
        ("东涌", "tcl"),
        ("港岛", "isl"),
        ("观塘", "ktl"),
        ("机场快", "ael"),
        ("南港岛", "sil"),
        ("屯马", "tml"),
        ("荃湾", "twl"),
        ("首都机场", "capital"),
        ("大兴机场", "daxing-airport"),
        ("燕房", "yanfang"),
        ("西郊", "xijiao"),
        ("昌平", "changping"),
        ("房山", "fangshan"),
        ("亦庄", "yizhuang"),
        ("大兴线", "daxing"),
        ("蓝谷", "11"),
        ("西海岸", "13"),
        ("阳逻", "21"),
        ("济阳", "jiyang"),
        ("滨海快", "f1"),
        ("广佛", "gf"),
        ("APM", "apm"),
        ("江跳", "jiangtiao"),
        ("璧铜", "bitong"),
        ("国博", "guobo"),
        ("环线", "loop"),
    ]
    for key, lid in named:
        if key in n and lid not in used:
            return lid

    # Shanghai branches by terminus
    if "5号线" in n and stations and stations[-1] == "奉贤新城" and "5-fengxian" not in used:
        return "5-fengxian"
    if "11号线" in n and stations and ("花桥" in stations[-1] or stations[0] == "花桥"):
        if "11-huaqiao" not in used:
            return "11-huaqiao"
    if "14号线支线" in n or "知识城" in n:
        return "14b" if "14b" not in used else None

    # Guangzhou dual 12 segments
    if "12号线" in n:
        if "12" not in used:
            return "12"
        if "12b" not in used:
            return "12b"

    # S-lines
    m = re.search(r"\bS(\d+)\b|S(\d+)号线|S(\d+)线", n, re.I)
    if m:
        num = next(g for g in m.groups() if g)
        lid = f"s{num}"
        return lid if lid not in used else None

    # Numbered metro lines: "3号线", "12号线八通线" etc.
    m = re.search(r"(\d+)\s*号线", n)
    if m:
        lid = m.group(1)
        if lid not in used:
            return lid
        # already have this number — only add explicit branches above
        return None

    return None


def name_en_for_line(line_id: str, amap_name: str) -> str:
    if line_id.isdigit():
        return f"Line {line_id}"
    if line_id.startswith("s") and line_id[1:].isdigit():
        return f"Line {line_id.upper()}"
    mapping = {
        "drl": "Disneyland Resort Line",
        "eal-lokmachau": "East Rail Line (Lok Ma Chau)",
        "eal-lowu": "East Rail Line (Lo Wu)",
        "tcl": "Tung Chung Line",
        "isl": "Island Line",
        "ktl": "Kwun Tong Line",
        "ael": "Airport Express",
        "tkl-lohas": "Tseung Kwan O Line (LOHAS Park)",
        "tkl-polam": "Tseung Kwan O Line (Po Lam)",
        "sil": "South Island Line",
        "tml": "Tuen Ma Line",
        "twl": "Tsuen Wan Line",
        "capital": "Capital Airport Express",
        "daxing-airport": "Daxing Airport Express",
        "yanfang": "Yanfang Line",
        "xijiao": "Xijiao Line",
        "5-fengxian": "Line 5 Fengxian",
        "11-huaqiao": "Line 11 Huaqiao",
        "12b": "Line 12 (segment B)",
        "14b": "Line 14 Branch",
        "jiyang": "Jiyang Line",
        "f1": "Binhai Express",
        "gf": "Guangfo Line",
        "apm": "APM",
        "br": "Wenhu Line",
        "r": "Tamsui-Xinyi Line",
        "r-xinbeitou": "Xinbeitou Branch",
        "g": "Songshan-Xindian Line",
        "g-xiaobitan": "Xiaobitan Branch",
        "o-huilong": "Zhonghe-Xinlu Line (Huilong)",
        "o-luzhou": "Zhonghe-Xinlu Line (Luzhou)",
        "bl": "Bannan Line",
        "y": "Circular Line",
        "airport": "Taoyuan Airport MRT",
    }
    return mapping.get(line_id, amap_name)


def to_traditional_station_name(city: str, name: str) -> str:
    if not zhconv:
        return name
    if city == "hongkong":
        t = zhconv.convert(name, "zh-hk")
        hk_fixes = {
            "鲗鱼涌": "鰂魚涌",
            "东涌": "東涌",
            "宋皇台": "宋皇臺",
            "启德": "啟德",
            "恒安": "恆安",
        }
        return hk_fixes.get(name, t)
    if city == "taipei":
        t = zhconv.convert(name, "zh-tw")
        tp_fixes = {
            "头前庄": "頭前庄",
            "奇岩": "奇岩",
            "台北101/世贸": "台北101/世貿",
            "台北小巨蛋": "台北小巨蛋",
            "台北桥": "台北橋",
            "台北车站": "台北車站",
            "台大医院": "台大醫院",
            "台电大楼": "台電大樓",
            "木栅": "木柵",
            "木柵": "木柵",
        }
        return tp_fixes.get(name, t)
    return name


def to_traditional_line_name(city: str, line_name: str) -> str:
    if not zhconv:
        return line_name
    if city == "hongkong":
        hk_lines = {
            "迪士尼线": "迪士尼綫",
            "东铁线": "東鐵綫",
            "东涌线": "東涌綫",
            "港岛线": "港島綫",
            "观塘线": "觀塘綫",
            "机场快线": "機場快綫",
            "将军澳线": "將軍澳綫",
            "南港岛线": "南港島綫",
            "屯马线": "屯馬綫",
            "荃湾线": "荃灣綫",
        }
        return hk_lines.get(line_name, zhconv.convert(line_name, "zh-hk"))
    if city == "taipei":
        tp_lines = {
            "文湖线": "文湖線",
            "淡水信义线": "淡水信義線",
            "新北投支线": "新北投支線",
            "松山新店线": "松山新店線",
            "小碧潭支线": "小碧潭支線",
            "中和新芦线": "中和新蘆線",
            "板南线": "板南線",
            "环状线": "環狀線",
            "机场线": "機場線",
        }
        return tp_lines.get(line_name, zhconv.convert(line_name, "zh-tw"))
    return line_name


def build_city_from_amap(city: str, data: dict) -> dict:
    """Create a new runtime city using Amap as the sole line/station source."""
    city_name = AMAP_CITY_NAMES.get(city)
    if not city_name:
        raise ValueError(f"missing Amap bootstrap city name for {city}")

    used_ids: set[str] = set()
    source_lines: list[tuple[str, dict, list[tuple[str, float, float]]]] = []
    all_points: list[tuple[float, float]] = []
    for ref in data.get("l", []):
        line_name = str(ref.get("ln") or ref.get("kn") or "").strip()
        if should_skip_amap_line(line_name):
            continue
        open_stations: list[tuple[str, float, float]] = []
        for station in ref.get("st", []):
            if station.get("su") == "0":
                continue
            name = str(station.get("n") or "").strip()
            location = str(station.get("sl") or "").split(",")
            if not name or len(location) != 2:
                raise ValueError(f"invalid open Amap station on {line_name}: {station!r}")
            longitude, latitude = float(location[0]), float(location[1])
            open_stations.append((name, longitude, latitude))
        if len(open_stations) < 2:
            continue
        line_id = suggest_new_line_id(
            line_name,
            [station[0] for station in open_stations],
            used_ids,
        )
        if not line_id or is_auto_add_excluded(city, line_id):
            continue
        used_ids.add(line_id)
        source_lines.append((line_id, ref, open_stations))
        all_points.extend((longitude, latitude) for _, longitude, latitude in open_stations)

    if not source_lines or not all_points:
        raise ValueError(f"Amap returned no playable metro lines for {city}")

    mean_latitude = sum(latitude for _, latitude in all_points) / len(all_points)
    cos_latitude = math.cos(math.radians(mean_latitude)) or 1.0
    projected = [
        (longitude * cos_latitude, -latitude)
        for longitude, latitude in all_points
    ]
    min_x = min(point[0] for point in projected)
    min_y = min(point[1] for point in projected)
    width = max(point[0] for point in projected) - min_x
    height = max(point[1] for point in projected) - min_y
    scale = 10_000.0 / max(width, height, 1e-9)

    def station_xy(longitude: float, latitude: float) -> tuple[float, float]:
        return (
            round(1_000.0 + (longitude * cos_latitude - min_x) * scale, 1),
            round(1_000.0 + (-latitude - min_y) * scale, 1),
        )

    lines: list[dict] = []
    for index, (line_id, ref, stations) in enumerate(source_lines):
        line_name = str(ref.get("ln") or ref.get("kn") or line_id).strip()
        if line_name.startswith("台北捷运"):
            line_name = line_name[4:]
        elif line_name.startswith("捷运"):
            line_name = line_name[2:]
        if line_name == "机场线普通车":
            line_name = "机场线"
        line_name = to_traditional_line_name(city, line_name)
        raw_color = str(ref.get("cl") or "").strip().lstrip("#")
        color = (
            f"#{raw_color.upper()}"
            if re.fullmatch(r"[0-9a-fA-F]{6}", raw_color)
            else color_for_new_line(line_id, index)
        )
        runtime_stations = []
        for name, longitude, latitude in stations:
            x, y = station_xy(longitude, latitude)
            trad_name = to_traditional_station_name(city, name)
            runtime_stations.append(make_station(trad_name, x, y))
        runtime_line = {
            "id": line_id,
            "name": line_name,
            "nameEn": name_en_for_line(line_id, line_name),
            "color": color,
            "stations": runtime_stations,
        }
        short_names = {
            "f1": "F1",
            "br": "BR",
            "r": "R",
            "r-xinbeitou": "R-XB",
            "g": "G",
            "g-xiaobitan": "G-XB",
            "o-huilong": "O",
            "o-luzhou": "O",
            "bl": "BL",
            "y": "Y",
            "airport": "A",
        }
        if line_id in short_names:
            runtime_line["shortName"] = short_names[line_id]
        lines.append(runtime_line)

    if city == "hongkong":
        apply_hongkong_jyutping(lines)

    return {
        "city": city_name,
        "cityPinyin": city,
        "lines": lines,
        "transfers": build_transfers(lines),
    }


def color_for_new_line(line_id: str, index: int) -> str:
    if line_id in NEW_LINE_COLORS:
        return NEW_LINE_COLORS[line_id]
    return PALETTE[index % len(PALETTE)]


def collect_known_coords(lines: list[dict]) -> dict[str, tuple[float, float]]:
    known: dict[str, tuple[float, float]] = {}
    for line in lines:
        for st in line["stations"]:
            known.setdefault(st["name"], (float(st["x"]), float(st["y"])))
            # also simplified key
            known.setdefault(to_simplified(st["name"]), (float(st["x"]), float(st["y"])))
    return known


def build_stations_for_new_line(
    names: list[str],
    known: dict[str, tuple[float, float]],
) -> list[dict]:
    known_idx: dict[int, tuple[float, float]] = {}
    for i, name in enumerate(names):
        if name in known:
            known_idx[i] = known[name]
        else:
            simp = to_simplified(name)
            if simp in known:
                known_idx[i] = known[simp]
            else:
                # fuzzy: strip paren
                base = re.sub(r"[（(][^）)]*[）)]", "", name).strip()
                for k, xy in known.items():
                    if names_match(name, k) or names_match(base, k):
                        known_idx[i] = xy
                        break

    # If nothing known, place along a default diagonal
    if not known_idx:
        for i in range(len(names)):
            known_idx[i] = (4000.0 + i * 120.0, 4500.0)

    stations: list[dict] = []
    for i, name in enumerate(names):
        if i in known_idx:
            x, y = known_idx[i]
        else:
            x, y = interpolate_xy(i, len(names), known_idx)
            known_idx[i] = (x, y)
        stations.append(make_station(name, x, y))
    return stations


def add_missing_amap_lines(
    city: str,
    project_lines: list[dict],
    amap: list[dict],
    used_amap_ids: set[str],
) -> tuple[list[dict], list[str]]:
    """Append project lines for open Amap lines not yet covered."""
    used_ids = {str(l["id"]) for l in project_lines}
    known = collect_known_coords(project_lines)
    added_logs: list[str] = []
    new_lines = list(project_lines)

    # Prefer longer amap variants first when same display name family
    candidates = sorted(amap, key=lambda r: -len(r["stations"]))

    for ref in candidates:
        if ref["id"] in used_amap_ids:
            continue
        if len(ref["stations"]) < 2:
            continue
        lid = suggest_new_line_id(ref["name"], ref["stations"], used_ids)
        if not lid:
            continue
        if is_auto_add_excluded(city, lid):
            continue
        # Skip maglev / ultra-short specialty (e.g. Changsha S2 磁浮)
        if any("磁浮" in s for s in ref["stations"]):
            continue
        if len(ref["stations"]) < 4 and lid.startswith("s"):
            continue
        # Skip near-duplicate of an existing line (branch catalogued as full line)
        new_set = set(ref["stations"])
        dup = False
        for pl in project_lines:
            old_set = {s["name"] for s in pl["stations"]}
            if not new_set:
                break
            overlap = len(old_set & new_set) / len(new_set)
            if overlap >= 0.55 and str(pl["id"]).split("-")[0] == lid.split("-")[0]:
                dup = True
                break
        if dup:
            continue
        stations = build_stations_for_new_line(ref["stations"], known)
        # refresh known with new coords
        for st in stations:
            known.setdefault(st["name"], (st["x"], st["y"]))

        line = {
            "id": lid,
            "name": ref["name"].replace("地铁", "").strip() or ref["name"],
            "nameEn": name_en_for_line(lid, ref["name"]),
            "color": color_for_new_line(lid, len(new_lines)),
            "stations": stations,
        }
        # normalize display name: prefer "N号线" style
        m = re.search(r"(\d+)\s*号线", ref["name"])
        if m and lid == m.group(1):
            line["name"] = f"{m.group(1)}号线"
        if lid == "capital":
            line["name"] = "首都机场线"
        if lid == "daxing-airport":
            line["name"] = "大兴机场线"
        if lid == "yanfang":
            line["name"] = "燕房线"
        if lid == "xijiao":
            line["name"] = "西郊线"
        if lid == "5-fengxian":
            line["name"] = "5号线奉贤段"
        if lid == "11-huaqiao":
            line["name"] = "11号线花桥段"
        if lid == "12b":
            line["name"] = "12号线"
        if lid == "14b":
            line["name"] = "14号线支线"
        if lid.startswith("s") and lid[1:].isdigit():
            line["name"] = f"S{lid[1:]}号线"

        new_lines.append(line)
        used_ids.add(lid)
        used_amap_ids.add(ref["id"])
        added_logs.append(
            f"+{lid}:{line['name']} ← {ref['name']} ({len(stations)} stations)"
        )

    # Sort lines: keep original order for existing, append new at end
    return new_lines, added_logs


def align_city(city: str, dry_run: bool = False, add_missing: bool = False) -> dict:
    path = DATA_DIR / f"{city}-metro.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    amap = amap_lines(fetch_amap(city))

    # First pass: match lines
    matches: list[tuple[dict, dict, float]] = []
    unmatched_lines = []
    for line in data["lines"]:
        ref, score = best_line_match(line, amap)
        if ref is None:
            unmatched_lines.append(f"{line['id']}:{line['name']}")
            continue
        matches.append((line, ref, score))

    # Count how many project lines map to each amap line id
    amap_owners: dict[str, int] = defaultdict(int)
    for _, ref, _ in matches:
        amap_owners[ref["id"]] += 1

    logs = []
    new_lines = []
    # preserve original order
    match_by_id = {line["id"]: (ref, score) for line, ref, score in matches}

    for line in data["lines"]:
        if line["id"] not in match_by_id:
            new_lines.append(line)
            continue
        ref, score = match_by_id[line["id"]]
        exclusive = amap_owners[ref["id"]] == 1
        # Shanghai line 6 keeps 浦电路 (different station); manual rename only for L4
        stations_in = line["stations"]
        if city == "shanghai" and line["id"] == "6":
            # do not apply 浦电路→向城路
            stations_in = list(stations_in)
        elif city == "shanghai" and line["id"] != "4":
            # 浦电路 rename is L4-only; strip from manual for other lines via local copy
            pass

        # special-case shanghai L4 rename only
        city_for_rename = city
        if city == "shanghai" and line["id"] != "4":
            # temporarily ignore L4-only rename
            city_for_rename = city  # handled inside with line-aware renames below

        # Build line-aware renames
        renames = dict(MANUAL_RENAMES.get(city, {}))
        if city == "shanghai" and line["id"] != "4":
            renames.pop("浦电路", None)
        if city == "shanghai" and line["id"] != "2":
            renames.pop("徐泾东", None)
            renames.pop("浦东国际机场", None)
        if city == "shanghai" and line["id"] != "17":
            renames.pop("诸光路", None)
        if city == "shanghai" and line["id"] != "9":
            renames.pop("松江南站", None)

        # inject temporary renames into working copy
        working_stations = []
        for st in stations_in:
            nm = renames.get(st["name"], st["name"])
            if nm != st["name"]:
                working_stations.append(make_station(nm, st["x"], st["y"]))
            else:
                # simplify traditional display if amap will replace anyway
                working_stations.append(st)

        new_stations, log = rebuild_line_stations(
            working_stations,
            ref["stations"],
            exclusive=exclusive,
            city=city,
        )
        log["line"] = f"{line['id']}:{line['name']}"
        log["amap"] = ref["name"]
        log["score"] = round(score, 3)
        logs.append(log)

        new_line = dict(line)
        new_line["name"] = to_traditional_line_name(city, line["name"])
        new_line["stations"] = new_stations
        new_lines.append(new_line)

    used_amap_ids = {ref["id"] for _, ref, _ in matches}
    added_line_logs: list[str] = []
    if add_missing:
        new_lines, added_line_logs = add_missing_amap_lines(
            city, new_lines, amap, used_amap_ids
        )

    if city == "hongkong":
        apply_hongkong_jyutping(new_lines)

    # Global: ensure same station name uses consistent simplified form across lines
    # (already amap names within each line)

    transfers = build_transfers(new_lines)
    out = {
        "city": data["city"],
        "cityPinyin": data["cityPinyin"],
        "lines": new_lines,
        "transfers": transfers,
    }

    summary = {
        "city": city,
        "unmatched_lines": unmatched_lines,
        "lines": logs,
        "added_lines": added_line_logs,
        "transfers_before": len(data.get("transfers", [])),
        "transfers_after": len(transfers),
        "line_count_before": len(data["lines"]),
        "line_count_after": len(new_lines),
    }

    if not dry_run:
        path.write_text(
            json.dumps(out, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )

    return summary


def print_summary(summary: dict) -> None:
    print(f"\n=== {summary['city']} ===")
    if summary["unmatched_lines"]:
        print("  unmatched lines:", summary["unmatched_lines"])
    for log in summary["lines"]:
        if log.get("skipped"):
            print(f"  SKIP {log.get('line')} ({log.get('reason')})")
            continue
        bits = []
        if log["renamed"]:
            bits.append(f"renamed={len(log['renamed'])}")
        if log["added"]:
            bits.append(f"added={len(log['added'])}")
        if log["removed"]:
            bits.append(f"removed={len(log['removed'])}")
        bits.append(f"{log['before']}→{log['after']}")
        flag = "OK" if not (log["renamed"] or log["added"] or log["removed"]) else "CHG"
        print(
            f"  {flag} {log['line']} ↔ {log['amap']}  "
            f"[{', '.join(bits)}] exclusive={log['exclusive']}"
        )
        if log["renamed"][:8]:
            print(f"      rename: {log['renamed'][:8]}")
        if log["added"][:10]:
            print(f"      add: {log['added'][:10]}")
        if log["removed"][:10]:
            print(f"      remove: {log['removed'][:10]}")
    print(
        f"  transfers {summary['transfers_before']}→{summary['transfers_after']}  "
        f"lines {summary.get('line_count_before')}→{summary.get('line_count_after')}"
    )
    for msg in summary.get("added_lines") or []:
        print(f"  {msg}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--city", action="append", choices=sorted(AMAP_CITIES), help="City key; repeatable")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument(
        "--bootstrap",
        action="store_true",
        help="Create a missing city metro JSON directly from Amap line/station data",
    )
    ap.add_argument(
        "--add-missing",
        action="store_true",
        help="Also add open Amap lines that are not in the project (review geometry before commit)",
    )
    ap.add_argument(
        "--no-add-missing",
        action="store_true",
        help=argparse.SUPPRESS,
    )
    args = ap.parse_args()
    if args.bootstrap and args.add_missing:
        ap.error("--bootstrap cannot be combined with --add-missing")
    cities = args.city or list(AMAP_CITIES.keys())
    add_missing = args.add_missing and not args.no_add_missing

    all_sum = []
    for city in cities:
        if args.bootstrap:
            path = DATA_DIR / f"{city}-metro.json"
            if path.exists():
                raise RuntimeError(f"refusing to overwrite existing city data: {path}")
            print(f"bootstrapping {city} from Amap...")
            city_data = build_city_from_amap(city, fetch_amap(city))
            if not args.dry_run:
                path.write_text(
                    json.dumps(city_data, ensure_ascii=False, indent=2) + "\n",
                    encoding="utf-8",
                )
                print(f"Wrote {path}")
            print(
                f"  lines={len(city_data['lines'])} "
                f"stations={len({station['name'] for line in city_data['lines'] for station in line['stations']})}"
            )
            continue
        print(f"aligning {city} (add_missing={add_missing})...")
        s = align_city(city, dry_run=args.dry_run, add_missing=add_missing)
        print_summary(s)
        all_sum.append(s)
        time.sleep(0.25)

    if args.bootstrap:
        if args.dry_run:
            print("\n(dry-run, no files written)")
        return 0

    report = ROOT / "data" / ".amap-align-report.json"
    if not args.dry_run:
        report.write_text(json.dumps(all_sum, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"\nWrote report {report}")
    else:
        print("\n(dry-run, no files written)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
