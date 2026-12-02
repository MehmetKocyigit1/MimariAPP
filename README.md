# PlanVizyon

**Kat planından satışa hazır ev görselleri.** Topraktan konut satan müteahhitler, mimarlar ve emlakçılar için: plan görselini (PNG, JPG, PDF ya da DXF) yükle. PlanVizyon duvarları ölçülü olarak çıkarır, evi 3D kurar ve döşer. Sonra fotogerçekçi render, 360° tur ve tanıtım videosu üretir.

Yaklaşımımız **"doğruluk modelden, gerçekçilik yapay zekâdan"**. Duvarlar OpenCV ile plandan ölçülü çıkarılır. Yapay zekâya ham plan değil, bu temiz duvar haritası ya da 3D görüntü gider, böylece render duvarları kaydırmaz. Her render'da bir **sadakat puanı** gösterilir.

![3D görünüm](docs/screenshots/3d-cevre.jpg)

| Oda oda yapay zekâ render'ı | 360° tur |
|---|---|
| ![Oda oda render](docs/screenshots/oda-oda-render.jpg) | ![360° panorama](docs/screenshots/panorama-360.jpg) |

## Öne çıkanlar
- **Ücretsiz ve yerel yapay zekâ:** SDXL + ControlNet kendi ekran kartında çalışır (RTX 4060 8 GB'ta ~20 sn). Plan dışarı gönderilmez.
- **Tek tıkla döşe:** plandaki oda yazıları ("SALON", "Y.ODASI", "WC"…) Windows'un çevrimdışı OCR'ıyla okunur. Her oda türüne göre döşenir, eşyalar duvara yaslanır.
- **Türkçe komut kutusu:** "çatıyı antrasit yap", "bahçeye havuz ve 5 zeytin", "dubleks yap", "salona piyano koy", "render al". Dil modeli kullanmaz, çevrimdışı çalışır.
- **Gerçekçi 3D:** HDRI gökyüzü, PBR dokular (parke, mermer, seramik, sıva, kiremit, çim) ve gerçek 3D eşya modelleri. Ortam gölgesi var, gerçek güneş yönü şehre, aya ve saate göre ayarlanır. Ev komşu evleri, yolu ve kaldırımıyla bir mahallede durur.
- **Satış araçları:** oda oda render, 360° tur, 3D'den MP4 tanıtım videosu, Standart/Lüks malzeme paketi, render üzerinde fırçayla bölge düzenleme ("burayı mermer yap"), filigranlı indirme, paylaşım sayfası + PDF.
- **Toplu yükleme:** birden çok planı seç. Her biri sırayla analiz edilir, döşenir ve render'lanır.

## Sekmeler
| Sekme | Ne yapar |
|---|---|
| **Render** | Stil (modern, klasik, skandinav, lüks) ve ışık (gündüz, gün batımı, gece) seçimi, ek istek, tohum sabitleme. Render geçmişi, önce/sonra kaydırıcı, 2× büyütme (Real-ESRGAN), sadakat puanı, **bölge düzenle** (fırça + Türkçe istek), **360° tur izleyici** |
| **Ölçü** | Duvar tespiti ve vektöre çevirme, ölçek (iki nokta + cm), oda m², kapı/pencere aracı, duvar sürükle/ekle/sil, geri al, oda adları |
| **3D** | Yörünge / tepeden / yürüyüş (WASD), duvar çarpışması, **dubleks/tripleks evde merdivenden üst kata çıkma** (açık basamaklı çelik merdiven, döşeme boşluğunda cam korkuluk, asansörde E/Q ile kat değiştirme), gerçek güneş (şehir, ay, saat, kuzey), diğer katlar. Bu açıdan render al, **oda oda render al**, **360° tur oluştur**, **tur videosu** (MP4) |
| **Özelleştir** | Çatı türü ve rengi, tek kat / dubleks / tripleks, asansör, malzeme paketi (zemin, mutfak dolabı, tezgâh), bahçe (havuz, duvar, çit, kamelya, barbekü, güneş paneli…), ağaçlar |
| **Duvar ve kapı** | Kat seçici; kata özel **kapı / pencere / cam duvar aç** (genişlik cm olarak seçilir), **açıklığı değiştir** (kapı → pencere → cam → kapalı) ve **kapat**; kapı stili, pencere/cam doğrama rengi (antrasit, siyah, beyaz, ahşap), duvar ve cephe rengi, tavan yüksekliği; duvar eklemek/taşımak için Ölçü sekmesine geçiş |
| **Eşya yerleştir** | 36 eşya gerçek ölçüde. Tıkla-yerleştir, sürükle, döndür, büyüt/küçült. Dubleks/tripleks evde **kat seçici**: her katın eşyası ayrı, komut kutusu ve Tek tıkla döşe seçili kata yazar |
| Projelerim | Kayıtlı projeler, binanın katları birlikte, **toplu yükleme**, zip dışa/içe aktarma, tam yedek |
| Üst çubuk | **Kat ekle**: farklı planlı kat için ayrı plan yüklenir, kat seçiciyle katlar arasında geçilir (her katın duvarları, eşyaları ve render'ları ayrı), 3D'de diğer katlar yarı saydam görünür · DXF indir (cm, katmanlı), paylaşım bağlantısı (salt okunur sunum + 3D + 360° tur + PDF), kat ekle |

## Teknolojiler
Python 3.12 + FastAPI · OpenCV · SQLite · React 19 + Vite · Three.js · diffusers (SDXL + ControlNet Canny, fp8 ağırlık) · Real-ESRGAN · Docker

## Kurulum (Windows, VS Code)
```powershell
cd backend; py -3.12 -m venv .venv; .\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt; Copy-Item .env.example .env
```
```powershell
cd frontend; npm.cmd install
```
3D varlıklarını indir (CC0, ~83 MB, tek seferlik; indirilmezse 3D basit görünümle çalışır):
```powershell
backend\.venv\Scripts\python.exe scripts\fetch_assets.py
```
Çalıştırma: VS Code'da **Ctrl+Shift+B** ile backend (8000) ve arayüz (5173) açılır, sonra http://localhost:5173 adresine git.

### Yapay zekâ modeli
`.env` içindeki `RENDER_MODEL` ayarı:
- `mock`: varsayılan. Render yerine modele gidecek kontrol görseli gösterilir, geri kalan her şey çalışır.
- `local`: ücretsiz, NVIDIA ekran kartında (8 GB yeter). Kurulum adımları [backend/requirements-ai.txt](backend/requirements-ai.txt) içinde, model indirmesi ~9,5 GB:
  ```powershell
  cd backend; .\.venv\Scripts\python.exe -m pip install -r requirements-ai.txt; .\.venv\Scripts\python.exe local_model.py --download
  ```
- `black-forest-labs/flux-canny-pro`: Replicate üzerinden ücretli. `REPLICATE_API_TOKEN` gerekir.

### Testler
```powershell
cd backend; .\.venv\Scripts\python.exe -m pytest -q -p no:warnings
```
```powershell
cd frontend; npm.cmd run test; npx.cmd oxlint
```

## Docker
```powershell
docker compose up --build
```
Arayüz ve API tek adreste çalışır (http://localhost:8000). Yerel yapay zekâ bu imajda yok, GPU'lu imajın ayrıca hazırlanması gerekiyor.

## Bilinen sınırlar
- Eğri duvar yok. Eğik duvarlar Hough ile bulunur, gerekirse elle düzeltilir.
- Oda yazısı okuma (OCR) yalnızca Windows'ta çalışır. Diğer sistemlerde oda türleri büyüklüğe göre tahmin edilir.
- Çok katlı binada katlar hizalı varsayılır.
- Mutfak, banyo, yatak ve ağaçlar için hafif CC0 model bulunamadı, bunlar kodla çizilen modeller.
- Kullanıcı hesabı yok: yayına çıkmadan önce oturum ve kota eklenmeli.

## Lisanslar
- Kod: MIT lisansı ([LICENSE](LICENSE)).
- 3D varlıklar CC0 (Poly Haven, ambientCG), ayrıntılar `frontend/public/assets/LISANS.md` içinde.
- `samples/cubicasa` örnek planları CC BY-NC lisanslı, yalnızca test için.
