from fastapi.testclient import TestClient

from main import app

client = TestClient(app)


def test_health():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


def test_styles_lists_four():
    r = client.get("/api/styles")
    assert r.status_code == 200
    assert {s["id"] for s in r.json()["styles"]} == {"modern", "klasik", "skandinav", "luks"}


def test_styles_has_base_prompt():
    body = client.get("/api/styles").json()
    assert body["base_prompt"]
    assert all(s["label"] and s["prompt"] for s in body["styles"])
    assert {l["id"] for l in body["lighting"]} == {"gunduz", "gun_batimi", "gece"}


def test_frontend_served_when_built(tmp_path):
    from fastapi import FastAPI

    from main import mount_frontend

    (tmp_path / "index.html").write_text("<h1>PlanVizyon</h1>", encoding="utf-8")
    demo = FastAPI()

    @demo.get("/api/x")
    def x():
        return {"ok": True}

    mount_frontend(demo, str(tmp_path))
    c = TestClient(demo)
    assert "PlanVizyon" in c.get("/").text
    assert c.get("/api/x").json() == {"ok": True}  # API yolları arayüzden önce


def test_no_frontend_mount_without_build(tmp_path):
    from fastapi import FastAPI

    from main import mount_frontend

    demo = FastAPI()
    mount_frontend(demo, str(tmp_path))  # index.html yok
    assert TestClient(demo).get("/").status_code == 404
