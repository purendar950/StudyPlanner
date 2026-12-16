import logging
import sys


_CONFIGURED = False


def setup_logging(level: str = "INFO") -> None:
    """Configure structured stdout logging once per process."""
    global _CONFIGURED
    if _CONFIGURED:
        return
    root = logging.getLogger("studyplanner")
    if not root.handlers:
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(
            logging.Formatter(
                fmt="%(asctime)s %(levelname)s [%(name)s] %(message)s",
                datefmt="%Y-%m-%dT%H:%M:%S%z",
            )
        )
        root.addHandler(handler)
    root.setLevel(getattr(logging, level.upper(), logging.INFO))
    root.propagate = False
    _CONFIGURED = True


def get_logger(name: str) -> logging.Logger:
    setup_logging()
    return logging.getLogger(f"studyplanner.{name}")
