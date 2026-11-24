"""PP-23 — chat system-prompt resolver + Direct mode (model-side, local-only)."""

from __future__ import annotations

import app as appmod
import pytest


def _cfg(**over):
    c = appmod.AppConfig().model_dump()
    c.update(over)
    return c


@pytest.mark.parametrize("backend", ["claude", "codex", "local"])
def test_default_prompt_is_chat_sys(backend):
    assert appmod._effective_chat_system(_cfg(), backend) == appmod.CHAT_SYS


@pytest.mark.parametrize("backend", ["claude", "codex", "local"])
def test_custom_prompt_respected_without_direct(backend):
    out = appmod._effective_chat_system(_cfg(chat_system_prompt="CUSTOM"), backend)
    assert out == "CUSTOM"


def test_direct_mode_only_for_local():
    cfg = _cfg(chat_direct_mode=True)
    assert appmod._effective_chat_system(cfg, "local") == appmod.DIRECT_CHAT_SYS
    # ignored for hosted backends (we do not claim to bypass their guardrails)
    assert appmod._effective_chat_system(cfg, "claude") == appmod.CHAT_SYS
    assert appmod._effective_chat_system(cfg, "codex") == appmod.CHAT_SYS


def test_direct_mode_overrides_custom_prompt_for_local():
    cfg = _cfg(chat_system_prompt="CUSTOM", chat_direct_mode=True)
    assert appmod._effective_chat_system(cfg, "local") == appmod.DIRECT_CHAT_SYS
    assert appmod._effective_chat_system(cfg, "claude") == "CUSTOM"
