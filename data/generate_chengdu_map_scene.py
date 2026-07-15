#!/usr/bin/env python3
"""Backward-compatible Chengdu entry point for the multi-city scene builder."""

from __future__ import annotations

import sys

from generate_city_map_scenes import main


if __name__ == "__main__":
    main(["--city", "chengdu", *sys.argv[1:]])
