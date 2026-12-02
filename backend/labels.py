"""Plandaki oda yazılarını okur ("SALON", "Y.ODASI", "WC" …) ve odalara ad verir.

OCR: Windows'un yerleşik çevrimdışı OCR'ı (ocr_windows.ps1, indirme yok). Her oda ayrı kırpılıp büyütülür,
yazı dik de olabilir diye 0°, 90° ve 270° döndürülmüş hâlleri de okunur.
shortcut: yalnızca Windows'ta çalışır (Docker/Linux'ta ad bulunmaz, boş döner); gerekirse Tesseract eklenir.
"""

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import cv2
import numpy as np

SCRIPT = Path(__file__).parent / "ocr_windows.ps1"
UPSCALE = 3  # analiz görseli ≤1024 px, oda yazısı küçük kalır; OCR büyütülmüş kırpıntıda daha iyi okur
PAD = 6
OCR_TIMEOUT_S = 60

# katlanmış (küçük harf, Türkçe harfsiz) söz → oda adı. Kısa kısaltmalar yalnızca tam kelime eşleşir.
# Fince/İngilizce kısaltmalar örnek planlar (samples/cubicasa) için.
WORDS = [
    ("salon", "Salon"), ("oturma", "Salon"), ("living", "Salon"), ("lounge", "Salon"),
    ("y.odas", "Yatak odası"), ("y. odas", "Yatak odası"), ("c.odas", "Çocuk odası"), ("cocuk", "Çocuk odası"), ("ebeveyn", "Yatak odası"), ("yatak", "Yatak odası"), ("bedroom", "Yatak odası"),
    ("calisma", "Çalışma odası"), ("ofis", "Çalışma odası"), ("study", "Çalışma odası"),
    ("mutfak", "Mutfak"), ("kitchen", "Mutfak"), ("yemek", "Yemek odası"), ("dining", "Yemek odası"),
    ("banyo", "Banyo"), ("bath", "Banyo"), ("tuvalet", "WC"), ("dus", "Banyo"),
    ("antre", "Antre"), ("koridor", "Antre"), ("giris", "Antre"), ("hall", "Antre"), ("kiler", "Kiler"),
    ("balkon", "Balkon"), ("teras", "Balkon"), ("parveke", "Balkon"), ("balcony", "Balkon"),
]
TOKENS = {
    "wc": "WC", "yo": "Yatak odası", "y.o": "Yatak odası", "yodasi": "Yatak odası", "eb": "Banyo", "hol": "Antre", "mut": "Mutfak",
    "oh": "Salon", "mh": "Yatak odası", "k": "Mutfak", "kph": "Banyo", "et": "Antre", "rt": "Yemek odası", "vh": "Kiler",
}
# bir bölgede birden çok yazı varsa (oda ayrımı birleşik çıktıysa: salon + mutfak + balkon) döşemede işe yarayan kazanır
PRIORITY = ["Salon", "Yatak odası", "Çocuk odası", "Mutfak", "Yemek odası", "Çalışma odası", "Banyo", "WC", "Antre", "Kiler", "Balkon"]
_FOLD = str.maketrans("çğıöşüâîÇĞİIÖŞÜ", "cgiosuaicgiiosu")


def match_label(text: str) -> str | None:
    """OCR satırı → oda adı; tanınmazsa None (mobilya sembolleri, ölçü yazıları vb. elenir)."""
    t = text.translate(_FOLD).lower()
    for word, name in WORDS:
        if word in t:
            return name
    for tok in re.split(r"[^a-z.]+", t):
        key = tok if tok in TOKENS else tok.strip(".")
        if key in TOKENS:
            return TOKENS[key]
    return None


def _ocr(paths: list[str]) -> list[list[dict]]:
    out = subprocess.run(
        ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SCRIPT), *paths],
        capture_output=True, text=True, encoding="utf-8", timeout=OCR_TIMEOUT_S, check=True,
    ).stdout
    data = json.loads(out)
    return [page if isinstance(page, list) else [page] for page in data]


def ocr_available() -> bool:
    return sys.platform == "win32" and SCRIPT.exists()


def read_room_names(gray: np.ndarray, labels: np.ndarray, room_ids: list[int], ocr=None) -> dict[int, str]:
    """Her odanın içindeki yazıyı okuyup tanınan oda adını döndürür {oda kimliği: ad}. ocr: testte sahte OCR."""
    ocr = ocr or _ocr
    if ocr is _ocr and not ocr_available():
        return {}
    h, w = gray.shape
    crops: list[tuple[int, int]] = []  # (oda kimliği, dönüş)
    with tempfile.TemporaryDirectory() as tmp:
        paths = []
        for rid in room_ids:
            ys, xs = np.nonzero(labels == rid)
            if not len(xs):
                continue
            x0, x1 = max(int(xs.min()) - PAD, 0), min(int(xs.max()) + PAD, w)
            y0, y1 = max(int(ys.min()) - PAD, 0), min(int(ys.max()) + PAD, h)
            # oda dışı (duvarlar, komşu odalar) beyaza: OCR yalnızca odanın içindeki yazıyı görsün
            room = np.where(cv2.dilate((labels[y0:y1, x0:x1] == rid).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0, gray[y0:y1, x0:x1], 255).astype(np.uint8)
            crop = cv2.resize(room, None, fx=UPSCALE, fy=UPSCALE, interpolation=cv2.INTER_CUBIC)
            for rot, img in ((0, crop), (90, cv2.rotate(crop, cv2.ROTATE_90_CLOCKWISE)), (270, cv2.rotate(crop, cv2.ROTATE_90_COUNTERCLOCKWISE))):
                p = str(Path(tmp) / f"{rid}_{rot}.png")
                cv2.imwrite(p, img)
                paths.append(p)
                crops.append((rid, rot))
        if not paths:
            return {}
        try:
            pages = ocr(paths)
        except (OSError, subprocess.SubprocessError, ValueError) as e:
            print("OCR çalışmadı:", e)
            return {}
    names: dict[int, str] = {}
    for (rid, _rot), lines in zip(crops, pages):
        for line in lines or []:
            name = match_label(str(line.get("text", "")))
            if name and (rid not in names or PRIORITY.index(name) < PRIORITY.index(names[rid])):
                names[rid] = name
    return names
