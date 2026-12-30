/* NooW: make sure the app's own native parts (NoowAudio, LiveActivity) are reachable from this page.
   The page is loaded from the web, so no npm code runs here; Capacitor 8 only gives a plugin object
   when the page asks for it with registerPlugin(). Older Capacitor put it in Capacitor.Plugins by itself. */
(function () {
  var C = window.Capacitor
  if (!C) return
  C.Plugins = C.Plugins || {}
  var names = ['NoowAudio', 'LiveActivity', 'BackgroundGeolocation', 'LocalNotifications', 'PushNotifications', 'Contacts', 'SecureStorage']
  function headers() { try { return (C.PluginHeaders || []).map(function (h) { return h.name }) } catch (e) { return [] } }
  function fix() {
    var have = headers()
    names.forEach(function (n) {
      if (C.Plugins[n]) return
      var known = have.indexOf(n) >= 0 || (C.isPluginAvailable && C.isPluginAvailable(n))
      if (!known) return
      try { if (typeof C.registerPlugin === 'function') { C.Plugins[n] = C.registerPlugin(n); return } } catch (e) {}
      // last way: call the phone directly
      if (typeof C.nativePromise === 'function') {
        var h = (C.PluginHeaders || []).filter(function (x) { return x.name === n })[0]
        var p = {}
        ;((h && h.methods) || []).forEach(function (m) {
          var name = m.name || m
          if (name === 'addListener' || name === 'removeListener') return
          p[name] = function (o) { return C.nativePromise(n, name, o || {}) }
        })
        p.addListener = function (ev, cb) {
          var id = C.nativeCallback ? C.nativeCallback(n, 'addListener', {eventName: ev}, cb) : null
          return {remove: function () { try { C.nativePromise(n, 'removeListener', {eventName: ev, callbackId: id}) } catch (e) {} }}
        }
        C.Plugins[n] = p
      }
    })
  }
  fix()
  document.addEventListener('DOMContentLoaded', fix)
  // for the screen-off test: what the phone really offers
  window.NOOW_CAP_INFO = function () {
    var h = headers()
    return ['NoowAudio', 'LiveActivity', 'BackgroundGeolocation', 'LocalNotifications'].map(function (n) { return n + ': ' + (h.indexOf(n) >= 0 ? 'yes' : 'NO') }).join(' · ') + ' · parts ' + h.length
  }
})()
