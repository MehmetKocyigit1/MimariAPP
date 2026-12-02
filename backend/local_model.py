"""Yerel (ücretsiz) yapay zekâ: SDXL + ControlNet Canny, NVIDIA ekran kartında.

Kurulum (internet gereken gün, ~12,3 GB):
    pip install -r requirements-ai.txt          (PyTorch CUDA + diffusers; dosyadaki notlara bakın)
    python local_model.py --download            (yalnızca gereken fp16 dosyaları, ~9,5 GB)
Sonra backend/.env içinde RENDER_MODEL=local.

Model yüklenmemişse render ModelNotInstalled fırlatır, API bunu 503 + açıklama olarak döndürür.
NOT: diffusers çağrıları kurulum günü güncel dokümanla doğrulanmalı (bu dosya kütüphane kurulmadan yazıldı).
"""

import io
import sys
import threading
from pathlib import Path

import cv2
import numpy as np

MODEL_NAME = "local/sdxl-controlnet-canny"
BASE_REPO = "stabilityai/stable-diffusion-xl-base-1.0"
CONTROLNET_REPO = "diffusers/controlnet-canny-sdxl-1.0"
# SDXL deposunun tamamı ~77 GB; yalnızca fp16 dosyaları ve yapılandırmalar indirilir (~9,5 GB)
ALLOW_PATTERNS = ["*.json", "*.txt", "*fp16.safetensors", "tokenizer*/*"]
NEGATIVE_PROMPT = (
    "distorted walls, moved walls, extra rooms, text, labels, watermark, blurry, low quality, "
    "cartoon, cgi, plastic look, deformed furniture, warped lines, oversaturated, people"
)
STEPS = 20  # DPM++ 2M Karras ile 20 adım, varsayılan Euler 30 adım kadar iyi
CONTROL_SCALE = 0.8  # 1'e yakın: çizgilere daha sadık, daha az yaratıcı

_pipe = None
_load_lock = threading.Lock()  # açılıştaki ön yükleme ile ilk render aynı anda yüklemesin

# Büyütme: Real-ESRGAN x4plus (BSD-3, 64 MB), spandrel ile yüklenir
ESRGAN_URL = "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth"
ESRGAN_PATH = Path(__file__).parent / "models" / "RealESRGAN_x4plus.pth"
ESRGAN_TILE = 512
ESRGAN_PAD = 16
_esrgan = None


class ModelNotInstalled(RuntimeError):
    pass


def _load():
    with _load_lock:
        return _load_unlocked()


def _load_unlocked():
    global _pipe
    if _pipe is not None:
        return _pipe
    try:
        import torch
        from diffusers import ControlNetModel, DPMSolverMultistepScheduler, StableDiffusionXLControlNetPipeline
    except ImportError:
        raise ModelNotInstalled("Yerel model kurulmadı: backend/requirements-ai.txt dosyasındaki adımları izleyin.")
    if not torch.cuda.is_available():
        raise ModelNotInstalled("CUDA destekli ekran kartı bulunamadı (PyTorch CUDA sürümü kurulu mu?).")
    try:
        controlnet = ControlNetModel.from_pretrained(CONTROLNET_REPO, torch_dtype=torch.float16, variant="fp16", local_files_only=True)
        pipe = StableDiffusionXLControlNetPipeline.from_pretrained(
            BASE_REPO, controlnet=controlnet, torch_dtype=torch.float16, variant="fp16", local_files_only=True
        )
    except OSError:
        raise ModelNotInstalled("Model dosyaları indirilmemiş: backend klasöründe 'python local_model.py --download' çalıştırın.")
    pipe.scheduler = DPMSolverMultistepScheduler.from_config(pipe.scheduler.config, use_karras_sigmas=True)
    # fp16'da UNet (5,1 GB) + ControlNet (2,5 GB) 8 GB'a sığmıyor, Windows taşanı sistem belleğine atıp her adımı
    # kat kat yavaşlatıyordu. Ağırlıklar ekran kartında 8 bit durur, hesap yine fp16 yapılır (kalite farkı çok az).
    for model in (pipe.unet, pipe.controlnet):
        model.enable_layerwise_casting(storage_dtype=torch.float8_e4m3fn, compute_dtype=torch.float16)
    _pipe = pipe  # CPU'ya boşaltma (metin kodlayıcılar ekran kartında yer kaplamasın) _use() ile kurulur
    return pipe


def _free_vram(pipe):
    """Her işten sonra ekran kartında boşta kalan önbelleği bırak (8 GB kartta sonraki iş ve tarayıcı rahat etsin).

    VAE de fp16'ya döndürülür: SDXL kod çözerken VAE'yi float32'ye yükseltip bazen öyle bırakıyor; paylaşılan VAE
    float32 kalınca diğer boru hattı "Half / float" hatası veriyordu.
    """
    import gc

    import torch

    pipe.vae.to(dtype=torch.float16)
    gc.collect()
    torch.cuda.empty_cache()


def preload():
    try:
        _use(_load())
    except ModelNotInstalled as e:
        print("Yerel model önceden yüklenemedi:", e)


def control_edges(control_png: bytes) -> np.ndarray:
    """Kontrol görselinden ControlNet'in beklediği Canny kenar görseli (3 kanal)."""
    gray = cv2.imdecode(np.frombuffer(control_png, np.uint8), cv2.IMREAD_GRAYSCALE)
    return cv2.cvtColor(cv2.Canny(gray, 100, 200), cv2.COLOR_GRAY2RGB)


def render(control_png: bytes, prompt: str, seed: int, progress=None) -> bytes:
    """progress(0..1): her adımda çağrılır (arayüzdeki ilerleme çubuğu için)."""
    pipe = _use(_load())  # önce: kurulum eksikse torch içe aktarılmadan açıklamalı hata versin
    from PIL import Image

    def on_step(_pipe, step, _timestep, callback_kwargs):
        if progress:
            progress((step + 1) / STEPS)
        return callback_kwargs  # diffusers sözlüğün geri dönmesini bekliyor

    edges = Image.fromarray(control_edges(control_png))
    try:
        result = _call(pipe, prompt, edges, on_step, seed)
    finally:
        _free_vram(pipe)
    buf = io.BytesIO()
    result.save(buf, format="JPEG", quality=92)
    return buf.getvalue()


def _call(pipe, prompt, edges, on_step, seed):
    import torch

    return pipe(
        prompt,
        negative_prompt=NEGATIVE_PROMPT,
        image=edges,
        controlnet_conditioning_scale=CONTROL_SCALE,
        callback_on_step_end=on_step,
        num_inference_steps=STEPS,
        generator=torch.Generator(device="cpu").manual_seed(seed),
    ).images[0]


INPAINT_STRENGTH = 0.9  # 1'e yakın: boyanan yer tamamen yeniden çizilir; biraz altı ışığı/perspektifi korur
INPAINT_CONTROL_SCALE = 0.5  # orijinal görselin kenarları: perspektif korunsun ama yeni malzemeye yer kalsın
MASK_FEATHER = 15  # px; boyanan kenar yumuşar, dikiş görünmez
_inpaint_pipe = None


def _load_inpaint():
    """Aynı SDXL + ControlNet ağırlıklarıyla bölge düzenleme (ek indirme yok, ek bellek yok)."""
    global _inpaint_pipe
    pipe = _load()
    if _inpaint_pipe is None:
        from diffusers import StableDiffusionXLControlNetInpaintPipeline

        # from_pipe yerine aynı modüllerle kurulur; CPU'ya boşaltma kancaları _use() ile el değiştirir
        _inpaint_pipe = StableDiffusionXLControlNetInpaintPipeline(**pipe.components)
    return _inpaint_pipe


_active = None


def _use(p):
    """İki boru hattı aynı modülleri paylaşır; boşaltma kancaları yalnızca birinde olabilir.
    Diğerine geçerken kancalar yeniden kurulur (kancasız çağrı CUDA hatasıyla süreci bozuyordu)."""
    global _active
    with _load_lock:
        if _active is not p:
            p.enable_model_cpu_offload()
            _active = p
    return p


def inpaint(image: bytes, mask_png: bytes, prompt: str, seed: int, progress=None) -> bytes:
    """Render'ın boyanan bölgesini prompt'a göre yeniden çizer ("burayı mermer yap"); boyanmayan yer aynen kalır.

    shortcut: SDXL base ağırlıkları ile (ayrı inpainting modeli yok); geçişler zayıf kalırsa
    diffusers/stable-diffusion-xl-1.0-inpainting-0.1 (~5 GB, OpenRAIL++) indirilebilir.
    """
    pipe = _use(_load_inpaint())
    from PIL import Image, ImageFilter

    src = Image.open(io.BytesIO(image)).convert("RGB")
    w, h = (src.width // 8) * 8, (src.height // 8) * 8
    src = src.crop((0, 0, w, h))
    mask = Image.open(io.BytesIO(mask_png)).convert("L").resize(src.size).filter(ImageFilter.GaussianBlur(MASK_FEATHER))
    rgb = np.asarray(src)
    edges = Image.fromarray(cv2.cvtColor(cv2.Canny(cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY), 100, 200), cv2.COLOR_GRAY2RGB))

    def on_step(_pipe, step, _timestep, callback_kwargs):
        if progress:
            progress(min(1.0, (step + 1) / max(1, int(STEPS * INPAINT_STRENGTH))))
        return callback_kwargs

    try:
        out = _call_inpaint(pipe, prompt, src, mask, edges, w, h, on_step, seed)
    finally:
        _free_vram(pipe)
    # boyanmayan yer piksel piksel aynı kalsın (VAE gidiş-dönüşü hafif bulanıklaştırır)
    out = Image.composite(out, src, mask)
    buf = io.BytesIO()
    out.save(buf, format="JPEG", quality=92)
    return buf.getvalue()


def _call_inpaint(pipe, prompt, src, mask, edges, w, h, on_step, seed):
    import torch

    return pipe(
        prompt,
        negative_prompt=NEGATIVE_PROMPT,
        image=src,
        mask_image=mask,
        control_image=edges,
        width=w,
        height=h,
        strength=INPAINT_STRENGTH,
        controlnet_conditioning_scale=INPAINT_CONTROL_SCALE,
        callback_on_step_end=on_step,
        num_inference_steps=STEPS,
        generator=torch.Generator(device="cpu").manual_seed(seed),
    ).images[0]


def _load_esrgan():
    global _esrgan
    if _esrgan is not None:
        return _esrgan
    try:
        import torch
        from spandrel import ModelLoader
    except ImportError:
        raise ModelNotInstalled("Büyütme modeli kurulmadı: pip install -r requirements-ai.txt")
    if not torch.cuda.is_available():
        raise ModelNotInstalled("CUDA destekli ekran kartı bulunamadı.")
    if not ESRGAN_PATH.exists():
        raise ModelNotInstalled("Real-ESRGAN dosyası yok: 'python local_model.py --download-esrgan' çalıştırın.")
    _esrgan = ModelLoader().load_from_file(str(ESRGAN_PATH)).cuda().eval().half()
    return _esrgan


def _esrgan_x4(img: np.ndarray) -> np.ndarray:
    """Real-ESRGAN ile 4 kat; 8 GB belleğe sığması için parça parça (kenarlarda dikiş olmasın diye PAD taşmalı)."""
    model = _load_esrgan()  # önce: torch yoksa ModelNotInstalled versin
    import torch

    h, w = img.shape[:2]
    rgb = torch.from_numpy(img[:, :, ::-1].copy()).permute(2, 0, 1)[None].cuda().half() / 255
    out = np.empty((h * 4, w * 4, 3), np.uint8)
    with torch.inference_mode():
        for y in range(0, h, ESRGAN_TILE):
            for x in range(0, w, ESRGAN_TILE):
                y0, x0 = max(y - ESRGAN_PAD, 0), max(x - ESRGAN_PAD, 0)
                y1, x1 = min(y + ESRGAN_TILE + ESRGAN_PAD, h), min(x + ESRGAN_TILE + ESRGAN_PAD, w)
                t = model(rgb[:, :, y0:y1, x0:x1])
                th, tw = (min(y + ESRGAN_TILE, h) - y) * 4, (min(x + ESRGAN_TILE, w) - x) * 4
                ty, tx = (y - y0) * 4, (x - x0) * 4
                tile = t[0, :, ty:ty + th, tx:tx + tw].clamp(0, 1).mul(255).round().byte().permute(1, 2, 0).cpu().numpy()
                out[y * 4:y * 4 + th, x * 4:x * 4 + tw] = tile[:, :, ::-1]
    return out


def upscale(img: np.ndarray, factor: int) -> tuple[np.ndarray, str]:
    """Real-ESRGAN (GPU); model/GPU yoksa ya da bellek yetmezse klasik LANCZOS."""
    try:
        out = _esrgan_x4(img)
        if factor != 4:
            out = cv2.resize(out, (img.shape[1] * factor, img.shape[0] * factor), interpolation=cv2.INTER_AREA)
        return out, "realesrgan"
    except RuntimeError as e:  # ModelNotInstalled ve CUDA bellek hatası da RuntimeError
        print("Real-ESRGAN kullanılamadı, LANCZOS:", e)
    out = cv2.resize(img, None, fx=factor, fy=factor, interpolation=cv2.INTER_LANCZOS4)
    return out, "lanczos"


def download_esrgan():
    import urllib.request

    ESRGAN_PATH.parent.mkdir(exist_ok=True)
    print("indiriliyor:", ESRGAN_URL, "->", ESRGAN_PATH)
    urllib.request.urlretrieve(ESRGAN_URL, ESRGAN_PATH)


def download():
    from huggingface_hub import snapshot_download

    for repo in (CONTROLNET_REPO, BASE_REPO):
        print("indiriliyor:", repo)
        snapshot_download(repo, allow_patterns=ALLOW_PATTERNS)


if __name__ == "__main__" and "--download" in sys.argv:
    download()
if __name__ == "__main__" and "--download-esrgan" in sys.argv:
    download_esrgan()
