/* NooW — native bridge. In a normal browser this file does nothing. */
(function () {
  var C = window.Capacitor;
  if (!C || !C.isNativePlatform || !C.isNativePlatform()) return;
  var P = C.Plugins || {};
  var BG = P.BackgroundGeolocation;
  var LN = P.LocalNotifications;
  document.documentElement.classList.add('rk-native');

  /* ---- notifications (alerts while the screen is off / app in background) ---- */
  var notifReady = false;
  function prepNotifs() {
    if (!LN || notifReady) return;
    notifReady = true;
    Promise.resolve(LN.requestPermissions && LN.requestPermissions()).catch(function () {});
    if (LN.createChannel) {
      Promise.resolve(LN.createChannel({ id: 'radar', name: 'Radar', description: 'Radar alerts', importance: 5, visibility: 1, vibration: true })).catch(function () {});
      Promise.resolve(LN.createChannel({ id: 'noow_visual_radar', name: 'Radar visual alerts', importance: 4, visibility: 1, sound: '', vibration: false })).catch(function () {});
    }
  }
  var lastNotif = 0, nid = 1000, notified = {};
  function notify(alert, audioHandled = false) {
    if (document.visibilityState === 'visible' || window.RK_SET?.().lockscreen === false) return;
    const a = alert && alert.id ? alert : window.RK_CURRENT_ALERT;
    if(!a||!['radar','fixed','suspect','police'].includes(a.kind)||Date.now()-a.ts>30000)return;
    const now=Date.now(), key=String(a.id), prev=notified[key];
    if(prev&&prev.stage>=a.stage&&now-prev.at<1800000)return;
    if(now-lastNotif<12000)return;
    lastNotif=now;notified[key]={stage:a.stage,at:now};
    if(Object.keys(notified).length>300)notified={[key]:notified[key]};
    const snd=window.RK_SET?.().sound||'voice';
    const data={id:++nid,title:'NooW · '+(a.title||'Radar ahead'),body:a.body||'Camera ahead',sound:!audioHandled&&snd!=='off'&&snd!=='vibrate'};
    const rich=P.NoowMobility||P.LiveActivity;
    function standard(){
      try{if(LN)Promise.resolve(LN.schedule({notifications:[{id:data.id,title:data.title,body:data.body,channelId:data.sound?'radar':'noow_visual_radar',...(data.sound?{}:{sound:''})}]})).catch(()=>{})}catch{}
    }
    // Native visual channel is explicitly silent after a spoken/tonal alert.
    // If the presentation fails, the regular local notification remains the fallback.
    if(audioHandled && window.RK_SMART_AUDIO?.available() && P.NoowAudio?.notifyVisual) {
      try { Promise.resolve(P.NoowAudio.notifyVisual(data)).then(r=>{if(!r?.ok)standard()}).catch(standard); return; } catch {}
    }
    try{
      if(rich?.notifyRadar)Promise.resolve(rich.notifyRadar(data)).then(r=>{if(!r?.ok)standard()}).catch(standard);
      else standard();
    }catch{standard()}
  }
  window.RK_NATIVE_NOTIFY = notify;


  /* small banner instead of blocking dialogs */
  function banner(text, action, fn) {
    function show() {
      var b = document.getElementById('rk-native-banner');
      if (!b) {
        b = document.createElement('div'); b.id = 'rk-native-banner';
        b.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(16px + env(safe-area-inset-bottom));z-index:99999;background:#15151b;color:#fff;border:1px solid #d2042d;border-radius:14px;padding:12px 14px;font:15px system-ui;display:flex;gap:10px;align-items:center;box-shadow:0 8px 24px #000a';
        document.body.appendChild(b);
      }
      b.innerHTML = '';
      var t = document.createElement('span'); t.style.flex = '1'; t.textContent = text; b.appendChild(t);
      if (action) { var a = document.createElement('button'); a.textContent = action; a.style.cssText = 'background:#d2042d;color:#fff;border:0;border-radius:10px;padding:8px 12px;font:600 14px system-ui'; a.onclick = function () { b.remove(); fn && fn(); }; b.appendChild(a); }
      var x = document.createElement('button'); x.textContent = '✕'; x.style.cssText = 'background:none;color:#aaa;border:0;font-size:18px'; x.onclick = function () { b.remove(); }; b.appendChild(x);
    }
    if (document.body) show(); else document.addEventListener('DOMContentLoaded', show);
  }
  window.RK_NATIVE_BANNER = banner;
  document.addEventListener('DOMContentLoaded', function () {
    var n = document.getElementById('dm-note');
    if (n) n.textContent = 'Alerts work even with the screen off.';
  });

  /* report map (ArcGIS) loading problems so we can see them in the app */
  var mapErrShown = false, tileErrN = 0;
  var of = window.fetch;
  if (of) window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var p = of.apply(this, arguments);
    if (/arcgis\.com/.test(url) && !/\/styles\//.test(url)) p.then(function (r) {
      if (r.ok || r.status === 404) return
      tileErrN++
      if (tileErrN === 3 && !mapErrShown) { mapErrShown = true; r.clone().text().then(function (t) { banner('Satellite tiles refused: ' + r.status + ' — ' + t.slice(0, 160)); }).catch(function () { banner('ArcGIS ' + r.status); }); }
    }, function () {});
    if (/basemapstyles-api\.arcgis\.com\/.*\/styles\//.test(url) && !mapErrShown) {
      p.then(function (r) {
        if (!r.ok && [401, 403, 498, 499].indexOf(r.status) >= 0 && window.RK_ARC_FAIL) r.clone().text().then(function (t) { var m = ''; try { var j = JSON.parse(t).error; m = j.code + ' ' + j.message + ' ' + (j.details || []).join(' '); } catch (e) { m = t.slice(0, 300); } window.RK_ARC_FAIL(r.status + ' | ' + m + ' | ' + location.origin); }).catch(function () { window.RK_ARC_FAIL(r.status); });
        if (!r.ok && !mapErrShown) { mapErrShown = true; r.clone().text().then(function (t) { banner('Harta satelitore: gabim ' + r.status + ' — ' + t.slice(0, 120)); }).catch(function () { banner('Harta satelitore: gabim ' + r.status); }); }
      }, function (e) { if (e && (e.name === 'AbortError' || /abort/i.test(e.message || ''))) return; if (!mapErrShown) { mapErrShown = true; banner('Satellite map: ' + (e && e.message || 'nuk u lidh')); } });
    }
    return p;
  };

  /* ---- background geolocation replaces navigator.geolocation ---- */
  if (!BG || !navigator.geolocation) return;
  var geo = navigator.geolocation;
  var orig = {
    watch: geo.watchPosition.bind(geo),
    clear: geo.clearWatch.bind(geo),
    get: geo.getCurrentPosition.bind(geo)
  };
  var watchers = {}, nextId = 1, running = false, last = null, lastMove = Date.now(), idleStopped = false;

  /* Only suspend active GPS on confirmed car departure. With unknown Bluetooth state,
     keep the watcher armed for restart rather than guessing that a traffic queue is a car exit. */
  window.RK_NATIVE_IDLE = function(){
    if(document.visibilityState!=='visible'&&window.RK_MOBILITY?.canSuspend()&&running){
      idleStopped=true;stop();
    }
  };
  window.RK_NATIVE_RESUME = function(){
    if(idleStopped&&Object.keys(watchers).length){idleStopped=false;lastMove=Date.now();start();}
  };
  setInterval(function(){if(window.RK_MOBILITY?.canSuspend())window.RK_NATIVE_IDLE();},10000);
  document.addEventListener('visibilitychange',function(){
    if(document.visibilityState==='visible'){lastMove=Date.now();window.RK_NATIVE_RESUME();}
  });

  function toPos(l) {
    return {
      coords: {
        latitude: l.latitude, longitude: l.longitude,
        accuracy: l.accuracy == null ? 20 : l.accuracy,
        altitude: l.altitude == null ? null : l.altitude,
        altitudeAccuracy: l.altitudeAccuracy == null ? null : l.altitudeAccuracy,
        heading: Number.isFinite(l.bearing) && l.bearing >= 0 ? l.bearing : (Number.isFinite(l.heading) && l.heading >= 0 ? l.heading : null),
        speed: (l.speed == null || l.speed < 0) ? null : l.speed
      },
      timestamp: Number.isFinite(l.time) && l.time > 0 ? (l.time < 1e12 ? l.time * 1000 : l.time) : Date.now()
    };
  }
  function each(fn) { Object.keys(watchers).forEach(function (k) { try { fn(watchers[k]); } catch (e) {} }); }

  function start() {
    if (running) return;
    running = true;
    prepNotifs();
    try {
      BG.start({
        backgroundTitle: (window.RK_T || function (x) { return x })('NooW is active'),
        backgroundMessage: (window.RK_T || function (x) { return x })('Warning you about cameras, even with the screen off'),
        requestPermissions: true,
        stale: false,
        distanceFilter: 0
      }, function (loc, err) {
        if (err) {
          if (err.code === 'NOT_AUTHORIZED') {
            running = false;
            each(function (w) { w.err && w.err({ code: 1, message: 'Location permission missing' }); });
            banner('NooW needs your location.', 'Open settings', function () { try { BG.openSettings(); } catch (e) {} });
          }
          return;
        }
        if (!loc) return;
        last = toPos(loc);
        if (last.coords.speed != null && last.coords.speed > 2) lastMove = Date.now();
        each(function (w) { w.ok && w.ok(last); });
      });
    } catch (e) { running = false; }
  }
  function stop() {
    if (!running) return;
    running = false;
    try { BG.stop(); } catch (e) {}
  }

  geo.watchPosition = function (ok, err) {
    var id = nextId++;
    watchers[id] = { ok: ok, err: err };
    start();
    if (last && Date.now() - last.timestamp < 10000) setTimeout(function () { ok && ok(last); }, 0);
    return id;
  };
  geo.clearWatch = function (id) {
    delete watchers[id];
    if (!Object.keys(watchers).length) stop();
  };
  geo.getCurrentPosition = function (ok, err, opts) {
    if (last && Date.now() - last.timestamp < 10000) { setTimeout(function () { ok(last); }, 0); return; }
    orig.get(ok, err, opts);
  };
})();


/* Live Activity (iPhone lock screen and Dynamic Island): your speed, the speed limit and the next camera with its distance.
   Starts in a drive session and ends when NooW detects the end of the trip. Needs the native LiveActivity plugin (build 7+). */
(function () {
  var C = window.Capacitor;
  if (!C || !C.isNativePlatform || !C.isNativePlatform() || !C.getPlatform || C.getPlatform() !== 'ios') return;
  function call(method, data) {
    try {
      var P = C.Plugins && C.Plugins.LiveActivity;
      if (P && P[method]) return Promise.resolve(P[method](data || {}));
      if (C.nativePromise) return Promise.resolve(C.nativePromise('LiveActivity', method, data || {}));
    } catch (e) {}
    return Promise.resolve(null);
  }
  function dist(a, b) {
    var R = 6371000, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function fmt(m) { return m < 1000 ? Math.max(10, Math.round(m / 10) * 10) + ' m' : (m / 1000).toFixed(1) + ' km'; }
  function name(a) {
    if (a.kind === 'crash') return 'Crash ahead';
    if(a.kind==='suspect')return 'Possible speed trap';
    if(a.kind==='police')return 'Possible police check';
    if (a.kind !== 'fixed') return 'Mobile radar';
    if (a.camKind === 'average') return 'Average speed zone';
    if (a.camKind === 'redlight' || a.camKind === 'red_light') return 'Red-light camera';
    return 'Speed camera';
  }
  var on = false, starting = false, retryAt = 0, lastSent = 0, lastSig = '', still = 0, alertId = null, alertMin = 1e9;
  function state(p) {
    var kmh = Number.isFinite(p.speed) ? Math.max(0, Math.round(p.speed * 3.6)) : 0;
    var a = window.RK_CURRENT_ALERT, st = {title: 'No cameras nearby', distance: '', limit: typeof p.limit === 'number' ? p.limit : 0, speed: kmh, level: 0};
    if (a && ['radar','fixed','suspect','police'].includes(a.kind) && Number.isFinite(a.lat) && Date.now() - a.ts < 30000) {
      if (a.id !== alertId) { alertId = a.id; alertMin = 1e9; }
      var d = dist(p, a);
      if (d < alertMin) alertMin = d;
      var passed = alertMin < 80 && d > alertMin + 60;
      if (!passed && d <= 3500) {
        st.title = name(a); st.distance = fmt(d); st.level = d <= 300 ? 2 : 1;
        if (a.limit) st.limit = a.limit;
      }
    }
    return st;
  }
  var prev = window.RK_FIX;
  window.RK_FIX = function (p) {
    try { if (prev) prev(p); } catch (e) {}
    try {
      if (!p || !Number.isFinite(p.lat)) return;
      var now = Date.now(), kmh = Number.isFinite(p.speed) ? p.speed * 3.6 : 0;
      if (kmh > 5) still = 0; else if (!still) still = now;
      if (window.RK_SET?.().lockscreen===false) {end();return;}
      const trip=window.RK_MOBILITY?.state();
      if(on&&trip?.parked){end();return;}
      var st = state(p);
      if (!on) {
        if ((trip?.active || kmh > 20) && document.visibilityState==='visible' && !starting && now > retryAt) {
          starting = true;
          call('start', st).then(function (r) {
            on = !!(r && r.ok === true); starting = false; lastSent = Date.now();
            if (!on) retryAt = Date.now() + 10 * 60000;          // Live Activities off in Settings, or an older build
          }).catch(function () { starting = false; retryAt = Date.now() + 60 * 60000; });   // plugin not in this build
        }
        return;
      }
      var sig = st.title + '|' + st.level + '|' + st.limit + '|' + (st.level ? st.distance : '');
      if ((sig !== lastSig && now - lastSent > 2500) || now - lastSent > 15000) {
        lastSig = sig; lastSent = now;
        call('update', st).then(function(r){if(r&&r.count===0){on=false;retryAt=0;}}).catch(function(){});
      }
    } catch (e) {}
  };
  function end() { if (!on&&!starting) return; on = false; starting=false; lastSig = ''; retryAt=0; call('end'); }
  window.RK_LA_END = end;
  window.RK_LA = {state: function () { return {on: on} }};
})();
