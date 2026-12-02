"""3D görünüm için CC0 varlıkları Poly Haven ve ambientCG'den indirir (tek seferlik, ~110 MB).

Kullanım (proje kökünden):  backend/.venv/Scripts/python.exe scripts/fetch_assets.py   (OpenCV gerekir)
Hedef: frontend/public/assets/{hdri,tex,models}/  · Lisans: CC0 (Poly Haven), ticari kullanım serbest.
Zaten inmiş dosyalar atlanır; liste değişirse yalnızca eksikler iner.
"""

import json
import sys
import urllib.request
from pathlib import Path

API = "https://api.polyhaven.com/files/"
OUT = Path(__file__).resolve().parent.parent / "frontend" / "public" / "assets"
UA = {"User-Agent": "planvizyon-asset-fetch/1.0"}

HDRIS = {  # ad → Poly Haven kimliği (2K .hdr)
    "gunduz": "kloofendal_48d_partly_cloudy_puresky",
    "gun_batimi": "belfast_sunset_puresky",
    "gece": "kloppenheim_02_puresky",
}
TEXTURES = {  # ad → Poly Haven kimliği (1K jpg: renk, normal, AO/pürüzlülük/metal)
    "laminat": "laminate_floor_02",
    "balik_sirti": "herringbone_parquet",
    "tas_yol": "rectangular_paving",
    "ahsap": "fine_grained_wood",
}
# Poly Haven'da uygun olmayanlar (kuru çim, bej taş "mermer", yosunlu dış mekân seramiği) ambientCG'den (CC0)
ACG_TEXTURES = {
    "cim": "Grass001", "mermer": "Marble012", "siva": "Plaster001", "seramik": "Tiles038",
    "kiremit": "RoofingTiles006", "gri_kiremit": "RoofingTiles013A",
}
MODELS = [  # glTF 1K
    "sofa_02", "sofa_03", "modern_arm_chair_01", "mid_century_lounge_chair", "modern_coffee_table_01",
    "modern_coffee_table_02", "dining_table", "dining_chair_02", "side_table_01", "Ottoman_01",
    "modern_ceiling_lamp_01", "potted_plant_01", "potted_plant_02", "potted_plant_04", "pachira_aquatica_01",
    "calathea_orbifolia_01", "modern_wooden_cabinet", "desk_lamp_arm_01",
    "shrub_01", "shrub_02", "outdoor_table_chair_set_01",
]
# çıkarıldı (çok büyük, tarayıcıya ağır): island_tree_01 64 MB, jacaranda_tree >200 MB, pine_tree_01 958 MB, fir_tree_01 487 MB
MAX_TOTAL_MB = 200  # beklenmedik büyük dosyada dur

total = 0


def get(url: str, dest: Path) -> None:
    global total
    if dest.exists() and dest.stat().st_size > 0:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
        data = r.read()
    total += len(data)
    if total > MAX_TOTAL_MB * 1e6:
        sys.exit(f"Durdu: toplam {MAX_TOTAL_MB} MB'ı geçti ({url})")
    dest.write_bytes(data)
    print(f"  {dest.relative_to(OUT)}  {len(data) / 1e6:.1f} MB")


def files(asset: str) -> dict:
    with urllib.request.urlopen(urllib.request.Request(API + asset, headers=UA), timeout=60) as r:
        return json.load(r)


def acg_texture(name: str, aid: str) -> None:
    """ambientCG 1K zip: Color/NormalGL/Roughness/AmbientOcclusion → diff, nor, arm (R=AO, G=pürüzlülük, B=metal 0)."""
    import io
    import zipfile

    import cv2
    import numpy as np

    d = OUT / "tex" / name
    if (d / "arm.jpg").exists():
        return
    global total
    with urllib.request.urlopen(urllib.request.Request(f"https://ambientcg.com/get?file={aid}_1K-JPG.zip", headers=UA), timeout=180) as r:
        data = r.read()
    total += len(data)
    z = zipfile.ZipFile(io.BytesIO(data))
    pick = lambda key: next((n for n in z.namelist() if key in n and n.endswith(".jpg")), None)  # noqa: E731
    img = lambda n: cv2.imdecode(np.frombuffer(z.read(n), np.uint8), cv2.IMREAD_COLOR)  # noqa: E731
    d.mkdir(parents=True, exist_ok=True)
    (d / "diff.jpg").write_bytes(z.read(pick("_Color")))
    (d / "nor.jpg").write_bytes(z.read(pick("_NormalGL")))
    rough = img(pick("_Roughness"))[:, :, 0]
    ao = img(pick("_AmbientOcclusion"))[:, :, 0] if pick("_AmbientOcclusion") else np.full_like(rough, 255)
    cv2.imwrite(str(d / "arm.jpg"), cv2.merge([np.zeros_like(rough), rough, ao]))  # OpenCV BGR: B=metal, G=pürüz, R=AO
    print(f"  tex/{name}  {len(data) / 1e6:.1f} MB (ambientCG {aid})")


def main() -> None:
    for name, aid in HDRIS.items():
        get(files(aid)["hdri"]["2k"]["hdr"]["url"], OUT / "hdri" / f"{name}.hdr")
    for name, aid in TEXTURES.items():
        f = files(aid)
        for key, short in (("Diffuse", "diff"), ("nor_gl", "nor"), ("arm", "arm")):
            get(f[key]["1k"]["jpg"]["url"], OUT / "tex" / name / f"{short}.jpg")
    for name, aid in ACG_TEXTURES.items():
        acg_texture(name, aid)
    for aid in MODELS:
        g = files(aid)["gltf"]["1k"]["gltf"]
        get(g["url"], OUT / "models" / aid / f"{aid}.gltf")
        for rel, inc in g.get("include", {}).items():
            get(inc["url"], OUT / "models" / aid / rel)
    print(f"Bitti. Bu çalıştırmada inen: {total / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
