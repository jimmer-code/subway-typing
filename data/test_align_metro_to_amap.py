from __future__ import annotations

import inspect
import unittest
from unittest import mock

import align_metro_to_amap as align


class AmapAlignmentPolicyTests(unittest.TestCase):
    def test_existing_lines_only_is_the_safe_default(self) -> None:
        default = inspect.signature(align.align_city).parameters["add_missing"].default
        self.assertIs(default, False)

    def test_known_geometry_exclusions_are_not_auto_added(self) -> None:
        excluded = {
            "beijing": {
                "yanfang",
                "s1",
                "xijiao",
                "capital",
                "daxing-airport",
            },
            "shanghai": {"5-fengxian"},
            "guangzhou": {"12b", "14b"},
        }
        for city, line_ids in excluded.items():
            for line_id in line_ids:
                with self.subTest(city=city, line_id=line_id):
                    self.assertTrue(align.is_auto_add_excluded(city, line_id))


class AmapCityBootstrapTests(unittest.TestCase):
    def test_hong_kong_uses_the_xianggang_amap_source_key(self) -> None:
        with mock.patch.object(align, "fetch_json", return_value={}) as fetch_json:
            align.fetch_amap("hongkong")

        fetch_json.assert_called_once_with(
            "https://map.amap.com/service/subway?srhdata=8100_drw_xianggang.json"
        )

    def test_hong_kong_branches_receive_stable_playable_line_ids(self) -> None:
        cases = [
            ("东铁线", ["金钟", "落马洲"], "eal-lokmachau"),
            ("东铁线", ["金钟", "罗湖"], "eal-lowu"),
            ("将军澳线", ["康城", "北角"], "tkl-lohas"),
            ("将军澳线", ["北角", "宝琳"], "tkl-polam"),
            ("港岛线", ["坚尼地城", "柴湾"], "isl"),
        ]

        used: set[str] = set()
        for line_name, stations, expected in cases:
            with self.subTest(line_name=line_name, stations=stations):
                actual = align.suggest_new_line_id(line_name, stations, used)
                self.assertEqual(expected, actual)
                used.add(actual or "")

    def test_shijiazhuang_uses_the_live_amap_city_key(self) -> None:
        self.assertEqual("1301", align.AMAP_CITIES["shijiazhuang"])
        self.assertEqual("石家庄", align.AMAP_CITY_NAMES["shijiazhuang"])

    def test_fuzhou_binhai_express_receives_the_stable_f1_id(self) -> None:
        self.assertEqual("3501", align.AMAP_CITIES["fuzhou"])
        self.assertEqual("福州", align.AMAP_CITY_NAMES["fuzhou"])
        self.assertEqual(
            "f1",
            align.suggest_new_line_id(
                "滨海快线", ["福州火车站", "文岭"], set()
            ),
        )
        self.assertEqual(
            "Binhai Express",
            align.name_en_for_line("f1", "滨海快线"),
        )

    def test_taipei_uses_the_live_amap_city_key_and_line_ids(self) -> None:
        self.assertEqual("7101", align.AMAP_CITIES["taipei"])
        self.assertEqual("台北", align.AMAP_CITY_NAMES["taipei"])
        self.assertEqual("taibei", align.AMAP_SOURCE_KEYS["taipei"])
        self.assertEqual(
            "bl",
            align.suggest_new_line_id("台北捷运板南线", ["顶埔", "南港展览馆"], set()),
        )
        self.assertEqual(
            "Bannan Line",
            align.name_en_for_line("bl", "板南线"),
        )

    def test_bootstrap_uses_only_open_amap_metro_stations_in_source_order(self) -> None:
        amap_data = {
            "l": [
                {
                    "ls": "metro-1",
                    "ln": "1号线",
                    "kn": "轨道交通1号线",
                    "cl": "D10195",
                    "st": [
                        {"n": "西站", "sl": "116.8,36.6", "su": "1"},
                        {"n": "未开通站", "sl": "116.9,36.7", "su": "0"},
                        {"n": "东北站", "sl": "117.0,36.8", "su": "1"},
                    ],
                },
                {
                    "ls": "cloud-bus",
                    "ln": "云巴1号线",
                    "kn": "云巴1号线",
                    "cl": "3080B7",
                    "st": [
                        {"n": "云巴甲", "sl": "117.1,36.7", "su": "1"},
                        {"n": "云巴乙", "sl": "117.2,36.8", "su": "1"},
                    ],
                },
            ]
        }

        with mock.patch.object(
            align,
            "get_pinyin_pair",
            side_effect=lambda name: (name, name),
        ):
            city = align.build_city_from_amap("jinan", amap_data)

        self.assertEqual("济南", city["city"])
        self.assertEqual(["1"], [line["id"] for line in city["lines"]])
        line = city["lines"][0]
        self.assertEqual("#D10195", line["color"])
        self.assertEqual(["西站", "东北站"], [s["name"] for s in line["stations"]])
        self.assertLess(line["stations"][0]["x"], line["stations"][1]["x"])
        self.assertGreater(line["stations"][0]["y"], line["stations"][1]["y"])


if __name__ == "__main__":
    unittest.main()
