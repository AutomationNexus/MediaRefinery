"""System settings an admin may change over the web, and their checks.

Only the admin route uses this module. The loader accepts every stored key, so
an install that holds other keys starts as before.
"""

from __future__ import annotations

from typing import Any
from urllib.parse import urlsplit

_MAX_INT = 2**31 - 1

_URL_KEYS = frozenset({"immich_base_url", "base_url"})
_TEXT_KEYS = frozenset({"trusted_proxies"})
_BOOL_KEYS = frozenset({"auto_scan_enabled", "media_sampling.enabled", "ocr.enabled"})
_INT_KEYS = frozenset(
    {
        "session_ttl_seconds",
        "revalidate_interval_seconds",
        "login_rate_per_min",
        "media_sampling.max_original_bytes",
        "media_sampling.max_duration_seconds",
        "media_sampling.max_frames",
        "media_sampling.extraction_timeout_seconds",
        "ocr.max_inputs",
        "ocr.max_text_chars",
    }
)


def _is_http_url(value: Any) -> bool:
    if not isinstance(value, str) or any(ch.isspace() for ch in value):
        return False
    try:
        parts = urlsplit(value)
        _ = parts.port  # raises ValueError for a port that is not a number
    except ValueError:
        return False
    return parts.scheme in {"http", "https"} and bool(parts.hostname)


def check_editable_setting(key: str, value: Any) -> None:
    """Raise :class:`ValueError` when ``key`` may not be set to ``value``.

    Parameters
    ----------
    key : str
        Key without the leading ``system.``.
    value : Any
    """
    if key in _URL_KEYS:
        if not _is_http_url(value):
            raise ValueError(f"{key} must be an http or https URL")
    elif key in _TEXT_KEYS:
        if not isinstance(value, str):
            raise ValueError(f"{key} must be a text")
    elif key in _BOOL_KEYS:
        if not isinstance(value, bool):
            raise ValueError(f"{key} must be true or false")
    elif key in _INT_KEYS:
        if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= _MAX_INT:
            raise ValueError(f"{key} must be a whole number from 1 to {_MAX_INT}")
    else:
        raise ValueError("this setting cannot be changed over the web")


__all__ = ["check_editable_setting"]
