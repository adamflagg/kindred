"""A new warning from our own code fails the run (`filterwarnings` in pyproject.toml).

A warning nobody reads hides the next one, and "coroutine was never awaited" is a RuntimeWarning.
"""

import warnings

import pytest


@pytest.mark.parametrize("category", [UserWarning, DeprecationWarning, RuntimeWarning])
def test_a_warning_is_an_error(category: type[Warning]) -> None:
    with pytest.raises(category):
        warnings.warn("something new", category, stacklevel=1)
