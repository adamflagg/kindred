"""Validation interfaces and results.

Defines the contracts for validation rules and their results."""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field

from ..core.models import BunkRequest


@dataclass
class ValidationResult:
    """Result of a validation check"""

    is_valid: bool
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    requires_conversion: bool = False
    conversion_reason: str | None = None
    metadata: dict[str, object] = field(default_factory=dict)

    def add_error(self, error: str) -> None:
        """Add an error message"""
        self.errors.append(error)
        self.is_valid = False

    def add_warning(self, warning: str) -> None:
        """Add a warning message"""
        self.warnings.append(warning)


class ValidationRule(ABC):
    """Abstract base class for validation rules"""

    @property
    @abstractmethod
    def name(self) -> str:
        """Name of the validation rule"""
        pass

    @abstractmethod
    def validate(self, request: BunkRequest) -> ValidationResult:
        """Validate a bunk request.

        Args:
            request: The request to validate

        Returns:
            ValidationResult with any errors or warnings
        """
        pass
