# PlanVizyon — Claude için proje özeti

Bu dosyayı oku, projeyi baştan inceleme. Yalnızca dokunacağın dosyayı aç. Bir iş bitince "Durum" ve "Yapılacaklar"ı güncelle.

## Ürün
Kat planı görselinden bitmiş evin fotogerçekçi render'ı. Hedef: Türkiye'de topraktan konut satışı (müteahhit, mimar, alıcı). Fark: **ölçüye sadakat**, "doğruluk modelden, gerçekçilik yapay zekâdan". Duvarlar OpenCV ile plandan çıkarılır, yapay zekâya ham plan değil temiz duvar haritası gider.

## Kullanıcıyla çalışma kuralları
- Her şey **Türkçe**. Kullanıcı bilgisayar mühendisliği 3. sınıf öğrencisi, Windows + PowerShell, VS Code (Ctrl+Shift+B ile çalıştırır).
- Kodu **sen yaz** (prompt verme). Kısa, sade açıklama; teori dersi yok.
- Git: depo https://github.com/MehmetKocyigit1/MimariAPP (private değilse de kullanıcının). 2 Aralık'tan beri commit + push **isteniyor**; README'yi yeni özelliklerle güncel tut. `.env`, `backend/data`, model ağırlıkları ve `frontend/public/assets` (83 MB, fetch_assets.py) depoya girmez.
- **İndirmeden önce** dosya adı, kaynak ve boyutu söyleyip onay al. İnternet kısıtlı olabilir.
- Test için başlattığın sunucuları iş bitince **kapat** (kullanıcı aynı portları kullanıyor: 8000, 5173).
- Test sonrası `backend/data`'yı **toplu silme**; yalnızca kendi oluşturduğun proje kimliğini sil (bir kez kullanıcı projesi silindi).
- Arayüz tarzı: **koyu stüdyo** (sol panel + tuval, mor vurgu). Kullanıcı premium siyah-altını beğenmedi.
- Değişiklikten sonra: `pytest` + `oxlint` + `npm run build`. Arayüz değişikliğini tarayıcıda dene (gerçek tıklama için `computer` aracı; sentetik olaylar OrbitControls'a takılabilir).

## Yerleşim
```
backend/  (FastAPI, Python 3.12, .venv)
  main.py        uç noktalar, stil/ışık prompt'ları, render akışı (_run_model: mock | local | replicate), hata kaydı (data/logs/planvizyon.log, 500 → "kayıt no")
  jobs.py        render kuyruğu (tek işçi, en fazla 20 iş, sonuç 30 dk, ilerleme %) — sunucu yeniden başlarsa işler kaybolur
  importers.py   PDF (ilk sayfa → PNG, pypdfium2) ve ASCII DXF (LINE/LWPOLYLINE/POLYLINE, $INSUNITS, duvar katmanı, otomatik ölçek) içe aktarma
  walls.py       duvar maskesi (koyu piksel + kalınlık ortancası + morfolojik açma), odalar (ayak izi + kapı boşluğu kapatma + watershed), analyze()
  geometry.py    vektörleştirme (yatay/dikey + Hough ile eğik parça [x1,y1,x2,y2,t] px), rasterize, kapı/pencere bulma + elle düzeltme (opening_kinds), oda çokgenleri
  preprocess.py  gri ton + autocontrast + uzun kenar ≤1024 px (tüm koordinatlar bu görselin pikseli)
  projects.py    SQLite proje kaydı (DATA_DIR, vars. backend/data), render saklama, paylaşım anahtarı, katlar (building sütunu), proje zip dışa/içe aktarma, tam yedek
  fidelity.py    sadakat puanı: kontrol görseli kenarlarının render'da tolerans içinde bulunma oranı
  dxf.py         R12 ASCII DXF (cm, katmanlar DUVAR/KAPI/PENCERE/ODA)
  labels.py      plandaki oda yazılarını okur (Windows yerleşik OCR: ocr_windows.ps1, indirme yok; oda başına kırpıp 0/90/270° okur) → oda adları; Linux'ta boş döner
  local_model.py SDXL + ControlNet Canny; inpaint() aynı ağırlıklarla bölge düzenleme (StableDiffusionXLControlNetInpaintPipeline, _use() boşaltma kancalarını boru hatları arasında devreder; her işten sonra _free_vram) (diffusers), model yoksa ModelNotInstalled → 503; upscale Real-ESRGAN x4plus (spandrel, GPU, 512 px parçalar, models/RealESRGAN_x4plus.pth), yoksa LANCZOS
  tests/         100 test (test_new_features: OCR, inpaint) (api, analyze, render, walls, preprocess, projects, features: içe aktarma/kuyruk/kat/yedek/eğik duvar)
frontend/src/ (React 19 + Vite 8, düz CSS, Three.js 0.187 tembel yüklenir)
  App.jsx        Studio: proje akışı (?p=kimlik), sekmeler Render | Ölçü | 3D | Eşya yerleştir, render (kuyruk + ilerleme çubuğu)/büyüt/DXF/paylaş, kat seçici + "Kat ekle", indirmelere "Temsili görseldir" etiketi, tarayıcı hataları → /api/log
  ProjectList.jsx Projelerim: kartlar (binanın katları yan yana), proje zip indir, sil (onaylı), tümünü yedekle / yedekten geri yükle
  Measure.jsx    duvar düzenleyici (SVG): seç/taşı (bağlı duvarlar uzar), uç sürükle + yapıştır, duvar ekle, ölçek, oda adları, Kapı/pencere aracı (boşluk kes, tür değiştir)
  Viewer3D.jsx   3D (ACES ton eşleme + RoomEnvironment yansıma; buildRoof/roofExtras, buildGarden, buildUpperFloors): yörünge/tepeden/yürü (WASD + sürükleyerek bak, fare kilidi YOK, duvar çarpışması), duvar yüksekliği, kapı kanatları, tavan (yürüyüşte), stile göre malzeme, diğer katlar (hayalet), canlı ışık, mini harita, eşya (ok tuşlarıyla 10 cm), "Bu açıdan render al"
  SharePage.jsx  ?share=anahtar salt okunur sunum + PDF (window.print)
  usePanZoom.js  2B yakınlaştırma: tekerlek (imlece doğru, ×8), orta tuşla sürükle = kaydır, orta tuşa çift tık = sıfırla (Ölçü + Render sekmesindeki plan/render kutuları)
  Structure.jsx  "Duvar ve kapı" sekmesi: kata özel açıklıklar, kapı stili, doğrama, duvar rengi, tavan yüksekliği
  Customize.jsx  "Özelleştir" sekmesi: komutla yapılabilen her ayar tıklanabilir (planState'e doğrudan yazar)
  RegionEdit.jsx render üstünde fırçayla maske + Türkçe istek (commands.editPrompt → İngilizce) → /api/inpaint/jobs
  materials.js   malzeme seçici (zemin/dolap/tezgâh, Standart/Lüks paket) → 3D doku + render prompt'u; textures.js kanvasla çizilen dokular (ahşap, balıksırtı, seramik, mermer, kumaş, sıva, çim)
  assets.js      gerçek CC0 varlıklar: PBR doku, HDRI, glTF model (public/assets; yoksa kodla çizilen görünüm)
  pano.js + PanoViewer.jsx  360° tur (çekim + izleyici) · batch.js toplu yükleme
  doors.js       cutWall (duvarda açıklık kesme), DOOR_TOOL · shots.js roomShot (oda oda render kamerası)
  sun.js         gerçek güneş yönü (şehir enlemi, ay, saat, planın kuzeyi) → 3D güneş ışığı
  BeforeAfter.jsx, api.js (API_URL: dev'de :8000, derlenmişte göreli), furniture.js (36 eşya, cm)
  commands.js    "Yapay zekâya söyle" kutusu: Türkçe anahtar kelime ayrıştırıcı (çevrimdışı, LLM yok) → stil, ışık, çatı (beşik/düz/yok), duvar yüksekliği, oda/bütün ev döşeme (oda adına göre takım; adsız odaların türü alana göre tahmin: en büyük salon, en küçük banyo, sonraki mutfak, kalanı yatak; <2,5 m² döşenmez), birden çok eşya ekle (boş yere, duvara yakın: freeSpot) / türüyle kaldır / büyüt-küçült-gerçek ölçü (cümle parçasına göre), dubleks/tripleks (plansız üst kat + merdiven; "üst kat planı yükle" → Kat ekle), asansör, çatı türü (kırma/beşik/tek eğimli/düz) + rengi (ROOF_COLORS), bahçe öğeleri (GARDEN_FEATURES: havuz, bahçe duvarı, çit, taş yol, çiçek, kamelya, oturma grubu, şezlong, barbekü, aydınlatma, güneş paneli, baca), "bahçeyi düzenle" hazır takım, ağaç (tür + sayı, en çok 30), duvar rengi (WALL_COLORS), yapılamayanlar (garaj, balkon, jakuzi…) açıkça söylenir, render al; renkler cümle cümle (çatı/duvar ayrı); promptExtras() hepsini render notuna İngilizce ekler
  furniture3d.js 3D eşya modelleri (yuvarlatılmış köşe, modern renkler, metal/seramik/kumaş yüzey): her tür kutu/silindir/küre parçalarından, katalog ölçüsüne göre (arka yüz -z); tıklama için her parçada userData.furniture
  index.css      token'lı tema (primitive → semantic → component)
  app.test.jsx + commands.test.js  70 arayüz testi (vitest + jsdom): `npm.cmd run test`
samples/  ornek-plan.png + cubicasa/ (12 plan, CC BY-NC, yalnızca test)
docs/     REHBER-HAFTA1.md, YAYIN-NOTLARI.md (yayın kararı bekliyor)
Dockerfile, docker-compose.yml  tek konteyner (arayüz + API :8000, STATIC_DIR), derlenmedi
.vscode/tasks.json  Ctrl+Shift+B: backend + frontend; "Backend testleri" ve "Arayüz testleri" görevleri
```

## API
`POST /api/labels` (file, segments) → {names, ocr} · `POST /api/inpaint/jobs` (file, mask, prompt, seed) → job (sonuç /api/render/jobs/{id}) ·
`GET /health` · `GET /api/styles` (styles + lighting) · `POST /api/analyze` (file, ref "x1,y1,x2,y2" 0-1, ref_cm, segments JSON) · `POST /api/render` (file, style, lighting, note, seed, use_walls, segments, view=3D görüntü) → image_url (data URL), seed, control (plan|walls|view), fidelity · `POST /api/export/dxf` · `POST /api/upscale` (factor 2|4) · `POST/GET/PUT/DELETE /api/projects[/{id}]` · `GET /api/projects/{id}/plan` · `POST /api/projects/{id}/renders` (data URL + meta) · `DELETE .../renders/{rid}` · `GET /api/renders/{rid}/image` · `GET /api/share/{token}[/plan]` · `POST /api/render/jobs` → job_id, `GET /api/render/jobs/{id}` (queued|running|done|error, progress, position) · `POST /api/projects` file PDF/DXF da alır, `building_of` = aynı binaya kat · `GET /api/projects/{id}/export` · `GET /api/backup` · `POST /api/projects/import` · `POST /api/log`. analyze/render/dxf `opening_kinds` JSON alır.

Proje durumu (`state` JSON): `scale {pts, cm, from_dxf?}`, `segments` (null = otomatik), `opening_kinds [{x,y,kind}]`, `wall_height_cm`, `names {odaId: ad}`, `furniture [{type,x,y,rot,s?}]` (plan px; s = ölçek 0,5–2, seçiliyken +/− ya da düğmeler, "koltuğu büyüt" komutu), `roof` ('' | 'kirma' | 'besik' | 'duz'; kiremit dokulu, saçaklı; yalnızca 3D Yörünge'de çizilir), `wall_color` (WALL_COLORS anahtarı, '' = stil rengi), `roof_color`, `extra_floors` (0-2, üst katlar zemin katın kopyası, yalnızca Yörünge'de), `elevator`, `garden {pool, wall, hedge, path, flowers, pergola, seating, loungers, bbq, lights, solar, chimney, trees [{kind, count}]}` (3D'de evi saran dikdörtgen bahçe: yanlar 3 m, ön 7 m; ön bahçe: ortada yol, sağda havuz+şezlong, solda oturma/kamelya/barbekü), `watermark`, `materials {floor, cabinet, counter, door}`, `sun {city, month, hour, north}`, `floor_furniture {k: [...]}` (dubleks/tripleks üst kat eşyaları), `floor_edits {k: {cuts, kinds}}` (kata özel kapı/pencere/cam).

## Komutlar (PowerShell, proje kökünden)
```
cd backend; .\.venv\Scripts\python.exe -m pytest -q -p no:warnings
cd backend; .\.venv\Scripts\python.exe -m uvicorn main:app --reload --port 8000
cd frontend; npm.cmd run dev      |   npx.cmd oxlint   |   npm.cmd run build
```
`backend/.env`: `RENDER_MODEL=mock|local|black-forest-labs/flux-canny-pro` (varsayılan mock), `REPLICATE_API_TOKEN`, `CORS_ORIGINS`.

## Durum (27 Kasım 2026)
4 haftanın tüm özellikleri **model hariç** hazır ve tarayıcıda denendi. Uygulama `RENDER_MODEL=mock`: render yerine modele gidecek kontrol görseli dönüyor.
28 Kasım: `RENDER_MODEL` kod varsayılanı `mock` yapıldı; README ekran görüntüsü (`docs/screenshots/demo.png`, 3D sekmesi) eklendi; test sayısı 61 olarak düzeltildi; graphify kod grafiği yenilendi (`graphify update .`, belge düğümleri eski önbellekten). Ölçü ve Render görünümlerine fareyle yakınlaştırma eklendi (usePanZoom); 3D zaten OrbitControls ile tekerlekle yakınlaşıyor. Karşılaştır (BeforeAfter) görünümünde yakınlaştırma yok.
28 Kasım (2): indirme hariç tüm eksikler yapıldı ve tarayıcıda denendi: Projelerim, render kuyruğu/ilerleme, PDF/DXF içe aktarma, elle kapı/pencere, çok kat, 3D (yükseklik, kapı kanadı, tavan, malzeme, çarpışma, ok tuşu), eğik duvar, arayüz testleri, "Temsili görseldir" etiketi, hata kaydı, yedekleme.

1 Aralık: kenar çubuğuna "Yapay zekâya söyle" komut kutusu eklendi (commands.js) ve tarayıcıda denendi; 3D'ye temsili çatı (buildRoof). Kullanıcı kararı: komutlar için yerel/ücretli dil modeli YOK, kural tabanlı ayrıştırıcı genişletilecek (anlamadığı cümleleri kullanıcı iletir, eşanlamlı eklenir). Yayında API yedeği ayrıca konuşulacak.

1 Aralık: yerel model çalışıyor ve hızlandırıldı. Sorun: UNet+ControlNet fp16 (7,6 GB) 8 GB'a sığmıyor, Windows sistem belleğine taşıyordu (render ~10 dk). Çözüm (`local_model.py`): UNet/ControlNet ağırlıkları fp8 (enable_layerwise_casting, hesap fp16), DPM++ 2M Karras 20 adım, sunucu açılışında arka planda ön yükleme (main.py lifespan). Sonuç: 1024x640 render ~17 sn (0,65 sn/adım), VRAM tepe 4 GB.

1 Aralık (3): eşyaya ölçek (s), 17 yeni eşya, eşya çakışmasız yerleşim; plan ölçeği tahminse Eşya yerleştir panelinde uyarı (eşyalar gerçek ölçüde, "küçük/büyük" görünmesinin asıl nedeni tahmini plan ölçeği).

1 Aralık (4): araştırmadan seçilen 4 özellik + görsel kalite: "Tek tıkla döşe" (OCR ile oda adı + duvara yaslanan eşya), 3D'de "Oda oda render al", malzeme paketi, render üzerinde "Bölge düzenle", 3D "Tur videosu" (çevresinde tur + kapılardan geçen yürüyüş, MediaRecorder → MP4) ve gerçek güneş yönü; 3D'de GTAO, sıva/kumaş/ahşap dokuları, süpürgelik, doğrama, çim, minderli koltuk; render prompt'unda kullanıcı isteği başa alındı (SDXL ~77 sözcük parçası okur).
1 Aralık (5): ışık: yürüyüşte tavan plakası gölge düşürür (güneş yalnızca pencereden), her pencereye dışarıdan gölgeli geniş spot (en çok 12), lambalar gölgeli (ışık duvardan sızmaz), içeride ortam ışığı kısılır; duvar üstü koyu kesit (Yörünge), tavanda gömme spot diskleri; süpürgelik 2 mm (kalın çıkıntı gölge çizgisi yapıyordu). Geliştirmede window.__pv3d = sahne (konsoldan inceleme).
2 Aralık: oda oda render kamerası shots.js roomShot (köşe adayları arasından en çok eşyayı kadraja alan + en derin bakış); kapılar doorMesh (kasa, iki yüzde pervaz, kanat stili, kol, menteşe) ve malzeme paketinde "Kapılar" (beyaz lake/ceviz/klasik panelli/antrasit/cam); Eşya yerleştir'de "Kapı aç" (doors.js cutWall, Ölçü aracıyla ortak; 90 cm + opening_kinds door); dış dünya: three Sky (çıktı ×0,05, yoksa ACES'te beyaz), ufuk sisi, 12× çim, düzensiz ağaç tepeleri; çatı: 256 px kiremit dokusu, mahya/kırma kapakları, oluk + iniş boruları, saçak altı.
2 Aralık (2): gerçek CC0 varlıklar (kullanıcı onayıyla, 83 MB, frontend/public/assets, LISANS.md; scripts/fetch_assets.py): 3 HDRI (gökyüzü + ortam ışığı), 10 PBR doku (Poly Haven + ambientCG), 22 Poly Haven glTF eşya/bitki/çalı. assets.js: assetsReady/isReal (indirilmediyse eski kodla çizilen görünüm), pbrMaterial, loadHdri, loadModel + fitModel; Viewer3D withModel (yer tutucu → gerçek model), kutularda metre ölçekli UV (worldUV). Poly Haven ağaçları çok büyük (64 MB–1 GB) → ağaçlar kodla, meyve/zeytin yerine çalı modeli. three-gpu-pathtracer (Fotoğraf modu) three r187 ile uyumsuz çıktı (cube_uv_reflection_fragment yok, örnek üretmedi, tarayıcıda WebGL'i kilitledi) → kaldırıldı; gerçekçi tek kare için yapay zekâ render'ı.
2 Aralık (3): iç mekân boşlukları: oda zeminleri offsetPolygon ile duvar ortasına kadar genişler (kapı boşluklarında buluşur), dikdörtgen taban plakası kaldırıldı (zeminle 2 mm z-fighting'i ve kayan doku yapıyordu); katman yükseklikleri FLOOR_Y 0,012 / YARD_Y −0,02 / GROUND_Y −0,04. Evin çevresi her zaman (buildSurroundings): parsel çimi, 40 cm duvar + siyah metal korkuluk (InstancedMesh), araç girişi + yaya yolu, kaldırım/bordür/asfalt/şerit, sokak ağacı ve lambası, 6 komşu ev (neighborHouse), parsel kenarında çalılar.
2 Aralık (4): "Özelleştir" sekmesi (Customize.jsx, solda 300 px panel + canlı 3D): çatı türü/rengi, cephe rengi, kat (tek/dubleks/tripleks), asansör, tavan yüksekliği, malzeme + kapı paketi (kenar çubuğundan buraya taşındı), bahçe öğeleri, hazır bahçe, ağaç sayıları; güneş 3D çubuğunda. App'te viewer3d ortak öğe (3D ve Özelleştir).
2 Aralık (5): 360° tur (pano.js capturePano: CubeCamera → eşdikdörtgen 2048×1024, ACES elle; PanoViewer.jsx: yön→UV aynı formül, mor geçiş noktaları diğer odaların yönünde; render meta {pano, tour, room, pos, ppm}; Render sekmesi ve paylaşım sayfasında gezilir) ve toplu yükleme (batch.js processPlan: proje → analiz → OCR → döşe → render, sıralı; Projelerim'de "Toplu yükle", en çok 20). README yeniden yazıldı (docs/screenshots: 3d-cevre, oda-oda-render, panorama-360).
2 Aralık (6): kat kat eşya: dubleks/tripleks üst katlarına state.floor_furniture {1: [...], 2: [...]} (zemin: furniture). App activeFloor + toFloor(patch) (komut ve Tek tıkla döşe seçili kata yazar), Eşya yerleştir'de kat seçici; Viewer3D: Yörünge'de seçili kat kendi yüksekliğinde + diğer katlar tıklanamaz, Tepeden/Yürü'de seçili kat zeminde (plan aynı), tıklama düzlemi kat yüksekliğinde.
2 Aralık (7): kata özel açıklıklar: state.floor_edits {k: {cuts: [{x,y,w,kind}], kinds: [{x,y,kind}]}} (yalnızca 3D; plan/DXF/yapay zekâ kontrolü değişmez). doors.js floorLayout (cutWall artık opening da döner), OPEN_TOOLS (kapı 90 / pencere 120 / cam 240 cm / değiştir), türler door|window|glass|wall; Viewer3D katın düzenini kurar (Yörünge'de her kat kendi, Tepeden/Yürü'de seçili kat), cam duvar = yerden tavana cam + siyah dikmeler; çarpışma kapı dışındaki açıklıkları da duvar sayar. Eski "Kapı aç" (gerçek plan kesme) kaldırıldı; plan düzenleme Ölçü sekmesinde.
2 Aralık (8): "Duvar ve kapı" sekmesi (Structure.jsx): kat seçici (App floorPicker, Eşya yerleştir ile ortak), açıklık araçları (Eşya yerleştir'den taşındı) + genişlik (openWidths, cm) + "Açıklığı kapat"; kapı stili (materials.door, Özelleştir'den taşındı), doğrama rengi state.frame_color (doors.js FRAME_COLORS → buildHouse frameHex), duvar rengi ve tavan yüksekliği (Özelleştir'den taşındı), Ölçü sekmesine geçiş. App editorViewer(type): Eşya yerleştir ve Duvar ve kapı'daki düzenlenebilir 3D.
2 Aralık (9): yürüyüşte üst kata çıkma: Yürü'de de katlar gerçek yükseklikte (stacked = mode !== 'top'), çok katlıda tavan = üst kat döşemesi + en üstte capTop; stairPlan dört duvardan kapı/pencereye denk gelmeyeni seçer; stairMesh açık basamak + çelik taşıyıcı + cam korkuluk, tek kollar ileri çift kollar geri (zikzak); holeRail boşluk korkuluğu; shots.js stairHeight (ayak yüksekliği, footY), kat başına çarpışma collidersByFloor (+ korkuluk çizgileri), asansör kabininde E/Q; yürünen kat onLevel → App activeFloor; üst kat döşemesi zemin kaplamasıyla.
DİKKAT (1 Aralık): bilgisayar, SDXL ikinci bir süreçte de yüklenince kapandı (16 GB RAM + 8 GB VRAM). Modeli asla ikinci süreçte yükleme; GPU denemeleri tek sunucu üzerinden, sırayla.

## Yapılacaklar
1. **Yerel modeli bağla** (28 Kasım: SDXL base hiç inmedi, ControlNet yarım 0,44/2,5 GB; kullanıcı `python local_model.py --download` ile tamamlayacak):
   - PyTorch cu128 (2,75 GB) → `torch.cuda.is_available()` True mu
   - `pip install -r requirements-ai.txt` → `python local_model.py --download` (~9,5 GB, `~/.cache/huggingface`)
   - Sonra: kurulan sürümleri `requirements-ai.txt`'ye sabitle; `local_model.py`'deki diffusers çağrılarını (StableDiffusionXLControlNetPipeline, variant fp16, local_files_only, enable_model_cpu_offload) kurulan sürüme göre doğrula; `.env` → `RENDER_MODEL=local`; ilk render: süre, VRAM (RTX 4060 8 GB), sadakat puanı. Gerekirse `CONTROL_SCALE`/`STEPS` ayarla.
2. Bilinen sınırlar / iyileştirme adayları (kullanıcı istemedikçe başlama):
   - eğik duvar Hough ile (≥%60 örtüşme, 10°–80°); eğri duvar yok · dış cephe kapısı "pencere" sayılabilir (Kapı/pencere aracıyla düzeltilir) · ince balkon duvarı kaçabiliyor
   - çok katta katlar hizalı varsayılır (plan sol üst köşe), diğer katlar yalnızca hayalet duvar · DXF'te pencere çizgileri duvar sayılıp kapanabilir · DWG/ikili DXF desteklenmiyor
   - Docker imajı derlenmedi (model indirmesine bağlı)
   - duvar düzenlenince oda kimliği değişirse ad kaybolabilir (merkeze en yakın odaya taşıma var, %8 eşik)
   - upscale Real-ESRGAN ile çalışıyor (28 Kasım: 1024→4096 px ~3 sn, 2,2 GB VRAM); parça sınırında ince dikiş görülürse ESRGAN_PAD artır
3. **Proje bitince konuş:** yayın şekli → `docs/YAYIN-NOTLARI.md` (web'de canlı: hesap, kota, kuyruk, "temsili görsel" etiketi, KVKK; ya da masaüstü uygulaması). Kullanıcı karar vermeden başlama.
