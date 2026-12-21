/* Native audio adapter for iOS and Android. Older builds and the browser retain
   their existing web audio path. The operating system selects the audio output. */
(function (root) {
  'use strict';
  const C = root.Capacitor;
  const available = () => {
    try { return !!(C?.isNativePlatform?.() && C.isPluginAvailable?.('NoowAudio') && C.Plugins?.NoowAudio); }
    catch { return false; }
  };
  const plugin = () => available() ? C.Plugins.NoowAudio : null;
  let pending = false, busy = false, timer, subscribed = false, route = 'system';
  function clear() { pending = false; busy = false; clearTimeout(timer); }
  function subscribe() {
    if (subscribed) return;
    const p = plugin();
    if (!p) return;
    subscribed = true;
    try { Promise.resolve(p.addListener('alertEnded', result => {
      route = result?.route || route; clear();
    })).catch(() => { subscribed = false; }); }
    catch { subscribed = false; }
  }
  async function play(count, fixed, text) {
    const p = plugin();
    if (!p) return {ok: false, reason: 'not_available'};
    if (pending || busy) return {ok: false, busy: true};
    subscribe();
    pending = true; busy = true;
    timer = setTimeout(clear, 21000); // native timeout releases audio focus at 18 seconds
    try {
      const result = await p.playAlert({count, fixed, text});
      pending = false;
      if (!result?.ok) { clear(); return result || {ok: false}; }
      route = result.route || 'system';
      return result;
    } catch (_) { clear(); return {ok: false, reason: 'native_failed'}; }
  }
  async function stop() {
    try { await plugin()?.stopAlert(); } catch (_) {}
    finally { clear(); }
  }
  async function status() {
    const p = plugin();
    if (!p) return {available: false, route: 'system'};
    try { return await p.getStatus(); }
    catch (_) { return {available: false, route: 'system'}; }
  }
  root.RK_SMART_AUDIO = {available, play, stop, status, busy: () => busy || pending, route: () => route};
})(window);
