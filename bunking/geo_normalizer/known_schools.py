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
    # "Brandeis" alone is this one or San Rafael's Brandeis Marin, so it is not here.
    "Brandeis School of San Francisco": (
        "The Brandeis School Of San Francisco",
        "Brandeis School of SF",
        "Brandeis San Francisco",
        "Brandeis SF",
        "Brandeis S.F.",
    ),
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

# What families call a listed school whose name on the list is longer. With or without its level the short
# name is stored under the list's name, but only for a family near the school (school_levels.py): "Wood"
# is another school in another town. Each was checked against the list and the grades of the children.
ALSO_CALLED: dict[str, tuple[str, ...]] = {
    "Amelia Earhart Elementary": ("Earhart Elementary",),
    "Anthony G. Bacich Elementary": ("Bacich Elementary",),
    "Ardis G. Egan Junior High": ("Egan Junior High",),
    "Benjamin Bubb Elementary": ("Bubb Elementary",),
    "Clarendon Alternative Elementary": ("Clarendon Elementary",),
    "Crocker Highlands Elementary": ("Crocker Elementary",),
    "Denman (James) Middle": ("Denman Middle",),
    "Donald L. Rheem Elementary": ("Rheem Elementary", "Donald Rheem Elementary"),
    "Flynn (Leonard R.) Elementary": ("Flynn Elementary",),
    "Frank Otis Elementary": ("Otis Elementary",),
    "Frank S. Greene Jr. Middle": ("Greene Middle",),
    "Fred T. Korematsu Middle": ("Korematsu Middle", "Korematsu Junior High"),
    "Gabriela Mistral Elementary": ("Mistral Elementary",),
    "Henry M. Gunn High": ("Gunn High",),
    "Isaac Newton Graham Middle": ("Graham Middle",),
    "James B. Davidson Middle": ("Davidson Middle",),
    "Jewish Community High School Of The Bay": ("Jewish Community High",),
    "Kehillah Jewish High School": ("Kehillah High",),
    "King (Thomas Starr) Elementary": ("Starr King Elementary",),
    "Lincoln (Abraham) High": ("Lincoln High", "Abraham Lincoln High"),
    "Longfellow Arts And Technology Middle": ("Longfellow Middle",),
    "Louis E. Stocklmeir Elementary": ("Stocklmeir Elementary",),
    "M. H. Stanley Middle": ("Stanley Middle",),
    "Mary E. Silveira Elementary": ("Mary Silveira Elementary",),
    "Melrose Avenue Elementary": ("Melrose Elementary",),
    "Micheltorena Street Elementary": ("Micheltorena Elementary",),
    "Neil A. Armstrong Elementary": ("Neil Armstrong Elementary",),
    "Oliver Wendell Holmes Junior High": ("Holmes Junior High",),
    "Oxford Elementary At West Campus": ("Oxford Elementary",),
    "Paul Revere Charter Middle": ("Paul Revere Middle",),
    "Peabody (George) Elementary": ("Peabody Elementary",),
    "Raymond J. Fisher Middle": ("Fisher Middle",),
    "Robert E. Willett Elementary": ("Willett Elementary",),
    "Sloat (Commodore) Elementary": ("Sloat Elementary",),
    "Summit Public School: Tahoma": ("Summit Tahoma High",),
    "Sunridge Charter": ("Sunridge Elementary",),
    "Twin Hills Charter Middle": ("Twin Hills Middle",),
    "Urban School Of San Francisco": ("Urban High",),
    "Wallenberg (Raoul) Traditional High": ("Wallenberg High",),
    "West Hillsborough": ("West Elementary",),
    "Will C. Wood Middle": ("Wood Middle",),
    "William G. Paden Elementary": ("Paden Elementary",),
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
