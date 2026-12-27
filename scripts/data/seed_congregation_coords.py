#!/usr/bin/env python3
"""Seed congregations.json with Bay Area Jewish congregations.

Creates a curated list of Bay Area congregations with coordinates
for the geo normalizer lookup. The frontend map keeps its own copy of the
coordinates in frontend/src/data/congregationGeo.ts: change both.

A name in SHARED_NAMES (bunking/geo_normalizer/shared_congregations.py) needs the spot of the
building, not the middle of its town: which families are near is measured from it.

Data sources:
- Manually curated from publicly available synagogue directories
- Coordinates from Google Maps / OpenStreetMap

Usage:
    uv run python scripts/data/seed_congregation_coords.py

This script is idempotent - running it again will overwrite the existing file.
"""

import json
from pathlib import Path
from typing import Any

# Output path
OUTPUT_PATH = Path(__file__).parent.parent.parent / "bunking" / "geo_normalizer" / "data" / "congregations.json"

# Bay Area Jewish congregations with coordinates and location metadata
# Organized by region for maintainability
# Format: name -> {"coords": [lat, lon], "city": city, "state": state, "aliases": [other names]}
# One entry per synagogue: two entries for one place show it to staff as two rows.
CONGREGATIONS: dict[str, dict[str, Any]] = {
    # ========== SAN FRANCISCO ==========
    "Congregation Beth Sholom": {
        "coords": [37.7830, -122.4681],
        "city": "San Francisco",
        "state": "CA",
        "aliases": ["Beth Shalom San Francisco"],
    },
    "Congregation Emanu-El": {
        "coords": [37.7874, -122.4597],
        "city": "San Francisco",
        "state": "CA",
        "aliases": ["Temple Emanu-El", "Emanuel", "Emanuel El", "Eman-ul"],
    },
    "Congregation Ner Tamid": {"coords": [37.7488, -122.4790], "city": "San Francisco", "state": "CA"},
    "Congregation Sha'ar Zahav": {"coords": [37.7606, -122.4269], "city": "San Francisco", "state": "CA"},
    "Congregation Sherith Israel": {"coords": [37.7885, -122.4285], "city": "San Francisco", "state": "CA"},
    "Or Shalom Jewish Community": {
        "coords": [37.7470, -122.4530],
        "city": "San Francisco",
        "state": "CA",
        "aliases": ["Or Shalom", "Or Shalom Community", "Or Sholom", "0r Shalom"],
    },
    "Congregation Am Tikvah": {"coords": [37.7131, -122.4745], "city": "San Francisco", "state": "CA"},
    "The Kitchen": {"coords": [37.7749, -122.4194], "city": "San Francisco", "state": "CA"},
    # ========== MARIN COUNTY ==========
    "Congregation Kol Shofar": {
        "coords": [37.9249, -122.5339],
        "city": "Tiburon",
        "state": "CA",
        "aliases": ["Kol Shofar Marin", "Kol Shofer"],
    },
    "Congregation Rodef Sholom": {
        "coords": [37.9735, -122.5311],
        "city": "San Rafael",
        "state": "CA",
        "aliases": ["Rodef Shalom", "Rodef", "Rodef Sholom Marin", "Rodef Shalom Marin", "Rodesh Shalom San Rafael"],
    },
    "Marin Jewish Community Center": {"coords": [37.9400, -122.5200], "city": "San Rafael", "state": "CA"},
    "Temple Isaiah": {"coords": [37.8888, -122.1364], "city": "Lafayette", "state": "CA"},
    # ========== PENINSULA ==========
    "Congregation Beth Am": {
        "coords": [37.3927, -122.1454],
        "city": "Los Altos Hills",
        "state": "CA",
        "aliases": ["Beth Am Palo Alto"],
    },
    "Congregation Beth David": {"coords": [37.2924, -122.0180], "city": "Saratoga", "state": "CA"},
    "Congregation Beth Jacob": {"coords": [37.4572, -122.2411], "city": "Redwood City", "state": "CA"},
    "Congregation Emeth": {"coords": [37.1340, -121.6582], "city": "Morgan Hill", "state": "CA"},
    "Congregation Kol Emeth": {
        "coords": [37.3965, -122.1328],
        "city": "Palo Alto",
        "state": "CA",
        "aliases": ["Kol Emeth Los Altos", "Kohl Emet"],
    },
    "Congregation Etz Chayim": {"coords": [37.4112, -122.1120], "city": "Palo Alto", "state": "CA"},
    "Keddem Congregation": {"coords": [37.4550, -122.1730], "city": "Palo Alto", "state": "CA"},
    "Peninsula Sinai Congregation": {"coords": [37.5408, -122.2722], "city": "Foster City", "state": "CA"},
    "Peninsula Temple Beth El": {
        "coords": [37.5467, -122.3226],
        "city": "San Mateo",
        "state": "CA",
        "aliases": ["Beth El San Mateo", "PTBE"],
    },
    "Peninsula Temple Sholom": {
        "coords": [37.5841, -122.3661],
        "city": "Burlingame",
        "state": "CA",
        "aliases": ["Peninsula Temple Shalom"],
    },
    # ========== EAST BAY ==========
    "Beth Jacob Oakland": {"coords": [37.8042, -122.2303], "city": "Oakland", "state": "CA"},
    "Chabad of the East Bay": {"coords": [37.8716, -122.2727], "city": "Berkeley", "state": "CA"},
    "Congregation Beth El": {"coords": [37.8840, -122.2667], "city": "Berkeley", "state": "CA"},
    "Congregation Beth Israel": {"coords": [37.8661, -122.2779], "city": "Berkeley", "state": "CA"},
    "Congregation B'nai Israel": {"coords": [37.9101, -122.0652], "city": "Walnut Creek", "state": "CA"},
    "Congregation B'nai Shalom": {
        "coords": [37.9101, -122.0652],
        "city": "Walnut Creek",
        "state": "CA",
        "aliases": ["B'nai Sholom"],
    },
    "Congregation B'nai Tikvah": {
        "coords": [37.9101, -122.0652],
        "city": "Walnut Creek",
        "state": "CA",
        "aliases": ["Bnei Tikvah"],
    },
    "Congregation Netivot Shalom": {
        "coords": [37.8716, -122.2727],
        "city": "Berkeley",
        "state": "CA",
        "aliases": ["Netivot", "Netivot Sholom"],
    },
    "Kehilla Community Synagogue": {
        "coords": [37.8202, -122.2438],
        "city": "Piedmont",
        "state": "CA",
        "aliases": ["Kehilla", "Kehilla Oakland", "Kehilla Community Synagogue Oakland"],
    },
    "Chochmat HaLev": {
        "coords": [37.8537, -122.2635],
        "city": "Berkeley",
        "state": "CA",
        "aliases": ["Chochmat Chlaev"],
    },
    "Or Chadash": {"coords": [37.6624, -121.8747], "city": "Pleasanton", "state": "CA"},
    "Temple Beth Abraham": {"coords": [37.8044, -122.2712], "city": "Oakland", "state": "CA"},
    "Temple Beth Hillel": {"coords": [37.9769, -122.3146], "city": "Richmond", "state": "CA"},
    "Temple Beth Sholom": {"coords": [37.2938, -121.8747], "city": "San Jose", "state": "CA"},
    "Temple Israel": {"coords": [37.7378, -122.2421], "city": "Alameda", "state": "CA"},
    "Temple Sinai": {"coords": [37.8167, -122.2643], "city": "Oakland", "state": "CA"},
    "Tri-Valley Cultural Jews": {"coords": [37.6624, -121.8747], "city": "Pleasanton", "state": "CA"},
    # ========== SOUTH BAY ==========
    "Congregation Shir Hadash": {
        "coords": [37.2358, -121.9624],
        "city": "Los Gatos",
        "state": "CA",
        "aliases": ["Shir Hadash San Jose", "Shir Hadesh"],
    },
    "Congregation Sinai": {"coords": [37.2973, -121.9106], "city": "San Jose", "state": "CA"},
    "Temple Emanu-El San Jose": {"coords": [37.3403, -121.9205], "city": "San Jose", "state": "CA"},
    # ========== SANTA CRUZ ==========
    "Temple Beth El Aptos": {
        "coords": [36.9909, -121.9298],
        "city": "Aptos",
        "state": "CA",
        "aliases": ["Beth El Santa Cruz"],
    },
    # ========== NAPA / SONOMA ==========
    "Congregation Ner Shalom": {
        "coords": [38.3278, -122.7064],
        "city": "Cotati",
        "state": "CA",
        "aliases": ["Ner Sholom"],
    },
    "Congregation Beth Ami": {"coords": [38.4435, -122.6659], "city": "Santa Rosa", "state": "CA"},
    "Congregation Shomrei Torah": {"coords": [38.4327, -122.6908], "city": "Santa Rosa", "state": "CA"},
    # ========== SACRAMENTO ==========
    "Congregation B'nai Israel Sacramento": {"coords": [38.5465, -121.5086], "city": "Sacramento", "state": "CA"},
    "Congregation Beth Shalom Sacramento": {"coords": [38.6100, -121.3452], "city": "Sacramento", "state": "CA"},
    # ========== LOS ANGELES AREA ==========
    "Congregation Beth Am Los Angeles": {"coords": [34.0581, -118.3765], "city": "Los Angeles", "state": "CA"},
    "IKAR": {"coords": [34.0522, -118.2437], "city": "Los Angeles", "state": "CA"},
    "Kehillat Israel": {
        "coords": [34.0489, -118.5345],
        "city": "Pacific Palisades",
        "state": "CA",
        "aliases": ["Kehillat Israel Los Angeles"],
    },
    "Stephen Wise Temple": {
        "coords": [34.0903, -118.4643],
        "city": "Los Angeles",
        "state": "CA",
        "aliases": ["Stephen S. Wise Temple"],
    },
    "Temple Beth Am": {"coords": [34.0581, -118.3765], "city": "Los Angeles", "state": "CA"},
    "Temple Isaiah Los Angeles": {"coords": [34.0479, -118.4150], "city": "Los Angeles", "state": "CA"},
    "Temple Israel of Hollywood": {"coords": [34.1013, -118.3492], "city": "Los Angeles", "state": "CA"},
    "Temple of the Arts": {"coords": [34.0522, -118.2437], "city": "Los Angeles", "state": "CA"},
    "Wilshire Boulevard Temple": {
        "coords": [34.0579, -118.3110],
        "city": "Los Angeles",
        "state": "CA",
        "aliases": ["Wilshire Blvd Temple"],
    },
}


def build_json() -> dict[str, Any]:
    """Build the congregations.json structure with lookup + coords + location."""
    lookup: dict[str, str] = {}
    coords: dict[str, list[float]] = {}
    location: dict[str, dict[str, str]] = {}

    for name, info in CONGREGATIONS.items():
        lower = name.lower()
        if lower not in lookup:
            lookup[lower] = name
            coords[name] = [round(info["coords"][0], 4), round(info["coords"][1], 4)]
            location[name] = {"city": info["city"], "state": info["state"]}

        # Also add common variations without prefix
        for prefix in ("Congregation ", "Temple "):
            if name.startswith(prefix):
                short = name[len(prefix) :]
                short_lower = short.lower()
                if short_lower not in lookup:
                    lookup[short_lower] = name

    # Last, so another congregation's own name is never taken by an alias
    for name, info in CONGREGATIONS.items():
        for alias in info.get("aliases", ()):
            lookup.setdefault(alias.lower(), name)

    print(f"Total: {len(lookup)} entries in lookup, {len(coords)} with coordinates")
    print(f"  {len(location)} entries with location metadata")

    return {
        "lookup": dict(sorted(lookup.items())),
        "coords": dict(sorted(coords.items())),
        "location": dict(sorted(location.items())),
    }


def main() -> None:
    """Main entry point."""
    data = build_json()

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_PATH, "w") as f:
        json.dump(data, f, indent=2)

    file_size = OUTPUT_PATH.stat().st_size / 1024
    print(f"Wrote {OUTPUT_PATH} ({file_size:.1f}KB)")


if __name__ == "__main__":
    main()
