from __future__ import annotations

import json
import unittest
from pathlib import Path

from hongkong_jyutping import (
    HONGKONG_JYUTPING,
    apply_hongkong_jyutping,
)


class HongKongJyutpingTests(unittest.TestCase):
    def test_reviewed_mapping_exactly_covers_current_unique_stations(self) -> None:
        path = (
            Path(__file__).resolve().parents[1]
            / "src"
            / "data"
            / "hongkong-metro.json"
        )
        data = json.loads(path.read_text(encoding="utf-8"))
        station_names = {
            station["name"]
            for line in data["lines"]
            for station in line["stations"]
        }

        self.assertEqual(97, len(station_names))
        self.assertEqual(station_names, HONGKONG_JYUTPING.keys())

        apply_hongkong_jyutping(data["lines"])
        for line in data["lines"]:
            for station in line["stations"]:
                self.assertRegex(station["jyutping"], r"^[a-z]+$")
                self.assertRegex(
                    station["fullJyutping"],
                    r"^[a-z]+[1-6](?: [a-z]+[1-6])*$",
                )


if __name__ == "__main__":
    unittest.main()
