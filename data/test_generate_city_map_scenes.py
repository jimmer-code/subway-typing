from __future__ import annotations

import gzip
import json
import math
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock


DATA_DIR = Path(__file__).resolve().parent
if str(DATA_DIR) not in sys.path:
    sys.path.insert(0, str(DATA_DIR))

import generate_city_map_scenes as scenes


def station_node(node_id: int, name: str, lon: float, lat: float) -> dict:
    return {
        "type": "node",
        "id": node_id,
        "lon": lon,
        "lat": lat,
        "tags": {
            "name": name,
            "railway": "station",
            "station": "subway",
        },
    }


def route_relation(relation_id: int, name: str, station_ids: list[int]) -> dict:
    return {
        "type": "relation",
        "id": relation_id,
        "tags": {
            "type": "route",
            "route": "subway",
            "ref": "1",
            "name": name,
        },
        "members": [
            {"type": "node", "ref": station_id, "role": "stop"}
            for station_id in station_ids
        ],
    }


def way(way_id: int, node_ids: list[int], railway: str = "rail") -> dict:
    return {
        "type": "way",
        "id": way_id,
        "tags": {"railway": railway},
        "nodes": node_ids,
        "geometry": [
            {"lon": float(node_id), "lat": float(node_id % 2)}
            for node_id in node_ids
        ],
    }


class RelationStationMatchTests(unittest.TestCase):
    def setUp(self) -> None:
        self.nodes = {
            node["id"]: node
            for node in (
                station_node(1, "本城一站", 120.1, 36.1),
                station_node(2, "本城二站", 120.2, 36.2),
                station_node(3, "线路外站", 120.3, 36.3),
                station_node(101, "邻城一站", 121.1, 37.1),
                station_node(102, "邻城二站", 121.2, 37.2),
                station_node(103, "邻城三站", 121.3, 37.3),
            )
        }
        self.local_relation = route_relation(
            1001, "本城地铁1号线", [1, 2, 3]
        )
        self.neighbor_relation = route_relation(
            2001, "邻城地铁1号线", [101, 102, 103]
        )
        # OSM's station-name parser removes the generic trailing ``站`` while
        # runtime metro data follows the same normalized naming convention.
        self.runtime_station_names = {"本城一", "本城二", "本城终点"}

    def test_jinan_scene_generation_has_its_own_explicit_bbox(self) -> None:
        self.assertIn("jinan", scenes.SUPPORTED_CITIES)
        self.assertEqual(
            (36.45, 116.65, 37.10, 117.60),
            scenes.city_bbox("jinan"),
        )

    def test_shijiazhuang_scene_covers_the_amap_station_extent(self) -> None:
        self.assertIn("shijiazhuang", scenes.SUPPORTED_CITIES)
        self.assertEqual(
            (37.85, 114.25, 38.28, 114.82),
            scenes.city_bbox("shijiazhuang"),
        )

    def test_fuzhou_scene_covers_the_binhai_express_corridor(self) -> None:
        self.assertIn("fuzhou", scenes.SUPPORTED_CITIES)
        self.assertEqual(
            (25.70, 118.70, 26.25, 120.05),
            scenes.city_bbox("fuzhou"),
        )
        self.assertEqual(
            "f1",
            scenes.scene_line_identity(
                "fuzhou",
                {"ref": "F1", "name": "城际 滨海快线: 福州火车站 → 文岭"},
            ),
        )

    def test_taipei_scene_covers_the_mrt_network(self) -> None:
        self.assertIn("taipei", scenes.SUPPORTED_CITIES)
        self.assertEqual(
            (24.85, 121.20, 25.30, 121.80),
            scenes.city_bbox("taipei"),
        )
        self.assertEqual(
            "bl",
            scenes.scene_line_identity(
                "taipei",
                {"ref": "BL", "name": "板南線"},
            ),
        )
        self.assertEqual(
            "r-xinbeitou",
            scenes.scene_line_identity(
                "taipei",
                {"ref": "捷運紅線 (新北投支線)", "name": "捷運紅線 (新北投支線)"},
            ),
        )

    def test_hong_kong_scene_covers_the_mtr_network(self) -> None:
        self.assertIn("hongkong", scenes.SUPPORTED_CITIES)
        self.assertEqual(
            (22.14, 113.80, 22.58, 114.45),
            scenes.city_bbox("hongkong"),
        )

    def test_london_scene_covers_the_underground_network(self) -> None:
        self.assertIn("london", scenes.SUPPORTED_CITIES)
        self.assertEqual(
            (51.35, -0.55, 51.75, 0.20),
            scenes.city_bbox("london"),
        )

    def test_london_scene_recognizes_official_line_names(self) -> None:
        cases = [
            ({"ref": "Central", "name": "Central line"}, "central"),
            (
                {"ref": "Hammersmith & City", "name": "Hammersmith & City line"},
                "hammersmith-city",
            ),
            (
                {"ref": "Waterloo & City", "name": "Waterloo & City line"},
                "waterloo-city",
            ),
        ]
        for tags, expected in cases:
            with self.subTest(tags=tags):
                self.assertEqual(
                    expected,
                    scenes.scene_line_identity("london", tags),
                )

    def test_hong_kong_scene_ids_distinguish_branched_routes(self) -> None:
        cases = [
            ({"ref": "EAL", "to": "落馬洲 Lok Ma Chau"}, "eal-lokmachau"),
            ({"ref": "EAL", "to": "羅湖 Lo Wu"}, "eal-lowu"),
            ({"ref": "TKL", "from": "康城 LOHAS Park"}, "tkl-lohas"),
            ({"ref": "TKL", "to": "寶琳 Po Lam"}, "tkl-polam"),
            ({"ref": "ISL"}, "isl"),
        ]

        for tags, expected in cases:
            with self.subTest(tags=tags):
                self.assertEqual(
                    expected,
                    scenes.scene_line_identity("hongkong", tags),
                )

    def test_relation_match_requires_two_runtime_station_names(self) -> None:
        self.assertTrue(
            scenes.relation_station_match(
                "qingdao",
                self.local_relation,
                self.runtime_station_names,
                self.nodes,
                {},
            )
        )
        self.assertFalse(
            scenes.relation_station_match(
                "qingdao",
                self.neighbor_relation,
                self.runtime_station_names,
                self.nodes,
                {},
            )
        )

    def test_line_groups_reject_same_number_relation_from_neighbor_city(self) -> None:
        groups = scenes.build_line_groups(
            "qingdao",
            [self.neighbor_relation, self.local_relation],
            {"1": self.runtime_station_names},
            self.nodes,
            {},
        )

        self.assertEqual(
            [self.local_relation["id"]],
            [relation["id"] for relation in groups["1"]],
        )


class OverpassEndpointSelectionTests(unittest.TestCase):
    def test_explicit_then_last_successful_endpoint_are_tried_first(self) -> None:
        explicit_endpoint = "https://overpass.example.test/api/interpreter"
        remembered_endpoint = scenes.OVERPASS_ENDPOINTS[1]

        with tempfile.TemporaryDirectory() as temporary_directory:
            preference_path = Path(temporary_directory) / "preferred.txt"
            preference_path.write_text(remembered_endpoint, encoding="utf-8")

            endpoints = scenes.ordered_overpass_endpoints(
                explicit_endpoint=explicit_endpoint,
                preference_path=preference_path,
            )

        self.assertEqual(explicit_endpoint, endpoints[0])
        self.assertEqual(remembered_endpoint, endpoints[1])
        self.assertEqual(len(endpoints), len(set(endpoints)))
        self.assertEqual(
            set(scenes.OVERPASS_ENDPOINTS) | {explicit_endpoint},
            set(endpoints),
        )

    def test_successful_fallback_is_remembered_for_the_next_query(self) -> None:
        calls: list[tuple[str, float]] = []

        class Response:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return None

            def read(self) -> bytes:
                return b'{"elements":[]}'

        def urlopen(request, timeout):
            calls.append((request.full_url, timeout))
            if len(calls) == 1:
                raise TimeoutError("mirror unavailable")
            return Response()

        with tempfile.TemporaryDirectory() as temporary_directory:
            preference_path = Path(temporary_directory) / "preferred.txt"
            with (
                mock.patch.object(scenes.urllib.request, "urlopen", side_effect=urlopen),
                mock.patch.dict(scenes.os.environ, {}, clear=True),
            ):
                payload = scenes.overpass(
                    "[out:json];node(0,0,1,1);out;",
                    preference_path=preference_path,
                    request_timeout=12,
                )

            remembered_endpoint = preference_path.read_text(encoding="utf-8")

        self.assertEqual({"elements": []}, payload)
        self.assertEqual(
            [
                (scenes.OVERPASS_ENDPOINTS[0], 12),
                (scenes.OVERPASS_ENDPOINTS[1], 12),
            ],
            calls,
        )
        self.assertEqual(scenes.OVERPASS_ENDPOINTS[1], remembered_endpoint)

    def test_cache_write_failure_does_not_repeat_a_successful_query(self) -> None:
        calls = 0

        class Response:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return None

            def read(self) -> bytes:
                return b'{"elements":[]}'

        def urlopen(_request, timeout):
            nonlocal calls
            calls += 1
            self.assertEqual(12, timeout)
            return Response()

        with tempfile.TemporaryDirectory() as temporary_directory:
            blocked_parent = Path(temporary_directory) / "not-a-directory"
            blocked_parent.write_text("file", encoding="utf-8")
            preference_path = blocked_parent / "preferred.txt"
            with (
                mock.patch.object(scenes.urllib.request, "urlopen", side_effect=urlopen),
                mock.patch.dict(scenes.os.environ, {}, clear=True),
            ):
                payload = scenes.overpass(
                    "[out:json];node(0,0,1,1);out;",
                    preference_path=preference_path,
                    request_timeout=12,
                )

        self.assertEqual({"elements": []}, payload)
        self.assertEqual(1, calls)


class BuildGraphTests(unittest.TestCase):
    def test_platform_member_and_platform_way_are_excluded(self) -> None:
        relation = {
            "members": [
                {"type": "way", "ref": 10, "role": ""},
                {"type": "way", "ref": 20, "role": "platform"},
                {"type": "way", "ref": 30, "role": ""},
            ]
        }
        ways = {
            10: way(10, [1, 2]),
            20: way(20, [3, 4]),
            30: way(30, [5, 6], railway="platform"),
        }

        adjacency, coordinates = scenes.build_graph(
            [relation], ways, lambda lon, lat: (lon, lat)
        )

        self.assertEqual({1, 2}, set(coordinates))
        self.assertEqual({1, 2}, set(adjacency))
        self.assertEqual([(2, math.dist(coordinates[1], coordinates[2]))], adjacency[1])
        self.assertEqual([(1, math.dist(coordinates[1], coordinates[2]))], adjacency[2])


class RouteSnapLimitTests(unittest.TestCase):
    def test_named_station_snap_limit_scales_for_compact_city_maps(self) -> None:
        self.assertEqual(
            297.0,
            scenes.named_route_snap_limit([(0.0, 0.0), (540.0, 0.0)]),
        )
        self.assertEqual(
            scenes.MAX_NAMED_ROUTE_SNAP,
            scenes.named_route_snap_limit([(0.0, 0.0), (100.0, 0.0)]),
        )
        self.assertEqual(
            scenes.MAX_RUNTIME_ROUTE_SNAP,
            scenes.named_route_snap_limit([(0.0, 0.0), (1_000.0, 0.0)]),
        )


class AnchorRoutePointsTests(unittest.TestCase):
    def test_similarity_anchor_preserves_right_angle_and_segment_ratio(self) -> None:
        points = [(0.0, 0.0), (2.0, 0.0), (2.0, 1.0)]
        start = (10.0, -4.0)
        end = (7.0, 2.0)

        anchored = scenes.anchor_route_points(points, start, end)

        self.assertEqual(start, anchored[0])
        self.assertEqual(end, anchored[-1])
        first = (
            anchored[1][0] - anchored[0][0],
            anchored[1][1] - anchored[0][1],
        )
        second = (
            anchored[2][0] - anchored[1][0],
            anchored[2][1] - anchored[1][1],
        )
        dot_product = first[0] * second[0] + first[1] * second[1]
        self.assertAlmostEqual(0.0, dot_product, places=9)
        self.assertAlmostEqual(
            2.0,
            math.hypot(*first) / math.hypot(*second),
            places=9,
        )


class SceneArtifactPackagingTests(unittest.TestCase):
    def test_rejects_scene_over_gzip_budget_before_writing(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "exceeds the 1-byte budget"):
            scenes.prepare_scene_artifact(
                "testcity",
                {"cityPinyin": "testcity", "lineSegments": {}},
                max_gzip_bytes=1,
            )

    def test_writes_hashed_assets_manifest_and_removes_superseded_version(self) -> None:
        first_scene = {
            "cityPinyin": "testcity",
            "lineSegments": {"1": ["M 0 0 L 1 1"]},
        }
        second_scene = {
            "cityPinyin": "testcity",
            "lineSegments": {"1": ["M 0 0 L 2 2"]},
        }
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            public_dir = root / "public" / "map-scenes"
            manifest_path = root / "src" / "data" / "map-scene-manifest.json"

            first_manifest = scenes.write_packaged_scenes(
                {"testcity": first_scene},
                public_dir=public_dir,
                manifest_path=manifest_path,
            )
            first_entry = first_manifest["scenes"]["testcity"]
            first_name = first_entry["url"].removeprefix("/map-scenes/")
            first_json_path = public_dir / first_name
            first_gzip_path = public_dir / f"{first_name}.gz"
            self.assertTrue(first_json_path.exists())
            self.assertTrue(first_gzip_path.exists())

            # Exercise cleanup of both an old hash and the former unversioned name.
            (public_dir / "testcity-map-scene.json").write_text("legacy")
            second_manifest = scenes.write_packaged_scenes(
                {"testcity": second_scene},
                public_dir=public_dir,
                manifest_path=manifest_path,
            )
            second_entry = second_manifest["scenes"]["testcity"]
            second_name = second_entry["url"].removeprefix("/map-scenes/")
            second_json_path = public_dir / second_name
            second_gzip_path = public_dir / f"{second_name}.gz"

            self.assertNotEqual(first_name, second_name)
            self.assertFalse(first_json_path.exists())
            self.assertFalse(first_gzip_path.exists())
            self.assertFalse((public_dir / "testcity-map-scene.json").exists())
            self.assertEqual(
                scenes.compact_scene_payload(second_scene),
                second_json_path.read_bytes(),
            )
            self.assertEqual(
                second_json_path.read_bytes(),
                gzip.decompress(second_gzip_path.read_bytes()),
            )
            self.assertEqual(b"\x00\x00\x00\x00", second_gzip_path.read_bytes()[4:8])
            self.assertEqual(
                second_manifest,
                json.loads(manifest_path.read_text(encoding="utf-8")),
            )
            self.assertEqual(scenes.MAX_SCENE_GZIP_BYTES, second_manifest["gzipBudgetBytes"])
            scenes.validate_manifest_contract(
                second_manifest,
                ("testcity",),
                require_exact_cities=True,
            )
            scenes.verify_packaged_scene(
                "testcity",
                second_scene,
                second_manifest,
                public_dir=public_dir,
            )

    def test_packaged_scene_validation_rejects_stale_gzip(self) -> None:
        scene = {"cityPinyin": "testcity", "lineSegments": {}}
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            public_dir = root / "map-scenes"
            manifest = scenes.write_packaged_scenes(
                {"testcity": scene},
                public_dir=public_dir,
                manifest_path=root / "manifest.json",
            )
            entry = manifest["scenes"]["testcity"]
            filename = entry["url"].removeprefix("/map-scenes/")
            (public_dir / f"{filename}.gz").write_bytes(b"stale")

            with self.assertRaisesRegex(RuntimeError, "stale or non-deterministic"):
                scenes.verify_packaged_scene(
                    "testcity",
                    scene,
                    manifest,
                    public_dir=public_dir,
                )


class ValidateSceneTests(unittest.TestCase):
    def test_rejects_implausible_intermediate_path_coordinate(self) -> None:
        city_data = {
            "lines": [
                {
                    "id": "1",
                    "stations": [
                        {"name": "起点", "x": 0.0, "y": 0.0},
                        {"name": "终点", "x": 10.0, "y": 0.0},
                    ],
                }
            ]
        }
        scene = {
            "cityPinyin": "testcity",
            "water": ["M 0 0 L 10 10"],
            "roads": [],
            "landmarks": [
                {"id": str(index), "name": str(index), "x": index, "y": index}
                for index in range(4)
            ],
            "lineSegments": {"1": ["M 0 0 L 999999 999999 L 10 0"]},
            "quality": {
                "projection": {
                    "matchedStations": 20,
                    "medianResidual": 0.5,
                    "p95Residual": 0.8,
                    "northUp": True,
                },
                "summary": {
                    "segments": 1,
                    "fallbacks": 0,
                    "fallbackRatio": 0.0,
                    "embeddedFallbacks": 0,
                    "straightFallbacks": 0,
                    "landmarks": 4,
                    "waterPaths": 1,
                    "roadPaths": 0,
                },
            },
        }

        with self.assertRaises(RuntimeError):
            scenes.validate_scene("testcity", scene, city_data)


if __name__ == "__main__":
    unittest.main()
