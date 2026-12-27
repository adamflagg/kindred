"""The script that builds the city list, and the two files it ships: one for the server, one for the map."""

import csv
import importlib.util
import json
import re
from pathlib import Path
from types import ModuleType

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPT_PATH = REPO_ROOT / "scripts" / "data" / "seed_city_coords.py"
MAP_FILE = REPO_ROOT / "frontend" / "src" / "data" / "cityGeo.ts"
SERVER_FILE = REPO_ROOT / "bunking" / "geo_normalizer" / "data" / "us_cities.json"

SPOT = re.compile(r"""^  (['"])(?P<name>.+)\1: \[(?P<lat>-?[\d.]+), (?P<lng>-?[\d.]+)\],$""", re.MULTILINE)


def spots_on_the_map(text: str) -> dict[str, list[float]]:
    return {m["name"]: [float(m["lat"]), float(m["lng"])] for m in SPOT.finditer(text)}


@pytest.fixture
def seed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> ModuleType:
    """The script, writing to a temporary folder."""
    spec = importlib.util.spec_from_file_location("seed_city_coords", SCRIPT_PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module, "OUTPUT_PATH", tmp_path / "cityGeo.ts")
    monkeypatch.setattr(module, "JSON_OUTPUT_PATH", tmp_path / "us_cities.json")
    return module


def run(seed: ModuleType, tmp_path: Path, *towns: tuple[str, str, str, str, str]) -> tuple[dict[str, list[float]], str]:
    """Generate from these (city, state, lat, lng, population) rows: the server's spots, and the map file."""
    source = tmp_path / "towns.csv"
    with source.open("w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(["city", "state_id", "lat", "lng", "population"])
        writer.writerows(towns)
    seed.generate(source)
    coords: dict[str, list[float]] = json.loads(seed.JSON_OUTPUT_PATH.read_text())["coords"]
    return coords, seed.OUTPUT_PATH.read_text()


SMALL = ("Riverside", "CA", "35.5", "-118.5", "1700")
LARGE = ("Riverside", "CA", "38.5", "-122.5", "7500")


@pytest.mark.parametrize("towns", [(SMALL, LARGE), (LARGE, SMALL)], ids=["larger last", "larger first"])
def test_of_two_towns_with_one_name_in_a_state_the_larger_keeps_it(
    seed: ModuleType, tmp_path: Path, towns: tuple[tuple[str, str, str, str, str], ...]
) -> None:
    coords, map_file = run(seed, tmp_path, *towns)

    assert coords["Riverside, CA"] == [38.5, -122.5]
    assert spots_on_the_map(map_file)["Riverside, CA"] == [38.5, -122.5]


def test_a_town_of_the_same_name_in_another_state_is_its_own_place(seed: ModuleType, tmp_path: Path) -> None:
    coords, _ = run(seed, tmp_path, LARGE, ("Riverside", "OH", "39.8", "-84.1", "25000"))

    assert coords["Riverside, CA"] == [38.5, -122.5]
    assert coords["Riverside, OH"] == [39.8, -84.1]


def test_a_city_goes_by_the_name_families_use_and_answers_to_both(seed: ModuleType, tmp_path: Path) -> None:
    coords, map_file = run(
        seed,
        tmp_path,
        ("San Buenaventura", "CA", "34.2", "-119.2", "110000"),
        ("Ventura", "IA", "43.1", "-93.4", "600"),
    )

    data = json.loads(seed.JSON_OUTPUT_PATH.read_text())
    assert data["lookup"] == {"san buenaventura": ["Ventura, CA"], "ventura": ["Ventura, CA", "Ventura, IA"]}
    assert data["location"] == {"Ventura, CA": {"state": "CA"}, "Ventura, IA": {"state": "IA"}}
    assert coords == {"Ventura, CA": [34.2, -119.2], "Ventura, IA": [43.1, -93.4]}
    assert spots_on_the_map(map_file) == coords
    assert "'Ventura, CA': 'CA'" in map_file


def test_running_it_again_changes_nothing_but_the_towns(seed: ModuleType, tmp_path: Path) -> None:
    """The map file ends in lookup helpers the app imports. A run used to drop them."""
    _, map_file = run(seed, tmp_path, LARGE)

    shipped = MAP_FILE.read_text()
    helpers = shipped[shipped.index("/** Lazy-initialized") :]
    assert map_file.endswith(helpers)


class TestTheShippedFiles:
    def test_the_server_and_the_map_put_every_town_in_the_same_spot(self) -> None:
        data = json.loads(SERVER_FILE.read_text())
        listed = {name for names in data["lookup"].values() for name in names}

        assert set(data["coords"]) == listed
        assert data["coords"] == spots_on_the_map(MAP_FILE.read_text())

    @pytest.mark.parametrize("town", ["El Sobrante, CA", "Fairfax, CA"])
    def test_bay_area_towns_are_in_the_bay_area(self, town: str) -> None:
        lat, lng = spots_on_the_map(MAP_FILE.read_text())[town]

        assert 37 < lat < 38.9
        assert -123.1 < lng < -121.2
