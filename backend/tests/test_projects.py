import base64

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from main import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def tmp_data(monkeypatch, tmp_path):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))


def _plan():
    img = np.full((200, 300), 255, np.uint8)
    cv2.rectangle(img, (20, 20), (280, 180), 0, 8)
    return ("daire 3.png", cv2.imencode(".png", img)[1].tobytes(), "image/png")


def _data_url():
    return "data:image/png;base64," + base64.b64encode(cv2.imencode(".png", np.zeros((10, 10), np.uint8))[1].tobytes()).decode()


def _create():
    r = client.post("/api/projects", files={"file": _plan()})
    assert r.status_code == 200
    return r.json()


def test_create_and_get_project():
    p = _create()
    assert len(p["id"]) == 32 and p["name"] == "daire 3" and p["state"] == {} and p["renders"] == []
    assert client.get(p["plan_url"]).status_code == 200
    assert client.get(f"/api/projects/{p['id']}").json()["share_token"] == p["share_token"]


def test_state_is_saved():
    p = _create()
    state = {"scale": {"pts": [[0, 0], [1, 0]], "cm": 900}, "names": {"1": "Salon"}, "furniture": [{"type": "koltuk", "x": 10}]}
    r = client.put(f"/api/projects/{p['id']}", json={"name": "Lale Evleri A3", "state": state})
    assert r.status_code == 200
    got = client.get(f"/api/projects/{p['id']}").json()
    assert got["name"] == "Lale Evleri A3" and got["state"] == state


def test_renders_persist_and_delete():
    p = _create()
    r = client.post(f"/api/projects/{p['id']}/renders", json={"image": _data_url(), "meta": {"style": "modern", "seed": 5}})
    assert r.status_code == 200
    rec = r.json()
    assert rec["style"] == "modern" and client.get(rec["image_url"]).status_code == 200
    assert len(client.get(f"/api/projects/{p['id']}").json()["renders"]) == 1
    assert client.delete(f"/api/projects/{p['id']}/renders/{rec['id']}").status_code == 200
    assert client.get(rec["image_url"]).status_code == 404


def test_share_is_read_only_and_hides_id():
    p = _create()
    client.post(f"/api/projects/{p['id']}/renders", json={"image": _data_url(), "meta": {}})
    s = client.get(f"/api/share/{p['share_token']}").json()
    assert "id" not in s and "share_token" not in s and len(s["renders"]) == 1
    assert client.get(s["plan_url"]).status_code == 200
    assert client.put(f"/api/share/{p['share_token']}", json={"name": "x"}).status_code == 405


@pytest.mark.parametrize("pid", ["yok", "../../etc", "0" * 32])
def test_unknown_or_malformed_ids_are_404(pid):
    assert client.get(f"/api/projects/{pid}").status_code == 404


@pytest.mark.parametrize(
    "body",
    [{"image": "http://x/y.png"}, {"image": "data:image/png;base64,!!!"}, {"image": _data_url(), "meta": "x"}],
)
def test_bad_render_rejected(body):
    p = _create()
    assert client.post(f"/api/projects/{p['id']}/renders", json=body).status_code == 400


def test_bad_state_rejected():
    p = _create()
    assert client.put(f"/api/projects/{p['id']}", json={"state": [1, 2]}).status_code == 400
    assert client.put(f"/api/projects/{p['id']}", json={"name": "  "}).status_code == 400
    assert client.put(f"/api/projects/{p['id']}", json={"state": {"x": "a" * 1_000_001}}).status_code == 413


def test_delete_project_removes_files(tmp_path):
    p = _create()
    client.post(f"/api/projects/{p['id']}/renders", json={"image": _data_url(), "meta": {}})
    assert client.delete(f"/api/projects/{p['id']}").status_code == 200
    assert not (tmp_path / "projects" / p["id"]).exists()
    assert client.get(f"/api/projects/{p['id']}").status_code == 404


def test_list_projects_newest_first_with_cover():
    a = _create()
    b = _create()
    client.put(f"/api/projects/{a['id']}", json={"name": "Son düzenlenen"})
    rec = client.post(f"/api/projects/{a['id']}/renders", json={"image": _data_url(), "meta": {}}).json()
    items = client.get("/api/projects").json()
    assert [i["id"] for i in items][:2] == [a["id"], b["id"]]
    assert items[0]["name"] == "Son düzenlenen" and items[0]["renders"] == 1
    assert items[0]["cover_url"] == rec["image_url"]
    assert items[1]["cover_url"].endswith("/plan")
