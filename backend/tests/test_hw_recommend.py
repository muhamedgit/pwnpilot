"""PP-27 — hardware probe + best-fit model recommendation (pure core + tolerant probe)."""

from __future__ import annotations

import app as appmod


def _rec(hw, direct=False):
    return appmod.recommend_models(hw, direct=direct)


def test_est_q4_gb_monotonic():
    vals = [appmod._est_q4_gb(p) for p in (3, 7, 14, 32, 70)]
    assert vals == sorted(vals)
    assert appmod._est_q4_gb(7.0) == round(7.0 * 0.65 + 1.0, 1)


def test_cpu_only_8gb_ram_picks_small():
    hw = {"gpus": [], "ram_total_gb": 8.0, "ram_free_gb": 8.0, "cpu_cores": 8}
    out = _rec(hw)
    assert out["basis"] == "ram"
    assert out["budget_gb"] == 6.4
    # only the ~7B models fit under 6.4 GB
    assert out["recommended"] in ("qwen2.5-coder:7b", "dolphin-mistral:7b", "llama3.1:8b")
    big = next(c for c in out["candidates"] if c["model"] == "qwen2.5-coder:32b")
    assert big["fits"] is False


def test_12gb_vram_tops_out_below_14b():
    # budget 9.6 GB: 14b (~10.6) does NOT fit; best fitting is a 7-8B model
    hw = {
        "gpus": [{"name": "RTX 4070", "vram_total_gb": 12.0, "vram_free_gb": 12.0}],
        "ram_total_gb": 32.0,
    }
    out = _rec(hw)
    assert out["basis"] == "vram" and out["budget_gb"] == 9.6
    assert next(c for c in out["candidates"] if c["model"] == "qwen2.5-coder:14b")["fits"] is False
    assert next(c for c in out["candidates"] if c["model"] == out["recommended"])["fits"] is True


def test_16gb_vram_picks_14b():
    # budget 12.8 GB: 14b (~10.6) fits, 32b (~22.1) does not
    hw = {"gpus": [{"name": "RTX 4080", "vram_total_gb": 16.0, "vram_free_gb": 16.0}]}
    out = _rec(hw)
    assert out["budget_gb"] == 12.8
    assert out["recommended"] == "qwen2.5-coder:14b"


def test_28gb_vram_picks_32b():
    # budget 22.4 GB: 32b (~22.1) fits, mixtral (~31.4) does not
    hw = {"gpus": [{"name": "RTX 5090", "vram_total_gb": 28.0, "vram_free_gb": 28.0}]}
    out = _rec(hw)
    assert out["budget_gb"] == 22.4
    assert out["recommended"] == "qwen2.5-coder:32b"


def test_48gb_vram_fits_largest():
    # budget 38.4 GB: everything fits; largest est wins (mixtral ~31.4)
    hw = {"gpus": [{"name": "A6000", "vram_total_gb": 48.0, "vram_free_gb": 48.0}]}
    out = _rec(hw)
    assert out["budget_gb"] == 38.4
    assert out["recommended"] == "dolphin-mixtral:8x7b"


def test_direct_promotes_uncensored_that_fits():
    hw = {"gpus": [{"name": "RTX 4090", "vram_total_gb": 24.0, "vram_free_gb": 24.0}]}
    out = _rec(hw, direct=True)
    rec = out["recommended"]
    role = next(c["role"] for c in out["candidates"] if c["model"] == rec)
    assert role == "uncensored"


def test_candidates_sorted_fits_first():
    hw = {"gpus": [], "ram_total_gb": 8.0, "ram_free_gb": 8.0}
    cands = _rec(hw)["candidates"]
    fits = [c["fits"] for c in cands]
    # all True come before any False
    assert fits == sorted(fits, reverse=True)


def test_probe_tolerates_missing_tools(monkeypatch):
    monkeypatch.setattr(appmod, "_probe_nvidia", lambda t=3.0: [])
    monkeypatch.setattr(appmod, "_probe_amd", lambda t=3.0: [])
    monkeypatch.setattr(appmod, "_read_meminfo", lambda: (None, None))
    hw = appmod._probe_hardware()
    assert hw["gpus"] == [] and hw["source"] == "cpu"
    assert set(hw) == {"ram_total_gb", "ram_free_gb", "gpus", "cpu_cores", "source"}


def test_recommend_endpoint(client, monkeypatch):
    monkeypatch.setattr(
        appmod,
        "_probe_hardware",
        lambda: {
            "gpus": [],
            "ram_total_gb": 16.0,
            "ram_free_gb": 16.0,
            "cpu_cores": 8,
            "source": "cpu",
        },
    )
    out = client.get("/api/local/recommend").json()
    assert "recommended" in out and "candidates" in out and out["basis"] == "ram"
