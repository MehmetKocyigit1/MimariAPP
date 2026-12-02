"""DXF çıktısı (AutoCAD R12 ASCII, ek kütüphanesiz). Birim: cm, y ekseni yukarı.

Katmanlar: DUVAR (her duvar kapalı dikdörtgen), KAPI, PENCERE (açıklık çizgisi), ODA (ad + m² yazısı).
"""

import math


def _pair(code: int, value) -> str:
    return f"{code}\n{value}\n"


def _fmt(v: float) -> str:
    return f"{v:.2f}"


def build_dxf(analysis: dict, names: dict[str, str], px_per_cm: float) -> str:
    h = analysis["height"]

    def pt(x: float, y: float) -> tuple[str, str]:
        return _fmt(x / px_per_cm), _fmt((h - y) / px_per_cm)

    out = [_pair(0, "SECTION"), _pair(2, "HEADER"), _pair(9, "$ACADVER"), _pair(1, "AC1009"), _pair(0, "ENDSEC")]
    out += [_pair(0, "SECTION"), _pair(2, "ENTITIES")]

    for x1, y1, x2, y2, t in analysis["segments"]:
        length = math.hypot(x2 - x1, y2 - y1)
        if length < 1e-6:
            continue
        ux, uy = (x2 - x1) / length, (y2 - y1) / length
        nx, ny = -uy * t / 2, ux * t / 2
        ex, ey = ux * t / 2, uy * t / 2  # köşeler birleşsin diye uçlar yarım kalınlık uzar
        corners = [
            (x1 - ex + nx, y1 - ey + ny),
            (x2 + ex + nx, y2 + ey + ny),
            (x2 + ex - nx, y2 + ey - ny),
            (x1 - ex - nx, y1 - ey - ny),
        ]
        out += [_pair(0, "POLYLINE"), _pair(8, "DUVAR"), _pair(66, 1), _pair(70, 1)]
        for cx, cy in corners:
            x, y = pt(cx, cy)
            out += [_pair(0, "VERTEX"), _pair(8, "DUVAR"), _pair(10, x), _pair(20, y)]
        out.append(_pair(0, "SEQEND"))

    for o in analysis["openings"]:
        x1, y1, x2, y2, _ = o["seg"]
        a, b = pt(x1, y1), pt(x2, y2)
        layer = "KAPI" if o["kind"] == "door" else "PENCERE"
        out += [_pair(0, "LINE"), _pair(8, layer), _pair(10, a[0]), _pair(20, a[1]), _pair(11, b[0]), _pair(21, b[1])]

    w = analysis["width"]
    text_h = _fmt(max(10.0, analysis["wall_thickness_px"] / px_per_cm))
    for r in analysis["rooms"]:
        label = names.get(str(r["id"])) or f"Oda {r['id']}"
        if r.get("area_m2") is not None:
            label += f" {r['area_m2']:.2f} m2".replace(".", ",")
        x, y = pt(r["center"][0] * w, r["center"][1] * h)
        # R12 yalnızca ASCII güvenli: Türkçe karakterler sadeleştirilir
        safe = label.translate(str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU"))
        out += [_pair(0, "TEXT"), _pair(8, "ODA"), _pair(10, x), _pair(20, y), _pair(40, text_h), _pair(1, safe)]

    out += [_pair(0, "ENDSEC"), _pair(0, "EOF")]
    return "".join(out)
