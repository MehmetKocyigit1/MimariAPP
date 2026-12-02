import json
from unittest.mock import patch

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from main import app

client = TestClient(app)


def _walled_plan():
    img = np.full((600, 1000), 255, np.uint8)
    cv2.rectangle(img, (50, 50), (950, 550), 0, 12)
    cv2.line(img, (500, 50), (500, 250), 0, 12)
    cv2.line(img, (500, 310), (500, 550), 0, 12)
    return ("plan.png", cv2.imencode(".png", img)[1].tobytes(), "image/png")


def test_analyze_without_scale():
    r = client.post("/api/analyze", files={"file": _walled_plan()})
    assert r.status_code == 200
    body = r.json()
    assert body["walls_found"] is True
    assert len(body["rooms"]) == 2
    assert body["px_per_cm"] is None and body["total_area_m2"] is None
    assert body["wall_image"].startswith("data:image/png;base64,")
    assert body["overlay_image"].startswith("data:image/png;base64,")


def test_analyze_with_scale():
    # üst dış duvar 50→950 px = 9 m; plan ön işlemede 1024'e sığdığı için ölçek oranla korunur
    r = client.post(
        "/api/analyze",
        files={"file": _walled_plan()},
        data={"ref": "0.05,0.0833,0.95,0.0833", "ref_cm": "900"},
    )
    assert r.status_code == 200
    body = r.json()
    room_m2 = (500 - 50 - 12) * (550 - 50 - 12) / 10_000  # ≈ 21,4 m² her oda
    assert body["total_area_m2"] == pytest.approx(2 * room_m2, rel=0.04)


@pytest.mark.parametrize(
    "data",
    [{"ref": "0.1,0.1,0.9", "ref_cm": "300"}, {"ref": "0.1,0.1,0.9,0.1"}, {"ref": "0.1,0.1,0.9,0.1", "ref_cm": "-5"}, {"ref": "0.1,0.1,1.5,0.1", "ref_cm": "300"}],
)
def test_analyze_rejects_bad_scale(data):
    r = client.post("/api/analyze", files={"file": _walled_plan()}, data=data)
    assert r.status_code == 400


def test_analyze_returns_vector_walls():
    body = client.post("/api/analyze", files={"file": _walled_plan()}).json()
    assert body["segments"] and all(len(s) == 5 for s in body["segments"])
    assert body["scale_estimated"] is True and body["scale_px_per_cm"] > 0
    assert "openings" in body


def test_analyze_uses_edited_segments():
    segs = client.post("/api/analyze", files={"file": _walled_plan()}).json()["segments"]
    # ön işleme 1000x600 planı 1024x614'e büyütmez; koordinatlar aynı kalır
    split = segs + [[500, 300, 950, 300, 12]]
    r = client.post("/api/analyze", files={"file": _walled_plan()}, data={"segments": json.dumps(split)})
    assert r.status_code == 200
    assert len(r.json()["rooms"]) == 3


@pytest.mark.parametrize(
    "segments",
    ["{bozuk", "{}", json.dumps([[1, 2, 3, 4]]), json.dumps([[1, 2, 3, 4, 0]]), json.dumps([[-1, 2, 3, 4, 5]]), json.dumps([[1, 2, 3, 4, 5]] * 501)],
)
def test_analyze_rejects_bad_segments(segments):
    r = client.post("/api/analyze", files={"file": _walled_plan()}, data={"segments": segments})
    assert r.status_code == 400


def test_render_uses_edited_segments(monkeypatch):
    monkeypatch.setattr("main.RENDER_MODEL", "mock")
    segs = client.post("/api/analyze", files={"file": _walled_plan()}).json()["segments"]
    plain = client.post("/api/render", files={"file": _walled_plan()}, data={"style": "modern"}).json()
    edited = client.post(
        "/api/render",
        files={"file": _walled_plan()},
        data={"style": "modern", "segments": json.dumps(segs + [[500, 300, 950, 300, 12]])},
    ).json()
    assert edited["control"] == "walls"
    assert edited["image_url"] != plain["image_url"]
    assert plain["fidelity"] == pytest.approx(100, abs=1)  # sahte modda render = kontrol görseli


def test_render_from_3d_view(monkeypatch):
    monkeypatch.setattr("main.RENDER_MODEL", "mock")
    r = client.post("/api/render", files={"file": _walled_plan(), "view": _walled_plan()}, data={"style": "skandinav"})
    assert r.status_code == 200 and r.json()["control"] == "view"


def test_local_model_not_installed_is_explained(monkeypatch):
    import local_model

    def missing(*_a, **_k):
        raise local_model.ModelNotInstalled("Model indirilmemiş")

    monkeypatch.setattr("main.RENDER_MODEL", "local")
    monkeypatch.setattr(local_model, "render", missing)  # model kurulu olsa da "yok" durumunu dene
    r = client.post("/api/render", files={"file": _walled_plan()}, data={"style": "modern"})
    assert r.status_code == 503
    assert "kurulmadı" in r.json()["detail"] or "indirilmemiş" in r.json()["detail"] or "CUDA" in r.json()["detail"]


def test_upscale_doubles_size():
    r = client.post("/api/upscale", files={"file": _walled_plan()}, data={"factor": "2"})
    assert r.status_code == 200
    assert (r.json()["width"], r.json()["height"]) == (2000, 1200)
    assert client.post("/api/upscale", files={"file": _walled_plan()}, data={"factor": "3"}).status_code == 400


def test_upscale_falls_back_to_lanczos_without_model(monkeypatch, tmp_path):
    import local_model

    monkeypatch.setattr(local_model, "ESRGAN_PATH", tmp_path / "yok.pth")
    monkeypatch.setattr(local_model, "_esrgan", None)
    out, method = local_model.upscale(np.zeros((10, 20, 3), np.uint8), 2)
    assert method == "lanczos" and out.shape == (20, 40, 3)


def test_esrgan_tiles_stitch_without_seams(monkeypatch):
    """Sahte model (en yakın komşu x4) ile parçalı işlemin sonucu tek parça büyütmeyle aynı olmalı."""
    torch = pytest.importorskip("torch")
    if not torch.cuda.is_available():
        pytest.skip("CUDA yok")
    import local_model

    monkeypatch.setattr(local_model, "_load_esrgan", lambda: lambda t: torch.nn.functional.interpolate(t, scale_factor=4, mode="nearest"))
    img = np.random.default_rng(0).integers(0, 256, (700, 1100, 3), np.uint8)  # 512'ye bölünmeyen boyut: kenar parçaları da denenir
    out, method = local_model.upscale(img, 4)
    assert method == "realesrgan"
    assert np.array_equal(out, img.repeat(4, 0).repeat(4, 1))


def test_render_sends_wall_map_when_walls_found(monkeypatch):
    monkeypatch.setattr("main.RENDER_MODEL", "mock")
    with patch("main.replicate.run") as run:
        walls = client.post("/api/render", files={"file": _walled_plan()}, data={"style": "modern"}).json()
        raw = client.post("/api/render", files={"file": _walled_plan()}, data={"style": "modern", "use_walls": "false"}).json()
    run.assert_not_called()
    assert walls["control"] == "walls"
    assert raw["control"] == "plan"
    assert walls["image_url"] != raw["image_url"]


def test_dxf_export_has_walls_openings_and_rooms():
    r = client.post(
        "/api/export/dxf",
        files={"file": _walled_plan()},
        data={"ref": "0.05,0.0833,0.95,0.0833", "ref_cm": "900", "names": json.dumps({"1": "Yatak Odası"})},
    )
    assert r.status_code == 200
    text = r.text
    assert text.startswith("0\nSECTION") and text.rstrip().endswith("EOF")
    segs = client.post("/api/analyze", files={"file": _walled_plan()}).json()["segments"]
    assert text.count("\nPOLYLINE\n") == len(segs)
    assert "Yatak Odasi" in text and "m2" in text  # Türkçe harf sadeleşir, m² yazılır
    assert "X-Scale-Estimated" not in r.headers


def test_dxf_coordinates_are_in_cm():
    r = client.post("/api/export/dxf", files={"file": _walled_plan()}, data={"ref": "0.05,0.0833,0.95,0.0833", "ref_cm": "900"})
    xs = [float(v) for k, v in zip(r.text.split("\n")[::2], r.text.split("\n")[1::2]) if k == "10"]
    assert max(xs) - min(xs) == pytest.approx(900 + 12, abs=15)  # dış duvar dış yüzleri ≈ 9 m + duvar


def test_dxf_without_scale_is_flagged():
    r = client.post("/api/export/dxf", files={"file": _walled_plan()})
    assert r.status_code == 200 and r.headers["X-Scale-Estimated"] == "1"
