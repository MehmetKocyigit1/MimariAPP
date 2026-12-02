# Yayın notları (proje bitince karar verilecek)

26 Kasım 2026'da konuşuldu, henüz karar yok.

## Seçenek A: Web'de canlı (sunucu)
Çıkmadan önce kodda yapılacaklar:
1. Kullanıcı hesabı / giriş
2. Kullanıcı başına kota + istek sınırı (yoksa Replicate faturası ya da GPU kilitlenmesi riski)
3. İş kuyruğu (render 30–60 sn; aynı anda çok istek zaman aşımına düşer)
4. "Temsili görseldir, yapay zekâ ile üretilmiştir" etiketi her indirmeye
5. Düşük sadakat puanında uyarı / engel
6. Kullanım koşulları + KVKK aydınlatma sayfaları (metni avukat yazmalı)

Yapay zekâ: başlangıçta Replicate (sunucu yok, görsel başı ~0,05 $); kullanım artınca kiralık GPU + yerel model.
Hukuk: Reklam Kurulu aldatıcı emlak görsellerine ceza veriyor; planlar yurt dışına (Replicate/BFL) giderse KVKK yurt dışı aktarım değerlendirilmeli. BFL girdi/çıktıları kendi modellerini geliştirmek için kullanabiliyor.

## Seçenek B: Masaüstü uygulaması (müşterinin bilgisayarında)
- Windows kurulum dosyası (PyInstaller + pywebview penceresi + Inno Setup), veriler `Belgeler\PlanVizyon`
- Yapay zekâ: isteğe bağlı yerel model indirme (~12 GB, NVIDIA 8 GB+) **ve/veya** müşterinin kendi Replicate anahtarı (kendi anahtarımız uygulamaya gömülmez)
- Lisans anahtarı + güncelleme bildirimi
- Artıları: sunucu/kota/KVKK yükü çok azalır. Eksileri: ekran kartı şartı, kopyalanma riski, Mac ayrıca iş.
- SDXL lisansı dağıtıma izin veriyor; kullanım sözleşmesine lisanstaki kullanım yasakları eklenmeli, lisans metni verilmeli.

## Lisans özeti
- SDXL + ControlNet Canny (OpenRAIL++): ticari ve hizmet olarak kullanım serbest, kullanım yasakları kullanıcıya aktarılmalı.
- FLUX Canny Pro (API): uygulama içinde kullanım serbest; kullanıcı koşulları BFL kullanım politikası kadar sıkı olmalı, içerik süzme gerekli, C2PA bilgisi silinmemeli. Çıktı sahipliği Developer Terms'ten kontrol edilmeli.
