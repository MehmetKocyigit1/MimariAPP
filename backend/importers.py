"""PDF ve DXF planlarını, uygulamanın çalıştığı PNG plan görseline çevirir.

PDF: ilk sayfa, uzun kenar ~2000 px (pypdfium2).
DXF: ek kütüphanesiz okuma (LINE, LWPOLYLINE, POLYLINE); ölçü birimi biliniyorsa ölçek de çıkar,
kullanıcının ayrıca ölçek girmesi gerekmez. DWG desteklenmez (kapalı biçim): AutoCAD'de "Farklı kaydet → DXF".
"""

import io
import re

import cv2
import numpy as np

PDF_LONG_SIDE = 2000
DXF_LONG_SIDE = 1600
DXF_MARGIN = 40
MAX_DXF_ENTITIES = 200_000
WALL_LAYER = re.compile(r"duvar|wall|a-wall|mur|perete", re.I)
# $INSUNITS → cm çarpanı; birim yazmıyorsa mimari çizimlerde en yaygını mm
UNIT_CM = {1: 2.54, 2: 30.48, 4: 0.1, 5: 1.0, 6: 100.0}
DEFAULT_UNIT_CM = 0.1
ASSUMED_DOUBLE_LINE_CM = 25  # çift çizgili duvar arası en fazla bu kadar: çizgiler tek duvara birleşir


class ImportError_(ValueError):
    """Dosya okunamadı ya da plan içermiyor (kullanıcıya gösterilecek Türkçe mesajla)."""


def pdf_to_png(data: bytes) -> bytes:
    try:
        import pypdfium2 as pdfium
    except ImportError:
        raise ImportError_("PDF desteği kurulu değil: pip install pypdfium2")
    try:
        pdf = pdfium.PdfDocument(data)
    except Exception:  # pypdfium2 bozuk dosyada kendi hata türünü fırlatır
        raise ImportError_("PDF okunamadı")
    try:
        if len(pdf) == 0:
            raise ImportError_("PDF'te sayfa yok")
        page = pdf[0]
        w, h = page.get_size()
        pil = page.render(scale=PDF_LONG_SIDE / max(w, h, 1)).to_pil()
    finally:
        pdf.close()
    buf = io.BytesIO()
    pil.save(buf, format="PNG")
    return buf.getvalue()


def _pairs(text: str) -> list[tuple[int, str]]:
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    out = []
    for i in range(0, len(lines) - 1, 2):
        try:
            out.append((int(lines[i].strip()), lines[i + 1].strip()))
        except ValueError:
            continue  # bozuk satırı atla, kalanını okumaya çalış
    return out


def parse_dxf(text: str) -> tuple[list[tuple[str, list[tuple[float, float]], bool]], float]:
    """(katman, noktalar, kapalı mı) listesi ve birim→cm çarpanı."""
    pairs = _pairs(text)
    unit_cm = DEFAULT_UNIT_CM
    for i, (c, v) in enumerate(pairs):
        if c == 9 and v == "$INSUNITS" and i + 1 < len(pairs):
            unit_cm = UNIT_CM.get(int(float(pairs[i + 1][1])), DEFAULT_UNIT_CM)
            break
    try:
        start = next(i for i, (c, v) in enumerate(pairs) if c == 2 and v == "ENTITIES")
    except StopIteration:
        raise ImportError_("DXF'te çizim (ENTITIES) bölümü yok")
    shapes = []
    i = start
    cur = None  # (tip, katman, noktalar, kapalı)
    poly = None  # POLYLINE + VERTEX dizisi

    def flush():
        nonlocal cur
        if cur and len(cur[2]) >= 2:
            shapes.append((cur[1], cur[2], cur[3]))
        cur = None

    while i < len(pairs):
        c, v = pairs[i]
        if c == 0:
            if cur and cur[0] != "VERTEX":
                flush()
            if v == "ENDSEC":
                break
            if v in ("LINE", "LWPOLYLINE"):
                cur = [v, "0", [], False]
            elif v == "POLYLINE":
                poly = ["POLYLINE", "0", [], False]
                cur = None
            elif v == "VERTEX" and poly is not None:
                cur = ["VERTEX", poly[1], poly[2], False]
            elif v == "SEQEND" and poly is not None:
                if len(poly[2]) >= 2:
                    shapes.append((poly[1], poly[2], poly[3]))
                poly = None
                cur = None
            else:
                cur = None
            if len(shapes) > MAX_DXF_ENTITIES:
                raise ImportError_("DXF çok büyük")
        elif cur is not None or poly is not None:
            target = cur if cur is not None else poly
            if c == 8:
                target[1] = v
            elif c == 70 and target[0] in ("LWPOLYLINE", "POLYLINE"):
                target[3] = bool(int(float(v)) & 1)  # 1. bit: kapalı çokgen (VERTEX bayrakları atlanır)
            elif c in (10, 11):
                target[2].append([float(v), None])
            elif c in (20, 21) and target[2] and target[2][-1][1] is None:
                target[2][-1][1] = float(v)
        i += 1
    flush()
    clean = [(layer, [(x, y) for x, y in pts if y is not None], closed) for layer, pts, closed in shapes]
    return [s for s in clean if len(s[1]) >= 2], unit_cm


def dxf_to_png(data: bytes) -> tuple[bytes, float]:
    """PNG baytları ve bu görseldeki piksel/cm ölçeği."""
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        text = data.decode("cp1254", errors="replace")  # eski Türkçe AutoCAD dosyaları
    if "SECTION" not in text[:20000]:
        raise ImportError_("Bu bir ASCII DXF dosyası değil (ikili DXF/DWG desteklenmez)")
    shapes, unit_cm = parse_dxf(text)
    walls = [s for s in shapes if WALL_LAYER.search(s[0])]
    shapes = walls or shapes  # duvar katmanı adı varsa yalnızca onlar; yoksa hepsi
    if not shapes:
        raise ImportError_("DXF'te çizgi bulunamadı")
    pts = np.array([p for _, ps, _ in shapes for p in ps], float)
    lo, hi = pts.min(axis=0), pts.max(axis=0)
    span = float(max(hi - lo))
    if span <= 0:
        raise ImportError_("DXF çizimi boş")
    k = (DXF_LONG_SIDE - 2 * DXF_MARGIN) / span  # px / birim
    w = int((hi[0] - lo[0]) * k) + 2 * DXF_MARGIN
    h = int((hi[1] - lo[1]) * k) + 2 * DXF_MARGIN
    img = np.full((h, w), 255, np.uint8)
    px_per_cm = k / unit_cm
    for _, ps, closed in shapes:
        poly = np.array([[(x - lo[0]) * k + DXF_MARGIN, h - ((y - lo[1]) * k + DXF_MARGIN)] for x, y in ps], np.int32)
        cv2.polylines(img, [poly], closed, 0, 2)
    # çift çizgili duvarları dolu duvara çevir: araları kapat (yalnızca duvar aralığı kadar)
    gap = max(3, int(ASSUMED_DOUBLE_LINE_CM * px_per_cm)) | 1
    ink = cv2.morphologyEx(255 - img, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (gap, gap)))
    return cv2.imencode(".png", 255 - ink)[1].tobytes(), px_per_cm
