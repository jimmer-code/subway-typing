import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import generate_city_boundaries as boundaries


class TargetedBoundaryGenerationTests(unittest.TestCase):
    def test_hong_kong_uses_the_sar_boundary(self) -> None:
        self.assertEqual("810000", boundaries.CITY_ADCODES["hongkong"])

    def test_shijiazhuang_uses_the_prefecture_boundary(self) -> None:
        self.assertEqual("130100", boundaries.CITY_ADCODES["shijiazhuang"])

    def test_fuzhou_uses_the_prefecture_boundary(self) -> None:
        self.assertEqual("350100", boundaries.CITY_ADCODES["fuzhou"])

    def test_london_uses_the_greater_london_osm_boundary(self) -> None:
        self.assertEqual(
            "Greater London, United Kingdom",
            boundaries.CITY_OSM_QUERIES["london"],
        )
        self.assertIn("london", boundaries.SUPPORTED_CITIES)

    def test_taipei_uses_the_osm_boundary(self) -> None:
        self.assertEqual(
            "Taipei, Taiwan",
            boundaries.CITY_OSM_QUERIES["taipei"],
        )
        self.assertIn("taipei", boundaries.SUPPORTED_CITIES)

    def test_targeted_generation_preserves_unselected_cities(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            output_path = Path(directory) / "city-boundaries.json"
            output_path.write_text(
                json.dumps({"beijing": {"source": "existing"}}),
                encoding="utf-8",
            )

            with mock.patch.object(
                boundaries,
                "build_city",
                return_value={"source": "jinan-amap-aligned"},
            ) as build_city:
                result = boundaries.generate_boundaries(("jinan",), output_path)

            self.assertEqual(
                result,
                {
                    "beijing": {"source": "existing"},
                    "jinan": {"source": "jinan-amap-aligned"},
                },
            )
            build_city.assert_called_once_with("jinan", "370100")


if __name__ == "__main__":
    unittest.main()
