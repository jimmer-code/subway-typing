#!/usr/bin/env python3
"""Run the resumable new-city pipeline with Amap as station authority.

The small amount of city-specific configuration is intentionally reviewed in
source first. This command then bootstraps or verifies metro data, generates the
homepage boundary, builds the OSM geometry scene, and packages every scene.
It never invokes the legacy OSM station-data workflow.
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

import align_metro_to_amap as align
import generate_city_boundaries as boundaries
import generate_city_map_scenes as scenes


ROOT = Path(__file__).resolve().parents[1]
FRONTEND_CITY_REGISTRY = ROOT / "src" / "lib" / "metro-data.ts"
PIPELINE_STEPS = ("metro", "boundary", "scene", "package-and-validate")


def metro_path(city: str) -> Path:
    return align.DATA_DIR / f"{city}-metro.json"


def frontend_registration_errors(city: str) -> list[str]:
    try:
        source = FRONTEND_CITY_REGISTRY.read_text(encoding="utf-8")
    except OSError as error:
        return [f"cannot read {FRONTEND_CITY_REGISTRY}: {error}"]

    errors = []
    if f'@/data/{city}-metro.json' not in source:
        errors.append(f"metro-data.ts has no {city} JSON import")
    if not re.search(rf"^\s*{re.escape(city)}:\s*\w+Data", source, re.MULTILINE):
        errors.append(f"metro-data.ts cityMap has no {city} entry")
    if not re.search(rf'id:\s*["\']{re.escape(city)}["\']', source):
        errors.append(f"CITY_ORDER has no {city} entry")
    return errors


def preflight_city(city: str) -> None:
    errors = []
    if city not in align.AMAP_CITIES:
        errors.append(f"AMAP_CITIES has no {city} adcode")
    if not metro_path(city).exists() and city not in align.AMAP_CITY_NAMES:
        errors.append(f"AMAP_CITY_NAMES has no Chinese name for {city}")
    if city != "shenzhen" and city not in boundaries.CITY_ADCODES:
        errors.append(f"CITY_ADCODES has no boundary adcode for {city}")
    if city not in scenes.CITY_SCENE_CONFIG:
        errors.append(f"CITY_SCENE_CONFIG has no geometry/context config for {city}")
    errors.extend(frontend_registration_errors(city))
    if errors:
        raise RuntimeError(
            f"{city} onboarding preflight failed:\n- " + "\n- ".join(errors)
        )


def amap_drift(summary: dict) -> list[str]:
    drift = list(summary.get("unmatched_lines") or [])
    for line in summary.get("lines") or []:
        if line.get("renamed") or line.get("added") or line.get("removed"):
            drift.append(str(line.get("line") or "unknown line"))
    return drift


def onboarding_report(city: str) -> dict:
    return {
        "city": city,
        "stationSource": "amap",
        "metroAction": "verify-existing" if metro_path(city).exists() else "bootstrap",
        "steps": list(PIPELINE_STEPS),
    }


def onboard_city(
    city: str,
    *,
    refresh: bool = False,
    dry_run: bool = False,
) -> dict:
    """Run or preview one idempotent city-onboarding pass."""

    preflight_city(city)
    report = onboarding_report(city)
    if dry_run:
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return report

    path = metro_path(city)
    if path.exists():
        print(f"verifying existing {city} metro data against Amap...")
        summary = align.align_city(city, dry_run=True, add_missing=False)
        align.print_summary(summary)
        drift = amap_drift(summary)
        if drift:
            raise RuntimeError(
                f"{city} metro data has Amap drift in {', '.join(drift)}; "
                "review align_metro_to_amap.py --city first, then resume onboarding"
            )
    else:
        print(f"bootstrapping {city} line and station data from Amap...")
        city_data = align.build_city_from_amap(city, align.fetch_amap(city))
        path.write_text(
            json.dumps(city_data, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        print(f"wrote {path}")

    if city != "shenzhen":
        boundaries.generate_boundaries((city,))
    scenes.generate_city(city, refresh)
    manifest = scenes.sync_existing_scene_artifacts()
    scenes.validate_existing_city(city, manifest)
    print(f"{city} onboarding pipeline complete")
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Bootstrap and package one Amap-authoritative city"
    )
    parser.add_argument("--city", required=True, choices=tuple(align.AMAP_CITIES))
    parser.add_argument(
        "--refresh",
        action="store_true",
        help="Ignore this city's existing Overpass cache",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Check registrations and print the plan without network or writes",
    )
    args = parser.parse_args(argv)
    onboard_city(args.city, refresh=args.refresh, dry_run=args.dry_run)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
