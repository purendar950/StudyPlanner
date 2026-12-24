"""Test bootstrap.

On local Termux/Python builds where pydantic-settings cannot be installed
(no Rust toolchain for pydantic-core), provide a minimal pydantic-v1
compatible shim so the existing test suite can run. In CI/production where
pydantic-settings is installed, this shim is never used.
"""
from __future__ import annotations

import sys
import types

try:
    import pydantic_settings  # noqa: F401
except ImportError:
    from pydantic import BaseSettings

    shim = types.ModuleType("pydantic_settings")
    shim.BaseSettings = BaseSettings
    shim.SettingsConfigDict = lambda **kwargs: dict(kwargs)
    sys.modules["pydantic_settings"] = shim


import pytest  # noqa: E402


@pytest.fixture
def anyio_backend():
    return "asyncio"
