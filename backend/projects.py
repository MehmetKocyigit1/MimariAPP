"""Proje kaydı: plan, düzenleme durumu (ölçek, duvarlar, oda adları, eşyalar) ve render'lar.

SQLite (standart kütüphane) + diskte dosyalar. DATA_DIR ortam değişkeniyle taşınabilir (Docker'da birim).
Erişim: proje kimliği (32 hex, tahmin edilemez) düzenleme, paylaşım anahtarı yalnızca okuma içindir.
shortcut: kullanıcı hesabı yok; kimliği bilen düzenleyebilir. Gerçek müşteriyle yayına çıkmadan önce oturum/parola eklenmeli.
"""

import base64
import binascii
import io
import json
import os
import re
import secrets
import sqlite3
import zipfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, Body, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response

router = APIRouter(prefix="/api")

HEX32 = re.compile(r"^[0-9a-f]{32}$")
TOKEN = re.compile(r"^[A-Za-z0-9_-]{12}$")
MAX_STATE_BYTES = 1_000_000
MAX_IMAGE_BYTES = 15 * 1024 * 1024
MAX_RENDERS = 200
DATA_URL = re.compile(r"^data:image/(png|jpeg);base64,(.+)$", re.S)


def data_dir() -> Path:
    d = Path(os.getenv("DATA_DIR", Path(__file__).parent / "data"))
    d.mkdir(parents=True, exist_ok=True)
    return d


def _db() -> sqlite3.Connection:
    con = sqlite3.connect(data_dir() / "planvizyon.db")
    con.row_factory = sqlite3.Row
    con.executescript(
        """
        CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY, share_token TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
            plan_file TEXT NOT NULL, state TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS renders (
            id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            file TEXT NOT NULL, meta TEXT NOT NULL, created_at TEXT NOT NULL);
        """
    )
    # katlar: aynı binanın projeleri ortak "building" kimliğini taşır (eski veritabanına sütun eklenir)
    if "building" not in {r[1] for r in con.execute("PRAGMA table_info(projects)")}:
        con.execute("ALTER TABLE projects ADD COLUMN building TEXT")
    return con


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")  # aynı saniyedeki işlemler de sıralansın


def _project_dir(pid: str) -> Path:
    d = data_dir() / "projects" / pid
    d.mkdir(parents=True, exist_ok=True)
    return d


def _check(pattern: re.Pattern, value: str, what: str) -> str:
    if not pattern.match(value):
        raise HTTPException(404, f"{what} bulunamadı")
    return value


def _get(con: sqlite3.Connection, pid: str) -> sqlite3.Row:
    row = con.execute("SELECT * FROM projects WHERE id = ?", (_check(HEX32, pid, "Proje"),)).fetchone()
    if not row:
        raise HTTPException(404, "Proje bulunamadı")
    return row


def _render_out(r: sqlite3.Row) -> dict:
    return {"id": r["id"], "image_url": f"/api/renders/{r['id']}/image", "created_at": r["created_at"], **json.loads(r["meta"])}


def _project_out(con: sqlite3.Connection, row: sqlite3.Row, public: bool = False) -> dict:
    renders = con.execute("SELECT * FROM renders WHERE project_id = ? ORDER BY created_at DESC, rowid DESC", (row["id"],)).fetchall()
    floors = con.execute(
        "SELECT id, name, share_token FROM projects WHERE building = ? ORDER BY created_at, rowid", (row["building"] or row["id"],)
    ).fetchall() if row["building"] else []
    out = {
        "name": row["name"],
        "state": json.loads(row["state"]),
        "renders": [_render_out(r) for r in renders],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }
    if public:
        # paylaşımda kat kimlikleri gizli: her kat kendi paylaşım anahtarıyla açılır
        return {**out, "plan_url": f"/api/share/{row['share_token']}/plan", "floors": [{"name": f["name"], "share_token": f["share_token"]} for f in floors]}
    return {
        **out,
        "id": row["id"],
        "share_token": row["share_token"],
        "plan_url": f"/api/projects/{row['id']}/plan",
        "building": row["building"],
        "floors": [{"id": f["id"], "name": f["name"]} for f in floors],
    }


def _plan_from_upload(file: UploadFile) -> tuple[bytes, str, dict]:
    """Yüklenen dosyayı plan görseline çevirir: (baytlar, uzantı, başlangıç durumu). PDF/DXF → PNG."""
    from importers import ImportError_, dxf_to_png, pdf_to_png
    from main import ALLOWED_TYPES, MAX_UPLOAD_BYTES  # döngüsel içe aktarmayı önlemek için burada

    data = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Dosya 10 MB'tan büyük")
    fname = (file.filename or "").lower()
    try:
        if file.content_type == "application/pdf" or fname.endswith(".pdf"):
            return pdf_to_png(data), "png", {}
        if fname.endswith(".dxf"):
            png, px_per_cm = dxf_to_png(data)
            # DXF birimi biliniyor: ölçeği kullanıcı girmeden hazırla (görselin yatay ortasında tam genişlik)
            w = int.from_bytes(png[16:20], "big")
            return png, "png", {"scale": {"pts": [[0.0, 0.5], [1.0, 0.5]], "cm": round(w / px_per_cm, 1), "from_dxf": True}}
    except ImportError_ as e:
        raise HTTPException(400, str(e))
    if file.content_type not in ALLOWED_TYPES:
        raise HTTPException(400, "Plan PNG, JPG, WEBP, PDF ya da DXF olmalı (DWG için AutoCAD'de DXF olarak kaydedin)")
    return data, {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}[file.content_type], {}


@router.post("/projects")
def create_project(file: UploadFile, name: str = Form(""), building_of: str = Form("")):
    """building_of: var olan bir projenin kimliği verilirse yeni proje onun binasına yeni kat olarak eklenir."""
    data, ext, state = _plan_from_upload(file)
    pid, token = secrets.token_hex(16), secrets.token_urlsafe(9)
    name = (name.strip() or Path(file.filename or "Plan").stem)[:80]
    with closing(_db()) as con, con:
        building = None
        if building_of:
            parent = _get(con, building_of)
            building = parent["building"] or parent["id"]
            con.execute("UPDATE projects SET building = ? WHERE id = ?", (building, parent["id"]))
        (_project_dir(pid) / f"plan.{ext}").write_bytes(data)
        con.execute(
            "INSERT INTO projects (id, share_token, name, plan_file, state, created_at, updated_at, building) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (pid, token, name, f"plan.{ext}", json.dumps(state), _now(), _now(), building),
        )
        return _project_out(con, _get(con, pid))


@router.get("/projects")
def list_projects():
    """Projelerim ekranı: son güncellenen başta, kapak olarak son render ya da plan.

    shortcut: hesap yok, tüm projeler listelenir; web'de canlıya çıkarken kullanıcıya göre süzülmeli (docs/YAYIN-NOTLARI.md)
    """
    with closing(_db()) as con:
        rows = con.execute(
            """SELECT p.id, p.name, p.updated_at, p.building, COUNT(r.id) AS renders,
                      (SELECT id FROM renders WHERE project_id = p.id ORDER BY created_at DESC, rowid DESC LIMIT 1) AS cover
               FROM projects p LEFT JOIN renders r ON r.project_id = p.id
               GROUP BY p.id ORDER BY p.updated_at DESC"""
        ).fetchall()
    return [
        {
            "id": r["id"],
            "name": r["name"],
            "updated_at": r["updated_at"],
            "renders": r["renders"],
            "building": r["building"],
            "cover_url": f"/api/renders/{r['cover']}/image" if r["cover"] else f"/api/projects/{r['id']}/plan",
        }
        for r in rows
    ]


# ── Yedek: proje dışa/içe aktarma (zip) ──────────────────────────────────────
EXPORT_FILE = re.compile(r"^(project\.json|plan\.(png|jpg|webp)|renders/[0-9a-f]{32}\.(jpg|png))$")
MAX_IMPORT_BYTES = 300 * 1024 * 1024
MAX_IMPORT_FILES = MAX_RENDERS + 2


def _export_zip(con: sqlite3.Connection, row: sqlite3.Row) -> bytes:
    d = _project_dir(row["id"])
    renders = con.execute("SELECT * FROM renders WHERE project_id = ? ORDER BY created_at, rowid", (row["id"],)).fetchall()
    meta = {
        "format": "planvizyon-proje-1",
        "name": row["name"],
        "state": json.loads(row["state"]),
        "plan_file": row["plan_file"],
        "renders": [{"file": r["file"], "meta": json.loads(r["meta"]), "created_at": r["created_at"]} for r in renders],
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("project.json", json.dumps(meta, ensure_ascii=False, indent=1))
        z.write(d / row["plan_file"], row["plan_file"])
        for r in renders:
            if (d / "renders" / r["file"]).exists():
                z.write(d / "renders" / r["file"], f"renders/{r['file']}")
    return buf.getvalue()


def _safe_name(name: str) -> str:
    return re.sub(r'[\\/:*?"<>|]+', "_", name).strip() or "proje"


@router.get("/projects/{pid}/export")
def export_project(pid: str):
    with closing(_db()) as con:
        row = _get(con, pid)
        data = _export_zip(con, row)
    fname = quote(f"{_safe_name(row['name'])}.planvizyon.zip")
    return Response(data, media_type="application/zip", headers={"Content-Disposition": f"attachment; filename*=UTF-8''{fname}"})


@router.get("/backup")
def backup_all():
    """Tüm projeler: her proje ayrı zip, hepsi tek zip içinde (Projelerim → İçe aktar ile geri yüklenir)."""
    buf = io.BytesIO()
    with closing(_db()) as con, zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as z:
        for row in con.execute("SELECT * FROM projects ORDER BY created_at").fetchall():
            z.writestr(f"{_safe_name(row['name'])}-{row['id'][:8]}.planvizyon.zip", _export_zip(con, row))
    stamp = datetime.now().strftime("%Y-%m-%d")
    return Response(buf.getvalue(), media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="planvizyon-yedek-{stamp}.zip"'})


def _import_one(con: sqlite3.Connection, z: zipfile.ZipFile) -> str:
    names = z.namelist()
    if len(names) > MAX_IMPORT_FILES or any(not EXPORT_FILE.match(n) for n in names) or "project.json" not in names:
        raise HTTPException(400, "Bu bir PlanVizyon proje dosyası değil")
    if sum(i.file_size for i in z.infolist()) > MAX_IMPORT_BYTES:
        raise HTTPException(413, "Proje dosyası çok büyük")
    try:
        meta = json.loads(z.read("project.json"))
        if meta.get("format") != "planvizyon-proje-1" or not isinstance(meta.get("state"), dict):
            raise ValueError
        plan_file = meta["plan_file"]
        if not EXPORT_FILE.match(plan_file) or not plan_file.startswith("plan.") or plan_file not in names:
            raise ValueError
    except (ValueError, KeyError, TypeError):
        raise HTTPException(400, "Proje dosyası bozuk")
    pid, token = secrets.token_hex(16), secrets.token_urlsafe(9)
    d = _project_dir(pid)
    (d / plan_file).write_bytes(z.read(plan_file))
    con.execute(
        "INSERT INTO projects (id, share_token, name, plan_file, state, created_at, updated_at, building) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)",
        (pid, token, str(meta.get("name", "İçe aktarılan"))[:80], plan_file, json.dumps(meta["state"], ensure_ascii=False), _now(), _now()),
    )
    (d / "renders").mkdir(exist_ok=True)
    for r in meta.get("renders", [])[:MAX_RENDERS]:
        src = f"renders/{r.get('file', '')}"
        if src not in names:
            continue
        rid = secrets.token_hex(16)  # yeni kimlik: aynı yedek iki kez yüklenince çakışmasın
        fname = f"{rid}.{src.rsplit('.', 1)[1]}"
        (d / "renders" / fname).write_bytes(z.read(src))
        con.execute("INSERT INTO renders VALUES (?, ?, ?, ?, ?)", (rid, pid, fname, json.dumps(r.get("meta", {}), ensure_ascii=False), r.get("created_at") or _now()))
    return pid


@router.post("/projects/import")
def import_projects(file: UploadFile):
    """Tek proje zip'i ya da tüm yedek zip'i; her proje yeni kimlikle eklenir (var olanların üzerine yazmaz)."""
    data = file.file.read(MAX_IMPORT_BYTES + 1)
    if len(data) > MAX_IMPORT_BYTES:
        raise HTTPException(413, "Dosya çok büyük")
    try:
        outer = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise HTTPException(400, "Zip dosyası değil")
    ids = []
    with outer, closing(_db()) as con, con:
        inner = [n for n in outer.namelist() if n.endswith(".planvizyon.zip")]
        if inner:
            if len(inner) > 1000:
                raise HTTPException(400, "Yedekte çok fazla proje var")
            for n in inner:
                with zipfile.ZipFile(io.BytesIO(outer.read(n))) as z:
                    ids.append(_import_one(con, z))
        else:
            ids.append(_import_one(con, outer))
    return {"imported": ids}


@router.get("/projects/{pid}")
def get_project(pid: str):
    with closing(_db()) as con:
        return _project_out(con, _get(con, pid))


@router.put("/projects/{pid}")
def update_project(pid: str, body: dict = Body(...)):
    """Adı ve/veya düzenleme durumunu (ölçek, duvarlar, oda adları, eşyalar, filigran…) kaydeder."""
    with closing(_db()) as con, con:
        row = _get(con, pid)
        name, state = row["name"], row["state"]
        if "name" in body:
            if not isinstance(body["name"], str) or not body["name"].strip():
                raise HTTPException(400, "Proje adı boş olamaz")
            name = body["name"].strip()[:80]
        if "state" in body:
            if not isinstance(body["state"], dict):
                raise HTTPException(400, "Durum bir nesne olmalı")
            state = json.dumps(body["state"], ensure_ascii=False)
            if len(state.encode()) > MAX_STATE_BYTES:
                raise HTTPException(413, "Proje durumu çok büyük")
        con.execute("UPDATE projects SET name = ?, state = ?, updated_at = ? WHERE id = ?", (name, state, _now(), pid))
        return _project_out(con, _get(con, pid))


@router.delete("/projects/{pid}")
def delete_project(pid: str):
    with closing(_db()) as con, con:
        _get(con, pid)
        con.execute("DELETE FROM renders WHERE project_id = ?", (pid,))
        con.execute("DELETE FROM projects WHERE id = ?", (pid,))
    for f in sorted(_project_dir(pid).rglob("*"), reverse=True):
        f.unlink() if f.is_file() else f.rmdir()
    _project_dir(pid).rmdir()
    return {"deleted": pid}


def _plan_file(con: sqlite3.Connection, row: sqlite3.Row) -> FileResponse:
    return FileResponse(_project_dir(row["id"]) / row["plan_file"])


@router.get("/projects/{pid}/plan")
def project_plan(pid: str):
    with closing(_db()) as con:
        return _plan_file(con, _get(con, pid))


@router.post("/projects/{pid}/renders")
def add_render(pid: str, body: dict = Body(...)):
    """Render görselini (data URL) ve bilgilerini projeye kalıcı olarak ekler."""
    m = DATA_URL.match(str(body.get("image", "")))
    if not m:
        raise HTTPException(400, "Görsel data URL (png/jpeg) olmalı")
    try:
        img = base64.b64decode(m.group(2), validate=True)
    except binascii.Error:
        raise HTTPException(400, "Görsel bozuk")
    if len(img) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "Görsel çok büyük")
    meta = body.get("meta", {})
    if not isinstance(meta, dict) or len(json.dumps(meta)) > 10_000:
        raise HTTPException(400, "Render bilgisi geçersiz")
    with closing(_db()) as con, con:
        _get(con, pid)
        if con.execute("SELECT COUNT(*) FROM renders WHERE project_id = ?", (pid,)).fetchone()[0] >= MAX_RENDERS:
            raise HTTPException(409, f"Bir projede en fazla {MAX_RENDERS} render saklanır; eskileri silin")
        rid = secrets.token_hex(16)
        fname = f"{rid}.{'jpg' if m.group(1) == 'jpeg' else 'png'}"
        renders = _project_dir(pid) / "renders"
        renders.mkdir(exist_ok=True)
        (renders / fname).write_bytes(img)
        meta.pop("image_url", None)
        con.execute("INSERT INTO renders VALUES (?, ?, ?, ?, ?)", (rid, pid, fname, json.dumps(meta, ensure_ascii=False), _now()))
        con.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (_now(), pid))
        return _render_out(con.execute("SELECT * FROM renders WHERE id = ?", (rid,)).fetchone())


@router.delete("/projects/{pid}/renders/{rid}")
def delete_render(pid: str, rid: str):
    with closing(_db()) as con, con:
        _get(con, pid)
        r = con.execute("SELECT * FROM renders WHERE id = ? AND project_id = ?", (_check(HEX32, rid, "Render"), pid)).fetchone()
        if not r:
            raise HTTPException(404, "Render bulunamadı")
        con.execute("DELETE FROM renders WHERE id = ?", (rid,))
    (_project_dir(pid) / "renders" / r["file"]).unlink(missing_ok=True)
    return {"deleted": rid}


@router.get("/renders/{rid}/image")
def render_image(rid: str):
    # render kimliği tahmin edilemez; paylaşım sayfası da bu adresi kullanır
    with closing(_db()) as con:
        r = con.execute("SELECT * FROM renders WHERE id = ?", (_check(HEX32, rid, "Render"),)).fetchone()
    if not r:
        raise HTTPException(404, "Render bulunamadı")
    return FileResponse(_project_dir(r["project_id"]) / "renders" / r["file"])


def _by_token(con: sqlite3.Connection, token: str) -> sqlite3.Row:
    row = con.execute("SELECT * FROM projects WHERE share_token = ?", (_check(TOKEN, token, "Paylaşım"),)).fetchone()
    if not row:
        raise HTTPException(404, "Paylaşım bulunamadı")
    return row


@router.get("/share/{token}")
def shared_project(token: str):
    """Paylaşım sayfası: salt okunur proje (kimlik ve düzenleme adresi yok)."""
    with closing(_db()) as con:
        return _project_out(con, _by_token(con, token), public=True)


@router.get("/share/{token}/plan")
def shared_plan(token: str):
    with closing(_db()) as con:
        return _plan_file(con, _by_token(con, token))
