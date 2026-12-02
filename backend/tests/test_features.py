"""PDF/DXF içe aktarma, render kuyruğu, kapı/pencere düzeltme, eğik duvar, yedek, katlar, hata kaydı."""

import io
import json
import time
import zipfile

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from importers import dxf_to_png, parse_dxf, pdf_to_png
from main import app
from walls import analyze

client = TestClient(app, raise_server_exceptions=False)


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setattr("main.RENDER_MODEL", "mock")


def _png_plan():
    img = np.full((600, 1000), 255, np.uint8)
    cv2.rectangle(img, (50, 50), (950, 550), 0, 12)
    cv2.line(img, (500, 50), (500, 250), 0, 12)
    cv2.line(img, (500, 350), (500, 550), 0, 12)  # 100 px kapı boşluğu
    return ("plan.png", cv2.imencode(".png", img)[1].tobytes(), "image/png")


def _pdf():
    im = Image.new("RGB", (800, 500), "white")
    ImageDraw.Draw(im).rectangle((40, 40, 760, 460), outline="black", width=10)
    buf = io.BytesIO()
    im.save(buf, format="PDF")
    return buf.getvalue()


def _dxf(walls_layer="DUVAR", units=5):
    """10 m × 6 m daire, iç duvar; birim cm (INSUNITS=5). Mobilya katmanı da var."""
    out = ["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", str(units), "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"]

    def rect(x1, y1, x2, y2, layer):
        out.extend(["0", "LWPOLYLINE", "8", layer, "70", "1"])
        for x, y in ((x1, y1), (x2, y1), (x2, y2), (x1, y2)):
            out.extend(["10", str(x), "20", str(y)])

    # çift çizgili dış duvar (20 cm) ve iç duvar
    rect(0, 0, 1000, 600, walls_layer)
    rect(20, 20, 980, 580, walls_layer)
    out.extend(["0", "LINE", "8", walls_layer, "10", "490", "20", "20", "11", "490", "21", "580"])
    out.extend(["0", "LINE", "8", walls_layer, "10", "510", "20", "20", "11", "510", "21", "580"])
    rect(100, 100, 300, 190, "MOBILYA")  # koltuk: duvar katmanı varsa çizilmemeli
    out.extend(["0", "ENDSEC", "0", "EOF"])
    return "\n".join(out).encode()


# ── PDF / DXF ────────────────────────────────────────────────────────────────
def test_pdf_first_page_becomes_png():
    img = cv2.imdecode(np.frombuffer(pdf_to_png(_pdf()), np.uint8), cv2.IMREAD_GRAYSCALE)
    assert max(img.shape) == pytest.approx(2000, abs=2)
    assert img.min() < 50  # çizgi var


def test_dxf_parse_units_layers_and_closed_polylines():
    shapes, unit_cm = parse_dxf(_dxf().decode())
    assert unit_cm == 1.0
    layers = {s[0] for s in shapes}
    assert layers == {"DUVAR", "MOBILYA"}
    assert all(closed for layer, pts, closed in shapes if len(pts) == 4)


def test_dxf_to_png_scale_and_double_lines_merge():
    png, px_per_cm = dxf_to_png(_dxf())
    img = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_GRAYSCALE)
    assert img.shape[1] == pytest.approx(1000 * px_per_cm + 80, abs=3)  # 10 m genişlik + kenar boşluğu
    r = analyze(img, px_per_cm)
    assert len(r["rooms"]) == 2  # çift çizgiler tek duvara birleşti, iç duvar iki oda yaptı
    assert r["total_area_m2"] == pytest.approx(2 * 4.7 * 5.6, rel=0.08)


def test_project_from_dxf_has_scale_and_from_pdf_has_plan():
    p = client.post("/api/projects", files={"file": ("kat.dxf", _dxf(), "application/octet-stream")}).json()
    assert p["state"]["scale"]["from_dxf"] is True and p["state"]["scale"]["cm"] == pytest.approx(1000 + 80 / 1.52, abs=2)  # 10 m + iki yanda 40 px kenar
    assert client.get(p["plan_url"]).headers["content-type"] == "image/png"
    q = client.post("/api/projects", files={"file": ("plan.pdf", _pdf(), "application/pdf")})
    assert q.status_code == 200 and client.get(q.json()["plan_url"]).status_code == 200


@pytest.mark.parametrize(
    "f",
    [("x.dwg", b"AC1027 ikili", "application/octet-stream"), ("x.dxf", b"bu dxf degil", "application/octet-stream"), ("x.pdf", b"%PDF-bozuk", "application/pdf")],
)
def test_bad_imports_are_clear_400(f):
    r = client.post("/api/projects", files={"file": f})
    assert r.status_code == 400 and r.json()["detail"]


# ── Render kuyruğu ───────────────────────────────────────────────────────────
def test_render_job_queue_finishes_with_result():
    r = client.post("/api/render/jobs", files={"file": _png_plan()}, data={"style": "modern"})
    assert r.status_code == 200
    jid = r.json()["job_id"]
    for _ in range(100):
        s = client.get(f"/api/render/jobs/{jid}").json()
        if s["status"] in ("done", "error"):
            break
        time.sleep(0.05)
    assert s["status"] == "done" and s["progress"] == 1.0
    assert s["result"]["image_url"].startswith("data:image/png") and s["result"]["control"] == "walls"


def test_render_job_rejects_bad_input_before_queueing():
    assert client.post("/api/render/jobs", files={"file": _png_plan()}, data={"style": "yok"}).status_code == 400
    assert client.get("/api/render/jobs/olmayan").status_code == 404


def test_render_job_error_is_reported(monkeypatch):
    monkeypatch.setattr("main.RENDER_MODEL", "local")  # model kurulu değil → iş hata ile biter
    monkeypatch.setattr("main.local_model.render", lambda *a, **k: (_ for _ in ()).throw(__import__("local_model").ModelNotInstalled("kurulmadı")))
    jid = client.post("/api/render/jobs", files={"file": _png_plan()}, data={"style": "modern"}).json()["job_id"]
    for _ in range(100):
        s = client.get(f"/api/render/jobs/{jid}").json()
        if s["status"] == "error":
            break
        time.sleep(0.05)
    assert s["status"] == "error" and s["code"] == 503 and "kurulmadı" in s["error"]


# ── Kapı / pencere düzeltme, eğik duvar ──────────────────────────────────────
def test_opening_kind_override():
    base = client.post("/api/analyze", files={"file": _png_plan()}).json()
    door = next(o for o in base["openings"] if o["kind"] == "door")
    mx, my = (door["seg"][0] + door["seg"][2]) / 2, (door["seg"][1] + door["seg"][3]) / 2
    fixed = client.post("/api/analyze", files={"file": _png_plan()}, data={"opening_kinds": json.dumps([{"x": mx, "y": my, "kind": "window"}])}).json()
    o = min(fixed["openings"], key=lambda o: abs((o["seg"][1] + o["seg"][3]) / 2 - my) + abs((o["seg"][0] + o["seg"][2]) / 2 - mx))
    assert o["kind"] == "window" and o["manual"] is True


@pytest.mark.parametrize("bad", ["{", "[1]", json.dumps([{"x": 1, "y": 1, "kind": "kapi"}]), json.dumps([{"x": -5, "y": 1, "kind": "door"}])])
def test_opening_kind_validation(bad):
    assert client.post("/api/analyze", files={"file": _png_plan()}, data={"opening_kinds": bad}).status_code == 400


def test_diagonal_wall_detected():
    img = np.full((600, 800), 255, np.uint8)
    cv2.polylines(img, [np.array([[50, 50], [750, 50], [750, 400], [550, 550], [50, 550]], np.int32)], True, 0, 12)
    segs = analyze(img)["segments"]
    diag = [s for s in segs if s[0] != s[2] and s[1] != s[3]]
    assert len(diag) == 1
    x1, y1, x2, y2, _ = diag[0]
    assert abs(abs(np.degrees(np.arctan2(y2 - y1, x2 - x1))) - 36.9) < 6  # 200×150 kesik: ~37°


# ── Yedek ve katlar ──────────────────────────────────────────────────────────
def _data_url():
    import base64

    return "data:image/png;base64," + base64.b64encode(cv2.imencode(".png", np.zeros((8, 8), np.uint8))[1].tobytes()).decode()


def test_export_import_roundtrip():
    p = client.post("/api/projects", files={"file": _png_plan()}).json()
    client.put(f"/api/projects/{p['id']}", json={"name": "Lale A3", "state": {"names": {"1": "Salon"}}})
    client.post(f"/api/projects/{p['id']}/renders", json={"image": _data_url(), "meta": {"style": "luks"}})
    z = client.get(f"/api/projects/{p['id']}/export")
    assert z.status_code == 200 and z.headers["content-type"] == "application/zip"
    r = client.post("/api/projects/import", files={"file": ("a.zip", z.content, "application/zip")}).json()
    q = client.get(f"/api/projects/{r['imported'][0]}").json()
    assert q["id"] != p["id"] and q["name"] == "Lale A3" and q["state"]["names"] == {"1": "Salon"}
    assert len(q["renders"]) == 1 and q["renders"][0]["style"] == "luks"
    assert client.get(q["renders"][0]["image_url"]).status_code == 200


def test_full_backup_restores_every_project():
    for _ in range(2):
        client.post("/api/projects", files={"file": _png_plan()})
    b = client.get("/api/backup")
    r = client.post("/api/projects/import", files={"file": ("yedek.zip", b.content, "application/zip")}).json()
    assert len(r["imported"]) == 2 and len(client.get("/api/projects").json()) == 4


@pytest.mark.parametrize("names", [["../../kotu.txt"], ["project.json", "plan.png", "renders/x.exe"]])
def test_import_rejects_unsafe_zip(names):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for n in names:
            z.writestr(n, "x")
    assert client.post("/api/projects/import", files={"file": ("k.zip", buf.getvalue(), "application/zip")}).status_code == 400


def test_floors_share_a_building():
    a = client.post("/api/projects", files={"file": _png_plan()}, data={"name": "Zemin kat"}).json()
    b = client.post("/api/projects", files={"file": _png_plan()}, data={"name": "1. kat", "building_of": a["id"]}).json()
    floors = client.get(f"/api/projects/{a['id']}").json()["floors"]
    assert [f["name"] for f in floors] == ["Zemin kat", "1. kat"] and b["building"] == a["id"]
    shared = client.get(f"/api/share/{a['share_token']}").json()
    assert [f["name"] for f in shared["floors"]] == ["Zemin kat", "1. kat"] and "id" not in shared["floors"][0]


# ── Hata kaydı ───────────────────────────────────────────────────────────────
def test_unexpected_error_hides_details_and_client_log_ok(monkeypatch):
    monkeypatch.setattr("main.analyze", lambda *a, **k: 1 / 0)
    r = client.post("/api/analyze", files={"file": _png_plan()})
    assert r.status_code == 500 and "kayıt no" in r.json()["detail"] and "ZeroDivision" not in r.json()["detail"]
    assert client.post("/api/log", json={"message": "x" * 5000, "where": "App"}).json() == {"ok": True}
