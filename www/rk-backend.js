// Radar Kosova – lidhja me Supabase dhe shërbimet e hartës.
// Faqja vazhdon t'i thërrasë adresat e vjetra (/reports, /geocode, …);
// ky skedar i kthen ato në thirrje te Supabase ose direkt te shërbimet publike.
(() => {
  'use strict'
  const config = window.RADAR_CONFIG || {}
  const base = String(config.supabaseUrl || '').replace(/\/+$/, '')
  const key = String(config.supabaseKey || '')
  const realFetch = window.fetch.bind(window)

  // NooW: a sharp vector street map first; satellite remains an optional manual choice.
  const arcgisKey = String(config.arcgisKey || '')
  let chosen = 'road'
  try {
    if (arcgisKey && localStorage.getItem('rk-map-style-v118') === 'satelit' &&
        sessionStorage.getItem('rk-arc-bad') !== arcgisKey) chosen = 'satelit'
  } catch {}
  window.RK_BASEMAP = chosen
  // Automatic day/night using solar elevation at the GPS position.
  function solarTheme(date, pos) {
    if (!pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lon)) {
      const hour=date.getHours(); return hour>=7 && hour<19 ? 'dusk' : 'night';
    }
    const rad=Math.PI/180, year=date.getUTCFullYear();
    const day=(date.getTime()-Date.UTC(year,0,1))/86400000;
    const g=2*Math.PI/365*(day-0.5);
    const eq=229.18*(0.000075+0.001868*Math.cos(g)-0.032077*Math.sin(g)-0.014615*Math.cos(2*g)-0.040849*Math.sin(2*g));
    const dec=0.006918-0.399912*Math.cos(g)+0.070257*Math.sin(g)-0.006758*Math.cos(2*g)+0.000907*Math.sin(2*g)-0.002697*Math.cos(3*g)+0.00148*Math.sin(3*g);
    const mins=date.getUTCHours()*60+date.getUTCMinutes()+date.getUTCSeconds()/60;
    const ha=((mins+eq+4*pos.lon)/4-180)*rad, lat=pos.lat*rad;
    const elevation=Math.asin(Math.sin(lat)*Math.sin(dec)+Math.cos(lat)*Math.cos(dec)*Math.cos(ha))/rad;
    return elevation>=-0.833 ? 'dusk' : 'night';
  }
  let theme=solarTheme(new Date(),window.RK_POS);
  window.RK_THEME=()=>theme;
  window.RK_AUTO_THEME=()=>{
    const next=solarTheme(new Date(),window.RK_POS);
    if(next===theme)return;
    theme=next;
    if(window.RK_BASEMAP==='road')window.RK_APPLY_MAP_STYLE?.(window.RK_STYLE());
  };
  setInterval(window.RK_AUTO_THEME,60000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)window.RK_AUTO_THEME()});
  window.addEventListener('pageshow',window.RK_AUTO_THEME);

  window.RK_STYLE = () => window.RK_BASEMAP === 'satelit' && arcgisKey
    ? 'https://basemapstyles-api.arcgis.com/arcgis/rest/services/styles/v2/styles/arcgis/imagery?token=' + encodeURIComponent(arcgisKey)
    : ('/assets/noow-'+theme+'.json?v=130')
  window.RK_CREDIT = '© OpenStreetMap · OpenFreeMap · OpenMapTiles' + (arcgisKey ? ' · Esri / Maxar / Earthstar (satellite)' : '')
  window.RK_UPDATE_BASEMAP_BUTTON = () => {
    const b = document.querySelector('#basemap-toggle')
    if (!b) return
    b.hidden = !arcgisKey
    const sat = window.RK_BASEMAP === 'satelit'
    b.querySelector('.map-icon').textContent = sat ? '▤' : '🛰'
    b.querySelector('.map-label').textContent = sat ? 'Street' : 'Satellite'
    b.onclick = () => window.RK_SET_BASEMAP(sat ? 'road' : 'satelit')
  }
  window.RK_SET_BASEMAP = name => {
    if (name !== 'road' && (name !== 'satelit' || !arcgisKey)) return
    if (window.RK_BASEMAP === name) return
    window.RK_BASEMAP = name
    try { localStorage.setItem('rk-map-style-v118',name); if(name==='satelit')sessionStorage.removeItem('rk-arc-bad') } catch {}
    window.RK_UPDATE_BASEMAP_BUTTON()
    window.RK_APPLY_MAP_STYLE?.(window.RK_STYLE())
  }
  window.RK_ARC_FAIL = why => {
    if (window.RK_BASEMAP !== 'satelit') return
    try { sessionStorage.setItem('rk-arc-bad',arcgisKey) } catch {}
    window.RK_SET_BASEMAP('road')
    window.RK_MAP_BANNER?.('Satellite map unavailable. Showing the street map.')
  }
  setInterval(() => {
    const p=window.RK_POS
    if(p && Number.isFinite(p.lat))try{localStorage.setItem('rk-last-ll',JSON.stringify({lat:+p.lat.toFixed(2),lon:+p.lon.toFixed(2)}))}catch{}
  },20000)
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
  const deviceId = () => {
    let d = ''
    try {
      d = localStorage.getItem('rk-device') || ''
      if (!uuid.test(d)) { d = crypto.randomUUID(); localStorage.setItem('rk-device', d) }
    } catch { d = crypto.randomUUID ? crypto.randomUUID() : '' }
    return d.toLowerCase()
  }
  const offline = 'The report server is not responding.'

  const json = (data, status = 200, headers = {}) => status === 204
    ? new Response(null, {status})
    : new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json', ...headers}})

  async function readBody(init) {
    try { return JSON.parse(typeof init?.body === 'string' ? init.body : '') } catch { return null }
  }

  async function rpc(name, args, signal) {
    if (!base || !key) return json({error: 'Server is not configured.'}, 503)
    const headers = {apikey: key, 'Content-Type': 'application/json'}
    if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key
    try {
      const response = await realFetch(base + '/rest/v1/rpc/' + name, {
        method: 'POST', headers, body: JSON.stringify(args || {}), cache: 'no-store',
        signal: signal || AbortSignal.timeout(8000)
      })
      if (!response.ok) return json({error: offline}, 503)
      const result = await response.json()
      if (result && typeof result === 'object' && !Array.isArray(result) && 'status' in result && 'body' in result)
        return json(result.body, result.status)
      return json(result)
    } catch (error) {
      if (signal?.aborted) throw error
      return json({error: offline}, 503)
    }
  }

  // ---- Kamerat fikse (skedar statik) ----
  let cameraData
  const cameras = () => cameraData ||= realFetch('/data/fixed-europe.json')
    .then(response => { if (!response.ok) throw Error('cameras'); return response.json() })
    .catch(error => { cameraData = undefined; throw error })

  // ---- Your own cameras from the server (admin list + cameras confirmed by drivers) ----
  const ownCache = new Map()
  async function ownCameras(south, west, north, east) {
    if (!base || !key) return []
    const k = [south, west, north, east].map(v => v.toFixed(2)).join(',')
    const hit = ownCache.get(k)
    if (hit && Date.now() - hit.at < 300000) return hit.data
    try {
      const headers = {apikey: key, 'Content-Type': 'application/json'}
      if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key
      const out = []
      for (let s = south; s < north; s += 8) for (let w = west; w < east; w += 12) {
        const response = await realFetch(base + '/rest/v1/rpc/rk_fixed_box', {method: 'POST', headers, cache: 'no-store',
          body: JSON.stringify({p_s: s, p_w: w, p_n: Math.min(north, s + 8), p_e: Math.min(east, w + 12)}), signal: AbortSignal.timeout(6000)})
        if (!response.ok) throw Error('own')
        const rows = await response.json()
        if (Array.isArray(rows)) for (const r of rows) if (Number.isFinite(r.lat) && Number.isFinite(r.lon)) out.push([r.lat, r.lon, 'own', r.kind, r.limit, r.end_lat, r.end_lon])
      }
      ownCache.set(k, {at: Date.now(), data: out})
      if (ownCache.size > 60) ownCache.delete(ownCache.keys().next().value)
      ownStore(out)
      return out
    } catch {
      if (hit) return hit.data
      // offline: use the cameras saved on this phone earlier
      return ownSaved().filter(r => r[0] >= south && r[0] <= north && r[1] >= west && r[1] <= east)
    }
  }
  // every camera ever loaded is also saved on the phone, so alerts keep working without internet
  let ownSavedList = null
  function ownSaved() {
    if (!ownSavedList) { try { ownSavedList = JSON.parse(localStorage.getItem('rk-own-cams') || '[]') } catch { ownSavedList = [] } }
    return ownSavedList
  }
  function ownStore(rows) {
    if (!rows.length) return
    const all = new Map(ownSaved().map(r => [r[0].toFixed(5) + ',' + r[1].toFixed(5), r]))
    for (const r of rows) all.set(r[0].toFixed(5) + ',' + r[1].toFixed(5), r)
    ownSavedList = [...all.values()].slice(-20000)
    try { localStorage.setItem('rk-own-cams', JSON.stringify(ownSavedList)) } catch {}
  }
  // load the cameras of the whole region (about 300 km around you) twice a day, for offline use
  window.RK_PREFETCH_OWN = (lat, lon) => {
    try {
      const last = Number(localStorage.getItem('rk-own-prefetch') || 0)
      if (Date.now() - last < 12 * 3600000 || !navigator.onLine) return
      localStorage.setItem('rk-own-prefetch', String(Date.now()))
    } catch { return }
    void ownCameras(lat - 3, lon - 4, lat + 3, lon + 4)
  }
  async function ownWithinBudget(south,west,north,east,budget=1800) {
    let timer
    const fallback=()=>ownSaved().filter(r=>r[0]>=south&&r[0]<=north&&r[1]>=west&&r[1]<=east)
    try {
      return await Promise.race([ownCameras(south,west,north,east),
        new Promise(resolve=>{timer=setTimeout(()=>resolve(fallback()),budget)})])
    } finally {clearTimeout(timer)}
  }
  // Dedupe only genuinely co-located cameras (20m), not an entire 100m grid cell.
  // Prefer the admin record's known type/limit while keeping distinct nearby cameras.
  function mergeCameras(stat, own, all) {
    if (!own.length) return stat
    const merged=stat.slice(),grid=new Map(),key=(y,x)=>y+':'+x
    function insert(p,i){
      const y=Math.floor(p[0]*1000),x=Math.floor(p[1]*1000),k=key(y,x)
      let bucket=grid.get(k);if(!bucket)grid.set(k,bucket=[]);bucket.push(i)
    }
    merged.forEach(insert)
    for(const p of own){
      const y=Math.floor(p[0]*1000),x=Math.floor(p[1]*1000),cos=Math.cos(p[0]*Math.PI/180)
      let same=-1,best=20
      for(let dy=-1;dy<=1;dy++)for(let dx=-2;dx<=2;dx++)for(const i of grid.get(key(y+dy,x+dx))||[]){
        const q=merged[i],d=111195*Math.hypot(q[0]-p[0],(q[1]-p[1])*cos)
        if(d<=best&&(!q[3]||!p[3]||q[3]===p[3])){same=i;best=d}
      }
      if(same>=0){const q=merged[same];merged[same]=[q[0],q[1],p[2]||q[2],p[3]||q[3],p[4]||q[4],p[5]??q[5],p[6]??q[6]]}
      else{insert(p,merged.length);merged.push(p)}
    }
    return merged
  }

  async function fixedCameras(url) {
    const [south, west, north, east, ...extra] = (url.searchParams.get('box') || '').split(',').map(Number)
    if (extra.length || ![south, west, north, east].every(Number.isFinite) ||
        south < 27 || north > 73 || west < -32 || east > 49 ||
        north <= south || east <= west || north - south > 1.81 || east - west > 3.21)
      return json({error: 'Invalid map area'}, 400)
    let data
    try { data = await cameras() } catch { return json({error: 'Cameras could not be loaded.'}, 503) }
    const inBox = data.points.filter(([lat, lon]) => lat >= south && lat <= north && lon >= west && lon <= east)
    const points = mergeCameras(inBox, await ownWithinBudget(south, west, north, east), data.points)
      .map(([lat, lon, source, kind, limit, endLat, endLon]) => ({lat, lon, source, kind, limit, endLat, endLon}))
    const full = data.coverage.some(([s, w, n, e]) => south >= s && west >= w && north <= n && east <= e)
    return json(points, 200, {'X-OSM-Snapshot': data.asOf || 'unknown', 'X-OSM-Coverage': full ? 'full' : 'partial'})
  }

  async function routeCameras(init) {
    const data = await readBody(init)
    const path = (Array.isArray(data?.path) ? data.path.slice(0, 5000) : []).filter(p =>
      Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) &&
      p[1] >= 27 && p[1] <= 73 && p[0] >= -32 && p[0] <= 49)
    if (path.length < 2) return json({error: 'Invalid route.'}, 400)
    let all
    try { all = await cameras() } catch { return json({error: 'Cameras could not be loaded.'}, 503) }
    let s = 90, w = 180, n = -90, e = -180
    for (const [lon, lat] of path) { s = Math.min(s, lat); n = Math.max(n, lat); w = Math.min(w, lon); e = Math.max(e, lon) }
    const own = await ownWithinBudget(s - .01, w - .01, n + .01, e + .01, 2500)
    const found = []
    for (const [lat, lon, source, kind, limit] of mergeCameras(all.points, own, all.points)) {
      if (lat < s - .002 || lat > n + .002 || lon < w - .003 || lon > e + .003) continue
      const k = Math.cos(lat * Math.PI / 180)
      let best = Infinity
      for (let i = 1; i < path.length && best > 45; i++) {
        const [lon1, lat1] = path[i - 1], [lon2, lat2] = path[i]
        if (lat < Math.min(lat1, lat2) - .001 || lat > Math.max(lat1, lat2) + .001 ||
            lon < Math.min(lon1, lon2) - .0015 || lon > Math.max(lon1, lon2) + .0015) continue
        const ax = (lon1 - lon) * k, ay = lat1 - lat, dx = (lon2 - lon1) * k, dy = lat2 - lat1, len = dx * dx + dy * dy
        const t = len ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len)) : 0
        best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy) * 111195)
      }
      if (best <= 45) found.push({lat, lon, source, kind, limit})
      if (found.length >= 500) break
    }
    return json(found)
  }

  // ---- Kërkimi i adresave ----
  async function geocode(url) {
    const query = url.searchParams.get('q')?.trim()
    if (!query || query.length < 3 || query.length > 150) return json({error: 'Invalid search.'}, 400)
    const encoded = encodeURIComponent(query)
    const providers = [
      {
        url: 'https://photon.komoot.io/api/?q=' + encoded + '&limit=6',
        parse: data => data.features.map(({properties: p, geometry}) => ({
          label: [...new Set([p.name, p.street, p.city, p.state, p.country].filter(Boolean))].join(', '),
          lat: geometry.coordinates[1], lon: geometry.coordinates[0]
        }))
      },
      {
        url: 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=' + encoded,
        parse: data => data.map(item => ({label: item.display_name, lat: Number(item.lat), lon: Number(item.lon)}))
      }
    ]
    let responded = false
    for (const provider of providers) {
      try {
        const response = await realFetch(provider.url, {headers: {Accept: 'application/json'}, signal: AbortSignal.timeout(3500)})
        if (!response.ok) continue
        const places = provider.parse(await response.json()).filter(item =>
          item.label && Number.isFinite(item.lat) && Number.isFinite(item.lon))
        if (places.length) return json(places)
        responded = true
      } catch { /* provo tjetrin */ }
    }
    return responded ? json([]) : json({error: 'Search did not respond.'}, 503)
  }

  async function handle(url, init) {
    const path = url.pathname.replace(/\/+$/, '') || '/'
    const method = (init?.method || 'GET').toUpperCase()
    const signal = init?.signal
    if (path === '/noow-parking-status' && method === 'POST') {
      const data=await readBody(init)
      const ids=(Array.isArray(data?.ids)?data.ids:[]).filter(id=>typeof id==='string'&&/^(?:osm:(node|way|relation):[1-9][0-9]{0,18}|noow:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.test(id))
      if(!ids.length || ids.length>120)return json({error:'Invalid parking IDs'},400)
      return rpc('noow_get_parking_status',{p_ids:[...new Set(ids)]},signal)
    }
    if (path === '/noow-parking-report' && method === 'POST') {
      const data=await readBody(init)
      if(!data || !/^(?:osm:(node|way|relation):[1-9][0-9]{0,18}|noow:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.test(data.id||'') || !['full','available'].includes(data.status))return json({error:'Invalid report'},400)
      return rpc('noow_submit_parking_report',{p_parking_id:data.id,p_status:data.status,p_device:deviceId()},signal)
    }
    if (['/noow-community-parking','/noow-report-parking-here','/noow-submit-deal'].includes(path) && method === 'POST') {
      const d=await readBody(init)
      if(!d || !Number.isFinite(d.lat) || Math.abs(d.lat)>90 || !Number.isFinite(d.lon) || Math.abs(d.lon)>180)return json({error:'Invalid location'},400)
      if(path==='/noow-community-parking')return rpc('noow_get_community_parking',{p_lat:d.lat,p_lon:d.lon,p_radius:3000},signal)
      if(path==='/noow-report-parking-here')return rpc('noow_report_parking_here',{p_lat:d.lat,p_lon:d.lon,p_name:d.name,p_fee:d.fee,p_status:d.status,p_device:deviceId()},signal)
      return rpc('noow_submit_deal',{p_business:d.business,p_title:d.title,p_description:d.description,p_offer:d.offer,p_lat:d.lat,p_lon:d.lon,p_website:d.website||null,p_days:d.days,p_device:deviceId()},signal)
    }
    if (path === '/noow-deals' && method === 'POST') {
      const d=await readBody(init)
      if(!d || !Number.isFinite(d.lat) || Math.abs(d.lat)>90 || !Number.isFinite(d.lon) || Math.abs(d.lon)>180)return json({error:'Invalid area'},400)
      return rpc('noow_get_deals',{p_lat:d.lat,p_lon:d.lon,p_radius:Math.max(100,Math.min(10000,+d.radius||3000))},signal)
    }
    if (path === '/usage') return json(null, 204)
    if (path === '/geocode' && method === 'GET') return geocode(url)
    if (path === '/road') return json({error: 'Direct services are used.'}, 503)
    if (path === '/fixed-cameras' && method === 'GET') return fixedCameras(url)
    if (path === '/route-cameras' && method === 'POST') return routeCameras(init)
    if (path === '/reports' && method === 'GET') return rpc('rk_get_reports', {}, signal)
    if (path === '/reports' && method === 'POST') {
      const data = await readBody(init)
      if (!data) return json({error: 'Report was not accepted.'}, 400)
      return rpc('rk_submit_report_v2', {p_lat: data.lat, p_lon: data.lon, p_heading: data.heading,
        p_road: data.road, p_kind: data.kind ?? 'radar', p_device: deviceId()}, signal)
    }
    if (path === '/signals' && method === 'POST') {
      const data = await readBody(init)
      if (!data || !uuid.test(data.device) || !['brake', 'stop', 'slow'].includes(data.kind) ||
          !Number.isFinite(data.lat) || !Number.isFinite(data.lon) || !Number.isFinite(data.heading))
        return json({error: 'Invalid signal.'}, 400)
      return rpc('rk_signal', {p_lat: data.lat, p_lon: data.lon, p_heading: data.heading, p_kind: data.kind,
        p_device: data.device, p_road: typeof data.road === 'string' ? data.road.slice(0, 160) : null}, signal)
    }
    if ((path === '/reports/confirm' || path === '/reports/dismiss') && method === 'POST') {
      const data = await readBody(init)
      const confirming = path === '/reports/confirm'
      if (!data || !uuid.test(data.id) || (confirming && !uuid.test(data.device)) ||
          !Number.isFinite(data.lat) || !Number.isFinite(data.lon))
        return json({error: 'Invalid confirmation.'}, 400)
      return confirming
        ? rpc('rk_confirm_report', {p_id: data.id, p_device: data.device, p_lat: data.lat, p_lon: data.lon}, signal)
        : rpc('rk_dismiss_report_v2', {p_id: data.id, p_lat: data.lat, p_lon: data.lon, p_device: deviceId()}, signal)
    }
    return null
  }

  const routes = /^\/(usage|geocode|road|fixed-cameras|route-cameras|reports|signals|noow-parking-status|noow-parking-report|noow-deals|noow-community-parking|noow-report-parking-here|noow-submit-deal)(\/|$)/
  const prevFetch = window.fetch
  window.fetch = async function (input, init) {
    let url
    try { url = new URL(input instanceof Request ? input.url : String(input), location.href) } catch { return prevFetch(input, init) }
    if (url.origin === location.origin && routes.test(url.pathname)) {
      if (input instanceof Request && !init) init = {method: input.method, signal: input.signal, body: await input.clone().text()}
      const response = await handle(url, init)
      if (response) return response
    }
    return prevFetch(input, init)
  }
})()

/* NooW: start the map at the last known position (zoomed in) */
;(function () {
  try {
    var s = JSON.parse(localStorage.getItem('rk-last') || 'null')
    if (s && Date.now() - s.t < 30 * 864e5) window.RK_LAST = [s.lat, s.lon]
  } catch (e) {}
  var g = navigator.geolocation
  if (!g) return
  var lastSave = 0
  function keep(fn) {
    return function (pos) {
      try {
        if (Date.now() - lastSave > 15000 && pos && pos.coords) {
          lastSave = Date.now()
          localStorage.setItem('rk-last', JSON.stringify({lat: pos.coords.latitude, lon: pos.coords.longitude, t: Date.now()}))
        }
      } catch (e) {}
      return fn && fn.apply(this, arguments)
    }
  }
  var w = g.watchPosition.bind(g), c = g.getCurrentPosition.bind(g)
  g.watchPosition = function (ok, err, o) { return w(keep(ok), err, o) }
  g.getCurrentPosition = function (ok, err, o) { return c(keep(ok), err, o) }
})()
