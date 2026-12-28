"""schools.json: a name the state gives to several schools keeps every place it stands for."""

from __future__ import annotations

from typing import Any

from scripts.data.seed_school_coords import build_json


def _school(name: str, city: str, lat: float) -> dict[str, Any]:
    return {"name": name, "city": city, "state": "CA", "lat": lat, "lon": -122.0}


def test_the_other_places_of_a_repeated_name_are_kept() -> None:
    public = [
        _school("PEARMAIN MIDDLE", "Ambervale", 38.0),
        _school("Pearmain Middle", "Bramblewick", 38.123456),
        _school("Saltbox Middle", "Ambervale", 38.2),
    ]
    data = build_json(public, [_school("Pearmain Middle", "Larkmoor", 39.0)])
    assert data["more_places"] == {
        "Pearmain Middle": [
            {"city": "Bramblewick", "coords": [38.1235, -122.0]},
            {"city": "Larkmoor", "coords": [39.0, -122.0]},
        ]
    }


def test_the_first_place_stays_the_one_the_map_uses() -> None:
    data = build_json([_school("Pearmain Middle", "Ambervale", 38.0), _school("Pearmain Middle", "Larkmoor", 39.0)])
    assert data["coords"]["Pearmain Middle"] == [38.0, -122.0]
    assert data["location"]["Pearmain Middle"] == {"city": "Ambervale", "state": "CA"}


def test_a_school_listed_twice_at_one_spot_is_one_place() -> None:
    data = build_json(
        [_school("Pearmain Middle", "Ambervale", 38.0), _school("Pearmain Middle", "Ambervale", 38.00001)]
    )
    assert data["more_places"] == {}


def test_the_s_after_an_apostrophe_stays_small() -> None:
    data = build_json([_school("PEARMAIN'S MIDDLE", "Ambervale", 38.0), _school("O'FARRELL HIGH", "Ambervale", 38.1)])
    assert data["lookup"]["pearmain's middle"] == "Pearmain's Middle"
    assert data["lookup"]["o'farrell high"] == "O'Farrell High"
