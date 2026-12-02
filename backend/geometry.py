"""Duvar maskesi ↔ vektör geometri: duvar parçaları, kapı/pencere açıklıkları, oda çokgenleri.

Koordinatlar analiz görselinin pikselleridir (ön işlenmiş plan, uzun kenar ≤1024).
Duvar parçası: [x1, y1, x2, y2, t] — orta hat ve kalınlık (px).
"""

import cv2
import numpy as np

# shortcut: yalnızca yatay/dikey duvarlar; eğik duvarlı planlarda eğik kısım kaybolur, gerekirse HoughLinesP ile genişlet
MIN_LEN_FACTOR = 3  # duvar en az kalınlığının 3 katı uzunlukta olmalı
MAX_THICK_FACTOR = 2.5  # kalınlığın 2,5 katından kalın "duvar" siyah dolgudur, atlanır
OPENING_MIN_CM, OPENING_MAX_CM = 55, 320  # bu aralıktaki boşluklar kapı/pencere sayılır
ASSUMED_WALL_CM = 20  # ölçek girilmediyse duvar kalınlığı 20 cm varsayılır


def vectorize(walls: np.ndarray, thickness: int) -> list[list[float]]:
    """Duvar maskesini yatay ve dikey duvar parçalarına çevirir."""
    if not thickness:
        return []
    k_len = max(5, MIN_LEN_FACTOR * thickness) | 1  # tek sayı: çift çekirdek sonucu kaydırır
    k_th = 3  # maske zaten ince çizgilerden temiz; küçük çekirdek taranmış pürüzlü duvarları da tutar
    # siyah dolgu lekeleri (kolon, tezgâh, karartma) önce ayrılır: değdikleri duvar çizgisini "kalın" gösterip attırmasınlar
    blob_k = int(MAX_THICK_FACTOR * thickness) | 1
    blobs = cv2.morphologyEx(walls, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (blob_k, blob_k)))
    clean = cv2.bitwise_and(walls, cv2.bitwise_not(cv2.dilate(blobs, np.ones((3, 3), np.uint8))))
    segs = []
    for horizontal in (True, False):
        size = (k_len, k_th) if horizontal else (k_th, k_len)
        part = cv2.morphologyEx(clean, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, size))
        n, _, stats, _ = cv2.connectedComponentsWithStats(part, connectivity=4)
        for x, y, w, h, area in stats[1:]:
            length = w if horizontal else h
            # kalınlık = alan / uzunluk: hafif eğik taranmış çizgide kutu yüksekliği kalınlığı şişirir
            t = round(area / max(length, 1))
            if t > MAX_THICK_FACTOR * thickness or length < k_len:
                continue
            # orta hat uçları kutunun yarım kalınlık içinde: köşelerde iki duvarın ucu aynı noktada buluşur
            if horizontal:
                cy = y + h / 2
                segs.append([x + t / 2, cy, x + w - t / 2, cy, t])
            else:
                cx = x + w / 2
                segs.append([cx, y + t / 2, cx, y + h - t / 2, t])
    segs += _diagonals(clean, segs, thickness, k_len)
    return [[round(float(v), 1) for v in s] for s in segs]


def _diagonals(walls: np.ndarray, segs: list[list[float]], thickness: int, min_len: int) -> list[list[float]]:
    """Yatay/dikey parçaların karşılamadığı kalın çizgilerde eğik duvar arar (Hough + açgözlü seçim)."""
    left = cv2.bitwise_and(walls, cv2.bitwise_not(cv2.dilate(rasterize(segs, walls.shape), np.ones((5, 5), np.uint8))))
    # yalnızca duvar kalınlığındaki şeritler: ince artıklar (köşe pürüzü) elenir
    k = max(3, int(thickness * 0.6)) | 1
    left = cv2.morphologyEx(left, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    if cv2.countNonZero(left) < min_len * thickness:
        return []
    lines = cv2.HoughLinesP(left, 1, np.pi / 180, threshold=max(10, min_len // 2), minLineLength=min_len, maxLineGap=thickness)
    if lines is None:
        return []
    found = []
    # uzundan kısaya: her çizgi, henüz sahiplenilmemiş duvar pikselleri üzerindeyse kabul edilir ve pikselleri düşülür
    # OpenCV 4: (N,1,4), OpenCV 5: (N,4)
    for x1, y1, x2, y2 in sorted(lines.reshape(-1, 4).tolist(), key=lambda l: -np.hypot(l[2] - l[0], l[3] - l[1])):
        angle = abs(np.degrees(np.arctan2(y2 - y1, x2 - x1))) % 90
        if angle < 10 or angle > 80:
            continue  # neredeyse yatay/dikey: ana yöntem zaten kapsıyor
        line_mask = np.zeros_like(left)
        cv2.line(line_mask, (x1, y1), (x2, y2), 255, max(1, thickness // 2))
        on = cv2.countNonZero(cv2.bitwise_and(line_mask, left))
        if on < 0.6 * cv2.countNonZero(line_mask):
            continue
        found.append([float(x1), float(y1), float(x2), float(y2), float(thickness)])
        cv2.line(left, (x1, y1), (x2, y2), 0, thickness * 2)
    return found


def apply_opening_kinds(openings: list[dict], kinds: list[dict] | None, tol: float) -> list[dict]:
    """Kullanıcının kapı/pencere düzeltmeleri: [{x, y, kind}] noktasına en yakın açıklığın türü değişir."""
    if not kinds:
        return openings
    out = [dict(o) for o in openings]
    for k in kinds:
        best, best_d = None, tol
        for o in out:
            x1, y1, x2, y2, _ = o["seg"]
            d = float(np.hypot((x1 + x2) / 2 - k["x"], (y1 + y2) / 2 - k["y"]))
            if d <= best_d:
                best, best_d = o, d
        if best is not None:
            best["kind"] = k["kind"]
            best["manual"] = True
    return out


def rasterize(segments: list[list[float]], shape: tuple[int, int]) -> np.ndarray:
    """Duvar parçalarını maskeye çizer (duvar=255). Uçlar kare: köşeler boşluksuz birleşsin."""
    mask = np.zeros(shape, np.uint8)
    for x1, y1, x2, y2, t in segments:
        p1, p2 = np.array([x1, y1]), np.array([x2, y2])
        d = p2 - p1
        length = float(np.hypot(*d))
        if length < 1e-6:
            continue
        u = d / length
        n = np.array([-u[1], u[0]]) * t / 2
        e = u * t / 2  # uçları yarım kalınlık uzat
        pts = np.array([p1 - e + n, p2 + e + n, p2 + e - n, p1 - e - n])
        cv2.fillConvexPoly(mask, np.round(pts).astype(np.int32), 255)
    return mask


def find_openings(segments: list[list[float]], inside: np.ndarray, px_per_cm: float) -> list[dict]:
    """Aynı hizadaki iki duvar arasındaki boşlukları kapı (iç) ya da pencere (dış cephe) olarak döndürür."""
    h, w = inside.shape
    lo, hi = OPENING_MIN_CM * px_per_cm, OPENING_MAX_CM * px_per_cm
    out = []
    for horizontal in (True, False):
        line = [s for s in segments if (s[1] == s[3]) == horizontal and (s[0] == s[2]) != horizontal]
        # aynı hat: sabit koordinat yakın olanlar; hat boyunca sırala
        key = (lambda s: s[1]) if horizontal else (lambda s: s[0])
        a0 = (lambda s: min(s[0], s[2])) if horizontal else (lambda s: min(s[1], s[3]))
        a1 = (lambda s: max(s[0], s[2])) if horizontal else (lambda s: max(s[1], s[3]))
        for s in line:
            # sağındaki/altındaki, aynı hattaki en yakın duvar; net açıklık = uçlar arası - yarım kalınlıklar
            best = None
            for o in line:
                if o is s or abs(key(o) - key(s)) > max(s[4], o[4]) / 2:
                    continue
                gap = (a0(o) - o[4] / 2) - (a1(s) + s[4] / 2)
                if gap > 0 and (best is None or gap < best[0]):
                    best = (gap, o)
            if not best or not lo <= best[0] <= hi:
                continue
            gap, o = best
            c = (key(s) + key(o)) / 2
            g0, g1 = a1(s) + s[4] / 2, a0(o) - o[4] / 2
            mid = (g0 + g1) / 2
            t = max(s[4], o[4])
            # dış cephe: boşluğun iki yanından biri bina dışındaysa
            probe = [(mid, c - 2 * t), (mid, c + 2 * t)] if horizontal else [(c - 2 * t, mid), (c + 2 * t, mid)]
            outside = any(not (0 <= px < w and 0 <= py < h) or inside[int(py), int(px)] == 0 for px, py in probe)
            x1, y1, x2, y2 = (g0, c, g1, c) if horizontal else (c, g0, c, g1)
            out.append(
                {
                    "kind": "window" if outside else "door",
                    "seg": [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1), round(t, 1)],
                    "width_cm": round(gap / px_per_cm),
                }
            )
    return out


def room_polygons(labels: np.ndarray, tolerance: float) -> dict[int, list[list[int]]]:
    """Her oda için sadeleştirilmiş dış çokgen (px)."""
    polys = {}
    for rid in range(1, int(labels.max()) + 1):
        m = (labels == rid).astype(np.uint8)
        contours, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not contours:
            continue
        c = max(contours, key=cv2.contourArea)
        polys[rid] = cv2.approxPolyDP(c, tolerance, True).reshape(-1, 2).tolist()
    return polys
