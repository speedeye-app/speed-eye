/* NooW: languages. English is the base; Turkish is chosen by itself on Turkish phones,
   or by hand in Settings → Language. Also builds the spoken alerts (with distance and limit). */
;(function () {
  'use strict'
  var pref = 'auto'
  try { pref = localStorage.getItem('rk-ui-lang') || 'auto' } catch (e) {}
  var sys = ((navigator.languages && navigator.languages[0]) || navigator.language || 'en').toLowerCase()
  var TURKISH_ON = false // Turkish is ready but switched off for now: set to true to bring it back
  var LANG = !TURKISH_ON ? 'en' : pref === 'tr' || pref === 'en' ? pref : (/^tr/.test(sys) ? 'tr' : 'en')
  window.RK_LANG = LANG
  window.RK_LANG_PREF = pref
  if (LANG === 'tr') document.documentElement.lang = 'tr'

  var TR = {
    // map, buttons
    'NooW': 'NooW', 'Live map': 'Canlı harita', 'Location': 'Konum', 'Map': 'Harita', 'Satellite': 'Uydu', 'Night': 'Gece',
    'Screen': 'Ekran', 'Camera': 'Kamera', 'Radar': 'Radar', 'Crash': 'Kaza', 'Search': 'Ara', 'Share': 'Paylaş', 'Settings': 'Ayarlar',
    'Exit': 'Çıkış', 'Close': 'Kapat', 'Stop': 'Durdur', 'km/h': 'km/s', '◎ Re-center': '◎ Ortala', 'Enable sound': 'Sesi aç',
    'Show on map': 'Haritada göster', 'Show route': 'Rotayı göster', 'Start navigation': 'Navigasyonu başlat', 'Stop navigation': 'Navigasyonu durdur',
    'Clear route': 'Rotayı temizle', 'Find an address or place': 'Adres veya yer bul', 'Street and city': 'Sokak ve şehir',
    'Search in OpenStreetMap': 'OpenStreetMap’te ara', 'Live 3D map': 'Canlı 3D harita', 'Map controls': 'Harita kontrolleri',
    'Radar screen': 'Radar ekranı', 'Report a crash': 'Kaza bildir', 'Report a speed camera': 'Radar bildir', 'Report from GPS': 'GPS ile bildir',
    'Switch map view': 'Harita görünümünü değiştir', 'Fixed cameras': 'Sabit kameralar', 'Report type': 'Bildirim türü', 'Filter reports': 'Bildirimleri filtrele',
    'Test alert': 'Uyarıyı dene', 'Road clear': 'Yol açık', 'Keep the screen on. The alarm also sounds.': 'Ekranı açık tutun. Alarm da çalar.',
    'You are here': 'Buradasınız', 'Harta': 'Harita',
    // categories
    'Road closed': 'Yol kapalı', 'Road hazard': 'Yolda tehlike', 'Hazard': 'Tehlike', 'Possible speed trap': 'Olası radar',
    'Possible police check': 'Olası polis kontrolü', 'Possible speed trap (heavy braking)': 'Olası radar (sert fren)',
    'Fixed camera': 'Sabit kamera', 'Fixed camera nearby': 'Yakında sabit kamera', 'Speed camera ahead': 'İleride radar',
    'Speed camera nearby': 'Yakında radar', 'Fixed speed camera ahead': 'İleride sabit hız kamerası', 'Reported speed trap ahead': 'İleride bildirilen radar',
    'Red-light camera nearby': 'Yakında kırmızı ışık kamerası', 'Average speed zone ahead': 'İleride ortalama hız koridoru',
    'SPEED TRAP': 'RADAR', 'FIXED CAMERA': 'SABİT KAMERA', 'POSSIBLE TRAP': 'OLASI RADAR', 'POSSIBLE POLICE': 'OLASI POLİS', 'CAUTION': 'DİKKAT',
    'AVG SPEED ZONE': 'HIZ KORİDORU', 'RED-LIGHT CAMERA': 'KIRMIZI IŞIK KAMERASI', 'CRASH': 'KAZA', 'ROAD CLOSED': 'YOL KAPALI', 'ROAD HAZARD': 'YOLDA TEHLİKE',
    'Average speed zone ended': 'Hız koridoru bitti',
    // GPS and status
    'Waiting for the browser to return your location…': 'Konumunuz bekleniyor…',
    'Allow location for NooW in your phone settings, then refresh the page.': 'Telefon ayarlarından NooW için konum izni verin, sonra sayfayı yenileyin.',
    'Location was unavailable. Tap Location to try again.': 'Konum alınamadı. Tekrar denemek için Konum’a dokunun.',
    'Location is unavailable in this browser.': 'Bu tarayıcıda konum kullanılamıyor.', 'Approximate location': 'Yaklaşık konum',
    'Location found.': 'Konum bulundu.', 'Approximate location. Enable Precise Location to report.': 'Yaklaşık konum. Bildirmek için Tam Konum’u açın.',
    'Report sent.': 'Bildirim gönderildi.', 'Report was not sent.': 'Bildirim gönderilemedi.', 'Report closed for everyone.': 'Bildirim herkes için kapatıldı.',
    'Report server did not respond.': 'Bildirim sunucusu yanıt vermedi.', 'Could not load reports. Retrying.': 'Bildirimler yüklenemedi. Tekrar deneniyor.',
    'Could not close the report. Try again.': 'Bildirim kapatılamadı. Tekrar deneyin.', 'Confirmation was not sent. Try again.': 'Onay gönderilemedi. Tekrar deneyin.',
    'Confirmed': 'Onaylandı', 'Confirm it is still there': 'Hâlâ orada olduğunu onayla', 'No longer there': 'Artık yok',
    'NooW is temporarily paused.': 'NooW geçici olarak durduruldu.', 'NooW is active again.': 'NooW yeniden aktif.', 'The app is paused.': 'Uygulama durduruldu.',
    'Alert test started. Check volume and Bluetooth if you cannot hear it.': 'Uyarı testi başladı. Duyamıyorsanız sesi ve Bluetooth’u kontrol edin.',
    'Your phone did not start audio. Try again in Chrome or Safari.': 'Telefon sesi başlatmadı. Tekrar deneyin.',
    'Audio could not start. Check the phone volume.': 'Ses başlatılamadı. Telefonun ses seviyesini kontrol edin.',
    'Road not identified. You can still report using GPS.': 'Yol tanımlanamadı. Yine de GPS ile bildirebilirsiniz.',
    'Link copied.': 'Bağlantı kopyalandı.', 'The map did not load.': 'Harita yüklenmedi.', 'Map did not load. You can still view the report list.': 'Harita yüklenmedi.',
    'Loading fixed cameras…': 'Sabit kameralar yükleniyor…', 'Zoom in to see fixed cameras.': 'Sabit kameraları görmek için yakınlaştırın.',
    'No fixed cameras mapped in this view.': 'Bu görünümde sabit kamera yok.', 'Fixed camera data is not available for this area yet.': 'Bu bölge için henüz sabit kamera verisi yok.',
    'The fixed camera source did not respond.': 'Sabit kamera kaynağı yanıt vermedi.', 'No active reports right now.': 'Şu anda aktif bildirim yok.',
    'No reports within 5 km.': '5 km içinde bildirim yok.', 'Enable location for nearby reports.': 'Yakındaki bildirimler için konumu açın.',
    'The 3D map is not available on this device.': '3D harita bu cihazda kullanılamıyor.',
    // search and navigation
    'No results. Try adding the city.': 'Sonuç yok. Şehri de ekleyin.', 'Online search did not respond.': 'Arama yanıt vermedi.',
    'Finding a route…': 'Rota hesaplanıyor…', 'Recalculating the route…': 'Rota yeniden hesaplanıyor…',
    'No route was returned. The destination is still marked on the map.': 'Rota bulunamadı. Hedef haritada işaretli.',
    'Enable location and try Show route again.': 'Konumu açın ve tekrar Rotayı göster’e dokunun.', 'Enable GPS to get alerts along your route.': 'Rota boyunca uyarı almak için GPS’i açın.',
    'Waiting for GPS to start navigation.': 'Navigasyon için GPS bekleniyor.', 'You have arrived': 'Vardınız',
    'You are off route. Open Search and choose Show route to recalculate.': 'Rotanın dışındasınız. Yeniden hesaplamak için Ara’yı açın.',
    'The route is shown, but turn instructions are unavailable.': 'Rota gösteriliyor, ancak dönüş talimatları yok.',
    'Turn left': 'Sola dönün', 'Turn right': 'Sağa dönün', 'Bear left': 'Hafif sola', 'Bear right': 'Hafif sağa', 'Sharp left': 'Keskin sola',
    'Sharp right': 'Keskin sağa', 'Continue straight': 'Düz devam edin', 'Make a U-turn': 'U dönüşü yapın', 'Enter the roundabout': 'Döner kavşağa girin',
    'Merge onto the road': 'Yola katılın', 'Destination': 'Varış noktası', 'estimated time': 'tahmini süre',
    '✓ No speed cameras reported on this route': '✓ Bu rotada bildirilen radar yok', '✓ No more speed cameras ahead': '✓ İleride başka radar yok',
    // welcome, settings, feedback, prompts
    'Welcome to NooW': 'NooW’a hoş geldiniz',
    'Warnings for speed cameras, mobile radar and accidents, live from drivers around you.': 'Sabit kamera, mobil radar ve kaza uyarıları — çevrenizdeki sürücülerden canlı.',
    'Report with one tap': 'Tek dokunuşla bildirin',
    'Tap Radar or Accident when you see one and other drivers are warned at once. When many drivers brake hard at the same spot, NooW detects it by itself.':
      'Bir radar veya kaza gördüğünüzde Radar ya da Kaza’ya dokunun; diğer sürücüler hemen uyarılır. Aynı noktada birçok sürücü sert fren yaparsa NooW bunu kendisi algılar.',
    'Stay safe on the road': 'Yolda güvende kalın',
    'Do not touch your phone while driving: the radar screen opens by itself above 20 km/h. Always respect speed limits and the law of the country you drive in.':
      'Sürüş sırasında telefona dokunmayın: radar ekranı 20 km/s üzerinde kendiliğinden açılır. Hız sınırlarına ve bulunduğunuz ülkenin kurallarına her zaman uyun.',
    'Next': 'İleri', 'Start': 'Başla', 'Skip': 'Geç', 'Privacy policy': 'Gizlilik politikası',
    'Warn me from': 'Uyarı mesafesi', 'Alerts': 'Uyarılar', 'Voice': 'Sesli', 'Sound': 'Ses', 'Vibrate': 'Titreşim', 'Silent': 'Sessiz',
    'Open the radar screen by itself above 20 km/h': '20 km/s üzerinde radar ekranını otomatik aç',
    'Automatic detection (hard braking, queues)': 'Otomatik algılama (sert fren, kuyruk)', 'On': 'Açık', 'Off': 'Kapalı', 'Done': 'Tamam',
    'Send feedback or report a problem': 'Geri bildirim gönder veya sorun bildir', 'Send feedback': 'Geri bildirim gönder',
    'Tell us what works and what does not. It goes straight to the developer.': 'Neyin çalıştığını, neyin çalışmadığını yazın. Doğrudan geliştiriciye gider.',
    'Problem': 'Sorun', 'Idea': 'Fikir', 'Praise': 'Övgü', 'How do you rate NooW?': 'NooW’ı nasıl puanlarsınız?',
    'What happened? Where and when?': 'Ne oldu? Nerede ve ne zaman?', 'Your email (optional, only if you want an answer)': 'E-posta (isteğe bağlı, yanıt isterseniz)',
    'Cancel': 'İptal', 'Send': 'Gönder', 'Sending…': 'Gönderiliyor…', 'Thank you!': 'Teşekkürler!', 'Your feedback was sent.': 'Geri bildiriminiz gönderildi.',
    'Please write a short message.': 'Lütfen kısa bir mesaj yazın.', 'No connection. Please try again.': 'Bağlantı yok. Lütfen tekrar deneyin.',
    'Thanks! You have sent enough feedback for today.': 'Teşekkürler! Bugün için yeterince geri bildirim gönderdiniz.', 'Please try again tomorrow.': 'Lütfen yarın tekrar deneyin.',
    'Was the radar still there?': 'Radar hâlâ orada mıydı?', 'Yes, it was': 'Evet, vardı', "No, it wasn't": 'Hayır, yoktu', 'Thanks!': 'Teşekkürler!',
    'A new version of NooW is ready. It will load when you stop.': 'NooW’ın yeni sürümü hazır. Durduğunuzda yüklenecek.',
    '3D map did not start on this device.': '3D harita bu cihazda başlamadı.',
    '3D map: the phone stopped the graphics (memory). Switch back to 2D.': '3D harita: telefon grafikleri durdurdu (bellek). 2D’ye dönün.',
    'Alerts work even with the screen off.': 'Uyarılar ekran kapalıyken de çalışır.', 'NooW is active': 'NooW aktif',
    'Warning you about cameras, even with the screen off': 'Ekran kapalıyken de kameralar için uyarır', 'Caution — radar ahead': 'Dikkat — ileride radar',
    'Radar alerts': 'Radar uyarıları', 'Location permission missing': 'Konum izni yok', 'NooW needs your location.': 'NooW’ın konumunuza ihtiyacı var.',
    'Open settings': 'Ayarları aç', 'Language': 'Dil', 'Automatic': 'Otomatik',
    // server messages
    'The report server is not responding.': 'Bildirim sunucusu yanıt vermiyor.', 'Report was not accepted.': 'Bildirim kabul edilmedi.',
    'Please wait one minute before the next report.': 'Sonraki bildirim için bir dakika bekleyin.',
    'You have reached the report limit for this hour.': 'Bu saat için bildirim sınırına ulaştınız.',
    'Too many reports from this connection. Try again later.': 'Bu bağlantıdan çok fazla bildirim. Daha sonra tekrar deneyin.',
    'A valid position and direction are required.': 'Geçerli bir konum ve yön gerekli.', 'You are too far from this spot.': 'Bu noktaya çok uzaksınız.',
    'This report has expired.': 'Bu bildirimin süresi doldu.', 'Search did not respond.': 'Arama yanıt vermedi.', 'Invalid search.': 'Geçersiz arama.'
  }
  var COUNT = {'fixed camera': 'sabit kamera', 'fixed cameras': 'sabit kamera', 'speed camera': 'radar', 'speed cameras': 'radar',
    'possible speed trap': 'olası radar', 'possible speed traps': 'olası radar', 'possible police check': 'olası polis kontrolü',
    'possible police checks': 'olası polis kontrolü', 'other report': 'diğer bildirim', 'other reports': 'diğer bildirim'}
  var PREFIX = [
    ['Next speed camera in ', 'Sonraki radar: '], ['Next fixed camera in ', 'Sonraki sabit kamera: '], ['Next possible speed trap in ', 'Sonraki olası radar: '],
    ['Road identified · ', 'Yol belirlendi · '], ['Fixed cameras in view: ', 'Görünümdeki sabit kameralar: '],
    ['Satellite map did not load, showing the backup map. Tap the map button to try again. ', 'Uydu haritası yüklenmedi, yedek harita gösteriliyor. '],
    ['Average speed zone started', 'Hız koridoru başladı'], ['Slow down', 'Yavaşlayın']
  ]
  function trDist(d) { return d.replace(/(\d)\.(\d)/g, '$1,$2') }
  function lowerFirst(s) { return s.charAt(0).toLocaleLowerCase('tr') + s.slice(1) }
  function T(s) {
    if (LANG !== 'tr' || typeof s !== 'string') return s
    var k = s.trim()
    if (!k || !/[A-Za-z]/.test(k)) return s
    if (Object.prototype.hasOwnProperty.call(TR, k)) return s.replace(k, TR[k])
    var m
    if ((m = k.match(/^(.+) · (\d{2,3}) km\/h$/))) return T(m[1]) + ' · ' + m[2] + ' km/s'
    if ((m = k.match(/^(.+) · (\d[\d.,]* (?:m|km)) away$/))) return T(m[1]) + ' · ' + trDist(m[2]) + ' ileride'
    if ((m = k.match(/^(.+) · report sent and expires in one hour\.$/))) return T(m[1]) + ' · bildirim gönderildi, bir saat geçerli.'
    if ((m = k.match(/^(.+) · (\d+) confirmations$/))) return m[1] + ' · ' + m[2] + ' onay'
    if ((m = k.match(/^Approximate location \(±(\d+) m\)$/))) return 'Yaklaşık konum (±' + m[1] + ' m)'
    if ((m = k.match(/^⚠ (.+) on this route$/))) return '⚠ Bu rotada ' + m[1].split(' · ').map(T).join(' · ')
    if ((m = k.match(/^(\d+) ([a-z ]+)$/)) && COUNT[m[2]]) return m[1] + ' ' + COUNT[m[2]]
    if ((m = k.match(/^Destination in (\d[\d.,]* (?:m|km))$/))) return 'Varış noktasına ' + trDist(m[1])
    if ((m = k.match(/^(.+) in (\d[\d.,]* (?:m|km))$/)) && TR[m[1]]) return trDist(m[2]) + ' sonra ' + lowerFirst(TR[m[1]])
    if ((m = k.match(/^(\d[\d.,]* (?:m|km)) · (.+)$/))) return trDist(m[1]) + ' · ' + m[2].replace(/ min\b/g, ' dk').replace(/ h\b/g, ' sa')
    if ((m = k.match(/^(\d+) min$/))) return m[1] + ' dk'
    if ((m = k.match(/^\d+\.\d+ km$/))) return trDist(k)
    if ((m = k.match(/^Ø (\d+) km\/h · (.+) left$/))) return 'Ø ' + m[1] + ' km/s · ' + trDist(m[2]) + ' kaldı'
    if ((m = k.match(/^(.+) — (Ø .+)$/))) return T(m[1]) + ' — ' + T(m[2])
    if ((m = k.match(/^(AVG SPEED ZONE|FIXED CAMERA|RED-LIGHT CAMERA) · (\d+)$/))) return TR[m[1]] + ' · ' + m[2]
    if ((m = k.match(/^(.+) · limit (\d+) km\/h$/))) return T(m[1]) + ' · sınır ' + m[2] + ' km/s'
    if ((m = k.match(/^(.+) · average (\d+) km\/h$/))) return T(m[1]) + ' · ortalama ' + m[2] + ' km/s'
    for (var i = 0; i < PREFIX.length; i++) if (k.indexOf(PREFIX[i][0]) === 0) return PREFIX[i][1] + trDist(k.slice(PREFIX[i][0].length))
    return s
  }
  window.RK_T = T

  // ---- translate the page as it changes ----
  if (LANG === 'tr') {
    var ATTRS = ['placeholder', 'aria-label', 'title']
    var SKIP = {SCRIPT: 1, STYLE: 1, TEXTAREA: 1, CODE: 1}
    function fixNode(n) {
      if (n.nodeType === 3) {
        var p = n.parentNode
        if (!p || SKIP[p.nodeName] || (p.closest && p.closest('[data-no-tr]'))) return
        var t = T(n.nodeValue)
        if (t !== n.nodeValue) n.nodeValue = t
        return
      }
      if (n.nodeType !== 1 || SKIP[n.nodeName]) return
      for (var a = 0; a < ATTRS.length; a++) {
        var v = n.getAttribute && n.getAttribute(ATTRS[a])
        if (v) { var tv = T(v); if (tv !== v) n.setAttribute(ATTRS[a], tv) }
      }
      if (n.nodeName === 'INPUT' && (n.type === 'button' || n.type === 'submit') && n.value) n.value = T(n.value)
      for (var c = n.firstChild; c; c = c.nextSibling) fixNode(c)
    }
    var mo = new MutationObserver(function (list) {
      for (var i = 0; i < list.length; i++) {
        var r = list[i]
        if (r.type === 'characterData') fixNode(r.target)
        else if (r.type === 'attributes') fixNode(r.target)
        else for (var j = 0; j < r.addedNodes.length; j++) fixNode(r.addedNodes[j])
      }
    })
    var startTr = function () {
      fixNode(document.body)
      mo.observe(document.body, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS})
      try { document.title = T(document.title) } catch (e) {}
    }
    if (document.body) startTr(); else document.addEventListener('DOMContentLoaded', startTr)
  }

  // ---- spoken alerts with distance (both languages) ----
  function spokenDist(m) {
    if (LANG === 'tr') return m >= 1000 ? String(+(m / 1000).toFixed(1)).replace('.', ',') + ' kilometre' : m + ' metre'
    return m >= 1000 ? (+(m / 1000).toFixed(1)) + (m === 1000 ? ' kilometer' : ' kilometers') : m + ' meters'
  }
  function phrase(a) {
    var d = spokenDist(a.at || Math.round(a.meters / 50) * 50)
    var lim = a.limit ? (LANG === 'tr' ? ', hız sınırı ' + a.limit : ', limit ' + a.limit) : ''
    if (LANG === 'tr') {
      if (a.kind === 'fixed') return d + ' sonra ' + (a.camKind === 'average' ? 'ortalama hız koridoru' : a.camKind === 'redlight' ? 'kırmızı ışık kamerası' : 'sabit hız kamerası') + lim
      if (a.kind === 'suspect') return 'Dikkat, ' + d + ' sonra olası radar'
      if (a.kind === 'police') return 'Dikkat, ' + d + ' sonra olası polis kontrolü'
      if (a.kind === 'crash') return 'Dikkat, ' + d + ' sonra kaza'
      return d + ' sonra radar'
    }
    if (a.kind === 'fixed') return (a.camKind === 'average' ? 'Average speed zone' : a.camKind === 'redlight' ? 'Red-light camera' : 'Fixed speed camera') + ' in ' + d + lim
    if (a.kind === 'suspect') return 'Caution, possible speed trap in ' + d
    if (a.kind === 'police') return 'Caution, possible police check in ' + d
    if (a.kind === 'crash') return 'Caution, accident in ' + d
    return 'Speed camera in ' + d
  }
  function speak(text) {
    try {
      var sp = window.speechSynthesis
      if (!sp || !text) return false
      var tag = LANG === 'tr' ? 'tr' : 'en'
      var voices = sp.getVoices() || []
      var v = voices.filter(function (x) { return (x.lang || '').toLowerCase().indexOf(tag) === 0 })
      var u = new SpeechSynthesisUtterance(text)
      u.lang = LANG === 'tr' ? 'tr-TR' : 'en-US'
      if (v.length) u.voice = v.filter(function (x) { return x.localService }).concat(v)[0]
      u.volume = 1
      u.rate = 1
      sp.speak(u)
      return true
    } catch (e) { return false }
  }
  window.RK_SPEAK = function (text) {
    var mode = window.RK_SET ? window.RK_SET().sound : 'voice'
    if (mode !== 'voice') return false
    return speak(LANG === 'tr' ? T(text) : text)
  }
  window.RK_SAY = function (text) {
    var mode = window.RK_SET ? window.RK_SET().sound : 'voice'
    if (mode !== 'voice') return true
    var a = window.RK_LAST_ALERT
    if (a && a.ts && Date.now() - a.ts < 15000) return speak(phrase(a))
    return speak(LANG === 'tr' ? T(text) : text)
  }

  // ---- Language choice inside Settings ----
  function addLangRow(sheet) {
    if (!TURKISH_ON || !sheet || sheet.querySelector('#rk-lang-row')) return
    var anchor = sheet.querySelector('[data-a="feedback"]')
    if (!anchor) return
    var row = document.createElement('div')
    row.id = 'rk-lang-row'
    row.setAttribute('data-no-tr', '')
    var opts = [['auto', LANG === 'tr' ? 'Otomatik' : 'Automatic'], ['en', 'English'], ['tr', 'Türkçe']]
    row.innerHTML = '<p style="margin:16px 0 8px;color:#c4c4ce">' + (LANG === 'tr' ? 'Dil' : 'Language') + '</p><div style="display:flex;gap:6px">' +
      opts.map(function (o) {
        var on = o[0] === pref
        return '<button type="button" data-lang="' + o[0] + '" style="flex:1;padding:12px 8px;border-radius:12px;border:1px solid ' + (on ? '#0a84ff' : '#33333d') +
          ';background:' + (on ? '#0a84ff' : '#1f1f27') + ';color:#fff;font:600 15px system-ui">' + o[1] + '</button>'
      }).join('') + '</div>'
    row.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-lang]'); if (!b) return
      try { localStorage.setItem('rk-ui-lang', b.getAttribute('data-lang')) } catch (x) {}
      location.reload()
    })
    anchor.parentNode.insertBefore(row, anchor)
  }
  new MutationObserver(function () { addLangRow(document.getElementById('rk-settings')) })
    .observe(document.documentElement, {childList: true, subtree: true})
})();
