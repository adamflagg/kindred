"""Tests for RBAC permission constants."""

import re
from pathlib import Path

from bunking.rbac.permissions import (
    ALL_PERMISSIONS,
    PERMISSION_AREAS,
    PERMISSION_DESCRIPTIONS,
    PERMISSION_INFO,
    Permission,
    PermissionInfo,
    Screen,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
TS_PERMISSIONS = REPO_ROOT / "frontend" / "src" / "constants" / "permissions.ts"


class TestPermissionConstants:
    """Verify permission registry is complete and consistent."""

    def test_all_permissions_is_frozen_set(self):
        assert isinstance(ALL_PERMISSIONS, frozenset)

    def test_expected_permissions_exist(self):
        expected = {
            "bunking.manage",
            "financial_aid.grantors",
            "financial_aid.rules",
            "financial_aid.summary",
            "financial_aid.view",
            "metrics.geo",
            "registration.manage",
            "sheets.export",
            "staff.hiring",
            "users.manage",
        }
        assert expected == ALL_PERMISSIONS

    def test_permission_class_attributes_match_values(self):
        assert Permission.BUNKING_MANAGE == "bunking.manage"
        assert Permission.FINANCIAL_AID_GRANTORS == "financial_aid.grantors"
        assert Permission.FINANCIAL_AID_RULES == "financial_aid.rules"
        assert Permission.FINANCIAL_AID_SUMMARY == "financial_aid.summary"
        assert Permission.FINANCIAL_AID_VIEW == "financial_aid.view"
        assert Permission.METRICS_GEO == "metrics.geo"
        assert Permission.REGISTRATION_MANAGE == "registration.manage"
        assert Permission.SHEETS_EXPORT == "sheets.export"
        assert Permission.STAFF_HIRING == "staff.hiring"
        assert Permission.USERS_MANAGE == "users.manage"

    def test_no_duplicate_values(self):
        values = [getattr(Permission, a) for a in dir(Permission) if a.isupper()]
        assert len(values) == len(set(values))

    def test_every_permission_has_a_description(self):
        """The Roles editor and /api/permissions show these; a blank one is a
        permission nobody can assign knowingly."""
        missing = sorted(p for p in ALL_PERMISSIONS if not PERMISSION_DESCRIPTIONS.get(p, "").strip())
        assert missing == []
        assert set(PERMISSION_DESCRIPTIONS) == set(ALL_PERMISSIONS)

    def test_permission_names_are_lowercase_dotted(self):
        """Lowercase `area.action`, letters and single underscores only. This keeps
        the substring check below sufficient: with no quotes, commas or capitals in
        a name, a PocketBase `~` match cannot span two entries of the stored JSON
        array, and SQLite LIKE's ASCII case-folding cannot join two names."""
        pattern = re.compile(r"^[a-z]+(_[a-z]+)*\.[a-z]+(_[a-z]+)*$")
        bad = sorted(p for p in ALL_PERMISSIONS if not pattern.match(p))
        assert bad == []

    def test_no_permission_is_a_substring_of_another(self):
        """PocketBase rules test `@request.auth.cached_permissions ~ "<perm>"`,
        which compiles to SQLite `LIKE '%<perm>%'`: case-insensitive substring
        over the stored JSON array. If one name were a substring of another
        (`financial_aid.view` inside `financial_aid.view_all`), a rule gating
        the short one would admit holders of the long one (campership spec §14.1)."""
        clashes = sorted(
            (short, long_)
            for short in ALL_PERMISSIONS
            for long_ in ALL_PERMISSIONS
            if short != long_ and short.casefold() in long_.casefold()
        )
        assert clashes == []

    def test_typescript_mirror_matches_python(self):
        """frontend/src/constants/permissions.ts is the Roles editor's source and
        says it mirrors this file. A permission missing there cannot be assigned
        in the GUI; one only there is assignable but checked nowhere."""
        ts = TS_PERMISSIONS.read_text()
        block = ts.split("export const Permission = {", 1)[1].split("} as const", 1)[0]
        ts_values = set(re.findall(r"^\s+[A-Z_]+:\s*'([^']+)',?\s*$", block, re.MULTILINE))
        assert ts_values == set(ALL_PERMISSIONS)

    def test_lodging_phi_permission_no_longer_exists(self):
        """kindred#2312: RBAC here is screen-reduction, not a data boundary.

        `lodging.phi` gated exactly one endpoint, and every sibling endpoint
        on that router already gates on `bunking.manage`. Removed rather than
        merely unused, so a future `hasattr` check or stale docstring cannot
        resurrect it by accident.
        """
        assert not hasattr(Permission, "LODGING_PHI")
        assert "lodging.phi" not in ALL_PERMISSIONS


class TestPermissionInfo:
    """The Permissions tab and the drawers read these; a permission without copy
    would render as a bare codename nobody can assign knowingly."""

    def test_every_permission_has_info(self):
        assert set(PERMISSION_INFO) == set(ALL_PERMISSIONS)
        assert all(isinstance(v, PermissionInfo) for v in PERMISSION_INFO.values())

    def test_areas_are_known_and_all_used(self):
        used = {info.area for info in PERMISSION_INFO.values()}
        assert used <= set(PERMISSION_AREAS)
        assert used == set(PERMISSION_AREAS), "an area with no permission renders an empty card"

    def test_labels_and_shorts_are_unique_and_non_empty(self):
        labels = [i.label for i in PERMISSION_INFO.values()]
        shorts = [i.short for i in PERMISSION_INFO.values()]
        assert all(s.strip() for s in labels + shorts)
        assert len(set(labels)) == len(labels)
        assert len(set(shorts)) == len(shorts)

    def test_the_longer_form_is_the_area_and_the_name(self):
        """The page builds the longer form of a name an admin gave the same way (permissionNames.ts)."""
        for code, info in PERMISSION_INFO.items():
            longer = f"{info.area}: {info.short[0].lower()}{info.short[1:]}"
            assert info.label in (info.short, longer), code

    def test_every_default_name_fits_where_an_admins_goes(self):
        """`permission_descriptions` keeps 40 letters of a name, and of the default it replaced."""
        assert max(len(info.short) for info in PERMISSION_INFO.values()) <= 40

    def test_screens_are_routes(self):
        for code, info in PERMISSION_INFO.items():
            assert isinstance(info.screens, tuple), code
            for screen in info.screens:
                assert isinstance(screen, Screen)
                assert screen.name.strip(), code
                assert screen.path.startswith("/"), (code, screen.path)
                assert " " not in screen.path, (code, screen.path)

    def test_every_permission_opens_a_screen(self):
        """One that opens nothing is a promise nobody keeps: Financial projections was removed for it (ruling 262)."""
        assert [code for code, info in PERMISSION_INFO.items() if not info.screens] == []

    def test_descriptions_are_plain_sentences(self):
        """Plain wording (spec M4): a full sentence, not a developer fragment."""
        for code, text in PERMISSION_DESCRIPTIONS.items():
            assert text.endswith("."), code
            assert text[0].isupper(), code

    def test_aid_view_screens_cover_every_view_gated_section(self):
        """Every Camperships section financial_aid.view opens (aidNav.ts) is listed."""
        paths = [s.path for s in PERMISSION_INFO["financial_aid.view"].screens]
        assert paths == ["/aid", "/aid/requests", "/aid/money", "/aid/season", "/aid/reports"]

    def test_no_system_access_link_points_at_the_retired_grants_section(self):
        """Camperships › Grants folded into Money; /aid/grants is only a redirect, and for a holder of
        only the grantors permission it lands on a view tab they cannot open."""
        for info in PERMISSION_INFO.values():
            assert all(not s.path.startswith("/aid/grants") for s in info.screens), info.label
        assert [s.path for s in PERMISSION_INFO["financial_aid.grantors"].screens] == ["/aid/money/funders"]

    def test_descriptions_contain_no_codenames(self):
        """Staff read descriptions verbatim (spec M4): no `area.action` codenames."""
        for code, text in PERMISSION_DESCRIPTIONS.items():
            for codename in ALL_PERMISSIONS:
                assert codename not in text, (code, codename)
            assert not re.search(r"\b[a-z_]+\.[a-z_]+\b", text), code

    def test_add_on_permissions_say_they_only_add(self):
        assert "only adds" in PERMISSION_DESCRIPTIONS["financial_aid.rules"]
        assert "Scenarios" in PERMISSION_DESCRIPTIONS["financial_aid.rules"]

    def test_bunking_manage_does_not_claim_to_open_the_boards(self):
        """The Summer and Weekend boards are open to every signed-in user (App.tsx)."""
        text = PERMISSION_DESCRIPTIONS["bunking.manage"]
        assert "open to every signed-in user" in text
        assert "opens the" not in text

    def test_staff_hiring_says_what_its_holders_see_and_what_only_admins_do(self):
        text = PERMISSION_DESCRIPTIONS["staff.hiring"]
        assert "names" in text
        assert "cabins" in text
        assert "admin-only" not in text
        assert "Pay is not shown" in text
        assert "resigned or was dismissed shows for admins only" in text
        # Both tabs ask the same route (owner ruling 281).
        assert "Staff Analysis" in text
        assert "Bunk Analysis" in text

    def test_descriptions_name_everything_the_permission_does(self):
        """The Permissions tab is the map of who can do what (owner ruling 261), so a line leaves nothing out."""
        does = {
            # Weekend's medical answers, and the top bar's buttons (AppLayout.tsx).
            "bunking.manage": ("medical answers", "Upload and Refresh"),
            # Both halves (ruling 310): it opens Camperships, and works a family's aid there, Form intake's rows too.
            "financial_aid.view": ("Opens Camperships", "each family's aid", "work on it", "Form intake"),
            # Round 3 approval on a household page, reclassify in To place, every funder in Funders.
            "financial_aid.rules": ("appeals", "funder", "counts as"),
            "financial_aid.grantors": ("no menu leads there",),
            # SeasonSetupCard.tsx, and its cancellation mode (CancellationMode.tsx).
            "registration.manage": ("aid deadline", "grades", "places", "goals", "fees", "mark a session cancelled"),
            # A family's own sentence, "Other answers" to everybody else (other_answers.py, family_answers.go).
            "metrics.geo": ("a family wrote about itself", "Synagogue"),
        }
        for code, words in does.items():
            for word in words:
                assert word in PERMISSION_DESCRIPTIONS[code], (code, word)

    def test_casework_is_one_permission(self):
        """Owner ruling 310: seeing each family's aid and working on it are one permission, under the view code."""
        info = PERMISSION_INFO["financial_aid.view"]
        assert (info.short, info.label) == ("Casework", "Camperships: casework")
        words = [*PERMISSION_DESCRIPTIONS.values(), *(i.label for i in PERMISSION_INFO.values())]
        assert [w for w in words if re.search(r"family[- ]detail", w, re.IGNORECASE)] == []

    def test_users_manage_does_not_claim_the_last_active_column(self):
        """Everybody who opens Users sees it (ruling 311)."""
        assert "last active" not in PERMISSION_DESCRIPTIONS["users.manage"]

    def test_the_aid_permissions_link_every_section_they_reach(self):
        paths = {code: [s.path for s in info.screens] for code, info in PERMISSION_INFO.items()}
        assert paths["financial_aid.summary"] == ["/aid", "/aid/reports"]
        assert paths["financial_aid.rules"] == ["/aid/requests", "/aid/money", "/aid/season"]
