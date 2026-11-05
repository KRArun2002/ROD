"""Centralised structured logger for the inference service.

Reads configuration from environment variables:
    LOG_LEVEL  - DEBUG | INFO | WARNING | ERROR | CRITICAL (default: INFO)
    LOG_DIR    - directory for log files (default: ./logs next to this file)
    LOG_FILE   - log file name (default: inference.log)
    LOG_FORMAT - "json" (default) or "text"

Usage:
    from logger import get_logger
    log = get_logger(__name__)
    log.info("started", extra={"video": video_path})
"""

from __future__ import annotations

import logging
import os
from logging.handlers import RotatingFileHandler
from typing import Optional

try:
    from pythonjsonlogger import jsonlogger
except ImportError:  # pragma: no cover - allows import even before deps installed
    jsonlogger = None  # type: ignore[assignment]


_DEFAULT_LOG_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "logs")

LOG_LEVEL = os.environ.get("LOG_LEVEL", "INFO").upper()
LOG_CONSOLE_LEVEL = os.environ.get("LOG_CONSOLE_LEVEL", LOG_LEVEL).upper()
LOG_DIR = os.path.abspath(os.environ.get("LOG_DIR", _DEFAULT_LOG_DIR))
LOG_FILE = os.environ.get("LOG_FILE", "inference.log")
LOG_FORMAT = os.environ.get("LOG_FORMAT", "json").lower()
LOG_MAX_BYTES = int(os.environ.get("LOG_MAX_BYTES", str(10 * 1024 * 1024)))
LOG_BACKUP_COUNT = int(os.environ.get("LOG_BACKUP_COUNT", "5"))


def _build_formatter() -> logging.Formatter:
    if LOG_FORMAT == "json" and jsonlogger is not None:
        return jsonlogger.JsonFormatter(
            "%(asctime)s %(levelname)s %(name)s %(message)s",
            rename_fields={"asctime": "timestamp", "levelname": "level"},
        )
    return logging.Formatter(
        fmt="%(asctime)s [%(levelname)s] %(name)s - %(message)s",
        datefmt="%Y-%m-%dT%H:%M:%S%z",
    )


def _configure_root() -> None:
    """Configure the root logger once with file + stream handlers."""
    root = logging.getLogger()
    if getattr(root, "_inference_configured", False):
        return

    os.makedirs(LOG_DIR, exist_ok=True)
    formatter = _build_formatter()

    file_handler = RotatingFileHandler(
        os.path.join(LOG_DIR, LOG_FILE),
        maxBytes=LOG_MAX_BYTES,
        backupCount=LOG_BACKUP_COUNT,
        encoding="utf-8",
    )
    file_handler.setFormatter(formatter)
    file_handler.setLevel(LOG_LEVEL)

    stream_handler = logging.StreamHandler()
    stream_handler.setFormatter(formatter)
    stream_handler.setLevel(LOG_CONSOLE_LEVEL)

    root.handlers = [file_handler, stream_handler]
    root.setLevel(LOG_LEVEL)
    root._inference_configured = True  # type: ignore[attr-defined]

    # Align third-party loggers with our handlers so their output lands in the
    # same file in the same format.
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access", "rf-detr"):
        uv_logger = logging.getLogger(name)
        uv_logger.handlers = [file_handler, stream_handler]
        uv_logger.setLevel(LOG_LEVEL)
        uv_logger.propagate = False


def get_logger(name: Optional[str] = None) -> logging.Logger:
    """Return a configured logger. Safe to call repeatedly."""
    _configure_root()
    return logging.getLogger(name if name else "inference")
