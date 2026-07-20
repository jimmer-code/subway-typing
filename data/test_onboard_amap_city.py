from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock


DATA_DIR = Path(__file__).resolve().parent
if str(DATA_DIR) not in sys.path:
    sys.path.insert(0, str(DATA_DIR))

import onboard_amap_city as onboarding


class OnboardAmapCityTests(unittest.TestCase):
    def test_existing_city_does_not_need_a_bootstrap_only_name_entry(self) -> None:
        with mock.patch.object(onboarding.align, "AMAP_CITY_NAMES", {}):
            onboarding.preflight_city("wuhan")

    def test_dry_run_is_network_free_and_reports_resume_plan(self) -> None:
        with (
            mock.patch.object(
                onboarding.align,
                "fetch_amap",
                side_effect=AssertionError("dry-run fetched Amap"),
            ),
            mock.patch.object(
                onboarding.boundaries,
                "generate_boundaries",
                side_effect=AssertionError("dry-run fetched a boundary"),
            ),
            mock.patch.object(
                onboarding.scenes,
                "generate_city",
                side_effect=AssertionError("dry-run fetched OSM"),
            ),
        ):
            report = onboarding.onboard_city("jinan", dry_run=True)

        self.assertEqual("amap", report["stationSource"])
        self.assertEqual("verify-existing", report["metroAction"])
        self.assertEqual(
            ["metro", "boundary", "scene", "package-and-validate"],
            report["steps"],
        )

    def test_missing_metro_is_bootstrapped_from_amap_then_packaged(self) -> None:
        city_data = {
            "city": "测试城",
            "cityPinyin": "testcity",
            "lines": [],
            "transfers": [],
        }
        manifest = {"scenes": {"testcity": {}}}
        with tempfile.TemporaryDirectory() as temporary_directory:
            metro_path = Path(temporary_directory) / "testcity-metro.json"
            with (
                mock.patch.object(onboarding, "preflight_city"),
                mock.patch.object(onboarding, "metro_path", return_value=metro_path),
                mock.patch.object(onboarding.align, "fetch_amap", return_value={}) as fetch,
                mock.patch.object(
                    onboarding.align,
                    "build_city_from_amap",
                    return_value=city_data,
                ) as build,
                mock.patch.object(onboarding.boundaries, "generate_boundaries") as boundary,
                mock.patch.object(onboarding.scenes, "generate_city") as generate,
                mock.patch.object(
                    onboarding.scenes,
                    "sync_existing_scene_artifacts",
                    return_value=manifest,
                ) as package,
                mock.patch.object(onboarding.scenes, "validate_existing_city") as validate,
            ):
                report = onboarding.onboard_city("testcity")

            self.assertEqual(city_data, json.loads(metro_path.read_text(encoding="utf-8")))

        self.assertEqual("bootstrap", report["metroAction"])
        fetch.assert_called_once_with("testcity")
        build.assert_called_once_with("testcity", {})
        boundary.assert_called_once_with(("testcity",))
        generate.assert_called_once_with("testcity", False)
        package.assert_called_once_with()
        validate.assert_called_once_with("testcity", manifest)


if __name__ == "__main__":
    unittest.main()
