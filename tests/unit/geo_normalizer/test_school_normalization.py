"""Tests for school name normalization using canonical lookup.

Tests that normalize_school_value() uses a canonical JSON lookup
(like cities) for exact and fuzzy matching, falling back to the
original value for unknown schools.
"""

import json
import re
from importlib.resources import files
from pathlib import Path

import pytest

from bunking.geo_normalizer.normalizer import (
    _NO_ANSWERS,
    is_no_answer,
    normalize_school_value,
    normalize_values,
)

NO_ANSWER_CASES = Path(__file__).resolve().parents[3] / "tests" / "fixtures" / "no_answer_cases.json"


class TestSchoolCanonicalLookup:
    """Tests for school canonical lookup from schools.json."""

    def test_school_lookup_loads_successfully(self) -> None:
        """The school lookup should load without errors."""
        from bunking.geo_normalizer.normalizer import _load_school_lookup

        lookup, coords = _load_school_lookup()

        assert isinstance(lookup, dict)
        assert isinstance(coords, dict)
        assert len(lookup) > 0

    def test_school_lookup_contains_known_schools(self) -> None:
        """School lookup should contain well-known California schools."""
        from bunking.geo_normalizer.normalizer import _load_school_lookup

        lookup, _ = _load_school_lookup()

        # Should contain common school name patterns (lowercase keys)
        # At least a few well-known schools should be present
        assert len(lookup) > 100  # California has thousands of schools

    @pytest.mark.parametrize("typed", ["America's Finest Charter", "AMERICA'S FINEST CHARTER"])
    def test_the_s_after_an_apostrophe_is_small(self, typed: str) -> None:
        assert normalize_school_value(typed) == "America's Finest Charter"

    def test_no_name_in_the_school_file_has_a_capital_s_after_an_apostrophe(self) -> None:
        data = json.loads(files("bunking.geo_normalizer.data").joinpath("schools.json").read_text())
        names = {*data["lookup"].values(), *data["coords"], *data["location"], *data["more_places"]}

        assert sorted(name for name in names if re.search(r"[a-z]['’]S\b", name)) == []

    def test_school_coords_has_lat_lng(self) -> None:
        """School coords should contain [lat, lng] pairs."""
        from bunking.geo_normalizer.normalizer import _load_school_lookup

        _, coords = _load_school_lookup()

        if len(coords) > 0:
            first_key = next(iter(coords))
            coord = coords[first_key]
            assert isinstance(coord, list)
            assert len(coord) == 2
            # Lat should be roughly California range
            assert 32 < coord[0] < 42
            assert -125 < coord[1] < -114


class TestSchoolNormalizationWithLookup:
    """Tests for normalize_school_value() with canonical lookup."""

    def test_exact_match_returns_canonical(self) -> None:
        """Exact match (case-insensitive) returns canonical spelling."""
        from bunking.geo_normalizer.normalizer import normalize_school_value

        # A school that exists in the lookup should return canonical form
        result = normalize_school_value("riverside elementary")
        # Should return proper-cased version if in lookup, or cleaned original
        assert result != ""
        assert result == result.strip()

    def test_empty_string_returns_empty(self) -> None:
        """Empty/whitespace input returns empty string."""
        from bunking.geo_normalizer.normalizer import normalize_school_value

        assert normalize_school_value("") == ""
        assert normalize_school_value("   ") == ""
        assert normalize_school_value("n/a") == ""

    def test_unknown_school_falls_through(self) -> None:
        """Unknown schools not in lookup should fall through to original."""
        from bunking.geo_normalizer.normalizer import normalize_school_value

        # Completely made-up school name
        result = normalize_school_value("Xyzzy Academy of Quantum Basketweaving")
        assert result == "Xyzzy Academy of Quantum Basketweaving"

    def test_fuzzy_match_corrects_typo(self) -> None:
        """Fuzzy matching should correct school name typos."""
        from bunking.geo_normalizer.normalizer import (
            _load_school_lookup,
            normalize_school_value,
        )

        lookup, _ = _load_school_lookup()
        if len(lookup) == 0:
            return  # Skip if no data

        # Get a real school name and create a typo
        canonical = next(iter(lookup.values()))
        # Add a typo (swap two adjacent characters)
        if len(canonical) > 4:
            typo = canonical[:2] + canonical[3] + canonical[2] + canonical[4:]
            result = normalize_school_value(typo)
            # Should correct to canonical or at least return something
            assert result != ""

    def test_school_threshold_is_85(self) -> None:
        """School fuzzy match uses threshold 85 (same as cities).

        Token overlap filter prevents false positives, so 85 is safe
        while still catching abbreviations like "Elem" vs "Elementary".
        Manual typo mappings in schools.json handle edge cases.
        """
        from bunking.geo_normalizer.normalizer import SCHOOL_FUZZY_THRESHOLD

        assert SCHOOL_FUZZY_THRESHOLD == 85


class TestSchoolNormalizationBulk:
    """Tests for normalize_schools() bulk normalization with lookup."""

    def test_schools_uses_canonical_lookup(self) -> None:
        """normalize_schools should use canonical lookup, not just clustering."""
        from bunking.geo_normalizer import normalize_schools
        from bunking.geo_normalizer.normalizer import _load_school_lookup

        lookup, _ = _load_school_lookup()
        if len(lookup) == 0:
            return  # Skip if no data

        # Get a real school name from the lookup
        lower_key = next(iter(lookup.keys()))
        canonical_name = lookup[lower_key]

        # Normalize with a case variation
        result = normalize_schools([canonical_name.upper()])
        upper_key = canonical_name.upper()

        assert upper_key in result
        assert result[upper_key]["canonical"] == canonical_name

    def test_unknown_schools_still_cluster(self) -> None:
        """Schools not in lookup still cluster by similarity (same casing)."""
        from bunking.geo_normalizer import normalize_schools

        # Same casing variants cluster; different-cased unknowns may not
        # because token_sort_ratio is case-sensitive
        result = normalize_schools(
            [
                "Xyzzy Academy of Fine Arts",
                "Xyzzy Academy of Fine Arts",
                "Xyzzy Academy Of Fine Arts",
            ]
        )

        # All should cluster together (same case, minor variation)
        canonical = result["Xyzzy Academy of Fine Arts"]["canonical"]
        assert result["Xyzzy Academy Of Fine Arts"]["canonical"] == canonical

    def test_distinct_canonical_schools_not_merged(self) -> None:
        """Two schools that are distinct canonical entries must not be merged.

        Park Day School and Mark Day School are both in schools.json as separate
        canonical entries. Even though token_sort_ratio("Mark Day School",
        "Park Day School") ~ 85.7, they must remain distinct because the
        per-value lookup resolved them to different canonical entries.
        """
        from bunking.geo_normalizer import normalize_schools

        result = normalize_schools(["Park Day School", "Mark Day School"])

        assert result["Park Day School"]["canonical"] == "Park Day School"
        assert result["Mark Day School"]["canonical"] == "Mark Day School"
        # They must NOT be merged into the same canonical
        assert result["Park Day School"]["canonical"] != result["Mark Day School"]["canonical"]

    def test_canonical_match_skips_clustering(self) -> None:
        """Values that matched distinct canonical entries should never be clustered.

        Even with typo variants, if the per-value lookup resolves two inputs to
        different canonical entries, the clustering step must not re-merge them.
        """
        from bunking.geo_normalizer import normalize_schools

        # Both resolve via lookup to distinct canonical names
        # Adding case variation to verify lookup still works
        result = normalize_schools(["park day school", "mark day school"])

        park_canonical = result["park day school"]["canonical"]
        mark_canonical = result["mark day school"]["canonical"]

        assert park_canonical == "Park Day School"
        assert mark_canonical == "Mark Day School"
        assert park_canonical != mark_canonical

    def test_canonical_and_unknown_mixed(self) -> None:
        """Mix of canonical-matched and unknown schools normalizes correctly.

        Canonical-matched schools keep their lookup result.
        Unknown schools still get clustered among themselves.
        """
        from bunking.geo_normalizer import normalize_schools

        result = normalize_schools(
            [
                "Park Day School",
                "Mark Day School",
                "Xyzzy Academy",
                "Xyzzy Academy",
            ]
        )

        # Canonical schools stay separate
        assert result["Park Day School"]["canonical"] == "Park Day School"
        assert result["Mark Day School"]["canonical"] == "Mark Day School"
        # Unknown school clusters with itself
        assert result["Xyzzy Academy"]["canonical"] == "Xyzzy Academy"


class TestSchoolGradeAnnotationStripping:
    """Tests for strip_school_grade_annotation() which removes grade info from school names.

    Parents often write "Highland (2nd)" meaning "Highland school, 2nd grade".
    The grade annotation must be stripped before matching to avoid false positives.
    """

    def test_parenthesized_ordinal_grade(self) -> None:
        """Strip parenthesized ordinal grades like (2nd), (3rd)."""
        from bunking.geo_normalizer.normalizer import strip_school_grade_annotation

        assert strip_school_grade_annotation("Highland (2nd)") == "Highland"
        assert strip_school_grade_annotation("Highland (3rd)") == "Highland"
        assert strip_school_grade_annotation("Highland (1st)") == "Highland"
        assert strip_school_grade_annotation("Highland (4th)") == "Highland"
        assert strip_school_grade_annotation("Highland (5th)") == "Highland"
        assert strip_school_grade_annotation("Highland (12th)") == "Highland"

    def test_parenthesized_grade_with_word(self) -> None:
        """Strip parenthesized grade annotations with 'grade' word."""
        from bunking.geo_normalizer.normalizer import strip_school_grade_annotation

        assert strip_school_grade_annotation("Highland (3rd grade)") == "Highland"
        assert strip_school_grade_annotation("Highland (2nd grade)") == "Highland"

    def test_parenthesized_kindergarten(self) -> None:
        """Strip parenthesized kindergarten variants."""
        from bunking.geo_normalizer.normalizer import strip_school_grade_annotation

        assert strip_school_grade_annotation("Highland (K)") == "Highland"
        assert strip_school_grade_annotation("Highland (Kindergarten)") == "Highland"
        assert strip_school_grade_annotation("Highland (Pre-K)") == "Highland"
        assert strip_school_grade_annotation("Highland (TK)") == "Highland"

    def test_parenthesized_grade_range(self) -> None:
        """Strip parenthesized grade ranges like (K-5), (3rd-5th)."""
        from bunking.geo_normalizer.normalizer import strip_school_grade_annotation

        assert strip_school_grade_annotation("Highland (K-5)") == "Highland"
        assert strip_school_grade_annotation("Highland (3rd-5th)") == "Highland"

    def test_suffix_grade_without_parens(self) -> None:
        """Strip trailing grade suffixes without parentheses."""
        from bunking.geo_normalizer.normalizer import strip_school_grade_annotation

        assert strip_school_grade_annotation("Highland 2nd grade") == "Highland"
        assert strip_school_grade_annotation("Highland 2nd") == "Highland"

    def test_preserve_2nd_street_elementary(self) -> None:
        """'2nd Street Elementary' must NOT be stripped - 2nd is part of the name."""
        from bunking.geo_normalizer.normalizer import strip_school_grade_annotation

        assert strip_school_grade_annotation("2nd Street Elementary") == "2nd Street Elementary"

    def test_preserve_non_grade_parens(self) -> None:
        """Non-grade parenthesized info must NOT be stripped."""
        from bunking.geo_normalizer.normalizer import strip_school_grade_annotation

        # Abbreviation in parens
        assert strip_school_grade_annotation("Oakland School of Arts (OSA)") == "Oakland School of Arts (OSA)"

    def test_no_change_when_no_annotation(self) -> None:
        """School names without grade annotations are unchanged."""
        from bunking.geo_normalizer.normalizer import strip_school_grade_annotation

        assert strip_school_grade_annotation("Highland Elementary") == "Highland Elementary"
        assert strip_school_grade_annotation("Leland High") == "Leland High"


class TestSchoolNormalizationGradeAnnotation:
    """End-to-end tests for grade annotation handling in normalize_school_value().

    These tests verify the full pipeline: grade stripping + fuzzy matching
    produces correct results and prevents false positives.
    """

    def test_highland_2nd_does_not_match_leland_high(self) -> None:
        """'Highland (2nd)' must NOT fuzzy-match to 'Leland High'.

        This is the original bug: grade annotation '(2nd)' was not stripped,
        and after RapidFuzz processing, 'Highland' matched 'Leland High' at 84%.
        """
        from bunking.geo_normalizer.normalizer import normalize_school_value

        result = normalize_school_value("Highland (2nd)")
        assert result != "Leland High"

    def test_highland_bare_does_not_match_leland_high(self) -> None:
        """'Highland' alone must NOT fuzzy-match to 'Leland High'.

        Even without grade annotation, single-word 'Highland' should not match
        'Leland High' because they don't share a meaningful token.
        """
        from bunking.geo_normalizer.normalizer import normalize_school_value

        result = normalize_school_value("Highland")
        assert result != "Leland High"

    def test_leland_high_still_matches(self) -> None:
        """'Leland High' should still resolve to itself (exact match)."""
        from bunking.geo_normalizer.normalizer import normalize_school_value

        assert normalize_school_value("Leland High") == "Leland High"

    def test_highland_elementary_still_matches(self) -> None:
        """'Highland Elementary' should still resolve correctly."""
        from bunking.geo_normalizer.normalizer import normalize_school_value

        assert normalize_school_value("Highland Elementary") == "Highland Elementary"


class TestStateAwareSchoolNormalization:
    def test_school_normalizes_known_value(self) -> None:
        from bunking.geo_normalizer.normalizer import normalize_school_value

        result = normalize_school_value("Acalanes High School")
        assert result

    def test_normalize_schools_batch_with_state(self) -> None:
        from bunking.geo_normalizer.normalizer import normalize_schools

        items: list[dict[str, str]] = [{"value": "Acalanes High School", "state": "CA"}]
        result = normalize_schools(items)
        assert "Acalanes High School" in result


def _bulk(*names: str) -> dict[str, str]:
    """original answer -> stored name, through the bulk call the sync makes."""
    from bunking.geo_normalizer import normalize_schools

    return {name: entry["canonical"] for name, entry in normalize_schools(list(names)).items()}


class TestDifferentSchoolsStayDifferent:
    """A school is never given another school's name because they share a common word."""

    @pytest.mark.parametrize(
        ("answer", "stored"),
        [
            # On the list, without the trailing word "School".
            ("Berkeley High School", "Berkeley High"),
            ("Carlmont High School", "Carlmont High"),
            ("Presidio Middle School", "Presidio Middle"),
            ("Marina Middle School", "Marina Middle"),
            ("Edison Elementary School", "Edison Elementary"),
            ("glenview elementary school", "Glenview Elementary"),
            # On the list with it, answered without it.
            ("Park Day", "Park Day School"),
            ("Head Royce", "Head Royce School"),
        ],
    )
    def test_the_word_school_does_not_hide_a_listed_school(self, answer: str, stored: str) -> None:
        assert _bulk(answer) == {answer: stored}

    @pytest.mark.parametrize(
        "answer",
        [
            "Bacich Elementary",
            "Clarendon Elementary",
            "Willett Elementary",
            "Otis Elementary",
            # One letter from "Standley Middle", but Stanley is a word on the
            # list in its own right, so it is not a typo.
            "Stanley Middle School",
            # "Emerson Middle" is another town's.
            "Emerson Junior High",
        ],
    )
    def test_a_school_that_is_not_listed_keeps_its_own_name(self, answer: str) -> None:
        assert _bulk(answer) == {answer: answer}

    @pytest.mark.parametrize(
        ("listed", "answer"),
        [
            ("quillfeather hall school", "Quillfeather High School"),
            ("quillfeather hills school", "Quillfeather High School"),
            ("quillfeather hill school", "Quillfeather Middle School"),
            ("los quillos high", "Los Quintos High School"),
            ("quillfeather elementary", "Quillfeather Preparatory"),
            ("quillfeather elementary", "Quillfeather Intermediate"),
            # Two letters more is another name, not a typo.
            ("champion school", "Chapin"),
            ("leland high", "Loveland High School"),
            ("berkeley high", "Berkey High School"),
            ("quillfeather senior school", "Quillfeather"),
            ("quillfeather senior school", "Quillfeather Junior School"),
        ],
    )
    def test_a_shared_word_is_not_enough(self, monkeypatch: pytest.MonkeyPatch, listed: str, answer: str) -> None:
        """Made-up list with one entry, so nothing but the rule decides."""
        from bunking.geo_normalizer import normalizer

        monkeypatch.setattr(normalizer, "_SCHOOL_LOOKUP", {listed: listed.title()})
        monkeypatch.setattr(normalizer, "_SCHOOL_COORDS", {})
        monkeypatch.setattr(normalizer, "_SCHOOL_KEYS", None)
        monkeypatch.setattr(normalizer, "_SCHOOL_WORDS", None)
        monkeypatch.setattr(normalizer, "SCHOOL_FUZZY_THRESHOLD", 50)

        assert normalizer.normalize_school_value(answer) == answer

    def test_the_closest_spelling_wins_when_word_order_is_all_that_differs(self) -> None:
        """ "The Center For Early Education" and "Early Education Center" are both listed."""
        assert _bulk("Center for Early Education") == {"Center for Early Education": "The Center For Early Education"}

    def test_king_is_not_irving(self) -> None:
        names = ["King Middle School", "Irving Middle School", "Kingston Middle School"]

        assert _bulk(*names) == {name: name for name in names}

    def test_different_levels_of_one_unlisted_name_stay_apart(self) -> None:
        stored = _bulk("Quillfeatherstone Elementary School", "Quillfeatherstone Middle School")

        assert len(set(stored.values())) == 2

    def test_a_name_without_a_level_does_not_join_two_levels(self) -> None:
        name = "Alexander Quillfeatherstone Academy"
        stored = _bulk(name, f"{name} High School", f"{name} Middle School")

        assert stored[f"{name} High School"] != stored[f"{name} Middle School"]


class TestSchoolTyposStillMatch:
    @pytest.mark.parametrize(
        ("answer", "stored"),
        [
            ("Heavens Elementary", "Havens Elementary"),
            ("Head-Royce School", "Head Royce School"),
            ("Head-Royce", "Head Royce School"),
            ("Riverside Elem", "Riverside Elementary"),
            ("Kensignton Elementary", "Kensington Elementary"),
            ("Martin Luther King Jr Middle School", "Martin Luther King Jr. Middle"),
        ],
    )
    def test_a_typo_finds_the_listed_school(self, answer: str, stored: str) -> None:
        assert _bulk(answer) == {answer: stored}

    def test_spellings_of_one_unlisted_school_still_cluster(self) -> None:
        stored = _bulk("Quillfeather Academy", "Quilfeather Academy", "Quillfeather Academy School")

        assert len(set(stored.values())) == 1

    def test_a_longer_ending_is_the_same_word(self) -> None:
        assert len(set(_bulk("Homeschool", "Homeschooled").values())) == 1

    def test_an_unlisted_school_is_labelled_with_its_plainest_spelling(self) -> None:
        """Each season is normalized on its own, so the label must not hang on which odd forms a season has."""
        one_season = _bulk("Quillfeather", "Quillfeather School", "QUILLFEATHER", "The QuillFeather School - for")
        another = _bulk("quillfeather", "Quillfeather", "quillfeather school")

        assert set(one_season.values()) == set(another.values()) == {"Quillfeather"}

    def test_a_misspelling_is_not_the_label(self) -> None:
        """ "Lilienthal" is a word on the school list; "Lilenthal" is not."""
        stored = _bulk("Claire Lilenthal", "Claire Lilienthal", "Claire Lillienthal")

        assert set(stored.values()) == {"Claire Lilienthal"}

    def test_the_label_keeps_its_apostrophe_and_its_spaces(self) -> None:
        assert set(_bulk("Quillfeathers Nest", "Quillfeather's Nest").values()) == {"Quillfeather's Nest"}
        assert set(_bulk("HollowQuarnet", "Hollow Quarnet").values()) == {"Hollow Quarnet"}

    def test_an_abbreviated_level_is_not_the_label(self) -> None:
        assert set(_bulk("Bacich ES", "Bacich Elem", "Bacich Elementary").values()) == {"Bacich Elementary"}


class TestSchoolsTheStateListGetsWrong:
    """Schools whose usual name the state list doesn't have, kept by hand in known_schools.py."""

    @pytest.mark.parametrize(
        ("stored", "answers"),
        [
            ("Malcolm X Elementary", ["Malcom X Elementary", "Malcolm X (Berkeley)", "Malcolm X Elementary BUSD"]),
            # San Francisco has a Malcolm X Academy, so the bare name says no more than itself.
            ("Malcolm X", ["Malcolm X", "Malcom X", "Malcolm X School"]),
            (
                "Claire Lilienthal",
                ["Claire Lillienthal", "SFUSD Claire Lilienthal", "Claire Lilienthal Elementary School"],
            ),
            (
                "Feinstein (Dianne) Elementary",
                ["Dianne Feinstein ES", "Dianne Feinstein ElementarybSchool", "Diane Feinstein Elementary School"],
            ),
            ("Giannini (A.P.) Middle", ["AP Giannini", "A.P. Gianinni Middle School", "Giannini Middle School"]),
            (
                "Mary Collins Charter School At Cherry Valley",
                [
                    "Mary Collins at Cherry Valley",
                    "Mary Collins School at Cherry Valley",
                    "Mary Collins at Cherry Valley Elementary School",
                    "Mary Collins Cherry Valley, Petaluma",
                ],
            ),
            ("Stone Bridge", ["Stonebridge School", "Stonebridge"]),
            ("Stanbridge Academy", ["Stanbridge"]),
        ],
    )
    def test_every_way_to_write_it_is_one_school(self, stored: str, answers: list[str]) -> None:
        assert _bulk(*answers) == dict.fromkeys(answers, stored)
        # Alone too: each season is normalized on its own, with whatever spellings it has.
        assert [_bulk(answer)[answer] for answer in answers] == [stored] * len(answers)

    @pytest.mark.parametrize(
        ("listed", "answer"),
        [
            ("Stanford Middle", "Stafford Middle School"),
            ("Belleview Elementary", "Bellview Elementary"),
            ("Fairmont Elementary", "Fairmount Elementary"),
            ("Northridge Academy High", "Northbridge Academy"),
            ("Community Montessori", "Montessori Community School"),
            ("The Academy", "L'Academy"),
        ],
    )
    def test_a_real_school_is_not_a_typo_of_a_similar_one(self, listed: str, answer: str) -> None:
        assert _bulk(listed, answer) == {listed: listed, answer: answer}

    @pytest.mark.parametrize(
        ("one_season", "another"),
        [
            (["SF Friends School"], ["SF Friends", "SF Friends School"]),
            (["SF Day School"], ["SF Day", "SF Day School"]),
            (["King Middle School"], ["King Middle", "King Middle School"]),
            (["Kent Middle School"], ["Kent Middle", "Kent Middle School"]),
            (["Willie Brown Middle School"], ["Willie Brown Middle", "Willie Brown Jr Middle School"]),
            (["Strawberry Point School"], ["Strawberry Point", "Strawberry Point School"]),
            (["Wornick Jewish Day School"], ["Wornick Jewish Day", "Ronald Wornick Jewish Day School"]),
        ],
    )
    def test_the_name_does_not_change_with_the_season(self, one_season: list[str], another: list[str]) -> None:
        assert len({*_bulk(*one_season).values(), *_bulk(*another).values()}) == 1

    def test_a_high_school_and_a_college_with_the_same_words_stay_apart(self) -> None:
        """Word order doesn't count, so the two names differ only by "High", and the bare one could be either."""
        assert _bulk("San Francisco University High", "San Francisco University", "University of San Francisco") == {
            "San Francisco University High": "San Francisco University High School",
            "San Francisco University": "San Francisco University",
            "University of San Francisco": "University of San Francisco",
        }

    def test_the_hand_kept_names_move_no_other_listed_school(self) -> None:
        import json
        from importlib.resources import files

        from bunking.geo_normalizer.normalizer import normalize_school_value

        listed = json.loads(files("bunking.geo_normalizer.data").joinpath("schools.json").read_text())["lookup"]
        stored = {name: normalize_school_value(name) for name in listed if "  " not in name}

        assert {listed[name]: new for name, new in stored.items() if new != listed[name]} == {
            "Lilienthal (Claire) Elementary": "Claire Lilienthal",
            "Ronald C Wornick Jewish Day School": "Ronald C. Wornick Jewish Day School",
            "The Brandeis School Of San Francisco": "Brandeis School of San Francisco",
        }

    def test_every_alias_leads_to_its_own_school(self) -> None:
        """No alias takes a name another school on the state list already has, unless it says so on purpose."""
        import json
        from importlib.resources import files

        from bunking.geo_normalizer.known_schools import KNOWN_SCHOOLS

        listed = json.loads(files("bunking.geo_normalizer.data").joinpath("schools.json").read_text())["lookup"]
        taken = {alias for aliases in KNOWN_SCHOOLS.values() for alias in aliases if alias.lower() in listed}

        # The list has the first one under a reversed name, and the other two twice.
        assert taken == {
            "Lilienthal (Claire) Elementary",
            "Ronald C Wornick Jewish Day School",
            "The Brandeis School Of San Francisco",
        }
        aliases = [alias.lower() for names in KNOWN_SCHOOLS.values() for alias in names]
        assert len(aliases) == len(set(aliases))


class TestTheWordSchoolMisspelled:
    """ "Shool" and "Highschool" say no more about which school it is than "School" does."""

    @pytest.mark.parametrize(
        ("answer", "stored"),
        [
            ("Berkeley Highschool", "Berkeley High"),
            ("Willard Middleschool", "Willard Middle"),
            ("Hall Middle Shool", "Hall Middle"),
            ("Berkeley High Schooll", "Berkeley High"),
            ("Berkeley High chool", "Berkeley High"),
            ("Burlingame Intermediate Schoo", "Burlingame Intermediate"),
        ],
    )
    def test_a_listed_school_is_still_found(self, answer: str, stored: str) -> None:
        assert _bulk(answer) == {answer: stored}

    def test_an_unlisted_school_still_clusters(self) -> None:
        assert set(_bulk("Quillfeather Day School", "Quillfeather Dayschool").values()) == {"Quillfeather Day School"}

    @pytest.mark.parametrize("answer", ["Quillfeather Preschool", "Quillfeather Schoolhouse"])
    def test_a_preschool_or_a_schoolhouse_is_another_place(self, answer: str) -> None:
        assert _bulk("Quillfeather School", answer) == {"Quillfeather School": "Quillfeather School", answer: answer}


class TestNoAnswer:
    """What a family writes when there is no school to name, or an e-mail address a browser filled in."""

    @pytest.mark.parametrize(
        "typed",
        [
            "n/a",
            "N.a.",
            "NA",
            "None.",
            "-none-",
            "tba",
            "TBD",
            "Not Applicable",
            "None yet",
            "unknown",
            "?",
            "—",
            "No.",
            "No School",
            "No school yet",
            "Not in school yet",
            "Not sure yet",
            "Don\u2019t know",
            "None currently",
            "None at this time",
            "None right now",
            "None at present",
            "Not currently",
        ]
        + ["emma.johnson@example.com", " Emma@Example.com "],
    )
    def test_is_not_a_school(self, typed: str) -> None:
        assert normalize_school_value(typed) == ""
        assert is_no_answer(typed)

    @pytest.mark.parametrize("country", ["US", "GB"])
    def test_is_left_out_of_the_reply(self, country: str) -> None:
        values = [{"value": v, "state": "", "country": country} for v in ("Tba", "a@example.com", "Oakwood Academy")]
        assert normalize_values("school", values).keys() == {"Oakwood Academy"}

    @pytest.mark.parametrize(
        "typed", ["NEA", "Nona", "No. 9 School", "Homeschool", "Nonesuch School", "Arts @ Oakwood High", "TBA Academy"]
    )
    def test_a_school_that_only_looks_like_one_stays(self, typed: str) -> None:
        assert normalize_school_value(typed) == typed
        assert not is_no_answer(typed)

    def test_a_blank_box_is_no_answer(self) -> None:
        assert is_no_answer("")

    def test_the_list_matches_the_fixture_the_frontend_mirror_also_runs(self) -> None:
        """The camper page (`frontend/src/utils/typedSchool.ts`) drops the same answers. Change one list and the
        fixture together, or one of the two tests fails."""
        cases = json.loads(NO_ANSWER_CASES.read_text())
        assert sorted(cases["words"]) == sorted(_NO_ANSWERS)
        assert [typed for typed in cases["no_answers"] if not is_no_answer(typed)] == []
        assert [typed for typed in cases["answers"] if is_no_answer(typed)] == []


class TestBrandeis:
    @pytest.mark.parametrize(
        "typed",
        [
            "Brandeis School of San Francisco",
            "The Brandeis School of San Francisco",
            "Brandeis SF",
            "SF Brandeis",
            "Brandeis (San Francisco)",
            "Brandeis of SF",
            "Brandeis School of SF",
            "Brandeis School of San Franciso",
        ],
    )
    def test_every_way_to_write_the_san_francisco_school(self, typed: str) -> None:
        assert normalize_school_value(typed) == "Brandeis School of San Francisco"

    @pytest.mark.parametrize("typed", ["Brandeis Marin", "Brandeis"])
    def test_the_marin_school_and_a_name_that_is_either_stay_apart(self, typed: str) -> None:
        assert normalize_school_value(typed) == typed

    def test_its_spot_is_the_building_the_state_lists(self) -> None:
        schools = json.loads(files("bunking.geo_normalizer.data").joinpath("schools.json").read_text())
        spots = schools["coords"]
        assert spots["Brandeis School of San Francisco"] == spots["The Brandeis School Of San Francisco"]
