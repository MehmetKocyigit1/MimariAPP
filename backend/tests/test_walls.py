import cv2
import numpy as np
import pytest

from geometry import rasterize, vectorize
from walls import analyze, px_per_cm_from_ref, wall_mask

WALL = 12


def _two_room_plan():
    """1000x600: dış duvar + ortada kapı boşluklu iç duvar, yazı ve ince mobilya çizgisi."""
    img = np.full((600, 1000), 255, np.uint8)
    cv2.rectangle(img, (50, 50), (950, 550), 0, WALL)
    cv2.line(img, (500, 50), (500, 250), 0, WALL)
    cv2.line(img, (500, 310), (500, 550), 0, WALL)  # 60 px kapı boşluğu
    cv2.putText(img, "SALON", (150, 300), cv2.FONT_HERSHEY_SIMPLEX, 1, 0, 2)
    cv2.line(img, (600, 150), (900, 150), 0, 1)
    return img


def test_wall_thickness_and_thin_lines_removed():
    walls, thickness = wall_mask(_two_room_plan())
    assert abs(thickness - WALL) <= 3
    assert walls[150, 750] == 0  # ince mobilya çizgisi duvar değil
    assert walls[50, 300] == 255  # dış duvar duvar


def test_two_rooms_with_door_gap():
    r = analyze(_two_room_plan())
    assert len(r["rooms"]) == 2
    expected = (500 - 50 - WALL) * (550 - 50 - WALL)
    for room in r["rooms"]:
        assert room["area_px"] == pytest.approx(expected, rel=0.03)


def test_scale_gives_square_meters():
    img = _two_room_plan()
    h, w = img.shape
    # dış duvarın üst kenarı 900 px = 9 m kabul edilirse 1 px = 1 cm
    ref = (50 / w, 50 / h, 950 / w, 50 / h)
    px_per_cm = px_per_cm_from_ref(ref, 900, w, h)
    assert px_per_cm == pytest.approx(1.0)
    r = analyze(img, px_per_cm)
    expected_m2 = (500 - 50 - WALL) * (550 - 50 - WALL) / 10_000
    assert all(room["area_m2"] == pytest.approx(expected_m2, rel=0.03) for room in r["rooms"])
    assert r["total_area_m2"] == pytest.approx(2 * expected_m2, rel=0.03)


def test_bad_reference_rejected():
    with pytest.raises(ValueError):
        px_per_cm_from_ref((0.1, 0.1, 0.1, 0.1), 300, 1000, 600)
    with pytest.raises(ValueError):
        px_per_cm_from_ref((0.1, 0.1, 0.9, 0.1), 0, 1000, 600)


def test_vectorize_finds_straight_walls():
    r = analyze(_two_room_plan())
    segs = r["segments"]
    top = [s for s in segs if s[1] == s[3] and abs(s[1] - 50) <= 3]
    assert top and top[0][2] - top[0][0] > 850  # üst dış duvar neredeyse 900 px
    assert all(abs(s[4] - WALL) <= 4 for s in segs)  # kalınlık her parçada ölçülür
    inner = [s for s in segs if s[0] == s[2] and abs(s[0] - 500) <= 3]
    assert len(inner) == 2  # iç duvar kapı boşluğuyla ikiye bölünmüş


def _door_window_plan():
    """Dış duvarın üstünde 150 px pencere, iç duvarda 100 px kapı; 1 px = 1 cm."""
    img = np.full((600, 1000), 255, np.uint8)
    for a, b in [((50, 50), (400, 50)), ((550, 50), (950, 50)), ((950, 50), (950, 550)), ((950, 550), (50, 550)), ((50, 550), (50, 50))]:
        cv2.line(img, a, b, 0, WALL)
    cv2.line(img, (500, 50), (500, 220), 0, WALL)
    cv2.line(img, (500, 320), (500, 550), 0, WALL)
    return img


def test_doors_and_windows_with_widths():
    r = analyze(_door_window_plan(), px_per_cm=1.0)
    kinds = sorted((o["kind"], o["width_cm"]) for o in r["openings"])
    doors = [w for k, w in kinds if k == "door"]
    windows = [w for k, w in kinds if k == "window"]
    assert len(doors) == 1 and doors[0] == pytest.approx(100 - WALL, abs=8)
    assert len(windows) == 1 and windows[0] == pytest.approx(150 - WALL, abs=8)


def test_edited_segments_split_and_merge_rooms():
    base = analyze(_two_room_plan())["segments"]
    split = base + [[500, 300, 950, 300, WALL]]  # sağ odayı ikiye böl
    assert len(analyze(_two_room_plan(), segments=split)["rooms"]) == 3
    merged = [s for s in base if not (s[0] == s[2] and abs(s[0] - 500) <= 3)]  # iç duvarı sil
    assert len(analyze(_two_room_plan(), segments=merged)["rooms"]) == 1


def test_rasterize_matches_detected_walls():
    img = _two_room_plan()
    walls, t = wall_mask(img)
    redrawn = rasterize(vectorize(walls, t), img.shape)
    inter = ((walls > 0) & (redrawn > 0)).sum()
    union = ((walls > 0) | (redrawn > 0)).sum()
    assert inter / union > 0.85


def test_room_polygons_are_returned():
    rooms = analyze(_two_room_plan())["rooms"]
    assert all(len(r["polygon"]) >= 4 for r in rooms)


def test_blank_image_has_no_walls():
    r = analyze(np.full((300, 300), 255, np.uint8))
    assert r["wall_thickness_px"] == 0 and r["rooms"] == []
