"""Validation module for bunk request processing.

Provides validation rules and special handlers for ensuring request integrity."""

from .interfaces import ValidationResult, ValidationRule

__all__ = [
    "ValidationResult",
    "ValidationRule",
]
