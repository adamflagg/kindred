"""Whole-dollar money arithmetic for financial aid.

Every award rounds HALF AWAY FROM ZERO, which is what the spreadsheet's
ROUND(x, 0) did. Python's ``round()`` and Decimal's default context use banker's
rounding (half to even), which under-awards $1 whenever an amount lands on
exactly .50 over an even dollar -- 59 rows of the 2026 sheet do.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from decimal import ROUND_FLOOR, ROUND_HALF_UP, Context, Decimal, DefaultContext

# Digits beyond the integer part of a figure; any spare amount quantizes the same, so it is not a tested value.
_SPARE_DIGITS = 3  # pragma: no mutate  # spare digits change no result

ZERO = Decimal(0)
ONE = Decimal(1)
HUNDRED = Decimal(100)


def _whole(value: Decimal) -> Context:
    """A context wide enough to quantize `value` to a whole dollar. At the default 28 digits a
    figure of 1e28 or more raises InvalidOperation, and one such figure typed by one family
    would fail every priced read of the season."""
    # A NaN or infinity reports adjusted() == 0, so it gets the default digits with no special case.
    return Context(prec=max(DefaultContext.prec, value.adjusted() + _SPARE_DIGITS))


def round_dollars(value: Decimal) -> Decimal:
    """Round to whole dollars, half away from zero."""
    return value.quantize(ONE, rounding=ROUND_HALF_UP, context=_whole(value))


def floor_dollars(value: Decimal) -> Decimal:
    """Whole dollars, never rounding up. For caps that must not be exceeded."""
    return value.quantize(ONE, rounding=ROUND_FLOOR, context=_whole(value))


def pct_of(pct: Decimal, amount: Decimal) -> Decimal:
    """``pct`` percentage points of ``amount``, unrounded (42.5 means 42.5%)."""
    return pct * amount / HUNDRED


def zero_if_blank(value: Decimal | None) -> Decimal:
    """An intake figure where a blank legitimately means none: expenses and savings.

    Never use this for income. An absent income figure is unknown, not 0 (spec
    principle 5); the income module reports it as missing instead.
    """
    return ZERO if value is None else value


def dollars(amount: Decimal) -> str:
    """$1,800 for whole dollars, $1,800.50 otherwise: only for words matched to CampMinder (D74: exact to the
    cent). A figure staff only read is `whole_dollars`."""
    return f"${amount:,.0f}" if amount == amount.to_integral_value() else f"${amount:,.2f}"


def whole_dollars(amount: Decimal) -> str:
    """$1,801 for $1,800.50: Camperships shows whole dollars and keeps the cents underneath (owner 2026-12-24)."""
    return f"${round_dollars(amount):,}"


def dollars_apart(amounts: Iterable[Decimal]) -> Callable[[Decimal], str]:
    """`whole_dollars`, or `dollars` when two different amounts would read the same: a sentence that sets
    figures beside each other never says "$900 and $900"."""
    figures = set(amounts)
    return whole_dollars if len({whole_dollars(a) for a in figures}) == len(figures) else dollars
