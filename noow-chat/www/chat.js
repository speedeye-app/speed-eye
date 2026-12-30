/* NooW Chat: 1-to-1 chat with phone numbers (like WhatsApp), end-to-end encrypted.
   Each phone registers its own number once. People find each other only by typing the exact number.
   Every account has its own ECDH P-256 key pair; the private key never leaves the phone (only inside a
   one-time code to move the account to another phone). Messages are AES-GCM encrypted with the key both
   phones derive from their key pair: the server only stores "e1:..." text it can not read.
   Server: Supabase functions noow_chat_* (NooW-v179-chat.sql). Runs inside the radar app (button at the
   bottom) and alone as the "NooW Chat" icon (/chat/, window.NOOW_CHAT_STANDALONE). */
(function () {
  'use strict'
  var cfg = window.RADAR_CONFIG || {}
  var base = String(cfg.supabaseUrl || '').replace(/\/$/, ''), key = cfg.supabaseKey || ''
  if (!base || !key) return

  // v307: in the NooW Chat app all code is inside the app (checked by Apple), nothing is loaded from the website any more
  var BUNDLED = !!window.NOOW_BUNDLED, SITE = BUNDLED ? 'https://astounding-malabi-c4be78.netlify.app' : location.origin
  // In the app these stay only in the iPhone Keychain (and in memory while it runs). They are in the page's storage
  // only until the Keychain has confirmed that it has them, so an account can never get lost in between.
  var SAFE = {'noow-chat-key': 1, 'noow-chat-secret': 1, 'noow-chat-pin': 1, 'noow-chat-spin': 1}, vault = {}
  var LS = {
    get: function (k) { if (BUNDLED && SAFE[k] && vault[k] != null) return vault[k]; try { return localStorage.getItem(k) } catch (e) { return null } },
    set: function (k, v) { if (BUNDLED && SAFE[k]) vault[k] = String(v); try { localStorage.setItem(k, v) } catch (e) {} },
    del: function (k) { delete vault[k]; try { localStorage.removeItem(k) } catch (e) {} }
  }
  function rnd(n) { var a = new Uint8Array(n); crypto.getRandomValues(a); return Array.from(a, function (b) { return ('0' + b.toString(16)).slice(-2) }).join('') }
  function uuid() { return crypto.randomUUID ? crypto.randomUUID() : rnd(4) + '-' + rnd(2) + '-4' + rnd(2).slice(1) + '-a' + rnd(2).slice(1) + '-' + rnd(6) }
  var kcReady = !BUNDLED      // false: the account is still being read from the Keychain, nothing may be written or sent
  var device = LS.get('noow-chat-device') || uuid(), secret = LS.get('noow-chat-secret') || rnd(24)
  function keepDevice() { LS.set('noow-chat-device', device); LS.set('noow-chat-secret', secret) }
  if (kcReady) keepDevice()
  var me = null
  if (kcReady) try { me = JSON.parse(LS.get('noow-chat-me') || 'null') } catch (e) {}

  function rpc(name, args, noAuth) {
    var headers = {apikey: key, 'Content-Type': 'application/json'}
    if (key.indexOf('eyJ') === 0) headers.Authorization = 'Bearer ' + key
    var body = Object.assign(noAuth ? {} : {p_device: device, p_secret: secret}, args || {})
    return fetch(base + '/rest/v1/rpc/' + name, {method: 'POST', headers: headers, body: JSON.stringify(body), cache: 'no-store', keepalive: name === 'noow_chat_badge_sync'})
      .then(function (r) { return r.json().catch(function () { return null }).then(function (j) {
        if (!r.ok) return {error: r.status === 404 || (j && /PGRST202|does not exist|Could not find the function/i.test(String(j.message || j.code || ''))) ? 'server_missing' : 'offline'}
        if (j && typeof j === 'object' && !Array.isArray(j) && 'status' in j && 'body' in j) return Object.assign({httpStatus: j.status}, j.body)
        return j
      }) })
      .catch(function () { return {error: 'offline'} })
  }
  var ERR = {taken: 'This number is already registered on another phone.', bad_phone: 'Write the number with the country code.',
    no_user: 'This number does not use NooW yet.', blocked: 'You can not write to this person.', slow_down: 'Too many messages. Wait a minute.',
    offensive: 'The message was not sent: offensive words.', offline: 'No connection. Try again.', login: 'Please register again.',
    server_missing: 'Chat is not switched on on the server yet.', bad_body: 'The message is empty or too long.'}
  ERR.no_key = 'Your friend has to open NooW Chat once more (update) before you can write.'
  ERR.no_code = 'The code is wrong or older than 10 minutes.'
  ERR.bad_key = 'Security key problem. Try again.'
  function errText(r) { return (r && ERR[r.error]) || 'Something went wrong. Try again.' }
  var STANDALONE = !!window.NOOW_CHAT_STANDALONE
  var fromApp = false
  try { if (/[?&]from=app/.test(location.search)) sessionStorage.setItem('noow-chat-from-app', '1'); fromApp = sessionStorage.getItem('noow-chat-from-app') === '1' } catch (e) {}

  /* ---------- "put NooW Chat on the home screen" ---------- */
  var installEvt = null
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvt = e; var c = document.getElementById('noow-install'); if (c) c.replaceWith(installCard()) })
  window.addEventListener('appinstalled', function () { LS.set('noow-chat-installed', '1'); var c = document.getElementById('noow-install'); if (c) c.remove() })
  function isInstalled() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true || (STANDALONE && isNative()) }   // inside the NooW Chat app itself
  function isNative() { try { return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) } catch (e) { return false } }
  function isIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) }
  function howTo() {
    var o = document.createElement('div')
    o.style.cssText = 'position:fixed;inset:0;z-index:100010;background:#000d;color:#fff;display:flex;flex-direction:column;justify-content:flex-end;font:17px/1.4 system-ui'
    var ios = isIOS()
    if (!document.getElementById('noow-arrow-kf')) { var k = document.createElement('style'); k.id = 'noow-arrow-kf'; k.textContent = '@keyframes noowArrow{50%{transform:translate(-50%,10px)}}'; document.head.appendChild(k) }
    o.innerHTML = '<div style="background:#151925;border-radius:22px 22px 0 0;padding:22px 20px calc(env(safe-area-inset-bottom) + 90px)">' +
      '<div style="display:flex;align-items:center;gap:12px;margin-bottom:16px"><img src="/chat/icon-192.png?v=186" alt="" style="width:54px;height:54px;border-radius:13px">' +
      '<b style="font:800 20px system-ui">Install NooW Chat</b></div>' +
      (ios
        ? '<div style="margin:10px 0">1️⃣ Tap <b style="font-size:20px">≡</b> or <b>⋯</b> next to the address at the bottom (or <b>⬆ Share</b>)</div><div style="margin:10px 0">2️⃣ Tap <b>Share</b> → <b>Add to Home Screen</b> ➕</div><div style="margin:10px 0">3️⃣ Keep <b>Open as Web App</b> on and tap <b>Add</b></div>'
        : '<div style="margin:10px 0">1️⃣ Tap <b>⋮</b> at the top right</div><div style="margin:10px 0">2️⃣ Tap <b>Install app</b> / <b>Add to Home screen</b></div>') +
      '<button type="button" style="width:100%;margin-top:14px;padding:14px;border:0;border-radius:14px;background:#262b38;color:#fff;font:700 16px system-ui">OK</button></div>' +
      (ios ? '<div style="position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom) + 18px);transform:translateX(-50%);font:900 46px system-ui;animation:noowArrow 1s ease-in-out infinite">⬇</div>' : '')
    o.querySelector('button').onclick = function () { o.remove() }
    o.onclick = function (e) { if (e.target === o) o.remove() }
    document.body.appendChild(o)
  }
  function doInstall() {
    if (cfg.chatAppUrl) { location.href = cfg.chatAppUrl; return }           // TestFlight / App Store / Play Store link of the NooW Chat app
    if (installEvt) { installEvt.prompt(); installEvt = null; return }
    if (isNative()) { window.open(SITE + '/chat/?install=1', '_blank'); return }
    howTo()
  }
  function installCard() {
    var box = document.createElement('div'); box.id = 'noow-install'
    box.style.cssText = 'margin:0 0 14px;padding:12px;border-radius:16px;background:linear-gradient(135deg,#3a0d18,#14070b);border:1px solid #ff2d4655;display:flex;align-items:center;gap:12px'
    var ic = document.createElement('img'); ic.src = '/chat/icon-192.png?v=186'; ic.alt = ''; ic.style.cssText = 'width:46px;height:46px;border-radius:11px;flex:none'
    var b = document.createElement('button'); b.type = 'button'; b.className = 'primary'; b.style.cssText = 'margin:0;flex:1'
    b.textContent = '📲 Install NooW Chat'
    b.onclick = doInstall
    var x = document.createElement('button'); x.type = 'button'; x.textContent = '✕'; x.setAttribute('aria-label', 'Hide')
    x.style.cssText = 'width:30px;height:30px;border-radius:15px;border:0;background:#ffffff1f;color:#fff;flex:none'
    x.onclick = function () { LS.set('noow-chat-install-hide', String(Date.now())); box.remove() }
    box.appendChild(ic); box.appendChild(b); box.appendChild(x)
    return box
  }
  if (/[?&]install=1/.test(location.search)) setTimeout(function () { if (!isInstalled() && !isNative()) howTo() }, 900)
  function maybeInstallCard(container) {
    if (isInstalled() || LS.get('noow-chat-installed') === '1') return
    var hid = +(LS.get('noow-chat-install-hide') || 0)
    if (hid && Date.now() - hid < 3 * 864e5) return
    container.insertBefore(installCard(), container.firstChild)
  }

  /* ---------- end-to-end encryption ---------- */
  var subtle = crypto.subtle, te = new TextEncoder(), td = new TextDecoder()
  function b64(buf) { var a = new Uint8Array(buf), s = ''; for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s) }
  function unb64(t) { var s = atob(t), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a }
  function hex(buf) { return Array.from(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2) }).join('') }
  function normPhone(v) {      // same rule as noow_chat_norm on the server
    var t = String(v || '').replace(/[^0-9+]/g, '')
    if (!/^(\+|00)[1-9]/.test(t)) return null
    var d = t.replace(/^(\+|00)/, '').replace(/\D/g, '')
    return d.length >= 8 && d.length <= 15 ? '+' + d : null
  }
  var keyPair = null   // {priv: CryptoKey, pub: base64 raw}
  function loadKeys() {
    if (keyPair) return Promise.resolve(keyPair)
    var saved = null
    try { saved = JSON.parse(LS.get('noow-chat-key') || 'null') } catch (e) {}
    if (saved && saved.priv && saved.pub)
      return subtle.importKey('jwk', saved.priv, {name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveKey'])
        .then(function (k) { keyPair = {priv: k, pub: saved.pub, jwk: saved.priv}; return keyPair })
    return subtle.generateKey({name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveKey']).then(function (kp) {
      return Promise.all([subtle.exportKey('jwk', kp.privateKey), subtle.exportKey('raw', kp.publicKey)]).then(function (r) {
        keyPair = {priv: kp.privateKey, pub: b64(r[1]), jwk: r[0]}
        LS.set('noow-chat-key', JSON.stringify({priv: r[0], pub: keyPair.pub}))
        return keyPair
      })
    })
  }
  var aesCache = {}
  function aesFor(pub) {
    if (!pub) return Promise.reject(Error('no_key'))
    if (aesCache[pub]) return aesCache[pub]
    aesCache[pub] = loadKeys().then(function (kp) {
      return subtle.importKey('raw', unb64(pub), {name: 'ECDH', namedCurve: 'P-256'}, false, []).then(function (their) {
        return subtle.deriveKey({name: 'ECDH', public: their}, kp.priv, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt'])
      })
    })
    aesCache[pub].catch(function () { delete aesCache[pub] })
    return aesCache[pub]
  }
  function encryptFor(pub, text) {
    return aesFor(pub).then(function (k) {
      var iv = crypto.getRandomValues(new Uint8Array(12))
      return subtle.encrypt({name: 'AES-GCM', iv: iv}, k, te.encode(text)).then(function (ct) { return 'e1:' + b64(iv) + ':' + b64(ct) })
    })
  }
  function decryptFrom(pub, body) {
    body = String(body || '')
    if (body.indexOf('e1:') !== 0) return Promise.resolve('⚠️ Not encrypted: ' + body)      // never shown as a normal message; a plain call offer or location is refused too
    var parts = body.split(':')
    return aesFor(pub).then(function (k) { return subtle.decrypt({name: 'AES-GCM', iv: unb64(parts[1])}, k, unb64(parts[2])) })
      .then(function (pt) { return td.decode(pt) })
      .catch(function () { return '🔒 This message can not be read on this phone' })
  }
  function safetyCode(pubA, pubB) {
    var both = [pubA, pubB].sort().join('|')
    return subtle.digest('SHA-256', te.encode(both)).then(function (h) {
      var d = Array.from(new Uint8Array(h).slice(0, 15), function (b) { return ('00' + b).slice(-3) }).join('')
      return d.replace(/(\d{5})/g, '$1 ').trim()
    })
  }
  function peers() { try { return JSON.parse(LS.get('noow-chat-peers') || '{}') || {} } catch (e) { return {} } }
  // the first key of a person is remembered; another key is not used until you accept it (stops a person in the middle)
  function keyChanged(phone, pub) {
    if (!pub) return false
    var all = peers(), old = all[phone]
    if (!old) { all[phone] = pub; LS.set('noow-chat-peers', JSON.stringify(all)); setTimeout(setupCalls, 50); return false }
    return old !== pub
  }
  function trustKey(phone, pub) {
    var all = peers(); all[phone] = pub; LS.set('noow-chat-peers', JSON.stringify(all)); setTimeout(setupCalls, 50)
    var v = verified(); delete v[phone]; LS.set('noow-chat-verified', JSON.stringify(v))
  }
  function verified() { try { return JSON.parse(LS.get('noow-chat-verified') || '{}') || {} } catch (e) { return {} } }
  function askTrust(phone, label, pub) {
    if (!keyChanged(phone, pub)) return true
    if (!confirm('The security code of ' + (label || phone) + ' changed.\n\nThis happens with a new phone or a new installation. If you are not sure, call the person first.\n\nAccept the new code?')) return false
    trustKey(phone, pub); return true
  }
  // key to send to: null when it changed and was not accepted
  function safePub(phone, quiet) {
    return pubOf(phone).then(function (k) { return k && (quiet ? !keyChanged(phone, k) : askTrust(phone, personName(phone), k)) ? k : null })
  }
  // moving the account to another phone / the NooW Chat icon: one-time code, 10 minutes
  var CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  function newCode() { var a = crypto.getRandomValues(new Uint8Array(16)); return Array.from(a, function (x) { return CODE_ABC[x % CODE_ABC.length] }).join('') }
  function codeKey(code, phone) {
    return subtle.importKey('raw', te.encode(code), 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return subtle.deriveKey({name: 'PBKDF2', salt: te.encode('noow-chat:' + phone), iterations: 150000, hash: 'SHA-256'}, base,
        {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt'])
    })
  }
  function codeId(code, phone) { return subtle.digest('SHA-256', te.encode('noow-link:' + phone + ':' + code)).then(hex) }

  /* ---------- account kept in the iPhone Keychain (stays after the app is deleted and installed again: no new SMS) ---------- */
  var KC = 'noow-chat-account', kcLast = ''
  function kcPlugin() { try { return isNative() && window.Capacitor.Plugins && window.Capacitor.Plugins.SecureStorage || null } catch (e) { return null } }
  function kcSave() {
    var P = kcPlugin(), k = LS.get('noow-chat-key'); if (!P || !me || !k || !kcReady) return
    kcMoveSave(P)
    var d = JSON.stringify({v: 1, device: device, secret: secret, key: k, me: LS.get('noow-chat-me'), pin: LS.get('noow-chat-pin') || '', spin: LS.get('noow-chat-spin') || '', hid: LS.get('noow-chat-secretchats') || '', peers: LS.get('noow-chat-peers') || '', clr: LS.get('noow-chat-cleared') || ''})
    if (d === kcLast) return
    var had = {}; for (var n in SAFE) had[n] = LS.get(n)
    P.internalSetItem({prefixedKey: KC, data: d, sync: false, access: 3}).then(function () {      // this phone only, never iCloud
      kcLast = d
      if (!BUNDLED) return
      return P.internalGetItem({prefixedKey: KC, sync: false}).then(function (r) {      // really there? only then out of the page's storage
        if (!r || r.data !== d) { kcLast = ''; return }
        for (var n in had) { if (had[n] != null && vault[n] === had[n]) try { if (localStorage.getItem(n) === had[n]) localStorage.removeItem(n) } catch (e) {} }
      })
    }).catch(function () {})
  }
  // The new app has its own page storage. The app before it leaves names, favourites, call list and settings in the Keychain, and the new app takes them once.
  var KM = 'noow-chat-move', kmLast = ''
  var MOVE = ['noow-chat-prefs', 'noow-chat-names', 'noow-chat-calllog', 'noow-chat-verified', 'noow-chat-groups', 'noow-chat-stars', 'noow-chat-pins', 'noow-chat-favs', 'noow-chat-archived', 'noow-chat-hidden', 'noow-chat-walls', 'noow-chat-cc', 'noow-chat-last1', 'noow-chat-filter', 'noow-chat-once', 'noow-chat-pubs']
  function kcMoveSave(P) {
    if (BUNDLED) return
    var o = {}; MOVE.forEach(function (n) { var v = LS.get(n); if (v != null && v.length < 60000) o[n] = v })
    var d = JSON.stringify({v: 1, phone: me.phone, ls: o}); if (d === kmLast) return
    P.internalSetItem({prefixedKey: KM, data: d, sync: false, access: 3}).then(function () { kmLast = d }, function () {})
  }
  function kcMoveTake(P) {
    return P.internalGetItem({prefixedKey: KM, sync: false}).then(function (r) {
      var d = JSON.parse((r && r.data) || 'null'); if (!d) return
      if (me && d.phone === me.phone) {
        MOVE.forEach(function (n) { if (LS.get(n) == null && typeof d.ls[n] === 'string') LS.set(n, d.ls[n]) })
        // an own wallpaper photo can not move along: back to the normal wallpaper
        try { var c = JSON.parse(LS.get('noow-chat-prefs') || '{}'); if (c.wall === 'photo') { delete c.wall; LS.set('noow-chat-prefs', JSON.stringify(c)) } } catch (e) {}
        var w = chatWalls(), ch = false; for (var k in w) if (w[k] && w[k].wall === 'photo') { delete w[k]; ch = true } if (ch) LS.set('noow-chat-walls', JSON.stringify(w))
      }
      return P.internalRemoveItem({prefixedKey: KM, sync: false})
    }).catch(function () {})
  }
  // Start of the app: read the account. An unreadable Keychain (phone not unlocked since it was switched on) is NOT "no account":
  // wait and try again, never make a new key and never ask for the number.
  function kcStart() {
    if (!BUNDLED) return kcRestore()
    var P = kcPlugin(), ready = function () { kcReady = true; keepDevice() }
    var local = function () { try { return LS.get('noow-chat-key') && LS.get('noow-chat-secret') ? JSON.parse(LS.get('noow-chat-me') || 'null') : null } catch (e) { return null } }
    if (!P) { me = local(); ready(); return Promise.resolve() }
    return new Promise(function (ok) {
      var tries = 0, sign = null
      var go = function () {
        tries++
        var late = new Promise(function (y, bad) { setTimeout(function () { bad(Error('slow')) }, 4000) })
        Promise.race([late, P.internalGetItem({prefixedKey: KC, sync: false})]).then(function (r) {
          var d = JSON.parse((r && r.data) || 'null'), mine = local()
          if (mine) { me = mine; for (var n in SAFE) { var v = LS.get(n); if (v != null) vault[n] = v } }      // the Keychain had not confirmed the last change yet: the page's copy is newer
          else if (d && d.device && d.secret && d.key && d.me) {
            var acc = JSON.parse(d.me), old = null; try { old = JSON.parse(LS.get('noow-chat-me') || 'null') } catch (e) {}
            device = d.device; secret = d.secret
            vault = {'noow-chat-key': d.key, 'noow-chat-secret': d.secret}
            if (d.pin) vault['noow-chat-pin'] = d.pin; if (d.spin) vault['noow-chat-spin'] = d.spin
            if (old && old.phone === acc.phone) acc = old; else LS.set('noow-chat-me', d.me)
            ;[['noow-chat-secretchats', d.hid], ['noow-chat-peers', d.peers], ['noow-chat-cleared', d.clr]].forEach(function (x) { if (x[1] && LS.get(x[0]) == null) LS.set(x[0], x[1]) })
            LS.set('noow-chat-device', device)
            keyPair = null; aesCache = {}; me = acc
          }
          return kcMoveTake(P)
        }).then(function () {
          if (sign) sign.remove()
          kcReady = true; if (!me) keepDevice(); ok()
        }, function () {
          if (tries === 2) { sign = el('p', null, 'Unlock your iPhone to open NooW Chat…'); sign.style.cssText = 'position:fixed;left:0;right:0;top:45%;text-align:center;color:#9aa0ad;font:16px system-ui'; document.body.appendChild(sign) }
          setTimeout(go, 1000)
        })
      }
      go()
    })
  }
  function kcClear() { var P = kcPlugin(); kcLast = ''; kmLast = ''; if (P) [KC, KM].forEach(function (n) { P.internalRemoveItem({prefixedKey: n, sync: false}).catch(function () {}) }) }
  function kcRestore() {
    var P = kcPlugin(); if (!P || me) return Promise.resolve()
    var wait = new Promise(function (ok) { setTimeout(ok, 2500) })
    return Promise.race([wait, P.internalGetItem({prefixedKey: KC, sync: false}).then(function (r) {
      var d = JSON.parse((r && r.data) || 'null'); if (!d || !d.device || !d.secret || !d.key || !d.me || me) return
      device = d.device; secret = d.secret
      LS.set('noow-chat-device', device); LS.set('noow-chat-secret', secret); LS.set('noow-chat-key', d.key); LS.set('noow-chat-me', d.me)
      if (d.pin) LS.set('noow-chat-pin', d.pin); if (d.spin) LS.set('noow-chat-spin', d.spin); if (d.hid) LS.set('noow-chat-secretchats', d.hid); if (d.peers) LS.set('noow-chat-peers', d.peers); if (d.clr) LS.set('noow-chat-cleared', d.clr)
      keyPair = null; aesCache = {}; me = JSON.parse(d.me)
    })]).catch(function () {})
  }

  /* ---------- styles ---------- */
  var css = document.createElement('style')
  css.textContent =
    '#noow-chat-btn{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom) + 10px);z-index:900;' +
    'width:58px;height:58px;padding:0;border-radius:15px;border:1px solid #ffffff30;background:#000 url(/chat/icon-192.png?v=186) center/cover;' +
    'box-shadow:0 6px 18px #000a}#noow-chat-btn>span:first-child{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}' +
    '#noow-chat-btn .b{position:absolute;top:-6px;right:-6px}' +
    '#noow-chat-btn.pulse{animation:noowChatPulse .5s ease-in-out 4}@keyframes noowChatPulse{50%{transform:translateX(-50%) scale(1.15)}}' +
    '#noow-chat-btn[hidden]{display:none}#noow-chat-btn .b{min-width:18px;height:18px;border-radius:9px;background:#ff2d46;color:#fff;font:800 11px/18px system-ui;text-align:center;padding:0 5px}' +
    '#noow-chat{position:fixed;inset:0;z-index:100003;background:#0f121a;color:#f2f3f7;display:flex;flex-direction:column;font:15px system-ui}' +
    '#noow-chat .hd{display:flex;align-items:center;gap:10px;padding:calc(env(safe-area-inset-top) + 10px) 14px 10px;border-bottom:1px solid #262a36;background:#151925}' +
    '#noow-chat .hd h2{flex:1;margin:0;font:800 18px system-ui;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#noow-chat .hd small{display:block;font:500 12px system-ui;color:#9aa0ad}' +
    '#noow-chat .ic{width:38px;height:38px;border-radius:19px;border:0;background:#262b38;color:#fff;font:700 18px system-ui;flex:none}' +
    '#noow-chat .body{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;padding:12px 14px;background:#0b0d12}' +
    '#noow-chat .row{display:flex;gap:10px;align-items:center;padding:12px 6px;border-bottom:1px solid #1f2330}' +
    '#noow-chat .av{width:42px;height:42px;border-radius:21px;background:#8d0f26;display:grid;place-items:center;font:800 17px system-ui;flex:none}' +
    '#noow-chat .row .t{flex:1;min-width:0}#noow-chat .row b{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '#noow-chat .row span{display:block;color:#9aa0ad;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '#noow-chat .row i{font-style:normal;color:#9aa0ad;font-size:12px}#noow-chat .row .u{background:#ff2d46;color:#fff;border-radius:10px;padding:1px 7px;font:800 12px system-ui}' +
    '#noow-chat .primary{width:100%;padding:14px;border:0;border-radius:14px;background:#d2042d;color:#fff;font:800 16px system-ui;margin-top:12px}' +
    '#noow-chat .ghost{width:100%;padding:12px;border:1px solid #333847;border-radius:14px;background:none;color:#d6d9e0;font:700 14px system-ui;margin-top:10px}' +
    '#noow-chat label{display:block;font:700 13px system-ui;color:#9aa0ad;margin:14px 0 6px}' +
    '#noow-chat input,#noow-chat select{font:16px system-ui;color:#fff;background:#1b2030;border:1px solid #333847;border-radius:12px;padding:12px;box-sizing:border-box}' +
    '#noow-chat .ph{display:flex;gap:8px}#noow-chat .ph select{flex:none;width:112px}#noow-chat .ph input{flex:1;min-width:0}' +
    '#noow-chat p.note{color:#9aa0ad;font-size:13px;line-height:1.4}#noow-chat p.err{color:#ff6b7d;font:700 14px system-ui;min-height:18px}' +
    '#noow-chat .msgs{display:flex;flex-direction:column;gap:6px}' +
    '#noow-chat .m{font-size:var(--fs,15px);max-width:78%;padding:8px 11px;border-radius:16px;background:#232838;align-self:flex-start;white-space:pre-wrap;word-wrap:break-word;line-height:1.3}' +
    '#noow-chat .m.me{align-self:flex-end;background:var(--bub,#a10a28)}#noow-chat .m small{display:block;text-align:right;font-size:10.5px;color:#ffffffa0;margin-top:2px}' +
    '#noow-chat .day{align-self:center;color:#8a90a0;font:700 11px system-ui;margin:8px 0}' +
    '#noow-chat .ft{display:flex;gap:8px;padding:8px 10px calc(env(safe-area-inset-bottom) + 8px);border-top:1px solid #262a36;background:#151925}' +
    '#noow-chat .ft input{flex:1;min-width:0;border-radius:20px;padding:10px 14px}' +
    '#noow-chat .ft .send{width:44px;height:44px;border-radius:22px;border:0;background:#d2042d;color:#fff;font:800 18px system-ui;flex:none}' +
    '#noow-chat .ft .pass{border:0;background:#262b38;color:#fff;border-radius:20px;padding:0 12px;font:700 13px system-ui;flex:none}' +
    '#noow-chat .menu{position:absolute;right:12px;top:calc(env(safe-area-inset-top) + 58px);background:#1d2231;border:1px solid #333847;border-radius:14px;overflow:hidden;z-index:2}' +
    '#noow-chat .menu button{display:block;width:100%;padding:13px 18px;border:0;background:none;color:#fff;font:600 15px system-ui;text-align:left}'
  css.textContent +=
    '#noow-chat .av{overflow:hidden;background-size:cover;background-position:center}' +
    '#noow-chat .sec{font:800 12px system-ui;color:#ff4a5e;letter-spacing:.06em;text-transform:uppercase;margin:22px 4px 6px}' +
    '#noow-chat .set{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 6px;border-bottom:1px solid #1f2330}' +
    '#noow-chat .seg{display:flex;flex-wrap:wrap;gap:6px;padding:8px 2px}#noow-chat .seg button{border:1px solid #333847;background:#1b2030;color:#fff;border-radius:18px;padding:8px 12px;font:700 13px system-ui}' +
    '#noow-chat .seg button[aria-pressed=true]{background:#d2042d;border-color:#ff6b7d}' +
    '#noow-chat .tg{width:50px;height:30px;border-radius:15px;border:0;background:#3a3f4e;position:relative;flex:none}#noow-chat .tg::after{content:"";position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:12px;background:#fff;transition:left .15s}' +
    '#noow-chat .tg[aria-checked=true]{background:#30d158}#noow-chat .tg[aria-checked=true]::after{left:23px}' +
    '#noow-chat .me-av{width:96px;height:96px;border-radius:48px;margin:10px auto;display:grid;place-items:center;font:800 38px system-ui;background:#8d0f26 center/cover}' +
    '#noow-call{position:fixed;inset:0;z-index:100005;background:#06070b;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:space-between;font:15px system-ui}' +
    '#noow-call video.rem{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000}' +
    '#noow-call video.loc{position:absolute;right:14px;top:calc(env(safe-area-inset-top) + 14px);width:104px;height:150px;object-fit:cover;border-radius:14px;border:2px solid #ffffff55;background:#111;z-index:2}' +
    '#noow-call .top{position:relative;z-index:1;text-align:center;margin-top:calc(env(safe-area-inset-top) + 60px);text-shadow:0 1px 6px #000}' +
    '#noow-call .top b{display:block;font:800 26px system-ui}#noow-call .top span{display:block;margin-top:6px;color:#d6d9e0}' +
    '#noow-call [hidden],#noow-chat [hidden]{display:none!important}' +
    '#noow-call .big{width:120px;height:120px;border-radius:60px;margin:26px auto 0;display:grid;place-items:center;font:800 46px system-ui;background:#8d0f26 center/cover}' +
    '#noow-call .bar{position:relative;z-index:1;display:flex;gap:18px;justify-content:center;margin-bottom:calc(env(safe-area-inset-bottom) + 40px)}' +
    '#noow-call .bar button{width:64px;height:64px;border-radius:32px;border:0;background:#ffffff26;color:#fff;font:26px system-ui;backdrop-filter:blur(8px)}' +
    '#noow-call .bar button[aria-pressed=true]{background:#fff;color:#000}#noow-call .bar .end{background:#ff3b30}#noow-call .bar .ok{background:#30d158}'
  document.head.appendChild(css)

  var SV = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
  var ICO = {
    mic: SV + '<rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5M8.5 21.5h7"/></svg>',
    micoff: SV + '<rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5M8.5 21.5h7M3 3l18 18"/></svg>',
    cam: SV + '<rect x="2.5" y="6" width="13" height="12" rx="3"/><path d="M15.5 10.5l6-3.5v10l-6-3.5z"/></svg>',
    camoff: SV + '<rect x="2.5" y="6" width="13" height="12" rx="3"/><path d="M15.5 10.5l6-3.5v10l-6-3.5zM3 3l18 18"/></svg>',
    flip: SV + '<path d="M4 9a8 8 0 0 1 14-3l2 2M20 4v4h-4M20 15a8 8 0 0 1-14 3l-2-2M4 20v-4h4"/></svg>',
    phone: SV + '<path d="M5 3.5h3.5l1.8 4.5-2.3 1.4a11 11 0 0 0 6.6 6.6l1.4-2.3 4.5 1.8V19a2 2 0 0 1-2 2A17 17 0 0 1 3 5.5a2 2 0 0 1 2-2z"/></svg>',
    end: SV + '<path d="M3 14.5c5-4.7 13-4.7 18 0l-2.4 2.6-3.6-1.6v-2.6a12 12 0 0 0-6 0v2.6l-3.6 1.6z" fill="currentColor"/></svg>',
    ok: SV + '<path d="M5 3.5h3.5l1.8 4.5-2.3 1.4a11 11 0 0 0 6.6 6.6l1.4-2.3 4.5 1.8V19a2 2 0 0 1-2 2A17 17 0 0 1 3 5.5a2 2 0 0 1 2-2z" fill="currentColor"/></svg>',
    no: SV + '<path d="M6 6l12 12M18 6L6 18"/></svg>',
    people: SV + '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.6"/><path d="M16 14.2a5 5 0 0 1 5.5 5"/></svg>'
  }
  css.textContent += '#noow-chat .ic svg{width:20px;height:20px;display:block;margin:auto}#noow-call .bar button svg{width:28px;height:28px;display:block;margin:auto}' +
    '#noow-call .bar button{display:flex;align-items:center;justify-content:center}#noow-chat .ic{display:flex;align-items:center;justify-content:center}' +
    '#noow-chat .ic.cl{background:#d2042d1f;color:#ff4d6d}#noow-chat .wallc{display:flex;flex-wrap:wrap;gap:12px;padding:6px 2px 4px}' +
    '#noow-chat .wallc button{width:44px;height:44px;border-radius:22px;border:2px solid #ffffff30;padding:0}#noow-chat .wallc button[aria-pressed=true]{border:3px solid #fff;box-shadow:0 0 0 2px #d2042d}' +
    '#noow-chat .wallc label{width:44px;height:44px;border-radius:22px;border:2px dashed #ffffff60;display:flex;align-items:center;justify-content:center;font-size:20px;position:relative;overflow:hidden;margin:0}' +
    '#noow-chat .wallc input{position:absolute;inset:0;opacity:0;width:100%;height:100%}#noow-chat .wallp button,#noow-chat .wallp label{width:62px;height:96px;border-radius:12px}' +
    '#noow-chat .m small .tk{letter-spacing:-2px;margin-left:3px}#noow-chat .m small .tk.rd{color:#34b7f1;font-weight:700}'
  /* ---------- chat settings (kept on this phone) ---------- */
  var BUB = {red: '#a10a28', blue: '#0a58c9', green: '#0f7a3d', purple: '#6a2bb8', grey: '#3d4354', teal: '#0b6b70', orange: '#a8480b', pink: '#a81e62'}
  var WALL = {dark: '#0f121a', black: '#000', wave: 'radial-gradient(90% 45% at 85% 0%, #7d0a2673 0, #7d0a2600 100%), radial-gradient(120% 55% at 20% 108%, #a3082f 0, #4b0718 38%, #0a080c 78%)',
    night: 'linear-gradient(#0b1630, #070b16)', light: '#e9e4dc'}
  function patt(bg, fg, body) { return 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><g fill="none" stroke="' + fg + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + body + '</g></svg>') + '") 0 0/120px 120px repeat, ' + bg }
  var PAT = {
    p_doodle: patt('#0f121a', '#ffffff14', '<path d="M14 30c6-10 18-10 24 0"/><circle cx="90" cy="22" r="7"/><path d="M60 60l8 8-8 8-8-8z"/><path d="M18 92h20M28 82v20"/><path d="M84 88a10 10 0 1 0 14 0"/><path d="M70 38l6-6 6 6"/>'),
    p_road: patt('#14161c', '#ffd60a1c', '<path d="M60 0v24M60 48v24M60 96v24"/><circle cx="20" cy="60" r="9"/><path d="M14 60h12"/><path d="M95 50l8 14H87z"/>'),
    p_hearts: patt('#2a0b14', '#ff4d6d26', '<path d="M30 40c-6-8-18-2-12 8l12 12 12-12c6-10-6-16-12-8z"/><path d="M90 90c-4-6-13-2-9 6l9 9 9-9c4-8-5-12-9-6z"/>'),
    p_stars: patt('linear-gradient(#0b1630, #05070f)', '#ffffff30', '<path d="M24 16l3 7 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"/><circle cx="84" cy="34" r="1.5"/><circle cx="60" cy="80" r="1.5"/><path d="M96 84l2 5 5 1-4 3 1 5-4-2-4 2 1-5-4-3 5-1z"/><circle cx="20" cy="100" r="1.5"/>'),
    p_leaves: patt('#0d2a20', '#7dffb31f', '<path d="M20 50c0-18 14-30 30-30 0 18-12 30-30 30zM20 50l22-22"/><path d="M78 104c0-14 10-24 24-24 0 14-10 24-24 24zM78 104l18-18"/>'),
    p_waves: patt('#0a1f33', '#5ac8fa24', '<path d="M0 30c15-10 25 10 40 0s25 10 40 0 25 10 40 0"/><path d="M0 70c15-10 25 10 40 0s25 10 40 0 25 10 40 0"/><path d="M0 110c15-10 25 10 40 0s25 10 40 0 25 10 40 0"/>'),
    p_light: patt('#efe9df', '#00000012', '<path d="M14 30c6-10 18-10 24 0"/><circle cx="90" cy="22" r="7"/><path d="M60 60l8 8-8 8-8-8z"/><path d="M18 92h20M28 82v20"/><path d="M84 88a10 10 0 1 0 14 0"/>')
  }
  var IMGW = ['dubai', 'desert', 'mountains', 'beach', 'highway', 'galaxy']
  IMGW.forEach(function (k) { WALL['i_' + k] = 'url(/chat/wall/' + k + '.jpg?v=1) center/cover no-repeat, #000' })
  for (var pk in PAT) WALL[pk] = PAT[pk]
  var WALLC = ['#0f121a', '#000000', '#1b2a4a', '#0d3b2e', '#3a0d1a', '#3b2a14', '#2d1b4e', '#33373f', '#e9e4dc', '#dcefe6', '#dbe6f5', '#f3dce4']
  var FS = {s: '13.5px', m: '15px', l: '17.5px'}
  function prefs() { var o = {}; try { o = JSON.parse(LS.get('noow-chat-prefs') || '{}') || {} } catch (e) {}
    return {bubble: BUB[o.bubble] ? o.bubble : 'red', dim: o.dim >= 0 && o.dim <= 70 ? +o.dim : 15, blur: o.blur >= 0 && o.blur <= 20 ? +o.blur : 0, relay: !!o.relay, cover: o.cover !== false, lockMin: [0, 1, 5, 15].indexOf(o.lockMin) >= 0 ? o.lockMin : 1, wall: WALL[o.wall] || o.wall === 'photo' || /^#[0-9a-f]{6}$/i.test(o.wall || '') ? o.wall : 'wave', size: FS[o.size] ? o.size : 'm',
      enter: o.enter !== false, sound: o.sound !== false, vib: o.vib !== false, ring: RINGS[o.ring] && o.rset ? o.ring : 'iphone', tone: TONES[o.tone] && o.tset ? o.tone : 'iphone', rset: !!o.rset, tset: !!o.tset, badge: o.badge === 'one' || o.badge === 'off' ? o.badge : 'count'} }
  function savePrefs(patch) { var c = prefs(); for (var k in patch) c[k] = patch[k]; LS.set('noow-chat-prefs', JSON.stringify(c)); applyPrefs() }
  // wallpapers: one for all chats, or a different one for a single chat. Photos stay in this phone's own storage (IndexedDB).
  function wdb(mode, fn) {
    return new Promise(function (ok, bad) {
      var q = indexedDB.open('noow-chat-walls', 1)
      q.onupgradeneeded = function () { q.result.createObjectStore('w') }
      q.onerror = function () { bad(q.error) }
      q.onsuccess = function () { var d = q.result, t = d.transaction('w', mode), x = fn(t.objectStore('w'))
        t.oncomplete = function () { d.close(); ok(x && x.result) }; t.onerror = t.onabort = function () { d.close(); bad(t.error) } }
    })
  }
  var wallUrl = {}
  function wallPhoto(id) {
    if (wallUrl[id]) return Promise.resolve(wallUrl[id])
    return wdb('readonly', function (o) { return o.get(id) }).then(function (b) {
      if (b) return wallUrl[id] = URL.createObjectURL(new Blob([b], {type: 'image/jpeg'}))
      return id === 'all' ? LS.get('noow-chat-wallimg') : null
    }).catch(function () { return id === 'all' ? LS.get('noow-chat-wallimg') : null })
  }
  function wallPut(id, buf) {
    return wdb('readwrite', function (o) { return o.put(buf, id) }).then(function () { if (wallUrl[id]) URL.revokeObjectURL(wallUrl[id]); delete wallUrl[id]; if (id === 'all') LS.del('noow-chat-wallimg') })
  }
  function chatWalls() { try { return JSON.parse(LS.get('noow-chat-walls') || '{}') || {} } catch (e) { return {} } }
  function wallFor(key) { var c = prefs(), o = key && chatWalls()[key]; return o ? {wall: o.wall, dim: o.dim || 0, blur: o.blur || 0, id: key} : {wall: c.wall, dim: c.dim, blur: c.blur, id: 'all'} }
  function setWall(key, o) {
    if (!key) { savePrefs(o); return }
    var a = chatWalls(); if (o) a[key] = o; else { delete a[key]; if (wallUrl[key]) URL.revokeObjectURL(wallUrl[key]); delete wallUrl[key]; wdb('readwrite', function (x) { return x.delete(key) }).catch(function () {}) }
    LS.set('noow-chat-walls', JSON.stringify(a))
  }
  function wallLight(w) { return w === 'light' || w === 'p_light' || isLight(w) }
  function paintWall(box, w) {      // box holds .wp (picture) and .wd (dark layer)
    var pic = box.querySelector('.wp'), dim = box.querySelector('.wd'), img = w.wall === 'photo' || /^i_/.test(w.wall)
    var put = function (bg) { pic.style.background = bg }
    if (w.wall === 'photo') { put('#0b0d12'); (w.url ? Promise.resolve(w.url) : wallPhoto(w.id)).then(function (u) { if (u) put('url("' + u + '") center/cover no-repeat, #000') }) }
    else put(WALL[w.wall] || w.wall)
    dim.style.opacity = img ? w.dim / 100 : 0
    pic.style.filter = img && w.blur ? 'blur(' + w.blur + 'px)' : ''; pic.style.inset = img && w.blur ? '-' + w.blur * 2 + 'px' : '0'
  }
  function wallLayer() { var x = el('div', 'wl'); x.appendChild(el('div', 'wp')); x.appendChild(el('div', 'wd')); return x }
  function applyPrefs() {
    var r = document.getElementById('noow-chat'); if (!r) return
    var c = prefs()
    r.style.setProperty('--bub', BUB[c.bubble]); r.style.setProperty('--fs', FS[c.size])
    var key = /^thread:/.test(view || '') ? view.slice(7) : null, old = r.querySelector(':scope > .wl')
    r.classList.toggle('th', !!key); r.classList.toggle('lightwall', !!key && wallLight(wallFor(key).wall))
    var home = !key && r.classList.contains('wa') && !!chatWalls().home      // own picture behind Chats, Calls, Groups, Contacts and You
    r.classList.toggle('hw', home)
    if (!key && !home) { if (old) old.remove(); return }
    if (!old) { old = wallLayer(); r.insertBefore(old, r.firstChild) }
    var w = wallFor(key || 'home'); paintWall(old, w)
    if (home && wallLight(w.wall)) old.querySelector('.wd').style.opacity = .6      // white text must stay readable
  }
  function isLight(h) { if (!/^#[0-9a-f]{6}$/i.test(h || '')) return false; var n = parseInt(h.slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 150
  }
  css.textContent += '#noow-chat .m.del{opacity:.7;font-style:italic}#noow-chat .menu .day{padding:10px 18px 4px;text-align:left}'
  css.textContent += '#noow-chat.lightwall .m:not(.me){background:#fff;color:#111}#noow-chat.lightwall .m:not(.me) small{color:#555}#noow-chat.lightwall .day{color:#555}'
  var actx = null
  // iPhone plays sound only after the person touched the page once: unlock the sound on the first touch
  function unlockAudio() {
    if (call && call.native) return
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)()
      if (actx.state === 'suspended') actx.resume()
      var b = actx.createBuffer(1, 1, 22050), src = actx.createBufferSource(); src.buffer = b; src.connect(actx.destination); src.start(0)
    } catch (e) {}
  }
  ['touchstart', 'pointerdown', 'keydown'].forEach(function (ev) { document.addEventListener(ev, unlockAudio, {passive: true, capture: true}) })
  // ringtones and message tones, made by the phone itself (no files)
  var RINGS = {
    classic: {n: 'Classic', w: 'sine', p: 2500, s: [[880, 0, .2], [660, .25, .2], [880, .5, .2], [660, .75, .2]]},
    marimba: {n: 'Marimba', w: 'triangle', p: 2200, s: [[784, 0, .18], [988, .15, .18], [1175, .3, .18], [988, .45, .18], [784, .6, .18], [1175, .9, .3]]},
    retro: {n: 'Retro phone', w: 'square', p: 2600, s: [[1318, 0, .12], [1175, .13, .12], [740, .26, .22], [831, .5, .22], [1109, .74, .12], [988, .87, .12], [587, 1, .22], [659, 1.24, .22]], v: .25},
    bells: {n: 'Bells', w: 'sine', p: 3000, s: [[1568, 0, .9], [1319, .35, .9], [1175, .7, .9], [784, 1.05, 1.2]]},
    digital: {n: 'Digital', w: 'square', p: 1800, s: [[1400, 0, .07], [1400, .12, .07], [1400, .24, .07], [1400, .5, .07], [1400, .62, .07], [1400, .74, .07]], v: .22},
    soft: {n: 'Soft wave', w: 'sine', p: 3200, s: [[523, 0, .5], [659, .4, .5], [784, .8, .5], [1047, 1.2, .8]], v: .5},
    pulse: {n: 'Pulse', w: 'sawtooth', p: 1600, s: [[440, 0, .35], [440, .5, .35]], v: .18},
    harp: {n: 'Harp', w: 'triangle', p: 2800, s: [[523, 0, .4], [659, .08, .4], [784, .16, .4], [1047, .24, .4], [1319, .32, .5], [1568, .4, .7]]}
  }
  var TONES = {
    pop: {n: 'Pop', w: 'sine', s: [[1046, 0, .09], [1318, .09, .12]]},
    ding: {n: 'Ding', w: 'sine', s: [[1760, 0, .5]]},
    chime: {n: 'Chime', w: 'triangle', s: [[1319, 0, .2], [1760, .12, .35]]},
    drop: {n: 'Water drop', w: 'sine', s: [[1600, 0, .06], [900, .05, .12]]},
    knock: {n: 'Knock', w: 'square', s: [[180, 0, .05], [180, .14, .05]], v: .35},
    bubble: {n: 'Bubble', w: 'sine', s: [[600, 0, .06], [900, .06, .06], [1300, .12, .1]]},
    note: {n: 'Note', w: 'triangle', s: [[988, 0, .12], [1319, .12, .12], [1976, .24, .25]]}
  }
  function playSeq(t0, seq, vol) {
    seq.s.forEach(function (n) {
      var o = actx.createOscillator(), g = actx.createGain(), st = t0 + n[1], ln = n[2] || .2
      o.frequency.value = n[0]; o.type = seq.w || 'sine'; g.gain.setValueAtTime(.0001, st); g.gain.exponentialRampToValueAtTime(vol * (seq.v || 1), st + .015)
      g.gain.exponentialRampToValueAtTime(.0001, st + ln); o.connect(g); g.connect(actx.destination); o.start(st); o.stop(st + ln + .02)
    })
  }
  function callSession(on) { try { if (navigator.audioSession) navigator.audioSession.type = on ? 'play-and-record' : 'auto' } catch (e) {} }
  function audioAuto() { try { if (navigator.audioSession && navigator.audioSession.type === 'playback') navigator.audioSession.type = 'auto' } catch (e) {} }
  function ringPeriod() { var r = RINGS[prefs().ring] || RINGS.classic; return r.p }
  function beep(kind, preview) {
    if (call && call.native) return
    // ring also when the phone is on silent (iOS 17+). Never switch to 'ambient': in the radar app that would mute the radar alerts
    try { if (navigator.audioSession && kind === 'ring') navigator.audioSession.type = 'playback' } catch (e) {}
    try { if (actx && actx.state === 'suspended') actx.resume() } catch (e) {}
    var c = prefs()
    if (c.vib && !preview) { try { navigator.vibrate && navigator.vibrate(kind === 'ring' ? [400, 200, 400] : 90) } catch (e) {} }
    if (!c.sound && kind !== 'ring' && !preview) return
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)()
      var seq = kind === 'ring' ? (RINGS[preview || c.ring] || RINGS.classic) : (TONES[preview || c.tone] || TONES.pop)
      playSeq(actx.currentTime + .02, seq, kind === 'ring' ? .7 : .3)
    } catch (e) {}
  }
  /* The ringtone as a real sound file made on the phone. iOS mutes generated beeps until the screen is touched
     and when the phone is on silent; a sound file played by the app rings in both cases. */
  var ringEl = null, ringUrl = {}
  function toneData(seq, ms) {
    var R = 22050, N = Math.round(R * ms / 1000), f = new Float32Array(N), i
    seq.s.forEach(function (n) {
      var a = Math.round(n[1] * R), ln = Math.round((n[2] || .2) * R)
      for (var k = 0; k < ln && a + k < N; k++) {
        var ph = n[0] * k / R, x = ph - Math.floor(ph), w = seq.w, y = w === 'square' ? (x < .5 ? .6 : -.6) : w === 'sawtooth' ? 1.4 * x - .7 : w === 'triangle' ? 4 * Math.abs(x - .5) - 1 : Math.sin(6.28318 * ph)
        f[a + k] += y * Math.min(1, k / 220) * (n[3] ? Math.min(1, (ln - k) / 300) : Math.exp(-3 * k / ln) * Math.min(1, (ln - k) / 300))
      }
    })
    var top = 0; for (i = 0; i < N; i++) top = Math.max(top, Math.abs(f[i]))
    for (i = 0; i < N; i++) f[i] = f[i] / (top || 1)
    return f
  }
  function toneUrl(id, seq, ms, vol) {
    if (ringUrl[id]) return ringUrl[id]
    var R = 22050, f = toneData(seq, ms), N = f.length, i
    var d = new DataView(new ArrayBuffer(44 + N * 2)), S = function (o, t) { for (var q = 0; q < t.length; q++) d.setUint8(o + q, t.charCodeAt(q)) }
    S(0, 'RIFF'); d.setUint32(4, 36 + N * 2, true); S(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true)
    d.setUint32(24, R, true); d.setUint32(28, R * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); S(36, 'data'); d.setUint32(40, N * 2, true)
    for (i = 0; i < N; i++) d.setInt16(44 + i * 2, Math.round(f[i] * vol * 32767), true)
    return ringUrl[id] = URL.createObjectURL(new Blob([d.buffer], {type: 'audio/wav'}))
  }
  /* First choice: play the ringing inside the page (Web Audio). A sound file would appear as "music" on the locked iPhone,
     with a play button, and stay there after the call. The file is only the reserve when the page may not play yet. */
  var ringNode = null, ringNo = 0
  function ringLoop(id, seq, ms, vol, playback) {
    ringStop(); var n = ringNo, done = false
    try { if (playback && navigator.audioSession) navigator.audioSession.type = 'playback' } catch (e) {}
    var file = function () { if (done || n !== ringNo) return; done = true; ringPlay(toneUrl(id, seq, ms, vol), playback) }
    var page = function () {
      if (done || n !== ringNo || !actx || actx.state !== 'running') return
      done = true
      var f = toneData(seq, ms), b = actx.createBuffer(1, f.length, 22050), src = actx.createBufferSource(), g = actx.createGain()
      b.getChannelData(0).set(f); src.buffer = b; src.loop = true; g.gain.value = vol; src.connect(g); g.connect(actx.destination); src.start(); ringNode = src
    }
    try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'running') page(); else actx.resume().then(page, file) } catch (e) { file() }
    setTimeout(file, 600)
  }
  function noMusicCard() { try { if (navigator.mediaSession) { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none' } } catch (e) {} }
  /* A silent file that is never played. iPhone takes the choice "ear / loudspeaker" from it for everything the page plays,
     also before the other person's sound has started. */
  var aimEl = null
  function aimHelp(id) {
    try {
      if (!aimEl) { aimEl = new Audio(toneUrl('quiet', {w: 'sine', s: []}, 500, 0)); aimEl.muted = true; aimEl.preload = 'auto'; aimEl.load() }
      if (aimEl.setSinkId) aimEl.setSinkId(id).catch(function (e) { clog('helper refused: ' + (e && e.name)) })
    } catch (e) {}
  }
  function ringStop() {
    ringNo++; if (ringNode) { try { ringNode.stop() } catch (e) {} ringNode = null }
    if (ringEl) { try { ringEl.pause(); ringEl.removeAttribute('src'); ringEl.load() } catch (e) {} ringEl = null; noMusicCard() } }
  function ringPlay(url, playback) {
    ringStop()
    try { if (playback && navigator.audioSession) navigator.audioSession.type = 'playback' } catch (e) {}
    var a = ringEl = new Audio(url); a.loop = true; a.setAttribute('playsinline', '')
    var go = function () { var q = a.play(); return q && q.catch ? q : Promise.resolve() }
    go().catch(function () {        // a browser that wants a touch first: start with the first touch
      var t = function () { document.removeEventListener('touchend', t, true); document.removeEventListener('click', t, true); if (ringEl === a) go().catch(function () {}) }
      document.addEventListener('touchend', t, true); document.addEventListener('click', t, true)
    })
  }
  function ringIn(c) {
    var k = RINGS[prefs().ring] ? prefs().ring : 'classic', q = RINGS[k], buzz = function () { if (prefs().vib) { try { navigator.vibrate && navigator.vibrate([400, 200, 400]) } catch (e) {} } }
    ringLoop('r' + k, q, q.p, .95, true); buzz(); c.ringT = setInterval(buzz, q.p)
  }
  // what the caller hears while the other phone rings
  function ringBack() { ringLoop('back', {w: 'sine', s: [[425, 0, 1, 1]]}, 4000, .35, false) }
  // profile photos: downloaded only when they change
  var AVC = [['#ff5a5f', '#b3122f'], ['#ff8a3d', '#c2410c'], ['#2dd4a7', '#0b7a5e'], ['#4da3ff', '#1d4fd8'], ['#b07cff', '#6428c8'], ['#ff6fae', '#b01e66'], ['#36c5e0', '#0b6b8a']].map(function (c) { return 'linear-gradient(145deg,' + c[0] + ',' + c[1] + ')' })
  function avatarInto(node, phone, v, has, label) {
    node.textContent = initial(label); node.style.backgroundImage = AVC[Array.from(String(phone)).reduce(function (h, c) { return (h * 31 + c.charCodeAt(0)) >>> 0 }, 7) % AVC.length]; node.style.color = '#fff'
    if (!has) return
    var key = 'noow-chat-av:' + phone, c = null
    try { c = JSON.parse(LS.get(key) || 'null') } catch (e) {}
    function show(d) { node.textContent = ''; node.style.backgroundImage = 'url("' + d + '")' }
    if (c && c.v === v && c.d) return show(c.d)
    rpc('noow_chat_avatar', {p_phone: phone}).then(function (r) {
      if (r && r.avatar) { show(r.avatar); LS.set(key, JSON.stringify({v: r.v, d: r.avatar})) }
    })
  }

  /* ---------- helpers ---------- */
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }
  function hhmm(t) { var d = new Date(t); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) }
  function dayLabel(t) {
    var d = new Date(t), n = new Date(), y = new Date(Date.now() - 864e5)
    if (d.toDateString() === n.toDateString()) return 'Today'
    if (d.toDateString() === y.toDateString()) return 'Yesterday'
    return d.getDate() + '.' + (d.getMonth() + 1) + '.' + d.getFullYear()
  }
  function when(t) { return new Date(t).toDateString() === new Date().toDateString() ? hhmm(t) : dayLabel(t) }
  function initial(s) { return (String(s || '?').replace(/^\+/, '').trim()[0] || '?').toUpperCase() }
  var CODES = [['+383', '🇽🇰 +383'], ['+355', '🇦🇱 +355'], ['+389', '🇲🇰 +389'], ['+382', '🇲🇪 +382'], ['+381', '🇷🇸 +381'], ['+90', '🇹🇷 +90'],
    ['+49', '🇩🇪 +49'], ['+41', '🇨🇭 +41'], ['+43', '🇦🇹 +43'], ['+39', '🇮🇹 +39'], ['+33', '🇫🇷 +33'], ['+44', '🇬🇧 +44'], ['+1', '🇺🇸 +1'], ['', 'Other']]
  function phoneInput(pref) {
    var wrap = el('div', 'ph'), sel = el('select'), inp = el('input')
    CODES.forEach(function (c) { var o = el('option', null, c[1]); o.value = c[0]; sel.appendChild(o) })
    sel.value = LS.get('noow-chat-cc') || pref || '+383'
    inp.type = 'tel'; inp.inputMode = 'tel'; inp.autocomplete = 'tel'; inp.placeholder = '44 123 456'
    wrap.appendChild(sel); wrap.appendChild(inp)
    return {el: wrap, value: function () {
      var v = inp.value.trim()
      if (/^(\+|00)/.test(v.replace(/\s/g, '')) || !sel.value) return v
      return sel.value + v.replace(/^0+/, '')       // 044 123 456 with +383 → +38344123456
    }, focus: function () { inp.focus() }, cc: function () { return sel.value }}
  }
  function driving() { var p = window.RK_POS; return !!(p && Number.isFinite(p.speed) && p.speed > 4.2 && Date.now() - (p.at || 0) < 20000) }

  /* ---------- the button at the bottom ---------- */
  var btn = el('button'); btn.id = 'noow-chat-btn'; btn.type = 'button'; btn.setAttribute('aria-label', 'Chat')
  btn.appendChild(el('span', null, '💬 Chat'))
  var badge = el('span', 'b'); badge.hidden = true; btn.appendChild(badge)
  // the chat is its own page (/chat/): the same page that is installed as the NooW Chat icon
  btn.onclick = function () { location.href = '/chat/?from=app' }
  // NooW Chat now lives inside the radar app's Settings (no button on the map); the gear shows the unread count
  function mountBtn() {}
  function gearBadge(n) {
    window.NOOW_CHAT_UNREAD = n
    var g = document.getElementById('settings-btn'); if (!g) return
    var d = g.querySelector('.noow-gear-b')
    if (!d) { d = document.createElement('span'); d.className = 'noow-gear-b'; d.style.cssText = 'position:absolute;top:-3px;right:-3px;min-width:18px;height:18px;border-radius:9px;background:#ff2d46;color:#fff;font:800 11px/18px system-ui;text-align:center;padding:0 4px;pointer-events:none;box-shadow:0 0 0 2px #000'; if (getComputedStyle(g).position === 'static') g.style.position = 'relative'; g.appendChild(d) }
    d.hidden = !(n > 0); d.textContent = n > 99 ? '99+' : String(n)
  }
  if (document.body) mountBtn(); else document.addEventListener('DOMContentLoaded', mountBtn)
  function syncBtn() {
    if (!document.body || !btn) return     // page still loading (chat.js runs in <head>)
    var drive = document.getElementById('drive-mode')
    var busy = (drive && !drive.hidden) || document.body.classList.contains('is-navigating') || !!document.getElementById('noow-chat')
    btn.hidden = busy
  }
  setInterval(syncBtn, 700)

  var lastUnread = 0
  function pollUnread() {
    if (me && document.visibilityState === 'visible') ringPoll()
    if (!me || document.visibilityState !== 'visible' || document.getElementById('noow-chat')) return
    rpc('noow_chat_unread').then(function (n) {
      if (typeof n !== 'number') return
      badge.hidden = n <= 0; badge.textContent = n > 99 ? '99+' : String(n); if (!STANDALONE) gearBadge(n)
      badgeSet(n)
      if (n > lastUnread && !driving()) beep('msg')
      lastUnread = n
    })
  }
  setInterval(pollUnread, 30000); setTimeout(pollUnread, 4000)
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return
    if (voiceApp() && !(call && !call.native)) voiceApp().status().then(function (x) { var v = x && x.voice; if (v && v.uuid) nativeCall(v); else if (call && call.native && call.uuid) nativeEnd(call, 'ended') }, function () {})
    setTimeout(pollUnread, 800); if (me) { ringPoll(); setTimeout(ringPoll, 1000); if (STANDALONE) setupPush(false) }      // opened from the call notification: show the call at once
  })

  /* ---------- push notifications (no name, no text: only "New message" / "Incoming call") ---------- */
  var pushState = LS.get('noow-chat-push-state') || ''      // shown in Settings → Notifications
  function setPush(t) { pushState = t; LS.set('noow-chat-push-state', t) }
  function pushPlugin() { try { return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications } catch (e) { return null } }
  /* the number on the app icon. While the app is closed the server sets it with every notification; when the app
     closes, the server sends the exact number once more (messages and calls that are still not opened). */
  function badgeSet(n) {
    var st = prefs().badge; if (st === 'off') n = 0
    try { if (navigator.setAppBadge) !n ? navigator.clearAppBadge() : st === 'one' ? navigator.setAppBadge() : navigator.setAppBadge(n) } catch (e) {}
  }
  function clearShade() { var P = pushPlugin(); if (P && nativePushOn && P.removeAllDeliveredNotifications) try { P.removeAllDeliveredNotifications().catch(function () {}) } catch (e) {} }
  document.addEventListener('visibilitychange', function () {
    if (!me || !pushPlugin()) return
    if (document.visibilityState === 'visible') setTimeout(clearShade, 600)
    else if (!call) rpc('noow_chat_badge_sync')
  })
  setTimeout(clearShade, 5000)
  function soundsToPhone() {      // the closed app rings with the chosen sounds too
    var c = prefs(), N = callPlugin(); if (N) N.setRing({ring: c.ring}).catch(function () {})
    var t = c.sound ? c.tone : 'none'; rpc('noow_chat_tone_set', {p_tone: t}).then(function (r) { if (r && r.ok) LS.set('noow-chat-tone-sent', t) })
  }
  // Settings → Notifications → "Send a test": says exactly what works or what is missing
  function pushTest(say) {
    say('Lock the phone now. The test comes in about 7 seconds.')
    rpc('noow_chat_push_test').then(function (r) {
      if (!r || !r.ok) { say(r && r.why === 'not_registered' ? 'This phone is not registered yet. Close the app completely, open it again and allow notifications.' : r && r.error === 'server_missing' ? 'The server part is not installed yet (NooW-njoftimet.sql).' : errText(r)); return }
      var n = 0, t = setInterval(function () {
        n++
        rpc('noow_chat_push_info').then(function (x) {
          var l = (x && x.phones || []).filter(function (y) { return y.kind !== 'voip' }), done = l.filter(function (y) { return y.result && y.result !== 'waiting' })
          if (!done.length) { if (n > 10) { clearInterval(t); say('No answer from the sender. The function super-handler is not updated or stopped.') } return }
          clearInterval(t)
          if (done.some(function (y) { return y.result === 'ok' })) { say('✅ Sent. Apple accepted it.'); return }
          var w = done[0].result
          say('❌ ' + w + (/APNS_KEY/.test(w) ? '' : /InvalidProviderToken/.test(w) ? ' — APNS_KEY and APNS_KEY_ID do not belong together.' : /BadEnvironmentKey/.test(w) ? ' — this Apple key works only for Sandbox. Make one for Sandbox & Production.' : ''))
        })
      }, 2500)
    })
  }
  function urlB64(s) { var p = '='.repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, function (c) { return c.charCodeAt(0) }) }
  var nativePushOn = false
  /* the iPhone's own call screen (app part "NoowCall", build 104 and newer): it rings also when the phone is locked */
  function callPlugin() {
    try { var C = window.Capacitor; if (!C || !isNative()) return null; C.Plugins = C.Plugins || {}
      if (C.Plugins.NoowCall) return C.Plugins.NoowCall
      var h = (C.PluginHeaders || []).filter(function (x) { return x.name === 'NoowCall' })[0]; if (!h) return null
      if (typeof C.registerPlugin === 'function') return C.Plugins.NoowCall = C.registerPlugin('NoowCall')
      // the page comes from the web, so the app gives no registerPlugin(): talk to the phone directly
      if (typeof C.nativePromise !== 'function') return null
      var o = {}; (h.methods || []).forEach(function (m) { var n = m.name || m; if (!/Listener/.test(n)) o[n] = function (a) { return C.nativePromise('NoowCall', n, a || {}) } })
      o.addListener = function (ev, cb) { C.nativeCallback('NoowCall', 'addListener', {eventName: ev}, cb) }
      return C.Plugins.NoowCall = o
    } catch (e) {} return null
  }
  var voipOn = false, voipToken = ''
  function callNames() {        // so that the locked phone can show the name; stays in this iPhone
    var o = {}, c = cachedContacts(); Object.keys(nameCache).forEach(function (k) { o[k] = String(nameCache[k]) })
    if (c && c.found) c.found.forEach(function (f) { if (f.name) o[f.phone] = String(f.name) })
    return o
  }
  function voipRegister(t) {
    if (!t || !me) return; voipToken = t
    rpc('noow_chat_push_register', {p_token: t, p_kind: 'voip'}).then(function (r) { LS.set('noow-chat-voip', r && r.ok ? 'on' : (r && r.error) || 'no answer') })
  }
  function setupCalls() {
    var N = callPlugin(); if (!N || !me) return
    if (!voipOn) {
      voipOn = true
      if (N.voiceCall) N.addListener('voice', nativeCall)
      N.addListener('voipToken', function (e) { voipRegister(e && e.token) })
      N.addListener('answer', function (e) { answered(e && e.id, 0) })
      N.addListener('declined', function (e) {
        if (!e || !e.id) return
        seenRings[e.id] = 1; clog('declined on the call screen'); rpc('noow_chat_call_end', {p_call: e.id, p_state: 'rejected'})
        if (call && call.id === e.id && !call.accepted) hangup(null, false, 'Declined')
      })
      // while the call screen rings, the page also looks if the caller gave up, and closes it
      N.addListener('incoming', function (e) {
        if (!e || !e.id) return
        clog('call screen rings', true)
        var n = 0, gone = 0, t = setInterval(function () {
          if (++n > 45 || seenRings[e.id] || (call && call.id === e.id)) { clearInterval(t); return }
          rpc('noow_chat_call_poll', {p_call: e.id, p_after: 0}).then(function (x) {
            if (!x || ['ended', 'missed', 'rejected'].indexOf(x.state) < 0) { gone = 0; return }
            if (++gone < 2) return
            clearInterval(t); seenRings[e.id] = 1; clog('caller gave up: ' + x.state); N.close({id: e.id, answered: false}).catch(function () {})
          })
        }, 1300)
      })
    }
    var mine = {}; try { mine = JSON.parse(LS.get('noow-chat-key') || '{}') } catch (e) {}
    N.configure({base: base, key: key, device: device, secret: secret, ring: prefs().ring, names: callNames(),
      priv: (mine.priv && mine.priv.d) || '', peers: LS.get('noow-chat-peers') || '{}', ice: JSON.stringify(ICE_SERVERS), relay: prefs().relay && HAS_TURN ? '1' : ''}).then(function (r) { if (r && r.token && r.token !== voipToken) voipRegister(r.token) }, function () {})
  }
  // "Accept" was pressed on the iPhone's call screen
  function answered(id, n) {
    if (!id || !me) return
    seenRings[id] = 1; clog('accepted on the call screen')
    if (call) { if (call.id === id && call.role === 'in' && !call.accepted) call.accept(); return }
    rpc('noow_chat_call_poll', {}).then(function (r) {
      if (call) return
      if (r && r.ring && r.id === id) { incoming(r, true); return }
      if (r && r.error && n < 5) { setTimeout(function () { answered(id, n + 1) }, 700); return }
      alert('The call is already over.')
    })
  }
  function webPushPossible() { return 'serviceWorker' in navigator && 'PushManager' in window && window.Notification && STANDALONE && isInstalled() && !isNative() }
  function setupPush(ask) {
    if (!me) return Promise.resolve(false)
    setupCalls()
    var P = pushPlugin()
    if (P) {
      if (!nativePushOn) {
        nativePushOn = true
        P.addListener('registration', function (t) { if (t && t.value) rpc('noow_chat_push_register', {p_token: t.value, p_kind: 'apns'}).then(function (r) { setPush(r && r.ok ? 'on' : 'server: ' + ((r && r.error) || 'no answer')) }) })
        P.addListener('registrationError', function (e) { setPush('iPhone: ' + ((e && e.error) || 'error')) })
      }
      return P.requestPermissions().then(function (r) { if (r && r.receive === 'granted') { P.register(); return true } setPush('denied'); pushOffCard(); return false }, function (e) { setPush('app: ' + ((e && e.message) || 'error')); return false })
    }
    if (!webPushPossible()) return Promise.resolve(false)
    if (Notification.permission === 'denied') return Promise.resolve(false)
    var perm = Notification.permission === 'granted' ? Promise.resolve('granted') : ask ? Notification.requestPermission() : Promise.resolve('default')
    return perm.then(function (p) {
      if (p !== 'granted') return false
      return Promise.all([navigator.serviceWorker.ready, rpc('noow_chat_vapid', {}, true)]).then(function (x) {
        var reg = x[0], k = x[1]; if (typeof k !== 'string' || k.length < 80) throw Error('no_key')
        var fresh = function () { return reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: urlB64(k)}) }
        return reg.pushManager.getSubscription().then(function (s) {
          if (s && LS.get('noow-chat-vapid') === k) return s
          return (s ? s.unsubscribe() : Promise.resolve()).then(fresh)      // the server has a new key
        }).then(function (s) { LS.set('noow-chat-vapid', k); return s })
      }).then(function (sub) { return rpc('noow_chat_push_register', {p_token: JSON.stringify(sub), p_kind: 'web'}) }).then(function (r) { setPush(r && r.ok ? 'on' : 'server'); return true })
    }).catch(function () { return false })
  }
  // without notifications no call can ring when the app is closed: say it clearly
  function pushOffCard() {
    if (view !== 'inbox' || !root || document.getElementById('noow-pushoff')) return
    var b = root.querySelector('.body'); if (!b) return
    var x = el('button', 'primary', '🔔 Turn on notifications – calls can not ring'); x.id = 'noow-pushoff'; x.type = 'button'; x.style.margin = '0 0 14px'
    x.onclick = function () { location.href = 'app-settings:' }
    b.insertBefore(x, b.firstChild)
  }
  function pushCard(container) {
    if (pushPlugin() || !webPushPossible() || Notification.permission !== 'default') return
    var box = el('div'); box.style.cssText = 'margin:0 0 14px;padding:12px;border-radius:16px;background:#1b2030;border:1px solid #333847;display:flex;gap:10px;align-items:center'
    box.appendChild(el('span', null, '🔔')); var t = el('span', null, 'Get a notification when someone writes or calls you'); t.style.flex = '1'; t.style.fontSize = '14px'; box.appendChild(t)
    var b = el('button', 'pass', 'Turn on'); b.type = 'button'; b.style.height = '36px'; box.appendChild(b)
    b.onclick = function () { setupPush(true).then(function (ok) { box.remove(); if (!ok) alert('Notifications are off. Turn them on in the phone Settings → NooW Chat → Notifications.') }) }
    container.insertBefore(box, container.firstChild)
  }

  /* ---------- the chat screen ---------- */
  var root = null, timer = null, view = null
  function stopTimer() { if (timer) clearInterval(timer); timer = null }
  function close() { stopTimer(); if (root) root.remove(); root = null; view = null; syncBtn(); setTimeout(pollUnread, 500) }
  function frame(title, sub, onBack, extra) {
    stopTimer()
    if (!root) { root = el('div'); root.id = 'noow-chat'; document.body.appendChild(root) }
    root.replaceChildren(); root.classList.remove('wa', 'sv', 'lightwall', 'hw', 'sel')
    var h = el('div', 'hd'), back = el('button', 'ic', onBack ? '←' : '✕')
    back.type = 'button'; back.setAttribute('aria-label', onBack ? 'Back' : 'Close'); back.onclick = onBack || close
    if (!onBack && STANDALONE) {
      if (fromApp) { back.textContent = '←'; back.setAttribute('aria-label', 'Back to the map'); back.onclick = function () { location.href = '/' } }
      else back.style.visibility = 'hidden'
    }
    var t = el('h2', null, title); if (sub) t.appendChild(el('small', null, sub))
    h.appendChild(back); h.appendChild(t); [].concat(extra || []).forEach(function (x) { h.appendChild(x) })
    applyPrefs()
    var b = el('div', 'body')
    root.appendChild(h); root.appendChild(b)
    return b
  }
  var unlockedAt = 0, hiddenAt = 0
  function pinHash(pin) { return subtle.digest('SHA-256', te.encode('noow-pin:' + device + ':' + pin)).then(hex) }      // old format, replaced at the next unlock
  function slowHash(text, salt) {
    return subtle.importKey('raw', te.encode(text), 'PBKDF2', false, ['deriveBits']).then(function (k) {
      return subtle.deriveBits({name: 'PBKDF2', salt: unb64(salt), iterations: 310000, hash: 'SHA-256'}, k, 256) }).then(hex)
  }
  function codeSave(k, code) { var salt = b64(crypto.getRandomValues(new Uint8Array(16))); return slowHash(code, salt).then(function (h) { LS.set(k, 'v2:' + code.length + ':' + salt + ':' + h) }) }
  function codeCheck(k, code, oldHash) {
    var v = LS.get(k) || '', p = v.split(':')
    if (p[0] === 'v2') return slowHash(code, p[2]).then(function (h) { return h === p[3] })
    return oldHash(code).then(function (h) { return h === v ? codeSave(k, code).then(function () { return true }) : false })
  }
  // wrong tries: after 5, wait 30 s, then 1, 5, 15 and 60 minutes
  var WAITS = [30, 60, 300, 900, 3600]
  function tries(k) { return lsJ(k + '-tries', {n: 0, until: 0}) }
  function waitLeft(k) { var t = tries(k), left = t.until - Date.now(); return left > 0 ? Math.ceil(Math.min(left, 3600000) / 1000) : 0 }
  function wrongTry(k) { var t = tries(k); t.n++; if (t.n >= 5) t.until = Date.now() + WAITS[Math.min(t.n - 5, 4)] * 1000; LS.set(k + '-tries', JSON.stringify(t)) }
  function rightTry(k) { LS.del(k + '-tries') }
  function waitText(sec) { return 'Too many wrong tries. Wait ' + (sec > 90 ? Math.ceil(sec / 60) + ' min' : sec + ' s') + '.' }

  var cover = null
  function showCover(on) {
    if (cover) { cover.remove(); cover = null }
    if (!on || !prefs().cover || !root || call) return
    cover = el('div', 'ncover'); var im = el('img'); im.src = '/chat/icon-192.png?v=186'; im.alt = ''; cover.appendChild(im); document.body.appendChild(cover)
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); wasPick = Date.now() - picking < 4000; showCover(true); return }
    if (unlockedAt && hiddenAt && Date.now() - hiddenAt >= prefs().lockMin * 60000 && LS.get('noow-chat-pin') && !call && !(wasPick && Date.now() - hiddenAt < 300000)) { unlockedAt = 0; secretOpenAt = 0; if (root && view !== 'lock') lockScreen(function () { inbox() }) }
    showCover(false)
  })
  // choosing a photo or using the camera also hides the page on some phones: do not lock then
  var picking = 0, wasPick = false
  document.addEventListener('click', function (e) { if (e.target && e.target.type === 'file') picking = Date.now() }, true)
  function locked() { return !!LS.get('noow-chat-pin') && !unlockedAt }
  // number pad. onCode(code, api) is called when "len" digits are written (or on every digit from 4 when len is 0)
  function pinPad(b, text, len, onCode) {
    var code = '', busy = false, timer2 = null
    var msg = el('p', 'pmsg', text), dots = el('div', 'pdots'), pad = el('div', 'ppad'); msg.setAttribute('role', 'status')
    var lk = el('div', 'plock'); lk.innerHTML = TABI.lock
    b.appendChild(lk); b.appendChild(msg); b.appendChild(dots); b.appendChild(pad)
    function draw() { dots.replaceChildren(); for (var i = 0; i < Math.max(len || 4, code.length); i++) dots.appendChild(el('i', i < code.length ? 'on' : '')) }
    var api = {say: function (t) { msg.textContent = t }, clear: function (shake) { code = ''; busy = false; draw(); if (shake) { dots.classList.remove('bad'); void dots.offsetWidth; dots.classList.add('bad') } }, len: function (n) { len = n; draw() },
      hold: function (k, t) { clearInterval(timer2); var go = function () { var w = waitLeft(k); pad.classList.toggle('off', !!w); busy = !!w; msg.textContent = w ? waitText(w) : t; if (!w) clearInterval(timer2) }; go(); timer2 = setInterval(function () { if (!pad.isConnected) return clearInterval(timer2); go() }, 1000) }}
    ;['1','2','3','4','5','6','7','8','9','','0','⌫'].forEach(function (k) {
      var x = el('button', k === '⌫' ? 'del' : null, k); x.type = 'button'; x.disabled = !k; if (k === '⌫') x.setAttribute('aria-label', 'Delete')
      x.onclick = function () {
        if (busy) return
        if (k === '⌫') { code = code.slice(0, -1); draw(); return }
        if (code.length >= (len || 8)) return
        code += k; draw()
        if (len ? code.length === len : code.length >= 4) { if (len || code.length >= 8) busy = true; onCode(code, api) }
      }
      pad.appendChild(x)
    })
    draw(); return api
  }
  function lockScreen(then) {
    view = 'lock'
    if (root) [].slice.call(document.querySelectorAll('#noow-chat .menu')).forEach(function (m) { m.remove() })
    var b = frame('', null), v = (LS.get('noow-chat-pin') || '').split(':'), len = v[0] === 'v2' ? +v[1] : 0, K = 'noow-chat-pin', done = false
    root.querySelector('.hd').style.visibility = 'hidden'
    var api = pinPad(b, 'Enter your PIN', len, function (code, a) {
      codeCheck(K, code, pinHash).then(function (ok) {
        if (done) return
        if (ok) { done = true; rightTry(K); unlockedAt = Date.now(); then(); return }
        if (!len && code.length < 8) return
        wrongTry(K); a.clear(true); a.say('Wrong PIN'); if (waitLeft(K)) a.hold(K, 'Enter your PIN')
      })
    })
    if (waitLeft(K)) api.hold(K, 'Enter your PIN')
    var fg = el('button', 'ghost', 'Forgot PIN?'); fg.type = 'button'; fg.style.cssText = 'border:0;margin-top:26px'; b.appendChild(fg)
    fg.onclick = function () { if (confirm('Without the PIN this phone can not open the old messages. The chat is cleared here and you confirm your number again with a new code.\n\nClear the chat on this phone?')) { done = true; wipeChat(); register() } }
  }
  function newPin(then) {
    view = 'settings:pin'
    var b = frame('New PIN', null, function () { settingsView('security') }), first = null
    pinPad(b, 'Choose a 6-digit PIN', 6, function (code, a) {
      if (/^(\d)\1+$/.test(code) || '01234567890'.indexOf(code) >= 0 || '09876543210'.indexOf(code) >= 0) { a.clear(true); a.say('Too easy. Choose another PIN.'); return }
      if (!first) { first = code; a.clear(); a.say('Write the PIN again'); return }
      if (first !== code) { first = null; a.clear(true); a.say('Not the same. Choose a 6-digit PIN'); return }
      codeSave('noow-chat-pin', code).then(function () { rightTry('noow-chat-pin'); unlockedAt = Date.now(); kcSave(); then() })
    })
  }
  function open() { syncBtn(); var go = function () { if (me) inbox(); else register() }; if (me && locked()) lockScreen(go); else go() }


  /* ---------- sign-up: number -> 6-digit code (WhatsApp first, SMS as backup) -> name ----------
     Server: Edge Function "super-function" (noow-chat-verify) checks the code and marks number + device as verified;
     only then does noow_chat_register accept the number. */
  var regPhone = null, regSentAt = 0, regChannel = 'whatsapp', regTimer = null
  function verifyCall(body) {
    return fetch(base + '/functions/v1/super-function', {method: 'POST', cache: 'no-store',
      headers: {apikey: key, 'Content-Type': 'application/json'},
      body: JSON.stringify(Object.assign({device: device, secret: secret}, body))})
      .then(function (r) { return r.json().catch(function () { return null }).then(function (j) {
        if (r.ok && j) return j
        return {error: r.status === 429 ? 'code_limit' : (j && j.error) || (r.status === 404 ? 'server_missing' : 'offline')}
      }) }).catch(function () { return {error: 'offline'} })
  }
  function regFrame(title, sub, onBack) {
    clearInterval(regTimer)
    var b = frame('NooW', null, onBack)
    var im = el('img', 'rlogo'); im.src = '/chat/icon-192.png?v=186'; im.alt = ''
    return {b: b, head: function () { b.appendChild(im); b.appendChild(el('div', 'rtitle', title)); var p = el('p', 'rsub', sub || ''); b.appendChild(p); return p }}
  }
  // the number is active on another phone or icon: explain it, do not send a paid code by itself
  function movedView() {
    view = 'moved'
    var f = regFrame('Your number is used on another phone', 'Only one phone at a time can use ' + me.phone + ', unless you link them with a code.'), b = f.b; f.head()
    var err = el('p', 'err'); err.setAttribute('role', 'alert')
    var use = el('button', 'primary', 'Use it here'), link = el('button', 'ghost', 'Link with a code (free)'); use.type = link.type = 'button'
    b.appendChild(use); b.appendChild(link); b.appendChild(err)
    link.onclick = linkTake
    use.onclick = function () {
      use.disabled = true; regPhone = me.phone
      freeSignIn(me.phone, me.name).then(function (ok) { use.disabled = false; if (ok) inbox(); else { LS.set('noow-chat-last', JSON.stringify({phone: me.phone, name: me.name})); register() } })
    }
  }
  // this phone already confirmed the number before: the server accepts it again without a new code
  function freeSignIn(phone, name) {
    return loadKeys().then(function (kp) { return rpc('noow_chat_register', {p_phone: phone, p_name: name, p_pubkey: kp.pub}) }).then(function (r) {
      if (!r || !r.phone) return false
      me = Object.assign({}, me && me.phone === r.phone ? me : {}, {phone: r.phone, name: r.name, keyUp: true}); LS.set('noow-chat-me', JSON.stringify(me)); return true
    }, function () { return false })
  }
  function register() {
    view = 'register'
    var f = regFrame('Your phone number', 'We send you a code.'), b = f.b
    maybeInstallCard(b); f.head()
    var form = el('form'); b.appendChild(form)
    var ph = phoneInput(); form.appendChild(ph.el)
    var err = el('p', 'err'); err.setAttribute('role', 'alert'); form.appendChild(err)
    var go = el('button', 'primary', 'Continue'); go.type = 'submit'; form.appendChild(go)
    var have = el('button', 'ghost', 'Move my chats from another phone'); have.type = 'button'; b.appendChild(have)
    have.onclick = linkTake
    form.onsubmit = function (e) {
      e.preventDefault(); if (go.disabled) return
      var p = normPhone(ph.value()); if (!p) { err.textContent = ERR.bad_phone; return }
      LS.set('noow-chat-cc', ph.cc())
      if (p === regPhone && Date.now() - regSentAt < 60000) return regCode()     // the code is already on its way: no second paid message
      go.disabled = true; err.textContent = ''
      var last = lsJ('noow-chat-last', null)
      ;(last && last.phone === p ? freeSignIn(p, last.name) : Promise.resolve(false)).then(function (ok) {
        if (ok) { inbox(); return null }
        return verifyCall({action: 'start', phone: p, channel: 'whatsapp'})
      }).then(function (r) {
        if (!r) return
        go.disabled = false
        if (!r.ok) { err.textContent = errText(r); return }
        regPhone = p; regSentAt = Date.now(); regChannel = r.channel === 'sms' ? 'sms' : 'whatsapp'
        if (view === 'register') regCode()
      })
    }
    form.addEventListener('input', function () { err.textContent = '' })
    ph.focus()
  }
  function regCode() {
    view = 'regcode'
    var f = regFrame('Enter the code', '', register), b = f.b, sub = f.head(), busy = false
    var wrap = el('div', 'otp'), inp = el('input'), boxes = el('div', 'otpb'), i
    inp.type = 'text'; inp.inputMode = 'numeric'; inp.autocomplete = 'one-time-code'; inp.maxLength = 6; inp.setAttribute('aria-label', '6-digit code')
    for (i = 0; i < 6; i++) boxes.appendChild(el('i'))
    boxes.setAttribute('aria-hidden', 'true'); wrap.appendChild(inp); wrap.appendChild(boxes); b.appendChild(wrap)
    var err = el('p', 'err'); err.setAttribute('role', 'alert'); b.appendChild(err)
    var sms = el('button', 'ghost', ''); sms.type = 'button'; b.appendChild(sms)
    function where() { sub.textContent = (regChannel === 'sms' ? 'Sent by SMS to ' : 'Sent on WhatsApp to ') + regPhone }
    function draw() { for (var k = 0; k < 6; k++) { boxes.children[k].textContent = inp.value[k] || ''; boxes.children[k].className = k === Math.min(inp.value.length, 5) ? 'on' : '' } }
    function tick() {       // SMS can be asked after 20 s, a new SMS after 60 s
      var left = Math.ceil(((regChannel === 'sms' ? 60 : 20) * 1000 - (Date.now() - regSentAt)) / 1000), t = regChannel === 'sms' ? 'Send a new SMS' : 'No code? Send by SMS'
      sms.disabled = left > 0 || busy; sms.textContent = left > 0 ? t + ' (' + left + ')' : t
    }
    sms.onclick = function () {
      if (busy) return; busy = true; tick(); err.textContent = ''
      verifyCall({action: 'start', phone: regPhone, channel: 'sms'}).then(function (r) {
        busy = false
        if (r.ok) { regChannel = 'sms'; regSentAt = Date.now(); where() } else err.textContent = errText(r)
        tick()
      })
    }
    inp.oninput = function () {
      inp.value = inp.value.replace(/\D/g, '').slice(0, 6); err.textContent = ''; draw()
      if (inp.value.length < 6 || busy) return
      busy = true; inp.readOnly = true
      verifyCall({action: 'check', phone: regPhone, code: inp.value}).then(function (r) {
        busy = false; inp.readOnly = false
        if (view !== 'regcode') return
        if (!r.ok) { inp.value = ''; draw(); err.textContent = errText(r); inp.focus(); return }
        regSentAt = 0
        regName(r.name)
      })
    }
    where(); draw(); tick(); regTimer = setInterval(function () { if (view !== 'regcode') clearInterval(regTimer); else tick() }, 1000)
    inp.focus()
  }
  function regName(old) {
    view = 'regname'
    var f = regFrame('Your name', 'This is what people see.', register), b = f.b; f.head()
    var form = el('form'); b.appendChild(form)
    var nm = el('input'); nm.maxLength = 40; nm.placeholder = 'Name'; nm.autocomplete = 'given-name'; nm.style.width = '100%'; nm.value = old || ''; form.appendChild(nm)
    var err = el('p', 'err'); err.setAttribute('role', 'alert'); form.appendChild(err)
    var go = el('button', 'primary', 'Start chatting'); go.type = 'submit'; form.appendChild(go)
    form.onsubmit = function (e) {
      e.preventDefault(); if (go.disabled) return
      if (!nm.value.trim()) { err.textContent = 'Write your name.'; return }
      go.disabled = true; err.textContent = ''
      regFinish(nm.value.trim(), function (x) { go.disabled = false; err.textContent = errText(x) })
    }
    nm.focus()
  }
  function regFinish(name, fail) {
    loadKeys().then(function (kp) { return rpc('noow_chat_register', {p_phone: regPhone, p_name: name, p_pubkey: kp.pub}) }, function () { return {error: 'no_keys'} }).then(function (r) {
      if (!r || !r.phone) { fail(r); return }
      me = {phone: r.phone, name: r.name, keyUp: true}; LS.set('noow-chat-me', JSON.stringify(me)); regPhone = null
      inbox()
    })
  }
  ERR.bad_code = 'Wrong code. Try again.'
  ERR.code_old = 'This code is too old. Ask for a new one.'
  ERR.code_limit = 'Too many tries. Try again later.'
  ERR.send_failed = 'The code could not be sent. Check the number.'
  ERR.not_verified = 'Confirm your number again.'
  ERR.no_keys = 'This phone can not make a security key. Update iOS / Android.'

  /* ---------- WhatsApp-like main screens: top bar, big title, search, tab bar ---------- */
  var TABI = {
    calls: SV + '<path d="M5 3.5h3.5l1.8 4.5-2.3 1.4a11 11 0 0 0 6.6 6.6l1.4-2.3 4.5 1.8V19a2 2 0 0 1-2 2A17 17 0 0 1 3 5.5a2 2 0 0 1 2-2z"/></svg>',
    groups: SV + '<circle cx="12" cy="7.5" r="3"/><circle cx="5" cy="10" r="2.3"/><circle cx="19" cy="10" r="2.3"/><path d="M6.5 20a5.5 5.5 0 0 1 11 0M1.5 19.5a4 4 0 0 1 5-3.6M22.5 19.5a4 4 0 0 0-5-3.6"/></svg>',
    chats: SV + '<path d="M4 18.5 5.2 15A7.5 7.5 0 1 1 8.6 18z"/><path d="M14 20.5a7 7 0 0 0 6.8-.5l2.2.8-.7-2.2a6.5 6.5 0 0 0-1.5-8"/></svg>',
    contacts: SV + '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
    cam: SV + '<path d="M3 8a2 2 0 0 1 2-2h2.5l1.5-2h6l1.5 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.8"/></svg>',
    plus: SV + '<path d="M12 5v14M5 12h14" stroke-width="2.6"/></svg>',
    dots: SV + '<circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/></svg>',
    search: SV + '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>',
    lock: SV + '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>',
    arch: SV + '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v10a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V9M10 13h4"/></svg>'
  }
  css.textContent += '#noow-chat .rlogo{display:block;width:92px;height:92px;border-radius:23px;margin:22px auto 16px}#noow-chat .rtitle{font:800 27px/1.15 system-ui;text-align:center;color:#fff}#noow-chat .rsub{text-align:center;color:#b9bdc8;font:16px/1.4 system-ui;margin:6px 0 22px}' +
    '#noow-chat .otp{position:relative;height:62px;max-width:380px;margin:0 auto}#noow-chat .otp input{position:absolute;inset:0;width:100%;height:100%;opacity:.011;font-size:18px;z-index:2}#noow-chat .otpb{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px;height:100%}' +
    '#noow-chat .otpb i{display:grid;place-items:center;font:700 26px system-ui;border-radius:13px;border:1.5px solid #3a3f4e;background:#1d2029;color:#fff}#noow-chat .otp input:focus+.otpb .on{border-color:#ff2d46}#noow-chat .ghost:disabled{opacity:.6}'
  css.textContent += '#noow-chat.wa .hd{border-bottom:0;background:#0b0d12;padding-bottom:4px}#noow-chat.wa .hd h2{visibility:hidden}' +
    '#noow-chat .rb{width:40px;height:40px;border-radius:20px;border:0;background:#1d2029;color:#fff;display:grid;place-items:center;flex:none}#noow-chat .rb svg{width:22px;height:22px}' +
    '#noow-chat .rb.acc{background:#d2042d}#noow-chat .big{font:900 32px/1.1 system-ui;margin:2px 2px 10px;letter-spacing:-.5px}' +
    '#noow-chat .srch{display:flex;align-items:center;gap:8px;background:#1d2029;border-radius:12px;padding:0 12px;margin:0 0 10px}#noow-chat .srch svg{width:18px;height:18px;color:#8e93a0;flex:none}' +
    '#noow-chat .srch input{flex:1;border:0;background:none;color:#fff;font:16px system-ui;padding:10px 0;outline:0;min-width:0}' +
    '#noow-chat.wa .body{background:#0b0d12;padding-bottom:calc(env(safe-area-inset-bottom) + 84px)}' +
    '#noow-chat .xrow{display:flex;align-items:center;gap:18px;padding:12px 8px;border-bottom:1px solid #1c1f28;color:#c9ccd4;font:700 15px system-ui;cursor:pointer}#noow-chat .xrow svg{width:22px;height:22px;flex:none;color:#9aa0ad}#noow-chat .xrow i{margin-left:auto;font-style:normal;color:#8e93a0;font-weight:600}' +
    '#noow-chat.wa .row{padding:10px 4px;border-bottom:0;position:relative}#noow-chat.wa .row::after{content:"";position:absolute;left:66px;right:0;bottom:0;border-bottom:1px solid #1c1f28}' +
    '#noow-chat.wa .row .av{width:54px;height:54px;border-radius:27px;font-size:21px}#noow-chat.wa .row b{font:750 16px system-ui}#noow-chat.wa .row span{font-size:14px;margin-top:2px}' +
    '#noow-chat .tabs{position:absolute;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom) + 8px);display:flex;justify-content:space-around;background:#1a1c23ee;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid #ffffff10;border-radius:30px;padding:6px;z-index:4}' +
    '#noow-chat .tabs button{flex:1;border:0;background:none;color:#e6e7ea;display:flex;flex-direction:column;align-items:center;gap:2px;font:700 11px system-ui;padding:6px 0;border-radius:24px;position:relative}' +
    '#noow-chat .tabs button svg{width:25px;height:25px}#noow-chat .tabs button[aria-current=page]{background:#000}#noow-chat .tabs .tb{position:absolute;top:2px;left:55%;background:#ff2d46;color:#fff;border-radius:9px;min-width:18px;height:18px;font:800 11px/18px system-ui;padding:0 4px}' +
    '#noow-chat .tabs .me-av{width:25px!important;height:25px!important;font-size:11px!important;margin:0!important;border-radius:13px}' +
    '#noow-chat .clrow .ci{color:#9aa0ad;font-size:13px}#noow-chat .clrow .ci.miss{color:#ff4d6d}#noow-chat .clrow .cb{border:0;background:none;color:#ff4d6d;padding:8px}#noow-chat .clrow .cb svg{width:22px;height:22px}'
  function mainShell(tab, title) {
    var dots = el('button', 'rb'); dots.innerHTML = TABI.dots; dots.type = 'button'; dots.setAttribute('aria-label', 'More')
    var cam = el('button', 'rb'); cam.innerHTML = TABI.cam; cam.type = 'button'; cam.setAttribute('aria-label', 'Camera')
    var plus = el('button', 'rb acc'); plus.innerHTML = TABI.plus; plus.type = 'button'; plus.setAttribute('aria-label', 'New chat')
    var sp = el('div'); sp.style.flex = '1'
    var b = frame(title, null, null, [sp, cam, plus])
    root.classList.add('wa'); applyPrefs()
    var hd = root.querySelector('.hd'), bk = hd.firstChild
    hd.replaceChild(dots, bk)
    if (STANDALONE && !fromApp) {} // nothing
    dots.onclick = function () { mainMenu() }
    plus.onclick = newChat
    cam.onclick = cameraSend
    b.appendChild(el('div', 'big', title))
    var tb = el('div', 'tabs')
    ;[['calls', 'Calls'], ['groups', 'Groups'], ['chats', 'Chats'], ['contacts', 'Contacts'], ['you', 'You']].forEach(function (t) {
      var x = el('button'); x.type = 'button'
      if (t[0] === 'you') { var av = el('div', 'me-av'); avatarInto(av, me.phone, me.avatar_v || 0, !!me.has_avatar, me.name); x.appendChild(av) } else x.innerHTML = TABI[t[0]]
      x.appendChild(el('span', null, t[1]))
      if (t[0] === tab) x.setAttribute('aria-current', 'page')
      if (t[0] === 'chats' && lastUnread > 0) x.appendChild(el('i', 'tb', String(lastUnread > 99 ? '99+' : lastUnread)))
      x.onclick = function () { ({calls: callsView, groups: groupsView, chats: inbox, contacts: newChat, you: function () { settingsView() }})[t[0]]() }
      tb.appendChild(x)
    })
    root.appendChild(tb)
    return b
  }
  function mainMenu() {
    var m = el('div', 'menu'); m.style.left = '12px'; m.style.right = 'auto'
    var add = function (t, f) { var x = el('button', null, t); x.onclick = function () { m.remove(); f() }; m.appendChild(x) }
    add('👥 New group', newGroup)
    add('🖼 Background', function () { wallpaperView('home', inbox) })
    add('⭐ Starred messages', starredView)
    add('📱 Linked devices', linkPut)
    add('✓ Read all', function () { chatItems(false).then(function (items) { items.forEach(function (it) { if (it.unread && it.kind === 'p') rpc('noow_chat_thread2', {p_with: it.c.phone, p_after: 999999999}) }); setTimeout(inbox, 800) }) })
    add('⚙ Settings', function () { settingsView() })
    if (!STANDALONE) add('🗺 Back to the map', close)
    else if (fromApp) add('🗺 Back to the map', function () { location.href = '/' })
    var c = el('button', null, 'Cancel'); c.onclick = function () { m.remove() }; m.appendChild(c)
    root.appendChild(m)
  }
  // camera button: take a photo, then choose who gets it
  function cameraSend() {
    var f = el('input'); f.type = 'file'; f.accept = 'image/*,video/*'; f.setAttribute('capture', 'environment'); f.style.display = 'none'; document.body.appendChild(f)
    f.onchange = function () {
      var file = f.files && f.files[0]; f.remove(); if (!file) return
      view = 'pick'
      var b = frame('Send to…', null, inbox)
      b.appendChild(el('p', 'note', 'Loading chats…'))
      chatItems(false).then(function (items) {
        b.replaceChildren()
        if (!items.length) b.appendChild(el('p', 'note', 'No chats yet.'))
        items.forEach(function (it) { var r = chatRow(it); r.onclick = function () { pendingFile = file; if (it.kind === 'g') thread('g:' + it.G.id, it.G.n, false, null, it.G.id); else thread(it.c.phone, it.c.name, it.c.blocked, it.c.pubkey) }; b.appendChild(r) })
      })
    }
    f.click()
  }
  var pendingFile = null
  function archived() { return lsJ('noow-chat-archived', {}) }
  function favs() { return lsJ('noow-chat-favs', {}) }
  function toggleSet(k, name) { var s = lsJ(name, {}); if (s[k]) delete s[k]; else s[k] = Date.now(); LS.set(name, JSON.stringify(s)) }
  function archivedView() {
    view = 'archived'
    var b = frame('Archived', 'Hold a chat to unarchive it', inbox), list = el('div'); b.appendChild(list)
    chatItems(false, 'archived').then(function (items) {
      if (!items.length) list.appendChild(el('p', 'note', 'No archived chats. Hold a chat in the list → 🗄 Archive.'))
      items.forEach(function (it) { list.appendChild(chatRow(it, archivedView)) })
    })
  }
  /* ---------- delete chats and calls: one, some or all ---------- */
  // a deleted chat remembers the time of its last message: everything up to there stays away, a new message brings the chat back
  function cleared() { return lsJ('noow-chat-cleared', {}) }
  function isCleared(k, at) { var c = cleared()[k]; return !!c && (!at || +new Date(at) <= c) }
  function deleteChats(items) {
    var c = cleared(), names = ['noow-chat-pins', 'noow-chat-favs', 'noow-chat-archived'], l1 = lsJ('noow-chat-last1', {})
    items.forEach(function (it) {
      c[it.key] = Math.max(+new Date(it.at || 0), 1); delete l1[it.key]
      if (it.kind === 'p' && it.unread) rpc('noow_chat_thread2', {p_with: it.c.phone, p_after: 999999999})      // so that the number on the icon goes down too
    })
    LS.set('noow-chat-cleared', JSON.stringify(c)); LS.set('noow-chat-last1', JSON.stringify(l1))
    names.forEach(function (n) { var o = lsJ(n, {}); items.forEach(function (it) { delete o[it.key] }); LS.set(n, JSON.stringify(o)) })
    kcSave()
  }
  function callKey(c) { return c.at + '|' + c.phone }
  function deleteCalls(keys) { LS.set('noow-chat-calllog', JSON.stringify(lsJ('noow-chat-calllog', []).filter(function (c) { return !keys[callKey(c)] }))) }
  function editBtn(show, go) {      // "Edit" next to the big title
    var big = root.querySelector('.big'); if (!big || big.querySelector('.edb')) return
    var x = el('button', 'edb', 'Edit'); x.type = 'button'; x.hidden = !show; x.onclick = go; big.appendChild(x)
  }
  // rows: [{el, key, data}]; what: 'chat' or 'call'
  function pickMode(rows, what, first, remove, end) {
    if (!rows.length || root.classList.contains('sel')) return
    root.classList.add('sel'); var on = {}, bar = el('div', 'selb')
    var bc = el('button', null, 'Cancel'), ba = el('button', null, 'Select all'), bd = el('button', 'dl', 'Delete')
    ;[bc, ba, bd].forEach(function (x) { x.type = 'button'; bar.appendChild(x) }); root.appendChild(bar)
    function paint() {
      var n = Object.keys(on).length
      rows.forEach(function (w) { w.el.classList.toggle('on', !!on[w.key]); w.el.setAttribute('aria-selected', String(!!on[w.key])) })
      ba.textContent = n === rows.length ? 'Select none' : 'Select all'; bd.textContent = n ? 'Delete (' + n + ')' : 'Delete'; bd.disabled = !n
    }
    rows.forEach(function (w) {
      w.el.insertBefore(el('span', 'ck'), w.el.firstChild)
      w.el.addEventListener('click', function (e) { e.stopPropagation(); e.preventDefault(); if (on[w.key]) delete on[w.key]; else on[w.key] = 1; paint() }, true)
    })
    bc.onclick = end
    ba.onclick = function () { var all = Object.keys(on).length === rows.length; on = {}; if (!all) rows.forEach(function (w) { on[w.key] = 1 }); paint() }
    bd.onclick = function () {
      var l = rows.filter(function (w) { return on[w.key] }), n = l.length; if (!n) return
      if (!confirm((n === rows.length && n > 1 ? 'Delete all ' + n + ' ' + what + 's' : n === 1 ? 'Delete this ' + what : 'Delete ' + n + ' ' + what + 's') + '?' + (what === 'chat' ? '\n\nOnly on this phone. The other person keeps the messages.' : ''))) return
      remove(l); end()
    }
    if (first) on[first] = 1
    paint()
  }
  css.textContent += '#noow-chat .big{display:flex;align-items:center;justify-content:space-between}#noow-chat .edb{border:0;background:#ffffff1a;color:#fff;font:650 15px system-ui;letter-spacing:0;border-radius:18px;padding:9px 16px}' +
    '#noow-chat .ck{display:none}#noow-chat.sel .row .ck{display:block;flex:none;width:24px;height:24px;border-radius:12px;border:2px solid #ffffff80;box-sizing:border-box;margin:0}#noow-chat.sel .row.on .ck{border-color:#ff3b57;background:#ff3b57 url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 24 24\' fill=\'none\' stroke=\'white\' stroke-width=\'4\' stroke-linecap=\'round\' stroke-linejoin=\'round\'%3E%3Cpath d=\'M6 12.5l4 4 8-9\'/%3E%3C/svg%3E") center/20px no-repeat}' +
    '#noow-chat.sel .row.on{background:#ff3b5722}#noow-chat.sel .row .cb,#noow-chat.sel .tabs,#noow-chat.sel .xrow,#noow-chat.sel .chips,#noow-chat.sel .edb,#noow-chat.sel .srch,#noow-chat.sel .hd .rb,#noow-chat.sel .body>.ghost{display:none}' +
    '#noow-chat .selb{position:absolute;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom) + 14px);z-index:3;display:flex;gap:8px;padding:8px;border-radius:24px;background:#1b1e28;box-shadow:0 8px 30px #000a}#noow-chat .selb button{flex:1;height:48px;border:0;border-radius:18px;background:#ffffff1a;color:#fff;font:650 15px system-ui}#noow-chat .selb .dl{background:#ff3b30}#noow-chat .selb .dl:disabled{opacity:.4}'
  // call history (kept on this phone)
  function logCall(c) {
    try {
      var all = lsJ('noow-chat-calllog', [])
      all.unshift({phone: c.phone, name: c.name || '', pub: c.pub || '', video: !!c.video, dir: c.role, at: c.t0 || Date.now(), dur: c.startAt ? Math.round((Date.now() - c.startAt) / 1000) : 0, missed: c.role === 'in' && !c.accepted})
      LS.set('noow-chat-calllog', JSON.stringify(all.slice(0, 200)))
    } catch (e) {}
  }
  function callsView() {
    view = 'calls'
    var b = mainShell('calls', 'Calls')
    var all = lsJ('noow-chat-calllog', [])
    if (!all.length) b.appendChild(el('p', 'note', 'No calls yet. Open a chat and tap 📞 or 🎥.'))
    var crows = [], pick = function (k) { pickMode(crows, 'call', k, function (l) { var o = {}; l.forEach(function (w) { o[w.key] = 1 }); deleteCalls(o) }, callsView) }
    editBtn(all.length, function () { pick() })
    all.forEach(function (c) {
      var row = el('div', 'row clrow'), av = el('div', 'av'), t = el('div', 't')
      avatarInto(av, c.phone, 0, false, c.name || c.phone)
      var nm = el('b', null, personName(c.phone) !== c.phone ? personName(c.phone) : (c.name || c.phone)); if (c.missed) nm.style.color = '#ff4d6d'
      t.appendChild(nm)
      t.appendChild(el('span', 'ci' + (c.missed ? ' miss' : ''), (c.dir === 'out' ? '↗ Outgoing' : c.missed ? '↙ Missed' : '↙ Incoming') + (c.video ? ' video' : ' voice') + ' call' + (c.dur ? ' · ' + dur(c.dur) : '')))
      var r = el('div'); r.style.cssText = 'display:flex;align-items:center;gap:4px'
      r.appendChild(el('i', null, when(c.at)))
      var cb = el('button', 'cb'); cb.type = 'button'; cb.innerHTML = ICO.phone; cb.setAttribute('aria-label', 'Call back (voice)')
      cb.onclick = function (e) { e.stopPropagation(); pubOf(c.phone).then(function (pk) { startCall(c.phone, c.name || personName(c.phone), pk || c.pub, false) }) }
      r.appendChild(cb)
      row.appendChild(av); row.appendChild(t); row.appendChild(r)
      row.onclick = function () { pubOf(c.phone).then(function (pk) { if (pk) thread(c.phone, c.name || personName(c.phone), false, pk) }) }
      crows.push({el: row, key: callKey(c)})
      holdOn(row, function () {
        if (root.classList.contains('sel')) return
        var m = el('div', 'menu'); m.style.cssText = 'top:auto;bottom:calc(env(safe-area-inset-bottom) + 20px);left:12px'
        var add = function (t, f) { var x = el('button', null, t); x.onclick = function () { m.remove(); if (f) f() }; m.appendChild(x) }
        add('🗑 Delete this call', function () { var o = {}; o[callKey(c)] = 1; deleteCalls(o); callsView() }); add('☑️ Select', function () { pick(callKey(c)) }); add('Cancel'); root.appendChild(m)
      })
      b.appendChild(row)
    })
  }
  function groupsView() {
    view = 'groups'
    var b = mainShell('groups', 'Groups')
    var ng = el('div', 'xrow'); ng.innerHTML = TABI.groups; ng.appendChild(document.createTextNode('New group')); ng.style.color = '#ff6b7d'; ng.onclick = newGroup; b.appendChild(ng)
    var list = el('div'); b.appendChild(list)
    chatItems(false, 'groups').then(function (items) {
      var gs = items.filter(function (it) { return it.kind === 'g' })
      if (!gs.length) list.appendChild(el('p', 'note', 'No groups yet. Make one for family, friends or work.'))
      gs.forEach(function (it) { list.appendChild(chatRow(it, groupsView)) })
    })
  }

  // every chat for the list: people and groups (group messages are hidden inside the 1:1 chats)
  function chatItems(secretOnly, mode) {
    return rpc('noow_chat_inbox').then(function (rows) {
      if (!Array.isArray(rows)) return Promise.reject(rows)
      rememberPeople(rows)
      return Promise.all(rows.map(function (c) { return c.deleted ? '' : decryptFrom(c.pubkey, c.last_body).catch(function () { return '' }) })).then(function (texts) {
        var items = [], gi = {}, last1 = lsJ('noow-chat-last1', {})
        rows.forEach(function (c, i) {
          var t = texts[i], e = unenv(t)
          if (e && e.k === 'g') {
            var g = noteGroup(e, c.at)
            if (!g || g.left) return
            var it = gi[g.id]
            if (!it) { it = gi[g.id] = {kind: 'g', key: 'g:' + g.id, G: g, at: 0, unread: 0, preview: ''}; items.push(it) }
            it.unread += c.unread
            if (c.at >= it.at) { it.at = c.at; it.preview = (c.mine ? 'You' : personName(c.phone)) + ': ' + previewText(e.b) }
            var l1 = last1[c.phone]      // the chat with this person stays in the list with its own last message
            if (l1 || pins()[c.phone] || secrets()[c.phone]) items.push({kind: 'p', key: c.phone, c: c, at: l1 ? l1.at : 0, unread: 0, preview: l1 ? l1.p : ''})
            return
          }
          var pv = c.deleted ? '🚫 Deleted message' : (c.timer ? '⏱ ' : '') + (c.mine ? 'You: ' : '') + previewText(t)
          last1[c.phone] = {at: c.at, p: pv}
          items.push({kind: 'p', key: c.phone, c: c, at: c.at, unread: c.unread, preview: pv})
        })
        LS.set('noow-chat-last1', JSON.stringify(last1))
        var all = groups()
        Object.keys(all).forEach(function (id) { var g = all[id]; if (!g.left && !gi[id]) items.push({kind: 'g', key: 'g:' + id, G: g, at: g.at || g.v || 0, unread: 0, preview: ''}) })
        var seenCall = {}
        lsJ('noow-chat-calllog', []).forEach(function (k) {          // newest first
          if (!k.phone || seenCall[k.phone]) return; seenCall[k.phone] = 1
          var txt = (k.video ? '🎥 ' : '📞 ') + (k.missed ? 'Missed call' : k.dir === 'out' ? 'Outgoing call' : 'Incoming call') + (k.dur ? ' · ' + dur(k.dur) : '')
          var it = items.filter(function (x) { return x.kind === 'p' && x.key === k.phone })[0]
          if (it) { if (k.at > +new Date(it.at || 0)) { it.at = k.at; it.preview = txt } return }
          var cf = (cachedContacts() || {}).found || [], f = cf.filter(function (x) { return x.phone === k.phone })[0] || {}, pk = f.pubkey || k.pub
          if (pk) items.push({kind: 'p', key: k.phone, c: {phone: k.phone, name: f.name || (personName(k.phone) !== k.phone ? personName(k.phone) : k.name), pubkey: pk, avatar_v: f.avatar_v || 0, has_avatar: !!f.has_avatar, blocked: false}, at: k.at, unread: 0, preview: txt})
        })
        var sec = secrets(), pn = pins()
        var unreadAll = items.reduce(function (s, x) { return s + x.unread }, 0)
        var arc = archived()
        items = items.filter(function (x) { return secretOnly ? sec[x.key] : !sec[x.key] && (mode === 'archived' ? arc[x.key] : mode === 'all' ? true : !arc[x.key]) })
        if (mode !== 'groups') items = items.filter(function (x) { return !isCleared(x.key, x.at) })
        items.archivedCount = Object.keys(arc).length
        items.sort(function (a, b) { return (pn[b.key] ? 1 : 0) - (pn[a.key] ? 1 : 0) || +new Date(b.at) - +new Date(a.at) })
        items.unreadAll = unreadAll
        return items
      })
    })
  }
  function holdOn(row, menuFor) {
    var hold = null
    row.addEventListener('contextmenu', function (e) { e.preventDefault(); if (!root.querySelector('.menu')) menuFor() })
    row.addEventListener('touchstart', function () { hold = setTimeout(function () { hold = 'done'; if (!root.querySelector('.menu')) menuFor() }, 550) }, {passive: true})
    row.addEventListener('touchend', function (e) { if (hold === 'done') { e.preventDefault(); hold = null; return } clearTimeout(hold) })
    row.addEventListener('touchmove', function () { clearTimeout(hold) }, {passive: true})
  }
  function chatRow(it, redraw, pick) {
    var row = el('div', 'row'), t = el('div', 't'), av = el('div', 'av')
    if (it.kind === 'g') { av.textContent = '👥'; av.style.background = '#2f3a5c' }
    else avatarInto(av, it.c.phone, it.c.avatar_v, it.c.has_avatar, it.c.name || it.c.phone)
    row.appendChild(av)
    var nm = el('b', null, it.kind === 'g' ? it.G.n : (it.c.name || it.c.phone) + (it.c.blocked ? ' · blocked' : ''))
    t.appendChild(nm)
    t.appendChild(el('span', null, it.preview || (it.kind === 'g' ? it.G.mem.length + ' members' : '')))
    row.appendChild(t)
    var r = el('div'); r.style.textAlign = 'right'; r.appendChild(el('i', null, (pins()[it.key] ? '📌 ' : '') + (it.at ? when(it.at) : '')))
    if (it.unread) { var u = el('div'); u.style.marginTop = '4px'; u.appendChild(el('span', 'u', String(it.unread))); r.appendChild(u) }
    row.appendChild(r)
    row.onclick = function () { if (it.kind === 'g') thread('g:' + it.G.id, it.G.n, false, null, it.G.id); else thread(it.c.phone, it.c.name, it.c.blocked, it.c.pubkey) }
    function menuFor() {
      if (root.classList.contains('sel')) return
      var m = el('div', 'menu'); m.style.top = 'auto'; m.style.bottom = 'calc(env(safe-area-inset-bottom) + 20px)'; m.style.left = '12px'
      m.appendChild(el('div', 'day', it.kind === 'g' ? it.G.n : (it.c.name || it.c.phone)))
      var p = el('button', null, pins()[it.key] ? '📌 Unpin' : '📌 Pin to the top'); p.onclick = function () { m.remove(); togglePin(it.key); redraw && redraw() }
      var s = el('button', null, secrets()[it.key] ? '🔓 Remove from secret chats' : '🔐 Move to secret chats'); s.onclick = function () { m.remove(); toggleSecret(it.key, function () { if (view === 'secret') secretChats(); else inbox() }) }
      var fv = el('button', null, favs()[it.key] ? '💔 Remove from favorites' : '❤️ Add to favorites'); fv.onclick = function () { m.remove(); toggleSet(it.key, 'noow-chat-favs'); redraw && redraw() }
      var ar = el('button', null, archived()[it.key] ? '📤 Unarchive' : '🗄 Archive'); ar.onclick = function () { m.remove(); toggleSet(it.key, 'noow-chat-archived'); redraw && redraw() }
      var c = el('button', null, 'Cancel'); c.onclick = function () { m.remove() }
      m.appendChild(p); m.appendChild(fv); m.appendChild(ar); m.appendChild(s)
      var dl = el('button', null, '🗑 Delete chat'); dl.style.color = '#ff6b7d'
      dl.onclick = function () { m.remove(); if (!confirm('Delete this chat?\n\nOnly on this phone. The other person keeps the messages.')) return; deleteChats([it]); if (view === 'secret') secretChats(); else redraw && redraw() }
      if (pick) { var se = el('button', null, '☑️ Select'); se.onclick = function () { m.remove(); pick(it.key) }; m.appendChild(se) }
      m.appendChild(dl); m.appendChild(c); root.appendChild(m)
    }
    holdOn(row, menuFor)
    return row
  }
  function inbox() {
    view = 'inbox'
    if (me) { LS.set('noow-chat-last', JSON.stringify({phone: me.phone, name: me.name})); kcSave() }
    var b = mainShell('chats', 'Chats')
    var sb = el('div', 'srch'); sb.innerHTML = TABI.search; var q = el('input'); q.placeholder = 'Search'; q.type = 'search'; sb.appendChild(q); b.appendChild(sb)
    q.oninput = function () { draw() }
    if (canReadContacts() && contactsPlugin()) { var cc0 = cachedContacts(); if (!cc0 || Date.now() - cc0.at > 12 * 3600000) syncContacts().catch(function () {}) }
    var chips = el('div', 'chips'), filt = LS.get('noow-chat-filter') || 'all'; b.appendChild(chips)
    ;[['all', 'All'], ['unread', 'Unread'], ['favs', 'Favorites'], ['groups', 'Groups']].forEach(function (f) {
      var x = el('button', null, f[1]); x.type = 'button'; x.setAttribute('aria-pressed', String(f[0] === filt))
      x.onclick = function () { filt = f[0]; LS.set('noow-chat-filter', filt); chips.querySelectorAll('button').forEach(function (y) { y.setAttribute('aria-pressed', String(y === x)) }); draw() }
      chips.appendChild(x)
    })
    var xr = el('div')
    var lk = el('div', 'xrow'); lk.innerHTML = TABI.lock; lk.appendChild(document.createTextNode('Locked chats')); lk.onclick = secretChats
    var ac = el('div', 'xrow'); ac.innerHTML = TABI.arch; ac.appendChild(document.createTextNode('Archived')); var acn = el('i'); ac.appendChild(acn); ac.onclick = archivedView
    xr.appendChild(lk); xr.appendChild(ac); b.appendChild(xr)
    var crows = [], pick = function (k) { pickMode(crows, 'chat', k, function (l) { deleteChats(l.map(function (w) { return w.it })) }, inbox) }
    editBtn(false, function () { pick() })
    var list = el('div'), inboxLoaded = false, lastItems = null; b.appendChild(list)
    function draw() {
      var items = lastItems; if (!items) return
      list.replaceChildren()
      var qq = q.value.trim().toLowerCase(), fv = favs()
      var shown = items.filter(function (it) {
        if (qq && ((it.kind === 'g' ? it.G.n : (it.c.name || '') + ' ' + it.c.phone) + ' ' + (it.preview || '')).toLowerCase().indexOf(qq) < 0) return false
        return filt === 'unread' ? it.unread > 0 : filt === 'groups' ? it.kind === 'g' : filt === 'favs' ? !!fv[it.key] : true
      })
      acn.textContent = items.archivedCount ? String(items.archivedCount) : ''; ac.hidden = !items.archivedCount
      if (!items.length && !qq) { if (canReadContacts()) { list.appendChild(el('p', 'note', 'No messages yet. Write to one of your contacts:')); contactsBlock(list, false, true) } else list.appendChild(el('p', 'note', 'No messages yet. Tap ＋ at the top to write to a contact or a phone number.')) }
      else if (!shown.length) list.appendChild(el('p', 'note', qq ? 'Nothing found.' : filt === 'unread' ? 'No unread chats. 👍' : filt === 'favs' ? 'No favorites. Hold a chat → ❤️ Add to favorites.' : 'No groups yet. Tap ⋯ → New group.'))
      crows = shown.map(function (it) { var w = {key: it.key, it: it, el: chatRow(it, load, pick)}; list.appendChild(w.el); return w })
      var eb = root.querySelector('.edb'); if (eb) eb.hidden = !shown.length
    }
    maybeInstallCard(b)
    pushCard(b); setupPush(false)
    if (!me.keyUp) loadKeys().then(function (kp) {      // accounts made before encryption: upload the key once
      rpc('noow_chat_register', {p_phone: me.phone, p_name: me.name, p_pubkey: kp.pub}).then(function (r) {
        if (r && r.phone) { me.keyUp = true; LS.set('noow-chat-me', JSON.stringify(me)) }
      })
    })
    function load() {
      chatItems(false).then(function (items) {
        if (view !== 'inbox') return
        if (root.querySelector('.menu') || root.classList.contains('sel')) return      // do not redraw under an open menu
        lastItems = items; draw()
        var unread = items.unreadAll
        if (unread > lastUnread && inboxLoaded) beep('msg')
        inboxLoaded = true
        lastUnread = unread; badge.hidden = unread <= 0; badge.textContent = String(unread)
        var tbb = root.querySelector('.tabs button[aria-current] .tb'); if (tbb) { tbb.hidden = !unread; tbb.textContent = String(unread) } else if (unread) { var cb0 = root.querySelectorAll('.tabs button')[2]; if (cb0) cb0.appendChild(el('i', 'tb', String(unread))) }
        badgeSet(unread)
        try { var PN = pushPlugin(); if (PN && PN.removeAllDeliveredNotifications && !unread) PN.removeAllDeliveredNotifications() } catch (e) {}
      }, function (rows) {
        if (view !== 'inbox') return
        if (rows && rows.httpStatus === 401) return movedView()
        if (!list.childNodes.length) list.replaceChildren(el('p', 'err', errText(rows)))
      })
    }
    load(); timer = setInterval(load, 8000)
  }

  /* ---------- phone contacts: who of my contacts uses NooW Chat (only fingerprints of numbers go to the server) ---------- */
  function contactsPlugin() { try { return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Contacts } catch (e) { return null } }
  function canReadContacts() { return !!contactsPlugin() || !!(navigator.contacts && navigator.contacts.select) }
  function myCC() {
    var best = ''
    CODES.forEach(function (c) { if (c[0] && me && me.phone.indexOf(c[0]) === 0 && c[0].length > best.length) best = c[0] })
    return best || LS.get('noow-chat-cc') || '+383'
  }
  function contactNumber(num) {
    var t = String(num || '').replace(/\(0\)/g, '').replace(/[^\d+]/g, ''), cc = myCC(), d = cc.slice(1)      // +49 (0) 151 ... -> +49151...
    if (!t) return null
    if (!/^(\+|00)/.test(t)) t = t.indexOf(d) === 0 && t.length >= d.length + 8 ? '+' + t : cc + t.replace(/^0+/, '')      // 38344123456 saved without +
    var p = normPhone(t)
    // old Kosovo mobile numbers (before +383): +377 44/45 and +386 43/49
    return p && p.replace(/^\+377(4[45]\d{6})$/, '+383$1').replace(/^\+386(4[39]\d{6})$/, '+383$1')
  }
  function readContacts() {
    var p = contactsPlugin()
    if (p) {
      return Promise.resolve(p.requestPermissions ? p.requestPermissions() : null).then(function () {
        return p.getContacts({projection: {name: true, phones: true}})
      }).then(function (r) {
        return ((r && r.contacts) || []).map(function (c) {
          var n = c.name || {}
          return {name: n.display || [n.given, n.family].filter(Boolean).join(' ') || '', phones: (c.phones || []).map(function (x) { return x.number })}
        })
      })
    }
    return navigator.contacts.select(['name', 'tel'], {multiple: true}).then(function (list) {
      return (list || []).map(function (c) { return {name: (c.name && c.name[0]) || '', phones: c.tel || []} })
    })
  }
  function sha(t) { return subtle.digest('SHA-256', te.encode(t)).then(hex) }
  function matchAll(hs) {       // big phone books in parts
    var out = [], i = 0
    function next() {
      return rpc('noow_chat_match', {p_hashes: hs.slice(i, i += 2000)}).then(function (rows) {
        if (!Array.isArray(rows)) return out.length ? out : rows
        out = out.concat(rows); return i < hs.length ? next() : out
      })
    }
    return next()
  }
  function syncContacts() {
    return readContacts().then(function (list) {
      var byPhone = {}
      list.forEach(function (c) { c.phones.forEach(function (n) { var p = contactNumber(n); if (p && p !== me.phone && !byPhone[p]) byPhone[p] = c.name || p }) })
      var phones = Object.keys(byPhone)
      return Promise.all(phones.map(sha)).then(function (hs) {
        var h2p = {}; hs.forEach(function (h, i) { h2p[h] = phones[i] })
        return matchAll(hs).then(function (rows) {
          if (!Array.isArray(rows)) throw rows || {error: 'offline'}
          var found = rows.map(function (u) { return {phone: u.phone, name: byPhone[u.phone] || u.name, chatName: u.name, pubkey: u.pubkey, avatar_v: u.avatar_v, has_avatar: u.has_avatar} })
          var on = {}; found.forEach(function (f) { on[f.phone] = 1 })
          var others = phones.filter(function (p) { return !on[p] }).map(function (p) { return {phone: p, name: byPhone[p]} })
          found.sort(function (a, b) { return a.name.localeCompare(b.name) }); others.sort(function (a, b) { return a.name.localeCompare(b.name) })
          var data = {at: Date.now(), found: found, others: others}
          LS.set('noow-chat-contacts', JSON.stringify(data))
          return data
        })
      })
    })
  }
  function cachedContacts() { try { return JSON.parse(LS.get('noow-chat-contacts') || 'null') } catch (e) { return null } }
  function invite(c) {
    var text = 'Hi! I use NooW Chat (encrypted chat and calls). Get it here: ' + SITE + '/chat/'
    if (navigator.share) navigator.share({text: text}).catch(function () {})
    else location.href = 'sms:' + c.phone + '?&body=' + encodeURIComponent(text)
  }
  function contactRow(c, on) {
    var row = el('div', 'row'), t = el('div', 't'), av = el('div', 'av')
    avatarInto(av, c.phone, c.avatar_v || 0, !!c.has_avatar, c.name || c.phone)
    t.appendChild(el('b', null, c.name || c.phone)); t.appendChild(el('span', null, on ? (c.chatName && c.chatName !== c.name ? '~' + c.chatName + ' · ' : '') + c.phone : c.phone))
    row.appendChild(av); row.appendChild(t)
    if (on) row.onclick = function () { if (!c.pubkey) { alert(ERR.no_key); return } thread(c.phone, c.name, false, c.pubkey) }
    else { var bt = el('button', 'pass', 'Invite'); bt.type = 'button'; bt.style.height = '34px'; bt.onclick = function (e) { e.stopPropagation(); invite(c) }; row.appendChild(bt) }
    return row
  }
  function contactsBlock(container, autoLoad, small) {      // small = in the chat list: only people who already use NooW
    var box = el('div'); container.appendChild(box)
    var search = el('input'); search.placeholder = 'Search'; search.type = 'search'
    var sbox = el('div', 'srch'); sbox.style.marginTop = '18px'; sbox.innerHTML = TABI.search; sbox.appendChild(search)
    var list = el('div')
    function render(data) {
      box.replaceChildren()
      if (!data) {
        if (!canReadContacts()) return
        var bt = el('button', 'primary', '📇 Find my contacts on NooW Chat'); bt.type = 'button'; bt.style.marginTop = '0'
        bt.onclick = load; box.appendChild(bt); return
      }
      if (!small) box.appendChild(sbox); box.appendChild(list)
      function draw() {
        var q = search.value.trim().toLowerCase(), m = function (c) { return !q || (c.name || '').toLowerCase().indexOf(q) >= 0 || c.phone.indexOf(q.replace(/\s/g, '')) >= 0 }
        list.replaceChildren()
        var f = data.found.filter(m), o = data.others.filter(m)
        if (!f.length && !q) list.appendChild(el('p', 'note', 'None of your contacts uses NooW yet.'))
        f.forEach(function (c) { list.appendChild(contactRow(c, true)) })
        if (small) return
        if (q && o.length) { list.appendChild(el('div', 'cdt', 'Not on NooW yet')); o.slice(0, 20).forEach(function (c) { list.appendChild(contactRow(c, false)) }) }
        if (q && !o.length && !f.length) list.appendChild(el('p', 'note', 'Nothing found.'))
      }
      search.oninput = draw; draw()
      var total = data.found.length + data.others.length
      if (small) return
      if (contactsPlugin() && total < 40) {
        var lim = el('p', 'note', '📇 Only ' + total + ' contacts were transferred. If you have more, the iPhone gave NooW Chat only some of them. To transfer all: iPhone Settings → Apps → NooW Chat → Contacts → Full Access, then come back here.')
        box.insertBefore(lim, list)
        var os = el('button', 'ghost', '⚙ Open iPhone Settings'); os.type = 'button'; os.onclick = function () { location.href = 'app-settings:' }; box.insertBefore(os, list)
      }
      if (canReadContacts()) { var rf = el('button', 'ghost', '🔄 Refresh contacts'); rf.type = 'button'; rf.onclick = load; box.appendChild(rf) }
    }
    function load() {
      box.replaceChildren(el('p', 'note', 'Looking for your contacts on NooW Chat…'))
      syncContacts().then(render, function () { box.replaceChildren(el('p', 'err', 'Allow access to Contacts in the phone settings (Settings → NooW Chat → Contacts).')) })
    }
    var c = cachedContacts()
    render(c)
    if (autoLoad && canReadContacts() && contactsPlugin()) { if (!c) load(); else if (Date.now() - c.at > 600000) quiet() }   // always fresh: old numbers go away
    function quiet() { syncContacts().then(render, function () {}) }
  }

  function newChat() {
    view = 'new'
    var b = frame('Contacts', null, inbox)
    b.appendChild(el('label', null, 'Write to a phone number'))
    var ph = phoneInput(); b.appendChild(ph.el)
    var err = el('p', 'err'); b.appendChild(err)
    var go = el('button', 'primary', 'Open chat'); go.type = 'button'; b.appendChild(go)
    var inv = el('button', 'ghost', 'Invite to NooW'); inv.type = 'button'; inv.hidden = true; b.appendChild(inv)
    var ng = el('button', 'ghost', '👥 New group'); ng.type = 'button'; ng.onclick = newGroup; b.appendChild(ng)
    contactsBlock(b, true)
    inv.onclick = function () {
      var text = 'I use NooW for radars, parking and chat. Get it here: ' + SITE
      if (navigator.share) navigator.share({text: text}).catch(function () {})
      else { try { navigator.clipboard.writeText(text) } catch (e) {} err.textContent = 'Invite text copied.' }
    }
    go.onclick = function () {
      go.disabled = true; err.textContent = ''; inv.hidden = true
      rpc('noow_chat_lookup', {p_phone: ph.value()}).then(function (r) {
        go.disabled = false
        if (!r || r.error || r.httpStatus) { err.textContent = errText(r); return }
        if (r.phone === me.phone) { err.textContent = 'This is your own number.'; return }
        if (!r.exists) { err.textContent = ERR.no_user; inv.hidden = false; return }
        if (!r.pubkey) { err.textContent = ERR.no_key; return }
        thread(r.phone, r.name, false, r.pubkey)
      })
    }
  }

  /* ---------- photos & videos: encrypted on the phone, the server only keeps locked pieces ---------- */
  var MEDIA_MARK = '\u0001', PART = 600000, MAX_VIDEO = 25 * 1024 * 1024
  function isMedia(t) { return typeof t === 'string' && t.charAt(0) === MEDIA_MARK }
  function mediaInfo(t) { try { return JSON.parse(t.slice(1)) } catch (e) { return null } }
  function fileBytes(f) { return f.arrayBuffer ? f.arrayBuffer() : new Promise(function (ok, bad) { var r = new FileReader(); r.onload = function () { ok(r.result) }; r.onerror = bad; r.readAsArrayBuffer(f) }) }
  function canvasOf(src, max) {
    var w = src.videoWidth || src.naturalWidth || src.width, h = src.videoHeight || src.naturalHeight || src.height
    var sc = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(w * sc)); c.height = Math.max(1, Math.round(h * sc))
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height)
    return c
  }
  function loadImage(f) { return new Promise(function (ok, bad) { var i = new Image(), u = URL.createObjectURL(f); i.onload = function () { ok(i) }; i.onerror = bad; i.src = u }) }
  function videoThumb(f) {
    return new Promise(function (ok) {
      var v = document.createElement('video'), u = URL.createObjectURL(f), done = false
      function fin(x) { if (done) return; done = true; URL.revokeObjectURL(u); ok(x) }
      v.muted = true; v.playsInline = true; v.preload = 'metadata'; v.src = u
      v.onloadeddata = function () { try { v.currentTime = Math.min(0.5, (v.duration || 1) / 3) } catch (e) { fin(null) } }
      v.onseeked = function () { try { var c = canvasOf(v, 120); fin({th: c.toDataURL('image/jpeg', .55), w: v.videoWidth, h: v.videoHeight, d: Math.round(v.duration || 0)}) } catch (e) { fin(null) } }
      v.onerror = function () { fin(null) }
      setTimeout(function () { fin(null) }, 6000)
    })
  }
  // returns the message text (marker + JSON) after uploading the encrypted file
  function uploadMedia(to, file, onProgress) {
    var isVid = /^video\//.test(file.type), isAud = /^audio\//.test(file.type)
    var prep = isAud ? fileBytes(file).then(function (bytes) { return {bytes: bytes, meta: {d: Math.round(file.voiceSecs || 0)}, mime: file.type || 'audio/mp4'} }) : isVid
      ? (file.size > MAX_VIDEO ? Promise.reject({error: 'too_big'}) : Promise.all([fileBytes(file), videoThumb(file)]).then(function (r) { return {bytes: r[0], meta: r[1] || {}, mime: file.type || 'video/mp4'} }))
      : loadImage(file).then(function (img) {
          var big = canvasOf(img, 1600), th = canvasOf(img, 120).toDataURL('image/jpeg', .55)
          return new Promise(function (ok) { big.toBlob(ok, 'image/jpeg', .82) }).then(function (blob) { return fileBytes(blob) })
            .then(function (bytes) { return {bytes: bytes, meta: {th: th, w: big.width, h: big.height}, mime: 'image/jpeg'} })
        })
    return prep.then(function (p) {
      return subtle.generateKey({name: 'AES-GCM', length: 256}, true, ['encrypt']).then(function (key) {
        var iv = crypto.getRandomValues(new Uint8Array(12))
        return Promise.all([subtle.encrypt({name: 'AES-GCM', iv: iv}, key, p.bytes), subtle.exportKey('raw', key)]).then(function (r) {
          var data = b64(r[0]), parts = []
          for (var i = 0; i < data.length; i += PART) parts.push(data.slice(i, i + PART))
          return rpc('noow_chat_media_begin', {p_to: to, p_size: data.length, p_chunks: parts.length}).then(function (m) {
            if (!m || !m.id) throw m || {error: 'offline'}
            var n = 0
            function next() {
              if (n >= parts.length) return Promise.resolve()
              var k = n
              return rpc('noow_chat_media_put', {p_id: m.id, p_n: k, p_data: parts[k]}).then(function (x) {
                if (!x || !x.ok) throw x || {error: 'offline'}
                n++; onProgress && onProgress(n / parts.length); return next()
              })
            }
            return next().then(function () {
              return MEDIA_MARK + JSON.stringify({m: isAud ? 'aud' : isVid ? 'vid' : 'img', id: m.id, n: parts.length, k: b64(r[1]), iv: b64(iv), mime: p.mime,
                size: p.bytes.byteLength, th: p.meta.th || '', w: p.meta.w || 0, h: p.meta.h || 0, d: p.meta.d || 0})
            })
          })
        })
      })
    })
  }
  var mediaCache = {}
  function mediaSent(id, msg, n) {
    rpc('noow_chat_media_sent', {p_id: id, p_msg: msg}).then(function (r) { if (!(r && r.ok) && (!r || r.error === 'offline') && (n || 0) < 3) setTimeout(function () { mediaSent(id, msg, (n || 0) + 1) }, 4000) }, function () {})
  }
  function downloadMedia(info, onProgress) {
    if (mediaCache[info.id]) return mediaCache[info.id]
    var parts = [], n = 0
    function next() {
      if (n >= info.n) return Promise.resolve()
      return rpc('noow_chat_media_get', {p_id: info.id, p_n: n}).then(function (x) {
        if (!x || typeof x.d !== 'string') throw x || {error: 'offline'}
        parts.push(x.d); n++; onProgress && onProgress(n / info.n); return next()
      })
    }
    mediaCache[info.id] = next().then(function () {
      return subtle.importKey('raw', unb64(info.k), {name: 'AES-GCM'}, false, ['decrypt'])
    }).then(function (key) { return subtle.decrypt({name: 'AES-GCM', iv: unb64(info.iv)}, key, unb64(parts.join(''))) })
      .then(function (pt) { return URL.createObjectURL(new Blob([pt], {type: info.mime})) })
    mediaCache[info.id].catch(function () { delete mediaCache[info.id] })
    return mediaCache[info.id]
  }
  // a photo in full screen: two fingers or two quick taps make it bigger, one tap closes it (only the photo grows, never the app)
  function photoView(url) {
    var o = el('div', 'phv'), im = el('img'); im.src = url; im.alt = ''; im.draggable = false
    o.style.cssText = 'position:fixed;inset:0;z-index:100006;background:#000;overflow:hidden;touch-action:none'; im.style.cssText = 'width:100%;height:100%;object-fit:contain;transform-origin:0 0;user-select:none;-webkit-user-select:none;pointer-events:none'
    o.appendChild(im); document.body.appendChild(o)
    var z = 1, x = 0, y = 0, on = {}, moved = false, many = false, tapAt = 0, timer
    function draw() { var w = innerWidth, h = innerHeight; x = Math.min(0, Math.max(w - w * z, x)); y = Math.min(0, Math.max(h - h * z, y)); im.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + z + ')' }
    function zoom(to, cx, cy) { to = Math.min(5, Math.max(1, to)); x = cx - (cx - x) * to / z; y = cy - (cy - y) * to / z; z = to; draw() }
    function mid() { var k = Object.keys(on), a = on[k[0]], b = on[k[1]] || a; return {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y), n: k.length} }
    o.onpointerdown = function (e) { if (!Object.keys(on).length) { moved = false; many = false } on[e.pointerId] = {x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY}; if (Object.keys(on).length > 1) many = true; try { o.setPointerCapture(e.pointerId) } catch (x) {} }
    o.onpointermove = function (e) {
      var p = on[e.pointerId]; if (!p) return
      var a = mid(); p.x = e.clientX; p.y = e.clientY; var b = mid()
      if (Math.hypot(p.x - p.x0, p.y - p.y0) > 8) moved = true
      if (b.n === 2) { x += b.x - a.x; y += b.y - a.y; zoom(z * (a.d ? b.d / a.d : 1), b.x, b.y) } else if (z > 1) { x += b.x - a.x; y += b.y - a.y; draw() }
    }
    o.onpointerup = function (e) {
      if (!on[e.pointerId]) return
      delete on[e.pointerId]; if (moved || many || Object.keys(on).length) return
      if (Date.now() - tapAt < 300) { clearTimeout(timer); tapAt = 0; zoom(z > 1 ? 1 : 2.5, e.clientX, e.clientY) } else { tapAt = Date.now(); timer = setTimeout(function () { o.remove() }, 300) }
    }
    o.onpointercancel = function (e) { delete on[e.pointerId] }
  }
  function mediaBubble(info, x) {
    var box = el('div', 'mb'); x.appendChild(box)
    var ratio = info.w && info.h ? info.h / info.w : .75
    box.style.cssText = 'position:relative;width:min(62vw,240px);height:' + Math.round(Math.min(320, Math.max(120, 240 * ratio))) + 'px;border-radius:12px;overflow:hidden;background:#000 center/cover no-repeat;margin:-2px -4px 4px'
    if (info.th) box.style.backgroundImage = 'url("' + info.th + '")'
    var label = el('div', null, info.m === 'vid' ? '▶' : '')
    label.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;font:800 34px system-ui;color:#fff;text-shadow:0 2px 8px #000'
    box.appendChild(label)
    var size = el('span', null, (info.size / 1048576).toFixed(1) + ' MB'); size.style.cssText = 'position:absolute;left:8px;bottom:6px;font:700 11px system-ui;background:#0009;border-radius:8px;padding:2px 6px'
    box.appendChild(size)
    function show() {
      label.textContent = '0%'
      downloadMedia(info, function (p) { label.textContent = Math.round(p * 100) + '%' }).then(function (url) {
        label.textContent = ''; size.remove()
        if (info.m === 'vid') {
          var v = el('video'); v.controls = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.src = url
          v.style.cssText = 'width:100%;height:100%;object-fit:contain;background:#000'; box.style.backgroundImage = ''; box.appendChild(v); v.play && v.play().catch(function () {})
        } else {
          box.style.backgroundImage = 'url("' + url + '")'
          box.onclick = function () { photoView(url) }
        }
      }, function () { label.textContent = '⚠️' })
    }
    if (info.m === 'img' && info.size < 3000000) show()
    else box.onclick = function () { box.onclick = null; show() }
  }
  function lastSeenText(r) {
    if (r.typing) return 'typing…'
    if (r.online) return 'online'
    if (r.last_seen) return 'last seen ' + (new Date(r.last_seen).toDateString() === new Date().toDateString() ? 'today ' : dayLabel(r.last_seen) + ' ') + hhmm(r.last_seen)
    return ''
  }
  var TIMERS = [[0, 'Off'], [60, '1 minute'], [3600, '1 hour'], [86400, '24 hours'], [604800, '7 days']]
  function timerLabel(s) { var t = TIMERS.filter(function (x) { return x[0] === s })[0]; return t ? t[1] : '' }

  /* ---------- extra message kinds (inside the encrypted text, the server sees nothing) ---------- */
  var ENV = '\u0002', REACTS = ['❤️', '😂', '👍', '😮', '😢', '🙏']
  function env(o) { return ENV + JSON.stringify(o) }
  function unenv(t) { if (typeof t === 'string' && t.charAt(0) === ENV) { try { return JSON.parse(t.slice(1)) } catch (e) {} } return null }
  function lsJ(k, d) { try { var v = JSON.parse(LS.get(k) || 'null'); return v == null ? d : v } catch (e) { return d } }
  function groups() { return lsJ('noow-chat-groups', {}) }
  function saveGroup(g) { var all = groups(), o = all[g.id] || {}; for (var k in g) o[k] = g[k]; all[g.id] = o; LS.set('noow-chat-groups', JSON.stringify(all)); return o }
  function noteGroup(o, at) {      // a group message seen anywhere: remember the group, newest name/members win
    if (!o || o.k !== 'g' || !o.g) return null
    var g = groups()[o.g]
    if (g && g.left) return g
    if (!g || (at || 0) >= (g.v || 0)) g = saveGroup({id: o.g, n: o.n || 'Group', mem: o.mem || [], v: at || 0})
    if (at && at > (g.at || 0)) g = saveGroup({id: o.g, at: at})
    return g
  }
  function pins() { return lsJ('noow-chat-pins', {}) }
  function secrets() { return lsJ('noow-chat-secretchats', {}) }
  function stars() { return lsJ('noow-chat-stars', []) }
  var pubCache = lsJ('noow-chat-pubs', {})
  var pubAt = {}
  function pubOf(phone, fresh) {
    if (pubCache[phone] && !fresh && Date.now() - (pubAt[phone] || 0) < 60000) return Promise.resolve(pubCache[phone])
    return rpc('noow_chat_lookup', {p_phone: phone}).then(function (r) {
      if (r && r.pubkey) { pubAt[phone] = Date.now(); pubCache[phone] = r.pubkey; LS.set('noow-chat-pubs', JSON.stringify(pubCache)); if (r.name) nameCache[phone] = r.name }
      return (r && r.pubkey) || pubCache[phone]      // no connection: the saved key
    })
  }
  var nameCache = lsJ('noow-chat-names', {})
  function personName(phone) {
    if (phone === me.phone) return 'You'
    var c = cachedContacts(); if (c) { var f = c.found.concat(c.others).filter(function (x) { return x.phone === phone })[0]; if (f && f.name) return f.name }
    return nameCache[phone] || phone
  }
  function rememberPeople(rows) {
    rows.forEach(function (c) { if (c.pubkey) pubCache[c.phone] = c.pubkey; if (c.name) nameCache[c.phone] = c.name })
    LS.set('noow-chat-pubs', JSON.stringify(pubCache)); LS.set('noow-chat-names', JSON.stringify(nameCache))
  }
  function previewText(t) {
    var o = unenv(t)
    if (o) {
      if (o.k === 'g') return '👥 ' + (o.n || 'Group') + ': ' + previewText(o.b)
      if (o.k === 'react') return o.e ? 'Reacted ' + o.e : 'Removed a reaction'
      if (o.k === 'reply') return '↩ ' + o.t
      if (o.k === 'sys') return o.t
      if (o.k === 'loc') return o.live ? '🔴 Live location' : '📍 Location'
      if (o.k === 'once') return '📸 View-once photo'
      if (o.k === 'opened') return '📸 Photo opened'
      return ''
    }
    if (!isMedia(t)) return t
    var m = mediaInfo(t); return m && m.m === 'vid' ? '🎥 Video' : m && m.m === 'aud' ? '🎤 Voice message' + (m.d ? ' (' + dur(m.d) + ')' : '') : '📷 Photo'
  }
  function dur(s) { s = Math.round(s || 0); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2) }
  function voiceBubble(info, x) {
    var box = el('div', 'vc'), pl = el('button', 'vp', '▶'), bars = el('div', 'vb'), tm = el('span', null, dur(info.d))
    pl.type = 'button'
    for (var i = 0; i < 26; i++) { var s = el('i'); s.style.height = (6 + Math.round(Math.abs(Math.sin(i * 1.7 + (info.size % 7))) * 18)) + 'px'; bars.appendChild(s) }
    box.appendChild(pl); box.appendChild(bars); box.appendChild(tm); x.appendChild(box)
    var au = null
    pl.onclick = function (e) {
      e.stopPropagation()
      if (au) { if (au.paused) au.play(); else au.pause(); return }
      pl.textContent = '…'
      downloadMedia(info).then(function (url) {
        unlockAudio(); au = new Audio(url); au.playsInline = true
        au.onplay = function () { pl.textContent = '❚❚' }; au.onpause = au.onended = function () { pl.textContent = '▶' }
        au.ontimeupdate = function () { var p = au.duration ? au.currentTime / au.duration : 0, n = Math.round(p * 26);
          [].forEach.call(bars.children, function (b, k) { b.className = k < n ? 'on' : '' }); tm.textContent = dur(au.currentTime || 0) }
        au.play().catch(function () { pl.textContent = '▶' })
      }, function () { pl.textContent = '⚠️' })
    }
  }
  css.textContent += '#noow-chat .vc{display:flex;align-items:center;gap:8px;min-width:200px;margin-bottom:2px}#noow-chat .vp{width:36px;height:36px;border-radius:18px;border:0;background:#ffffff26;color:#fff;font:800 14px system-ui;flex:none}' +
    '#noow-chat .vb{display:flex;align-items:center;gap:2px;flex:1;height:26px}#noow-chat .vb i{display:block;width:3px;border-radius:2px;background:#ffffff66}#noow-chat .vb i.on{background:#fff}#noow-chat .vc span{font:600 11px system-ui;color:#ffffffb0}' +
    '#noow-chat .qt{border-left:3px solid #ff6b7d;background:#00000033;border-radius:8px;padding:5px 8px;margin:0 0 5px;font-size:12.5px;color:#e8e8ee;max-height:52px;overflow:hidden}#noow-chat .qt b{display:block;color:#ff8a9a;font-size:11.5px}' +
    '#noow-chat .rx{display:inline-flex;gap:2px;align-items:center;background:#1d2231;border:1px solid #333847;border-radius:12px;padding:1px 6px;font-size:13px;margin:-4px 0 2px;align-self:flex-start}#noow-chat .m.me + .rx{align-self:flex-end}' +
    '#noow-chat .rx b{font:700 11px system-ui;color:#c8ccd6;margin-left:2px}#noow-chat .who{display:block;font:800 12px system-ui;color:#ff8a9a;margin-bottom:2px}' +
    '#noow-chat .emo{display:flex;justify-content:space-around;padding:8px 6px;border-bottom:1px solid #333847}#noow-chat .emo button{width:auto;padding:4px 6px;font-size:26px;background:none;border:0}#noow-chat .emo button[aria-pressed=true]{background:#ffffff22;border-radius:12px}' +
    '#noow-chat .rbar{display:flex;align-items:center;gap:8px;padding:8px 12px;background:#1b2030;border-top:1px solid #262a36}#noow-chat .rbar .qt{flex:1;margin:0}#noow-chat .rbar button{border:0;background:none;color:#fff;font:700 18px system-ui}' +
    '#noow-chat .rec{flex:1;display:flex;align-items:center;gap:10px;font:700 15px system-ui;color:#ff6b7d}#noow-chat .rec i{width:10px;height:10px;border-radius:5px;background:#ff2d46;animation:nrec 1s infinite}@keyframes nrec{50%{opacity:.2}}' +
    '#noow-chat .row .pin{font-size:12px;margin-left:4px}#noow-chat .chk{display:flex;align-items:center;gap:10px;padding:10px 6px;border-bottom:1px solid #1f2330}#noow-chat .chk input{width:22px;height:22px;flex:none}'

  /* ---------- location in chat (current or live) ---------- */
  var TT_KEY = (cfg && cfg.tomtomKey) || ''
  function staticMap(lat, lng, w, h) {
    return 'https://api.tomtom.com/map/1/staticimage?key=' + TT_KEY + '&zoom=15&center=' + lng.toFixed(5) + ',' + lat.toFixed(5) +
      '&format=png&layer=basic&style=night&width=' + w + '&height=' + h
  }
  var lastFix = null
  function keepFix(x) { lastFix = {lat: x.coords.latitude, lng: x.coords.longitude, acc: x.coords.accuracy, at: Date.now()} }
  function myPos() {
    if (lastFix && Date.now() - lastFix.at < 60000) return Promise.resolve(lastFix)
    var p = window.RK_POS
    if (p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Date.now() - (p.at || p.t || Date.now()) < 30000) return Promise.resolve({lat: p.lat, lng: p.lon, acc: p.accuracy || 20})
    return new Promise(function (ok, bad) {
      if (!navigator.geolocation) return bad(Error('no_gps'))
      navigator.geolocation.getCurrentPosition(function (x) { keepFix(x); ok(lastFix) }, bad, {enableHighAccuracy: true, timeout: 15000, maximumAge: 10000})
    })
  }
  // my live sharing: kept on the phone, sent every 20 s while NooW (radar or chat) is open
  function liveShares() { var o = lsJ('noow-chat-live-out', {}), now = Date.now(), ch = false; for (var k in o) if (o[k].until < now) { delete o[k]; ch = true } if (ch) LS.set('noow-chat-live-out', JSON.stringify(o)); return o }
  var liveTick = null, liveWatch = null
  function livePush(fix) {
    var o = liveShares(), ks = Object.keys(o)
    if (!ks.length || !me) { clearInterval(liveTick); liveTick = null; if (liveWatch != null) { navigator.geolocation.clearWatch(liveWatch); liveWatch = null } return }
    if (liveWatch == null && navigator.geolocation && !window.RK_POS) liveWatch = navigator.geolocation.watchPosition(keepFix, function () {}, {enableHighAccuracy: true, maximumAge: 15000})
    ;(fix ? Promise.resolve(fix) : myPos()).then(function (p) {
      var data = JSON.stringify({lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6), acc: Math.round(p.acc || 0), at: Date.now()})
      ks.forEach(function (ph) {
        safePub(ph, true).then(function (pk) { if (!pk) return; return encryptFor(pk, data).then(function (body) {
          rpc('noow_chat_live_put', {p_to: ph, p_data: body, p_minutes: o[ph].first ? Math.ceil((o[ph].until - Date.now()) / 60000) : null})
          if (o[ph].first) { var o2 = liveShares(); if (o2[ph]) { delete o2[ph].first; LS.set('noow-chat-live-out', JSON.stringify(o2)) } }
        }) })
      })
    }, function () {})
  }
  function liveStart(phones, minutes, fix) {
    var o = liveShares(), until = Date.now() + minutes * 60000
    phones.forEach(function (p) { o[p] = {until: until, first: true} })
    LS.set('noow-chat-live-out', JSON.stringify(o))
    livePush(fix); if (!liveTick) liveTick = setInterval(livePush, 20000)
    return until
  }
  function liveStop(phones) {
    var o = liveShares(); phones.forEach(function (p) { delete o[p]; rpc('noow_chat_live_stop', {p_to: p}) }); LS.set('noow-chat-live-out', JSON.stringify(o))
  }
  setTimeout(function () { if (Object.keys(liveShares()).length && !liveTick) { livePush(); liveTick = setInterval(livePush, 20000) } }, 3000)
  function locBubble(e, m, x, ctx) {
    var box = el('div', 'loc')
    var img = el('div', 'lm'); img.style.backgroundImage = 'url("' + staticMap(e.lat, e.lng, 480, 260) + '")'; img.appendChild(el('span', 'pin', '📍'))
    box.appendChild(img)
    var live = e.live && e.until > Date.now(), cap = el('div', 'lc')
    cap.textContent = e.live ? (live ? '🔴 Live location · until ' + hhmm(e.until) : '📍 Live location ended') : '📍 Location'
    box.appendChild(cap)
    if (m.mine && live) {
      var st = el('button', null, 'Stop sharing'); st.type = 'button'
      st.onclick = function (ev) { ev.stopPropagation(); liveStop(ctx.targets()); cap.textContent = '📍 Live location ended'; st.remove() }
      box.appendChild(st)
    }
    box.onclick = function () { mapView(e, m, ctx) }
    x.appendChild(box)
  }
  function loadLeaflet() {
    if (window.L && window.L.map) return Promise.resolve(window.L)
    return new Promise(function (ok, bad) {
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/assets/leaflet.css'; document.head.appendChild(l)
      var s = document.createElement('script'); s.src = '/assets/leaflet.js'; s.onload = function () { ok(window.L) }; s.onerror = bad; document.head.appendChild(s)
    })
  }
  function mapView(e, m, ctx) {
    var o = el('div', 'mapv'), mp = el('div', 'mapc'), bar = el('div', 'mapb'), info = el('div', 'mapi')
    var cl = el('button', null, '✕'), nav = el('button', null, '🧭 Navigate'); cl.type = nav.type = 'button'
    bar.appendChild(cl); bar.appendChild(info); bar.appendChild(nav); o.appendChild(mp); o.appendChild(bar); root.appendChild(o)
    var who = m.mine ? 'You' : ctx.name(m.from), pos = {lat: e.lat, lng: e.lng}, poll = null
    info.textContent = who + (e.live ? ' · live' : '')
    cl.onclick = function () { clearInterval(poll); o.remove() }
    nav.onclick = function () { var u = (isIOS() ? 'https://maps.apple.com/?daddr=' : 'https://www.google.com/maps/dir/?api=1&destination=') + pos.lat + ',' + pos.lng; if (isNative()) window.open(u, '_system'); else location.href = u }
    loadLeaflet().then(function (L) {
      var map = L.map(mp, {zoomControl: false, attributionControl: false}).setView([pos.lat, pos.lng], 15)
      L.tileLayer('https://api.tomtom.com/map/1/tile/basic/night/{z}/{x}/{y}.png?key=' + TT_KEY + '&tileSize=256', {maxZoom: 19}).addTo(map)
      var icon = L.divIcon({className: 'nc-pin', html: '<div>' + initial(who) + '</div>', iconSize: [40, 40], iconAnchor: [20, 20]})
      var mk = L.marker([pos.lat, pos.lng], {icon: icon}).addTo(map)
      var meDot = null
      myPos().then(function (p) { meDot = L.circleMarker([p.lat, p.lng], {radius: 8, color: '#fff', weight: 3, fillColor: '#0a84ff', fillOpacity: 1}).addTo(map) }, function () {})
      // police reports and radars near the friend
      rpc('rk_get_reports_near', {p_lat: +pos.lat.toFixed(3), p_lon: +pos.lng.toFixed(3), p_km: 30}, true).then(function (rows) {
        if (!Array.isArray(rows)) return
        rows.forEach(function (r) { if (!Number.isFinite(r.lat)) return
          L.marker([r.lat, r.lon], {icon: L.divIcon({className: 'nc-rad', html: r.kind === 'police' ? '👮' : r.kind === 'accident' ? '💥' : '📷', iconSize: [28, 28], iconAnchor: [14, 14]})}).addTo(map) })
      })
      if (e.live && !m.mine) {
        var upd = function () {
          rpc('noow_chat_live_get', {p_from: m.from}).then(function (r) {
            if (!r || !r.live) { info.textContent = who + ' · live location ended'; clearInterval(poll); return }
            return decryptFrom(ctx.pub(m.from), r.data).then(function (t) { var d = JSON.parse(t); pos = {lat: d.lat, lng: d.lng}; mk.setLatLng([d.lat, d.lng])
              map.panTo([d.lat, d.lng]); info.textContent = who + ' · live · ' + Math.max(0, Math.round((Date.now() - d.at) / 1000)) + ' s ago' })
          }).catch(function () {})
        }
        upd(); poll = setInterval(upd, 8000)
      }
    }, function () { mp.style.background = '#000 url("' + staticMap(pos.lat, pos.lng, 640, 900) + '") center/cover' })
  }
  css.textContent += '#noow-chat .loc{width:min(64vw,250px);margin:-2px -4px 2px;cursor:pointer}#noow-chat .loc .lm{height:130px;border-radius:12px;background:#1b2030 center/cover no-repeat;position:relative}' +
    '#noow-chat .loc .pin{position:absolute;left:50%;top:50%;transform:translate(-50%,-90%);font-size:30px;filter:drop-shadow(0 2px 3px #000)}#noow-chat .loc .lc{font:700 13px system-ui;margin-top:5px}' +
    '#noow-chat .loc button{margin-top:6px;width:100%;border:0;border-radius:10px;padding:8px;background:#00000040;color:#fff;font:700 13px system-ui}' +
    '#noow-chat .mapv{position:absolute;inset:0;z-index:5;background:#000;display:flex;flex-direction:column}#noow-chat .mapc{flex:1}' +
    '#noow-chat .mapb{display:flex;align-items:center;gap:10px;padding:10px 12px calc(env(safe-area-inset-bottom) + 10px);background:#151925}#noow-chat .mapb button{border:0;border-radius:12px;background:#262b38;color:#fff;font:700 14px system-ui;padding:10px 14px}' +
    '#noow-chat .mapi{flex:1;font:700 14px system-ui}.nc-pin div{width:40px;height:40px;border-radius:20px;background:#d2042d;border:3px solid #fff;color:#fff;display:grid;place-items:center;font:800 16px system-ui;box-shadow:0 2px 8px #000}' +
    '.nc-rad{font-size:22px;filter:drop-shadow(0 1px 2px #000)}' +
    '#noow-chat .once{display:flex;align-items:center;gap:10px;font:700 14px system-ui;padding:4px 2px;cursor:pointer}#noow-chat .once i{font-style:normal;font-size:22px}' +
    '#noow-chat .chips{display:flex;gap:8px;padding:2px 0 8px}#noow-chat .chips button{border:0;border-radius:16px;background:#1d2231;color:#c8ccd6;font:700 13px system-ui;padding:7px 14px}#noow-chat .chips button[aria-pressed=true]{background:#d2042d33;color:#ff8a9a}'

  function thread(phone, name, blocked, pub, gid) {
    var G = gid ? groups()[gid] : null
    var key = G ? 'g:' + gid : phone
    view = 'thread:' + key
    var more = el('button', 'ic', '⋮'); more.type = 'button'; more.setAttribute('aria-label', 'More')
    var vc = el('button', 'ic cl'), ac = el('button', 'ic cl'); vc.innerHTML = ICO.cam; ac.innerHTML = ICO.phone
    vc.type = ac.type = 'button'; vc.setAttribute('aria-label', 'Video call'); ac.setAttribute('aria-label', 'Voice call')
    vc.onclick = function () { startCall(phone, name, pub, true) }; ac.onclick = function () { startCall(phone, name, pub, false) }
    var b = G ? frame('👥 ' + G.n, memberLine(), inbox, [more]) : frame(name || phone, name ? phone : ' ', inbox, [ac, vc, more])
    function memberLine() { return G.mem.map(personName).join(', ') }
    var sub = root.querySelector('.hd h2 small'), timerNow = 0
    if (G) { var h2 = root.querySelector('.hd h2'); h2.style.cursor = 'pointer'; h2.onclick = function () { groupInfo(G) } }
    var msgs = el('div', 'msgs'); b.appendChild(msgs)
    var foot = el('div', 'ft'), inp = el('input'), send = el('button', 'send', '➤'), pass = el('button', 'pass', "I'm a passenger")
    var mic = el('button', 'send'); mic.innerHTML = ICO.mic; mic.type = 'button'; mic.setAttribute('aria-label', 'Voice message'); mic.style.background = '#262b38'
    var att = el('button', 'pass', '📎'), file = el('input'); file.type = 'file'; file.accept = 'image/*,video/*'; file.hidden = true
    att.type = 'button'; att.setAttribute('aria-label', 'Send photo or video'); att.style.fontSize = '20px'
    inp.placeholder = 'Message'; inp.maxLength = 4000; inp.enterKeyHint = 'send'
    send.type = pass.type = 'button'; send.setAttribute('aria-label', 'Send')
    var rbar = el('div', 'rbar'); rbar.hidden = true; root.appendChild(rbar)
    b.appendChild(file); foot.appendChild(att); foot.appendChild(inp); foot.appendChild(pass); foot.appendChild(mic); foot.appendChild(send); root.appendChild(foot)
    var passenger = false, replyTo = null
    function guard() {
      var stop = driving() && !passenger
      inp.disabled = send.disabled = att.disabled = mic.disabled = stop
      pass.hidden = !stop
      inp.placeholder = stop ? 'Not while driving' : 'Message'
      var empty = !inp.value.trim(); mic.hidden = !empty || stop; send.hidden = !mic.hidden ? true : false
    }
    inp.addEventListener('input', guard)
    pass.onclick = function () { passenger = true; guard() }
    guard()
    var lastId = 0, lastIds = {}, lastDay = '', menu = null, byId = {}, peer = {}, reacts = {}, members = []
    var ctx = {targets: function () { return G ? (groups()[gid] || G).mem.filter(function (p) { return p !== me.phone }) : [phone] },
      name: function (p) { return G ? personName(p) : (name || phone) }, pub: function (p) { return G ? pubCache[p] : pub }}
    var onceKey = function (id) { return key + ':' + id }
    function stamp(m) { return (m.exp ? '⏱ ' : '') + hhmm(m.at) }
    function setStamp(sm, m) { sm.textContent = stamp(m); if (m.mine) { var t = el('span', m.seen ? 'tk rd' : 'tk', m.seen ? ' ✓✓' : ' ✓'); sm.appendChild(t) } }
    msgs.appendChild(el('div', 'day', '🔒 End-to-end encrypted'))
    var timerNote = el('div', 'day'); timerNote.hidden = true; msgs.appendChild(timerNote)
    if (!G && keyChanged(phone, pub)) {
      var kb = el('div', 'keyb'); kb.appendChild(el('b', null, 'Security code changed'))
      kb.appendChild(el('p', null, (name || phone) + ' has a new phone or a new installation. If you are not sure, call and ask before you write.'))
      var kok = el('button', null, 'Accept new code'); kok.type = 'button'; kok.onclick = function () { trustKey(phone, pub); kb.remove() }
      kb.appendChild(kok); msgs.appendChild(kb)
    }
    function setSub() {
      if (G) { if (sub) sub.textContent = memberLine(); return }
      var t = lastSeenText(peer)
      if (timerNow) t = (t ? t + ' · ' : '') + '⏱ ' + timerLabel(timerNow)
      if (sub) sub.textContent = t || (name ? phone : '')
      timerNote.hidden = !timerNow; timerNote.textContent = '⏱ Disappearing messages: ' + timerLabel(timerNow)
    }
    function removeMsg(id) { var o = byId[id]; if (!o) return; o.el.remove(); if (o.rx) o.rx.remove(); o.gone = true }
    function markDeleted(o) {
      if (lsJ('noow-chat-once', {})[onceKey(o.m.id)]) { o.el.replaceChildren(el('div', 'once', '📸 Photo · opened')); o.el.appendChild(o.small); o.m.deleted = true; return }
      o.el.classList.add('del'); o.el.replaceChildren(el('i', null, '🚫 This message was deleted')); o.el.appendChild(o.small); o.m.deleted = true
    }
    function shortText(t) { var o = unenv(t); return o && o.k === 'reply' ? o.t : previewText(t) }
    function drawReacts(id) {
      var o = byId[id]; if (!o || o.gone) return
      var r = reacts[id] || {}, cnt = {}, mineE = ''
      for (var who in r) { if (!r[who].e) continue; cnt[r[who].e] = (cnt[r[who].e] || 0) + 1; if (who === me.phone) mineE = r[who].e }
      o.myReact = mineE
      var ks = Object.keys(cnt)
      if (!ks.length) { if (o.rx) { o.rx.remove(); o.rx = null } return }
      if (!o.rx) { o.rx = el('div', 'rx'); o.el.after(o.rx); o.rx.onclick = function () { msgMenu(o) } }
      o.rx.replaceChildren(); ks.forEach(function (e) { o.rx.appendChild(document.createTextNode(e)); if (cnt[e] > 1) o.rx.appendChild(el('b', null, String(cnt[e]))) })
      if (o.m.mine) o.rx.style.alignSelf = 'flex-end'
    }
    function applyReact(target, who, e, at) {
      var r = reacts[target] = reacts[target] || {}
      if (r[who] && r[who].at > at) return
      r[who] = {e: e, at: at}; drawReacts(target)
    }
    function add(m) {
      // m.id: number (1:1) or the message uuid (group); m.text: decrypted text
      var o = byId[m.id]
      if (o) { if (o.gone) return; o.m.seen = m.seen; setStamp(o.small, o.m); if (m.deleted && !o.m.deleted) markDeleted(o); return }
      var e = unenv(m.text)
      if (e && e.k === 'react') { applyReact(e.id, m.from, e.e, m.at); return }
      if (e && e.k === 'opened') { onceOpened(e.id, m.from, m.mine); return }
      var d = dayLabel(m.at)
      if (d !== lastDay) { msgs.appendChild(el('div', 'day', d)); lastDay = d }
      if (e && e.k === 'sys') { byId[m.id] = {m: m, el: msgs.appendChild(el('div', 'day', (m.mine ? 'You' : personName(m.from)) + ' ' + e.t)), small: el('small')}; return }
      var x = el('div', 'm' + (m.mine ? ' me' : ''))
      var sm = el('small'); setStamp(sm, m)
      o = byId[m.id] = {small: sm, m: m, el: x}
      if (G && !m.mine) x.appendChild(el('span', 'who', personName(m.from)))
      if (m.deleted) { msgs.appendChild(x); markDeleted(o) }
      else {
        var body = m.text
        if (e && e.k === 'reply') {
          var q = el('div', 'qt'); q.appendChild(el('b', null, e.q && e.q.w || '')); q.appendChild(document.createTextNode(e.q && e.q.t || ''))
          q.onclick = function () { var t = byId[e.q.id]; if (t && t.el.scrollIntoView) { t.el.scrollIntoView({block: 'center'}); t.el.style.outline = '2px solid #fff'; setTimeout(function () { t.el.style.outline = '' }, 1200) } }
          x.appendChild(q); body = e.t
        }
        var e2 = unenv(body)
        if (e2 && e2.k === 'loc') locBubble(e2, m, x, ctx)
        else if (e2 && e2.k === 'once') onceBubble(e2, o, x)
        else if (isMedia(body) && mediaInfo(body)) { var mi = mediaInfo(body); if (mi.m === 'aud') voiceBubble(mi, x); else mediaBubble(mi, x) }
        else x.appendChild(document.createTextNode(body))
        if (isStarred(m.id)) sm.insertBefore(document.createTextNode('⭐ '), sm.firstChild)
        x.appendChild(sm); msgs.appendChild(x)
      }
      x.dataset.id = m.id
      if (reacts[m.id]) drawReacts(m.id)
      // hold a message = react / reply / star / delete
      var hold = null, sx = 0
      x.addEventListener('contextmenu', function (ev) { ev.preventDefault(); msgMenu(o) })
      x.addEventListener('touchstart', function (ev) { sx = ev.touches[0].clientX; hold = setTimeout(function () { msgMenu(o) }, 500) }, {passive: true})
      x.addEventListener('touchend', function (ev) { clearTimeout(hold); var dx = (ev.changedTouches[0] || {}).clientX - sx; x.style.transform = ''; if (dx > 70 && !o.m.deleted) startReply(o) })
      x.addEventListener('touchmove', function (ev) { clearTimeout(hold); var dx = ev.touches[0].clientX - sx; if (dx > 0) x.style.transform = 'translateX(' + Math.min(dx, 80) + 'px)' }, {passive: true})
    }
    function starKey(id) { return key + ':' + id }
    function onceBubble(e, o, x) {
      var seen = lsJ('noow-chat-once', {})[onceKey(o.m.id)]
      var w = el('div', 'once'); w.appendChild(el('i', null, '📸'))
      w.appendChild(el('span', null, o.m.mine ? (seen ? 'Photo · opened' : 'View-once photo · not opened yet') : (seen ? 'Photo · opened' : 'View-once photo · tap to open')))
      x.appendChild(w)
      if (o.m.mine || seen) return
      w.onclick = function (ev) {
        ev.stopPropagation(); var info = mediaInfo(e.media); if (!info) return
        w.lastChild.textContent = 'Opening…'
        downloadMedia(info).then(function (url) {
          var v = el('div'); v.style.cssText = 'position:fixed;inset:0;z-index:100006;background:#000 url("' + url + '") center/contain no-repeat'
          var t = el('div', null, '📸 View once · tap to close'); t.style.cssText = 'position:absolute;left:0;right:0;top:calc(env(safe-area-inset-top) + 14px);text-align:center;color:#fff;font:700 14px system-ui;text-shadow:0 1px 4px #000'
          v.appendChild(t); document.body.appendChild(v)
          v.onclick = function () {
            v.remove(); try { URL.revokeObjectURL(url) } catch (x2) {} delete mediaCache[info.id]
            var s = lsJ('noow-chat-once', {}); s[onceKey(o.m.id)] = 1; LS.set('noow-chat-once', JSON.stringify(s))
            w.lastChild.textContent = 'Photo · opened'; w.onclick = null
            sendEnv({k: 'opened', id: o.m.id}, true)
          }
        }, function () { w.lastChild.textContent = '⚠️ Could not open' })
      }
    }
    function onceOpened(id, who, mine) {
      if (mine) return
      var s = lsJ('noow-chat-once', {}); s[onceKey(id)] = 1; LS.set('noow-chat-once', JSON.stringify(s))
      var o = byId[id]; if (!o) return
      var sp = o.el.querySelector('.once span'); if (sp) sp.textContent = 'Photo · opened'
      // the photo is removed from the server after it was seen
      var ids = G ? (o.m.copyIds || []).filter(function (c) { return c.p === who }).map(function (c) { return c.id }) : [id]
      ids.forEach(function (x) { rpc('noow_chat_delete_msg', {p_id: x}) })
    }
    function isStarred(id) { var k = starKey(id); return stars().some(function (s) { return s.k === k }) }
    function startReply(o) {
      replyTo = o; rbar.hidden = false; rbar.replaceChildren()
      var q = el('div', 'qt'); q.appendChild(el('b', null, o.m.mine ? 'You' : (G ? personName(o.m.from) : name || phone))); q.appendChild(document.createTextNode(shortText(o.m.text).slice(0, 120)))
      var x = el('button', null, '✕'); x.type = 'button'; x.onclick = function () { replyTo = null; rbar.hidden = true }
      rbar.appendChild(el('span', null, '↩')); rbar.appendChild(q); rbar.appendChild(x); inp.focus()
    }
    function msgMenu(o) {
      if (menu) { menu.remove(); menu = null }
      if (o.m.deleted) return
      menu = el('div', 'menu'); menu.style.left = '12px'
      var em = el('div', 'emo')
      REACTS.forEach(function (r) { var bt = el('button', null, r); bt.type = 'button'; bt.setAttribute('aria-pressed', String(o.myReact === r))
        bt.onclick = function () { menu.remove(); menu = null; sendEnv({k: 'react', id: o.m.id, e: o.myReact === r ? '' : r}) }; em.appendChild(bt) })
      menu.appendChild(em)
      var rp = el('button', null, '↩ Reply'); rp.onclick = function () { menu.remove(); menu = null; startReply(o) }; menu.appendChild(rp)
      var starred = isStarred(o.m.id), st = el('button', null, starred ? '⭐ Unstar' : '⭐ Star')
      st.onclick = function () {
        menu.remove(); menu = null
        var k = starKey(o.m.id), all = stars().filter(function (s) { return s.k !== k })
        if (!starred) all.unshift({k: k, t: shortText(o.m.text).slice(0, 300), n: G ? G.n : (name || phone), who: o.m.mine ? 'You' : (G ? personName(o.m.from) : name || phone), at: o.m.at, phone: phone, gid: gid || '', pub: pub || ''})
        LS.set('noow-chat-stars', JSON.stringify(all.slice(0, 500)))
        var s0 = o.small.firstChild; if (starred) { if (s0 && s0.nodeType === 3 && s0.textContent === '⭐ ') s0.remove() } else o.small.insertBefore(document.createTextNode('⭐ '), o.small.firstChild)
      }
      menu.appendChild(st)
      var txt = shortText(o.m.text)
      if (!isMedia(txt)) { var cp = el('button', null, '📋 Copy'); cp.onclick = function () { try { navigator.clipboard.writeText(txt) } catch (e) {} menu.remove(); menu = null }; menu.appendChild(cp) }
      if (o.m.mine) {
        var dl = el('button', null, '🗑 Delete for everyone'); dl.style.color = '#ff6b7d'
        dl.onclick = function () {
          menu.remove(); menu = null
          var ids = G ? (o.m.copies || []) : [o.m.id]
          Promise.all(ids.map(function (id) { return rpc('noow_chat_delete_msg', {p_id: id}) })).then(function (rs) { if (rs.some(function (r) { return r && r.ok })) markDeleted(o) })
        }
        menu.appendChild(dl)
      }
      var hm = el('button', null, 'Delete for me'); hm.onclick = function () { menu.remove(); menu = null; var h = hiddenSet(); h[G ? o.m.id : o.m.id] = 1; LS.set('noow-chat-hidden', JSON.stringify(h)); removeMsg(o.m.id) }
      var cl = el('button', null, 'Cancel'); cl.onclick = function () { menu.remove(); menu = null }
      menu.appendChild(hm); menu.appendChild(cl); root.appendChild(menu)
    }
    function hiddenSet() { try { return JSON.parse(LS.get('noow-chat-hidden') || '{}') || {} } catch (e) { return {} } }
    function fetchThread(withPhone, after, first) {
      return rpc('noow_chat_thread2', {p_with: withPhone, p_after: first ? 0 : after}).then(function (r) {
        if (r && r.error === 'server_missing') return rpc('noow_chat_thread', {p_with: withPhone, p_after: first ? 0 : after}).then(function (rows) { return Array.isArray(rows) ? {msgs: rows, gone: [], timer: 0} : rows })
        return r
      })
    }
    function finish(rows, first, before, atEnd) {
      if (cleared()[key]) rows = rows.filter(function (m) { return !isCleared(key, m.at) })
      var fresh = !first && rows.some(function (m) { var k = (unenv(m.text) || {}).k; return !m.mine && !byId[m.id] && k !== 'react' && k !== 'sys' && k !== 'opened' })
      rows.sort(function (a, c) { return a.at - c.at })
      rows.forEach(add)
      for (var id in byId) { var o = byId[id]; if (!o.gone && o.m.exp && o.m.exp < Date.now()) removeMsg(id) }   // disappearing messages
      if (fresh) beep('msg')
      if (rows.length && (first || atEnd)) b.scrollTop = b.scrollHeight
      guard()
    }
    function load(first) {
      var atEnd = b.scrollHeight - b.scrollTop - b.clientHeight < 80
      if (G) return loadGroup(first, atEnd)
      var after = lastId
      for (var k in byId) { var o = byId[k]; if (!o.gone && o.m.mine && !o.m.seen && typeof o.m.id === 'number' && o.m.id - 1 < after) after = o.m.id - 1 }   // also refresh ✓ → ✓✓
      fetchThread(phone, after, first).then(function (r) {
        if (view !== 'thread:' + key || !r || !Array.isArray(r.msgs)) return
        peer = r; timerNow = r.timer || 0; setSub()
        var hid = hiddenSet(); (r.gone || []).forEach(function (id) { var o = byId[id]; if (o && !o.gone) removeOrMark(id) })
        var rows = r.msgs.filter(function (m) { return !hid[m.id] })
        return Promise.all(rows.map(function (m) { return byId[m.id] || m.deleted ? '' : decryptFrom(pub, m.body) })).then(function (texts) {
          if (view !== 'thread:' + key) return
          var out = []
          rows.forEach(function (m, i) {
            lastId = Math.max(lastId, m.id)
            m.text = byId[m.id] ? byId[m.id].m.text : texts[i]; m.from = m.mine ? me.phone : phone
            var e = unenv(m.text); if (e && e.k === 'g') { noteGroup(e, m.at); return }   // group messages live in the group
            out.push(m)
          })
          var lm = out.filter(function (m) { return (unenv(m.text) || {}).k !== 'react' }).pop()
          if (lm) { var l1 = lsJ('noow-chat-last1', {}); if (!l1[phone] || l1[phone].at <= lm.at) { l1[phone] = {at: lm.at, p: (lm.mine ? 'You: ' : '') + previewText(lm.text)}; LS.set('noow-chat-last1', JSON.stringify(l1)) } }
          finish(out, first, 0, atEnd)
        })
      })
    }
    function loadGroup(first, atEnd) {
      G = groups()[gid] || G; members = G.mem.filter(function (p) { return p !== me.phone })
      var hid = hiddenSet()
      Promise.all(members.map(function (p) {
        return pubOf(p).then(function (pk) {
          if (!pk) return []
          var after = lastIds[p] || 0
          for (var k in byId) { var o = byId[k]; (o.m.copyIds || []).forEach(function (c) { if (c.p === p && !c.seen && c.id - 1 < after) after = c.id - 1 }) }
          return fetchThread(p, after, first).then(function (r) {
            if (!r || !Array.isArray(r.msgs)) return []
            return Promise.all(r.msgs.map(function (m) { return m.deleted ? '' : decryptFrom(pk, m.body).catch(function () { return '' }) })).then(function (texts) {
              var out = []
              r.msgs.forEach(function (m, i) {
                lastIds[p] = Math.max(lastIds[p] || 0, m.id)
                var e = unenv(texts[i]); if (!m.deleted && (!e || e.k !== 'g' || e.g !== gid)) return
                if (m.deleted) { out.push({del: true, sid: m.id, p: p}); return }
                noteGroup(e, m.at)
                out.push({id: e.u, sid: m.id, p: p, mine: m.mine, from: m.mine ? me.phone : p, at: m.at, seen: m.seen, text: e.b})
              })
              return out
            })
          })
        }).catch(function () { return [] })
      })).then(function (lists) {
        if (view !== 'thread:' + key) return
        var merged = {}, dels = {}
        lists.forEach(function (l) { l.forEach(function (m) {
          if (m.del) { dels[m.p + ':' + m.sid] = 1; return }
          var x = merged[m.id]
          if (!x) x = merged[m.id] = {id: m.id, mine: m.mine, from: m.from, at: m.at, text: m.text, seen: true, copies: [], copyIds: []}
          x.copies.push(m.sid); x.copyIds.push({p: m.p, id: m.sid, seen: m.seen}); if (!m.seen) x.seen = false
        }) })
        // ✓✓ blue only when everybody has read it; update old copies too
        for (var k in byId) { var o = byId[k]; if (!o.m.copyIds) continue
          var up = merged[k]; if (up) { up.copyIds.forEach(function (c) { var oc = o.m.copyIds.filter(function (z) { return z.p === c.p })[0]; if (oc) oc.seen = c.seen; else { o.m.copyIds.push(c); o.m.copies.push(c.id) } }); delete merged[k] }
          o.m.copyIds.forEach(function (c) { if (dels[c.p + ':' + c.id] && !o.m.deleted) markDeleted(o) })
          var s = o.m.copyIds.every(function (c) { return c.seen }); if (s !== o.m.seen) { o.m.seen = s; setStamp(o.small, o.m) } }
        var rows = Object.keys(merged).map(function (k) { return merged[k] }).filter(function (m) { return !hid[m.id] })
        setSub(); finish(rows, first, 0, atEnd)
      })
    }
    function removeOrMark(id) { var o = byId[id]; if (!o) return; if (o.m.exp) removeMsg(id); else if (!o.m.deleted) markDeleted(o) }
    // send one plain text (any kind) to this chat: 1:1 directly, group = one encrypted copy for each member
    function sendText(text) {
      if (!G) {
        return safePub(phone).then(function (k) {
          if (k) pub = k
          return k ? encryptFor(k, text) : Promise.reject(Error('no_key'))
        }).then(function (body) { return rpc('noow_chat_send', {p_to: phone, p_body: body}) }, function () { return {error: 'bad_key'} })
      }
      G = groups()[gid] || G
      var u = uuid(), mem = G.mem.filter(function (p) { return p !== me.phone })
      var wrapped = env({k: 'g', g: gid, n: G.n, mem: G.mem, u: u, b: text})
      return Promise.all(mem.map(function (p) {
        return safePub(p).then(function (pk) { if (!pk) return {error: 'no_key'}; return encryptFor(pk, wrapped).then(function (body) { return rpc('noow_chat_send', {p_to: p, p_body: body}) }) })
      })).then(function (rs) { var ok = rs.filter(function (r) { return r && r.id }); return ok.length ? {id: u} : rs[0] || {error: 'offline'} })
    }
    function sendEnv(o, quiet) { return sendText(env(o)).then(function (r) { if (!r || !r.id) { if (!quiet) alert(errText(r)) } else load(false); return r }) }
    function doSend() {
      var text = inp.value.trim()
      if (!text || send.disabled) return
      if (!G && !pub) { alert(ERR.no_key); return }
      send.disabled = true
      var out = text
      if (replyTo) out = env({k: 'reply', q: {id: replyTo.m.id, t: shortText(replyTo.m.text).slice(0, 120), w: replyTo.m.mine ? me.name : (G ? personName(replyTo.m.from) : name || phone)}, t: text})
      sendText(out).then(function (r) {
        send.disabled = false; guard()
        if (!r || !r.id) { alert(errText(r)); return }
        inp.value = ''; replyTo = null; rbar.hidden = true; guard(); load(false)
      })
    }
    var lastTyping = 0
    inp.addEventListener('input', function () { if (!G && inp.value && Date.now() - lastTyping > 3500) { lastTyping = Date.now(); rpc('noow_chat_typing', {p_to: phone}) } })
    var onceMode = false
    att.onclick = function () {
      if (!G && !pub) { alert(ERR.no_key); return }
      if (menu) { menu.remove(); menu = null }
      menu = el('div', 'menu'); menu.style.top = 'auto'; menu.style.bottom = 'calc(env(safe-area-inset-bottom) + 70px)'; menu.style.left = '12px'; menu.style.right = 'auto'
      var ph = el('button', null, '🖼 Photo or video'), on = el('button', null, '📸 View-once photo'), lc = el('button', null, '📍 My location'), lv = el('button', null, '🔴 Live location'), cl = el('button', null, 'Cancel')
      ph.onclick = function () { menu.remove(); menu = null; onceMode = false; file.accept = 'image/*,video/*'; file.click() }
      on.onclick = function () { menu.remove(); menu = null; onceMode = true; file.accept = 'image/*'; file.click() }
      lc.onclick = function () { menu.remove(); menu = null
        myPos().then(function (p) { sendEnv({k: 'loc', lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6), acc: Math.round(p.acc || 0)}) }, function () { alert('Allow Location for NooW (iPhone Settings → Apps → NooW Chat → Location).') }) }
      lv.onclick = function () {
        menu.replaceChildren(el('div', 'day', 'Share my live location for:'))
        ;[[15, '15 minutes'], [60, '1 hour'], [480, '8 hours']].forEach(function (t) {
          var x = el('button', null, t[1]); x.onclick = function () { menu.remove(); menu = null
            myPos().then(function (p) { var until = liveStart(ctx.targets(), t[0], p); sendEnv({k: 'loc', live: true, until: until, lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6)}) },
              function () { alert('Allow Location for NooW (iPhone Settings → Apps → NooW Chat → Location).') }) }
          menu.appendChild(x)
        })
        var c2 = el('button', null, 'Cancel'); c2.onclick = function () { menu.remove(); menu = null }; menu.appendChild(c2)
        menu.appendChild(el('div', 'day', 'Updates while NooW is open on your phone.'))
      }
      cl.onclick = function () { menu.remove(); menu = null }
      ;[ph, on, lc, lv, cl].forEach(function (x) { menu.appendChild(x) }); root.appendChild(menu)
    }
    // photos, videos and voice: encrypted once for each person who gets it
    function sendFile(f, label, once) {
      var x = el('div', 'm me', label + ' Sending… 0%'); msgs.appendChild(x); b.scrollTop = b.scrollHeight
      var targets = G ? G.mem.filter(function (p) { return p !== me.phone }) : [phone]
      var done = 0
      var u = uuid()
      Promise.all(targets.map(function (p) {
        return safePub(p).then(function (pk) {
          if (!pk) throw {error: 'bad_key'}
          return uploadMedia(p, f, function (q) { x.firstChild.textContent = label + ' Sending… ' + Math.round(((done + q) / targets.length) * 100) + '%' }).then(function (t) {
            done++
            var mid = (mediaInfo(t) || {}).id
            if (once) { var mi = mediaInfo(t); mi.th = ''; t = env({k: 'once', media: MEDIA_MARK + JSON.stringify(mi)}) }
            var text = G ? env({k: 'g', g: gid, n: G.n, mem: G.mem, u: u, b: t}) : t
            return encryptFor(pk, text).then(function (body) { return rpc('noow_chat_send', {p_to: p, p_body: body}) }).then(function (r) {
              if (r && r.id && mid) mediaSent(mid, r.id)      // when the message is deleted, the file leaves the server too
              return r
            })
          })
        })
      })).then(function (rs) { x.remove(); if (!rs.some(function (r) { return r && r.id })) { alert(errText(rs[0])); return } load(false) },
        function (e) { x.remove(); alert(e && e.error === 'too_big' ? 'The file is too big.' : errText(e)) })
    }
    file.onchange = function () {
      var f = file.files && file.files[0]; file.value = ''
      if (!f) return
      if (!/^(image|video)\//.test(f.type)) { alert('Choose a photo or a video.'); return }
      if (/^video\//.test(f.type) && f.size > MAX_VIDEO) { alert('The video is too big (max 25 MB). Send a shorter one.'); return }
      sendFile(f, f.type.indexOf('video') === 0 ? '🎥' : '📷', onceMode)
    }
    // voice messages
    var rec = null
    mic.onclick = function () {
      if (!G && !pub) { alert(ERR.no_key); return }
      if (!window.MediaRecorder || !navigator.mediaDevices) { alert('Voice messages need a newer iPhone software.'); return }
      navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true}}).then(function (stream) {
        var type = ['audio/mp4', 'audio/aac', 'audio/webm;codecs=opus', 'audio/webm'].filter(function (t) { return MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t) })[0] || ''
        var mr = new MediaRecorder(stream, type ? {mimeType: type} : undefined), parts = [], t0 = Date.now(), cancel = false
        mr.ondataavailable = function (e) { if (e.data && e.data.size) parts.push(e.data) }
        mr.onstop = function () {
          stream.getTracks().forEach(function (t) { t.stop() }); clearInterval(tick); bar.remove(); foot.hidden = false
          var secs = (Date.now() - t0) / 1000
          if (cancel || secs < 0.8) return
          var blob = new Blob(parts, {type: (mr.mimeType || type || 'audio/mp4').split(';')[0]})
          blob.voiceSecs = secs
          sendFile(blob, '🎤')
        }
        var bar = el('div', 'ft'), lab = el('div', 'rec'), dot = el('i'), tt = el('span', null, '0:00'), x = el('button', 'pass', '🗑'), ok = el('button', 'send', '➤')
        x.type = ok.type = 'button'; lab.appendChild(dot); lab.appendChild(tt); lab.appendChild(document.createTextNode(' Recording…'))
        bar.appendChild(x); bar.appendChild(lab); bar.appendChild(ok); foot.hidden = true; root.appendChild(bar)
        var tick = setInterval(function () { var s = (Date.now() - t0) / 1000; tt.textContent = dur(s); if (s > 300) mr.stop() }, 250)
        x.onclick = function () { cancel = true; mr.stop() }; ok.onclick = function () { mr.stop() }
        rec = mr; mr.start(250)
      }, function () { alert('Allow the microphone for NooW Chat (iPhone Settings → Apps → NooW Chat → Microphone).') })
    }
    send.onclick = doSend
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter' && prefs().enter) { e.preventDefault(); doSend() } })
    more.onclick = function () {
      if (menu) { menu.remove(); menu = null; return }
      menu = el('div', 'menu')
      var cl = el('button', null, 'Cancel'); cl.onclick = function () { menu.remove(); menu = null }
      var pn = el('button', null, pins()[key] ? '📌 Unpin chat' : '📌 Pin chat'); pn.onclick = function () { menu.remove(); menu = null; togglePin(key) }
      var wpb = el('button', null, '🖼 Wallpaper'); wpb.onclick = function () { menu.remove(); menu = null; wallpaperView(key, function () { thread(phone, name, blocked, pub, gid) }, G ? G.n : (name || phone)) }
      var sc2 = el('button', null, secrets()[key] ? '🔓 Remove from secret chats' : '🔐 Move to secret chats'); sc2.onclick = function () { menu.remove(); menu = null; toggleSecret(key, function () { inbox() }) }
      if (G) {
        var gi = el('button', null, '👥 Group info'); gi.onclick = function () { menu.remove(); menu = null; groupInfo(G) }
        menu.appendChild(gi); menu.appendChild(wpb); menu.appendChild(pn); menu.appendChild(sc2); menu.appendChild(cl); root.appendChild(menu); return
      }
      var tm = el('button', null, '⏱ Disappearing messages'), bl = el('button', null, blocked ? 'Unblock' : 'Block'), rp = el('button', null, 'Report and block')
      var sc = el('button', null, '🔒 Security code')
      tm.onclick = function () {
        menu.replaceChildren(el('div', 'day', 'New messages disappear after:'))
        TIMERS.forEach(function (t) {
          var x = el('button', null, (t[0] === timerNow ? '✓ ' : '') + t[1])
          x.onclick = function () { menu.remove(); menu = null; rpc('noow_chat_set_timer', {p_with: phone, p_seconds: t[0]}).then(function (r) { if (r && r.ok) { timerNow = r.timer; setSub() } }) }
          menu.appendChild(x)
        })
      }
      sc.onclick = function () {
        menu.remove(); menu = null
        codeView(phone, name, pub, function () { thread(phone, name, blocked, pub, gid) })
      }
      bl.onclick = function () {
        rpc('noow_chat_block', {p_phone: phone, p_on: !blocked}).then(function (r) { if (r && r.ok) { blocked = !blocked; alert(blocked ? 'Blocked. This person can not write to you anymore.' : 'Unblocked.') } })
        menu.remove(); menu = null
      }
      rp.onclick = function () {
        var why = prompt('Why do you report this person?', '')
        if (why === null) return
        var lastTheirs = [].slice.call(msgs.querySelectorAll('.m:not(.me)')).pop()
        var shown = lastTheirs ? lastTheirs.textContent : ''     // the server can not read the messages: the reporter sends what he sees
        rpc('noow_chat_report', {p_phone: phone, p_msg: lastTheirs ? Number(lastTheirs.dataset.id) : null, p_reason: why + (shown ? ' | message: ' + shown.slice(0, 250) : '')}).then(function (r) {
          if (r && r.ok) { blocked = true; alert('Thank you. We will check it. This person is blocked.') }
        })
        menu.remove(); menu = null
      }
      menu.appendChild(wpb); menu.appendChild(pn); menu.appendChild(sc2); menu.appendChild(tm); menu.appendChild(sc); menu.appendChild(bl); menu.appendChild(rp); menu.appendChild(cl); root.appendChild(menu)
    }
    load(true); timer = setInterval(function () { load(false) }, G ? 4000 : 3000)
    if (pendingFile) { var pf0 = pendingFile; pendingFile = null; setTimeout(function () { sendFile(pf0, /^video/.test(pf0.type) ? '🎥' : '📷') }, 600) }
  }

  /* ---------- pinned and secret chats ---------- */
  function togglePin(k) { var p = pins(); if (p[k]) delete p[k]; else p[k] = Date.now(); LS.set('noow-chat-pins', JSON.stringify(p)) }
  function secretPinScreen(title, then) {
    var has = !!LS.get('noow-chat-spin')
    var b = frame(title, null, inbox)
    b.appendChild(el('p', 'note', has ? 'Write your secret-chats password.' : 'Choose a password for your secret chats (at least 4 digits). It is different from the lock PIN. Do not forget it!'))
    var i1 = el('input'); i1.type = 'password'; i1.inputMode = 'numeric'; i1.autocomplete = 'off'; i1.placeholder = 'Password'; i1.style.width = '100%'; b.appendChild(i1)
    var i2 = el('input'); i2.type = 'password'; i2.inputMode = 'numeric'; i2.placeholder = 'Repeat the password'; i2.style.cssText = 'width:100%;margin-top:8px'; if (!has) b.appendChild(i2)
    var err = el('p', 'err'); b.appendChild(err)
    var go = el('button', 'primary', has ? 'Open' : 'Save'); go.type = 'button'; b.appendChild(go)
    function h(p) { return subtle.digest('SHA-256', te.encode('noow-secret:' + device + ':' + p)).then(hex) }
    var SK = 'noow-chat-spin'
    go.onclick = function () {
      var p = i1.value.trim()
      if (p.length < 4) { err.textContent = 'At least 4 digits.'; return }
      if (!has && p !== i2.value.trim()) { err.textContent = 'The two passwords are not the same.'; return }
      if (has && waitLeft(SK)) { err.textContent = waitText(waitLeft(SK)); return }
      go.disabled = true
      ;(has ? codeCheck(SK, p, h) : codeSave(SK, p).then(function () { return true })).then(function (ok) {
        go.disabled = false
        if (!ok) { wrongTry(SK); err.textContent = waitLeft(SK) ? waitText(waitLeft(SK)) : 'Wrong password.'; i1.value = ''; return }
        rightTry(SK); secretOpenAt = Date.now(); then()
      })
    }
    setTimeout(function () { i1.focus() }, 50)
  }
  var secretOpenAt = 0
  function toggleSecret(k, then) {
    var s = secrets()
    if (s[k]) { delete s[k]; LS.set('noow-chat-secretchats', JSON.stringify(s)); then && then(); return }
    secretPinScreen('🔐 Secret chats', function () { var s2 = secrets(); s2[k] = 1; LS.set('noow-chat-secretchats', JSON.stringify(s2)); alert('Moved to secret chats. Open them from ⚙ Settings → 🔐 Secret chats.'); then && then() })
  }
  function secretChats() {
    if (!secretOpenAt || Date.now() - secretOpenAt > 5 * 60000) return secretPinScreen('🔐 Secret chats', secretChats)
    view = 'secret'
    var b = frame('🔐 Secret chats', 'Hidden from the chat list', function () { settingsView() })
    var list = el('div'); b.appendChild(list)
    list.appendChild(el('p', 'note', 'Loading…'))
    chatItems(true).then(function (items) {
      list.replaceChildren()
      if (!items.length) list.appendChild(el('p', 'note', 'No secret chats. In a chat tap ⋮ → 🔐 Move to secret chats.'))
      items.forEach(function (it) { list.appendChild(chatRow(it)) })
    })
  }
  function starredView() {
    view = 'stars'
    var b = frame('⭐ Starred messages', null, function () { settingsView() })
    var all = stars()
    if (!all.length) b.appendChild(el('p', 'note', 'No starred messages. Hold a message → ⭐ Star.'))
    all.forEach(function (s) {
      var row = el('div', 'row'), t = el('div', 't')
      t.appendChild(el('b', null, s.who + ' · ' + s.n)); t.appendChild(el('span', null, s.t)); row.appendChild(t)
      var r = el('div'); r.appendChild(el('i', null, when(s.at))); row.appendChild(r)
      row.onclick = function () { if (s.gid) thread('g:' + s.gid, s.n, false, null, s.gid); else thread(s.phone, s.n, false, s.pub) }
      b.appendChild(row)
    })
  }

  /* ---------- groups ---------- */
  function knownPeople() {
    var out = {}, c = cachedContacts()
    if (c) c.found.forEach(function (f) { out[f.phone] = {phone: f.phone, name: f.name, pubkey: f.pubkey} })
    Object.keys(nameCache).forEach(function (p) { if (!out[p] && pubCache[p] && p !== me.phone) out[p] = {phone: p, name: nameCache[p], pubkey: pubCache[p]} })
    return Object.keys(out).map(function (k) { return out[k] }).sort(function (a, b) { return (a.name || '').localeCompare(b.name || '') })
  }
  function pickPeople(b, already) {
    var chosen = {}, ppl = knownPeople().filter(function (p) { return (already || []).indexOf(p.phone) < 0 })
    if (!ppl.length) b.appendChild(el('p', 'note', 'Nobody to add yet. First write once to the people (👥 → phone number), or allow Contacts.'))
    ppl.forEach(function (p) {
      var r = el('label', 'chk'), c = el('input'); c.type = 'checkbox'; c.onchange = function () { if (c.checked) chosen[p.phone] = p; else delete chosen[p.phone] }
      var av = el('div', 'av'); avatarInto(av, p.phone, 0, false, p.name || p.phone)
      var t = el('div', 't'); t.appendChild(el('b', null, p.name || p.phone)); t.appendChild(el('span', null, p.phone))
      r.appendChild(c); r.appendChild(av); r.appendChild(t); b.appendChild(r)
    })
    var ph = phoneInput(); b.appendChild(el('label', null, 'Or add a phone number')); b.appendChild(ph.el)
    return function () {
      var list = Object.keys(chosen), extra = ph.value()
      if (!extra || /^\+\d{0,4}$/.test(extra)) return Promise.resolve(list)
      return pubOf(extra).then(function (pk) { if (pk && extra !== me.phone && list.indexOf(extra) < 0) list.push(extra); else if (!pk) alert(ERR.no_user); return list })
    }
  }
  function newGroup() {
    view = 'newgroup'
    var b = frame('👥 New group', null, newChat)
    b.appendChild(el('label', null, 'Group name'))
    var nm = el('input'); nm.maxLength = 40; nm.placeholder = 'e.g. Family, Work, Friends'; nm.style.width = '100%'; b.appendChild(nm)
    b.appendChild(el('div', 'sec', 'Members'))
    var get = pickPeople(b, [])
    var err = el('p', 'err'), go = el('button', 'primary', 'Create group'); go.type = 'button'; b.appendChild(err); b.appendChild(go)
    go.onclick = function () {
      var n = nm.value.trim(); if (!n) { err.textContent = 'Write a name for the group.'; return }
      go.disabled = true
      get().then(function (list) {
        go.disabled = false
        if (!list.length) { err.textContent = 'Choose at least one person.'; return }
        var gid0 = uuid().replace(/-/g, '').slice(0, 16), G = saveGroup({id: gid0, n: n, mem: [me.phone].concat(list), v: Date.now(), at: Date.now()})
        groupSys(G, 'created the group “' + n + '”').then(function () { thread('g:' + gid0, n, false, null, gid0) })
      })
    }
  }
  function groupSys(G, text) {
    var u = uuid(), wrapped = env({k: 'g', g: G.id, n: G.n, mem: G.mem, u: u, b: env({k: 'sys', t: text})})
    return Promise.all(G.mem.filter(function (p) { return p !== me.phone }).map(function (p) {
      return safePub(p, true).then(function (pk) { return pk && encryptFor(pk, wrapped).then(function (body) { return rpc('noow_chat_send', {p_to: p, p_body: body}) }) })
    }))
  }
  function groupInfo(G) {
    view = 'groupinfo'
    G = groups()[G.id] || G
    var b = frame('👥 ' + G.n, G.mem.length + ' members', function () { thread('g:' + G.id, G.n, false, null, G.id) })
    b.appendChild(el('div', 'sec', 'Members'))
    G.mem.forEach(function (p) {
      var row = el('div', 'row'), av = el('div', 'av'), t = el('div', 't')
      avatarInto(av, p, 0, false, personName(p)); t.appendChild(el('b', null, personName(p))); t.appendChild(el('span', null, p))
      row.appendChild(av); row.appendChild(t)
      if (p !== me.phone) row.onclick = function () { pubOf(p).then(function (pk) { if (pk) thread(p, personName(p), false, pk) }) }
      b.appendChild(row)
    })
    var rn = el('button', 'ghost', '✏️ Rename group'); rn.type = 'button'; b.appendChild(rn)
    rn.onclick = function () { var n = prompt('New group name', G.n); if (!n || !n.trim()) return; G = saveGroup({id: G.id, n: n.trim().slice(0, 40), v: Date.now()}); groupSys(G, 'renamed the group to “' + G.n + '”').then(function () { groupInfo(G) }) }
    var ad = el('button', 'ghost', '➕ Add members'); ad.type = 'button'; b.appendChild(ad)
    ad.onclick = function () {
      var b2 = frame('➕ Add members', G.n, function () { groupInfo(G) }), get = pickPeople(b2, G.mem)
      var go = el('button', 'primary', 'Add'); go.type = 'button'; b2.appendChild(go)
      go.onclick = function () { get().then(function (list) { if (!list.length) return
        G = saveGroup({id: G.id, mem: G.mem.concat(list), v: Date.now()}); groupSys(G, 'added ' + list.map(personName).join(', ')).then(function () { groupInfo(G) }) }) }
    }
    var lv = el('button', 'ghost', '🚪 Leave group'); lv.type = 'button'; lv.style.color = '#ff6b7d'; b.appendChild(lv)
    lv.onclick = function () {
      if (!confirm('Leave “' + G.n + '”?')) return
      var left = {id: G.id, n: G.n, mem: G.mem.filter(function (p) { return p !== me.phone })}
      groupSys(left, 'left the group').then(function () { saveGroup({id: G.id, left: true}); inbox() })
    }
  }

  function linkPut() {
    view = 'linkput'
    var b = frame('Use on another phone', null, inbox)
    b.appendChild(el('p', 'note', 'On the other phone (or the NooW Chat icon) tap “I already use NooW Chat on another phone”, write your number and this code. The code works once, for 10 minutes.'))
    var box = el('div', null, 'Making code…'); box.style.cssText = 'font:800 34px ui-monospace,monospace;letter-spacing:3px;text-align:center;margin:22px 0;color:#fff;line-height:1.5;max-width:12ch;margin-inline:auto'
    b.appendChild(box)
    if (!STANDALONE) {
      b.appendChild(el('p', 'note', 'NooW Chat as its own icon on iPhone: open this link in Safari, tap Share ⬆ → “Add to Home Screen”. On Android: open it in Chrome → ⋮ → “Install app”.'))
      var url = SITE + '/chat/', ln = el('button', 'ghost', url); ln.type = 'button'; b.appendChild(ln)
      ln.onclick = function () { if (navigator.share) navigator.share({url: url}).catch(function () {}); else { try { navigator.clipboard.writeText(url) } catch (e) {} ln.textContent = 'Link copied' } }
    }
    var code = newCode()
    loadKeys().then(function (kp) {
      var payload = JSON.stringify({device: device, secret: secret, key: {priv: kp.jwk, pub: kp.pub}, me: me})
      return Promise.all([codeKey(code, me.phone), codeId(code, me.phone)]).then(function (r) {
        var iv = crypto.getRandomValues(new Uint8Array(12))
        return subtle.encrypt({name: 'AES-GCM', iv: iv}, r[0], te.encode(payload)).then(function (ct) {
          return rpc('noow_chat_link_put', {p_id: r[1], p_blob: b64(iv) + ':' + b64(ct)})
        })
      })
    }).then(function (r) {
      if (view !== 'linkput') return
      box.textContent = r && r.ok ? code.match(/.{4}/g).join(' ') : errText(r)
    })
  }
  function linkTake() {
    view = 'linktake'
    var b = frame('Move my chat here', null, register)
    b.appendChild(el('p', 'note', 'On the phone where you already use NooW Chat: open Chat → “📲 Use on another phone”. Then write your number and the code here.'))
    b.appendChild(el('label', null, 'Your phone number'))
    var ph = phoneInput(); b.appendChild(ph.el)
    b.appendChild(el('label', null, 'Code'))
    var ci = el('input'); ci.placeholder = 'ABCD 2345 EFGH 6789'; ci.autocapitalize = 'characters'; ci.style.width = '100%'; b.appendChild(ci)
    var err = el('p', 'err'); b.appendChild(err)
    var go = el('button', 'primary', 'Continue'); go.type = 'button'; b.appendChild(go)
    go.onclick = function () {
      var phone = normPhone(ph.value()), code = ci.value.toUpperCase().replace(/[^A-Z0-9]/g, '')
      if (!phone) { err.textContent = ERR.bad_phone; return }
      if (code.length !== 16 && code.length !== 8) { err.textContent = ERR.no_code; return }
      go.disabled = true; err.textContent = ''
      Promise.all([codeKey(code, phone), codeId(code, phone)]).then(function (k) {
        return rpc('noow_chat_link_take', {p_id: k[1]}, true).then(function (r) {
          if (!r || !r.blob) throw r || {error: 'no_code'}
          var parts = r.blob.split(':')
          return subtle.decrypt({name: 'AES-GCM', iv: unb64(parts[0])}, k[0], unb64(parts[1]))
        })
      }).then(function (pt) {
        var d = JSON.parse(td.decode(pt))
        device = d.device; secret = d.secret; me = d.me; me.keyUp = true
        LS.set('noow-chat-device', device); LS.set('noow-chat-secret', secret); LS.set('noow-chat-me', JSON.stringify(me))
        LS.set('noow-chat-key', JSON.stringify(d.key)); keyPair = null; aesCache = {}
        inbox()
      }).catch(function (e) { go.disabled = false; err.textContent = errText(e && e.error ? e : {error: 'no_code'}) })
    }
  }

  if (STANDALONE) {
    var start = function () { kcStart().then(function () { open(); if (me) setTimeout(kcSave, 1500) }) }
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start)
  }

  function wipeChat() {
    me = null; var N1 = callPlugin(); if (N1) N1.clear().catch(function () {}); LS.del('noow-chat-voip'); voipToken = ''
    ;['noow-chat-me', 'noow-chat-key', 'noow-chat-last', 'noow-chat-device', 'noow-chat-secret', 'noow-chat-peers', 'noow-chat-verified', 'noow-chat-pin', 'noow-chat-pin-tries', 'noow-chat-spin', 'noow-chat-spin-tries', 'noow-chat-walls', 'noow-chat-wallimg', 'noow-chat-groups', 'noow-chat-stars', 'noow-chat-pins', 'noow-chat-secretchats', 'noow-chat-contacts', 'noow-chat-archived', 'noow-chat-favs', 'noow-chat-pubs', 'noow-chat-names'].forEach(function (k) { LS.del(k) })
    kcClear(); try { indexedDB.deleteDatabase('noow-chat-walls') } catch (e) {}
    device = uuid(); secret = rnd(24); LS.set('noow-chat-device', device); LS.set('noow-chat-secret', secret)
    wallUrl = {}; pubCache = {}; keyPair = null; aesCache = {}; unlockedAt = 0; badge.hidden = true
  }
  function deleteAccount() {
    if (!confirm('Delete your chat account and all your messages?')) return
    rpc('noow_chat_delete_account').then(function (r) {
      if (!r || !r.ok) { alert(errText(r)); return }
      me = null; LS.del('noow-chat-me'); LS.del('noow-chat-key'); wipeChat(); register()
    })
  }
  function toggle(on, fn) {
    var t = el('button', 'tg'); t.type = 'button'; t.setAttribute('role', 'switch'); t.setAttribute('aria-checked', String(!!on))
    t.onclick = function () { var v = t.getAttribute('aria-checked') !== 'true'; t.setAttribute('aria-checked', String(v)); fn(v, t) }
    return t
  }
  function setRow(label, control) { var r = el('div', 'set'); r.appendChild(el('span', null, label)); r.appendChild(control); return r }
  function seg(opts, cur, fn) {
    var w = el('div', 'seg')
    opts.forEach(function (o) {
      var bt = el('button', null, o[1]); bt.type = 'button'; bt.setAttribute('aria-pressed', String(o[0] === cur))
      bt.onclick = function () { w.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === bt)) }); fn(o[0]) }
      w.appendChild(bt)
    })
    return w
  }
  function photoToJpeg(file) {
    return new Promise(function (ok, bad) {
      var img = new Image(), url = URL.createObjectURL(file)
      img.onload = function () {
        var n = 256, c = document.createElement('canvas'); c.width = c.height = n
        var sc = Math.max(n / img.width, n / img.height), w = img.width * sc, h = img.height * sc
        c.getContext('2d').drawImage(img, (n - w) / 2, (n - h) / 2, w, h); URL.revokeObjectURL(url)
        var q = .82, d = c.toDataURL('image/jpeg', q)
        while (d.length > 58000 && q > .3) { q -= .1; d = c.toDataURL('image/jpeg', q) }
        ok(d)
      }
      img.onerror = bad; img.src = url
    })
  }
  /* ---------- settings: like WhatsApp, a main list and a page for each part ---------- */
  css.textContent +=
    '#noow-chat .prof{display:flex;align-items:center;gap:14px;padding:14px 6px 18px;border-bottom:1px solid #1f2330;cursor:pointer}' +
    '#noow-chat .prof .me-av{width:64px;height:64px;margin:0;font-size:26px;flex:none}#noow-chat .prof b{display:block;font:800 18px system-ui}#noow-chat .prof span{color:#9aa0ad;font-size:14px}' +
    '#noow-chat .srow{display:flex;align-items:center;gap:14px;padding:13px 6px;border-bottom:1px solid #1f2330;cursor:pointer}' +
    '#noow-chat .srow .si{width:36px;height:36px;border-radius:10px;display:grid;place-items:center;font-size:18px;flex:none}' +
    '#noow-chat .srow .st{flex:1;min-width:0}#noow-chat .srow .st b{display:block;font:700 16px system-ui}#noow-chat .srow .st span{display:block;color:#9aa0ad;font-size:13px;margin-top:1px}' +
    '#noow-chat .srow .ar{color:#5d6373;font:700 20px system-ui}' +
    '#noow-chat .prof{padding:8px 4px 12px;gap:12px}#noow-chat .prof .me-av{width:50px;height:50px;font-size:20px}#noow-chat .prof b{font:800 16px system-ui}#noow-chat .prof span{font-size:12.5px}' +
    '#noow-chat .sg{background:#151925;border:1px solid #ffffff0d;border-radius:14px;margin:0 0 14px;padding:0 10px}#noow-chat .sg>*:last-child{border-bottom:0}#noow-chat .sg .prof{border-bottom:0;padding:12px 2px}#noow-chat .sg .prof>div:nth-child(2){flex:1}' +
    '#noow-chat .srow{gap:12px;padding:8px 4px}#noow-chat .srow .si{width:29px;height:29px;border-radius:8px;font-size:15px}' +
    '#noow-chat .srow .st b{font:650 14.5px system-ui}#noow-chat .srow .st span{font-size:11.5px;margin-top:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#noow-chat .srow .ar{font-size:17px}' +
    '#noow-chat .set{padding:9px 4px;font-size:14.5px}#noow-chat .sec{margin:16px 4px 4px;font-size:11px}' +
    '#noow-chat .tones{display:flex;flex-direction:column}#noow-chat .tones button{display:flex;justify-content:space-between;align-items:center;border:0;border-bottom:1px solid #1f2330;background:none;color:#fff;font:600 14.5px system-ui;padding:11px 4px;text-align:left}' +
    '#noow-chat .tones button[aria-pressed=true]::after{content:"✓";color:#ff4a5e;font-weight:800}'
  function srow(icon, color, title, subtitle, onClick) {
    var r = el('div', 'srow'), i = el('div', 'si', icon), t = el('div', 'st')
    i.style.background = color
    t.appendChild(el('b', null, title)); if (subtitle) t.appendChild(el('span', null, subtitle))
    r.appendChild(i); r.appendChild(t); r.appendChild(el('div', 'ar', '›'))
    r.onclick = onClick
    return r
  }
  function savedMe(r) { if (r && r.name) { me.name = r.name; if ('avatar_v' in r) { me.avatar_v = r.avatar_v; me.has_avatar = r.has_avatar }; if ('receipts' in r) me.receipts = r.receipts; if ('show_online' in r) me.show_online = r.show_online; LS.set('noow-chat-me', JSON.stringify(me)); return true } alert(errText(r)); return false }
  /* ---------- v274: settings, wallpaper and security screens ---------- */
  var SI = {
    star: '<path d="m12 3 2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.5l6.3-.8z"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    key: '<circle cx="8" cy="15" r="4.5"/><path d="M11.3 11.7 20 3M16.5 6.5l3 3"/>',
    shield: '<path d="M12 2.8 4.5 5.5v6c0 4.6 3.2 8 7.5 9.7 4.3-1.7 7.5-5.1 7.5-9.7v-6z"/><path d="m8.8 12 2.3 2.3 4.3-4.6"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    chat: '<path d="M4 20l1.3-4.2A8.2 8.2 0 1 1 8.6 19z"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="m4 18 5.5-5 3.5 3 3-2.5 4.5 4"/>',
    bell: '<path d="M6 16V10.5a6 6 0 0 1 12 0V16l1.5 2h-15zM10 20.5h4"/>',
    people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.6"/><path d="M16 14.2a5 5 0 0 1 5.5 5"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.7M12 18.5v2.7M2.8 12h2.7M18.5 12h2.7M5.5 5.5l1.9 1.9M16.6 16.6l1.9 1.9M18.5 5.5l-1.9 1.9M7.4 16.6l-1.9 1.9"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 17v.01"/>',
    send: '<path d="M21 3 10 14M21 3l-6.5 18-4.5-7-7-4.5z"/>',
    trash: '<path d="M4 6.5h16M9 6.5V4h6v2.5M6.5 6.5 7.5 20h9l1-13.5"/>',
    timer: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 2M9.5 2.5h5"/>',
    block: '<circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/>',
    call: '<path d="M5 3.5h3.5l1.8 4.5-2.3 1.4a11 11 0 0 0 6.6 6.6l1.4-2.3 4.5 1.8V19a2 2 0 0 1-2 2A17 17 0 0 1 3 5.5a2 2 0 0 1 2-2z"/>'
  }
  css.textContent +=
    '#noow-chat .hd,#noow-chat .body,#noow-chat .ft,#noow-chat .rbar{position:relative;z-index:1}#noow-chat .menu{z-index:6}#noow-chat .tabs{z-index:4}' +
    '#noow-chat.th .body{background:none}#noow-chat .wl{position:absolute;inset:0;z-index:0;overflow:hidden;background:#0b0d12}#noow-chat .wl .wp{position:absolute;inset:0}#noow-chat .wl .wd{position:absolute;inset:0;background:#000;opacity:0}' +
    '#noow-chat.th .day{background:#10131bcc;color:#dfe2ea;border-radius:10px;padding:4px 10px;text-align:center;max-width:86%}#noow-chat.th.lightwall .day{background:#ffffffd9;color:#333}' +
    '#noow-chat .keyb{align-self:stretch;background:#3a2a08;border:1px solid #c99a06;border-radius:14px;padding:12px 14px;margin:6px 0}#noow-chat .keyb b{display:block;font:700 15px system-ui}#noow-chat .keyb p{margin:4px 0 10px;font:14px/1.4 system-ui;color:#f3e6c4}#noow-chat .keyb button{border:0;border-radius:10px;background:#ffd60a;color:#1a1400;font:700 14px system-ui;padding:10px 14px}' +
    '#noow-chat.sv .hd{background:#0b0d12;border-bottom:0}#noow-chat.sv .hd h2{font:700 19px system-ui}#noow-chat.sv .body{padding:6px 16px calc(env(safe-area-inset-bottom) + 28px)}#noow-chat.sv.wa .body{padding-bottom:calc(env(safe-area-inset-bottom) + 96px)}' +
    '#noow-chat .cd{background:#181b24;border-radius:16px;margin:0 0 8px;overflow:hidden}#noow-chat .cdt{font:600 13.5px system-ui;color:#9aa0ad;margin:20px 14px 7px}#noow-chat .cdf{font:13px/1.45 system-ui;color:#9aa0ad;margin:0 14px 18px}' +
    '#noow-chat .cr{display:flex;align-items:center;gap:13px;width:100%;min-height:54px;padding:9px 14px;border:0;background:none;color:#f2f3f7;font:16px system-ui;text-align:left;box-sizing:border-box;position:relative}#noow-chat .cr+.cr::before{content:"";position:absolute;top:0;left:57px;right:0;border-top:1px solid #262a35}#noow-chat .cr.ni+.cr.ni::before{left:14px}' +
    '#noow-chat button.cr:active{background:#222632}#noow-chat .cr .ci2{width:30px;height:30px;border-radius:8px;display:grid;place-items:center;flex:none;color:#fff}#noow-chat .cr .ci2 svg{width:19px;height:19px}' +
    '#noow-chat .cr .ct{flex:1;min-width:0}#noow-chat .cr .ct small{display:block;color:#9aa0ad;font:13px/1.35 system-ui;margin-top:1px}#noow-chat .cr .cv{color:#9aa0ad;font:15px system-ui;flex:none;max-width:48%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#noow-chat .cr .cv.good{color:#30d158}#noow-chat .cr .cv.warn{color:#ffb340}#noow-chat .cr .ca{color:#5d6373;flex:none;width:8px;height:14px}#noow-chat .cr.red{color:#ff6b7d}' +
    '#noow-chat .pfc{display:flex;align-items:center;gap:14px;padding:14px;width:100%;border:0;background:none;color:#fff;text-align:left}#noow-chat .pfc .me-av{width:62px;height:62px;margin:0;font-size:25px;flex:none}#noow-chat .pfc b{display:block;font:700 20px system-ui}#noow-chat .pfc span{color:#9aa0ad;font:15px system-ui}' +
    '#noow-chat .sg3{display:flex;background:#10131a;border-radius:11px;padding:3px;margin:4px 14px 14px}#noow-chat .sg3 button{flex:1;min-height:38px;border:0;border-radius:9px;background:none;color:#c8ccd6;font:600 14px system-ui;padding:6px 4px}#noow-chat .sg3 button[aria-pressed=true]{background:#d2042d;color:#fff}' +
    '#noow-chat .crl{padding:13px 14px 7px;font:16px system-ui}#noow-chat .sw{display:flex;flex-wrap:wrap;gap:12px;padding:2px 14px 16px}#noow-chat .sw button,#noow-chat .sw label{width:44px;height:44px;border-radius:22px;border:0;padding:0;margin:0;position:relative;box-shadow:inset 0 0 0 1px #ffffff2e}#noow-chat .sw [aria-pressed=true]{outline:3px solid #fff;outline-offset:2px}#noow-chat .sw label{display:grid;place-items:center;background:conic-gradient(red,#ff0,#0f0,#0ff,#00f,#f0f,red);overflow:hidden}#noow-chat .sw input{position:absolute;inset:0;opacity:0;width:100%;height:100%;padding:0}' +
    '#noow-chat .wg{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}#noow-chat .wg button{aspect-ratio:9/15;border:0;border-radius:14px;padding:0;box-shadow:inset 0 0 0 1px #ffffff1f;overflow:hidden}#noow-chat .wg button[aria-pressed=true]{outline:3px solid #ff2d46;outline-offset:2px}' +
    '#noow-chat .wst{font:800 24px system-ui;color:#fff;position:relative;margin:2px 4px 10px;align-self:flex-start}#noow-chat .wsr{display:flex;align-items:center;gap:12px;position:relative;align-self:stretch;width:100%;box-sizing:border-box;padding:7px 4px;color:#fff}#noow-chat .wsr .t{flex:1;min-width:0}#noow-chat .wsr b{display:block;font:700 16px system-ui}#noow-chat .wsr span{font:14px system-ui;color:#e3e5ec}#noow-chat .wsr i{font:13px system-ui;color:#e3e5ec}' +
    '#noow-chat.hw .big,#noow-chat.hw .row b,#noow-chat.hw .row span:not(.u),#noow-chat.hw .row i,#noow-chat.hw .note{text-shadow:0 1px 4px #000a}#noow-chat.hw .row span:not(.u),#noow-chat.hw .row i,#noow-chat.hw .cdt,#noow-chat.hw .cdf{color:#e3e5ec}#noow-chat.hw .srch,#noow-chat.hw .cd{background:#14161ecc;backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px)}' +
    '#noow-chat .wtwo{display:flex;gap:10px;margin:8px 0}#noow-chat .wtwo button{flex:1;height:50px;border:0;border-radius:16px;background:#242a38;color:#fff;font:600 15px system-ui}#noow-chat .wpick.hey{outline:3px solid #fff;outline-offset:2px}' +
    '#noow-chat .wpick{display:flex;align-items:center;justify-content:center;gap:10px;position:relative;height:54px;border-radius:16px;background:#d2042d;color:#fff;font:700 16px system-ui;margin:0 0 6px;overflow:hidden}#noow-chat .wpick svg{width:22px;height:22px}#noow-chat .wpick input{position:absolute;inset:0;width:100%;height:100%;opacity:0;padding:0}' +
    '#noow-chat .wprev{position:relative;height:210px;border-radius:18px;overflow:hidden;margin:0 0 14px;display:flex;flex-direction:column;justify-content:flex-end;gap:6px;padding:14px;box-sizing:border-box}#noow-chat .wprev .m{position:relative;z-index:1}' +
    '#noow-chat .wed{position:absolute;inset:0;z-index:8;background:#000;display:flex;flex-direction:column}#noow-chat .wed .msgs{position:relative;z-index:1;flex:1;justify-content:center;padding:0 16px}#noow-chat .wed .wbar{position:relative;z-index:1;background:#10131be8;border-radius:22px 22px 0 0;padding:16px 18px calc(env(safe-area-inset-bottom) + 16px)}' +
    '#noow-chat .wed .rg{display:grid;grid-template-columns:64px 1fr;align-items:center;gap:12px;font:600 15px system-ui;min-height:44px}#noow-chat .wed input[type=range]{width:100%;padding:0;border:0;background:none;accent-color:#ff2d46;height:32px}#noow-chat .wed .wb{display:flex;gap:10px;margin-top:10px}#noow-chat .wed .wb button{margin:0;min-height:50px}' +
    '#noow-chat .pmsg{text-align:center;font:600 18px system-ui;margin:14px 0 20px;min-height:24px}#noow-chat .plock{display:grid;place-items:center;margin-top:5vh;color:#ff4a5e}#noow-chat .plock svg{width:38px;height:38px}#noow-chat .pdots{display:flex;gap:16px;justify-content:center;height:16px;margin-bottom:34px}#noow-chat .pdots i{width:14px;height:14px;border-radius:7px;border:1.5px solid #8e93a0;box-sizing:border-box}#noow-chat .pdots i.on{background:#fff;border-color:#fff}' +
    '#noow-chat .pdots.bad{animation:ncShake .35s}@keyframes ncShake{25%{transform:translateX(-9px)}50%{transform:translateX(9px)}75%{transform:translateX(-5px)}}@media (prefers-reduced-motion:reduce){#noow-chat .pdots.bad{animation:none}}' +
    '#noow-chat .ppad{display:grid;grid-template-columns:repeat(3,76px);gap:16px 22px;justify-content:center}#noow-chat .ppad button{height:76px;border-radius:38px;border:0;background:#20242f;color:#fff;font:500 30px system-ui}#noow-chat .ppad button:active{background:#3a3f4e}#noow-chat .ppad button:disabled,#noow-chat .ppad .del{background:none}#noow-chat .ppad.off{opacity:.3}' +
    '#noow-chat .shd{text-align:center;padding:10px 10px 18px}#noow-chat .shd svg{width:56px;height:56px;color:#30d158}#noow-chat .shd.warn svg{color:#ffb340}#noow-chat .shd b{display:block;font:700 20px system-ui;margin:8px 0 4px}#noow-chat .shd p{margin:0;color:#b9bdc8;font:15px/1.45 system-ui}' +
    '#noow-chat .scode{display:grid;grid-template-columns:repeat(3,auto);justify-content:center;gap:12px 24px;font:600 24px ui-monospace,Menlo,monospace;background:#181b24;border-radius:16px;padding:22px 10px;margin:8px 0 12px}' +
    '.ncover{position:fixed;inset:0;z-index:100009;background:#0b0d12;display:grid;place-items:center}.ncover img{width:96px;height:96px;border-radius:24px}'

  /* ---------- v276: the NooW look ---------- */
  css.textContent +=
    // screens: black with a red glow that comes from the logo wave
    '#noow-chat{background:#08080c;-webkit-font-smoothing:antialiased}#noow-chat:not(.th)::before{content:"";position:absolute;left:-20%;right:-20%;top:-190px;height:460px;z-index:0;pointer-events:none;background:radial-gradient(50% 50% at 50% 50%,#c4082f8c,#7a061e45 45%,#08080c00 75%)}' +
    '#noow-chat:not(.th) .body,#noow-chat.wa .body,#noow-chat.sv .hd,#noow-chat.wa .hd,#noow-chat:not(.th) .hd{background:none;border-bottom:0}' +
    '#noow-chat .big{font:800 36px/1.1 system-ui;letter-spacing:-.02em;margin:0 2px 14px}#noow-chat .ic,#noow-chat .rb{background:#ffffff1a}#noow-chat .rb.acc{background:linear-gradient(145deg,#ff3b57,#b8062b);box-shadow:0 6px 18px #d2042d66}' +
    // search and filters
    '#noow-chat .srch{background:#ffffff17;border-radius:16px;padding:0 14px;min-height:46px;margin-bottom:12px}#noow-chat .srch svg{color:#d3d5dd}#noow-chat .srch input::placeholder{color:#b9bcc7}#noow-chat .chips{gap:8px;padding:0 0 12px;overflow-x:auto;scrollbar-width:none}#noow-chat .chips button{flex:none;min-height:36px;padding:0 16px;border-radius:18px;background:#ffffff14;color:#e4e6ec}#noow-chat .chips button[aria-pressed=true]{background:#fff;color:#14060a}' +
    // chat list: every chat in one soft card
    '#noow-chat.wa .xrow{border:0;min-height:44px;padding:8px 6px;gap:16px}#noow-chat.wa .row{padding:8px 6px;min-height:58px;box-sizing:border-box;border-radius:16px;gap:12px}#noow-chat.wa .row:active{background:#ffffff12}#noow-chat.wa .row::after{left:62px;border-color:#ffffff12}#noow-chat.wa .row .av,#noow-chat .row .av{width:44px;height:44px;border-radius:22px;font:700 17px system-ui}#noow-chat.wa .row b{font:650 16px system-ui}#noow-chat.wa .row span{font-size:14px;color:#a9adba}#noow-chat.wa .row .u{color:#fff;font:700 13px system-ui;min-width:22px;box-sizing:border-box;text-align:center;border-radius:11px;padding:3px 7px;background:#ff2d46}' +
    // tab bar
    '#noow-chat .tabs{background:#17181fcc;backdrop-filter:blur(24px) saturate(1.6);-webkit-backdrop-filter:blur(24px) saturate(1.6);border-color:#ffffff1f;box-shadow:0 12px 34px #000a}#noow-chat .tabs button{min-height:50px;color:#b9bcc7}#noow-chat .tabs button[aria-current=page]{background:linear-gradient(145deg,#e4163a,#a00424);color:#fff}' +
    // cards
    '#noow-chat .cd{background:#ffffff12;border-radius:20px}#noow-chat .cr{min-height:56px}#noow-chat .cr+.cr::before{border-color:#ffffff14}#noow-chat .cdt,#noow-chat .cdf{color:#b3b7c3}#noow-chat .pfc{padding:18px 16px}#noow-chat .pfc .me-av{width:70px;height:70px;border-radius:35px;box-shadow:0 0 0 3px #08080c,0 0 0 5px #ff2d46}#noow-chat .pfc b{font-size:22px}' +
    // inside a chat
    '#noow-chat.th .hd{background:#0c0d12c7;backdrop-filter:blur(24px) saturate(1.5);-webkit-backdrop-filter:blur(24px) saturate(1.5);border-bottom:1px solid #ffffff14}#noow-chat.th .hd h2{font:700 18px system-ui}#noow-chat.th .hd small{color:#c3c6d0}#noow-chat .ic.cl{background:#ff2d4626;color:#ff7085}' +
    '#noow-chat .m{padding:9px 13px;border-radius:20px;border-bottom-left-radius:7px;background:#23262f;line-height:1.35;box-shadow:0 1px 3px #0005}#noow-chat .m.me{border-bottom-left-radius:20px;border-bottom-right-radius:7px;background:linear-gradient(160deg,color-mix(in srgb,var(--bub,#a10a28) 82%,#fff 10%),var(--bub,#a10a28))}#noow-chat .m small{font-size:11px;color:#ffffffc7}#noow-chat.lightwall .m:not(.me) small{color:#555}' +
    '#noow-chat .m small .tk.rd{color:#8fdcff}#noow-chat .msgs{gap:5px}@keyframes ncIn{from{opacity:0;transform:translateY(8px) scale(.97)}}#noow-chat .msgs .m:last-of-type{animation:ncIn .18s ease-out}@media (prefers-reduced-motion:reduce){#noow-chat .msgs .m:last-of-type{animation:none}}' +
    '#noow-chat.th .ft{background:none;border:0;padding:6px 10px calc(env(safe-area-inset-bottom) + 10px);align-items:center}#noow-chat.th .ft input{min-height:46px;border-radius:23px;padding:0 18px;border:1px solid #ffffff1f;background:#191b23eb}#noow-chat.th .ft input::placeholder{color:#b3b7c3}#noow-chat.th .ft .pass{height:46px;border-radius:23px;background:#191b23eb;border:1px solid #ffffff1f}#noow-chat.th .ft .send{width:46px;height:46px;border-radius:23px;background:linear-gradient(145deg,#ff3b57,#b8062b)!important}#noow-chat .send svg{width:22px;height:22px}#noow-chat .ft .send{display:grid;place-items:center}' +
    '#noow-chat .menu{background:#1b1d26f2;backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);border-color:#ffffff1f;border-radius:18px;box-shadow:0 18px 50px #000b}#noow-chat .menu button{min-height:46px;font-weight:550}#noow-chat .menu button+button{border-top:1px solid #ffffff10}' +
    '#noow-chat .primary{background:linear-gradient(145deg,#f0233f,#b0052a);border-radius:18px;min-height:54px}#noow-chat .ghost{border-radius:18px;min-height:48px;border-color:#ffffff2e;color:#eceef3}#noow-chat .rlogo{box-shadow:0 14px 44px #d2042d59}'
  css.textContent += '#noow-call .bar{gap:12px;flex-wrap:wrap;padding:0 8px}#noow-call .bar button{width:62px;height:62px;border-radius:31px}#noow-call{background:radial-gradient(90% 50% at 50% 0%,#8a0a2b 0,#1a060c 60%,#08080c 100%)}'
  css.textContent += '#noow-chat .row .pass{border:0;border-radius:17px;background:#ffffff1f;color:#fff;font:650 14px system-ui;padding:0 14px;flex:none}'
  css.textContent +=
    '#noow-call .bar{display:grid;grid-template-columns:repeat(3,1fr);gap:20px 8px;box-sizing:border-box;width:calc(100% - 28px);max-width:420px;margin:0 14px calc(env(safe-area-inset-bottom) + 18px);padding:24px 12px 20px;border-radius:34px;background:#1b1c23d9;backdrop-filter:blur(26px) saturate(1.5);-webkit-backdrop-filter:blur(26px) saturate(1.5);border:1px solid #ffffff17;box-shadow:0 18px 50px #000a}' +
    '#noow-call .bar:empty{visibility:hidden}#noow-call .bar:has(>.cx:only-child){grid-template-columns:1fr}#noow-call .bar:has(>.cx:nth-child(2):last-child){grid-template-columns:1fr 1fr}' +
    '#noow-call .cx{display:flex;flex-direction:column;align-items:center;gap:9px}#noow-call .cx span{font:600 14px system-ui;color:#f2f3f7}' +
    '#noow-call .bar .cx button{width:70px;height:70px;border-radius:35px;background:#050507;box-shadow:inset 0 0 0 1px #ffffff17;backdrop-filter:none;transition:background .15s,transform .1s}#noow-call .bar .cx button:active{transform:scale(.94)}#noow-call .bar .cx button[aria-pressed=true]{background:#fff;color:#0a0a0d}#noow-call .bar .cx button:disabled{color:#ffffff4d;background:#ffffff0a}#noow-call .bar .cx button:disabled+span{color:#a4a8b4}' +
    '#noow-call .bar .cx .end{background:linear-gradient(160deg,#ff3b4e,#c4082f)}#noow-call .bar .cx .ok{background:linear-gradient(160deg,#3fe07a,#16a34a)}#noow-call .bar button svg{width:29px;height:29px}' +
    '#noow-call .top{margin-top:calc(env(safe-area-inset-top) + 48px)}#noow-call .top b{font:750 30px system-ui;letter-spacing:-.01em}#noow-call .top span{font:500 17px system-ui;color:#d9dbe3}#noow-call .big{width:136px;height:136px;border-radius:68px;font:700 54px system-ui;margin-top:36px;box-shadow:0 0 0 10px #ffffff0d,0 0 0 24px #ffffff08}' +
    '#noow-call.mini{inset:auto 12px auto 12px;top:calc(env(safe-area-inset-top) + 66px);height:52px;border-radius:26px;background:linear-gradient(145deg,#22c55e,#128a3f);flex-direction:row;justify-content:center;overflow:hidden;box-shadow:0 10px 30px #000a;cursor:pointer}#noow-call.mini .bar,#noow-call.mini .big,#noow-call.mini video{display:none!important}#noow-call.mini .top{margin:0;display:flex;gap:10px;align-items:center;text-shadow:none}#noow-call.mini .top b{font:700 16px system-ui}#noow-call.mini .top span{margin:0;font:600 15px system-ui;color:#fff}'
  /* ---------- keyboard: the screen ends where the keyboard begins ---------- */
  var kbT = null, kbFull = 0
  function kbTyping() { var a = document.activeElement; return !!(a && root && root.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName) && !/^(checkbox|radio|range|file|color|button)$/.test(a.type)) }
  function kbFit() {
    if (!root) return
    var v = window.visualViewport, full = Math.max(window.innerHeight, document.documentElement.clientHeight), typing = kbTyping()
    if (!typing) { kbFull = full; root.style.height = root.style.top = root.style.bottom = ''; root.classList.remove('kb'); return }
    var h = v ? v.height : full, base = Math.max(kbFull, full)
    // some app windows do not tell the size of the keyboard: use a safe guess on iPhone
    if (base - h < 120 && window.innerHeight >= base - 120 && isIOS() && (isNative() || STANDALONE) && matchMedia('(pointer:coarse)').matches && Date.now() - kbAt > 450) h = Math.round(base * .585)
    if (base - h < 120) { root.style.height = root.style.top = root.style.bottom = ''; root.classList.remove('kb'); return }
    var end = root.querySelector('.body'), stick = end && end.scrollHeight - end.scrollTop - end.clientHeight < 160
    root.style.top = (v ? Math.max(0, v.offsetTop) : 0) + 'px'; root.style.bottom = 'auto'; root.style.height = Math.round(h) + 'px'; root.classList.add('kb')
    if (/^thread:/.test(view || '') && end && (stick || !kbWas)) end.scrollTop = end.scrollHeight
    kbWas = true
  }
  var kbAt = 0, kbWas = false
  document.addEventListener('focusin', function () { if (!kbTyping()) return; kbAt = Date.now(); kbWas = false; clearTimeout(kbT); [60, 250, 500, 900].forEach(function (t) { setTimeout(kbFit, t) }) })
  document.addEventListener('focusout', function () { clearTimeout(kbT); kbT = setTimeout(function () { kbFit(); if (window.scrollY) window.scrollTo(0, 0) }, 80) })
  if (window.visualViewport) { window.visualViewport.addEventListener('resize', kbFit); window.visualViewport.addEventListener('scroll', kbFit) }
  css.textContent += '#noow-chat.kb.th .ft{padding-bottom:8px}#noow-chat.kb .tabs{display:none}#noow-chat.th .ft input{font-size:17px}'
  function sicon(n, color) { var i = el('span', 'ci2'); i.innerHTML = SV + SI[n] + '</svg>'; i.style.background = color; return i }
  // one line in a card. o: icon, color, title, sub, value, tone, go (tap), control, red
  function line(o) {
    var x = el(o.go ? 'button' : 'div', 'cr' + (o.icon ? '' : ' ni') + (o.red ? ' red' : '')); if (o.go) { x.type = 'button'; x.onclick = o.go }
    if (o.icon) x.appendChild(sicon(o.icon, o.color || '#3d4354'))
    var t = el('span', 'ct', o.title); if (o.sub) t.appendChild(el('small', null, o.sub)); x.appendChild(t)
    if (o.value) x.appendChild(el('span', 'cv' + (o.tone ? ' ' + o.tone : ''), o.value))
    if (o.control) { o.control.setAttribute('aria-label', o.title); x.appendChild(o.control) }
    if (o.go && !o.red) { var a = el('span'); a.innerHTML = '<svg class="ca" viewBox="0 0 8 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1 1 6 6-6 6"/></svg>'; a.style.display = 'flex'; x.appendChild(a) }
    return x
  }
  function card(b, title, rows, foot) {
    if (title) b.appendChild(el('div', 'cdt', title))
    var c = el('div', 'cd'); rows.forEach(function (x) { if (x) c.appendChild(x) }); b.appendChild(c)
    if (foot) b.appendChild(el('p', 'cdf', foot))
    return c
  }
  function seg3(opts, cur, fn) {
    var w = seg(opts, cur, fn); w.className = 'sg3'; return w
  }
  function page2(title, back) { var b = frame(title, null, back); root.classList.add('sv'); return b }

  function codeView(phone, name, pub, back) {
    view = 'code'
    var b = page2('Security code', back), who = name || phone, ok = verified()[phone] === pub
    b.appendChild(el('p', 'cdf', 'Compare these numbers with ' + who + ', in person or on a call. If they are the same on both phones, nobody is between you.'))
    var box = el('div', 'scode'); b.appendChild(box)
    loadKeys().then(function (kp) { return safetyCode(kp.pub, pub) }).then(function (c) { c.split(' ').forEach(function (p) { box.appendChild(el('span', null, p)) }) })
    card(b, null, [line({icon: 'shield', color: '#1f9d55', title: 'Checked', sub: 'I compared the code with ' + who, control: toggle(ok, function (v, t) {
      if (v && !askTrust(phone, who, pub)) { t.setAttribute('aria-checked', 'false'); return }
      var a = verified(); if (v) a[phone] = pub; else delete a[phone]; LS.set('noow-chat-verified', JSON.stringify(a))
    })})], 'If the code changes later, NooW Chat warns you and does not send anything until you accept it.')
  }

  /* wallpaper: key = one chat, null = all chats */
  function wallpaperView(key, back, title) {
    view = 'settings:wall'
    var b = page2('Wallpaper', back), cur = wallFor(key), own = key && !!chatWalls()[key]
    var home = key === 'home'
    if (!key || home) { var ws = seg3([['home', 'Main screen'], ['all', 'In the chats']], home ? 'home' : 'all', function (v) { wallpaperView(v === 'home' ? 'home' : null, back) }); ws.style.margin = '4px 0 10px'; b.appendChild(ws) }
    b.appendChild(el('p', 'cdf', home ? 'Behind the list of your chats, Calls, Groups, Contacts and You.' : key ? 'Only for the chat with ' + title + '.' : 'Behind the messages. You can also give one chat its own: open it → ⋮ → Wallpaper.'))
    if (home && !own) cur = {wall: '#0f121a', dim: 45, blur: 0, id: 'home'}
    var pv = el('div', 'wprev'); pv.appendChild(wallLayer()); b.appendChild(pv); wallSample(pv, home)
    var pick = el('label', 'wpick'); pick.innerHTML = SV + SI.image + '</svg>'; pick.appendChild(document.createTextNode('Choose from Photos'))
    var f = el('input'); f.type = 'file'; f.accept = 'image/*'; f.setAttribute('aria-label', 'Choose from Photos'); pick.appendChild(f); b.appendChild(pick)
    var two = el('div', 'wtwo'), zg = el('button', null, 'Open Zedge'), ps = el('button', null, 'Paste picture'); zg.type = ps.type = 'button'; two.appendChild(zg); two.appendChild(ps); b.appendChild(two)
    var tip = el('p', 'cdf', 'Zedge has millions of wallpapers. Download one there, come back and tap "Choose from Photos". A copied picture can be pasted. The wallpaper of your iPhone works the same way: take it from Photos.'); b.appendChild(tip)
    zg.onclick = function () {
      window.open('https://www.zedge.net/', '_blank')
      var seen = function () { if (document.visibilityState !== 'visible') return; document.removeEventListener('visibilitychange', seen); if (!pick.isConnected) return; tip.textContent = 'Did you download one? Tap "Choose from Photos": it is the newest picture.'; pick.classList.add('hey'); b.scrollTop = 0 }
      setTimeout(function () { document.addEventListener('visibilitychange', seen) }, 300)
    }
    ps.onclick = function () {
      if (!navigator.clipboard || !navigator.clipboard.read) { tip.textContent = 'This phone can not paste pictures here. Use "Choose from Photos".'; return }
      navigator.clipboard.read().then(function (l) {
        for (var i = 0; i < l.length; i++) { var ty = l[i].types.filter(function (x) { return /^image\//.test(x) })[0]; if (ty) return l[i].getType(ty) }
        throw Error('none')
      }).then(function (bl) { wallPhotoEdit(bl, key, done) }).catch(function (e) { tip.textContent = e && e.message === 'none' ? 'There is no copied picture. In Zedge or Safari hold the picture, then tap Copy.' : 'Pasting was not allowed. Tap again and choose Paste.' })
    }
    f.onchange = function () { if (f.files[0]) wallPhotoEdit(f.files[0], key, done); f.value = '' }
    function done() { wallpaperView(key, back, title) }
    function use(w) { var o = {wall: w, dim: home ? 45 : cur.wall === 'photo' ? 15 : cur.dim, blur: cur.wall === 'photo' ? 0 : cur.blur}; setWall(key, o); cur = wallFor(key); show() }
    function show() { paintWall(pv.querySelector('.wl'), cur); pv.classList.toggle('lt', wallLight(cur.wall)); root.classList.toggle('lightwall', wallLight(cur.wall)); b.querySelectorAll('[data-c]').forEach(function (x) { x.setAttribute('aria-pressed', String(x.dataset.c === cur.wall)) }); tune.hidden = !(cur.wall === 'photo' || /^i_/.test(cur.wall)) }
    var tune = card(b, null, [line({icon: 'gear', title: 'Adjust picture', sub: 'Darker or softer, so the text is easy to read', go: function () {
      (cur.wall === 'photo' ? wallPhoto(cur.id) : Promise.resolve('/chat/wall/' + cur.wall.slice(2) + '.jpg?v=1')).then(function (u) { wallEdit(u, cur, function (o) { setWall(key, {wall: cur.wall, dim: o.dim, blur: o.blur}); done() }) })
    }})])
    if (own) card(b, null, [line({title: home ? 'Remove this background' : 'Use the same as all chats', red: true, go: function () { setWall(key, null); done() }})])
    b.appendChild(el('div', 'cdt', 'Colors')); var sw = el('div', 'sw'); sw.style.padding = '4px 2px 16px'; b.appendChild(sw)
    ;(home ? WALLC.filter(function (h) { return !isLight(h) }) : ['wave'].concat(WALLC)).forEach(function (h) { var x = el('button'); x.type = 'button'; x.dataset.c = h; x.style.background = WALL[h] || h; x.setAttribute('aria-label', h === 'wave' ? 'NooW standard' : h); x.onclick = function () { use(h) }; sw.appendChild(x) })
    var cl = el('label'), ci = el('input'); ci.type = 'color'; ci.value = /^#/.test(cur.wall) ? cur.wall : '#1b2a4a'; ci.setAttribute('aria-label', 'Own color'); cl.appendChild(ci); sw.appendChild(cl)
    ci.oninput = function () { use(ci.value.toLowerCase()) }
    show()
  }
  function wallSample(box, home) {      // how it will look: two rows of the list, or two messages
    if (!home) { box.appendChild(el('div', 'm', 'Where are you?')); var pm = el('div', 'm me', 'Five minutes away'); pm.style.background = BUB[prefs().bubble]; box.appendChild(pm); return }
    box.appendChild(el('div', 'wst', 'Chats'))
    ;[['Anna', 'See you later!', '16:05'], ['Mark', 'You: On my way', '15:48']].forEach(function (x) {
      var w = el('div', 'wsr'), a = el('div', 'av'), t = el('div', 't'); avatarInto(a, x[0], 0, false, x[0]); t.appendChild(el('b', null, x[0])); t.appendChild(el('span', null, x[1])); w.appendChild(a); w.appendChild(t); w.appendChild(el('i', null, x[2])); box.appendChild(w)
    })
  }
  function wallPhotoEdit(file, key, then) {
    loadImage(file).then(function (img) {
      // sharp on every phone: up to 2800 px high, cut to the shape of this screen
      var ar = Math.min(1, Math.max(.4, innerWidth / Math.max(innerHeight, 1))), w = img.naturalWidth, h = img.naturalHeight, cw = Math.min(w, h * ar), ch = Math.min(h, cw / ar)
      var k = Math.min(1, 2800 / ch), cv = document.createElement('canvas'); cv.width = Math.round(cw * k); cv.height = Math.round(ch * k)
      cv.getContext('2d').drawImage(img, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, cv.width, cv.height); URL.revokeObjectURL(img.src)
      return new Promise(function (ok, bad) { cv.toBlob(function (bl) { bl ? ok(bl) : bad(Error('photo')) }, 'image/jpeg', .88) })
    }).then(function (bl) {
      var u = URL.createObjectURL(bl)
      wallEdit(u, {wall: 'photo', dim: key === 'home' ? 45 : 15, blur: 0, home: key === 'home'}, function (o) {
        fileBytes(bl).then(function (buf) { return wallPut(key || 'all', buf) }).then(function () { setWall(key, {wall: 'photo', dim: o.dim, blur: o.blur}); URL.revokeObjectURL(u); then() },
          function () { alert('The photo could not be saved. The phone storage may be full.') })
      })
    }).catch(function () { alert('This photo can not be used.') })
  }
  function wallEdit(url, start, save) {
    var o = el('div', 'wed'), l = wallLayer(), st = {wall: start.wall, dim: start.dim, blur: start.blur, url: url}; o.appendChild(l)
    var ms = el('div', 'msgs'); wallSample(ms, start.home || start.id === 'home'); o.appendChild(ms)
    var bar = el('div', 'wbar'); o.appendChild(bar)
    ;[['Darker', 'dim', 70], ['Softer', 'blur', 20]].forEach(function (x) {
      var g = el('label', 'rg', x[0]), i = el('input'); g.style.margin = '0'; g.style.color = '#fff'; i.type = 'range'; i.min = 0; i.max = x[2]; i.value = st[x[1]]; i.setAttribute('aria-label', x[0]); g.appendChild(i); bar.appendChild(g)
      i.oninput = function () { st[x[1]] = +i.value; paintWall(l, st) }
    })
    var w = el('div', 'wb'), c = el('button', 'ghost', 'Cancel'), s = el('button', 'primary', 'Use this wallpaper'); c.type = s.type = 'button'; w.appendChild(c); w.appendChild(s); bar.appendChild(w)
    c.onclick = function () { o.remove() }; s.onclick = function () { s.disabled = true; setTimeout(function () { s.disabled = false }, 1500); save({dim: st.dim, blur: st.blur}) }
    paintWall(l, st); root.appendChild(o)
  }

  function settingsView(page) {
    var c = prefs(), b, back = function () { settingsView() }
    var server = function (key2) { return function (v, t) { var q = {}; q['p_' + key2] = v; rpc('noow_chat_settings', q).then(function (r) { if (!savedMe(r)) t.setAttribute('aria-checked', String(!v)) }) } }
    if (!page) {
      view = 'settings'
      b = mainShell('you', 'Settings'); root.classList.add('sv')
      root.querySelectorAll('.hd .rb').forEach(function (x) { x.style.display = 'none' })
      var pf = el('button', 'pfc'), av = el('div', 'me-av'), t = el('div'); pf.type = 'button'
      avatarInto(av, me.phone, me.avatar_v || 0, !!me.has_avatar, me.name)
      t.appendChild(el('b', null, me.name)); t.appendChild(el('span', null, me.phone)); pf.appendChild(av); pf.appendChild(t); pf.onclick = function () { settingsView('profile') }
      card(b, null, [pf])
      card(b, 'Your chats', [
        line({icon: 'image', color: '#d2042d', title: 'Wallpaper', sub: 'Main screen and chats', go: function () { wallpaperView('home', back) }}),
        line({icon: 'chat', color: '#0a84ff', title: 'Bubbles and text', go: function () { settingsView('chats') }}),
        line({icon: 'star', color: '#b88400', title: 'Starred messages', go: starredView}),
        line({icon: 'lock', color: '#5b3fd1', title: 'Secret chats', go: secretChats})])
      card(b, 'Safety', [
        line({icon: 'shield', color: '#1f9d55', title: 'Security', value: LS.get('noow-chat-pin') ? 'PIN on' : 'PIN off', tone: LS.get('noow-chat-pin') ? 'good' : 'warn', go: function () { settingsView('security') }}),
        line({icon: 'eye', color: '#2f6fde', title: 'Privacy', go: function () { settingsView('privacy') }})])
      card(b, 'App', [
        line({icon: 'bell', color: '#d9601a', title: 'Notifications', go: function () { settingsView('notif') }}),
        line({icon: 'people', color: '#6a2bb8', title: 'Contacts', go: function () { settingsView('contacts') }}),
        line({icon: 'key', color: '#3b5bdb', title: 'Account', go: function () { settingsView('account') }}),
        isNative() ? line({icon: 'gear', color: '#636366', title: 'iPhone settings', sub: 'Camera, microphone, photos, contacts', go: function () { location.href = 'app-settings:' }}) : null])
      card(b, null, [
        line({icon: 'send', color: '#c2255c', title: 'Invite a friend', go: function () {
          var u = cfg.chatAppUrl || (SITE + '/chat/'), tx = 'Write to me on NooW Chat: ' + u
          if (navigator.share) navigator.share({text: tx}).catch(function () {}); else { try { navigator.clipboard.writeText(tx); alert('Link copied.') } catch (e) {} }
        }}),
        line({icon: 'help', color: '#3d4354', title: 'Help', go: function () { settingsView('help') }})])
      return
    }
    if (page === 'profile') {
      view = 'settings:profile'; b = page2('Profile', back)
      var av2 = el('div', 'me-av'); av2.style.cssText = 'width:124px;height:124px;border-radius:62px;font-size:46px;margin:14px auto'; b.appendChild(av2)
      avatarInto(av2, me.phone, me.avatar_v || 0, !!me.has_avatar, me.name)
      var file = el('input'); file.type = 'file'; file.accept = 'image/*'; file.hidden = true; b.appendChild(file)
      var refresh = function (r) { if (savedMe(r)) { LS.del('noow-chat-av:' + me.phone); settingsView('profile') } }
      file.onchange = function () { if (file.files[0]) photoToJpeg(file.files[0]).then(function (d) { return rpc('noow_chat_settings', {p_avatar: d}) }).then(refresh, function () { alert('This photo can not be used.') }) }
      card(b, null, [line({icon: 'image', color: '#0a84ff', title: me.has_avatar ? 'Change photo' : 'Add a photo', go: function () { file.click() }}),
        me.has_avatar ? line({icon: 'trash', color: '#ff3b30', title: 'Remove photo', red: true, go: function () { rpc('noow_chat_settings', {p_clear_avatar: true}).then(refresh) }}) : null])
      b.appendChild(el('div', 'cdt', 'Name'))
      var nm = el('input'), sv = el('button', 'primary', 'Save name'); nm.value = me.name; nm.maxLength = 40; nm.style.width = '100%'; nm.setAttribute('aria-label', 'Name'); sv.type = 'button'; sv.hidden = true
      nm.oninput = function () { sv.hidden = !nm.value.trim() || nm.value.trim() === me.name }
      sv.onclick = function () { rpc('noow_chat_settings', {p_name: nm.value.trim()}).then(function (r) { if (savedMe(r)) sv.hidden = true }) }
      b.appendChild(nm); b.appendChild(sv)
      card(b, 'Phone number', [line({title: me.phone})], 'People who know this number can write to you.')
      return
    }
    if (page === 'account') {
      view = 'settings:account'; b = page2('Account', back)
      card(b, null, [line({title: 'Phone number', value: me.phone}), line({icon: 'phone', color: '#0a84ff', title: 'Use on another phone', sub: 'Shows a code that works once, for 10 minutes', go: function () { if (confirm('The code gives full access to your chats. Use it only on your own phone and never send it to anybody.\n\nShow the code?')) linkPut() }})])
      card(b, null, [line({icon: 'trash', color: '#ff3b30', title: 'Delete my account', red: true, go: deleteAccount})], 'Deletes your account and all your messages. This can not be undone.')
      return
    }
    if (page === 'security') {
      view = 'settings:security'; b = page2('Security', back)
      var pinOn = !!LS.get('noow-chat-pin'), h = el('div', 'shd' + (pinOn ? '' : ' warn')); h.innerHTML = SV + SI.shield + '</svg>'
      h.appendChild(el('b', null, pinOn ? 'Your chats are locked' : 'Turn on the PIN')); h.appendChild(el('p', null, pinOn ? 'Encrypted between phones, and locked with a PIN on this phone.' : 'Messages are encrypted, but anybody who holds your unlocked phone can read them.')); b.appendChild(h)
      var off = function () { view = 'settings:pinoff'; var bb = page2('Turn off PIN', function () { settingsView('security') }), v = LS.get('noow-chat-pin').split(':'), len = v[0] === 'v2' ? +v[1] : 0, K = 'noow-chat-pin'
        var api = pinPad(bb, 'Enter your PIN', len, function (code, a) { codeCheck(K, code, pinHash).then(function (ok) {
          if (ok) { LS.del(K); rightTry(K); kcSave(); settingsView('security'); return }
          if (!len && code.length < 8) return
          wrongTry(K); a.clear(true); a.say('Wrong PIN'); if (waitLeft(K)) a.hold(K, 'Enter your PIN') }) })
        if (waitLeft(K)) api.hold(K, 'Enter your PIN') }
      card(b, 'Lock', [
        line({icon: 'lock', color: '#d2042d', title: 'PIN lock', control: toggle(pinOn, function (v) { if (v) newPin(function () { settingsView('security') }); else off() })}),
        line({icon: 'eye', color: '#2f6fde', title: 'Hide chats in the app switcher', control: toggle(c.cover, function (v) { savePrefs({cover: v}) })})], 'After 5 wrong tries the lock waits, longer every time. If you forget the PIN, the chat on this phone is cleared.')
      if (pinOn) { b.appendChild(el('div', 'cdt', 'Lock when I leave the app')); var sg = seg3([[0, 'Now'], [1, '1 min'], [5, '5 min'], [15, '15 min']], c.lockMin, function (v) { savePrefs({lockMin: v}) }); sg.style.cssText = 'margin:0 0 8px;background:#181b24;border-radius:14px'; b.appendChild(sg) }
      card(b, 'Calls', [line({icon: 'call', color: '#1f9d55', title: 'Hide my IP address', control: toggle(c.relay && HAS_TURN, function (v, t2) { if (!HAS_TURN) { t2.setAttribute('aria-checked', 'false'); alert('Not available now.'); return } savePrefs({relay: v}) })})], 'Calls go through a relay, so the other person can not see your IP address. The sound can be a little slower.')
      card(b, 'Encryption', [line({title: 'Messages and calls', value: 'End-to-end', tone: 'good'}), line({title: 'Photos and videos', value: 'End-to-end', tone: 'good'}), line({title: 'Changed security code', value: 'Warns and stops', tone: 'good'})], 'To check a friend, open the chat → ⋮ → Security code, and compare the numbers.')
      return
    }
    if (page === 'privacy') {
      view = 'settings:privacy'; b = page2('Privacy', back)
      card(b, null, [line({title: 'Last seen and online', control: toggle(me.show_online !== false, server('show_online'))}), line({title: 'Read receipts', control: toggle(me.receipts !== false, server('receipts'))})], 'If you switch one off, you also do not see it from others.')
      b.appendChild(el('div', 'cdt', 'Blocked people'))
      var bl = el('div'); b.appendChild(bl); bl.appendChild(el('p', 'cdf', 'Loading…'))
      rpc('noow_chat_blocked').then(function (rows) {
        bl.replaceChildren()
        if (!Array.isArray(rows)) { bl.appendChild(el('p', 'cdf', errText(rows))); return }
        if (!rows.length) { bl.appendChild(el('p', 'cdf', 'Nobody is blocked.')); return }
        card(bl, null, rows.map(function (x) {
          var u = el('button', 'ghost', 'Unblock'); u.type = 'button'; u.style.cssText = 'width:auto;margin:0;padding:9px 14px;flex:none'
          var rw = line({title: x.name || x.phone, sub: x.name ? x.phone : '', control: u}); u.setAttribute('aria-label', 'Unblock ' + (x.name || x.phone))
          u.onclick = function () { rpc('noow_chat_block', {p_phone: x.phone, p_on: false}).then(function (r) { if (r && r.ok) rw.remove(); else alert(errText(r)) }) }
          return rw
        }))
      })
      b.appendChild(el('div', 'cdt', 'Disappearing messages')); b.appendChild(el('p', 'cdf', 'Set them for each chat: open it → ⋮ → Disappearing messages.'))
      return
    }
    if (page === 'chats') {
      view = 'settings:chats'; b = page2('Bubbles and text', back)
      var pv = el('div', 'wprev'); pv.style.height = '170px'; pv.appendChild(wallLayer()); b.appendChild(pv)
      pv.appendChild(el('div', 'm', 'Where are you?')); var pm = el('div', 'm me', 'Five minutes away'), ps = el('small', null, '12:30'); ps.appendChild(el('span', 'tk rd', ' ✓✓')); pm.appendChild(ps); pv.appendChild(pm)
      var wf = wallFor(null); paintWall(pv.querySelector('.wl'), wf); root.classList.toggle('lightwall', wallLight(wf.wall))
      var cc = el('div', 'cd'); b.appendChild(cc); cc.appendChild(el('div', 'crl', 'My bubble color')); var sw = el('div', 'sw'); cc.appendChild(sw)
      Object.keys(BUB).forEach(function (k) { var x = el('button'); x.type = 'button'; x.style.background = BUB[k]; x.setAttribute('aria-label', k); x.setAttribute('aria-pressed', String(k === c.bubble))
        x.onclick = function () { savePrefs({bubble: k}); root.classList.toggle('lightwall', wallLight(wf.wall)); sw.querySelectorAll('button').forEach(function (y) { y.setAttribute('aria-pressed', String(y === x)) }) }; sw.appendChild(x) })
      var tc = el('div', 'cd'); b.appendChild(tc); tc.appendChild(el('div', 'crl', 'Text size')); tc.appendChild(seg3([['s', 'Small'], ['m', 'Normal'], ['l', 'Large']], c.size, function (v) { savePrefs({size: v}); root.classList.toggle('lightwall', wallLight(wf.wall)) }))
      card(b, null, [line({title: 'Enter key sends the message', control: toggle(c.enter, function (v) { savePrefs({enter: v}) })})])
      return
    }
    if (page === 'notif') {
      view = 'settings:notif'; b = page2('Notifications', back)
      var st = !pushPlugin() && !webPushPossible() ? 'Only in the app' : pushState === 'on' ? 'On' : pushState === 'denied' ? 'Off' : pushState ? 'Problem' : '…'
      card(b, null, [line({icon: 'bell', color: '#d9601a', title: 'When the app is closed', value: st, tone: st === 'On' ? 'good' : 'warn', go: st === 'Off' && isNative() ? function () { location.href = 'app-settings:' } : null})], st === 'Off' ? 'Turn them on in the iPhone settings, or calls can not ring.' : st === 'Problem' ? pushState : 'Notifications never show the name or the text.')
      var tl = line({title: 'Send a test', sub: 'Shows if messages and calls reach this phone when it is locked', go: function () { pushTest(function (t) { tl.querySelector('small').textContent = t }) }})
      if (st !== 'Only in the app') card(b, null, [tl])
      var bc = el('div', 'cd'); bc.appendChild(el('div', 'crl', 'On the app icon'))
      bc.appendChild(seg3([['count', 'Number'], ['one', 'Only 1'], ['off', 'Nothing']], c.badge, function (v) {
        savePrefs({badge: v}); rpc('noow_chat_badge_set', {p_style: v}).then(function (r) { if (!r || !r.ok) bn.textContent = errText(r) })
      })); b.appendChild(bc)
      var bn = el('p', 'cdf', 'Number: every message and missed call you did not open, for example 5. Only 1: just a sign that something is new. The iPhone has no dot without a number.'); b.appendChild(bn)
      card(b, null, [line({title: 'Message sound', control: toggle(c.sound, function (v) { savePrefs({sound: v}); soundsToPhone(); if (v) beep('msg') })}), line({title: 'Vibrate', control: toggle(c.vib, function (v) { savePrefs({vib: v}) })})])
      var tonePick = function (title, list, cur, kind, keyName) {
        b.appendChild(el('div', 'cdt', title)); var w = el('div', 'cd tones'); w.style.padding = '0 14px'; b.appendChild(w)
        ;['iphone'].concat(Object.keys(list)).forEach(function (k) {
          var bt = el('button', null, k === 'iphone' ? (kind === 'ring' ? 'iPhone ringtone' : 'iPhone sound') : list[k].n); bt.type = 'button'; bt.style.minHeight = '46px'; bt.setAttribute('aria-pressed', String(k === cur))
          bt.onclick = function () { unlockAudio(); w.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === bt)) }); var pt = {}; pt[keyName] = k; pt[kind === 'ring' ? 'rset' : 'tset'] = true; savePrefs(pt); soundsToPhone(); if (k !== 'iphone') beep(kind, k) }
          w.appendChild(bt)
        }); w.lastChild.style.borderBottom = '0'
      }
      tonePick('Ringtone', RINGS, c.ring, 'ring', 'ring'); tonePick('Message tone', TONES, c.tone, 'msg', 'tone')
      b.appendChild(el('p', 'cdf', 'iPhone ringtone and iPhone sound come from the iPhone itself: Settings → Sounds & Haptics. The others are from NooW: tap one to hear it.' + (callPlugin() ? '' : ' Ringing on a closed phone needs the newest version from TestFlight.')))
      return
    }
    if (page === 'contacts') {
      view = 'settings:contacts'; b = page2('Contacts', back)
      contactsBlock(b, true)
      if (!canReadContacts()) b.appendChild(el('p', 'cdf', 'Contacts work in the NooW Chat app from TestFlight or the App Store.'))
      return
    }
    if (page === 'help') {
      view = 'settings:help'; b = page2('Help', back)
      card(b, null, [line({title: 'Privacy and rules', go: function () { if (BUNDLED) window.open(SITE + '/privacy/', '_blank'); else location.href = '/privacy/' }}), line({title: 'Version', value: '307', go: function () { if (++techN >= 7) { techN = 0; tech = !tech; settingsView('help') } }}), callPlugin() && tech ? line({title: 'Call screen', sub: LS.get('noow-chat-real') ? 'Sound of the last call: ' + LS.get('noow-chat-real') : '', value: LS.get('noow-chat-voip') === 'on' ? 'Ready' : 'Not ready: ' + (LS.get('noow-chat-voip') || 'no token')}) : null])
      var sd = lsJ('noow-chat-sound', null)
      if (sd && tech) card(b, 'Sound of the last call', [line({title: 'Outputs', sub: (sd.list || []).join(' | ') || 'none'}), line({title: 'Result', sub: sd.last || '-'})])
      if (tech && LS.get('noow-chat-clog')) {
        var rp = el('pre', 'cdf'); rp.style.cssText = 'white-space:pre-wrap;user-select:text;-webkit-user-select:text'; rp.textContent = LS.get('noow-chat-clog')
        var rh = line({title: 'Copy report', sub: 'Only steps and times of the last call: no names, no numbers', go: function () {
          var t = 'NooW 307 | ' + rp.textContent
          navigator.clipboard.writeText(t).then(function () { rh.querySelector('small').textContent = 'Copied. Paste it in the chat with Claude.' }, function () { rh.querySelector('small').textContent = 'Hold the text below and copy it.' })
        }})
        card(b, 'Last call, step by step', [rh]); b.appendChild(rp)
        if (callPlugin()) rpc('noow_chat_push_info').then(function (x) { ((x && x.phones) || []).forEach(function (y) { rp.textContent += '\nserver ' + y.kind + ': ' + (y.result || '-') }) })
      }
      b.appendChild(el('div', 'cdt', 'How your messages are protected'))
      b.appendChild(el('p', 'cdf', 'Every phone makes its own key. A message is encrypted on your phone and can be opened only with the key of the other phone, so the server stores text it can not read. The server does know which numbers write to each other and when.'))
      return
    }
  }

  /* ---------- voice and video calls (WebRTC, phone to phone) ---------- */
  var ICE_SERVERS = cfg.iceServers || [{urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302']}]
  var HAS_TURN = ICE_SERVERS.some(function (x) { return [].concat(x.urls || []).some(function (u) { return /^turns?:/.test(u) }) })
  var call = null, seenRings = {}, ringSeen = {}
  // The app is a fixed screen: it must not grow with two fingers or two taps (the buttons of a call were outside the screen).
  if (STANDALONE) {
    var vpMeta = document.querySelector('meta[name=viewport]'); if (vpMeta) vpMeta.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover'
    ;['gesturestart', 'gesturechange'].forEach(function (n) { document.addEventListener(n, function (e) { e.preventDefault() }, {passive: false}) })
    document.addEventListener('touchmove', function (e) { if (e.touches.length > 1 && e.cancelable) e.preventDefault() }, {passive: false})
    css.textContent += 'html,body,button,#noow-chat,#noow-call{touch-action:manipulation}#noow-call{overflow:hidden}'
  }
  function callUI(name, phone, video, incoming) {
    var o = el('div'); o.id = 'noow-call'
    var rem = el('video', 'rem'); rem.autoplay = true; rem.playsInline = true; rem.setAttribute('playsinline', ''); rem.hidden = !video; rem.muted = true
    var loc = el('video', 'loc'); loc.autoplay = true; loc.muted = true; loc.playsInline = true; loc.setAttribute('playsinline', ''); loc.hidden = !video
    var top = el('div', 'top'), nb = el('b', null, name || phone), st = el('span', null, incoming ? (video ? '🎥 Incoming video call' : '📞 Incoming call') : 'Calling…')
    var big = el('div', 'big'); avatarInto(big, phone, 0, false, name || phone); big.hidden = video
    top.appendChild(nb); top.appendChild(st); top.appendChild(big)
    var audio = el('audio'); audio.autoplay = true
    var bar = el('div', 'bar')
    o.appendChild(rem); o.appendChild(loc); o.appendChild(top); o.appendChild(bar); o.appendChild(audio)
    document.body.appendChild(o)
    return {root: o, rem: rem, loc: loc, st: st, bar: bar, big: big, audio: audio}
  }
  function btnC(txt, cls, label, fn) { var x = el('button', cls); if (ICO[txt]) x.innerHTML = ICO[txt]; else x.textContent = txt; x.type = 'button'; x.setAttribute('aria-label', label); x.onclick = fn; return x }
  /* ---------- where the call is heard: at the ear, or the loudspeaker ----------
     iPhone plays web calls on the loudspeaker unless the page chooses the "receiver". With headphones or Bluetooth the phone decides. */
  ICO.spk = SV + '<path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/></svg>'
  var sndInfo = {list: [], did: ''}, tech = false, techN = 0
  function outputs() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return Promise.resolve({ear: '', ext: false})
    return navigator.mediaDevices.enumerateDevices().then(function (l) {
      var all = l.filter(function (d) { return d.kind === 'audiooutput' }), o = all.filter(function (d) { return d.deviceId && d.deviceId !== 'default' })
      sndInfo.list = all.map(function (d) { return (d.label || 'no name') + (d.deviceId ? '' : ' (no id)') })
      var isExt = function (d) { return /airpod|beats|bluetooth|headphone|headset|earpods|kopfh|hands.?free|carplay|car audio|usb|\bbt\b|audi\b|mmi|jbl|sony|bose/i.test(d.label) }
      var isSpk = function (d) { return /speaker|lautsprecher|altoparlant|haut-parleur|altavo|hoparl/i.test(d.label) }
      // the ear part can be called "Receiver", "iPhone Receiver" or only "iPhone"
      var ear = o.filter(function (d) { return /receiver|earpiece|hörer|empfänger|récepteur|écouteur|ricevitore|auricular|ahize/i.test(d.label) && !isExt(d) })[0] || o.filter(function (d) { return !isSpk(d) && !isExt(d) })[0]
      if (ear) LS.set('noow-chat-ear', ear.deviceId)
      var spk = o.filter(function (d) { return isSpk(d) && !isExt(d) })[0]
      return {ear: ear ? ear.deviceId : '', spk: spk ? spk.deviceId : '', ext: o.some(isExt)}
    }).catch(function (e) { sndInfo.list = ['error ' + (e && e.name)]; return {ear: '', spk: '', ext: false} })
  }
  function sinkOn(a, id) {
    if (!a || !a.setSinkId) { sndInfo.did = 'setSinkId missing'; return Promise.reject(Error('no_sink')) }
    var to = !id ? 'default' : id === OUT.spk ? 'speaker' : 'ear'
    return a.setSinkId(id).then(function () { sndInfo.did = to + ' accepted'; clog(sndInfo.did); if (a.srcObject && a.paused) { var q = a.play(); if (q && q.catch) q.catch(function () {}) } }, function (e) { sndInfo.did = to + ' refused: ' + (e && e.name); clog(sndInfo.did); throw e })
  }
  /* c.speaker = what the person wants; c.sink = what the phone really does.
     iPhone rules (WebKit): the output can only be moved during a tap (or a few seconds after it), or while the app itself runs
     code in the page; and only to an output that this page has already listed. So the list is kept ready, and when there was
     no tap (call answered after long ringing) the page asks the app something small: its answer counts like a tap. */
  var OUT = {ear: '', spk: '', ext: false, at: 0}
  function look() { return outputs().then(function (o) { OUT = {ear: o.ear, spk: o.spk, ext: o.ext, at: Date.now()}; return OUT }) }
  function asTap(fn) {
    var P = pushPlugin()
    if (!isNative() || !P || !P.checkPermissions) return Promise.reject(Error('no_app'))
    return new Promise(function (ok, bad) {
      var run = function () { fn().then(ok, bad) }
      P.checkPermissions().then(run, run); setTimeout(function () { bad(Error('slow')) }, 2500)
    })
  }
  function aim(c, id) {              // must be called directly in the tap: no waiting before setSinkId
    aimHelp(id); var p = sinkOn(c.ui.audio, id); if (ringEl && c.role === 'out') sinkOn(ringEl, id).catch(function () {})
    return p
  }
  function route(c, tap) {
    if (!c || !c.ui) return Promise.resolve()
    if (tap) c.bad = 0
    c.real = ''
    var n = c.rt = (c.rt || 0) + 1, want = !!c.speaker, id = want ? OUT.spk : OUT.ext ? '' : OUT.ear      // the loudspeaker is chosen by its name: only clearing "ear" leaves iPhone at the ear
    var good = function (id) { if (call !== c || c.rt !== n) return; realRoute(c, n); clog('wanted ' + (want ? 'speaker' : 'ear')); c.sink = id && !want ? 'ear' : (!c.speaker && OUT.ext) ? 'ext' : 'speaker'; c.wantTap = false; drawSpk(c) }
    var go = function (id) {
      return aim(c, id).catch(function (e) {
        if (c.rt !== n) return
        if (e && e.name === 'NotFoundError' && id) return look().then(function (o) { return aim(c, want ? o.spk : o.ear) })
        throw e
      }).catch(function (e) { if (c.rt !== n) return; return asTap(function () { return aim(c, id) }) }).then(function () { good(id) }, function () { if (c.rt !== n) return; c.sink = 'speaker'; c.wantTap = !!id && !want; drawSpk(c) })
    }
    if (want && !OUT.spk) return look().then(function (o) { if (c.rt === n) return go(o.spk) })
    if (want || (tap && OUT.at && (OUT.ear || OUT.ext))) return go(id)      // known already: at once, inside the tap
    return look().then(function (o) {
      if (c.rt !== n) return
      if (!o.ear && !o.ext) { c.sink = 'speaker'; sndInfo.did = 'the phone lists no ear part'; drawSpk(c); return }
      return go(o.ext ? '' : o.ear)
    })
  }
  /* Asks the iPhone where it really plays the sound. That answer counts for the button and for the repair: on some iOS versions
     setSinkId says "done" for the sound of a call and nothing moves (WebKit bug 320087). */
  function check(c) {
    var N = callPlugin(); if (c.native || call !== c || !N || !N.status) return Promise.resolve()
    return N.status().then(function (x) {
      if (call !== c) return
      var o = (x && x.outputs) || []
      c.real = !o.length ? '' : o.indexOf('Speaker') >= 0 ? 'speaker' : o.indexOf('Receiver') >= 0 ? 'ear' : 'ext'
      sndInfo.real = o.join('+'); LS.set('noow-chat-real', sndInfo.real)
      var t = 'iPhone plays: ' + sndInfo.real + ' / ' + ((x && x.mode) || '').replace('AVAudioSessionMode', ''); if (t !== c.lastT) { c.lastT = t; clog(t) }
      drawSpk(c)
      if (!OUT.ext && (c.speaker ? c.real === 'ear' : c.real === 'speaker')) mend(c)
    }).catch(function () {})
  }
  function realRoute(c, n) { setTimeout(function () { if (call === c && c.rt === n) check(c) }, 450) }
  /* The iPhone plays in the wrong place. One move away and one move back, each inside its own answer of the app (iPhone allows
     exactly one move per answer). From the second try on, the sound of the call first goes through the page's own mixer. */
  function mend(c) {
    if (c.busySink) return
    if ((c.bad || 0) >= 4) { c.wantTap = !c.speaker; return }
    c.bad = (c.bad || 0) + 1; c.busySink = true
    var want = !!c.speaker, n = c.rt, mine = function () { return call === c && c.rt === n && !!c.speaker === want }
    var end = function () { c.busySink = false; setTimeout(function () { if (mine()) check(c) }, 500) }
    if (c.bad > 1) relay(c)
    var move = function (id, tries) { return asTap(function () { return mine() ? aim(c, id) : Promise.reject(Error('old')) }).catch(function (e) { if (tries > 0 && mine()) return move(id, tries - 1); throw e }) }
    clog('repair ' + c.bad)
    look().then(function (l) {
      var to = want ? l.spk : l.ear, away = want ? l.ear : l.spk
      if (!to || l.ext || !mine()) return
      return (away ? move(away, 0).catch(function () {}) : Promise.resolve()).then(function () { return move(to, 3) }).then(function () { c.sink = want ? 'speaker' : 'ear' })
    }).then(end, end)
  }
  /* The iPhone ignores the choice "ear / loudspeaker" for a call with a single sound track, but not for sound made in the page.
     Only when the mixer really runs: otherwise the call would be silent. If the mixer stops, the direct sound comes back. */
  function relay(c) {
    if (c.rel || !c.track) return
    try { actx = actx || new (window.AudioContext || window.webkitAudioContext)() } catch (e) { return }
    if (actx.state !== 'running') {        // with the microphone open the iPhone may start it without a tap; then the next repair uses it
      clog('mixer not ready: ' + actx.state); try { actx.resume().then(function () { if (call === c && actx.state === 'running') { c.bad = Math.min(c.bad || 0, 2); setTimeout(function () { check(c) }, 300) } }, function () {}) } catch (e) {} return
    }
    try {
      var d = actx.createMediaStreamDestination(), src = actx.createMediaStreamSource(new MediaStream([c.track])), k = new Audio(), x = actx
      src.connect(d); k.muted = true; k.srcObject = new MediaStream([c.track]); var q = k.play(); if (q && q.catch) q.catch(function () {})
      c.rel = {src: src, keep: k, was: function () { if (c.rel && x.state !== 'running') { unrelay(c); if (call === c) { c.ui.audio.srcObject = new MediaStream([c.track]); play(c); clog('mixer stopped: direct sound') } } }}
      x.addEventListener('statechange', c.rel.was); c.rel.x = x
      c.ui.audio.srcObject = d.stream; play(c); clog('sound through the mixer')
    } catch (e) { clog('mixer failed: ' + (e && e.name)); unrelay(c); c.ui.audio.srcObject = new MediaStream([c.track]); play(c) }
  }
  function unrelay(c) {
    var l = c.rel; c.rel = null; if (!l) return
    try { l.x && l.x.removeEventListener('statechange', l.was); l.src.disconnect(); l.keep.pause(); l.keep.srcObject = null } catch (e) {}
  }
  function play(c) { try { var q = c.ui.audio.play(); if (q && q.catch) q.catch(function (e) { if (call === c) clog('sound refused: ' + (e && e.name)) }) } catch (e) {} }
  // a short diary of the last call (no names, no numbers): You → Help → Copy report
  var clogT = 0, clogL = []
  function clog(t, fresh) { if (fresh) { clogT = Date.now(); clogL = [] } clogL.push(((Date.now() - clogT) / 1000).toFixed(1) + ' ' + t); if (clogL.length > 60) clogL.shift(); LS.set('noow-chat-clog', clogL.join('\n')) }
  // looks again a few times after the other person's sound has started
  function again(c) { ;[700, 1800, 3500, 6000].forEach(function (t) { setTimeout(function () { check(c) }, t) }) }
  function drawSpk(c) {
    if (!c.spk) return
    var on = c.real ? c.real === 'speaker' : c.sink === 'speaker' || c.sink === undefined && c.speaker
    c.spk.setAttribute('aria-pressed', String(!!on)); c.spk.setAttribute('aria-label', on ? 'Turn speaker off' : 'Turn speaker on')
  }
  // directly in the tap on "call" or "accept"
  function routeInTap(c) { c.speaker = false; clog(c.video ? 'video call' : 'voice call'); callSession(true); /* the loudspeaker never switches on by itself, also not for video */ if (!c.speaker && OUT.ear && !OUT.ext) aim(c, OUT.ear).then(function () { if (!c.speaker && !c.sink) { c.sink = 'ear'; drawSpk(c) } }, function () {}) }
  // if the phone refused: the next touch anywhere on the screen moves it
  ;['touchend', 'click'].forEach(function (ev) { document.addEventListener(ev, function (e) {
    if (!call || !call.wantTap || call.speaker || (e.target.closest && e.target.closest('#noow-call button'))) return
    route(call, true)
  }, true) })
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', function () { if (call && call.local) { OUT.at = 0; route(call) } })

  // one button with its name under it
  function cell(btn, name) { var w = el('div', 'cx'); w.appendChild(btn); w.appendChild(el('span', null, name)); w.b = btn; w.t = w.lastChild; return w }
  ICO.msg = SV + '<path d="M4 20l1.3-4.2A8.2 8.2 0 1 1 8.6 19z"/></svg>'
  function miniCall(c, on) {        // write in the chat while you talk: the call becomes a small bar
    c.ui.root.classList.toggle('mini', on)
    c.ui.root.onclick = on ? function (e) { e.stopPropagation(); miniCall(c, false) } : null
  }
  /* ---------- voice calls made by the iPhone app itself (NoowVoice): the page only shows them ----------
     The app has the sound, so ear and loudspeaker work like in a phone call, also with a locked phone. */
  function voiceApp() { var N = callPlugin(); return N && N.voiceCall ? N : null }
  function nativeCall(v) {
    if (!v || !v.uuid) return
    var c = call
    if (c && !c.native) { if (v.state === 'ended') return; hangup('ended', true) ; c = call }
    if (!c) {
      if (v.state === 'ended') return
      c = call = {native: true, uuid: v.uuid, role: v.out ? 'out' : 'in', accepted: true, id: v.id, phone: v.phone, name: v.name || personName(v.phone), pub: pubCache[v.phone] || peers()[v.phone] || '', video: false,
        ui: callUI(v.name || personName(v.phone), v.phone, false, false), iceOut: [], iceIn: [], t0: Date.now()}
      clog(v.out ? 'app calls' : 'app answered', true); nativeBar(c)
    } else if (c.uuid && c.uuid !== v.uuid) return
    c.uuid = v.uuid; if (v.id) { c.id = v.id; seenRings[v.id] = 1 }
    var where = v.state + ' ' + (v.outputs || []).join('+'); if (where !== c.lastT) { c.lastT = where; clog(where); LS.set('noow-chat-real', (v.outputs || []).join('+')) }
    c.speaker = !!v.speaker; c.muted = !!v.muted; c.real = v.speaker ? 'speaker' : 'ear'; c.drawN()
    if (v.state === 'ended') { nativeEnd(c, v.reason); return }
    if (v.state === 'connected' && !c.startAt) {
      c.startAt = v.startAt || Date.now()
      var tick = function () { if (call !== c || Date.now() < (c.noteUntil || 0)) return; var s = Math.max(0, Math.floor((Date.now() - c.startAt) / 1000)); c.ui.st.textContent = '🔒 ' + Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2) }
      tick(); c.tick = setInterval(tick, 1000)
    } else if (!c.startAt) c.ui.st.textContent = {calling: 'Calling…', ringing: 'Ringing…', connecting: 'Connecting…'}[v.state] || ''
  }
  function nativeBar(c) {
    var N = voiceApp(); c.ui.bar.replaceChildren()
    var mic = btnC('mic', '', 'Mute', function () { c.muted = !c.muted; c.drawN(); N.voiceMute({on: c.muted}).catch(function () {}) })
    c.spk = btnC('spk', '', 'Turn speaker on', function () { c.speaker = !c.speaker; c.real = c.speaker ? 'speaker' : 'ear'; c.drawN(); clog('Speaker button'); N.voiceSpeaker({on: c.speaker}).catch(function () {}) })
    var msg = btnC('msg', '', 'Write a message', function (e) { e.stopPropagation(); miniCall(c, true); if (view !== 'thread:' + c.phone) thread(c.phone, c.name, false, c.pub) })
    var at = Date.now(), end = btnC('end', 'end', 'End call', function () { if (Date.now() - at > 600) hangup('ended', true) })
    c.drawN = function () { drawSpk(c); mic.setAttribute('aria-pressed', String(!!c.muted)); mic.innerHTML = ICO[c.muted ? 'micoff' : 'mic']; mic.setAttribute('aria-label', c.muted ? 'Unmute' : 'Mute') }
    ;[[c.spk, 'Speaker'], [mic, 'Mute'], [msg, 'Message'], [end, 'End']].forEach(function (x) { c.ui.bar.appendChild(cell(x[0], x[1])) }); c.ui.bar.lastChild.style.gridColumn = '2'; c.drawN()
  }
  function nativeEnd(c, why) {
    if (call !== c) return
    miniCall(c, false); call = null; clearInterval(c.tick); clog('ended: ' + why); logCall(c)
    if (c.role === 'out' && !c.startAt && c.id && ['rejected', 'busy'].indexOf(why) < 0) missedNote(c)
    var T = {me: c.startAt ? 'Call ended' : c.role === 'out' ? 'Cancelled' : 'Call ended', rejected: 'Declined', busy: 'Busy', missed: 'No answer', network: 'Could not connect: the network blocks the call', lost: 'Connection lost', offline: 'No connection. Try again.', over: 'Call is over', key: ERR.bad_key, microphone: 'Allow the microphone: iPhone Settings → NooW → Microphone'}
    c.ui.st.textContent = T[why] || ERR[why] || (why === 'failed' ? 'The call did not start. Try again.' : 'Call ended'); c.ui.bar.replaceChildren()
    setTimeout(function () { c.ui.root.remove() }, T[why] && why !== 'me' || why === 'failed' ? 2600 : 1000)
  }
  function nativeStart(N, phone, name, pub) {
    var c = call = {native: true, role: 'out', accepted: true, phone: phone, name: name, pub: pub, video: false, ui: callUI(name, phone, false, false), iceOut: [], iceIn: [], t0: Date.now()}
    clog('app calls', true); nativeBar(c); c.ui.st.textContent = 'Calling…'
    try { if (actx && actx.state === 'running') actx.suspend() } catch (e) {}      // the page leaves the sound to the app
    pubOf(phone, true).then(function (k) {
      if (call !== c) return
      if (k && k !== pub) { if (!askTrust(phone, name, k)) { nativeEnd(c, 'me'); return } c.pub = k }
      return N.voiceCall({phone: phone, name: name || '', pub: c.pub}).then(function (r) {
        if (r && r.ok) { if (call !== c) N.voiceEnd({}).catch(function () {}); return }
        nativeEnd(c, (r && r.why) || 'failed')
      })
    }).catch(function () { nativeEnd(c, 'failed') })
  }
  function inCallBar() {
    var ui = call.ui, c = call; ui.bar.replaceChildren()
    var mic = btnC('mic', '', 'Mute', function () {
      var on = mic.getAttribute('aria-pressed') !== 'true'; mic.setAttribute('aria-pressed', String(on)); mic.innerHTML = ICO[on ? 'micoff' : 'mic']; mic.setAttribute('aria-label', on ? 'Unmute' : 'Mute')
      c.local && c.local.getAudioTracks().forEach(function (t) { t.enabled = !on })
    })
    c.spk = btnC('spk', '', 'Turn speaker on', function () {
      clog('Speaker button')
      c.speaker = (c.real || c.sink) !== 'speaker'; c.wantTap = false
      route(c, true).then(function () { setTimeout(function () {
        if (call !== c) return
        var w = c.real || c.sink
        note(c, w === 'speaker' ? (c.speaker ? 'Speaker on' : 'Speaker still on') : w === 'ext' ? 'Car or headphones' : 'Phone at your ear')
      }, callPlugin() ? 1100 : 0) })
    })
    var cam = btnC('cam', '', 'Turn camera on', function () { cam.disabled = true; setCam(c, !c.camOn).then(function () { cam.disabled = false; showCam() }, function () { cam.disabled = false; showCam() }) })
    var flip = btnC('flip', '', 'Switch camera', function () {
      var vt = c.local && c.local.getVideoTracks()[0]; if (!vt) return
      c.facing = c.facing === 'user' ? 'environment' : 'user'
      navigator.mediaDevices.getUserMedia({video: {facingMode: c.facing}}).then(function (s) {
        var nt = s.getVideoTracks()[0]
        if (call !== c) { nt.stop(); return }
        if (c.vSender) c.vSender.replaceTrack(nt)
        vt.stop(); c.local.removeTrack(vt); c.local.addTrack(nt); showLocal(c)
      }).catch(function () {})
    })
    function showCam() { cam.setAttribute('aria-pressed', String(!!c.camOn)); cam.setAttribute('aria-label', c.camOn ? 'Turn camera off' : 'Turn camera on'); flip.disabled = !c.camOn }
    var at = Date.now(), end = btnC('end', 'end', 'End call', function () { if (Date.now() - at > 900) hangup('ended', true) })
    var msg = btnC('msg', '', 'Write a message', function (e) {
      e.stopPropagation(); miniCall(c, true)
      if (view !== 'thread:' + c.phone) thread(c.phone, c.name, false, c.pub)
    })
    ;[[c.spk, 'Speaker'], [cam, 'Video'], [mic, 'Mute'], [msg, 'Message'], [end, 'End'], [flip, 'Flip']].forEach(function (x) { ui.bar.appendChild(cell(x[0], x[1])) })
    showCam(); drawSpk(c)
  }
  function media(video) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(Error('no_media'))
    return navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true},
      video: video ? {facingMode: 'user', width: {ideal: 640}, height: {ideal: 480}, frameRate: {ideal: 24}} : false})
  }
  // the first tries can fail while iOS still switches the sound from the ringtone to the call
  function micCam(video, n) {
    n = n || 0
    return media(video).catch(function (e) {
      if (e && (e.name === 'NotAllowedError' || e.message === 'no_media') || n >= 3) throw e
      return new Promise(function (ok) { setTimeout(ok, 700) }).then(function () { return micCam(video, n + 1) })
    })
  }
  // the iPhone's call screen must be closed before the page can use the microphone
  function freeMic(c) {
    var N = callPlugin(); if (!N) return Promise.resolve()
    return Promise.race([N.close({id: c.id || '', answered: true}).catch(function () {}), new Promise(function (ok) { setTimeout(ok, 1500) })])
  }
  // iOS can give a silent microphone right after a call screen: take it again once
  function healMic(c) {
    setTimeout(function () {
      var t = call === c && c.local && c.local.getAudioTracks()[0]; if (!t || !(t.muted || t.readyState === 'ended')) return
      var on = t.enabled
      navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true}}).then(function (m) {
        var nt = m.getAudioTracks()[0]; if (call !== c) { nt.stop(); return }
        nt.enabled = on; var sn = c.pc && c.pc.getSenders().filter(function (x) { return x.track && x.track.kind === 'audio' })[0]
        if (sn) sn.replaceTrack(nt); c.local.removeTrack(t); t.stop(); c.local.addTrack(nt); if (!c.speaker) route(c)
      }).catch(function () {})
    }, 2500)
  }
  function openSdp(pub, body) {
    return decryptFrom(pub, body).then(function (t) { try { return JSON.parse(t) } catch (e) { throw Error('old_key') } })
  }
  function callError(e, video) {
    var n = e && (e.name + ' ' + e.message) || ''
    if (/old_key/.test(n)) return 'The security key changed. Please call again.'
    if (/NotAllowed|no_media/.test(n)) return 'Allow the microphone' + (video ? ' and camera' : '') + ' in the phone settings.'
    if (/NotFound|NotReadable|Abort|Overconstrained/.test(n)) return 'The microphone' + (video ? ' or camera' : '') + ' is used by another app.'
    return 'The call could not start. Try again.'
  }
  // the red button comes a moment later, so a second tap on "Accept" can not end the call
  function endSoon(c) {
    setTimeout(function () { if (call === c && !c.ui.bar.childNodes.length) c.ui.bar.appendChild(cell(btnC('end', 'end', 'End call', function () { hangup('ended', true) }), 'End')) }, 1200)
  }
  /* camera on/off during a call: both phones talk over a small private channel inside the encrypted call,
     so a voice call can become a video call (and back) without hanging up */
  function showLocal(c) {
    var vt = c.local && c.local.getVideoTracks()[0]
    c.ui.loc.hidden = !(c.camOn && vt)
    if (vt) { c.ui.loc.srcObject = new MediaStream([vt]); c.ui.loc.play && c.ui.loc.play().catch(function () {}) }
  }
  function showRemote(c) {
    var on = !!(c.remVideo && c.remCam !== false)
    c.ui.rem.hidden = !on; c.ui.big.hidden = on
    if (on) c.ui.rem.play && c.ui.rem.play().catch(function () {})
  }
  function tell(c, o) { try { if (c.dc && c.dc.readyState === 'open') { c.dc.send(JSON.stringify(o)); return true } } catch (e) {} return false }
  function note(c, t) { c.noteUntil = Date.now() + 3500; c.ui.st.textContent = t }
  function setCam(c, on) {
    var vt = c.local && c.local.getVideoTracks()[0]
    if (!on) {           // really switch the camera off (its light too), not only a black picture
      c.camOn = false; if (vt) { if (c.vSender) c.vSender.replaceTrack(null); vt.stop(); c.local.removeTrack(vt) }
      showLocal(c); tell(c, {cam: false}); return Promise.resolve()
    }
    if (driving()) { note(c, 'No video while driving'); return Promise.resolve() }
    if (!c.vSender && !c.peerSig) { note(c, 'Your friend must open NooW Chat again (update) for video'); return Promise.resolve() }
    return navigator.mediaDevices.getUserMedia({video: {facingMode: c.facing, width: {ideal: 640}, height: {ideal: 480}, frameRate: {ideal: 24}}}).then(function (s) {
      var nt = s.getVideoTracks()[0]
      if (call !== c) { nt.stop(); return }
      c.camOn = true; c.local.addTrack(nt); showLocal(c)
      if (c.vSender) return c.vSender.replaceTrack(nt).then(function () { tell(c, {cam: true}) })
      c.vSender = c.pc.addTrack(nt, c.local); tell(c, {cam: true})
      return offerAgain(c)
    }).catch(function (e) { if (call === c) { c.camOn = false; showLocal(c); note(c, callError(e, true)) } })
  }
  function offerAgain(c) {
    c.making = true
    return c.pc.createOffer().then(function (o) { if (c.pc.signalingState !== 'stable') return; return c.pc.setLocalDescription(o).then(function () { tell(c, {sdp: c.pc.localDescription}) }) })
      .then(function () { c.making = false }, function () { c.making = false })
  }
  function sigMsg(c, m) {
    if (call !== c) return
    if (m.hi) c.peerSig = true
    if ('cam' in m) { c.remCam = !!m.cam; showRemote(c) }
    if (!m.sdp) return
    var pc = c.pc
    if (m.sdp.type === 'offer') {
      var clash = c.making || pc.signalingState !== 'stable'
      if (clash && c.role === 'out') return            // both pressed at the same moment: the caller's offer wins ...
      pc.setRemoteDescription(m.sdp).then(function () { return pc.createAnswer() }).then(function (a) { return pc.setLocalDescription(a) }).then(function () {
        tell(c, {sdp: pc.localDescription})
        if (clash && c.vSender) return offerAgain(c)   // ... and the other side offers its camera again
      }).catch(function () {})
    } else pc.setRemoteDescription(m.sdp).catch(function () {})
  }
  function newPC() {
    var pc = new RTCPeerConnection({iceServers: ICE_SERVERS, iceTransportPolicy: prefs().relay && HAS_TURN ? 'relay' : 'all'}), own = call
    try {
      own.dc = pc.createDataChannel('noow', {negotiated: true, id: 1})
      own.dc.onopen = function () { tell(own, {hi: 1, cam: !!own.camOn}) }
      own.dc.onmessage = function (e) { try { sigMsg(own, JSON.parse(e.data)) } catch (x) {} }
    } catch (e) {}
    pc.onicecandidate = function (e) { if (e.candidate) sendIce(e.candidate.toJSON ? e.candidate.toJSON() : e.candidate) }
    pc.ontrack = function (e) {
      var s = e.streams && e.streams[0]; if (!s || call !== own) return
      if (e.track.kind === 'audio') { unrelay(own); own.track = e.track; own.ui.audio.srcObject = new MediaStream([e.track]); play(own); route(own); again(own) }
      else { call.remVideo = true; call.ui.rem.muted = true; call.ui.rem.srcObject = new MediaStream([e.track]); showRemote(call) }
    }
    pc.onconnectionstatechange = function () {
      if (!call) return
      var st = pc.connectionState
      if (st === 'connected' && !call.startAt) { call.startAt = Date.now(); call.tick = setInterval(function () {
        if (!call || Date.now() < (call.noteUntil || 0)) return; var s = Math.floor((Date.now() - call.startAt) / 1000); call.ui.st.textContent = '🔒 ' + Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2) }, 1000) }
      if (st === 'failed') { call.ui.st.textContent = 'Connection failed'; setTimeout(function () { hangup('ended', true, 'Could not connect: the network blocks the call') }, 1500) }
    }
    return pc
  }
  function sendIce(c) {
    if (!call) return
    if (!call.id) { call.iceOut.push(c); return }
    var id = call.id, pub = call.pub
    encryptFor(pub, JSON.stringify(c)).then(function (x) { return rpc('noow_chat_call_ice', {p_call: id, p_cand: x}) })
  }
  function addRemoteIce(list) {
    list.forEach(function (it) {
      call.lastIce = Math.max(call.lastIce, it.id)
      decryptFrom(call.pub, it.c).then(function (t) {
        if (!call) return
        try { var c = JSON.parse(t) } catch (e) { return }
        if (call.remoteSet) call.pc.addIceCandidate(c).catch(function () {}); else call.iceIn.push(c)
      })
    })
  }
  function connectTimeout(c) {
    setTimeout(function () { if (call === c && !c.startAt) hangup('ended', true, 'Could not connect: the network blocks the call') }, 25000)
  }
  function setRemote(desc) {
    return call.pc.setRemoteDescription(desc).then(function () {
      call.remoteSet = true; var q = call.iceIn.splice(0); q.forEach(function (c) { call.pc.addIceCandidate(c).catch(function () {}) })
    })
  }
  function pollCall() {
    if (!call || !call.id || call.polling) return
    call.polling = true
    var c = call
    rpc('noow_chat_call_poll', {p_call: c.id, p_after: c.lastIce}).then(function (r) {
      c.polling = false
      if (call !== c || !r || r.error) return
      if (r.answer && !c.remoteSet && c.role === 'out' && !c.settingAnswer) {
        c.settingAnswer = true; ringStop(); c.ui.st.textContent = 'Connecting…'; connectTimeout(c)
        openSdp(c.pub, r.answer).then(setRemote).catch(function (e) { if (call === c) hangup('ended', true, callError(e, c.video)) })
      }
      if (Array.isArray(r.ice) && r.ice.length) addRemoteIce(r.ice)
      if (['ended', 'rejected', 'missed', 'busy'].indexOf(r.state) >= 0) {
        var msg = {ended: 'Call ended', rejected: 'Declined', missed: 'No answer', busy: 'Busy'}[r.state]
        if (c.role === 'out' && (r.state === 'rejected' || r.state === 'busy')) c.declined = true
        if (c.role === 'out' && r.state === 'missed') missedNote(c)
        hangup(null, false, msg)
      }
    }, function () { c.polling = false })
  }
  function missedNote(c) {
    if (c.noted) return; c.noted = true
    encryptFor(c.pub, c.video ? '🎥 Missed video call' : '📞 Missed call').then(function (b) { rpc('noow_chat_send', {p_to: c.phone, p_body: b}) })
  }
  function hangup(state, tellServer, text) {
    if (call && call.native) { var nc = call, V = voiceApp(); nc.ui.st.textContent = 'Call ended'; if (V && nc.uuid) { V.voiceEnd({}).catch(function () {}); setTimeout(function () { nativeEnd(nc, 'me') }, 1500) } else nativeEnd(nc, 'me'); return }
    if (call) miniCall(call, false)
    if (call) { sndInfo.last = 'button ' + (call.speaker ? 'on' : 'off') + ', result ' + (call.real || call.sink || '-') + ', ' + sndInfo.did + ', session ' + ((navigator.audioSession && navigator.audioSession.type) || '-'); LS.set('noow-chat-sound', JSON.stringify(sndInfo)); callSession(false) }
    var c = call; if (!c) return
    call = null; unrelay(c); logCall(c)
    if (c.role === 'in' && !c.accepted) { var N0 = callPlugin(); if (N0) N0.close({id: c.id, answered: false}).catch(function () {}) }
    if (c.role === 'out' && c.id && !c.startAt && !c.remoteSet && !c.settingAnswer && c.declined !== true) missedNote(c)
    if (tellServer && c.id) rpc('noow_chat_call_end', {p_call: c.id, p_state: state || 'ended'})
    clearInterval(c.timer); clearInterval(c.tick); clearInterval(c.ringT); ringStop(); audioAuto()
    try { c.local && c.local.getTracks().forEach(function (t) { t.stop() }) } catch (e) {}
    try { c.pc && c.pc.close() } catch (e) {}
    c.ui.st.textContent = text || 'Call ended'; c.ui.bar.replaceChildren()
    setTimeout(function () { c.ui.root.remove() }, 1300)
  }
  function startCall(phone, name, pub, video) {
    if (call) return
    if (!pub) { alert(ERR.no_key); return }
    if (!askTrust(phone, name, pub)) return
    if (video && driving()) { alert('Video calls are not possible while driving. Use a voice call.'); return }
    var app = !video && voiceApp(); if (app) { nativeStart(app, phone, name, pub); return }
    var ui = callUI(name, phone, video, false)
    call = {role: 'out', phone: phone, name: name, pub: pub, video: video, ui: ui, iceOut: [], iceIn: [], lastIce: 0, facing: 'user', t0: Date.now()}
    var c = call
    clog('calling', true); routeInTap(c)
    ui.bar.appendChild(cell(btnC('end', 'end', 'Cancel call', function () { hangup('ended', true, 'Cancelled') }), 'Cancel'))
    var newest = pubOf(phone, true)
    micCam(video).then(function (s) { return newest.then(function (k) { if (k) { pub = k; c.pub = k } return s }) }).then(function (s) {
      if (call !== c) { s.getTracks().forEach(function (t) { t.stop() }); return }
      c.local = s; if (video) ui.loc.srcObject = s
      callSession(true); route(c)
      c.camOn = !!s.getVideoTracks().length; c.pc = newPC(); s.getTracks().forEach(function (t) { var sn = c.pc.addTrack(t, s); if (t.kind === 'video') c.vSender = sn })
      return c.pc.createOffer().then(function (o) { return c.pc.setLocalDescription(o) }).then(function () {
        return encryptFor(pub, JSON.stringify(c.pc.localDescription))
      }).then(function (offer) { return rpc('noow_chat_call_start', {p_to: phone, p_video: !!video, p_offer: offer}) }).then(function (r) {
        if (call !== c) { if (r && r.id) rpc('noow_chat_call_end', {p_call: r.id, p_state: 'ended'}); return }
        if (!r || !r.id) { hangup(null, false, r && r.error === 'busy' ? 'Busy' : errText(r)); return }
        c.id = r.id; ui.st.textContent = 'Ringing…'; ringBack(); route(c)
        c.iceOut.splice(0).forEach(sendIce)
        inCallBar()
        c.timer = setInterval(pollCall, 1200)
      })
    }).catch(function (e) { if (call === c) hangup('ended', true, callError(e, video)) })
  }
  function ringPoll() {
    if (call || !me) return
    rpc('noow_chat_call_poll', {}).then(function (r) {
      if (!r || !r.ring || call || seenRings[r.id]) return
      var N = callPlugin()
      if (!N || LS.get('noow-chat-voip') !== 'on') { seenRings[r.id] = 1; incoming(r); return }
      // the iPhone's call screen rings already; show our own only when it did not come
      var t0 = ringSeen[r.id] = ringSeen[r.id] || Date.now()
      N.status().then(function (x) {
        if (call || seenRings[r.id] || (x && x.ringing === r.id) || Date.now() - t0 < 5000) return
        seenRings[r.id] = 1; incoming(r)
      }, function () { if (!call && !seenRings[r.id]) { seenRings[r.id] = 1; incoming(r) } })
    })
  }
  function incoming(r, auto) {      // auto = already accepted on the iPhone's call screen
    var ui = callUI(r.name, r.phone, r.video, true)
    call = {role: 'in', id: r.id, phone: r.phone, name: r.name, pub: r.pubkey, video: r.video, ui: ui, iceOut: [], iceIn: [], lastIce: 0, facing: 'user', t0: Date.now()}
    var c = call
    if (!auto) { clog('own ringing screen', true); ringIn(c) }
    c.timer = setInterval(function () {        // caller hung up?
      if (call !== c || c.accepted) return
      rpc('noow_chat_call_poll', {p_call: c.id, p_after: 0}).then(function (x) {
        if (call === c && !c.accepted && x && ['ended', 'missed', 'rejected'].indexOf(x.state) >= 0) hangup(null, false, 'Missed call')
      })
    }, 2000)
    ui.bar.appendChild(cell(btnC('end', 'end', 'Decline', function () { hangup('rejected', true, 'Declined') }), 'Decline'))
    c.accept = function () {
      if (c.accepted) return
      c.accepted = true; clearInterval(c.ringT); ringStop(); audioAuto(); routeInTap(c); clearInterval(c.timer); ui.st.textContent = 'Connecting…'
      ui.bar.replaceChildren(); endSoon(c)
      freeMic(c).then(function () { return micCam(c.video) }).then(function (s) {
        if (call !== c) { s.getTracks().forEach(function (t) { t.stop() }); return }
        c.local = s; if (c.video) ui.loc.srcObject = s
        callSession(true); route(c)
        c.camOn = !!s.getVideoTracks().length; c.pc = newPC(); s.getTracks().forEach(function (t) { var sn = c.pc.addTrack(t, s); if (t.kind === 'video') c.vSender = sn })
        return openSdp(c.pub, r.offer).then(setRemote)
          .then(function () { return c.pc.createAnswer() }).then(function (a) { return c.pc.setLocalDescription(a) })
          .then(function () { return encryptFor(c.pub, JSON.stringify(c.pc.localDescription)) })
          .then(function (ans) { return rpc('noow_chat_call_answer', {p_call: c.id, p_answer: ans}) })
          .then(function (x) {
            if (!x || !x.ok) { hangup(null, false, 'Call is over'); return }
            connectTimeout(c); inCallBar(); healMic(c); c.timer = setInterval(pollCall, 1200)
          })
      }).catch(function (e) { if (call === c) hangup('ended', true, callError(e, c.video)) })
    }
    ui.bar.appendChild(cell(btnC('ok', 'ok', 'Accept', c.accept), 'Accept'))
    if (auto) c.accept()
  }
  // while the chat is open (or the NooW Chat icon), check for incoming calls every 3 seconds
  setInterval(function () {
    if (!me || call || document.visibilityState !== 'visible') return
    if (STANDALONE || document.getElementById('noow-chat')) ringPoll()
  }, 3000)

  window.NOOW_CHAT = {open: open, _ring: function () { return ringEl }, _me: function () { return me }, _call: function () { return call }}
})()
