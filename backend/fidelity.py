"""Doğruluk kontrolü: render, kontrol görselindeki çizgileri (duvarları) ne kadar koruyor?

Kontrol görselinin kenarlarından her biri için render'da tolerans mesafesi içinde bir kenar aranır.
Bulunanların oranı = sadakat (%). Duvarlar kaydıysa ya da kaybolduysa puan düşer.
"""

import cv2
import numpy as np

TOLERANCE_FRACTION = 0.01  # görselin uzun kenarının %1'i kadar kayma tolere edilir


def _edges(gray: np.ndarray) -> np.ndarray:
    return cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 50, 150)


def fidelity_score(control_png: bytes, render: bytes) -> float | None:
    """0-100 arası puan; görsellerden biri okunamazsa ya da kontrolde çizgi yoksa None."""
    control = cv2.imdecode(np.frombuffer(control_png, np.uint8), cv2.IMREAD_GRAYSCALE)
    out = cv2.imdecode(np.frombuffer(render, np.uint8), cv2.IMREAD_GRAYSCALE)
    if control is None or out is None:
        return None
    out = cv2.resize(out, (control.shape[1], control.shape[0]), interpolation=cv2.INTER_AREA)
    ce, re = _edges(control), _edges(out)
    total = int((ce > 0).sum())
    if not total:
        return None
    tol = max(2, int(max(control.shape) * TOLERANCE_FRACTION))
    near = cv2.dilate(re, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * tol + 1, 2 * tol + 1)))
    return round(100 * int(((ce > 0) & (near > 0)).sum()) / total, 1)
