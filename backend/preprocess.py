import io

from PIL import Image, ImageOps


def preprocess_plan(data: bytes, max_side: int = 1024) -> bytes:
    """Planı gri tona çevirir, kontrastını açar, uzun kenarı max_side'ı geçiyorsa küçültür; PNG döndürür.

    Geçersiz görselde PIL.UnidentifiedImageError fırlatır.
    """
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(data)))
    img = ImageOps.autocontrast(img.convert("L"))
    img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)  # thumbnail asla büyütmez
    out = io.BytesIO()
    img.save(out, format="PNG")
    return out.getvalue()
