"""Kat planından duvar haritası ve oda alanları çıkarır (OpenCV).

Yaklaşım: duvarlar plandaki en kalın koyu çizgilerdir. Koyu pikselleri ayırır, en kalın çizginin
kalınlığını ölçer, bunun yarısından ince her şeyi (yazı, mobilya, ölçü çizgisi) morfolojik açmayla
siler. Odalar için kapı boşlukları geçici olarak kapatılır, kapalı bölgeler işaretlenir ve
watershed ile gerçek (kapatılmamış) boş alana geri yayılır.
"""

import cv2
import numpy as np

from geometry import ASSUMED_WALL_CM, apply_opening_kinds, find_openings, rasterize, room_polygons, vectorize

MIN_ROOM_FRACTION = 0.004  # görüntünün %0,4'ünden küçük bölgeler oda sayılmaz (yazı içi, gürültü)
DOOR_GAP_FACTOR = 7  # kapı boşluğu ≈ duvar kalınlığının 5-7 katı (15-20 cm duvar, 80-90 cm kapı)
WINDOW_GAP_FACTOR = 14  # dış duvardaki pencere boşluğu ≈ 2-3 m
# shortcut: px eşiği, ön işleme planı ≤1024 px'e indirdiği için sabit; çok küçük ya da ince çizgili (mimari) planlarda duvar kaçabilir, kullanıcı düzeltmesi gelince gözden geçir
MIN_WALL_PX = 6


def to_gray(data: bytes) -> np.ndarray:
    """Görsel baytlarını gri tonlu numpy dizisine çevirir; okunamazsa ValueError."""
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE)
    if img is None:
        raise ValueError("Görsel okunamadı")
    return img


def wall_mask(gray: np.ndarray) -> tuple[np.ndarray, int]:
    """Duvar maskesini (duvar=255) ve tahmini duvar kalınlığını (px) döndürür."""
    otsu, _ = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    # renkli oda dolguları (bej, mavi) koyu sayılmasın diye eşik 120 ile sınırlı
    _, dark = cv2.threshold(gray, min(otsu, 120), 255, cv2.THRESH_BINARY_INV)
    dist = cv2.distanceTransform(dark, cv2.DIST_L2, 5)
    if not dist.any():
        return np.zeros_like(gray), 0
    # çizgilerin orta hattındaki (yerel maksimum) kalınlıklar; yazı/mobilya 2-4 px, duvarlar 10+ px
    ridge = (dist == cv2.dilate(dist, np.ones((3, 3), np.uint8))) & (dist > 0)
    widths = 2 * dist[ridge]
    # duvar, uzun kenarın 1/40'ından kalın olamaz; daha kalını siyah dolgu/karartma kutusudur
    max_wall = max(MIN_WALL_PX, max(gray.shape) / 40)
    thick = widths[(widths >= MIN_WALL_PX) & (widths <= max_wall)]
    # ortanca: köşeler tahmini şişirmesin
    thickness = int(round(np.median(thick))) if thick.size else int(round(min(widths.max(), max_wall)))
    k = max(3, int(thickness * 0.6)) | 1  # tek sayı: çift çekirdek sonucu 1 px kaydırır
    walls = cv2.morphologyEx(dark, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    return walls, thickness


def footprint(walls: np.ndarray, thickness: int) -> np.ndarray:
    """Binanın dış hattı (içi=255). Pencereler ince çizgiyle çizildiği için dış duvardaki büyük boşluklar da kapatılır."""
    k = max(5, WINDOW_GAP_FACTOR * thickness)
    # kenar boşluğu: yoksa kapatma işlemi görüntü kenarını da duvar sayar ve hat tüm görüntüyü kaplar
    padded = cv2.copyMakeBorder(walls, k, k, k, k, cv2.BORDER_CONSTANT, value=0)
    closed = cv2.morphologyEx(padded, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    fp = np.zeros_like(padded)
    cv2.drawContours(fp, contours, -1, 255, cv2.FILLED)
    fp = fp[k:-k, k:-k]
    # dış duvar kesik/ince çizilmişse hat kapanmaz; o zaman duvarların dışbükey zarfı kullanılır
    pts = cv2.findNonZero(walls)
    if pts is not None:
        hull = np.zeros_like(walls)
        cv2.fillConvexPoly(hull, cv2.convexHull(pts), 255)
        if (fp > 0).sum() < 0.5 * (hull > 0).sum():
            return hull
    return fp


def find_rooms(walls: np.ndarray, thickness: int) -> np.ndarray:
    """Oda etiket haritası döndürür: 0 = duvar/dış alan, 1..n = odalar."""
    h, w = walls.shape
    inside = footprint(walls, thickness)
    gap = max(3, DOOR_GAP_FACTOR * max(thickness, 1))
    closed = cv2.dilate(walls, cv2.getStructuringElement(cv2.MORPH_RECT, (gap, gap)))
    free = cv2.bitwise_and(cv2.bitwise_not(closed), inside)
    n, labels = cv2.connectedComponents(free, connectivity=4)

    markers = np.zeros((h, w), np.int32)
    min_area = MIN_ROOM_FRACTION * h * w
    room_id = 0
    for lab in range(1, n):
        region = labels == lab
        if region.sum() < min_area:
            continue  # yazı içi, gürültü
        room_id += 1
        markers[region] = room_id

    wall_label = room_id + 1
    markers[walls > 0] = wall_label
    # bina dışı odalara akmasın diye ayrı etiket
    outside_label = room_id + 2
    markers[(inside == 0) & (markers == 0)] = outside_label

    cv2.watershed(cv2.cvtColor(walls, cv2.COLOR_GRAY2BGR), markers)
    markers[(markers == wall_label) | (markers == outside_label) | (markers < 0) | (walls > 0)] = 0
    return markers


def analyze(
    gray: np.ndarray,
    px_per_cm: float | None = None,
    segments: list[list[float]] | None = None,
    opening_kinds: list[dict] | None = None,
) -> dict:
    """Duvarlar (maske + vektör), odalar, kapı/pencereler ve (ölçek verildiyse) m² döndürür.

    segments: kullanıcının düzenlediği duvar parçaları [x1,y1,x2,y2,t] (px). Verilirse tespit yerine bunlar kullanılır.
    opening_kinds: kullanıcının kapı/pencere türü düzeltmeleri [{x, y, kind}] (px).
    """
    h, w = gray.shape
    if segments is None:
        walls, thickness = wall_mask(gray)
        segments = vectorize(walls, thickness)
    else:
        walls = rasterize(segments, gray.shape)
        thickness = int(round(float(np.median([s[4] for s in segments])))) if segments else 0
    labels = find_rooms(walls, thickness) if thickness else np.zeros(gray.shape, np.int32)
    # ölçek yoksa 3D ve kapı/pencere için duvar kalınlığından tahmin (≈20 cm)
    scale = px_per_cm or (thickness / ASSUMED_WALL_CM if thickness else None)
    openings = find_openings(segments, footprint(walls, thickness), scale) if scale else []
    openings = apply_opening_kinds(openings, opening_kinds, max(10.0, 3.0 * thickness))
    polygons = room_polygons(labels, max(1.0, thickness / 2))
    rooms = []
    for rid in range(1, int(labels.max()) + 1):
        ys, xs = np.nonzero(labels == rid)
        if not len(xs):
            continue
        area_px = int(len(xs))
        rooms.append(
            {
                "id": rid,
                "area_px": area_px,
                "area_m2": round(area_px / px_per_cm**2 / 10_000, 2) if px_per_cm else None,
                "center": [round(float(xs.mean()) / w, 4), round(float(ys.mean()) / h, 4)],
                "polygon": polygons.get(rid, []),
            }
        )
    return {
        "width": w,
        "height": h,
        "wall_thickness_px": thickness,
        "wall_thickness_cm": round(thickness / px_per_cm, 1) if px_per_cm and thickness else None,
        "wall_ratio": round(float((walls > 0).mean()), 4),
        "rooms": rooms,
        "total_area_m2": round(sum(r["area_m2"] for r in rooms), 2) if px_per_cm else None,
        "segments": segments,
        "openings": openings,
        "scale_px_per_cm": round(scale, 4) if scale else None,
        "scale_estimated": px_per_cm is None,
        "walls": walls,
        "labels": labels,
    }


def px_per_cm_from_ref(ref: tuple[float, float, float, float], ref_cm: float, w: int, h: int) -> float:
    """Normalize (0-1) iki nokta ve gerçek uzunluktan (cm) piksel/cm ölçeğini hesaplar."""
    x1, y1, x2, y2 = ref
    length_px = float(np.hypot((x2 - x1) * w, (y2 - y1) * h))
    if length_px < 1 or ref_cm <= 0:
        raise ValueError("Ölçek çizgisi ya da uzunluğu geçersiz")
    return length_px / ref_cm


def overlay(gray: np.ndarray, walls: np.ndarray, labels: np.ndarray) -> np.ndarray:
    """Odaları renkli, duvarları koyu gösteren önizleme (BGR)."""
    out = cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)
    rng = np.random.default_rng(7)  # sabit tohum: aynı plan hep aynı renkleri alsın
    for rid in range(1, int(labels.max()) + 1):
        color = rng.integers(90, 230, 3)
        mask = labels == rid
        out[mask] = (0.45 * out[mask] + 0.55 * color).astype(np.uint8)
    out[walls > 0] = (40, 30, 30)
    return out


def wall_control_image(walls: np.ndarray) -> np.ndarray:
    """Render'a gidecek temiz kontrol görseli: beyaz zemin, siyah duvarlar."""
    return cv2.bitwise_not(walls)
