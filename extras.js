/* NooW extras: welcome screen, auto drive screen, privacy link */
(function () {
  var EN = true
  var T = EN ? {
    s: [
      ['Welcome to NooW', 'Warnings for speed cameras, mobile radar and accidents, live from drivers around you.'],
      ['Report with one tap', 'Tap Radar or Accident when you see one and other drivers are warned at once. When many drivers brake hard at the same spot, NooW detects it by itself.'],
      ['Stay safe on the road', 'Do not touch your phone while driving: the radar screen opens by itself above 20 km/h. Always respect speed limits and the law of the country you drive in.']
    ],
    next: 'Next', start: 'Start', skip: 'Skip', privacy: 'Privacy policy'
  } : {
    s: [
      ['Mirë se erdhe në NooW', 'Paralajmërime për kamera fikse, radarë dhe aksidente, live nga shoferët rreth teje.'],
      ['Raporto me një prekje', 'Shtyp Radar ose Aksident kur e sheh dhe shoferët e tjerë paralajmërohen menjëherë. Kur shumë shoferë frenojnë fort në të njëjtin vend, NooW e zbulon vetë.'],
      ['Kujdes në rrugë', 'Mos e prek telefonin gjatë vozitjes: ekrani i radarit hapet vetë mbi 20 km/h. Respekto gjithmonë kufijtë e shpejtësisë dhe ligjin e vendit ku vozit.']
    ],
    next: 'Vazhdo', start: 'Fillo', skip: 'Kalo', privacy: 'Politika e privatësisë'
  }
  var ICONS = [
    '<img src="/icon.png" alt="" width="96" height="96" style="border-radius:22px">',
    '<svg viewBox="0 0 96 96" width="96" height="96" aria-hidden="true"><circle cx="48" cy="48" r="44" fill="#d8082822" stroke="#d80828" stroke-width="3"/><circle cx="48" cy="48" r="26" fill="none" stroke="#ff9eaf" stroke-width="4"/><circle cx="48" cy="48" r="9" fill="#fff"/><path d="M48 48 L74 30" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>',
    '<svg viewBox="0 0 96 96" width="96" height="96" aria-hidden="true"><path d="M48 8 L86 84 L48 66 L10 84 Z" fill="#d80828" stroke="#d6ecff" stroke-width="4" stroke-linejoin="round"/></svg>'
  ]

  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v) } catch (e) { return null } }

  function welcome() {
    if (store('rk-welcome') === '1' || /[?&]nowelcome/.test(location.search) || document.getElementById('rk-welcome')) return
    store('rk-welcome', '1')
    var i = 0
    var o = document.createElement('div')
    o.id = 'rk-welcome'
    o.setAttribute('role', 'dialog')
    o.setAttribute('aria-modal', 'true')
    o.style.cssText = 'position:fixed;inset:0;z-index:100000;background:#07070a;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px 26px calc(28px + env(safe-area-inset-bottom));text-align:center;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif'
    document.body.appendChild(o)
    function close() { store('rk-welcome', '1'); o.remove() }
    function draw() {
      var s = T.s[i]
      o.innerHTML =
        '<button type="button" data-a="skip" style="position:absolute;top:calc(16px + env(safe-area-inset-top));right:16px;background:none;border:0;color:#9a9aa8;font-size:16px;padding:8px">' + T.skip + '</button>' +
        '<div style="max-width:380px;display:flex;flex-direction:column;align-items:center;gap:18px">' + ICONS[i] +
        '<h1 style="margin:6px 0 0;font-size:26px;line-height:1.2"></h1>' +
        '<p style="margin:0;color:#c9c9d3;font-size:17px;line-height:1.55"></p></div>' +
        '<div style="display:flex;gap:8px;margin:34px 0 22px">' + T.s.map(function (_, k) { return '<span style="width:' + (k === i ? 22 : 8) + 'px;height:8px;border-radius:4px;background:' + (k === i ? '#d80828' : '#33333d') + '"></span>' }).join('') + '</div>' +
        '<button type="button" data-a="next" style="width:100%;max-width:380px;background:#d80828;color:#fff;border:0;border-radius:14px;padding:16px;font-size:18px;font-weight:700">' + (i === T.s.length - 1 ? T.start : T.next) + '</button>' +
        (i === T.s.length - 1 ? '<a href="/privacy/" style="margin-top:16px;color:#ff9eaf;font-size:15px">' + T.privacy + '</a>' : '')
      o.querySelector('h1').textContent = s[0]
      o.querySelector('p').textContent = s[1]
    }
    o.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('[data-a]')
      if (!a) return
      if (a.dataset.a === 'skip') return close()
      if (i < T.s.length - 1) { i++; draw() } else close()
    })
    draw()
  }

  function privacyLink() {
    var main = document.querySelector('main') || document.body
    var p = document.createElement('p')
    p.style.cssText = 'text-align:center;margin:18px 0 28px;font-size:14px'
    p.innerHTML = '<a href="/privacy/" style="color:#ff9eaf">' + T.privacy + '</a> · <a href="#" id="rk-fb-link" style="color:#ff9eaf">Send feedback</a>'
    p.querySelector('#rk-fb-link').onclick = function (e) { e.preventDefault(); openFeedback() }
    main.appendChild(p)
  }

  /* open the radar screen by itself when driving faster than 20 km/h */
  var fast = 0, quietUntil = 0
  try { quietUntil = Number(sessionStorage.getItem('rk-quiet')) || 0 } catch (x) {}
  function onSpeed(pos) {
    try {
      if(window.RK_MOBILITY){window.RK_MOBILITY.fix(pos);return}
      var v = pos && pos.coords && pos.coords.speed
      if (v == null || !isFinite(v)) return
      if (v >= 1.5) lastFast = Date.now()
      if (v < 5.6) { fast = 0; return }
      if (++fast < 2 || Date.now() < quietUntil || !settings().autoDrive) return
      var dm = document.getElementById('drive-mode')
      var btn = document.getElementById('drive-open')
      if (dm && dm.hidden && btn) btn.click()
    } catch (e) {}
  }
  // called on every GPS fix by the map code (works for browser GPS and the native background GPS)
  window.RK_ON_SPEED = onSpeed



  /* ---------- usage stats, feedback and error reports (anonymous) ---------- */
  var CFG = window.RADAR_CONFIG || {}
  var API = String(CFG.supabaseUrl || '').replace(/\/+$/, ''), AKEY = String(CFG.supabaseKey || '')
  var VER = window.RK_APP_VERSION || 'web'
  function platform() { try { var C = window.Capacitor; if (C && C.isNativePlatform && C.isNativePlatform()) return C.getPlatform() } catch (e) {} return 'web' }
  function devId() {
    var d = store('rk-device') || ''
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(d)) {
      try { d = crypto.randomUUID() } catch (e) { d = 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, function () { return (Math.random() * 16 | 0).toString(16) }) }
      store('rk-device', d)
    }
    return d.toLowerCase()
  }
  function call(name, args) {
    if (!API || !AKEY) return Promise.reject(new Error('offline'))
    var h = {apikey: AKEY, 'Content-Type': 'application/json'}
    if (AKEY.indexOf('eyJ') === 0) h.Authorization = 'Bearer ' + AKEY
    return fetch(API + '/rest/v1/rpc/' + name, {method: 'POST', headers: h, body: JSON.stringify(args), cache: 'no-store', keepalive: true})
      .then(function (r) { return r.json().catch(function () { return {} }) })
      .then(function (j) { if (j && j.status && j.status >= 400) throw new Error((j.body && j.body.error) || 'Error'); return j && j.body })
  }
  var lastPing = {}
  function ping(ev, minGap) {
    var now = Date.now()
    if (lastPing[ev] && now - lastPing[ev] < minGap) return
    lastPing[ev] = now
    var tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '' } catch (e) {}
    call('rk_ping', {p_device: devId(), p_platform: platform(), p_ver: VER, p_tz: tz, p_event: ev}).catch(function () { lastPing[ev] = 0 })
  }
  window.RK_PING = ping
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') ping('open', 30 * 60000) })
  function watchDrive() {
    var dm = document.getElementById('drive-mode'); if (!dm || !window.MutationObserver) return
    new MutationObserver(function () { if (!dm.hidden) ping('drive', 20 * 60000) }).observe(dm, {attributes: true, attributeFilter: ['hidden']})
  }
  var errSent = {}, errCount = 0
  function reportError(msg, src) {
    try {
      msg = String(msg || '').slice(0, 500)
      if (!msg || errCount >= 5 || errSent[msg]) return
      if (/ResizeObserver loop|^Script error\.?$|AbortError|aborted|Failed to fetch|Load failed|NetworkError|network error|timed out|TimeoutError/i.test(msg)) return
      errSent[msg] = 1; errCount++
      call('rk_log_error', {p_device: devId(), p_message: msg, p_source: String(src || '').slice(0, 1000), p_platform: platform(), p_ver: VER, p_ua: navigator.userAgent.slice(0, 300)}).catch(function () {})
    } catch (e) {}
  }
  window.addEventListener('error', function (e) {
    if (!e || !e.message) return
    reportError(e.message, (e.filename || '').replace(location.origin, '') + ':' + e.lineno + ':' + e.colno + (e.error && e.error.stack ? '\n' + String(e.error.stack).slice(0, 700) : ''))
  })
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason
    reportError(r && (r.message || r) || 'Unhandled rejection', r && r.stack ? String(r.stack).slice(0, 700) : 'promise')
  })
  window.RK_REPORT_ERROR = reportError

  function openFeedback() {
    var old = document.getElementById('rk-feedback'); if (old) old.remove()
    var st = {kind: 'problem', rating: 0}
    var o = document.createElement('div')
    o.id = 'rk-feedback'
    o.style.cssText = 'position:fixed;inset:0;z-index:100003;background:#000a;display:flex;align-items:flex-end;justify-content:center'
    var chip = function (k, t) { return '<button type="button" data-k="' + k + '" style="flex:1;padding:12px 6px;border-radius:12px;border:1px solid #33333d;background:#1f1f27;color:#fff;font:600 15px system-ui">' + t + '</button>' }
    var field = 'width:100%;box-sizing:border-box;background:#0d0d12;color:#fff;border:1px solid #33333d;border-radius:12px;padding:12px;font:16px system-ui'
    o.innerHTML = '<div style="width:100%;max-width:520px;background:#15151b;color:#fff;border-radius:20px 20px 0 0;padding:20px 18px calc(20px + env(safe-area-inset-bottom));font-family:system-ui;max-height:92vh;overflow:auto">' +
      '<h2 style="margin:0 0 6px;font-size:21px">Send feedback</h2>' +
      '<p style="margin:0 0 14px;color:#9a9aa8;font-size:14px">Tell us what works and what does not. It goes straight to the developer.</p>' +
      '<div style="display:flex;gap:6px">' + chip('problem', 'Problem') + chip('idea', 'Idea') + chip('praise', 'Praise') + '</div>' +
      '<p style="margin:16px 0 6px;color:#c4c4ce">How do you rate NooW?</p><div id="rk-fb-stars" style="display:flex;gap:4px">' +
      [1, 2, 3, 4, 5].map(function (n) { return '<button type="button" data-r="' + n + '" aria-label="' + n + ' stars" style="background:none;border:0;font-size:34px;line-height:1;padding:2px 4px;color:#45454f">★</button>' }).join('') + '</div>' +
      '<textarea id="rk-fb-msg" rows="5" maxlength="2000" placeholder="What happened? Where and when?" style="' + field + ';margin-top:14px;resize:vertical"></textarea>' +
      '<input id="rk-fb-contact" type="email" maxlength="120" placeholder="Your email (optional, only if you want an answer)" style="' + field + ';margin-top:10px">' +
      '<p id="rk-fb-err" style="color:#ff8a80;margin:10px 0 0;min-height:1em;font-size:14px"></p>' +
      '<div style="display:flex;gap:10px;margin-top:10px"><button type="button" data-a="cancel" style="flex:1;padding:14px;border-radius:12px;border:1px solid #33333d;background:#1f1f27;color:#fff;font:600 16px system-ui">Cancel</button>' +
      '<button type="button" data-a="send" style="flex:1;padding:14px;border-radius:12px;border:0;background:#d80828;color:#fff;font:700 16px system-ui">Send</button></div></div>'
    function paint() {
      Array.prototype.forEach.call(o.querySelectorAll('[data-k]'), function (b) { var on = b.dataset.k === st.kind; b.style.background = on ? '#d80828' : '#1f1f27'; b.style.borderColor = on ? '#d80828' : '#33333d' })
      Array.prototype.forEach.call(o.querySelectorAll('[data-r]'), function (b) { b.style.color = Number(b.dataset.r) <= st.rating ? '#ffcc00' : '#45454f' })
    }
    o.addEventListener('click', function (e) {
      if (e.target === o) return o.remove()
      var b = e.target.closest && e.target.closest('button'); if (!b) return
      if (b.dataset.k) { st.kind = b.dataset.k; return paint() }
      if (b.dataset.r) { st.rating = Number(b.dataset.r); return paint() }
      if (b.dataset.a === 'cancel') return o.remove()
      if (b.dataset.a === 'send') {
        var msg = o.querySelector('#rk-fb-msg').value.trim(), err = o.querySelector('#rk-fb-err')
        if (msg.length < 2) { err.textContent = 'Please write a short message.'; return }
        b.disabled = true; b.textContent = 'Sending…'
        call('rk_send_feedback', {p_device: devId(), p_kind: st.kind, p_rating: st.rating || null, p_message: msg,
          p_contact: o.querySelector('#rk-fb-contact').value.trim(), p_platform: platform(), p_ver: VER})
          .then(function () {
            o.firstChild.innerHTML = '<div style="text-align:center;padding:30px 10px"><div style="font-size:44px">✓</div><h2 style="margin:10px 0 6px">Thank you!</h2><p style="color:#c4c4ce;margin:0">Your feedback was sent.</p></div>'
            setTimeout(function () { o.remove() }, 1800)
          })
          .catch(function (x) { b.disabled = false; b.textContent = 'Send'; err.textContent = (x && x.message && x.message !== 'Error' && x.message !== 'offline' && !/fetch|network|load failed/i.test(x.message)) ? x.message : 'No connection. Please try again.' })
      }
    })
    document.body.appendChild(o)
    paint()
  }
  window.RK_OPEN_FEEDBACK = openFeedback

  /* ---------- settings ---------- */
  var DEF = {alertM: 3000, sound: 'voice', autoDrive: true}
  function settings() {
    var o = {}
    try { o = JSON.parse(store('rk-settings') || '{}') || {} } catch (e) {}
    return {alertM: [500, 1000, 2000, 3000].indexOf(o.alertM) >= 0 ? o.alertM : DEF.alertM,
      sound: ['voice', 'tone', 'vibrate', 'off'].indexOf(o.sound) >= 0 ? o.sound : DEF.sound,
      autoDrive: o.autoDrive !== false,autoCar:o.autoCar!==false,autoStop:o.autoStop!==false,
      keepScreen:o.keepScreen!==false,lockscreen:o.lockscreen!==false,autoVideo:o.autoVideo!==false,
      carAddress:typeof o.carAddress==='string'?o.carAddress:''}
  }
  function saveSettings(patch) {
    var c = settings(); for (var k in patch) c[k] = patch[k]
    store('rk-settings', JSON.stringify(c))
    window.RK_MOBILITY?.applySettings()
  }
  window.RK_SAVE_SETTINGS=saveSettings
  window.RK_SET = settings
  var L = EN ? {
    title: 'Settings', dist: 'Warn me from', sound: 'Alerts', voice: 'Voice', tone: 'Sound', vib: 'Vibrate', off: 'Silent',
    auto: 'Open the radar screen by itself above 20 km/h', smart: 'Automatic detection (hard braking, queues)', on: 'On', offw: 'Off',
    test: 'Test alert', close: 'Done', gear: 'Settings'
  } : {
    title: 'Cilësimet', dist: 'Më paralajmëro nga', sound: 'Paralajmërimi', voice: 'Me zë', tone: 'Tingull', vib: 'Dridhje', off: 'Pa zë',
    auto: 'Hape vetë ekranin e radarit mbi 20 km/h', smart: 'Zbulimi automatik (frenime, kolona)', on: 'Po', offw: 'Jo',
    test: 'Provo alarmin', close: 'Gati', gear: 'Cilësimet'
  }
  function seg(name, label, opts, val) {
    return '<div class="noow-setting-options"><p class="noow-setting-label">' + label + '</p><div role="group" aria-label="' + label + '" class="noow-segments">' + opts.map(function (o) {
      var on = o[0] === val
      return '<button type="button" data-set="' + name + '" data-val="' + o[0] + '" aria-pressed="' + on + '">' + o[1] + '</button>'
    }).join('') + '</div></div>'
  }
  function settingSwitch(name, label, enabled) {
    return '<div class="noow-setting-row"><span id="noow-setting-' + name + '" class="noow-setting-label">' + label + '</span>' +
      '<button type="button" class="noow-setting-switch" role="switch" aria-labelledby="noow-setting-' + name + '" aria-checked="' + enabled + '" data-set="' + name + '" data-val="' + (enabled ? '0' : '1') + '"><span class="noow-switch-track" aria-hidden="true"><i></i></span><span class="noow-switch-label" aria-hidden="true">' + (enabled ? L.on : L.offw) + '</span></button></div>'
  }
  function openSettings() {
    var old = document.getElementById('rk-settings'); if (old) old.remove()
    var c = settings()
    var smartBtn = document.getElementById('smart-toggle')
    var smartOn = smartBtn ? smartBtn.getAttribute('aria-pressed') === 'true' : true
    var o = document.createElement('div')
    o.id = 'rk-settings'
    o.setAttribute('role','dialog')
    o.setAttribute('aria-modal','true')
    o.setAttribute('aria-labelledby','noow-settings-title')
    var km = function (m) { return m >= 1000 ? (m / 1000) + ' km' : m + ' m' }
    o.innerHTML = '<section class="noow-settings-sheet"><div class="noow-settings-head"><h2 id="noow-settings-title">' + L.title + '</h2><button type="button" class="noow-settings-done" data-a="close">' + L.close + '</button></div>' +
      '<div class="noow-settings-content">' +
      '<div class="noow-map-diagnostic"><p class="noow-setting-label">Active map</p><p data-map-status class="noow-map-status" role="status"></p>' +
      '<div class="noow-settings-actions"><button type="button" data-a="maptest">Test OpenFreeMap access</button><button type="button" data-a="mapretry">Retry OpenFreeMap</button></div><p data-map-test class="noow-map-status" role="status"></p></div>' +
      seg('alertM', L.dist, [[500, km(500)], [1000, km(1000)], [2000, km(2000)], [3000, km(3000)]], c.alertM) +
      seg('sound', L.sound, [['voice', L.voice], ['tone', L.tone], ['vibrate', L.vib], ['off', L.off]], c.sound) +
      '<div class="noow-setting-list">' +
      settingSwitch('autoDrive', L.auto, c.autoDrive) +
      settingSwitch('autoCar', 'Detect connected car', c.autoCar) +
      '<div class="noow-setting-row"><span class="noow-setting-label">Audio output</span><span class="noow-setting-label" data-noow-audio-status>Automatic</span></div>' +
      '<p class="noow-settings-note">Alerts use your current phone or car audio automatically. No separate pairing or Shortcuts needed for sound.</p>' +
      settingSwitch('autoStop', 'End drive after 3 minutes parked', c.autoStop) +
      settingSwitch('keepScreen', 'Keep screen awake in NooW', c.keepScreen) +
      settingSwitch('lockscreen', 'Lock screen radar alerts', c.lockscreen) +
      settingSwitch('autoVideo', 'Prepare drive video when parked', c.autoVideo) +
      settingSwitch('smart', L.smart, smartOn) + '</div>' +
      '<p class="noow-settings-note">45,794 camera points in the included database; live reports and added cameras update separately. Coverage is not guaranteed for every road.</p>' +
      '<div class="noow-settings-actions"><button type="button" data-a="test">' + L.test + '</button><button type="button" data-a="feedback">Send feedback</button></div>' +
      '<p class="noow-map-status" data-noow-audio-test role="status"></p>' +
      '<p class="noow-settings-footer"><a href="/privacy/">' + T.privacy + '</a> <span>v' + VER + '</span></p></div></section>'
    function close(){
      o.remove()
      var gear=document.getElementById('settings-btn')
      if(gear && gear.focus)gear.focus({preventScroll:true})
    }
    o.addEventListener('keydown',function(e){if(e.key==='Escape'){e.preventDefault();close()}})
    o.addEventListener('click', function (e) {
      if (e.target === o) return close()
      var b = e.target.closest && e.target.closest('button'); if (!b) return
      if (b.dataset.a === 'close') return close()
      if(b.dataset.a==='car'){o.remove();window.RK_MOBILITY?.chooseCar();return}
      if(b.dataset.a==='maptest'){
        var output=o.querySelector('[data-map-test]');b.disabled=true;output.textContent='Testing OpenFreeMap…';
        Promise.resolve(window.NoowMapProvider?.probe()).then(function(result){output.textContent=result||'OpenFreeMap SDK not ready'}).catch(function(){output.textContent='OpenFreeMap test failed'}).finally(function(){b.disabled=false;o.querySelector('[data-map-status]').textContent=window.RK_MAP_STATUS?.()||'Map status unavailable'});return
      }
      if(b.dataset.a==='mapretry'){location.reload();return}
      if(b.dataset.a==='overlay'){window.RK_MOBILITY?.overlay();return}
      if (b.dataset.a === 'feedback') { o.remove(); return openFeedback() }
      if (b.dataset.a === 'test') { var t = document.getElementById('audio-test'); if (t) t.click(); return }
      var k = b.dataset.set, v = b.dataset.val
      if (k === 'alertM') saveSettings({alertM: Number(v)})
      else if (k === 'sound') saveSettings({sound: v})
      else if (['autoDrive','autoCar','autoStop','keepScreen','lockscreen','autoVideo'].indexOf(k)>=0) saveSettings({[k]: v === '1'})
      else if (k === 'smart') {
        if(smartBtn && (smartBtn.getAttribute('aria-pressed') === 'true') !== (v === '1')) smartBtn.click()
      } else return
      // Update only the changed control: scrolling, test results and keyboard focus stay in place.
      if(b.getAttribute('role')==='switch'){
        var enabled=k==='smart'?(smartBtn?smartBtn.getAttribute('aria-pressed')==='true':v==='1'):settings()[k]
        b.setAttribute('aria-checked',String(enabled))
        b.dataset.val=enabled?'0':'1'
        b.querySelector('.noow-switch-label').textContent=enabled?L.on:L.offw
      } else {
        o.querySelectorAll('[data-set="'+k+'"]').forEach(function(button){button.setAttribute('aria-pressed',String(button.dataset.val===v))})
      }
    })
    document.body.appendChild(o)
    o.querySelector('[data-map-status]').textContent=window.RK_MAP_STATUS?.()||'Map status unavailable'
    window.RK_SMART_AUDIO?.status().then(function (r) {
      const target=o.querySelector('[data-noow-audio-status]');
      if(!target)return;
      const names={car:'CarPlay / car',bluetooth:'Bluetooth',phone:'Phone',headphones:'Headphones',system:'Automatic'};
      target.textContent=r?.available?(names[r.route]||'Automatic'):'System audio';
    }).catch(()=>{})
  }
  window.RK_OPEN_SETTINGS = openSettings
  function gearButton() {
    var bar = document.querySelector('header .actions') || document.querySelector('header')
    if (!bar || document.getElementById('rk-gear')) return
    var b = document.createElement('button')
    b.id = 'rk-gear'; b.type = 'button'; b.setAttribute('aria-label', L.gear); b.title = L.gear
    b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" style="display:block"><path fill="currentColor" d="M19.4 13a7.8 7.8 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.6 7.6 0 0 0-1.7-1L15 3h-4l-.4 2.9a7.6 7.6 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.8 7.8 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.6 7.6 0 0 0 1.7 1L11 21h4l.4-2.9a7.6 7.6 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5A3.5 3.5 0 1 1 13 8.5a3.5 3.5 0 0 1 0 7z"/></svg>'
    b.onclick = openSettings
    bar.insertBefore(b, bar.firstChild)
  }

  /* ---------- Albanian voice clips ---------- */
  var clips = null
  if (!EN) {
    fetch('/assets/voice/sq/manifest.json', {cache: 'no-cache'}).then(function (r) { return r.ok ? r.json() : null }).then(function (m) { clips = m }).catch(function () {})
  }
  var voiceEl = null
  function playSeq(names) {
    if (!clips) return false
    var list = names.filter(function (n) { return clips[n] })
    if (!list.length) return false
    voiceEl = voiceEl || new Audio()
    var i = 0
    function next() { if (i >= list.length) return; voiceEl.src = '/assets/voice/sq/' + clips[list[i++]]; voiceEl.play().catch(function () {}) }
    voiceEl.onended = next
    next()
    return true
  }
  function distClip(m, at) { var st = [3000, 2000, 1500, 1000, 500, 300, 100]; if (st.indexOf(at) >= 0) return 'd' + at; for (var i = st.length - 1; i >= 0; i--) if (m <= st[i]) return 'd' + st[i]; return 'd3000' }
  window.RK_SAY = function () {
    var mode = settings().sound
    if (mode !== 'voice') return true
    var a = window.RK_LAST_ALERT
    if (!a || EN) return false
    var kindClip = {radar: 'radar', fixed: 'fixed', suspect: 'suspect', police: 'police', crash: 'crash', closure: 'closure', hazard: 'hazard'}[a.kind] || 'radar'
    return playSeq([kindClip, distClip(a.meters, a.at)])
  }

  /* ---------- "Was the radar still there?" ---------- */
  var watchIds = {}, asked = {}
  try { asked = JSON.parse(sessionStorage.getItem('rk-asked') || '{}') } catch (e) {}
  function dist(a, b) {
    var R = 6371000, toR = Math.PI / 180
    var x = (b.lat - a.lat) * toR, y = (b.lon - a.lon) * toR
    var h = Math.sin(x / 2) * Math.sin(x / 2) + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(y / 2) * Math.sin(y / 2)
    return 2 * R * Math.asin(Math.sqrt(h))
  }
  function askStill(item) {
    asked[item.id] = 1
    try { sessionStorage.setItem('rk-asked', JSON.stringify(asked)) } catch (e) {}
    var old = document.getElementById('rk-still'); if (old) old.remove()
    var Q = EN ? ['Was the radar still there?', 'Yes, it was', "No, it wasn't", 'Thanks!'] : ['A ishte radari ende aty?', 'Po, ishte', 'Jo, s’ishte', 'Faleminderit!']
    var o = document.createElement('div')
    o.id = 'rk-still'
    o.style.cssText = 'position:fixed;left:10px;right:10px;bottom:calc(14px + env(safe-area-inset-bottom));z-index:100001;background:#15151b;color:#fff;border:2px solid #d80828;border-radius:18px;padding:16px;font-family:system-ui;box-shadow:0 10px 30px #000c'
    o.innerHTML = '<div style="font:700 20px system-ui;margin-bottom:12px;text-align:center">' + Q[0] + '</div>' +
      '<div style="display:flex;gap:10px"><button type="button" data-v="yes" style="flex:1;padding:18px 8px;border-radius:14px;border:0;background:#d80828;color:#fff;font:700 18px system-ui">' + Q[1] + '</button>' +
      '<button type="button" data-v="no" style="flex:1;padding:18px 8px;border-radius:14px;border:1px solid #45454f;background:#1f1f27;color:#fff;font:700 18px system-ui">' + Q[2] + '</button></div>' +
      '<div style="height:4px;background:#26262e;border-radius:2px;margin-top:12px;overflow:hidden"><div id="rk-still-bar" style="height:100%;width:100%;background:#d80828;transition:width 15s linear"></div></div>'
    document.body.appendChild(o)
    requestAnimationFrame(function () { var b = document.getElementById('rk-still-bar'); if (b) b.style.width = '0%' })
    var timer = setTimeout(function () { o.remove() }, 15000)
    o.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button[data-v]'); if (!b) return
      clearTimeout(timer)
      try { if (b.dataset.v === 'yes') window.RK_API.confirm(item); else window.RK_API.dismiss(item) } catch (err) {}
      o.innerHTML = '<div style="font:700 20px system-ui;text-align:center;padding:8px">' + Q[3] + '</div>'
      setTimeout(function () { o.remove() }, 1500)
    })
    if (settings().sound === 'voice') playSeq(['still'])
  }
  setInterval(function () {
    try {
      if (!window.RK_API) return
      var st = window.RK_API.state()
      if (!st.current || !st.accurate || !st.reports) return
      st.reports.forEach(function (item) {
        var k = item.kind || 'radar'
        if ((k !== 'radar' && k !== 'suspect') || asked[item.id] || (st.ownReports && st.ownReports.has(item.id))) return
        var d = dist(st.current, item)
        var w = watchIds[item.id]
        if (d < 150) { if (!w) w = watchIds[item.id] = {min: d}; w.min = Math.min(w.min, d) }
        if (w && d > w.min + 80 && d > 90 && d < 300) { delete watchIds[item.id]; askStill(item) }
        if (w && d >= 300) delete watchIds[item.id]
      })
    } catch (e) {}
  }, 1500)


  /* ---------- map diagnostics (all platforms) + 3D resize nudge ---------- */
  function mapBanner(text) {
    if (window.RK_NATIVE_BANNER) return window.RK_NATIVE_BANNER(text)
    var b = document.getElementById('rk-map-banner'); if (b) b.remove()
    b = document.createElement('div'); b.id = 'rk-map-banner'
    b.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(16px + env(safe-area-inset-bottom));z-index:99999;background:#15151b;color:#fff;border:1px solid #d80828;border-radius:14px;padding:12px 40px 12px 14px;font:14px system-ui'
    b.textContent = text
    var x = document.createElement('button'); x.textContent = '✕'; x.style.cssText = 'position:absolute;right:8px;top:8px;background:none;border:0;color:#aaa;font-size:18px'; x.onclick = function () { b.remove() }; b.appendChild(x)
    document.body.appendChild(b)
  }
  window.RK_MAP_BANNER = mapBanner
  if (!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())) {
    var of2 = window.fetch, styleErr = false, tileErr = 0
    window.fetch = function (input) {
      var url = typeof input === 'string' ? input : (input && input.url) || ''
      var pr = of2.apply(this, arguments)
      if (/arcgis\.com/.test(url) && !/basemapstyles-api\.arcgis\.com\/.*\/styles\//.test(url)) pr.then(function (r) {
        if (r.ok || r.status === 404) return
        tileErr++
        if (tileErr === 3 && !styleErr) { styleErr = true; r.clone().text().then(function (t) { mapBanner((EN ? 'Satellite tiles refused ' : 'ArcGIS refuzon hartën satelitore: ') + r.status + ' — ' + t.slice(0, 160)) }).catch(function () { mapBanner('ArcGIS ' + r.status) }) }
      }, function () {})
      if (/basemapstyles-api\.arcgis\.com\/.*\/styles\//.test(url)) pr.then(function (r) {
        if (!r.ok && [401, 403, 498, 499].indexOf(r.status) >= 0 && window.RK_ARC_FAIL) r.clone().text().then(function (t) { var m = ''; try { var j = JSON.parse(t).error; m = j.code + ' ' + j.message + ' ' + (j.details || []).join(' ') } catch (e) { m = t.slice(0, 300) } window.RK_ARC_FAIL(r.status + ' | ' + m + ' | ' + location.origin) }).catch(function () { window.RK_ARC_FAIL(r.status) })
        if (!r.ok && !styleErr) { styleErr = true; r.clone().text().then(function (t) { mapBanner((EN ? 'Map error ' : 'Gabim në hartë ') + r.status + ' — ' + t.slice(0, 120)) }).catch(function () {}) }
      }, function (e) { if (e && (e.name === 'AbortError' || /abort/i.test(e.message || ''))) return; if (!styleErr) { styleErr = true; mapBanner((EN ? 'Map: ' : 'Harta: ') + (e && e.message || 'no connection')) } })
      return pr
    }
  }
  function watch3d() {
    var el = document.getElementById('map3d'); if (!el || !window.MutationObserver) return
    new MutationObserver(function () {
      if (el.hidden) return
      ;[50, 400, 1200].forEach(function (t) { setTimeout(function () { window.dispatchEvent(new Event('resize')) }, t) })
      setTimeout(function () {
        var c = el.querySelector('canvas')
        if (!c) return mapBanner(EN ? '3D map did not start on this device.' : 'Harta 3D nuk u nis në këtë telefon.')
        if (!c.__rkWatch) {
          c.__rkWatch = 1
          c.addEventListener('webglcontextlost', function () { mapBanner(EN ? '3D map: the phone stopped the graphics (memory). Switch back to 2D.' : 'Harta 3D: telefoni e ndali grafikën (memoria). Kthehu te 2D.') })
        }
      }, 1500)
    }).observe(el, {attributes: true, attributeFilter: ['hidden']})
  }


  /* ---------- auto update: new version on Netlify -> reload by itself ---------- */
  var baseVer = null, lastFast = 0, verWarned = false
  function checkVersion() {
    fetch('/version.json?t=' + Date.now(), {cache: 'no-store'}).then(function (r) { return r.ok ? r.json() : null }).then(function (v) {
      if (!v || !v.v) return
      if (baseVer === null) { baseVer = v.v; return }
      if (v.v === baseVer) return
      var dm = document.getElementById('drive-mode')
      var driving = (dm && !dm.hidden) || Date.now() - lastFast < 60000
      if (document.getElementById('rk-welcome') || document.getElementById('rk-settings')) return
      if (!driving) { location.reload(); return }
      if (!verWarned) { verWarned = true; mapBanner(EN ? 'A new version of NooW is ready. It will load when you stop.' : 'Ka version të ri të NooW. Hapet vetë kur ndalesh.') }
    }).catch(function () {})
  }
  setInterval(checkVersion, 120000)
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') checkVersion() })

  function init() {
    welcome()
    privacyLink()
    gearButton()
    watch3d()
    watchDrive()
    ping('open', 0)
    checkVersion()
    var exit = document.getElementById('dm-exit')
    if (exit) exit.addEventListener('click', function () { quietUntil = Date.now() + 10 * 60000; fast = 0; try { sessionStorage.setItem('rk-quiet', String(quietUntil)) } catch (x) {} })
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init)
  else init()
})()
