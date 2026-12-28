"""Validation rules for bunk request processing.

Each rule implements a specific validation check."""

from .self_reference import SelfReferenceRule

__all__ = [
    "SelfReferenceRule",
]
