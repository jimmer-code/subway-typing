#!/usr/bin/env python3
"""Build north-up gameplay map scenes from OpenStreetMap geometry.

This is deliberately a build-time tool. It keeps the reviewable canonical
scene in ``src/data/{city}-map-scene.json`` and publishes content-addressed
runtime assets under ``public/map-scenes``.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import heapq
import io
import json
import math
import os
import re
import sys
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

from generate_city_metro import (
    CITY_BBOX,
    canonical_line_identity,
    canonicalize_station_names,
    extract_station_sequence,
    normalize_line_name,
)

try:
    import zhconv
except ImportError:  # pragma: no cover
    zhconv = None  # type: ignore

ROOT = Path(__file__).resolve().parents[1]
CACHE_DIR = ROOT / ".cache" / "osm"
PUBLIC_SCENE_DIR = ROOT / "public" / "map-scenes"
SCENE_MANIFEST_PATH = ROOT / "src" / "data" / "map-scene-manifest.json"
SCENE_MANIFEST_VERSION = 1
SCENE_HASH_LENGTH = 12
MAX_SCENE_GZIP_BYTES = 60 * 1024
OVERPASS_ENDPOINTS = (
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass.openstreetmap.fr/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass-api.de/api/interpreter",
)
OVERPASS_PREFERENCE_PATH = CACHE_DIR / "overpass-preferred.txt"
DEFAULT_OVERPASS_REQUEST_TIMEOUT = 60.0

CITY_SCENE_CONFIG = {
    "hongkong": {
        "bbox": (22.14, 113.80, 22.58, 114.45),
        "water": "深圳河|城門河|山貝河|錦田河|啟德河|Sham Chun River|Shing Mun River|Shan Pui River|Kam Tin River|Kai Tak River",
        "roads": "屯門公路|元朗公路|青朗公路|北大嶼山公路|西九龍公路|東區走廊|吐露港公路|大老山公路|粉嶺公路",
        "landmarks": (
            ("金鐘", "金鐘", "center"),
            ("中環", "中環", "district"),
            ("香港", "香港站", "rail"),
            ("九龍", "九龍站", "rail"),
            ("紅磡", "紅磡站", "rail"),
            ("機場", "香港機場", "airport"),
            ("迪士尼", "香港迪士尼", "district"),
        ),
    },
    "london": {
        "bbox": (51.35, -0.55, 51.75, 0.20),
        "water": "River Thames|Thames|River Lea|River Lee|Regent's Canal|Grand Union Canal",
        "roads": "M25|North Circular Road|South Circular Road|Westway|A40|A406|A205",
        "landmarks": (
            ("Westminster", "Westminster", "center"),
            ("Waterloo", "Waterloo", "rail"),
            ("King's Cross St. Pancras", "King's Cross", "rail"),
            ("Paddington", "Paddington", "rail"),
            ("Stratford", "Stratford", "rail"),
            ("Bank", "Bank", "district"),
            ("Heathrow Terminals 2 & 3", "Heathrow", "airport"),
            ("Canary Wharf", "Canary Wharf", "district"),
        ),
    },
    "shenzhen": {
        "bbox": (22.35, 113.70, 22.90, 114.70),
        "water": "深圳河|茅洲河|观澜河|大沙河|龙岗河|坪山河",
        "roads": "深南|北环|南坪|机荷|水官|沿江|外环",
        "landmarks": (
            ("市民中心", "市民中心", "center"),
            ("世界之窗", "世界之窗", "district"),
            ("大剧院", "大剧院", "district"),
            ("深圳北站", "深圳北站", "rail"),
            ("福田", "福田站", "rail"),
            ("机场", "深圳机场", "airport"),
            ("前海湾", "前海湾", "district"),
        ),
    },
    "beijing": {
        "water": "永定河|潮白河|温榆河|通惠河|护城河|昆玉河|凉水河",
        "roads": "二环|三环|四环|五环|六环|京藏|京承|京开",
        "landmarks": (
            ("天安门东", "天安门", "center"),
            ("王府井", "王府井", "district"),
            ("奥林匹克公园", "奥林匹克公园", "district"),
            ("北京站", "北京站", "rail"),
            ("北京南站", "北京南站", "rail"),
            ("北京西站", "北京西站", "rail"),
        ),
    },
    "shanghai": {
        "water": "黄浦江|苏州河|吴淞江|川杨河|淀浦河|蕰藻浜",
        "roads": "内环|中环|外环|延安高架|南北高架",
        "landmarks": (
            ("人民广场", "人民广场", "center"),
            ("陆家嘴", "陆家嘴", "district"),
            ("静安寺", "静安寺", "district"),
            ("豫园", "豫园", "district"),
            ("上海火车站", "上海站", "rail"),
            ("虹桥火车站", "虹桥站", "rail"),
            ("东方体育中心", "东方体育中心", "district"),
        ),
    },
    "guangzhou": {
        "water": "珠江|前航道|后航道|流溪河|白坭河|增江",
        "roads": "内环|华南快速|广州环城|广州绕城|机场高速",
        "landmarks": (
            ("公园前", "公园前", "center"),
            ("珠江新城", "珠江新城", "district"),
            ("广州塔", "广州塔", "district"),
            ("体育西路", "天河中心", "district"),
            ("广州南站", "广州南站", "rail"),
            ("广州东站", "广州东站", "rail"),
            ("机场南", "白云机场", "airport"),
        ),
    },
    "chengdu": {
        "water": "锦江|府河|南河|沙河|江安河|清水河",
        "roads": "二环|三环|绕城",
        "landmarks": (
            ("天府广场", "天府广场", "center"),
            ("春熙路", "春熙路", "district"),
            ("宽窄巷子", "宽窄巷子", "district"),
            ("成都东客站", "成都东站", "rail"),
            ("成都西站", "成都西站", "rail"),
            ("火车南站", "成都南站", "rail"),
            ("双流机场2航站楼", "双流机场", "airport"),
            ("天府机场1号2号航站楼", "天府机场", "airport"),
        ),
    },
    "xian": {
        "water": "渭河|灞河|浐河|沣河|皂河|潏河",
        "roads": "二环|三环|绕城|机场高速",
        "landmarks": (
            ("钟楼", "钟楼", "center"),
            ("小寨", "小寨", "district"),
            ("大雁塔", "大雁塔", "district"),
            ("大唐芙蓉园", "大唐芙蓉园", "district"),
            ("西安站", "西安站", "rail"),
            ("西安北站", "西安北站", "rail"),
            ("西安东站", "西安东站", "rail"),
        ),
    },
    "chongqing": {
        "water": "长江|嘉陵江|乌江|綦江|御临河",
        "roads": "内环|绕城|机场路",
        "landmarks": (
            ("临江门", "解放碑", "center"),
            ("朝天门", "朝天门", "district"),
            ("沙坪坝", "沙坪坝", "district"),
            ("重庆北站南广场", "重庆北站", "rail"),
            ("重庆西站", "重庆西站", "rail"),
            ("重庆东站", "重庆东站", "rail"),
            ("江北机场T3航站楼", "江北机场", "airport"),
        ),
    },
    "nanjing": {
        "water": "长江|秦淮河|滁河|金川河|外秦淮河",
        "roads": "内环|绕城|应天大街高架|江东快速路",
        "landmarks": (
            ("新街口", "新街口", "center"),
            ("夫子庙", "夫子庙", "district"),
            ("玄武门", "玄武湖", "district"),
            ("鸡鸣寺", "鸡鸣寺", "district"),
            ("南京站", "南京站", "rail"),
            ("南京南站", "南京南站", "rail"),
            ("禄口机场", "禄口机场", "airport"),
            ("奥体中心", "奥体中心", "district"),
        ),
    },
    "hangzhou": {
        "water": "钱塘江|京杭运河|运河|西溪|贴沙河|余杭塘河",
        "roads": "绕城|中河高架|上塘高架|秋石高架|机场高速",
        "landmarks": (
            ("武林广场", "武林广场", "center"),
            ("龙翔桥", "西湖", "district"),
            ("西湖文化广场", "西湖文化广场", "district"),
            ("西溪湿地南", "西溪湿地", "district"),
            ("火车东站", "杭州东站", "rail"),
            ("火车西站", "杭州西站", "rail"),
            ("萧山国际机场", "萧山机场", "airport"),
            ("奥体中心", "奥体中心", "district"),
        ),
    },
    "changsha": {
        "water": "湘江|浏阳河|捞刀河|靳江河|圭塘河",
        "roads": "二环|三环|绕城|机场高速",
        "landmarks": (
            ("五一广场", "五一广场", "center"),
            ("橘子洲", "橘子洲", "district"),
            ("省政府", "省政府", "district"),
            ("长沙火车站", "长沙站", "rail"),
            ("长沙火车南站", "长沙南站", "rail"),
            ("湘潭北站", "湘潭北站", "rail"),
            ("黄花机场T1T2", "黄花机场", "airport"),
        ),
    },
    "qingdao": {
        "water": "大沽河|白沙河|墨水河|李村河|张村河",
        "roads": "环湾|胶州湾|青银|青兰|机场高速",
        "landmarks": (
            ("五四广场", "五四广场", "center"),
            ("石老人浴场", "石老人", "district"),
            ("青岛站", "青岛站", "rail"),
            ("青岛北站", "青岛北站", "rail"),
            ("胶东机场", "胶东机场", "airport"),
        ),
    },
    "wuhan": {
        "water": "长江|汉江|府河|滠水|倒水|举水|巡司河|沙湖港",
        "roads": "三环线|四环线|绕城高速|机场高速|岱黄高速|雄楚大道|珞瑜路",
        "landmarks": (
            ("江汉路", "江汉路", "center"),
            ("洪山广场", "洪山广场", "district"),
            ("光谷广场", "光谷", "district"),
            ("黄鹤楼", "黄鹤楼", "district"),
            ("武昌火车站", "武昌站", "rail"),
            ("汉口火车站", "汉口站", "rail"),
            ("武汉火车站", "武汉站", "rail"),
            ("天河机场", "天河机场", "airport"),
        ),
    },
    "jinan": {
        # Explicit here so Jinan map geometry does not depend on the legacy
        # OSM station-data generator's supported-city registry.
        "bbox": (36.45, 116.65, 37.10, 117.60),
        "water": "黄河|小清河|大寺河|玉符河|徒骇河",
        "roads": "二环|三环|绕城|经十路|工业北路|济广|京台|济乐",
        "landmarks": (
            ("济南西站", "济南西站", "rail"),
            ("济南站北", "济南站", "rail"),
            ("济南东站", "济南东站", "rail"),
            ("奥体中心", "奥体中心", "district"),
            ("千佛山", "千佛山", "district"),
            ("机场南", "济南机场", "airport"),
            ("山东大学", "山东大学", "district"),
        ),
    },
    "shijiazhuang": {
        "bbox": (37.85, 114.25, 38.28, 114.82),
        "water": "滹沱河|太平河|民心河|石津灌渠",
        "roads": "二环|三环|绕城|新元|京港澳|裕华|槐安|和平",
        "landmarks": (
            ("北国商城", "北国商城", "center"),
            ("博物院", "河北博物院", "district"),
            ("新百广场", "新百广场", "district"),
            ("石家庄站", "石家庄站", "rail"),
            ("石家庄东站", "石家庄东站", "rail"),
            ("会展中心", "会展中心", "district"),
            ("园博园", "园博园", "district"),
        ),
    },
    "fuzhou": {
        # Include the long Binhai Express corridor from central Fuzhou to
        # Changle Airport and Wenling, not only the urban metro core.
        "bbox": (25.70, 118.70, 26.25, 120.05),
        "water": "闽江|乌龙江|大樟溪|敖江|龙江",
        "roads": "二环|三环|绕城|机场高速|福州绕城|沈海|福厦",
        "landmarks": (
            ("东街口", "东街口", "center"),
            ("南门兜", "南门兜", "district"),
            ("福州火车站", "福州站", "rail"),
            ("福州火车南站", "福州南站", "rail"),
            ("滨海中央商务区", "滨海新城", "district"),
            ("机场", "福州长乐机场", "airport"),
        ),
    },
    "taipei": {
        "bbox": (24.85, 121.20, 25.30, 121.80),
        "water": "淡水河|基隆河|新店溪|大漢溪|景美溪|大汉溪|Tamsui River|Keelung River|Xindian River|Dahan River|Jingmei River",
        "roads": "市民大道|建國高架|新生高架|環河南北快速道路|台64線|台65線|國道一號|國道三號|台1線|台2線|建国高架|新生高架|环河南北",
        "landmarks": (
            ("台北車站", "台北車站", "rail"),
            ("台北101/世貿", "台北101", "district"),
            ("西門", "西門町", "district"),
            ("中正紀念堂", "中正紀念堂", "district"),
            ("市政府", "台北市政府", "center"),
            ("松山機場", "松山機場", "airport"),
            ("機場第一航廈", "桃園機場", "airport"),
            ("動物園", "台北動物園", "district"),
        ),
    },
}

SUPPORTED_CITIES = tuple(CITY_SCENE_CONFIG)
MAX_NAMED_ROUTE_SNAP = 220.0
MAX_RUNTIME_ROUTE_SNAP = 320.0
MIN_RAW_ROUTE_RATIO = 0.12
MAX_ROUTE_DETOUR_RATIO = 6.0
MIN_NAMED_ENDPOINT_SCALE = 0.005
MIN_ENDPOINT_SCALE = 0.25
MAX_ENDPOINT_SCALE = 4.0
MAX_PROJECTION_OUTLIER_RATIO = 0.05
MAX_GLOBAL_STRAIGHT_FALLBACK_RATIO = 0.05
MAX_LINE_STRAIGHT_FALLBACK_RATIO = 0.2
NUMBER_PATTERN = r"[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?"


def ordered_overpass_endpoints(
    *,
    explicit_endpoint: str | None = None,
    preference_path: Path = OVERPASS_PREFERENCE_PATH,
) -> tuple[str, ...]:
    """Order mirrors by operator override, then the last known success."""

    remembered_endpoint = ""
    try:
        remembered_endpoint = preference_path.read_text(encoding="utf-8").strip()
    except OSError:
        pass

    candidates = (
        explicit_endpoint or os.environ.get("OSM_OVERPASS_ENDPOINT"),
        remembered_endpoint,
        *OVERPASS_ENDPOINTS,
    )
    return tuple(dict.fromkeys(endpoint for endpoint in candidates if endpoint))


def overpass(
    query: str,
    *,
    preference_path: Path = OVERPASS_PREFERENCE_PATH,
    request_timeout: float | None = None,
) -> dict:
    encoded = urllib.parse.urlencode({"data": query}).encode()
    errors: list[str] = []
    if request_timeout is None:
        raw_timeout = os.environ.get("OSM_OVERPASS_TIMEOUT")
        try:
            request_timeout = (
                float(raw_timeout)
                if raw_timeout is not None
                else DEFAULT_OVERPASS_REQUEST_TIMEOUT
            )
        except ValueError as error:
            raise ValueError("OSM_OVERPASS_TIMEOUT must be a number") from error
        if request_timeout <= 0:
            raise ValueError("OSM_OVERPASS_TIMEOUT must be greater than zero")

    endpoints = ordered_overpass_endpoints(preference_path=preference_path)
    for endpoint in endpoints:
        try:
            print(f"  querying {urllib.parse.urlparse(endpoint).netloc}...", flush=True)
            request = urllib.request.Request(
                endpoint,
                data=encoded,
                headers={"User-Agent": "subway-typing-map-scene/1.0"},
                method="POST",
            )
            with urllib.request.urlopen(request, timeout=request_timeout) as response:
                payload = json.loads(response.read())
        except Exception as error:  # pragma: no cover - network fallback
            errors.append(f"{endpoint}: {error}")
            print(f"  endpoint failed: {error}", flush=True)
            continue
        try:
            preference_path.parent.mkdir(parents=True, exist_ok=True)
            preference_path.write_text(endpoint, encoding="utf-8")
        except OSError as error:  # Preference is only a performance hint.
            print(f"  could not remember endpoint: {error}", flush=True)
        print(f"  using {urllib.parse.urlparse(endpoint).netloc}", flush=True)
        return payload
    raise RuntimeError("Overpass failed:\n" + "\n".join(errors))


def load_or_fetch(cache_path: Path, query: str, refresh: bool) -> dict:
    if cache_path.exists() and not refresh:
        return json.loads(cache_path.read_text(encoding="utf-8"))
    payload = overpass(query)
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    return payload


def city_paths(city: str) -> tuple[Path, Path, Path, Path]:
    return (
        ROOT / "src" / "data" / f"{city}-metro.json",
        ROOT / "src" / "data" / f"{city}-map-scene.json",
        CACHE_DIR / f"{city}-route-geometry.json",
        CACHE_DIR / f"{city}-map-context.json",
    )


def compact_scene_payload(scene: dict) -> bytes:
    """Serialize exactly the bytes used by canonical and public scene files."""

    return (
        json.dumps(scene, ensure_ascii=False, separators=(",", ":")) + "\n"
    ).encode("utf-8")


def deterministic_gzip(payload: bytes) -> bytes:
    """Return a reproducible gzip stream without a timestamp or source name."""

    buffer = io.BytesIO()
    with gzip.GzipFile(
        filename="",
        mode="wb",
        fileobj=buffer,
        compresslevel=9,
        mtime=0,
    ) as compressed:
        compressed.write(payload)
    return buffer.getvalue()


def prepare_scene_artifact(
    city: str,
    scene: dict,
    max_gzip_bytes: int = MAX_SCENE_GZIP_BYTES,
) -> tuple[bytes, bytes, dict]:
    """Build and budget-check one content-addressed runtime scene."""

    payload = compact_scene_payload(scene)
    compressed = deterministic_gzip(payload)
    if len(compressed) > max_gzip_bytes:
        raise RuntimeError(
            f"{city} scene gzip size {len(compressed)} bytes exceeds "
            f"the {max_gzip_bytes}-byte budget"
        )
    digest = hashlib.sha256(payload).hexdigest()
    filename = f"{city}.{digest[:SCENE_HASH_LENGTH]}.json"
    return payload, compressed, {
        "url": f"/map-scenes/{filename}",
        "sha256": digest,
        "bytes": len(payload),
        "gzipBytes": len(compressed),
    }


def write_bytes_if_changed(path: Path, payload: bytes) -> None:
    if path.exists() and path.read_bytes() == payload:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(payload)


def cleanup_stale_scene_artifacts(
    public_dir: Path,
    managed_cities: set[str],
    expected_names: set[str],
) -> None:
    """Remove superseded hashes only after every replacement is ready."""

    if not public_dir.exists():
        return
    for path in public_dir.iterdir():
        if not path.is_file() or path.name in expected_names:
            continue
        is_managed = any(
            path.name.startswith(f"{city}.")
            or path.name in {
                f"{city}-map-scene.json",
                f"{city}-map-scene.json.gz",
            }
            for city in managed_cities
        )
        if is_managed and (
            path.name.endswith(".json") or path.name.endswith(".json.gz")
        ):
            path.unlink()


def write_packaged_scenes(
    scenes_by_city: dict[str, dict],
    public_dir: Path = PUBLIC_SCENE_DIR,
    manifest_path: Path = SCENE_MANIFEST_PATH,
    max_gzip_bytes: int = MAX_SCENE_GZIP_BYTES,
) -> dict:
    """Publish a complete manifest only after all scenes pass the budget."""

    if not scenes_by_city:
        raise RuntimeError("cannot publish an empty map-scene manifest")
    city_order = [city for city in SUPPORTED_CITIES if city in scenes_by_city]
    city_order.extend(sorted(set(scenes_by_city) - set(city_order)))
    artifacts: dict[str, tuple[bytes, bytes, dict]] = {
        city: prepare_scene_artifact(city, scenes_by_city[city], max_gzip_bytes)
        for city in city_order
    }

    expected_names: set[str] = set()
    for city in city_order:
        payload, compressed, entry = artifacts[city]
        filename = entry["url"].removeprefix("/map-scenes/")
        expected_names.update((filename, f"{filename}.gz"))
        write_bytes_if_changed(public_dir / filename, payload)
        write_bytes_if_changed(public_dir / f"{filename}.gz", compressed)

    manifest = {
        "version": SCENE_MANIFEST_VERSION,
        "gzipBudgetBytes": max_gzip_bytes,
        "scenes": {
            city: artifacts[city][2]
            for city in city_order
        },
    }
    manifest_payload = (
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    ).encode("utf-8")
    write_bytes_if_changed(manifest_path, manifest_payload)
    cleanup_stale_scene_artifacts(
        public_dir,
        set(city_order),
        expected_names,
    )
    return manifest


def city_bbox(city: str) -> tuple[float, float, float, float]:
    configured = CITY_SCENE_CONFIG[city].get("bbox")
    if configured:
        return configured
    return CITY_BBOX[city]


def route_query(city: str) -> str:
    south, west, north, east = city_bbox(city)
    return f"""
    [out:json][timeout:180];
    (
      relation["route"="subway"]({south},{west},{north},{east});
      relation["route"="light_rail"]({south},{west},{north},{east});
      relation["route"="monorail"]({south},{west},{north},{east});
    )->.routes;
    .routes out body;
    way(r.routes)->.routeways;
    .routeways out body geom qt;
    node(r.routes)->.stops;
    .stops out body qt;
    """


def context_query(city: str) -> str:
    south, west, north, east = city_bbox(city)
    water_names = CITY_SCENE_CONFIG[city]["water"]
    road_names = CITY_SCENE_CONFIG[city]["roads"]
    return f"""
    [out:json][timeout:120];
    (
      way["waterway"~"^(river|canal)$"]["name"~"{water_names}"]({south},{west},{north},{east});
      way["highway"~"^(motorway|trunk)$"]["name"~"{road_names}"]({south},{west},{north},{east});
    );
    out tags geom qt;
    """


def parse_elements(payload: dict) -> tuple[dict[int, dict], dict[int, dict], list[dict]]:
    nodes: dict[int, dict] = {}
    ways: dict[int, dict] = {}
    relations: list[dict] = []
    for element in payload.get("elements", []):
        if element.get("type") == "node":
            nodes[element["id"]] = element
        elif element.get("type") == "way":
            ways[element["id"]] = element
        elif element.get("type") == "relation":
            relations.append(element)
    return nodes, ways, relations


def average_points(points: list[tuple[float, float]]) -> tuple[float, float]:
    return (
        sum(point[0] for point in points) / len(points),
        sum(point[1] for point in points) / len(points),
    )


def fit_axis(samples: list[tuple[float, float]]) -> tuple[float, float]:
    mean_source = sum(source for source, _ in samples) / len(samples)
    mean_target = sum(target for _, target in samples) / len(samples)
    denominator = sum((source - mean_source) ** 2 for source, _ in samples)
    slope = (
        sum(
            (source - mean_source) * (target - mean_target)
            for source, target in samples
        )
        / denominator
    )
    return slope, mean_target - slope * mean_source


def station_match_key(name: str) -> str:
    without_qualifier = re.sub(r"[（(].*?[）)]", "", name)
    s = without_qualifier
    if zhconv:
        s = zhconv.convert(s, "zh-cn")
    return re.sub(r"[^\w\u4e00-\u9fff]", "", s).casefold()


def build_projection(
    city: str,
    city_data: dict,
    relations: list[dict],
    nodes: dict[int, dict],
    ways: dict[int, dict],
):
    current_points: dict[str, list[tuple[float, float]]] = defaultdict(list)
    for line in city_data["lines"]:
        for station in line["stations"]:
            current_points[station_match_key(station["name"])].append(
                (station["x"], station["y"])
            )
    current = {name: average_points(points) for name, points in current_points.items()}

    osm_points: dict[str, list[tuple[float, float]]] = defaultdict(list)
    for relation in relations:
        sequence = canonicalize_station_names(
            city, extract_station_sequence(relation, nodes, ways)
        )
        for name, latitude, longitude in sequence:
            osm_points[station_match_key(name)].append((longitude, latitude))
    osm = {name: average_points(points) for name, points in osm_points.items()}

    matches = [(osm[name], current[name]) for name in current.keys() & osm.keys()]
    if len(matches) < 20:
        raise RuntimeError(f"Only {len(matches)} station coordinates matched")

    def fit(active_matches):
        x_slope, x_offset = fit_axis(
            [(source[0], target[0]) for source, target in active_matches]
        )
        y_slope, y_offset = fit_axis(
            [(source[1], target[1]) for source, target in active_matches]
        )
        return x_slope, x_offset, y_slope, y_offset

    parameters = fit(matches)
    for _ in range(2):
        x_slope, x_offset, y_slope, y_offset = parameters
        residuals = []
        for source, target in matches:
            projected = (
                x_slope * source[0] + x_offset,
                y_slope * source[1] + y_offset,
            )
            residuals.append((math.dist(projected, target), source, target))
        residuals.sort(key=lambda item: item[0])
        cutoff = residuals[max(20, int(len(residuals) * 0.92)) - 1][0]
        filtered = [
            (source, target)
            for residual, source, target in residuals
            if residual <= max(36.0, cutoff)
        ]
        parameters = fit(filtered)

    x_slope, x_offset, y_slope, y_offset = parameters

    def project(longitude: float, latitude: float) -> tuple[float, float]:
        return (
            x_slope * longitude + x_offset,
            y_slope * latitude + y_offset,
        )

    final_residuals = [math.dist(project(*source), target) for source, target in matches]
    final_residuals.sort()
    station_legs = sorted(
        math.dist(
            (first["x"], first["y"]),
            (second["x"], second["y"]),
        )
        for line in city_data["lines"]
        for first, second in zip(line["stations"], line["stations"][1:])
    )
    median_station_leg = station_legs[len(station_legs) // 2]
    residual_limit = max(120.0, median_station_leg * 0.75)
    inlier_residuals = [
        residual for residual in final_residuals if residual <= residual_limit
    ]
    inlier_count = len(inlier_residuals)
    if not inlier_residuals:
        inlier_residuals = [final_residuals[0]]
    inlier_p95 = inlier_residuals[
        min(int(len(inlier_residuals) * 0.95), len(inlier_residuals) - 1)
    ]
    diagnostics = {
        "matchedStations": len(matches),
        "medianResidual": round(final_residuals[len(final_residuals) // 2], 1),
        "p95Residual": round(
            final_residuals[min(int(len(final_residuals) * 0.95), len(final_residuals) - 1)],
            1,
        ),
        "inlierP95Residual": round(inlier_p95, 1),
        "outlierStations": len(final_residuals) - inlier_count,
        "outlierRatio": round(
            (len(final_residuals) - inlier_count) / len(final_residuals),
            4,
        ),
        "medianStationLeg": round(median_station_leg, 1),
        "xSlope": round(x_slope, 6),
        "ySlope": round(y_slope, 6),
        "northUp": x_slope > 0 and y_slope < 0,
    }
    return project, diagnostics


def perpendicular_distance(
    point: tuple[float, float],
    start: tuple[float, float],
    end: tuple[float, float],
) -> float:
    dx = end[0] - start[0]
    dy = end[1] - start[1]
    if dx == 0 and dy == 0:
        return math.dist(point, start)
    ratio = max(
        0.0,
        min(
            1.0,
            ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy)
            / (dx * dx + dy * dy),
        ),
    )
    projected = (start[0] + ratio * dx, start[1] + ratio * dy)
    return math.dist(point, projected)


def simplify(points: list[tuple[float, float]], tolerance: float) -> list[tuple[float, float]]:
    if len(points) <= 2:
        return points
    start, end = points[0], points[-1]
    distances = [perpendicular_distance(point, start, end) for point in points[1:-1]]
    if not distances:
        return points
    maximum = max(distances)
    index = distances.index(maximum) + 1
    if maximum <= tolerance:
        return [start, end]
    return simplify(points[: index + 1], tolerance)[:-1] + simplify(
        points[index:], tolerance
    )


def compact_points(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    compact: list[tuple[float, float]] = []
    for point in points:
        rounded = (round(point[0], 1), round(point[1], 1))
        if not compact or rounded != compact[-1]:
            compact.append(rounded)
    return compact


def path_from_points(points: list[tuple[float, float]]) -> str:
    compact = compact_points(points)
    # Zero-length or single-point legs produce invalid SVG path commands and
    # fail scene validation. Nudge a 0.1 unit step so the segment stays
    # renderable; callers that care about geometry should fix source coords.
    if len(compact) == 1:
        x, y = compact[0]
        compact = [(x, y), (round(x + 0.1, 1), y)]
    if len(compact) < 2:
        return ""
    return "M " + " L ".join(f"{x:g} {y:g}" for x, y in compact)


def scene_line_identity(city: str, tags: dict) -> str:
    line_id, display, name_en = normalize_line_name(tags)
    line_id, _, _ = canonical_line_identity(city, tags, line_id, display, name_en)
    name = " ".join(
        str(tags.get(key) or "")
        for key in ("name:zh", "name", "name:en", "ref", "from", "to")
    )

    if city == "london":
        # Prefer ``ref``/route name over endpoints: stations such as
        # Walthamstow Central would otherwise misclassify the Victoria line.
        reference = re.sub(
            r"[^a-z0-9]+",
            " ",
            str(tags.get("ref") or tags.get("name") or "").casefold(),
        ).strip()
        if "hammersmith" in reference and "city" in reference:
            return "hammersmith-city"
        if "waterloo" in reference and "city" in reference:
            return "waterloo-city"
        for runtime_id in (
            "bakerloo",
            "central",
            "circle",
            "district",
            "jubilee",
            "metropolitan",
            "northern",
            "piccadilly",
            "victoria",
        ):
            if runtime_id in reference.split():
                return runtime_id

    if city == "hongkong":
        ref = str(tags.get("ref") or "").strip().upper()
        if ref == "EAL":
            if "落馬洲" in name or "Lok Ma Chau" in name:
                return "eal-lokmachau"
            if "羅湖" in name or "Lo Wu" in name:
                return "eal-lowu"
        if ref == "TKL":
            if "康城" in name or "LOHAS Park" in name:
                return "tkl-lohas"
            if "寶琳" in name or "Po Lam" in name:
                return "tkl-polam"
        return {
            "DRL": "drl",
            "TCL": "tcl",
            "ISL": "isl",
            "KTL": "ktl",
            "AEL": "ael",
            "SIL": "sil",
            "TML": "tml",
            "TWL": "twl",
        }.get(ref, line_id)

    if city == "beijing":
        named = {
            "八通": "1",
            "昌平": "changping",
            "大兴": "daxing",
            "房山": "fangshan",
            "亦庄": "yizhuang",
        }
        for marker, runtime_id in named.items():
            if marker in name:
                return runtime_id
    if city == "guangzhou":
        if "北延" in name and re.search(r"(?:3号线|Line\s*3|\b3\b)", name, re.I):
            return "3b"
        if re.search(r"\bAPM\b", name, re.I) or "珠江新城旅客自动输送" in name:
            return "apm"
        if "广佛" in name or "Guangfo" in name:
            return "gf"
    if city == "shenzhen":
        if (
            re.search(r"(?:6号线|Line\s*6)", name, re.I)
            and ("支线" in name or re.search(r"\b6B\b", name, re.I))
        ):
            return "6B"
    if city == "jinan" and "济阳" in name:
        return "jiyang"
    if city == "fuzhou" and (
        str(tags.get("ref") or "").strip().upper() == "F1"
        or "滨海快线" in name
    ):
        return "f1"
    if city == "taipei":
        ref = str(tags.get("ref") or "").strip().upper()
        if "新北投" in name or ref == "R-XB":
            return "r-xinbeitou"
        if "小碧潭" in name or ref == "G-XB":
            return "g-xiaobitan"
        if ref == "BR" or "文湖" in name:
            return "br"
        if ref == "R" or "淡水信義" in name or "淡水信义" in name or "信義" in name or "信义" in name or "淡水" in name:
            return "r"
        if ref == "G" or "松山新店" in name or "新店" in name or "松山" in name:
            return "g"
        if ref == "O" or "中和新蘆" in name or "中和新芦" in name or "中和" in name or "新蘆" in name or "新芦" in name:
            if "蘆洲" in name or "芦洲" in name:
                return "o-luzhou"
            return "o-huilong"
        if ref == "BL" or "板南" in name:
            return "bl"
        if ref == "Y" or "環狀" in name or "环状" in name:
            return "y"
        if ref == "A" or "機場" in name or "机场" in name or "桃園" in name or "桃园" in name:
            return "airport"
    return line_id


def relation_station_match(
    city: str,
    relation: dict,
    runtime_station_names: set[str],
    nodes: dict[int, dict],
    ways: dict[int, dict],
) -> bool:
    """Confirm a same-number relation belongs to this runtime line.

    Large city bounding boxes can contain a neighbouring metro (or a tram) with
    the same line number. Requiring station-name overlap is more reliable than
    network/operator tags, which are incomplete and inconsistent across OSM.
    """
    runtime_keys = {station_match_key(name) for name in runtime_station_names}
    sequence = canonicalize_station_names(
        city, extract_station_sequence(relation, nodes, ways)
    )
    relation_keys = {station_match_key(name) for name, _, _ in sequence}
    if not runtime_keys or not relation_keys:
        return False
    overlap = len(runtime_keys & relation_keys)
    overlap_ratio = overlap / min(len(runtime_keys), len(relation_keys))
    return overlap >= 2 and overlap_ratio >= 0.25


def build_line_groups(
    city: str,
    relations: list[dict],
    runtime_lines_by_id: dict[str, set[str]],
    nodes: dict[int, dict],
    ways: dict[int, dict],
) -> dict[str, list[dict]]:
    groups: dict[str, list[dict]] = defaultdict(list)
    for relation in sorted(relations, key=lambda item: item.get("id", 0)):
        tags = relation.get("tags") or {}
        if tags.get("route") not in ("subway", "light_rail", "monorail"):
            continue
        if tags.get("construction") or tags.get("proposed"):
            continue
        line_id = scene_line_identity(city, tags)
        if city == "london":
            for runtime_line_id, runtime_station_names in runtime_lines_by_id.items():
                if (
                    runtime_line_id == line_id
                    or runtime_line_id.startswith(f"{line_id}-")
                ) and relation_station_match(
                    city,
                    relation,
                    runtime_station_names,
                    nodes,
                    ways,
                ):
                    groups[runtime_line_id].append(relation)
            continue
        if line_id in runtime_lines_by_id and relation_station_match(
            city,
            relation,
            runtime_lines_by_id[line_id],
            nodes,
            ways,
        ):
            groups[line_id].append(relation)
        # 广州 3 号线在 OSM 中按贯通运营关系保存，项目为了选线把
        # 体育西路以北拆为 3b；两份运行时线路共用同一组真实轨道 way。
        if (
            city == "guangzhou"
            and line_id == "3"
            and "3b" in runtime_lines_by_id
            and relation_station_match(
                city,
                relation,
                runtime_lines_by_id["3b"],
                nodes,
                ways,
            )
        ):
            groups["3b"].append(relation)
    return {line_id: group for line_id, group in sorted(groups.items())}


def build_graph(
    relations: list[dict], ways: dict[int, dict], project
) -> tuple[dict[int, list[tuple[int, float]]], dict[int, tuple[float, float]]]:
    adjacency: dict[int, dict[int, float]] = defaultdict(dict)
    coordinates: dict[int, tuple[float, float]] = {}
    way_ids = {
        member["ref"]
        for relation in relations
        for member in relation.get("members", [])
        if member.get("type") == "way"
        and "platform" not in str(member.get("role") or "").lower()
    }
    for way_id in sorted(way_ids):
        way = ways.get(way_id)
        if not way:
            continue
        tags = way.get("tags") or {}
        if tags.get("railway") == "platform" or tags.get("public_transport") == "platform":
            continue
        node_ids = way.get("nodes") or []
        geometry = way.get("geometry") or []
        if len(node_ids) != len(geometry):
            continue
        for node_id, point in zip(node_ids, geometry):
            coordinates[node_id] = project(point["lon"], point["lat"])
        for first, second in zip(node_ids, node_ids[1:]):
            distance = math.dist(coordinates[first], coordinates[second])
            previous = adjacency[first].get(second)
            if previous is None or distance < previous:
                adjacency[first][second] = distance
                adjacency[second][first] = distance
    return (
        {
            node: sorted(neighbors.items())
            for node, neighbors in sorted(adjacency.items())
        },
        coordinates,
    )


def connected_components(adjacency: dict[int, list[tuple[int, float]]]) -> list[set[int]]:
    unseen = set(adjacency)
    components: list[set[int]] = []
    while unseen:
        start = min(unseen)
        unseen.remove(start)
        component = {start}
        stack = [start]
        while stack:
            node = stack.pop()
            for neighbor, _ in adjacency.get(node, []):
                if neighbor in unseen:
                    unseen.remove(neighbor)
                    component.add(neighbor)
                    stack.append(neighbor)
        components.append(component)
    return sorted(components, key=lambda component: min(component))


def nearest_nodes(
    point: tuple[float, float],
    component: set[int],
    coordinates: dict[int, tuple[float, float]],
    limit: int = 6,
) -> list[tuple[int, float]]:
    ranked = sorted(
        ((math.dist(point, coordinates[node]), node) for node in component),
        key=lambda item: (item[0], item[1]),
    )[:limit]
    return [(node, distance) for distance, node in ranked]


def shortest_path(
    start: int,
    end: int,
    adjacency: dict[int, list[tuple[int, float]]],
) -> list[int]:
    if start == end:
        return [start]
    distances = {start: 0.0}
    previous: dict[int, int] = {}
    queue = [(0.0, start)]
    while queue:
        distance, node = heapq.heappop(queue)
        if distance != distances.get(node):
            continue
        if node == end:
            path = [end]
            while path[-1] != start:
                path.append(previous[path[-1]])
            return list(reversed(path))
        for neighbor, weight in adjacency.get(node, []):
            candidate = distance + weight
            if candidate < distances.get(neighbor, math.inf):
                distances[neighbor] = candidate
                previous[neighbor] = node
                heapq.heappush(queue, (candidate, neighbor))
    return []


def polyline_length(points: list[tuple[float, float]]) -> float:
    return sum(math.dist(first, second) for first, second in zip(points, points[1:]))


def named_route_snap_limit(stations: list[tuple[float, float]]) -> float:
    """Scale station-to-track tolerance for geographically compact networks."""

    legs = sorted(
        math.dist(first, second)
        for first, second in zip(stations, stations[1:])
        if first != second
    )
    if not legs:
        return MAX_NAMED_ROUTE_SNAP
    median_leg = legs[len(legs) // 2]
    return min(
        MAX_RUNTIME_ROUTE_SNAP,
        max(MAX_NAMED_ROUTE_SNAP, median_leg * 0.55),
    )


def anchor_route_points(
    points: list[tuple[float, float]],
    start: tuple[float, float],
    end: tuple[float, float],
) -> list[tuple[float, float]]:
    """Map a route's endpoints with one similarity transform.

    Rotation + uniform scale preserves the OSM curve. The former progressive
    offset correction could shear a wrong, distant component until its endpoints
    looked valid while the middle of the path remained unrelated to the line.
    """
    if len(points) < 2:
        return [start, end]
    source_dx = points[-1][0] - points[0][0]
    source_dy = points[-1][1] - points[0][1]
    target_dx = end[0] - start[0]
    target_dy = end[1] - start[1]
    source_length = math.hypot(source_dx, source_dy)
    target_length = math.hypot(target_dx, target_dy)
    if source_length <= 1e-9 or target_length <= 1e-9:
        return [start, end]
    scale = target_length / source_length
    cosine = (source_dx * target_dx + source_dy * target_dy) / (
        source_length * target_length
    )
    sine = (source_dx * target_dy - source_dy * target_dx) / (
        source_length * target_length
    )
    anchored: list[tuple[float, float]] = []
    for point in points:
        relative_x = point[0] - points[0][0]
        relative_y = point[1] - points[0][1]
        anchored.append(
            (
                start[0] + scale * (cosine * relative_x - sine * relative_y),
                start[1] + scale * (sine * relative_x + cosine * relative_y),
            )
        )
    anchored[0] = start
    anchored[-1] = end
    return anchored


def fallback_line_path(line: dict, index: int) -> tuple[str, str]:
    embedded = line.get("segments")
    if isinstance(embedded, list) and len(embedded) == len(line["stations"]) - 1:
        path = embedded[index]
        if isinstance(path, str) and path.startswith("M ") and " L " in path:
            return path, "embedded"
    start = line["stations"][index]
    end = line["stations"][index + 1]
    return (
        path_from_points([(start["x"], start["y"]), (end["x"], end["y"])]),
        "straight",
    )


def projected_relation_stations(
    city: str,
    relations: list[dict],
    nodes: dict[int, dict],
    ways: dict[int, dict],
    project,
) -> dict[str, tuple[float, float]]:
    points: dict[str, list[tuple[float, float]]] = defaultdict(list)
    for relation in relations:
        sequence = canonicalize_station_names(
            city, extract_station_sequence(relation, nodes, ways)
        )
        for name, latitude, longitude in sequence:
            points[station_match_key(name)].append(project(longitude, latitude))
    return {name: average_points(values) for name, values in points.items()}


def build_line_segments(
    city: str,
    line: dict,
    relations: list[dict],
    nodes: dict[int, dict],
    ways: dict[int, dict],
    project,
) -> tuple[list[str], dict]:
    stations = [(station["x"], station["y"]) for station in line["stations"]]
    named_snap_limit = named_route_snap_limit(stations)
    osm_stations = projected_relation_stations(
        city, relations, nodes, ways, project
    )
    station_targets: list[tuple[float, float]] = []
    named_station_flags: list[bool] = []
    snap_limits: list[float] = []
    for station, runtime_point in zip(line["stations"], stations):
        osm_point = osm_stations.get(station_match_key(station["name"]))
        station_targets.append(osm_point or runtime_point)
        named_station_flags.append(osm_point is not None)
        snap_limits.append(
            named_snap_limit if osm_point else MAX_RUNTIME_ROUTE_SNAP
        )
    adjacency, coordinates = build_graph(relations, ways, project)
    components = connected_components(adjacency)
    if not components:
        raise RuntimeError(f"No route graph for {city} line {line['id']}")

    nearest_cache: dict[tuple[int, int], list[tuple[int, float]]] = {}

    def snapped(station_index: int, component_index: int) -> list[tuple[int, float]]:
        key = (station_index, component_index)
        if key not in nearest_cache:
            nearest_cache[key] = nearest_nodes(
                station_targets[station_index],
                components[component_index],
                coordinates,
            )
        return nearest_cache[key]

    segments: list[str] = []
    fallbacks = 0
    embedded_fallbacks = 0
    straight_fallbacks = 0
    segment_sources: list[str] = []
    for index, (start_station, end_station) in enumerate(zip(stations, stations[1:])):
        straight = max(math.dist(start_station, end_station), 1.0)
        target_straight = max(
            math.dist(station_targets[index], station_targets[index + 1]),
            1.0,
        )
        candidates: list[
            tuple[float, int, int, int, list[tuple[float, float]]]
        ] = []
        for component_index in range(len(components)):
            start_options = snapped(index, component_index)
            end_options = snapped(index + 1, component_index)
            if (
                start_options[0][1] > snap_limits[index]
                or end_options[0][1] > snap_limits[index + 1]
            ):
                continue
            for start_node, start_snap in start_options:
                if start_snap > snap_limits[index]:
                    continue
                for end_node, end_snap in end_options:
                    if end_snap > snap_limits[index + 1]:
                        continue
                    node_path = shortest_path(start_node, end_node, adjacency)
                    if not node_path:
                        continue
                    raw_points = compact_points(
                        [coordinates[node] for node in node_path]
                    )
                    raw_length = polyline_length(raw_points)
                    if raw_length < target_straight * MIN_RAW_ROUTE_RATIO:
                        continue
                    raw_chord = math.dist(raw_points[0], raw_points[-1])
                    endpoint_scale = straight / max(raw_chord, 1e-9)
                    minimum_scale = (
                        MIN_NAMED_ENDPOINT_SCALE
                        if named_station_flags[index]
                        and named_station_flags[index + 1]
                        else MIN_ENDPOINT_SCALE
                    )
                    if not minimum_scale <= endpoint_scale <= MAX_ENDPOINT_SCALE:
                        continue
                    points = compact_points(
                        anchor_route_points(raw_points, start_station, end_station)
                    )
                    route_length = polyline_length(points)
                    if route_length > straight * MAX_ROUTE_DETOUR_RATIO:
                        continue
                    score = (
                        start_snap
                        + end_snap
                        + abs(route_length - straight) * 0.05
                        + abs(math.log(endpoint_scale)) * 20
                    )
                    candidates.append(
                        (score, component_index, start_node, end_node, points)
                    )

        if not candidates:
            fallback_path, fallback_kind = fallback_line_path(line, index)
            segments.append(fallback_path)
            segment_sources.append(fallback_kind)
            fallbacks += 1
            if fallback_kind == "embedded":
                embedded_fallbacks += 1
            else:
                straight_fallbacks += 1
            continue
        else:
            *_, points = min(
                candidates,
                key=lambda candidate: candidate[:4],
            )
            points = simplify(points, 1.25)
            segment_sources.append("osm")
        segments.append(path_from_points(points))

    snap_distances = sorted(
        min(
            snapped(station_index, component_index)[0][1]
            for component_index in range(len(components))
        )
        for station_index in range(len(stations))
    )
    diagnostics = {
        "stations": len(stations),
        "components": len(components),
        "graphNodes": len(coordinates),
        "namedStations": sum(
            station_match_key(station["name"]) in osm_stations
            for station in line["stations"]
        ),
        "relationIds": sorted(relation["id"] for relation in relations),
        "segmentSources": segment_sources,
        "fallbacks": fallbacks,
        "embeddedFallbacks": embedded_fallbacks,
        "straightFallbacks": straight_fallbacks,
        "medianSnap": round(snap_distances[len(snap_distances) // 2], 1),
        "maxSnap": round(max(snap_distances), 1),
    }
    return segments, diagnostics


def combined_context_path(elements: list[dict], project, kind: str) -> str:
    paths: list[str] = []
    for element in elements:
        tags = element.get("tags") or {}
        if kind == "water" and "waterway" not in tags:
            continue
        if kind == "road" and "highway" not in tags:
            continue
        geometry = element.get("geometry") or []
        points = [project(point["lon"], point["lat"]) for point in geometry]
        if len(points) >= 2:
            path = path_from_points(simplify(points, 3.5 if kind == "water" else 5.0))
            if path:
                paths.append(path)
    return " ".join(paths)


def station_lookup(city_data: dict) -> dict[str, tuple[float, float]]:
    result: dict[str, tuple[float, float]] = {}
    for line in city_data["lines"]:
        for station in line["stations"]:
            result.setdefault(station["name"], (station["x"], station["y"]))
    return result


def build_scene(city: str, refresh: bool) -> tuple[dict, dict]:
    city_data_path, _, routes_cache, context_cache = city_paths(city)
    city_data = json.loads(city_data_path.read_text(encoding="utf-8"))
    route_payload = load_or_fetch(routes_cache, route_query(city), refresh)
    context_payload = load_or_fetch(context_cache, context_query(city), refresh)
    nodes, ways, relations = parse_elements(route_payload)

    runtime_lines_by_id = {
        line["id"]: {station["name"] for station in line["stations"]}
        for line in city_data["lines"]
    }
    groups = build_line_groups(
        city,
        relations,
        runtime_lines_by_id,
        nodes,
        ways,
    )
    accepted_relations = {
        relation["id"]: relation
        for group in groups.values()
        for relation in group
    }
    project, projection_diagnostics = build_projection(
        city,
        city_data,
        [accepted_relations[key] for key in sorted(accepted_relations)],
        nodes,
        ways,
    )

    line_segments: dict[str, list[str]] = {}
    line_diagnostics: dict[str, dict] = {}
    for line in city_data["lines"]:
        relations_for_line = groups.get(line["id"], [])
        if not relations_for_line:
            fallback_paths = [
                fallback_line_path(line, index)
                for index in range(len(line["stations"]) - 1)
            ]
            line_segments[line["id"]] = [path for path, _ in fallback_paths]
            embedded_fallbacks = sum(
                kind == "embedded" for _, kind in fallback_paths
            )
            line_diagnostics[line["id"]] = {
                "stations": len(line["stations"]),
                "components": 0,
                "graphNodes": 0,
                "namedStations": 0,
                "relationIds": [],
                "segmentSources": [kind for _, kind in fallback_paths],
                "fallbacks": len(line["stations"]) - 1,
                "embeddedFallbacks": embedded_fallbacks,
                "straightFallbacks": len(fallback_paths) - embedded_fallbacks,
                "medianSnap": None,
                "maxSnap": None,
            }
            continue
        segments, diagnostics = build_line_segments(
            city,
            line,
            relations_for_line,
            nodes,
            ways,
            project,
        )
        line_segments[line["id"]] = segments
        line_diagnostics[line["id"]] = diagnostics

    context_elements = context_payload.get("elements", [])
    stations = station_lookup(city_data)
    landmarks = [
        {
            "id": station_name,
            "name": display_name,
            "kind": kind,
            "x": stations[station_name][0],
            "y": stations[station_name][1],
        }
        for station_name, display_name, kind in CITY_SCENE_CONFIG[city]["landmarks"]
        if station_name in stations
    ]
    water_path = combined_context_path(context_elements, project, "water")
    road_path = combined_context_path(context_elements, project, "road")
    total_segments = sum(len(segments) for segments in line_segments.values())
    fallbacks = sum(item["fallbacks"] for item in line_diagnostics.values())
    embedded_fallbacks = sum(
        item["embeddedFallbacks"] for item in line_diagnostics.values()
    )
    straight_fallbacks = sum(
        item["straightFallbacks"] for item in line_diagnostics.values()
    )
    timestamp = (route_payload.get("osm3s") or {}).get("timestamp_osm_base")
    scene = {
        "cityPinyin": city,
        "source": {
            "provider": "OpenStreetMap",
            "licenceUrl": "https://www.openstreetmap.org/copyright",
            "fetchedAt": timestamp or "unknown",
        },
        "water": [water_path] if water_path else [],
        "roads": [road_path] if road_path else [],
        "landmarks": landmarks,
        "lineSegments": line_segments,
        "quality": {
            "projection": projection_diagnostics,
            "summary": {
                "segments": total_segments,
                "fallbacks": fallbacks,
                "fallbackRatio": round(fallbacks / max(total_segments, 1), 4),
                "embeddedFallbacks": embedded_fallbacks,
                "straightFallbacks": straight_fallbacks,
                "landmarks": len(landmarks),
                "waterPaths": 1 if water_path else 0,
                "roadPaths": 1 if road_path else 0,
            },
            "lines": line_diagnostics,
        },
    }
    return scene, city_data


def parse_svg_path(path: str) -> list[tuple[float, float]]:
    pattern = rf"M\s+{NUMBER_PATTERN}\s+{NUMBER_PATTERN}(?:\s+L\s+{NUMBER_PATTERN}\s+{NUMBER_PATTERN})+"
    if not isinstance(path, str) or not re.fullmatch(pattern, path.strip()):
        raise ValueError("expected one M command followed by L commands")
    values = [float(value) for value in re.findall(NUMBER_PATTERN, path)]
    if len(values) < 4 or len(values) % 2:
        raise ValueError("path coordinate count is invalid")
    points = list(zip(values[::2], values[1::2]))
    if any(not math.isfinite(value) for point in points for value in point):
        raise ValueError("path contains a non-finite coordinate")
    return points


def validate_scene(city: str, scene: dict, city_data: dict) -> dict:
    errors: list[str] = []
    if scene.get("cityPinyin") != city:
        errors.append("cityPinyin mismatch")
    projection = scene.get("quality", {}).get("projection", {})
    if projection.get("matchedStations", 0) < 20:
        errors.append("fewer than 20 station matches")
    x_slope = projection.get("xSlope")
    y_slope = projection.get("ySlope")
    if not isinstance(x_slope, (int, float)) or x_slope <= 0:
        errors.append("projection does not preserve east-right orientation")
    if not isinstance(y_slope, (int, float)) or y_slope >= 0:
        errors.append("projection does not preserve north-up orientation")
    if not projection.get("northUp") or not (
        isinstance(x_slope, (int, float))
        and isinstance(y_slope, (int, float))
        and x_slope > 0
        and y_slope < 0
    ):
        errors.append("projection is not north-up")

    median_residual = projection.get("medianResidual")
    p95_residual = projection.get("p95Residual")
    inlier_p95_residual = projection.get("inlierP95Residual")
    outlier_ratio = projection.get("outlierRatio")
    median_station_leg = projection.get("medianStationLeg")
    if not all(
        isinstance(value, (int, float)) and math.isfinite(value)
        for value in (
            median_residual,
            p95_residual,
            inlier_p95_residual,
            outlier_ratio,
            median_station_leg,
        )
    ):
        errors.append("projection diagnostics are incomplete")
    elif median_station_leg <= 0:
        errors.append("median station leg is not positive")
    else:
        if median_residual > max(120.0, median_station_leg * 0.75):
            errors.append("projection median residual is too large")
        if p95_residual > max(120.0, median_station_leg * 0.75):
            errors.append("projection p95 residual is too large")
        if inlier_p95_residual > max(120.0, median_station_leg * 0.75):
            errors.append("projection inlier p95 residual is too large")
        if not 0 <= outlier_ratio <= MAX_PROJECTION_OUTLIER_RATIO:
            errors.append("projection has too many outlier stations")

    all_stations = [
        station
        for line in city_data["lines"]
        for station in line["stations"]
    ]
    x_values = [station["x"] for station in all_stations]
    y_values = [station["y"] for station in all_stations]
    x_padding = max(100.0, (max(x_values) - min(x_values)) * 0.3)
    y_padding = max(100.0, (max(y_values) - min(y_values)) * 0.3)
    bounds = (
        min(x_values) - x_padding,
        max(x_values) + x_padding,
        min(y_values) - y_padding,
        max(y_values) + y_padding,
    )

    expected_line_ids = {line["id"] for line in city_data["lines"]}
    scene_line_segments = scene.get("lineSegments", {})
    if not isinstance(scene_line_segments, dict):
        scene_line_segments = {}
        errors.append("lineSegments is not an object")
    actual_line_ids = set(scene_line_segments)
    if actual_line_ids - expected_line_ids:
        errors.append(
            "unexpected lineSegments keys: "
            + ", ".join(sorted(actual_line_ids - expected_line_ids))
        )
    if expected_line_ids - actual_line_ids:
        errors.append(
            "missing lineSegments keys: "
            + ", ".join(sorted(expected_line_ids - actual_line_ids))
        )

    for line in city_data["lines"]:
        expected = len(line["stations"]) - 1
        actual_segments = scene_line_segments.get(line["id"])
        if actual_segments is None:
            continue
        if not isinstance(actual_segments, list):
            errors.append(f"line {line['id']} segments are not a list")
            continue
        if len(actual_segments) != expected:
            errors.append(
                f"line {line['id']} has {len(actual_segments)} segments, expected {expected}"
            )
        for index, path in enumerate(actual_segments[:expected]):
            try:
                points = parse_svg_path(path)
            except (TypeError, ValueError) as error:
                errors.append(
                    f"line {line['id']} segment {index} is invalid: {error}"
                )
                continue
            expected_start = line["stations"][index]
            expected_end = line["stations"][index + 1]
            if math.dist(
                points[0],
                (expected_start["x"], expected_start["y"]),
            ) > 0.2:
                errors.append(f"line {line['id']} segment {index} start is detached")
            if math.dist(
                points[-1],
                (expected_end["x"], expected_end["y"]),
            ) > 0.2:
                errors.append(f"line {line['id']} segment {index} end is detached")

            if any(
                point[0] < bounds[0]
                or point[0] > bounds[1]
                or point[1] < bounds[2]
                or point[1] > bounds[3]
                for point in points
            ):
                errors.append(f"line {line['id']} segment {index} leaves city bounds")
            straight = max(
                math.dist(
                    (expected_start["x"], expected_start["y"]),
                    (expected_end["x"], expected_end["y"]),
                ),
                1.0,
            )
            if polyline_length(points) > straight * MAX_ROUTE_DETOUR_RATIO:
                errors.append(f"line {line['id']} segment {index} detours too far")

    quality_lines = scene.get("quality", {}).get("lines", {})
    if not isinstance(quality_lines, dict):
        quality_lines = {}
        errors.append("quality.lines is not an object")
    if set(quality_lines) != expected_line_ids:
        errors.append("quality.lines keys do not match runtime lines")

    fallback_totals = {
        "fallbacks": 0,
        "embeddedFallbacks": 0,
        "straightFallbacks": 0,
    }
    for line in city_data["lines"]:
        diagnostics = quality_lines.get(line["id"])
        if not isinstance(diagnostics, dict):
            continue
        segment_count = len(line["stations"]) - 1
        if diagnostics.get("stations") != len(line["stations"]):
            errors.append(f"line {line['id']} station diagnostic is stale")
        relation_ids = diagnostics.get("relationIds")
        if (
            not isinstance(relation_ids, list)
            or any(not isinstance(relation_id, int) for relation_id in relation_ids)
            or relation_ids != sorted(set(relation_ids))
        ):
            errors.append(f"line {line['id']} has invalid relation provenance")
            relation_ids = []
        segment_sources = diagnostics.get("segmentSources")
        if (
            not isinstance(segment_sources, list)
            or len(segment_sources) != segment_count
            or any(
                source not in ("osm", "embedded", "straight")
                for source in segment_sources
            )
        ):
            errors.append(f"line {line['id']} has invalid segment provenance")
            segment_sources = []
        elif "osm" in segment_sources and not relation_ids:
            errors.append(f"line {line['id']} has OSM segments without relations")
        for key in fallback_totals:
            value = diagnostics.get(key)
            if not isinstance(value, int) or not 0 <= value <= segment_count:
                errors.append(f"line {line['id']} has invalid {key}")
                value = 0
            fallback_totals[key] += value
        if diagnostics.get("embeddedFallbacks", 0) + diagnostics.get(
            "straightFallbacks", 0
        ) != diagnostics.get("fallbacks", 0):
            errors.append(f"line {line['id']} fallback diagnostics disagree")
        if segment_sources and (
            segment_sources.count("embedded")
            != diagnostics.get("embeddedFallbacks", 0)
            or segment_sources.count("straight")
            != diagnostics.get("straightFallbacks", 0)
            or sum(source != "osm" for source in segment_sources)
            != diagnostics.get("fallbacks", 0)
        ):
            errors.append(f"line {line['id']} segment provenance is stale")
        if (
            diagnostics.get("straightFallbacks", 0) / max(segment_count, 1)
            > MAX_LINE_STRAIGHT_FALLBACK_RATIO
        ):
            errors.append(f"line {line['id']} has too many straight fallbacks")

    summary = scene.get("quality", {}).get("summary", {})
    actual_segment_count = sum(
        len(paths) for paths in scene_line_segments.values() if isinstance(paths, list)
    )
    if summary.get("segments") != actual_segment_count:
        errors.append("quality summary segment count is stale")
    for key, total in fallback_totals.items():
        if summary.get(key) != total:
            errors.append(f"quality summary {key} count is stale")
    expected_fallback_ratio = round(
        fallback_totals["fallbacks"] / max(actual_segment_count, 1), 4
    )
    if summary.get("fallbackRatio") != expected_fallback_ratio:
        errors.append("quality summary fallback ratio is stale")
    if fallback_totals["straightFallbacks"] >= actual_segment_count:
        errors.append("all route segments fell back to straight lines")
    if (
        fallback_totals["straightFallbacks"] / max(actual_segment_count, 1)
        > MAX_GLOBAL_STRAIGHT_FALLBACK_RATIO
    ):
        errors.append("too many route segments fell back to straight lines")
    if not scene.get("water"):
        errors.append("city context contains no water geometry")
    if not scene.get("roads"):
        errors.append("city context contains no road geometry")
    for kind in ("water", "roads"):
        for path in scene.get(kind, []):
            values = [float(value) for value in re.findall(NUMBER_PATTERN, path)]
            if not values or any(not math.isfinite(value) for value in values):
                errors.append(f"city context contains invalid {kind} geometry")
                break
    if len(scene.get("landmarks", [])) < 4:
        errors.append("fewer than four configured landmarks were found")
    if summary.get("landmarks") != len(scene.get("landmarks", [])):
        errors.append("quality summary landmark count is stale")
    if summary.get("waterPaths") != len(scene.get("water", [])):
        errors.append("quality summary water path count is stale")
    if summary.get("roadPaths") != len(scene.get("roads", [])):
        errors.append("quality summary road path count is stale")
    if errors:
        raise RuntimeError(f"{city} scene validation failed:\n- " + "\n- ".join(errors))
    return {
        "city": city,
        **summary,
        "matchedStations": projection["matchedStations"],
        "medianResidual": projection["medianResidual"],
        "p95Residual": projection["p95Residual"],
    }


def load_scene_manifest(manifest_path: Path = SCENE_MANIFEST_PATH) -> dict:
    if not manifest_path.exists():
        raise RuntimeError(f"map-scene manifest is missing: {manifest_path}")
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise RuntimeError(f"cannot read map-scene manifest: {error}") from error
    if not isinstance(manifest, dict):
        raise RuntimeError("map-scene manifest must be an object")
    return manifest


def validate_manifest_contract(
    manifest: dict,
    required_cities: tuple[str, ...],
    require_exact_cities: bool,
) -> None:
    errors: list[str] = []
    expected_root_keys = {"version", "gzipBudgetBytes", "scenes"}
    if set(manifest) != expected_root_keys:
        errors.append("manifest root keys do not match the schema")
    if manifest.get("version") != SCENE_MANIFEST_VERSION:
        errors.append("manifest version is unsupported")
    if manifest.get("gzipBudgetBytes") != MAX_SCENE_GZIP_BYTES:
        errors.append("manifest gzip budget does not match the generator")
    entries = manifest.get("scenes")
    if not isinstance(entries, dict):
        errors.append("manifest scenes must be an object")
        entries = {}
    required = set(required_cities)
    missing = required - set(entries)
    if missing:
        errors.append("manifest is missing cities: " + ", ".join(sorted(missing)))
    if require_exact_cities:
        extra = set(entries) - required
        if extra:
            errors.append(
                "manifest has unexpected cities: " + ", ".join(sorted(extra))
            )
    if errors:
        raise RuntimeError("map-scene manifest validation failed:\n- " + "\n- ".join(errors))


def verify_packaged_scene(
    city: str,
    scene: dict,
    manifest: dict,
    public_dir: Path = PUBLIC_SCENE_DIR,
) -> dict:
    payload, compressed, expected_entry = prepare_scene_artifact(city, scene)
    actual_entry = manifest.get("scenes", {}).get(city)
    errors: list[str] = []
    if actual_entry != expected_entry:
        errors.append("manifest entry does not match the canonical scene")

    filename = expected_entry["url"].removeprefix("/map-scenes/")
    expected_files = {
        filename: payload,
        f"{filename}.gz": compressed,
    }
    for name, expected_payload in expected_files.items():
        path = public_dir / name
        if not path.exists():
            errors.append(f"published asset is missing: {name}")
        elif path.read_bytes() != expected_payload:
            errors.append(f"published asset is stale or non-deterministic: {name}")

    if public_dir.exists():
        for path in public_dir.iterdir():
            if not path.is_file() or path.name in expected_files:
                continue
            if (
                path.name.startswith(f"{city}.")
                or path.name
                in {
                    f"{city}-map-scene.json",
                    f"{city}-map-scene.json.gz",
                }
            ) and (
                path.name.endswith(".json") or path.name.endswith(".json.gz")
            ):
                errors.append(f"superseded published asset was not removed: {path.name}")
    if errors:
        raise RuntimeError(
            f"{city} packaged scene validation failed:\n- " + "\n- ".join(errors)
        )
    return expected_entry


def sync_existing_scene_artifacts() -> dict:
    scenes_by_city: dict[str, dict] = {}
    for city in SUPPORTED_CITIES:
        city_data_path, scene_path, _, _ = city_paths(city)
        if not city_data_path.exists() or not scene_path.exists():
            raise RuntimeError(f"cannot package missing canonical scene for {city}")
        city_data = json.loads(city_data_path.read_text(encoding="utf-8"))
        scene = json.loads(scene_path.read_text(encoding="utf-8"))
        validate_scene(city, scene, city_data)
        prepare_scene_artifact(city, scene)
        scenes_by_city[city] = scene
    manifest = write_packaged_scenes(scenes_by_city)
    print(
        f"published {len(scenes_by_city)} versioned map scenes to {PUBLIC_SCENE_DIR}",
        flush=True,
    )
    return manifest


def generate_city(city: str, refresh: bool) -> dict:
    _, output_path, _, _ = city_paths(city)
    print(f"building {city} map scene...", flush=True)
    scene, city_data = build_scene(city, refresh)
    report = validate_scene(city, scene, city_data)
    payload, _, entry = prepare_scene_artifact(city, scene)
    write_bytes_if_changed(output_path, payload)
    report.update(
        {
            "bytes": entry["bytes"],
            "gzipBytes": entry["gzipBytes"],
            "gzipBudgetBytes": MAX_SCENE_GZIP_BYTES,
            "sha256": entry["sha256"],
        }
    )
    print(f"wrote {output_path} ({report['bytes']} bytes)")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return report


def validate_existing_city(city: str, manifest: dict) -> dict:
    city_data_path, output_path, _, _ = city_paths(city)
    city_data = json.loads(city_data_path.read_text(encoding="utf-8"))
    canonical_payload = output_path.read_bytes()
    scene = json.loads(canonical_payload)
    report = validate_scene(city, scene, city_data)
    expected_payload = compact_scene_payload(scene)
    if canonical_payload != expected_payload:
        raise RuntimeError(
            f"{city} canonical scene is not the final compact payload; regenerate it"
        )
    entry = verify_packaged_scene(city, scene, manifest)
    report.update(
        {
            "bytes": entry["bytes"],
            "gzipBytes": entry["gzipBytes"],
            "gzipBudgetBytes": MAX_SCENE_GZIP_BYTES,
            "sha256": entry["sha256"],
        }
    )
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return report


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--refresh", action="store_true", help="Ignore cached Overpass data")
    parser.add_argument(
        "--city",
        action="append",
        choices=SUPPORTED_CITIES,
        help="Generate one city; repeat to generate a batch (defaults to Chengdu)",
    )
    parser.add_argument("--all", action="store_true", help="Generate all supported cities")
    parser.add_argument(
        "--validate-only",
        action="store_true",
        help="Validate existing scene JSON without Overpass or cache access",
    )
    args = parser.parse_args(argv)
    if args.all and args.city:
        parser.error("--all cannot be combined with --city")
    cities = SUPPORTED_CITIES if args.all else tuple(args.city or ("chengdu",))
    if args.validate_only:
        manifest = load_scene_manifest()
        validate_manifest_contract(
            manifest,
            cities,
            require_exact_cities=args.all,
        )
        reports = [validate_existing_city(city, manifest) for city in cities]
    else:
        reports = [generate_city(city, args.refresh) for city in cities]
        sync_existing_scene_artifacts()
    if len(reports) > 1:
        print("batch summary")
        print(json.dumps(reports, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(error, file=sys.stderr)
        raise
