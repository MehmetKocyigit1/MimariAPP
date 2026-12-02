import io
from types import SimpleNamespace
from unittest.mock import patch

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from main import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def fake_token(monkeypatch):
    # .env'deki RENDER_MODEL testleri etkilemesin
    monkeypatch.setattr("main.RENDER_MODEL", "black-forest-labs/flux-canny-pro")
    monkeypatch.setenv("REPLICATE_API_TOKEN", "sahte")


def _fake_output():
    """Replicate FileOutput taklidi: .read() JPEG baytları döndürür."""
    jpg = cv2.imencode(".jpg", np.full((200, 300, 3), 255, np.uint8))[1].tobytes()
    return SimpleNamespace(read=lambda: jpg)


def _plan():
    buf = io.BytesIO()
    Image.new("RGB", (300, 200), "white").save(buf, format="PNG")
    return ("plan.png", buf.getvalue(), "image/png")


def test_render_ok_mocked():
    with patch("main.replicate.run", return_value=_fake_output()) as run:
        r = client.post("/api/render", files={"file": _plan()}, data={"style": "modern"})
    assert r.status_code == 200
    body = r.json()
    assert body["image_url"].startswith("data:image/jpeg;base64,")
    assert "fidelity" in body
    assert body["style"] == "modern"
    assert body["lighting"] == "gunduz"
    assert body["model"] == "black-forest-labs/flux-canny-pro"
    assert isinstance(body["seed"], int)
    assert body["control"] == "plan"  # boş beyaz plan: duvar yok, ham plan gider
    run.assert_called_once()
    assert {"prompt", "control_image", "seed"} <= run.call_args.kwargs["input"].keys()


def test_render_passes_seed_lighting_and_note():
    with patch("main.replicate.run", return_value=_fake_output()) as run:
        r = client.post(
            "/api/render",
            files={"file": _plan()},
            data={"style": "luks", "lighting": "gece", "seed": "42", "note": "şömineli salon"},
        )
    assert r.status_code == 200
    assert r.json()["seed"] == 42
    sent = run.call_args.kwargs["input"]
    assert sent["seed"] == 42
    assert "night scene" in sent["prompt"] and "şömineli salon" in sent["prompt"]


@pytest.mark.parametrize(
    "extra",
    [{"lighting": "ogle"}, {"note": "x" * 301}, {"seed": "-1"}],
)
def test_render_rejects_bad_options(extra):
    with patch("main.replicate.run") as run:
        r = client.post("/api/render", files={"file": _plan()}, data={"style": "modern", **extra})
    assert r.status_code == 400
    run.assert_not_called()


def test_render_bad_style():
    with patch("main.replicate.run") as run:
        r = client.post("/api/render", files={"file": _plan()}, data={"style": "gotik"})
    assert r.status_code == 400
    run.assert_not_called()


def test_render_mock_mode(monkeypatch):
    monkeypatch.setattr("main.RENDER_MODEL", "mock")
    with patch("main.replicate.run") as run:
        r = client.post("/api/render", files={"file": _plan()}, data={"style": "klasik"})
    assert r.status_code == 200
    assert r.json()["image_url"].startswith("data:image/png;base64,")
    assert r.json()["model"] == "mock"
    run.assert_not_called()


def test_render_not_image():
    with patch("main.replicate.run") as run:
        r = client.post("/api/render", files={"file": ("plan.png", b"merhaba", "image/png")}, data={"style": "modern"})
    assert r.status_code == 400
    run.assert_not_called()
