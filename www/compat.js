/* NooW: linket e përkohshme të Netlify (abc123--emri.netlify.app) kalojnë te adresa kryesore,
   sepse çelësi i hartës satelitore lejohet vetëm për adresën kryesore. */
;(function () {
  try {
    var h = location.hostname
    var m = h.match(/^[0-9a-z]+--([a-z0-9-]+\.netlify\.app)$/i)
    if (m && window.top === window.self) location.replace('https://' + m[1] + location.pathname + location.search + location.hash)
  } catch (e) {}
})();
// Radar Kosova – mbështetje për shfletues më të vjetër (Safari/iOS 15, Edge, Firefox)
(() => {
  'use strict'
  if (typeof AbortSignal !== 'undefined' && !AbortSignal.timeout) {
    AbortSignal.timeout = ms => {
      const controller = new AbortController()
      setTimeout(() => {
        try { controller.abort(new DOMException('Signal timed out.', 'TimeoutError')) } catch { controller.abort() }
      }, ms)
      return controller.signal
    }
  }
  if (!Promise.any) {
    Promise.any = values => new Promise((resolve, reject) => {
      const list = Array.from(values)
      let failed = 0
      if (!list.length) { reject(new Error('All promises were rejected')); return }
      list.forEach(value => Promise.resolve(value).then(resolve, () => {
        if (++failed === list.length) reject(new Error('All promises were rejected'))
      }))
    })
  }
})()

/* NooW: English only. Old links to /en/ or ?lang= go to the main page. */
;(function () {
  try {
    if (/^\/en(\/|$)/.test(location.pathname)) location.replace('/' + location.search.replace(/[?&]lang=[a-z]+/, '').replace(/^&/, '?') + location.hash)
  } catch (e) {}
})();
