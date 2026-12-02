"""Aralık özellikleri: oda yazısı okuma (OCR), bölge düzenleme (inpaint)."""

import base64
import time

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from labels import match_label, ocr_available, read_room_names
from main import app
from walls import analyze

client = TestClient(app, raise_server_exceptions=False)


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setattr("main.RENDER_MODEL", "mock")


def _labeled_plan(texts=True):
    img = np.full((600, 1000), 255, np.uint8)
    cv2.rectangle(img, (50, 50), (950, 550), 0, 12)
    cv2.line(img, (500, 50), (500, 550), 0, 12)
    if texts:
        cv2.putText(img, "SALON", (170, 310), cv2.FONT_HERSHEY_SIMPLEX, 1.4, 0, 3)
        cv2.putText(img, "MUTFAK", (640, 310), cv2.FONT_HERSHEY_SIMPLEX, 1.4, 0, 3)
    return img


@pytest.mark.parametrize(
    "text,name",
    [("SALON", "Salon"), ("Y.ODASI", "Yatak odası"), ("YATAK ODASI 12,5 m²", "Yatak odası"), ("ÇOCUK ODASI", "Çocuk odası"),
     ("wc", "WC"), ("E.BANYO", "Banyo"), ("MUTFAK", "Mutfak"), ("BALKON", "Balkon"), ("OH", "Salon"), ("12.40", None), ("ı;", None)],
)
def test_match_label(text, name):
    assert match_label(text) == name


def test_read_room_names_fake_ocr_prefers_useful_name():
    gray = _labeled_plan(texts=False)
    a = analyze(gray)
    ids = [r["id"] for r in a["rooms"]]
    assert len(ids) == 2
    # her oda 3 dönüşle okunur; ilk odada balkon ve salon birlikte: salon kazanır
    pages = [[{"text": "BALKON"}], [{"text": "SALON"}], [], [{"text": "12.40"}], [], []]
    names = read_room_names(gray, a["labels"], ids, ocr=lambda paths: pages[: len(paths)])
    assert names == {ids[0]: "Salon"}


@pytest.mark.skipif(not ocr_available(), reason="Windows OCR yalnızca Windows'ta")
def test_labels_endpoint_reads_turkish_room_names():
    png = cv2.imencode(".png", _labeled_plan())[1].tobytes()
    r = client.post("/api/labels", files={"file": ("plan.png", png, "image/png")})
    assert r.status_code == 200
    assert sorted(r.json()["names"].values()) == ["Mutfak", "Salon"]


def _wait(jid):
    for _ in range(100):
        s = client.get(f"/api/render/jobs/{jid}").json()
        if s["status"] in ("done", "error"):
            return s
        time.sleep(0.05)
    raise AssertionError("iş bitmedi")


def _jpg_and_mask(painted=True):
    img = np.full((320, 512, 3), 200, np.uint8)
    mask = np.zeros((320, 512), np.uint8)
    if painted:
        mask[100:200, 100:300] = 255
    return cv2.imencode(".jpg", img)[1].tobytes(), cv2.imencode(".png", mask)[1].tobytes()


def test_inpaint_job_mock_changes_only_painted_region():
    img, mask = _jpg_and_mask()
    r = client.post("/api/inpaint/jobs", files={"file": ("r.jpg", img, "image/jpeg"), "mask": ("m.png", mask, "image/png")}, data={"prompt": "white marble floor", "seed": "5"})
    assert r.status_code == 200
    s = _wait(r.json()["job_id"])
    assert s["status"] == "done" and s["result"]["seed"] == 5 and s["result"]["edit"] == "white marble floor"
    out = cv2.imdecode(np.frombuffer(base64.b64decode(s["result"]["image_url"].split(",")[1]), np.uint8), cv2.IMREAD_COLOR)
    assert abs(int(out[150, 200, 0]) - 200) > 10  # boyanan yer değişti
    assert abs(int(out[10, 10, 0]) - 200) < 5  # boyanmayan yer aynı


def test_inpaint_rejects_empty_mask_and_prompt():
    img, mask = _jpg_and_mask(painted=False)
    files = {"file": ("r.jpg", img, "image/jpeg"), "mask": ("m.png", mask, "image/png")}
    assert client.post("/api/inpaint/jobs", files=files, data={"prompt": "marble"}).status_code == 400
    img, mask = _jpg_and_mask()
    files = {"file": ("r.jpg", img, "image/jpeg"), "mask": ("m.png", mask, "image/png")}
    assert client.post("/api/inpaint/jobs", files=files, data={"prompt": "  "}).status_code == 400
