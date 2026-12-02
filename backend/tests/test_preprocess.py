import io

from PIL import Image

from preprocess import preprocess_plan


def _png(w, h, mode="RGB"):
    buf = io.BytesIO()
    Image.new(mode, (w, h), "red").save(buf, format="PNG")
    return buf.getvalue()


def _open(data):
    return Image.open(io.BytesIO(data))


def test_preprocess_grayscale():
    assert _open(preprocess_plan(_png(200, 100))).mode == "L"


def test_preprocess_resizes_large():
    assert _open(preprocess_plan(_png(3000, 1500))).size == (1024, 512)


def test_preprocess_keeps_small():
    assert _open(preprocess_plan(_png(800, 600))).size == (800, 600)
