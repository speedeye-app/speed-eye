/* NooW – "My drives"
   1. After every drive: a 20-second video that flies over the satellite map along your route (for TikTok / Instagram / WhatsApp)
   2. NooW Wrapped: your month on the road as a story picture */
(function () {
  'use strict'
  var MIN_KM = 2, END_AFTER_MS = 3 * 60000, FPS = 30, DURATION = 20

  function el(tag, css, text) { var e = document.createElement(tag); if (css) e.style.cssText = css; if (text != null) e.textContent = text; return e }
  function dist(a, b) {
    var R = 6371000, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) * Math.sin(dLon / 2)
    return 2 * R * Math.asin(Math.sqrt(x))
  }
  function load() { try { return JSON.parse(localStorage.getItem('rk-drives') || '[]') } catch (e) { return [] } }
  function save(l) { try { localStorage.setItem('rk-drives', JSON.stringify(l.slice(-60))) } catch (e) { try { localStorage.setItem('rk-drives', JSON.stringify(l.slice(-20))) } catch (x) {} } }

  // ---------------- recording the route ----------------
  var cur = null, still = 0, lastPt = null, lastAlert = 0
  var prevHook = window.RK_FIX
  window.RK_FIX = function (p) {
    try { if (prevHook) prevHook(p) } catch (e) {}
    try { record(p) } catch (e) {}
  }
  function record(p) {
    if (!p || !Number.isFinite(p.lat) || (Number.isFinite(p.acc)&&p.acc>65)) return
    var now = Date.now(), kmh = Number.isFinite(p.speed) ? p.speed * 3.6 : null
    if (!cur) {
      if (window.RK_MOBILITY?.state().active || (!window.RK_MOBILITY && kmh != null && kmh > 20)) { cur = {start: now, end: now, m: 0, pts: [[+p.lat.toFixed(5), +p.lon.toFixed(5)]], cams: {}}; lastPt = {lat: p.lat, lon: p.lon, t: now}; still = 0 }
      return
    }
    var d = dist(lastPt, p), dt = (now - lastPt.t) / 1000
    if (d > 25 && d < Math.max(dt, 1) * 70) {
      cur.m += d
      cur.pts.push([+p.lat.toFixed(5), +p.lon.toFixed(5)])
      lastPt = {lat: p.lat, lon: p.lon, t: now}
    } else if (dt > 30) lastPt.t = now
    var a = window.RK_CURRENT_ALERT || window.RK_LAST_ALERT
    if (a && ['radar','fixed','suspect'].indexOf(a.kind)>=0 && a.ts && a.ts !== lastAlert && a.id != null) { lastAlert = a.ts; cur.cams[a.id] = 1 }
    if (kmh != null && kmh > 5) { still = 0; cur.end = now } else if (!still) still = now
    if (!window.RK_MOBILITY && still && now - still > END_AFTER_MS) finish()
  }
  setInterval(function () { if (!window.RK_MOBILITY && cur && still && Date.now() - still > END_AFTER_MS) finish() }, 30000)

  function simplify(pts, max) {
    if (pts.length <= max) return pts
    var step = pts.length / max, out = []
    for (var i = 0; i < max; i++) out.push(pts[Math.floor(i * step)])
    out.push(pts[pts.length - 1])
    return out
  }
  function finish() {
    var t = cur; cur = null; still = 0
    if (!t || t.m < MIN_KM * 1000) return
    var drive = {id: t.start, start: t.start, end: t.end, km: +(t.m / 1000).toFixed(1), min: Math.max(1, Math.round((t.end - t.start) / 60000)),
      cams: Object.keys(t.cams).length, pts: simplify(t.pts, 700), from: '', to: ''}
    var list = load(); list.push(drive); save(list)
    try{localStorage.setItem('rk-drive-new',String(drive.id))}catch(e){}
    Promise.all([place(drive.pts[0]), place(drive.pts[drive.pts.length - 1])]).then(function (n) {
      var l = load(); for (var i = 0; i < l.length; i++) if (l[i].id === drive.id) { l[i].from = n[0]; l[i].to = n[1]; drive.from = n[0]; drive.to = n[1] }
      save(l)
    }).catch(function () {}).then(function () {
      try { localStorage.setItem('rk-drive-new', String(drive.id)) } catch (e) {}
      if (document.visibilityState === 'visible') offerVideo(drive)
    })
  }
  function place(pt) {
    return fetch('https://photon.komoot.io/reverse?lat=' + pt[0] + '&lon=' + pt[1] + '&limit=1',{signal:AbortSignal.timeout(5000)}).then(function (r) { return r.json() }).then(function (j) {
      var p = j && j.features && j.features[0] && j.features[0].properties || {}
      return p.city || p.town || p.village || p.district || p.county || p.name || ''
    }).catch(function () { return '' })
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return
    var id = null; try { id = localStorage.getItem('rk-drive-new') } catch (e) {}
    if (!id) return
    var d = load().filter(function (x) { return String(x.id) === id })[0]
    if (d) offerVideo(d)
  })
  function offerVideo(d) {
    if(window.RK_SET?.().autoVideo&&window.RK_MOBILITY?.canRenderVideo()&&!document.getElementById('rk-drives')){
      try{localStorage.removeItem('rk-drive-new')}catch(e){}
      openVideo(d)
    }else toast(d)
  }
  function title(d) { return d.from && d.to && d.from !== d.to ? d.from + ' → ' + d.to : d.from || d.to || 'My drive' }

  function toast(d) {
    try { localStorage.removeItem('rk-drive-new') } catch (e) {}
    var old = document.getElementById('rk-drive-toast'); if (old) old.remove()
    var t = el('div', 'position:fixed;left:12px;right:12px;bottom:calc(110px + env(safe-area-inset-bottom));z-index:100001;background:#15151b;border:1px solid #2c2c35;border-radius:16px;padding:12px 14px;display:flex;align-items:center;gap:10px;color:#fff;font:15px system-ui;box-shadow:0 8px 24px #000a')
    t.id = 'rk-drive-toast'
    var tx = el('div', 'flex:1')
    tx.appendChild(el('div', 'font-weight:700', '🎬 Trip saved — create your video'))
    tx.appendChild(el('div', 'color:#9a9aa6;font-size:13px', title(d) + ' · ' + d.km + ' km'))
    var go = el('button', 'padding:10px 14px;border-radius:12px;border:0;background:#d80828;color:#fff;font:700 15px system-ui', 'Make video')
    var x = el('button', 'background:none;border:0;color:#9a9aa6;font-size:20px;padding:4px', '✕')
    go.type = x.type = 'button'
    go.onclick = function () { t.remove(); openVideo(d) }
    x.onclick = function () { t.remove() }
    t.appendChild(tx); t.appendChild(go); t.appendChild(x)
    document.body.appendChild(t)
    setTimeout(function () { if (t.parentNode) t.remove() }, 30000)
  }

  // ---------------- satellite picture of the route ----------------
  function bounds(pts) {
    var s = 90, n = -90, w = 180, e = -180
    pts.forEach(function (p) { s = Math.min(s, p[0]); n = Math.max(n, p[0]); w = Math.min(w, p[1]); e = Math.max(e, p[1]) })
    // a square area, much bigger than the route, so the picture always fills the vertical video
    var cy = (s + n) / 2, cx = (w + e) / 2
    var kx = Math.cos(cy * Math.PI / 180)
    var half = Math.max((n - s) / 2, (e - w) / 2 * kx, 0.004) * 1.9
    return {s: cy - half, n: cy + half, w: cx - half / kx, e: cx + half / kx}
  }
  function mercY(lat) { var r = lat * Math.PI / 180; return Math.log(Math.tan(Math.PI / 4 + r / 2)) }
  // returns {img (canvas), project(lat,lon)->[x,y] in image pixels}
  function mapImage(pts, size) {
    var b = bounds(pts)
    function simpleProject() {
      var x0 = b.w, x1 = b.e, y0 = mercY(b.s), y1 = mercY(b.n)
      var sx = (x1 - x0) * Math.PI / 180, sy = y1 - y0, k = size / Math.max(sx, sy)
      var ox = (size - sx * k) / 2, oy = (size - sy * k) / 2
      return function (lat, lon) { return [ox + (lon - x0) * Math.PI / 180 * k, size - (oy + (mercY(lat) - y0) * k)] }
    }
    function fallback() {
      var c = document.createElement('canvas'); c.width = c.height = size
      var g = c.getContext('2d')
      var gr = g.createRadialGradient(size / 2, size / 2, 50, size / 2, size / 2, size * 0.75); gr.addColorStop(0, '#13243f'); gr.addColorStop(1, '#05070c')
      g.fillStyle = gr; g.fillRect(0, 0, size, size)
      g.strokeStyle = '#ffffff10'; g.lineWidth = 2
      for (var i = 0; i <= size; i += size / 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, size); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(size, i); g.stroke() }
      return {img: c, project: simpleProject(), satellite: false}
    }
    return new Promise(function (resolve) {
      var gl = window.maplibregl, style = window.RK_STYLE && window.RK_STYLE()
      if (!gl || !style || window.RK_BASEMAP === 'lire' || !navigator.onLine) return resolve(fallback())
      var box = el('div', 'position:fixed;left:-20000px;top:0;width:' + size + 'px;height:' + size + 'px;pointer-events:none')
      document.body.appendChild(box)
      var done = false, m
      function finishMap(ok) {
        if (done) return; done = true
        try {
          if (ok) {
            var c = document.createElement('canvas'); c.width = c.height = size
            c.getContext('2d').drawImage(m.getCanvas(), 0, 0, size, size)
            var proj = function (lat, lon) { var p = m.project([lon, lat]); return [p.x, p.y] }
            var cache = pts.map(function (p) { return proj(p[0], p[1]) })
            var fallbackProj = proj
            resolve({img: c, project: fallbackProj, cache: cache, satellite: true})
          } else resolve(fallback())
        } catch (e) { resolve(fallback()) }
        setTimeout(function () { try { m.remove() } catch (e) {} box.remove() }, 50)
      }
      try {
        m = new gl.Map({container: box, style: style, interactive: false, attributionControl: false, preserveDrawingBuffer: true, pixelRatio: 1, fadeDuration: 0})
        m.on('load', function () {
          try {
            (m.getStyle().layers || []).forEach(function (l) {
              if (l.type === 'raster') { m.setPaintProperty(l.id, 'raster-brightness-max', 1); m.setPaintProperty(l.id, 'raster-saturation', 0.1); m.setPaintProperty(l.id, 'raster-contrast', 0.05) }
            })
          } catch (e) {}
          m.fitBounds([[b.w, b.s], [b.e, b.n]], {padding: 20, duration: 0})
          m.once('idle', function () { finishMap(true) })
        })
        m.on('error', function () {})
        setTimeout(function () { finishMap(!!(m && m.loaded && m.loaded())) }, 15000)
      } catch (e) { finishMap(false) }
    })
  }

  // ---------------- the video ----------------
  function fmtMin(min) { return min >= 60 ? Math.floor(min / 60) + ' h ' + (min % 60) + ' min' : min + ' min' }
  function ease(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2 }
  function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath() }

  function makeFrames(d, map) {
    var W = 1080, H = 1920, S = map.img.width
    var P = map.cache || d.pts.map(function (p) { return map.project(p[0], p[1]) })
    // cumulative distance along the picture path
    var cum = [0]
    for (var i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]))
    var total = cum[cum.length - 1] || 1
    function at(f) {
      var target = f * total, i = 1
      while (i < cum.length - 1 && cum[i] < target) i++
      var seg = cum[i] - cum[i - 1] || 1, k = Math.max(0, Math.min(1, (target - cum[i - 1]) / seg))
      return {x: P[i - 1][0] + (P[i][0] - P[i - 1][0]) * k, y: P[i - 1][1] + (P[i][1] - P[i - 1][1]) * k, i: i}
    }
    function heading(f) {
      var a = at(Math.max(0, f - 0.02)), b = at(Math.min(1, f + 0.04))
      return Math.atan2(b.x - a.x, -(b.y - a.y))
    }
    var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9
    P.forEach(function (p) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]) })
    var overview = Math.min(W * 0.82 / Math.max(maxX - minX, 40), H * 0.55 / Math.max(maxY - minY, 40))
    overview = Math.max(Math.min(overview, W / S * 3), (H / 0.92) / S * 1.12)
    var center = {x: (minX + maxX) / 2, y: (minY + maxY) / 2}
    var follow = Math.max(overview * 1.3, Math.min(overview * 2.2, 2.0))
    var smoothRot = 0
    var head = title(d), date = new Date(d.start).toLocaleDateString([], {day: 'numeric', month: 'long', year: 'numeric'})

    return function draw(g, t) {   // t in seconds
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.fillStyle = '#05070c'; g.fillRect(0, 0, W, H)
      var prog, cam, zoom, rot
      if (t < 2) { prog = 0; cam = center; zoom = overview * (1 + 0.05 * t); rot = 0 }
      else if (t < 14) {
        var f = ease((t - 2) / 12); prog = f
        var h = at(f), mix = Math.min(1, (t - 2) / 1.5), out = t > 12.5 ? (t - 12.5) / 1.5 : 0
        mix = mix * (1 - out)
        cam = {x: center.x + (h.x - center.x) * mix, y: center.y + (h.y - center.y) * mix}
        zoom = overview + (follow - overview) * mix
        var target = heading(f)
        var diff = Math.atan2(Math.sin(target - smoothRot), Math.cos(target - smoothRot))
        smoothRot += diff * 0.06
        rot = smoothRot * mix
      } else { prog = 1; cam = center; zoom = overview; rot = 0; smoothRot = 0 }
      // map with a slight tilt
      g.save()
      g.translate(W / 2, H * 0.46)
      g.scale(1, 0.92)
      g.rotate(-rot)
      g.scale(zoom, zoom)
      g.translate(-cam.x, -cam.y)
      g.drawImage(map.img, 0, 0)
      // route
      var upto = prog * total
      g.lineCap = 'round'; g.lineJoin = 'round'
      g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 6 / zoom
      g.beginPath(); g.moveTo(P[0][0], P[0][1]); for (var i = 1; i < P.length; i++) g.lineTo(P[i][0], P[i][1]); g.stroke()
      if (prog > 0) {
        var hp = at(prog)
        g.shadowColor = '#d80828'; g.shadowBlur = 24
        g.strokeStyle = '#d80828'; g.lineWidth = 14 / zoom
        g.beginPath(); g.moveTo(P[0][0], P[0][1])
        for (var j = 1; j < P.length && cum[j] <= upto; j++) g.lineTo(P[j][0], P[j][1])
        g.lineTo(hp.x, hp.y); g.stroke()
        g.shadowBlur = 0
        g.strokeStyle = '#ffffff'; g.lineWidth = 4 / zoom; g.stroke()
        // car arrow
        g.save(); g.translate(hp.x, hp.y); g.rotate(t < 14 ? heading(prog) : 0); g.scale(1 / zoom, 1 / zoom)
        g.fillStyle = '#d80828'; g.strokeStyle = '#fff'; g.lineWidth = 5
        g.beginPath(); g.moveTo(0, -30); g.lineTo(22, 24); g.lineTo(0, 12); g.lineTo(-22, 24); g.closePath(); g.fill(); g.stroke()
        g.restore()
      }
      // start / end dots
      g.fillStyle = '#30d158'; g.beginPath(); g.arc(P[0][0], P[0][1], 12 / zoom, 0, 7); g.fill()
      if (prog >= 1) { g.fillStyle = '#ff453a'; g.beginPath(); g.arc(P[P.length - 1][0], P[P.length - 1][1], 12 / zoom, 0, 7); g.fill() }
      g.restore()
      // darken top and bottom for text
      g.setTransform(1, 0, 0, 1, 0, 0)
      var gt = g.createLinearGradient(0, 0, 0, 420); gt.addColorStop(0, '#000000dd'); gt.addColorStop(1, '#00000000'); g.fillStyle = gt; g.fillRect(0, 0, W, 420)
      var gb = g.createLinearGradient(0, H - 620, 0, H); gb.addColorStop(0, '#00000000'); gb.addColorStop(1, '#000000ee'); g.fillStyle = gb; g.fillRect(0, H - 620, W, 620)
      // title
      g.fillStyle = '#fff'; g.textAlign = 'left'
      g.font = '800 72px system-ui, sans-serif'
      var tt = head; while (g.measureText(tt).width > W - 140 && tt.length > 4) tt = tt.slice(0, -2)
      if (tt !== head) tt += '…'
      g.fillText(tt, 70, 190)
      g.fillStyle = '#c7c7d1'; g.font = '40px system-ui, sans-serif'; g.fillText(date, 70, 250)
      // live counter
      var km = (d.km * Math.min(1, prog)).toFixed(1)
      var showStats = t >= 14
      g.font = '800 120px system-ui, sans-serif'; g.fillStyle = '#fff'
      g.fillText(km + ' km', 70, H - 380)
      if (showStats) {
        var a = Math.min(1, (t - 14) / 0.6)
        g.globalAlpha = a
        var chips = [fmtMin(d.min), Math.round(d.km / Math.max(d.min / 60, 0.02)) + ' km/h avg', d.cams ? '📷 ' + d.cams + (d.cams === 1 ? ' camera' : ' cameras') + ' on the way' : '📷 no cameras on the way']
        var x = 70, y = H - 330
        g.font = '600 40px system-ui, sans-serif'
        chips.forEach(function (c, k) {
          var w = g.measureText(c).width + 56
          if (x + w > W - 60) { x = 70; y += 92 }
          g.fillStyle = '#ffffff22'; roundRect(g, x, y, w, 72, 36); g.fill()
          g.fillStyle = '#fff'; g.fillText(c, x + 28, y + 50)
          x += w + 16
        })
        g.globalAlpha = 1
      }
      // brand
      g.fillStyle = '#d80828'; g.font = '800 44px system-ui, sans-serif'; g.fillText('NooW', 70, H - 70)
      g.fillStyle = '#c7c7d1'; g.font = '32px system-ui, sans-serif'; g.textAlign = 'right'; g.fillText('speed camera alerts', W - 70, H - 72); g.textAlign = 'left'
      // outro
      if (t >= 17.5) {
        var o = Math.min(1, (t - 17.5) / 0.6)
        g.globalAlpha = o * 0.92; g.fillStyle = '#05070c'; g.fillRect(0, 0, W, H); g.globalAlpha = o
        g.textAlign = 'center'
        g.fillStyle = '#d80828'; g.font = '900 120px system-ui, sans-serif'; g.fillText('NooW', W / 2, H / 2 - 40)
        g.fillStyle = '#fff'; g.font = '600 48px system-ui, sans-serif'; g.fillText('Free speed camera alerts', W / 2, H / 2 + 50)
        g.fillStyle = '#c7c7d1'; g.font = '40px system-ui, sans-serif'; g.fillText('Make your own drive video', W / 2, H / 2 + 120)
        g.textAlign = 'left'; g.globalAlpha = 1
      }
    }
  }

  function pickMime() {
    var list = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
    if (!window.MediaRecorder) return null
    for (var i = 0; i < list.length; i++) { try { if (MediaRecorder.isTypeSupported(list[i])) return list[i] } catch (e) {} }
    return ''
  }
  function makeVideo(d, progress) {
    return mapImage(d.pts, 2048).then(function (map) {
      var c = document.createElement('canvas'); c.width = 1080; c.height = 1920
      var g = c.getContext('2d'), draw = makeFrames(d, map)
      var mime = pickMime()
      if (mime === null || !c.captureStream) {      // no video support: share the last frame as a picture
        draw(g, 16)
        return new Promise(function (res) { c.toBlob(function (b) { res({blob: b, ext: 'png', poster: true}) }, 'image/png') })
      }
      return new Promise(function (resolve, reject) {
        var stream = c.captureStream(FPS)
        var rec = new MediaRecorder(stream, mime ? {mimeType: mime, videoBitsPerSecond: 8000000} : {videoBitsPerSecond: 8000000})
        var chunks = []
        rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data) }
        rec.onstop = function () {
          var type = rec.mimeType || mime || 'video/webm'
          resolve({blob: new Blob(chunks, {type: type.split(';')[0]}), ext: /mp4/.test(type) ? 'mp4' : 'webm'})
        }
        rec.onerror = function (e) { reject(e.error || e) }
        var t0 = null
        draw(g, 0)
        rec.start(500)
        function frame(ts) {
          if (document.visibilityState!=='visible'||window.RK_MOBILITY?.state().active){
            try{rec.onstop=null;rec.stop();stream.getTracks().forEach(function(track){track.stop()})}catch(e){}
            reject(new Error('Video interrupted; try again when parked'));return
          }
          if (t0 == null) t0 = ts
          var t = (ts - t0) / 1000
          draw(g, Math.min(t, DURATION))
          if (progress) progress(Math.min(1, t / DURATION))
          if (t < DURATION) requestAnimationFrame(frame)
          else setTimeout(function () { rec.stop() }, 150)
        }
        requestAnimationFrame(frame)
      })
    })
  }

  // ---------------- sharing ----------------
  function blobToBase64(b) { return new Promise(function (res) { var r = new FileReader(); r.onload = function () { res(String(r.result).split(',')[1]) }; r.readAsDataURL(b) }) }
  function shareFile(blob, name, text) {
    var file = null
    try { file = new File([blob], name, {type: blob.type}) } catch (e) {}
    if (file && navigator.canShare && navigator.canShare({files: [file]})) return navigator.share({files: [file], text: text}).catch(function () {})
    var P = window.Capacitor && window.Capacitor.Plugins
    if (P && P.Filesystem && P.Share) {
      return blobToBase64(blob).then(function (b64) { return P.Filesystem.writeFile({path: name, data: b64, directory: 'CACHE'}) })
        .then(function (w) { return P.Share.share({title: 'NooW', text: text, files: [w.uri]}) }).catch(function () {})
    }
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove()
    return Promise.resolve()
  }

  // ---------------- video screen ----------------
  function sheet(id) {
    var old = document.getElementById('rk-drives'); if (old) old.remove()
    var wrap = el('div', 'position:fixed;inset:0;z-index:100003;background:#000d;display:flex;align-items:flex-end;justify-content:center')
    wrap.id = 'rk-drives'
    var s = el('div', 'width:100%;max-width:520px;max-height:92vh;overflow:auto;background:#15151b;border-radius:22px 22px 0 0;padding:20px 18px calc(20px + env(safe-area-inset-bottom));color:#fff;font:15px system-ui')
    wrap.appendChild(s)
    wrap.onclick = function (e) { if (e.target === wrap) wrap.remove() }
    document.body.appendChild(wrap)
    return {wrap: wrap, s: s}
  }
  function btn(text, primary) {
    var b = el('button', 'width:100%;margin-top:10px;padding:14px;border-radius:12px;font:700 16px system-ui;' + (primary ? 'border:0;background:#d80828;color:#fff' : 'border:1px solid #33333d;background:#1f1f27;color:#fff;font-weight:600'), text)
    b.type = 'button'; return b
  }
  function openVideo(d) {
    if(window.RK_MOBILITY?.state().active){alert('Create your drive video when parked safely.');return}
    var o = sheet()
    o.s.appendChild(el('div', 'font:700 21px system-ui', title(d)))
    o.s.appendChild(el('div', 'color:#9a9aa6;margin:2px 0 14px', d.km + ' km · ' + fmtMin(d.min)))
    var box = el('div', 'width:100%;aspect-ratio:9/16;max-height:60vh;background:#05070c;border-radius:16px;overflow:hidden;display:grid;place-items:center;position:relative')
    var label = el('div', 'color:#c7c7d1;text-align:center;padding:20px', 'Creating your video…')
    var bar = el('div', 'position:absolute;left:0;bottom:0;height:6px;width:0;background:#d80828;transition:width .2s')
    box.appendChild(label); box.appendChild(bar)
    o.s.appendChild(box)
    o.s.appendChild(el('div', 'color:#9a9aa6;font-size:13px;margin-top:8px;text-align:center', 'Keep NooW open for 20 seconds while the video is made.'))
    var share = btn('Share video', true); share.disabled = true; share.style.opacity = '.5'
    var close = btn('Close'); close.onclick = function () { o.wrap.remove() }
    o.s.appendChild(share); o.s.appendChild(close)
    makeVideo(d, function (p) { bar.style.width = Math.round(p * 100) + '%'; label.textContent = 'Creating your video… ' + Math.round(p * 100) + '%' }).then(function (r) {
      box.textContent = ''
      var url = URL.createObjectURL(r.blob)
      var media = r.poster ? el('img', 'width:100%;height:100%;object-fit:contain') : el('video', 'width:100%;height:100%;object-fit:contain')
      media.src = url
      if (!r.poster) { media.controls = true; media.playsInline = true; media.muted = true; media.loop = true; media.autoplay = true; try { media.play() } catch (e) {} }
      box.appendChild(media)
      share.disabled = false; share.style.opacity = '1'
      share.textContent = r.poster ? 'Share picture' : 'Share video'
      share.onclick = function () { shareFile(r.blob, 'noow-drive.' + r.ext, title(d) + ' · ' + d.km + ' km · made with NooW ' + location.origin) }
      window.__rkLastVideo = r
    }).catch(function () { label.textContent = 'Video not completed. Open My drives and try again when parked.' })
  }

  // ---------------- Wrapped ----------------
  function monthDrives(y, m) { return load().filter(function (d) { var t = new Date(d.start); return t.getFullYear() === y && t.getMonth() === m }) }
  function wrappedStats(list) {
    var km = 0, min = 0, cams = 0, night = 0, cities = {}, days = [0, 0, 0, 0, 0, 0, 0], longest = null
    list.forEach(function (d) {
      km += d.km; min += d.min; cams += d.cams || 0
      var h = new Date(d.start).getHours(); if (h >= 20 || h < 5) night++
      days[new Date(d.start).getDay()]++
      ;[d.from, d.to].forEach(function (c) { if (c) cities[c] = (cities[c] || 0) + 1 })
      if (!longest || d.km > longest.km) longest = d
    })
    var topCities = Object.keys(cities).sort(function (a, b) { return cities[b] - cities[a] })
    var dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
    var best = days.indexOf(Math.max.apply(null, days))
    return {trips: list.length, km: Math.round(km), hours: Math.round(min / 6) / 10, cams: cams, night: night, cities: topCities, longest: longest, day: list.length ? dayNames[best] : ''}
  }
  function wrappedImage(y, m) {
    var st = wrappedStats(monthDrives(y, m))
    var monthName = new Date(y, m, 1).toLocaleDateString('en', {month: 'long'})
    var W = 1080, H = 1920, c = document.createElement('canvas'); c.width = W; c.height = H
    var g = c.getContext('2d')
    var gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, '#d80828'); gr.addColorStop(0.55, '#5e2bff'); gr.addColorStop(1, '#ff2d55')
    g.fillStyle = gr; g.fillRect(0, 0, W, H)
    g.fillStyle = '#0000003a'; g.fillRect(0, 0, W, H)
    g.fillStyle = '#fff'
    g.font = '800 46px system-ui, sans-serif'; g.fillText('SPEED EYE WRAPPED', 80, 150)
    g.font = '900 120px system-ui, sans-serif'; g.fillText(monthName, 80, 290)
    g.font = '600 48px system-ui, sans-serif'; g.fillStyle = '#ffffffcc'; g.fillText('your month on the road', 80, 360)
    function big(label, value, y0) {
      g.fillStyle = '#ffffffcc'; g.font = '600 42px system-ui, sans-serif'; g.fillText(label, 80, y0)
      g.fillStyle = '#fff'; g.font = '900 110px system-ui, sans-serif'
      var v = String(value); while (g.measureText(v).width > W - 160 && v.length > 4) v = v.slice(0, -2)
      g.fillText(v, 80, y0 + 115)
    }
    big('Kilometres driven', st.km + ' km', 520)
    big('Time on the road', (st.hours >= 1 ? st.hours + ' h' : Math.round(st.hours * 60) + ' min') + ' · ' + st.trips + (st.trips === 1 ? ' drive' : ' drives'), 760)
    big('Top places', st.cities.slice(0, 2).join(' · ') || '—', 1000)
    big('Longest drive', st.longest ? st.longest.km + ' km' : '—', 1240)
    g.fillStyle = '#ffffffcc'; g.font = '600 42px system-ui, sans-serif'
    g.fillText('Favourite day: ' + (st.day || '—') + '   ·   Night drives: ' + st.night, 80, 1500)
    g.fillText('Cameras on the way: ' + st.cams, 80, 1570)
    g.fillStyle = '#fff'; g.font = '800 52px system-ui, sans-serif'; g.fillText('NooW', 80, H - 110)
    g.fillStyle = '#ffffffcc'; g.font = '36px system-ui, sans-serif'; g.textAlign = 'right'; g.fillText('free speed camera alerts', W - 80, H - 112); g.textAlign = 'left'
    return {canvas: c, stats: st, month: monthName}
  }
  function openWrapped(y, m) {
    var o = sheet()
    var w = wrappedImage(y, m)
    o.s.appendChild(el('div', 'font:700 21px system-ui;margin-bottom:12px', 'NooW Wrapped · ' + w.month))
    var img = el('img', 'width:100%;max-height:62vh;object-fit:contain;border-radius:16px;background:#000')
    img.src = w.canvas.toDataURL('image/png')
    o.s.appendChild(img)
    var share = btn('Share', true), close = btn('Close')
    share.onclick = function () { w.canvas.toBlob(function (b) { shareFile(b, 'speed-eye-wrapped.png', 'My ' + w.month + ' on the road: ' + w.stats.km + ' km · NooW ' + location.origin) }, 'image/png') }
    close.onclick = function () { o.wrap.remove() }
    o.s.appendChild(share); o.s.appendChild(close)
  }

  // ---------------- "My drives" ----------------
  function openList() {
    var o = sheet()
    o.s.appendChild(el('div', 'font:700 22px system-ui;margin-bottom:12px', '🎬 My drives'))
    var now = new Date(), y = now.getFullYear(), m = now.getMonth()
    var prevM = m === 0 ? 11 : m - 1, prevY = m === 0 ? y - 1 : y
    var showPrev = monthDrives(prevY, prevM).length > 0
    var wy = showPrev && now.getDate() <= 7 ? prevY : y, wm = showPrev && now.getDate() <= 7 ? prevM : m
    var wcount = monthDrives(wy, wm).length
    var wb = el('button', 'width:100%;text-align:left;border:0;border-radius:16px;padding:16px;margin-bottom:12px;color:#fff;background:linear-gradient(120deg,#d80828,#5e2bff,#ff2d55);font:15px system-ui')
    wb.type = 'button'
    wb.appendChild(el('div', 'font:800 19px system-ui', '✨ Wrapped · ' + new Date(wy, wm, 1).toLocaleDateString('en', {month: 'long'})))
    wb.appendChild(el('div', 'opacity:.9;font-size:13px', wcount ? 'Your month on the road – tap to see and share' : 'Drive this month and your Wrapped appears here'))
    wb.onclick = function () { if (wcount) openWrapped(wy, wm) }
    o.s.appendChild(wb)
    var list = load().slice().reverse()
    if (!list.length) o.s.appendChild(el('div', 'color:#9a9aa6;padding:8px 2px;line-height:1.4', 'After every drive longer than 2 km you can make a video of it here.'))
    list.forEach(function (d) {
      var r = el('button', 'display:flex;width:100%;align-items:center;gap:12px;text-align:left;background:none;border:0;border-bottom:1px solid #26262e;padding:12px 2px;color:#fff;font:15px system-ui')
      r.type = 'button'
      r.appendChild(el('div', 'font-size:24px', '🎬'))
      var t = el('div', 'flex:1')
      t.appendChild(el('div', 'font-weight:600', title(d)))
      t.appendChild(el('div', 'color:#9a9aa6;font-size:13px', new Date(d.start).toLocaleDateString([], {day: 'numeric', month: 'short'}) + ' · ' + d.km + ' km · ' + fmtMin(d.min)))
      r.appendChild(t)
      r.appendChild(el('div', 'color:#d80828', 'Video ›'))
      r.onclick = function () { openVideo(d) }
      o.s.appendChild(r)
    })
    var close = btn('Close'); close.onclick = function () { o.wrap.remove() }
    o.s.appendChild(close)
  }

  // ---------------- "Still there?" for live reports (manual removal) ----------------
  // When you pass a mobile radar or crash that another driver reported, NooW asks once:
  // "Still there?"  Yes = keeps it for the others, No = removes it (1–2 "No" votes close it for everyone).
  // Reports also disappear by themselves after a while (automatic).
  var asked = {}, ask = null
  function nearestReport(p) {
    var api = window.RK_API, st = api && api.state && api.state()
    if (!st || !st.reports) return null
    var own = st.ownReports || new Set(), best = null
    st.reports.forEach(function (r) {
      if (!r || asked[r.id] || (own.has && own.has(r.id)) || (r.expires && r.expires < Date.now())) return
      if (r.kind !== 'radar' && r.kind !== 'crash' && r.kind !== 'police') return
      var d = dist(p, r)
      if (d <= 250 && (!best || d < best.d)) best = {r: r, d: d}
    })
    return best
  }
  function stillThere(p) {
    if (ask) {
      var d = dist(p, ask.r)
      if (d > 450 || Date.now() - ask.at > 40000) hideAsk()
      return
    }
    var n = nearestReport(p)
    if (n) showAsk(n.r)
  }
  function hideAsk() { if (ask && ask.el) ask.el.remove(); ask = null }
  function showAsk(r) {
    asked[r.id] = 1
    var box = el('div', 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom) + 180px);z-index:100002;width:min(92vw,420px);background:#15151bf2;border:1px solid #2c2c35;border-radius:18px;padding:12px;color:#fff;font:15px system-ui;box-shadow:0 8px 24px #000a;pointer-events:auto')
    box.id = 'rk-still'
    box.appendChild(el('div', 'font:700 17px system-ui;margin:2px 4px 10px', r.kind === 'crash' ? '💥 Is the crash still here?' : '🚓 Is the mobile radar still here?'))
    var row = el('div', 'display:flex;gap:8px')
    var yes = el('button', 'flex:1;padding:14px;border-radius:12px;border:0;background:#30d158;color:#000;font:800 17px system-ui', '👍 Yes')
    var no = el('button', 'flex:1;padding:14px;border-radius:12px;border:0;background:#ff453a;color:#fff;font:800 17px system-ui', '✕ Not there')
    yes.type = no.type = 'button'
    yes.onclick = function () { try { window.RK_API.confirm(r) } catch (e) {} done('Thanks! Other drivers keep getting the warning.') }
    no.onclick = function () { try { window.RK_API.dismiss(r) } catch (e) {} done('Thanks! The report is removed.') }
    row.appendChild(yes); row.appendChild(no)
    box.appendChild(row)
    document.body.appendChild(box)
    ask = {r: r, el: box, at: Date.now()}
    function done(t) { hideAsk(); try { window.RK_MAP_BANNER && window.RK_MAP_BANNER(t) } catch (e) {} }
  }
  var prevHook2 = window.RK_FIX
  window.RK_FIX = function (p) {
    try { if (prevHook2) prevHook2(p) } catch (e) {}
    try { if (p && Number.isFinite(p.lat)) stillThere(p) } catch (e) {}
  }
  window.RK_DRIVES = {_ask: function () { return ask && ask.r.id }, list: openList, video: openVideo, wrapped: openWrapped, makeVideo: makeVideo, load: load, endTrip: finish, _cur: function () { return cur }}

  if (window.MutationObserver) new MutationObserver(function () {
    var s = document.getElementById('rk-settings')
    if (!s || s.querySelector('#rk-drives-btn')) return
    var anchor = s.querySelector('[data-a="feedback"]')
    if (!anchor) return
    var b = el('button', 'width:100%;margin:14px 0 0;padding:14px;border-radius:12px;border:1px solid #33333d;background:#1f1f27;color:#fff;font:600 16px system-ui', '🎬 My drives & Wrapped')
    b.id = 'rk-drives-btn'; b.type = 'button'
    b.onclick = function (e) { e.stopPropagation(); var x = document.getElementById('rk-settings'); if (x) x.remove(); openList() }
    anchor.parentNode.insertBefore(b, anchor)
  }).observe(document.documentElement, {childList: true, subtree: true})
})()
