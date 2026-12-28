"""Which answers to the synagogue question are a sentence about the family, not a name.

Pages for people without the Geo Data permission show these as one row, "Other answers" (owner ruling 219).
`aboutFamily` in pocketbase/geonames/family_answers.go has the same words. Change both together: both run
tests/fixtures/family_answer_cases.json.
"""

import re
from typing import Final

OTHER_ANSWERS: Final = "Other answers"

# ASCII, as Go's \b and \w are.
# Not "sons", "brothers" or "children": synagogues are named "Sons of ...", "Children of ...".
_ABOUT_FAMILY = re.compile(
    r"\b("
    r"i|we|my|our|he|she|they|his|her|their"
    r"|moms?|mothers?|dads?|fathers?|parents?|husbands?|wife|wives|son|daughters?|brother|sisters?"
    r"|grandmothers?|grandfathers?|grandparents?|grandmas?|grandpas?|kids?"
    r"|members?|membership|attend\w*|particip\w*|belong\w*|affiliated|unaffiliated|enrolled"
    r"|previously|formerly|currently|moved|moving|join|joined|joining|part of"
    r"|none|not|did|\w+n['’]t|no longer|used to|looking for|occ?as\w*|active"
    r")\b",
    re.IGNORECASE | re.ASCII,
)


def is_about_family(answer: str) -> bool:
    return bool(_ABOUT_FAMILY.search(answer))
