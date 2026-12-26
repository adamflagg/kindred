"""Schools the state list alone gets wrong, kept by hand.

schools.json is generated from the state's files and has one formal name per
school. Add a school here when families write it another way that the word check
can't bridge, or when it is not on the list and reads like a typo of one that is.

The key is the name that is stored: the state list's own where it has the
school. The other names are looked up like listed ones, so their case,
punctuation, small typos and a trailing "School" need no entry of their own.
"""

from typing import Any

KNOWN_SCHOOLS: dict[str, tuple[str, ...]] = {
    # Written in ways that don't lead to the listed name.
    # "Malcom" is a word on the list, so it doesn't read as a typo.
    "Malcolm X Elementary": (
        "Malcolm X Berkeley",
        "Malcolm X Elementary Berkeley",
        "Malcolm X Elementary BUSD",
        "Malcom X Elementary",
    ),
    # Without the level it could be San Francisco's Malcolm X Academy, so it is stored as itself.
    # The camper's town may settle it (school_levels.py).
    "Malcolm X": ("Malcom X",),
    # Kindergarten to eighth grade, so without the "Elementary" of the list.
    "Claire Lilienthal": ("Lilienthal (Claire) Elementary", "SFUSD Claire Lilienthal"),
    "Feinstein (Dianne) Elementary": ("Diane Feinstein Elementary", "Dianne Feinstein ElementarybSchool"),
    "Giannini (A.P.) Middle": ("A.P. Giannini", "Giannini Middle"),
    "Mary Collins Charter School At Cherry Valley": (
        "Mary Collins at Cherry Valley",
        "Mary Collins at Cherry Valley Elementary",
        "Mary Collins Cherry Valley, Petaluma",
        "Mary Collins Charter School",
    ),
    "Stone Bridge": ("Stonebridge",),
    "Stanbridge Academy": ("Stanbridge",),
    # Labelled one way in one season and another way in the next.
    "San Francisco Friends School": ("SF Friends",),
    "San Francisco Day School": ("SF Day",),
    "Ronald C. Wornick Jewish Day School": (
        "Ronald C Wornick Jewish Day School",
        "Ronald Wornick Jewish Day School",
        "Wornick Jewish Day School",
    ),
    "Adaline E. Kent Middle": ("Kent Middle", "A.E. Kent Middle"),
    "Strawberry Point Elementary": ("Strawberry Point",),
    "Brown Jr. (Willie L) Middle": ("Willie Brown Middle",),
    "King Middle School": ("King Middle",),
    # Not on the list, and one letter or the word order away from a school that is.
    "Bellview Elementary": (),
    "Fairmount Elementary": (),
    "L'Academy": (),
    "Montessori Community School": (),
    "Montessori Country Day": (),
    "Northbridge Academy": (),
    "Stafford Middle School": (),
    "University of San Francisco": (),
    # The high school's words and the college's, so it could be either.
    "San Francisco University": (),
}

# Stored as typed wherever the family lives: the other place it could be is not on the list.
EITHER_OF_TWO = frozenset({"San Francisco University"})

# What a listed school is called, where the list has a name that nobody uses for it. For telling which
# school of a name is near (school_levels.py); what it is stored under doesn't change.
CALLED = {
    "Rosa Parks Environmental Science": "Rosa Parks Elementary",
}


def rename_listed_schools(data: dict[str, Any]) -> None:
    """In the loaded schools.json, give a listed school that is stored under another name that name.

    Its place and coordinates come along. The schools the list lacks are left
    out: their town isn't known, so looking one up on a map would be a guess.
    """
    lookup: dict[str, str] = data["lookup"]
    for name, other_names in KNOWN_SCHOOLS.items():
        for spelling in other_names:
            listed = lookup.get(spelling.lower(), name)
            if listed == name:
                continue
            lookup.update({spelling.lower(): name, name.lower(): name})
            for table in (data["coords"], data["location"]):
                if listed in table:
                    table.setdefault(name, table[listed])
