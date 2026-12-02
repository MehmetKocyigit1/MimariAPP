import base64
import io
import json
import logging
import os
import secrets
import threading
from contextlib import asynccontextmanager
from logging.handlers import RotatingFileHandler
from pathlib import Path

import cv2
import numpy as np
import replicate
from dotenv import load_dotenv
from fastapi import Body, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import UnidentifiedImageError
from replicate.exceptions import ReplicateException

import jobs
import local_model
from dxf import build_dxf
from fidelity import fidelity_score
from labels import ocr_available, read_room_names
from preprocess import preprocess_plan
from projects import data_dir, router as projects_router
from walls import analyze, overlay, px_per_cm_from_ref, wall_control_image

load_dotenv()

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
ALLOWED_TYPES = {"image/png", "image/jpeg", "image/webp"}

# varsayılan mock: .env yoksa (yeni bilgisayar, Docker) render 500 yerine kontrol görseli döner
RENDER_MODEL = os.getenv("RENDER_MODEL", "mock")
CORS_ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if o.strip()]

# SDXL metin kodlayıcısı yalnızca ilk ~77 sözcük parçasını okur: genel sözler kısa tutulur,
# kullanıcının isteği (oda, malzeme, not) stil ve ışıktan önce gelir ki kırpılmasın (_prepare_render)
BASE_PROMPT = (
    "photorealistic top-down 3D render of a furnished apartment floor plan, "
    "walls exactly matching the control image, realistic materials, no text"
)

# 3D gezintide "Bu açıdan render al": kamera görüntüsünün çizgileri korunur, göz hizası iç mekân fotoğrafı
VIEW_PROMPT = (
    "professional interior design photograph, photorealistic, eye-level, wide angle, "
    "modern furnished room, smooth plastered walls, realistic light and soft shadows, high detail"
)

LIGHTING = {
    "gunduz": {"label": "Gündüz", "prompt": "bright natural daylight streaming through the windows, soft realistic shadows, global illumination"},
    "gun_batimi": {"label": "Gün batımı", "prompt": "warm golden hour sunlight streaming through the windows, long soft shadows, global illumination"},
    "gece": {"label": "Gece", "prompt": "night scene, warm recessed ceiling lights and lamps on, cozy ambient glow, dark sky outside the windows"},
}
MAX_NOTE_CHARS = 300
MAX_REF_CM = 10_000  # 100 m'den uzun ölçü çizgisi plan için anlamsız
MAX_SEGMENTS = 500  # düzenlenmiş duvar sayısı sınırı (istek boyutu)
MAX_COORD = 4096  # analiz görseli ≤1024 px; pay bırakılmış üst sınır
MAX_WALL_T = 200
MAX_UPSCALE_SIDE = 8192
MIN_WALL_RATIO = 0.01  # duvar pikseli %1'in altındaysa tespit güvenilmez, ham plan kullanılır
MAX_SEED = 2**31 - 1

STYLES = {
    "modern": {"label": "Modern", "prompt": "modern minimalist interior, light grey walls, large format porcelain tiles, matte black fixtures, clean lines"},
    "klasik": {"label": "Klasik", "prompt": "classic elegant interior, warm beige walls, herringbone oak parquet, crown moulding, brass details"},
    "skandinav": {"label": "Skandinav", "prompt": "scandinavian interior, white walls, light oak wood floors, natural textiles, plants, cozy and airy"},
    "luks": {"label": "Lüks", "prompt": "luxury high-end interior, marble floors, walnut wood panels, gold accents, designer furniture"},
}



@asynccontextmanager
async def _lifespan(_app):
    if RENDER_MODEL == "local":
        # model ~1 dk'da yüklenir; ilk render bunu beklemesin diye sunucu açılırken arka planda yükle
        threading.Thread(target=local_model.preload, daemon=True).start()
    yield


app = FastAPI(title="PlanVizyon API", version="0.1.0", lifespan=_lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],  # sonraki haftalarda PUT/DELETE gelecek
    allow_headers=["*"],
    expose_headers=["X-Scale-Estimated"],  # DXF: ölçek tahmini mi, arayüz uyarabilsin
)


app.include_router(projects_router)


def _setup_logging() -> logging.Logger:
    """Hata kaydı: data/logs/planvizyon.log (1 MB × 3 dosya döner)."""
    log = logging.getLogger("planvizyon")
    if not log.handlers:
        d = data_dir() / "logs"
        d.mkdir(exist_ok=True)
        h = RotatingFileHandler(d / "planvizyon.log", maxBytes=1_000_000, backupCount=3, encoding="utf-8")
        h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        log.addHandler(h)
        log.setLevel(logging.INFO)
    return log


logger = _setup_logging()


@app.exception_handler(Exception)
def unexpected_error(request: Request, exc: Exception):
    # kullanıcıya iç ayrıntı (dosya yolu, yığın) değil, kayıtta aranabilecek kısa bir numara gösterilir
    ref = secrets.token_hex(4)
    logger.exception("[%s] %s %s", ref, request.method, request.url.path)
    return JSONResponse({"detail": f"Beklenmeyen bir hata oluştu (kayıt no: {ref})"}, status_code=500)


@app.post("/api/log")
def client_log(body: dict = Body(...)):
    """Arayüzdeki yakalanmamış hatalar (tarayıcıdan); kısa tutulur."""
    msg = str(body.get("message", ""))[:500]
    where = str(body.get("where", ""))[:200]
    stack = str(body.get("stack", ""))[:2000]
    logger.warning("arayüz hatası: %s | %s\n%s", msg, where, stack)
    return {"ok": True}


def mount_frontend(app: FastAPI, static_dir: str | None) -> None:
    """Yayında (Docker) derlenmiş arayüzü aynı sunucudan verir; API yolları önce eşleşir."""
    if static_dir and (Path(static_dir) / "index.html").is_file():
        app.mount("/", StaticFiles(directory=static_dir, html=True), name="frontend")


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/api/styles")
def styles():
    return {
        "base_prompt": BASE_PROMPT,
        "styles": [{"id": k, **v} for k, v in STYLES.items()],
        "lighting": [{"id": k, **v} for k, v in LIGHTING.items()],
    }


def _load_plan(file: UploadFile) -> bytes:
    """Yüklenen planı doğrular ve ön işlenmiş PNG baytlarını döndürür (güven sınırı)."""
    if file.content_type not in ALLOWED_TYPES:
        raise HTTPException(400, "Yalnızca PNG, JPG veya WEBP plan görseli yükleyin")
    data = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Dosya 10 MB'tan büyük")
    try:
        return preprocess_plan(data)
    except (UnidentifiedImageError, OSError):
        raise HTTPException(400, "Dosya okunamadı, PNG/JPG/WEBP plan görseli yükleyin")


def _png_bytes(img: np.ndarray) -> bytes:
    return cv2.imencode(".png", img)[1].tobytes()


def _data_url(png: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(png).decode()


def _parse_segments(raw: str) -> list[list[float]] | None:
    """Kullanıcının düzenlediği duvarlar: [[x1,y1,x2,y2,t], ...] px (güven sınırı). Boşsa None: otomatik tespit."""
    if not raw:
        return None
    try:
        data = json.loads(raw)
        if not isinstance(data, list) or len(data) > MAX_SEGMENTS:
            raise ValueError
        segs = [[float(v) for v in s] for s in data]
        if any(len(s) != 5 or not all(0 <= v <= MAX_COORD for v in s[:4]) or not 1 <= s[4] <= MAX_WALL_T for s in segs):
            raise ValueError
        return segs
    except (ValueError, TypeError):
        raise HTTPException(400, "Duvar düzenlemesi geçersiz")


def _parse_kinds(raw: str) -> list[dict] | None:
    """Kapı/pencere düzeltmeleri: [{x, y, kind: door|window}] px (güven sınırı)."""
    if not raw:
        return None
    try:
        data = json.loads(raw)
        if not isinstance(data, list) or len(data) > MAX_SEGMENTS:
            raise ValueError
        out = [{"x": float(k["x"]), "y": float(k["y"]), "kind": k["kind"]} for k in data]
        if any(k["kind"] not in ("door", "window") or not (0 <= k["x"] <= MAX_COORD and 0 <= k["y"] <= MAX_COORD) for k in out):
            raise ValueError
        return out
    except (ValueError, TypeError, KeyError):
        raise HTTPException(400, "Kapı/pencere düzeltmesi geçersiz")


def _analysis_response(result: dict, gray: np.ndarray, px_per_cm: float | None) -> dict:
    walls, labels = result.pop("walls"), result.pop("labels")
    return {
        **result,
        "px_per_cm": round(px_per_cm, 4) if px_per_cm else None,
        "walls_found": result["wall_ratio"] >= MIN_WALL_RATIO,
        "wall_image": _data_url(_png_bytes(wall_control_image(walls))),
        "overlay_image": _data_url(_png_bytes(overlay(gray, walls, labels))),
    }


def _parse_scale(ref: str, ref_cm: float | None, w: int, h: int) -> float | None:
    if not ref and ref_cm is None:
        return None
    try:
        pts = tuple(float(v) for v in ref.split(","))
        if len(pts) != 4 or not all(0 <= v <= 1 for v in pts) or ref_cm is None or not 0 < ref_cm <= MAX_REF_CM:
            raise ValueError
        return px_per_cm_from_ref(pts, ref_cm, w, h)
    except ValueError:
        raise HTTPException(400, "Ölçek geçersiz: plan üzerinde iki nokta seçip uzunluğu cm olarak girin")


@app.post("/api/analyze")
def analyze_plan(
    file: UploadFile, ref: str = Form(""), ref_cm: float | None = Form(None), segments: str = Form(""), opening_kinds: str = Form("")
):
    """Duvarlar (maske + vektör), oda önerileri, kapı/pencereler ve (ölçek verildiyse) m² döndürür.

    ref: plan üzerindeki ölçü çizgisinin iki ucu, 0-1 arası "x1,y1,x2,y2"; ref_cm: gerçek uzunluk.
    segments: kullanıcının düzenlediği duvarlar (bkz. _parse_segments); boşsa otomatik tespit.
    opening_kinds: kullanıcının kapı/pencere türü düzeltmeleri (bkz. _parse_kinds).
    """
    segs = _parse_segments(segments)
    kinds = _parse_kinds(opening_kinds)
    png = _load_plan(file)
    gray = _gray(png)
    px_per_cm = _parse_scale(ref, ref_cm, gray.shape[1], gray.shape[0])
    return _analysis_response(analyze(gray, px_per_cm, segs, kinds), gray, px_per_cm)


@app.post("/api/labels")
def room_labels(file: UploadFile, segments: str = Form(""), opening_kinds: str = Form("")):
    """Plandaki oda yazılarını okur: {"names": {oda kimliği: ad}, "ocr": OCR var mı}. Kimlikler /api/analyze ile aynı."""
    segs = _parse_segments(segments)
    kinds = _parse_kinds(opening_kinds)
    gray = _gray(_load_plan(file))
    result = analyze(gray, None, segs, kinds)
    names = read_room_names(gray, result["labels"], [r["id"] for r in result["rooms"]])
    return {"names": {str(k): v for k, v in names.items()}, "ocr": ocr_available()}


def _gray(png: bytes) -> np.ndarray:
    return cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_GRAYSCALE)


def _run_model(control_png: bytes, prompt: str, seed: int, progress=None) -> tuple[bytes, str]:
    """Seçili modelle render alır; (görsel baytları, model adı) döndürür. progress(0..1) yalnızca yerel modelde adım adım."""
    if RENDER_MODEL == "mock":
        # shortcut: yapay zekâ yok, modele gidecek kontrol görselini döndürür; model kurulunca RENDER_MODEL=local
        return control_png, "mock"
    if RENDER_MODEL == "local":
        try:
            return local_model.render(control_png, prompt, seed, progress), local_model.MODEL_NAME
        except local_model.ModelNotInstalled as e:
            raise HTTPException(503, str(e))
    if not os.getenv("REPLICATE_API_TOKEN"):
        raise HTTPException(500, "Sunucu yapılandırması eksik: REPLICATE_API_TOKEN")
    control = io.BytesIO(control_png)
    control.name = "plan.png"
    try:
        output = replicate.run(
            RENDER_MODEL,
            input={
                "prompt": prompt,
                "control_image": control,
                "seed": seed,
                "steps": 50,
                "guidance": 30,
                "output_format": "jpg",
                "safety_tolerance": 2,
                "prompt_upsampling": False,  # model prompt'u değiştirmesin, sadakat önemli
            },
        )
        # Replicate bağlantıları süreli; görseli hemen alıp kendimiz saklıyoruz
        return output.read(), RENDER_MODEL
    except ReplicateException as e:
        raise HTTPException(502, f"Render servisi hata verdi: {e}")


def _to_data_url(img: bytes) -> str:
    kind = "jpeg" if img[:3] == b"\xff\xd8\xff" else "png"
    return f"data:image/{kind};base64," + base64.b64encode(img).decode()


def _prepare_render(file, style, lighting, note, seed, use_walls, segments, view) -> tuple[bytes, str, str, int, dict]:
    """Girdiyi doğrular, kontrol görselini ve prompt'u hazırlar. Hatalı istek kuyruğa girmeden 400 alır."""
    segs = _parse_segments(segments)
    if style not in STYLES:
        raise HTTPException(400, f"Geçersiz stil: {style}")
    if lighting not in LIGHTING:
        raise HTTPException(400, f"Geçersiz ışık: {lighting}")
    note = note.strip()
    if len(note) > MAX_NOTE_CHARS:
        raise HTTPException(400, f"Not en fazla {MAX_NOTE_CHARS} karakter olabilir")
    if seed is not None and not 0 <= seed <= MAX_SEED:
        raise HTTPException(400, "Geçersiz tohum değeri")
    # tohum her zaman döner ki kullanıcı beğendiği sonucu aynı tohumla tekrar alabilsin
    seed = secrets.randbelow(MAX_SEED) if seed is None else seed
    png = _load_plan(file)
    if view is not None:
        # 3D kamera görüntüsü: perspektif iç mekân fotoğrafı istenir
        control_png, control_kind = _load_plan(view), "view"
        base = VIEW_PROMPT
    else:
        base = BASE_PROMPT
        # doğruluk modelden: duvarlar bulunduysa yapay zekâya ham plan değil temiz duvar haritası gider
        control_png, control_kind = png, "plan"
        if use_walls:
            result = analyze(_gray(png), segments=segs)
            if result["wall_ratio"] >= MIN_WALL_RATIO:
                control_png, control_kind = _png_bytes(wall_control_image(result["walls"])), "walls"
    prompt = ", ".join(p for p in (base, note, STYLES[style]["prompt"], LIGHTING[lighting]["prompt"]) if p)
    return control_png, control_kind, prompt, seed, {"style": style, "lighting": lighting, "seed": seed, "control": control_kind}


def _execute_render(control_png: bytes, prompt: str, seed: int, meta: dict, progress=None) -> dict:
    image, model = _run_model(control_png, prompt, seed, progress)
    return {
        "image_url": _to_data_url(image),
        "model": model,
        **meta,
        # render, kontrol görselindeki çizgilere ne kadar sadık (duvarlar kaydı mı?)
        "fidelity": fidelity_score(control_png, image),
    }


# async değil: model çağrıları bloklayıcı, FastAPI düz def'i thread havuzunda çalıştırır
@app.post("/api/render")
def render(
    file: UploadFile,
    style: str = Form(...),
    lighting: str = Form("gunduz"),
    note: str = Form(""),
    seed: int | None = Form(None),
    use_walls: bool = Form(True),
    segments: str = Form(""),
    view: UploadFile | None = File(None),
):
    """Planı (ya da 3D görünümü) seçilen stil/ışıkla render eder ve bitince döndürür.

    view: 3D gezintide "Bu açıdan render al" ile gelen kamera görüntüsü; verilirse kontrol görseli odur.
    Arayüz kuyruklu sürümü (/api/render/jobs) kullanır; bu uç nokta betikler ve testler için.
    """
    control_png, _, prompt, seed, meta = _prepare_render(file, style, lighting, note, seed, use_walls, segments, view)
    return _execute_render(control_png, prompt, seed, meta)


@app.post("/api/render/jobs")
def render_job(
    file: UploadFile,
    style: str = Form(...),
    lighting: str = Form("gunduz"),
    note: str = Form(""),
    seed: int | None = Form(None),
    use_walls: bool = Form(True),
    segments: str = Form(""),
    view: UploadFile | None = File(None),
):
    """Render'ı sıraya alır; {job_id} döner. Durum: GET /api/render/jobs/{job_id}."""
    control_png, _, prompt, seed, meta = _prepare_render(file, style, lighting, note, seed, use_walls, segments, view)
    jid = jobs.submit(lambda progress: _execute_render(control_png, prompt, seed, meta, progress))
    return {"job_id": jid, **jobs.status(jid)}


MAX_EDIT_SIDE = 1280  # 8 GB ekran kartında SDXL için üst sınır; büyütülmüş render düzenlenmez
EDIT_PROMPT = "photorealistic, seamless, matching the surrounding lighting, perspective and style"


def _mock_inpaint(image: bytes, mask_png: bytes) -> bytes:
    """Sahte mod: boyanan bölge mora boyanır (yapay zekâ olmadan akış denenebilsin)."""
    img = cv2.imdecode(np.frombuffer(image, np.uint8), cv2.IMREAD_COLOR)
    mask = cv2.resize(cv2.imdecode(np.frombuffer(mask_png, np.uint8), cv2.IMREAD_GRAYSCALE), (img.shape[1], img.shape[0]))
    tint = img.copy()
    tint[mask > 127] = (0.5 * tint[mask > 127] + 0.5 * np.array([246, 92, 139])).astype(np.uint8)
    return cv2.imencode(".jpg", tint)[1].tobytes()


@app.post("/api/inpaint/jobs")
def inpaint_job(file: UploadFile, mask: UploadFile, prompt: str = Form(...), seed: int | None = Form(None)):
    """Render üzerinde fırçayla boyanan bölgeyi yeniden çizer ("burayı mermer yap"). Kuyruğa girer: {job_id}.

    file: render görseli; mask: aynı oranda PNG, boyanan yer beyaz; prompt: İngilizce (arayüz Türkçeyi çevirir).
    """
    prompt = prompt.strip()
    if not prompt or len(prompt) > MAX_NOTE_CHARS:
        raise HTTPException(400, "Ne yapılacağını yazın (en fazla 300 karakter)")
    if seed is not None and not 0 <= seed <= MAX_SEED:
        raise HTTPException(400, "Geçersiz tohum değeri")
    seed = secrets.randbelow(MAX_SEED) if seed is None else seed
    data, mask_data = file.file.read(MAX_UPLOAD_BYTES + 1), mask.file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES or len(mask_data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Dosya 10 MB'tan büyük")
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    m = cv2.imdecode(np.frombuffer(mask_data, np.uint8), cv2.IMREAD_GRAYSCALE)
    if img is None or m is None:
        raise HTTPException(400, "Görsel ya da maske okunamadı")
    if max(img.shape[:2]) > MAX_EDIT_SIDE:
        raise HTTPException(400, "Görsel çok büyük; büyütülmemiş render'ı düzenleyin")
    if (m > 127).mean() < 0.001:
        raise HTTPException(400, "Önce düzenlenecek bölgeyi fırçayla boyayın")
    full = f"{prompt}, {EDIT_PROMPT}"

    def work(progress):
        if RENDER_MODEL == "local":
            try:
                out, model = local_model.inpaint(data, mask_data, full, seed, progress), local_model.MODEL_NAME
            except local_model.ModelNotInstalled as e:
                raise HTTPException(503, str(e))
        else:
            # shortcut: Replicate'te bölge düzenleme yok; mock dışı uzak modelde de sahte sonuç
            out, model = _mock_inpaint(data, mask_data), "mock"
        return {"image_url": _to_data_url(out), "model": model, "seed": seed, "edit": prompt}

    jid = jobs.submit(work)
    return {"job_id": jid, **jobs.status(jid)}


@app.get("/api/render/jobs/{job_id}")
def render_job_status(job_id: str):
    return jobs.status(job_id)


@app.post("/api/export/dxf")
def export_dxf(
    file: UploadFile,
    ref: str = Form(""),
    ref_cm: float | None = Form(None),
    segments: str = Form(""),
    names: str = Form("{}"),
    opening_kinds: str = Form(""),
):
    """Duvarlar, kapı/pencereler ve oda etiketleriyle cm ölçekli DXF (AutoCAD R12)."""
    segs = _parse_segments(segments)
    kinds = _parse_kinds(opening_kinds)
    try:
        room_names = json.loads(names)
        if not isinstance(room_names, dict) or len(room_names) > 500:
            raise ValueError
        room_names = {str(k): str(v)[:60] for k, v in room_names.items()}
    except (ValueError, TypeError):
        raise HTTPException(400, "Oda adları geçersiz")
    gray = _gray(_load_plan(file))
    px_per_cm = _parse_scale(ref, ref_cm, gray.shape[1], gray.shape[0])
    result = analyze(gray, px_per_cm, segs, kinds)
    scale = result["scale_px_per_cm"]
    if not scale:
        raise HTTPException(400, "Planda duvar bulunamadı; önce duvarları çizin")
    text = build_dxf(result, room_names, scale)
    headers = {"Content-Disposition": 'attachment; filename="planvizyon.dxf"'}
    if px_per_cm is None:
        headers["X-Scale-Estimated"] = "1"  # ölçek girilmedi: duvar 20 cm varsayıldı
    return Response(text, media_type="application/dxf", headers=headers)


@app.post("/api/upscale")
def upscale_image(file: UploadFile, factor: int = Form(2)):
    """Render'ı büyütür (baskı/sunum için). Real-ESRGAN (GPU), yoksa klasik LANCZOS; hangisi kullanıldıysa "method"."""
    if factor not in (2, 4):
        raise HTTPException(400, "Büyütme oranı 2 ya da 4 olabilir")
    if file.content_type not in ALLOWED_TYPES:
        raise HTTPException(400, "Yalnızca PNG, JPG veya WEBP")
    data = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Dosya 10 MB'tan büyük")
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(400, "Görsel okunamadı")
    if max(img.shape[:2]) * factor > MAX_UPSCALE_SIDE:
        raise HTTPException(400, f"Sonuç {MAX_UPSCALE_SIDE} px'i geçemez")
    out, method = local_model.upscale(img, factor)
    return {"image_url": _to_data_url(cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, 92])[1].tobytes()), "method": method, "width": out.shape[1], "height": out.shape[0]}


# en sonda: "/" bağlaması API yollarından sonra gelmeli
mount_frontend(app, os.getenv("STATIC_DIR"))
