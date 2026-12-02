# PlanVizyon – 1. Hafta: MVP (Claude Code ile)

> **Not (28 Kasım 2026):** Bu rehber 1. haftanın tarihsel kaydıdır. Sonraki haftalarda değişenler: varsayılan `RENDER_MODEL` artık `mock`, yapay zekâya ham plan yerine duvar haritası gidiyor, render yanıtı data URL döndürüyor ve test sayısı 61. Güncel durum için `CLAUDE.md` ve `README.md`.

**Tarih:** 25 Kasım – 1 Aralık 2026
**Haftanın hedefi:** Hafta sonunda tarayıcıda bir kat planı görseli yükleyip stil seçeceksin ve birkaç saniye içinde aynı duvar düzenine sahip fotogerçekçi bir render göreceksin. Arka planda FastAPI backend'i planı temizleyecek ve Replicate'teki `black-forest-labs/flux-canny-pro` modeline gönderecek. Her şey testli, Docker'da çalışır ve GitHub'da olacak. Bu hafta "gerçekçilik yapay zekâdan" kısmını kuruyoruz. "Doğruluk modelden" kısmı (duvar tespiti, ölçek, 3D) 2. haftada başlıyor.

> **Bu rehberde doğrulanan bilgiler (25 Kasım 2026 itibarıyla, Replicate model sayfasının şemasından):**
> - `flux-canny-pro` girdileri: `prompt` (zorunlu, metin), `control_image` (zorunlu, jpeg/png/gif/webp), `seed` (tamsayı, isteğe bağlı), `steps` (15–50, varsayılan 50), `prompt_upsampling` (bool, varsayılan false), `guidance` (1–100, varsayılan 30), `safety_tolerance` (1–6, varsayılan 2), `output_format` (`"jpg"` veya `"png"`, varsayılan `"jpg"`).
> - Çıktı: **tek bir URI** (liste değil).
> - Fiyat: **çıktı görseli başına 0,05 $** → 1 $ ≈ 20 render. 100 deneme ≈ 5 $.
> - `replicate` Python istemcisi, PyPI'daki son kararlı sürüm **1.0.7**. 1.0.0'dan beri `replicate.run()` dosya üreten modellerde URL metni değil **`FileOutput`** nesnesi döndürüyor. URL için `output.url` kullanılır (bu bazen `data:` URL olabilir, `<img src>` ikisini de gösterir). PyPI'da 2.0.0 **ön sürümleri** de var, API'leri farklı olabilir. Bu yüzden `replicate==1.0.7` sabitliyoruz.
> - Vite için Node.js **20.19+ veya 22.12+** gerekiyor. Node.js'in güncel LTS hatları v26 (en yeni LTS), v24 ve v22.

---

## Claude Code ile nasıl çalışacağız

1. **Her gün yeni bir oturum aç.** `planvizyon` klasöründe terminalde `claude` yaz (ya da masaüstü uygulamada klasörü aç). Gün içinde aynı oturumda devam et. Yeni gün temiz bağlam demek.
2. **O günün "Claude Code'a yapıştır" bloğunu olduğu gibi yapıştır.** Metinler kasıtlı olarak uzun. Dosya adları, uç noktalar ve kabul kriterleri içlerinde yazılı.
3. **Değişiklikleri incele.** Claude Code her dosya değişikliğinde izin ister. Diff'i oku. Bir satırı anlamadıysan "bu satır neden var?" diye sor. Öğrenme burada oluyor.
4. **Testleri kendin gör.** Claude Code testleri çalıştırıp çıktıyı gösterecek. "X passed" satırını kendi gözünle gör.
5. **Commit Claude Code'un, push senin onayınla.** Her metin "push etmeden önce bana sor" diyor. `.env` asla commit'lenmez.
6. **Branch düzeni:** her gün `feature/<konu>` dalında çalış, akşam testler yeşilse `main`'e merge et ve push et.

---

## Başlamadan önce (25 Kasım akşamı, ~45 dk)

Kurulumları sen yapıyorsun. Sonra aşağıdaki kontrol komutlarını **PowerShell'de** çalıştır:

| Araç | Nereden | Kontrol komutu | Beklenen |
|---|---|---|---|
| Python 3.12 | python.org (kurulumda "Add python.exe to PATH" kutusunu işaretle) | `py -3.12 --version` | `Python 3.12.x` |
| Node.js LTS | nodejs.org (v24 veya v26 LTS) | `node --version` ve `npm --version` | `v24.x` / `v26.x` |
| Git | git-scm.com | `git --version` | `git version 2.x` |
| Docker Desktop | docker.com | `docker --version` ve `docker run hello-world` | "Hello from Docker!" |
| Claude Code | — | `claude --version` | bir sürüm numarası |

```powershell
py -3.12 --version
```

```powershell
node --version
```

```powershell
git --version
```

```powershell
docker run hello-world
```

```powershell
claude --version
```

Ayrıca:

- [ ] **Git kimliği:** `git config --global user.name "Adın"` ve `git config --global user.email "github-mailin"`
- [ ] **Replicate hesabı:** replicate.com'da GitHub ile giriş yap. Faturalama kısmına kart ekle (flux-canny-pro ücretli, render başı 0,05 $). Hesap sayfandan bir **API token** oluştur ve şimdilik bir şifre yöneticisine/not defterine koy. **Hiçbir yere commit'leme, sohbete yapıştırma.**
- [ ] **GitHub'da boş repo:** adı `planvizyon`. README, .gitignore ya da lisans **ekleme** (ilk push çakışmasın). URL'yi not et: `https://github.com/<kullanici>/planvizyon.git`
- [ ] **Klasör:** `mkdir $HOME\projeler\planvizyon` (OneDrive dışında bir yer seç; OneDrive `node_modules` ve `.venv` senkronlarken kilitlenme yapabiliyor).
- [ ] **PowerShell betik izni** (venv etkinleştirme için bir kez): `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`

```powershell
mkdir $HOME\projeler\planvizyon
```

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

---

## 1. Gün – 25 Kasım (Salı akşamı): Repo iskeleti ve ilk push

**Hedef:** Boş klasörü bir Git reposuna çevirmek, klasör yapısını, `.gitignore`'u ve README taslağını oluşturup GitHub'a ilk push'u yapmak.
**Neden:** İlk günden sırları dışarıda tutan bir `.gitignore` ve temiz bir geçmiş, sonra token sızdırıp repo silme derdini önler.

```powershell
cd $HOME\projeler\planvizyon
```

```powershell
claude
```

**Claude Code'a yapıştır:**

```text
Merhaba. PlanVizyon adında bir proje başlatıyoruz: inşaat kat planı görselinden bitmiş evin fotogerçekçi render'ını üreten bir web uygulaması (Türkiye'de topraktan konut satışı için). Ben bilgisayar mühendisliği 3. sınıf öğrencisiyim, Windows ve PowerShell kullanıyorum. Bu klasör şu an boş.

Genel kurallar (bu oturum ve sonraki tüm işler için):
- Her adımda ne yaptığını ve NEDEN yaptığını bir cümleyle Türkçe açıkla.
- Kütüphane API'lerini ezbere yazma; emin olmadığın her şeyi güncel resmi dokümandan doğrula.
- .env, token, API anahtarı gibi sırları ASLA commit'leme ve ekrana yazdırma.
- Komutları PowerShell uyumlu ver (bash'e özgü sözdizimi kullanma).
- git push'tan önce MUTLAKA bana sor ve onayımı bekle.

Bugünün görevi: repo iskeleti.
1. git init yap, varsayılan dalı main olarak ayarla.
2. Şu klasör yapısını oluştur (boş klasörlerde .gitkeep):
   planvizyon/
     backend/        (FastAPI, yarın)
     backend/tests/
     frontend/       (React + Vite, 4. gün)
     docs/           (rehberler ve ekran görüntüleri)
     docs/screenshots/
     samples/        (deneme plan görselleri)
3. Kök dizine .gitignore yaz. En az şunları kapsasın: .env, .env.*, ama .env.example HARİÇ (!.env.example); Python (__pycache__/, *.pyc, .venv/, venv/, .pytest_cache/); Node (node_modules/, dist/); işletim sistemi/editör (.DS_Store, Thumbs.db, .vscode/, .idea/); samples/ içindeki gerçek müşteri planları için samples/private/.
4. Kök dizine README.md taslağı yaz (Türkçe): proje adı, tek paragraf açıklama ("doğruluk modelden, gerçekçilik yapay zekâdan" yaklaşımı), teknoloji listesi (FastAPI, React+Vite, Replicate flux-canny-pro, OpenCV, Three.js, Docker), "Kurulum" ve "Çalıştırma" başlıkları (şimdilik "yakında" yaz), "Ekran görüntüsü" başlığı altında docs/screenshots/demo.png için yer tutucu, 4 haftalık yol haritası tablosu (1. hafta MVP, 2. hafta duvar tespiti ve ölçek, 3. hafta ölçülü 3D model + render iyileştirme, 4. hafta DXF, doğruluk kontrolü, paylaşım sayfası, yayın).
5. "chore: proje iskeleti, .gitignore ve README taslağı" mesajıyla ilk commit'i at.
6. git status ve git log --oneline çıktısını göster; .env ile ilgili hiçbir dosyanın izlenmediğini "git check-ignore -v .env" ile kanıtla (önce geçici bir boş .env oluşturup sonra sil).
7. Bana GitHub repo URL'mi sor, origin olarak ekle, push için onayımı iste, onay verirsem "git push -u origin main" çalıştır.

Bitince kısa bir özet ver: oluşturulan dosyalar ve her birinin amacı.
```

**Çalıştığını nasıl anlarım:**
- [ ] `git log --oneline` tek bir commit gösteriyor.
- [ ] `git check-ignore -v .env` bir `.gitignore` satırı gösterdi (yani .env yok sayılıyor).
- [ ] GitHub'da repo sayfasını yenilediğinde README görünüyor, klasörler (`.gitkeep` sayesinde) orada.

**Sık karşılaşılan hatalar:**
- *`git push` kullanıcı adı/şifre soruyor ve şifreyi reddediyor:* GitHub artık şifreyle push kabul etmiyor. Windows'ta Git for Windows ile gelen Git Credential Manager tarayıcıyla giriş penceresi açar. Açılmıyorsa `git config --global credential.helper manager` çalıştır.
- *`error: src refspec main does not match any`:* Henüz commit yok ya da dal adı `master`. `git branch -M main` ve tekrar push.
- *`rejected ... fetch first`:* GitHub'da repoyu README ile oluşturmuşsun. En kolayı: GitHub'da repoyu silip boş oluşturmak (ilk gün olduğu için kayıp yok).

**Önerilen commit:** `chore: proje iskeleti, .gitignore ve README taslağı`

---

## 2. Gün – 26 Kasım: FastAPI iskeleti, stiller, .env, CORS, ilk testler

**Hedef:** `GET /health` ve `GET /api/styles` dönen, `.env`'den ayar okuyan, CORS'u açık ve 3 testi geçen bir backend.
**Neden:** Pahalı Replicate çağrısını eklemeden önce iskeleti ve test altyapısını sağlam kurarsan, yarın sadece tek bir uç noktaya odaklanırsın.

Önce dalı aç (Claude Code da yapabilir):

```powershell
git checkout -b feature/backend-iskelet
```

**Claude Code'a yapıştır:**

```text
PlanVizyon'un backend iskeletini kuruyoruz. Genel kurallarım geçerli: her adımı bir cümlelik "neden" ile açıkla, API'leri güncel resmi dokümandan doğrula, sırları commit'leme, PowerShell komutları ver, push'tan önce bana sor. Şu an feature/backend-iskelet dalındayız.

1. backend/ içinde Python 3.12 sanal ortamı: "py -3.12 -m venv .venv" ve etkinleştirme ".venv\Scripts\Activate.ps1". Bundan sonra tüm python/pip/pytest komutlarını bu venv içinde çalıştır.

2. backend/requirements.txt (tam sürüm sabitle; sürümleri PyPI'dan güncel kararlı olarak kontrol et, yalnızca replicate'i 1.0.7'de sabitle çünkü 2.x henüz ön sürüm ve API'si farklı olabilir):
   fastapi, uvicorn[standard], python-multipart (UploadFile/Form için FastAPI dokümanına göre gerekli), python-dotenv, pillow, replicate==1.0.7, pytest, httpx (FastAPI TestClient için gerekli).
   Kur ve "pip list" ile doğrula.

3. backend/.env.example (commit'lenecek, gerçek değer YOK):
   REPLICATE_API_TOKEN=r8_buraya_kendi_tokenin
   RENDER_MODEL=black-forest-labs/flux-canny-pro
   CORS_ORIGINS=http://localhost:5173
   Sonra bana "backend/.env dosyasını .env.example'dan kopyalayıp gerçek token'ı SEN yaz" de; token'ı benden isteme, kendin okuma veya yazdırma.

4. backend/main.py:
   - Dosyanın başında python-dotenv ile load_dotenv() çağır.
   - Ayarlar: RENDER_MODEL = os.getenv("RENDER_MODEL", "black-forest-labs/flux-canny-pro"); CORS_ORIGINS virgülle ayrılmış listeden okunur (boşlukları temizle), varsayılan "http://localhost:5173".
   - app = FastAPI(title="PlanVizyon API", version="0.1.0")
   - CORSMiddleware: allow_origins=CORS_ORIGINS listesi, allow_credentials=False, allow_methods=["*"] (sonraki haftalarda PUT/DELETE gelecek; varsayılan sadece GET), allow_headers=["*"]. FastAPI CORS dokümanını kontrol et.
   - BASE_PROMPT (İngilizce, tek sabit): ölçüye sadakati vurgulasın. Önerim: "photorealistic top-down 3D render of a finished, furnished apartment floor plan, walls, doors and windows exactly matching the control image, same room layout and proportions, realistic materials, soft natural daylight, architectural visualization, high detail, no text, no labels, no dimensions"
   - STYLES sözlüğü, anahtarlar tam olarak: "modern", "klasik", "skandinav", "luks". Her değer bir sözlük: {"label": Türkçe ad, "prompt": İngilizce prompt parçası}. Örnek parçalar:
     modern: "modern minimalist interior, light grey walls, large format porcelain tiles, matte black fixtures, clean lines"
     klasik: "classic elegant interior, warm beige walls, herringbone oak parquet, crown moulding, brass details"
     skandinav: "scandinavian interior, white walls, light oak wood floors, natural textiles, plants, cozy and airy"
     luks: "luxury high-end interior, marble floors, walnut wood panels, gold accents, designer furniture"
   - GET /health -> {"status": "ok"}
   - GET /api/styles -> {"base_prompt": BASE_PROMPT, "styles": [{"id": "modern", "label": "Modern", "prompt": "..."}, ...]}  (liste sırası sözlükteki sırayla aynı)

5. backend/tests/test_api.py (fastapi.testclient.TestClient ile), tam olarak şu 3 test:
   - test_health: 200 ve {"status": "ok"}
   - test_styles_lists_four: 200, styles listesinde id'ler tam olarak {"modern","klasik","skandinav","luks"}
   - test_styles_has_base_prompt: base_prompt boş değil ve her stilin label ve prompt alanı dolu
   Testlerin .env veya gerçek token olmadan da çalışması gerekir. Gerekirse backend/tests/conftest.py veya pytest ayarıyla import yolunu düzelt (en basit yol: backend klasöründen "python -m pytest" çalıştırmak).

6. "python -m pytest -v" çalıştır ve çıktıyı göster; 3 passed bekliyorum.
7. "uvicorn main:app --reload --port 8000" ile sunucuyu başlatma komutunu ver (sen arka planda başlatabiliyorsan başlat), sonra http://localhost:8000/health ve http://localhost:8000/docs adreslerini açmamı söyle.
8. git status ile .env'in izlenmediğini doğrula, "feat(backend): FastAPI iskeleti, stil listesi, CORS ve testler" mesajıyla commit at. Push etme, önce bana sor.
```

**Çalıştığını nasıl anlarım:**
- [ ] Test çıktısının sonunda `3 passed`.
- [ ] Tarayıcıda `http://localhost:8000/health` → `{"status":"ok"}`.
- [ ] `http://localhost:8000/docs` Swagger arayüzünde `/health` ve `/api/styles` görünüyor, "Try it out" ile 4 stil dönüyor.
- [ ] `git status` çıktısında `backend/.env` YOK, `backend/.env.example` VAR.

**Sık karşılaşılan hatalar:**
- *`.venv\Scripts\Activate.ps1 cannot be loaded because running scripts is disabled`:* "Başlamadan önce"deki `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` adımını atlamışsın.
- *`ModuleNotFoundError: No module named 'main'` (pytest):* Testi `backend` klasörünün dışından çalıştırıyorsun. `cd backend` ve sonra `python -m pytest -v` (`python -m` geçerli klasörü yola ekler).
- *`RuntimeError: Form data requires "python-multipart"`:* requirements'ta eksik. `pip install -r requirements.txt` tekrar.
- *`py` komutu yok:* Python kurulumunda "py launcher" seçilmemiş. `python --version` 3.12 gösteriyorsa `py -3.12` yerine `python` kullan.

**Önerilen commit:** `feat(backend): FastAPI iskeleti, stil listesi, CORS ve testler`
Akşam: `git checkout main`, `git merge feature/backend-iskelet`, `git push` (Claude Code'a "merge et ve push için bana sor" diyebilirsin).

---

## 3. Gün – 27 Kasım: Ön işleme + `POST /api/render` (Replicate)

**Hedef:** Plan görselini gri tona çevirip kontrastını açan, 1024 px'e küçülten ve flux-canny-pro'ya gönderip `{image_url, style, model}` dönen uç nokta; Replicate mock'lanmış 6 yeni test.
**Neden:** Canny modeli kenar haritasıyla çalışır. Temiz, yüksek kontrastlı ve makul boyutta bir plan duvarların korunmasını iyileştirir ve yükleme süresini kısaltır.

```powershell
git checkout -b feature/render-endpoint
```

**Claude Code'a yapıştır:**

```text
PlanVizyon'a render uç noktasını ekliyoruz. Genel kurallarım geçerli: her adımı bir cümlelik "neden" ile açıkla, API'leri güncel dokümandan doğrula, sırları yazdırma/commit'leme, push'tan önce sor. feature/render-endpoint dalındayız, venv backend/.venv.

Doğrulanmış bilgiler (yine de https://replicate.com/black-forest-labs/flux-canny-pro sayfasındaki API şemasıyla ve https://github.com/replicate/replicate-python README'siyle karşılaştır, fark varsa bana söyle):
- Model: black-forest-labs/flux-canny-pro. Girdiler: prompt (str, zorunlu), control_image (dosya/URI, zorunlu; jpeg/png/gif/webp), seed (int, opsiyonel), steps (15-50, varsayılan 50), prompt_upsampling (bool, varsayılan false), guidance (1-100, varsayılan 30), safety_tolerance (1-6, varsayılan 2), output_format ("jpg"|"png", varsayılan "jpg"). Çıktı TEK bir URI (liste değil).
- replicate==1.0.7: replicate.run() dosya çıktılarında FileOutput döndürür; URL için output.url kullan (data: URL de olabilir, ikisi de <img src> ile çalışır). Token REPLICATE_API_TOKEN ortam değişkeninden okunur. Dosya girdisi olarak açık dosya tutamacı verilebiliyor; bellekteki io.BytesIO'nun da kabul edildiğini kütüphane kaynağından doğrula, edilmiyorsa geçici dosya kullan.

1. backend/preprocess.py içinde saf bir fonksiyon:
   def preprocess_plan(data: bytes, max_side: int = 1024) -> bytes
   - Pillow ile aç (Image.open(io.BytesIO(data))), EXIF yönünü düzelt (ImageOps.exif_transpose), "L" (gri ton) moduna çevir, ImageOps.autocontrast uygula.
   - Uzun kenar max_side'dan büyükse en-boy oranını koruyarak küçült (thumbnail, LANCZOS); küçükse BÜYÜTME.
   - PNG olarak bytes döndür.
   - Geçersiz görselde PIL.UnidentifiedImageError fırlasın (çağıran 400'e çevirecek).

2. backend/main.py içine POST /api/render:
   - multipart/form-data: file: UploadFile (zorunlu), style: str = Form(...) (zorunlu).
   - Doğrulama (güven sınırı, atlama): style STYLES'ta yoksa 400 {"detail": "Geçersiz stil: ..."}; dosya 10 MB'tan büyükse 413; content_type image/png, image/jpeg, image/webp dışındaysa 400; Pillow açamazsa 400 "Dosya okunamadı, PNG/JPG/WEBP plan görseli yükleyin".
   - REPLICATE_API_TOKEN ayarlı değilse 500 {"detail": "Sunucu yapılandırması eksik: REPLICATE_API_TOKEN"} (token'ın kendisini asla loglama).
   - prompt = BASE_PROMPT + ", " + STYLES[style]["prompt"]
   - replicate.run(RENDER_MODEL, input={"prompt": prompt, "control_image": <ön işlenmiş PNG>, "steps": 50, "guidance": 30, "output_format": "jpg", "safety_tolerance": 2, "prompt_upsampling": False})
     prompt_upsampling'i bilerek False tutuyoruz: model prompt'u "yaratıcı" şekilde değiştirmesin, sadakat önemli.
   - Replicate hatasında (replicate.exceptions.ReplicateError ve genel istisna) 502 {"detail": "Render servisi hata verdi: <kısa mesaj>"}.
   - Yanıt: {"image_url": str(output.url), "style": style, "model": RENDER_MODEL}
   - replicate.run senkron ve bloklayıcı; uç noktayı "def" (async değil) tanımla ki FastAPI onu thread havuzunda çalıştırsın. Bunun nedenini bir cümleyle açıkla.

3. backend/tests/test_preprocess.py, tam olarak 3 test:
   - test_preprocess_grayscale: renkli 200x100 RGB görsel -> çıktı mod "L"
   - test_preprocess_resizes_large: 3000x1500 -> çıktı 1024x512
   - test_preprocess_keeps_small: 800x600 -> çıktı 800x600 (büyütmedi)

4. backend/tests/test_render.py, tam olarak 3 test; Replicate'i GERÇEKTEN ÇAĞIRMA, unittest.mock.patch ile main modülündeki replicate.run'ı mock'la; REPLICATE_API_TOKEN'ı monkeypatch.setenv ile sahte değere ayarla:
   - test_render_ok_mocked: sahte çıktı nesnesinin .url = "https://example.com/r.jpg"; yanıt 200, image_url, style="modern", model alanları doğru; mock'un tam bir kez ve input içinde "prompt" ile "control_image" anahtarlarıyla çağrıldığını doğrula.
   - test_render_bad_style: style="gotik" -> 400 ve mock hiç çağrılmadı.
   - test_render_not_image: içerik b"merhaba" olan .png -> 400.

5. "python -m pytest -v" çalıştır, çıktıyı göster: toplam 9 passed bekliyorum (2. günün 3'ü + 6 yeni).

6. Gerçek deneme (para harcar, ~0,05 $): önce bana sor. Onay verirsem samples/ klasörüne koyduğum bir plan görselini kullanarak, sunucu çalışırken PowerShell'den şu isteği at (curl.exe kullan, PowerShell'deki curl takma adını değil):
   curl.exe -F "file=@samples/plan1.png" -F "style=modern" http://localhost:8000/api/render
   Dönen image_url'i göster.

7. Commit: "feat(backend): plan ön işleme ve flux-canny-pro render uç noktası". Push için sor.
```

**Çalıştığını nasıl anlarım:**
- [ ] `9 passed`.
- [ ] `/docs` içinde `POST /api/render` var. "Try it out" ile dosya seçip `style=modern` gönderebiliyorsun.
- [ ] Gerçek denemede 10–60 sn içinde `{"image_url": "https://...", "style": "modern", "model": "black-forest-labs/flux-canny-pro"}` geliyor ve URL tarayıcıda bir görsel açıyor.
- [ ] replicate.com → Dashboard'da tahmin (prediction) kaydı ve 0,05 $'lık kullanım görünüyor.

**Sık karşılaşılan hatalar:**
- *`401 Unauthenticated` / `500 ... REPLICATE_API_TOKEN`:* `backend/.env` yok, yanlış klasörde ya da token başında/sonunda boşluk var. `.env` `backend/` içinde olmalı ve `uvicorn` `backend/` içinden başlatılmalı.
- *`402 Payment Required` / "insufficient credit":* Replicate'te faturalama tanımlı değil.
- *`curl: -F is not recognized` / `Invoke-WebRequest` hatası:* Windows PowerShell 5.1'de `curl` Invoke-WebRequest'in takma adı. `curl.exe` yaz.
- *Render duvarları kaydırıyor ya da plan "çizim" gibi kalıyor:* Bu hafta normal. 6. günde `guidance` ve prompt ile oynayacağız. Kalıcı çözüm 2–3. haftadaki ölçülü model.

**Önerilen commit:** `feat(backend): plan ön işleme ve flux-canny-pro render uç noktası`

---

## 4. Gün – 28 Kasım: React + Vite arayüzü

**Hedef:** Plan yükle → stil seç → "Render al" → yükleniyor göstergesi → plan ve render yan yana; hata olursa okunur Türkçe mesaj.
**Neden:** Müteahhide `/docs` sayfası gösteremezsin. Demo edilebilir bir ekran, projenin satılabilir hâlinin ilk adımı.

```powershell
git checkout -b feature/frontend
```

**Claude Code'a yapıştır:**

```text
PlanVizyon'un React arayüzünü yazıyoruz. Genel kurallarım geçerli: her adımı bir cümlelik "neden" ile açıkla, Vite ve React kullanımını güncel dokümandan doğrula (https://vite.dev/guide/ ve https://vite.dev/guide/env-and-mode), sırları commit'leme, push'tan önce sor. feature/frontend dalındayız. Vite, Node.js 20.19+ veya 22.12+ istiyor; önce "node --version" ile kontrol et.

1. frontend/ klasöründe (içinde sadece .gitkeep var; onu sil) Vite React şablonunu kur: proje kökünden "npm create vite@latest frontend -- --template react" (etkileşimli soru sorarsa mevcut klasörü kullanmayı seç; komutun güncel bayraklarını dokümandan kontrol et), sonra "cd frontend; npm install".
   TypeScript değil, düz JavaScript (template react). Ek UI kütüphanesi KURMA; düz CSS yeter.

2. frontend/.env.example: VITE_API_URL=http://localhost:8000  (commit'lenir). Bana frontend/.env'i kopyalamamı söyle. Kodda: const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:8000". VITE_ önekli değişkenlerin tarayıcı paketine gömüldüğünü, bu yüzden buraya asla sır konmayacağını bir cümleyle açıkla.

3. frontend/src/App.jsx (tek bileşen yeterli, gereksiz soyutlama yok):
   - Açılışta GET {API_URL}/api/styles ile stilleri çek, <select> içinde label'larıyla göster; ilk stil seçili. Çekilemezse "Sunucuya ulaşılamıyor. Backend çalışıyor mu? (uvicorn)" hatası.
   - <input type="file" accept="image/png,image/jpeg,image/webp">; seçilince URL.createObjectURL ile önizleme (eski URL'yi revokeObjectURL ile bırak). İstemci tarafında 10 MB üstünü reddet.
   - "Render al" düğmesi: dosya yoksa veya istek sürerken disabled. FormData'ya "file" ve "style" ekle, POST {API_URL}/api/render.
   - Yükleniyor durumu: düğme metni "Render alınıyor… (30-60 sn sürebilir)" ve bir aria-live="polite" durum satırı.
   - Hata: yanıt ok değilse JSON'daki "detail" alanını göster; ağ hatasında anlamlı Türkçe mesaj. Hata kutusu role="alert".
   - Sonuç: iki sütun yan yana: "Plan" (önizleme) ve "Render" (image_url); altta küçük yazıyla stil ve model adı; render için "Yeni sekmede aç" bağlantısı. Dar ekranda (<768px) alt alta.
   - Görsellere anlamlı alt metinleri ver ("Yüklenen kat planı", "Yapay zekâ render'ı – Modern").
4. frontend/src/App.css: sade, okunur; Vite'ın örnek sayaç kodunu ve logolarını temizle (index.css'teki varsayılanları da sadeleştir).
5. "npm run build" ile derlemenin hatasız geçtiğini göster. "npm run lint" varsa çalıştır, hataları düzelt.
6. Bana iki terminal açmamı söyle: birinde backend (cd backend; .venv\Scripts\Activate.ps1; uvicorn main:app --reload --port 8000), diğerinde frontend (cd frontend; npm run dev). Tarayıcıda http://localhost:5173.
7. frontend/.gitignore'un node_modules ve dist'i kapsadığını, frontend/.env'in kökteki .gitignore ile yok sayıldığını "git check-ignore -v frontend/.env" ile göster.
8. Commit: "feat(frontend): plan yükleme, stil seçimi ve yan yana render görünümü". Push için sor.
```

**Çalıştığını nasıl anlarım:**
- [ ] `http://localhost:5173` açılıyor, açılır listede 4 stil var (Modern, Klasik, Skandinav, Lüks).
- [ ] Plan seçince sol tarafta önizleme çıkıyor, "Render al" sonrası düğme metni değişiyor, sonra sağda render beliriyor.
- [ ] Backend'i kapatıp sayfayı yenile → "Sunucuya ulaşılamıyor…" mesajı.
- [ ] Tarayıcı geliştirici araçlarında (F12 → Console) kırmızı CORS hatası yok.
- [ ] `npm run build` hatasız.

**Sık karşılaşılan hatalar:**
- *Console'da `blocked by CORS policy`:* `backend/.env` içindeki `CORS_ORIGINS` `http://localhost:5173` değil (sonda `/` olmamalı) ya da backend `.env`'i değiştirdikten sonra yeniden başlatılmadı.
- *`import.meta.env.VITE_API_URL` undefined:* `.env` dosyası `frontend/` içinde değil ya da `npm run dev` `.env` değiştikten sonra yeniden başlatılmadı.
- *`npm create vite` "Current directory is not empty":* `frontend/.gitkeep` silinmemiş. Sil ve tekrar dene.
- *OneDrive içinde `npm install` çok yavaş/EPERM:* Projeyi OneDrive dışına taşı ("Başlamadan önce" notu).

**Önerilen commit:** `feat(frontend): plan yükleme, stil seçimi ve yan yana render görünümü`

---

## 5. Gün – 29 Kasım: Docker

**Hedef:** Backend'i `python:3.12-slim` tabanlı bir imaja koyup `docker run` ile 8000 portunda çalıştırmak.
**Neden:** 4. haftadaki yayın (deploy) için "benim bilgisayarımda çalışıyordu" sorununu şimdiden kapatıyoruz.

```powershell
git checkout -b feature/docker
```

**Claude Code'a yapıştır:**

```text
PlanVizyon backend'ini Docker'a alıyoruz. Genel kurallarım geçerli: her adımı bir cümlelik "neden" ile açıkla, Dockerfile talimatlarını ve python:3.12-slim imajını güncel Docker dokümanına göre doğrula, sırları imaja GÖMME, push'tan önce sor. feature/docker dalındayız. Docker Desktop açık.

1. backend/Dockerfile:
   - FROM python:3.12-slim
   - ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
   - WORKDIR /app
   - Önce yalnızca requirements.txt kopyala ve "pip install --no-cache-dir -r requirements.txt" (katman önbelleği için neden önce bunu yaptığını açıkla), sonra kodu kopyala.
   - Root olmayan bir kullanıcı oluştur ve USER ile ona geç.
   - EXPOSE 8000
   - CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
   pytest ve httpx imajda gereksiz; bunları backend/requirements-dev.txt'ye taşı (içinde "-r requirements.txt" satırı olsun) ve README/komutlarda geliştirme için requirements-dev.txt kurulmasını söyle. Bu ayrımı bir cümleyle açıkla.
2. backend/.dockerignore: .env, .env.*, .venv/, __pycache__/, *.pyc, .pytest_cache/, tests/, Dockerfile, .dockerignore. (.env'in imaja girmemesi kritik; nedenini açıkla.)
3. Derle: "docker build -t planvizyon-api ./backend"
4. Çalıştır (token imaja değil çalışma anında verilir): "docker run --rm --env-file backend/.env -p 8000:8000 planvizyon-api"
5. Doğrula: başka terminalde "curl.exe http://localhost:8000/health" -> {"status":"ok"}. Frontend'i (npm run dev) Docker'daki backend'e karşı çalıştırıp bir render alabileceğimi söyle (gerçek render para harcar; bana sor).
6. İmajın içinde .env olmadığını kanıtla: "docker run --rm planvizyon-api ls -la /app" çıktısını göster.
7. "docker images planvizyon-api" ile boyutu göster.
8. Testlerin hâlâ geçtiğini göster: backend venv'inde "pip install -r requirements-dev.txt" ve "python -m pytest -v" -> 9 passed.
9. Commit: "build: backend için Dockerfile ve .dockerignore". Push için sor.
```

**Çalıştığını nasıl anlarım:**
- [ ] `docker build` "naming to docker.io/library/planvizyon-api" gibi bir satırla bitiyor.
- [ ] `curl.exe http://localhost:8000/health` → `{"status":"ok"}` (Docker'dan).
- [ ] `ls -la /app` çıktısında `.env` YOK.
- [ ] `docker images` boyutu kabaca birkaç yüz MB. GB'larca ise `.dockerignore` çalışmıyor demektir.
- [ ] Testler: `9 passed`.

**Sık karşılaşılan hatalar:**
- *`error during connect ... docker_engine`:* Docker Desktop açık değil ya da hâlâ başlıyor. Simgesi yeşil olana kadar bekle.
- *`Bind for 0.0.0.0:8000 failed: port is already allocated`:* Yerel uvicorn hâlâ 8000'de çalışıyor. O terminalde Ctrl+C ya da `-p 8001:8000` kullan.
- *Konteyner başlıyor ama `/api/render` 500 "REPLICATE_API_TOKEN" diyor:* `--env-file backend/.env` unutulmuş ya da komut proje kökünden çalıştırılmamış.
- *`.env` dosyasındaki değer tırnaklı:* `docker --env-file` tırnakları değerin parçası sayar. `.env`'de `KEY=deger` yaz, tırnaksız.

**Önerilen commit:** `build: backend için Dockerfile ve .dockerignore`

---

## 6. Gün – 30 Kasım: Gerçek planlarla deneme, prompt iyileştirme, maliyet notu

**Hedef:** 3–5 gerçek planla sistematik deneme yapıp stil prompt'larını ve `guidance` değerini iyileştirmek, sonuçları ve maliyeti belgelemek.
**Neden:** Ürünün farkı "duvarlar kaymasın". Bunu ölçmeden iyileştiremezsin. Bugün ilk ölçüm tablonu kuruyorsun.

Hazırlık (sen): `samples/` içine 3–5 plan koy (net, siyah-beyaz çizimler ideal; mobilyalı, yazılı ve renkli olanlardan da birer tane). Gerçek müşteri planlarını `samples/private/` içine koy. Bu klasör git'e girmez.

```powershell
git checkout -b feature/prompt-ayari
```

**Claude Code'a yapıştır:**

```text
Bugün PlanVizyon'un render kalitesini ölçüp iyileştiriyoruz. Genel kurallarım geçerli: her adımı bir cümlelik "neden" ile açıkla, sırları yazdırma/commit'leme, push'tan önce sor. feature/prompt-ayari dalındayız. Her gerçek render 0,05 $; toplam bütçe bugün en fazla 40 render (~2 $). Her toplu çalıştırmadan önce kaç render yapacağını ve tahmini maliyeti söyleyip onayımı al.

1. backend/scripts/batch_render.py: samples/ (ve varsa samples/private/) içindeki tüm png/jpg/webp planları, seçilen stiller ve guidance değerleriyle main.py'deki AYNI ön işleme ve prompt mantığını kullanarak (kodu kopyalama, import et) Replicate'e gönderir. Ortak çağrıyı main.py'de küçük bir fonksiyona çıkar (render_plan(data: bytes, style: str, guidance: float, seed: int | None) -> str), uç nokta da onu kullansın; mevcut 9 test geçmeye devam etmeli.
   - Argümanlar: --styles modern,klasik --guidance 20,30 --seed 42 --dry-run
   - --dry-run'da hiç API çağrısı yapmadan kaç render yapılacağını ve maliyeti (adet x 0,05 $) yazar.
   - Sonuçları docs/deneyler/<tarih>/ altına indirir (render dosyası: <plan>_<stil>_g<guidance>.jpg) ve aynı klasöre sonuclar.csv yazar: plan, stil, guidance, seed, sure_sn, image_dosyasi. samples/private kaynaklı çıktıları docs/deneyler/private/ altına koy ve o klasörü .gitignore'a ekle.
   - seed sabit tutulur ki farklar prompt/guidance'tan gelsin; nedenini açıkla.
2. Önce --dry-run, sonra onayımla 2 plan x 4 stil x guidance {20, 30} = 16 render çalıştır.
3. docs/deneyler/<tarih>/NOTLAR.md şablonu oluştur; her render için benim dolduracağım sütunlar: "duvarlar korundu mu (evet/kısmen/hayır)", "kapı/pencere yeri doğru mu", "fotogerçekçilik (1-5)", "not". Ben gözle değerlendireceğim; sen değerlendirme UYDURMA.
4. Ben NOTLAR.md'yi doldurduktan sonra (sana "doldurdum" diyeceğim): sonuçlara göre BASE_PROMPT'u ve stil prompt'larını iyileştirmek için 2-3 somut öneri yap (örn. "top-down orthographic view", "no extra walls", "keep door openings"), varsayılan guidance değerini değiştirmeyi gerekirse öner. Değişiklikleri bana onaylatıp uygula, sonra en kötü 2 planla tekrar dene (en fazla 8 render).
5. docs/MALIYET.md: güncel fiyatı https://replicate.com/black-forest-labs/flux-canny-pro sayfasından tekrar kontrol et (25 Kasım 2026'da 0,05 $/görsel idi), bugünkü toplam render sayısı ve harcama, "1 $ ≈ 20 render", 100 / 1000 render tahmini, Replicate panelinden harcama limiti ayarlama önerisi.
6. python -m pytest -v (9 passed bekliyorum) ve commit: "feat: toplu render betiği, deney kayıtları ve iyileştirilmiş prompt'lar". Push için sor.
```

**Çalıştığını nasıl anlarım:**
- [ ] `--dry-run` "16 render, tahmini 0,80 $" gibi bir satır yazıyor ve hiç API çağrısı yapmıyor.
- [ ] `docs/deneyler/<tarih>/` altında 16 görsel ve `sonuclar.csv` var.
- [ ] `NOTLAR.md`'yi **sen** doldurdun. İyileştirme sonrası en az bir planda "duvarlar korundu" puanı arttı (artmadıysa bu da bir sonuç, yaz).
- [ ] `docs/MALIYET.md` mevcut ve gün toplamı Replicate panelindeki harcamayla tutarlı.
- [ ] `9 passed`.

**Sık karşılaşılan hatalar:**
- *Render'da plan üzerindeki yazılar/ölçüler bozuk harflere dönüşüyor:* Prompt'a "no text, no labels" ekli olsa da kenar haritası yazıları çizgi sayar. 2. haftada OpenCV ile yazıları temizleyeceğiz. Şimdilik temiz plan kullan.
- *Hep aynı ya da hep çok farklı sonuçlar:* `seed` sabit mi kontrol et. Sabitken sadece prompt/guidance değişkeni kalır.
- *`429 Too Many Requests`:* Betik peş peşe çok hızlı istek atıyor. Çağrılar arasına kısa bekleme ve tek seferde bir istek koy.
- *Replicate çıktı URL'si bir süre sonra açılmıyor:* Replicate API çıktılarını kalıcı saklamaz. Bu yüzden betik görselleri indiriyor. Kalıcı saklama 4. haftadaki paylaşım sayfasının konusu.

**Önerilen commit:** `feat: toplu render betiği, deney kayıtları ve iyileştirilmiş prompt'lar`

---

## 7. Gün – 1 Aralık: Haftalık temizlik, README, sürüm etiketi

**Hedef:** Kodu temizlemek, README'yi "yabancı biri 10 dakikada çalıştırabilir" seviyesine getirmek, ekran görüntüsünü eklemek ve `v0.1.0` etiketiyle haftayı kapatmak.
**Neden:** 2. haftada OpenCV'yi eklerken sağlam ve belgelenmiş bir zemin üzerinde çalışmak istiyorsun. Ayrıca bu repo senin portfolyon.

Hazırlık (sen): Uygulamayı çalıştır, güzel bir plan + render'ın ekran görüntüsünü al ve `docs/screenshots/demo.png` olarak kaydet (gerçek müşteri planı olmasın).

```powershell
git checkout -b chore/hafta1-temizlik
```

**Claude Code'a yapıştır:**

```text
PlanVizyon 1. haftayı kapatıyoruz. Genel kurallarım geçerli: her adımı bir cümlelik "neden" ile açıkla, sırları commit'leme, push ve tag push'tan önce bana sor. chore/hafta1-temizlik dalındayız.

1. Temizlik: kullanılmayan import/dosya/değişkenleri kaldır, print'leri logging ile değiştir (token asla loglanmasın), backend fonksiyonlarına kısa Türkçe docstring ekle. Davranış DEĞİŞMESİN. Yeni özellik EKLEME.
2. Sır taraması: "git log -p" ve çalışma ağacında "r8_" ile başlayan ya da REPLICATE_API_TOKEN= sonrası gerçek değer içeren bir şey var mı ara; bulursan HEMEN bana söyle (token'ı ekrana yazdırmadan, sadece dosya/commit adı). Bulunursa yapılacak doğru şey: token'ı Replicate panelinden iptal edip yenisini almak; geçmişi yeniden yazmayı bana sormadan yapma.
3. README.md'yi tamamla (Türkçe):
   - Kısa tanıtım + "doğruluk modelden, gerçekçilik yapay zekâdan" yaklaşımı
   - docs/screenshots/demo.png ekran görüntüsü
   - Gereksinimler: Python 3.12, Node.js 20.19+/22.12+ (LTS önerilir), Docker Desktop, Replicate hesabı ve token
   - Kurulum ve çalıştırma: backend (venv, requirements-dev.txt, .env.example -> .env, uvicorn), frontend (npm install, .env, npm run dev), Docker (build/run komutları); komutlar PowerShell'e uygun
   - API özeti tablosu: GET /health, GET /api/styles, POST /api/render (alanlar: file, style; yanıt: image_url, style, model; hata kodları 400/413/500/502)
   - Testler: "python -m pytest -v" -> 9 test
   - Maliyet: render başı ~0,05 $ (docs/MALIYET.md'ye bağlantı)
   - Bilinen sınırlar: yapay zekâ duvar konumlarını garanti etmez (2-3. haftada çözülecek), Replicate çıktı URL'leri kalıcı değil, PDF/DXF yok (4. hafta)
   - Yol haritası tablosunda 1. haftayı tamamlandı olarak işaretle
4. Tüm testleri çalıştır (9 passed), "npm run build" ve "docker build" hatasız geçsin; üç çıktıyı da göster.
5. Commit: "docs: README, temizlik ve 1. hafta kapanışı". Sonra main'e merge et.
6. "git tag -a v0.1.0 -m 'Hafta 1: MVP'" oluştur. Bana sor; onaylarsam "git push origin main" ve "git push origin v0.1.0".
7. Son olarak 1. haftanın özetini ver: hangi dosya ne yapıyor (tek satır), bilinen teknik borçlar listesi (kod içindeki "shortcut:" yorumları dahil).
```

**Çalıştığını nasıl anlarım:**
- [ ] README GitHub'da ekran görüntüsüyle birlikte düzgün görünüyor.
- [ ] Sır taraması "bulunamadı" dedi.
- [ ] GitHub'da "Tags" altında `v0.1.0` var.
- [ ] Temiz bir klasöre `git clone` yapıp README'yi takip ettiğinde (sadece `.env`'i doldurarak) uygulama ayağa kalkıyor. Bunu gerçekten dene, en iyi testtir.

**Sık karşılaşılan hatalar:**
- *README'de görsel görünmüyor:* Yol büyük/küçük harf duyarlı (`docs/screenshots/demo.png`) ya da görsel commit'lenmemiş.
- *Tag push edilmedi:* `git push` etiketleri göndermez. `git push origin v0.1.0` ayrıca gerekir.
- *Merge çakışması (README):* Farklı dallarda README düzenlenmiş. Claude Code'a "çakışmayı göster ve ikisini birleştir" de, sonucu kendin oku.

**Önerilen commit:** `docs: README, temizlik ve 1. hafta kapanışı` + etiket `v0.1.0`

---

## Bu hafta bittiğinde elinde ne olmalı

- [ ] GitHub'da `planvizyon` reposu, `main` dalında anlamlı mesajlı günlük commit'ler, `v0.1.0` etiketi
- [ ] Repoda hiçbir sır yok (`.env` yok sayılıyor, sadece `.env.example`'lar var)
- [ ] `backend/main.py`: `GET /health`, `GET /api/styles` (4 stil + BASE_PROMPT), `POST /api/render`
- [ ] `backend/preprocess.py`: gri ton + autocontrast + ≤1024 px
- [ ] `python -m pytest -v` → **9 passed** (Replicate mock'lu, ücretsiz)
- [ ] `frontend/`: yükleme, stil seçimi, yükleniyor, yan yana plan/render, hata mesajı
- [ ] `docker build` + `docker run --env-file` ile çalışan backend imajı (içinde `.env` yok)
- [ ] `backend/scripts/batch_render.py` ve `docs/deneyler/` altında puanlanmış en az bir deney
- [ ] `docs/MALIYET.md` ve harcama limiti ayarlanmış Replicate hesabı
- [ ] Ekran görüntülü, başkasının kurup çalıştırabileceği README

### README'ye eklenecek satırlar (7. günde Claude Code yazacak, kontrol için)

```markdown
## Durum
- [x] 1. hafta (25 Kasım – 1 Aralık): MVP – plan görseli → yapay zekâ render (v0.1.0)
- [ ] 2. hafta (2–8 Aralık): duvar tespiti ve ölçek (OpenCV)
- [ ] 3. hafta (9–15 Aralık): ölçülü 3D model (Three.js) + render iyileştirme
- [ ] 4. hafta (16–22 Aralık): DXF, doğruluk kontrolü, paylaşım sayfası, yayın

## Maliyet
Her render Replicate'te `black-forest-labs/flux-canny-pro` ile yapılır: çıktı görseli başına ~0,05 $ (Kasım 2026). Ayrıntı: [docs/MALIYET.md](docs/MALIYET.md)

## Bilinen sınırlar (v0.1.0)
- Yapay zekâ duvar konumlarını garanti etmez; ölçü sadakati 2.–3. haftada ölçülü modelle gelecek.
- Replicate çıktı bağlantıları kalıcı değildir; kalıcı saklama 4. haftada.
- Yalnızca PNG/JPG/WEBP plan görseli; PDF/DXF desteği 4. haftada.
```

---

## Kaynaklar (bu rehber hazırlanırken açılıp doğrulandı)

- Replicate – flux-canny-pro model sayfası (girdi şeması, fiyat): https://replicate.com/black-forest-labs/flux-canny-pro
- Replicate Python istemcisi (FileOutput, `use_file_output`, dosya girdisi, `REPLICATE_API_TOKEN`): https://github.com/replicate/replicate-python
- `replicate` paketi PyPI sayfası (sürüm 1.0.7, 2.0 ön sürümleri): https://pypi.org/project/replicate/
- FastAPI – CORS: https://fastapi.tiangolo.com/tutorial/cors/
- FastAPI – Dosya yükleme (python-multipart gereksinimi): https://fastapi.tiangolo.com/tutorial/request-files/
- FastAPI – Test (TestClient, httpx gereksinimi): https://fastapi.tiangolo.com/tutorial/testing/
- Vite – Başlangıç (proje oluşturma, Node.js sürüm şartı): https://vite.dev/guide/
- Vite – Ortam değişkenleri (`VITE_` öneki, `import.meta.env`): https://vite.dev/guide/env-and-mode
- Node.js sürümleri (LTS hatları): https://nodejs.org/en/about/previous-releases

---

## Sırada ne var?

**2. hafta (2–8 Aralık):** OpenCV ile plandaki duvarları tespit edip piksel→metre ölçeğini çıkaracak ve "doğruluk modelden" kısmının ilk taşını, yapay zekâya gönderilen ölçülü ve temiz bir duvar haritasını kuracağız.
