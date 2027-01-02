"""Where a request typed in by hand stands among its camper's requests: a later place counts for less."""

from __future__ import annotations

from collections.abc import Callable

from bunking.sync.bunk_request_processor.shared.constants import SourceField


def typed_in_after_the_form[R](rows: list[R], source_field: Callable[[R], str | None]) -> list[R]:
    """The same rows, with those typed in by hand behind the form's, or first when the form has none.

    A call adds to the form; it does not say the new friend matters more than the first on it. The others keep their
    order. The solver and the objective evaluator both sort by this, so their points agree.
    """
    typed_in = [row for row in rows if source_field(row) == SourceField.MANUAL]
    others = [row for row in rows if source_field(row) != SourceField.MANUAL]
    behind = max(
        (i for i, row in enumerate(others, 1) if source_field(row) == SourceField.BUNK_REQUEST_FORM), default=0
    )
    return [*others[:behind], *typed_in, *others[behind:]]
