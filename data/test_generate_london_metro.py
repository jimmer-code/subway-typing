from __future__ import annotations

import unittest

import generate_london_metro as london


class LondonMetroGeneratorTests(unittest.TestCase):
    def test_english_target_ignores_case_spaces_and_punctuation(self) -> None:
        self.assertEqual(
            "kingscrossstpancras",
            london.english_input_target("King's Cross St. Pancras"),
        )
        self.assertEqual(
            "hammersmithhcline",
            london.english_input_target("Hammersmith (H&C Line)"),
        )

    def test_station_display_name_keeps_useful_qualifiers(self) -> None:
        self.assertEqual(
            "Edgware Road (Circle Line)",
            london.station_display_name(
                "Edgware Road (Circle Line) Underground Station"
            ),
        )

    def test_line_registry_covers_all_current_underground_lines(self) -> None:
        self.assertEqual(11, len(london.LINE_COLORS))
        self.assertEqual(set(london.LINE_COLORS), set(london.LINE_CODES))


if __name__ == "__main__":
    unittest.main()
