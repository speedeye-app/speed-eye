/* NooW visual GPS motion. Never feed interpolated coordinates to reports or alerts. */
(function (root) {
  'use strict';
  const rad = Math.PI / 180;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const norm = a => ((a % 360) + 360) % 360;
  const delta = (a,b) => ((b-a+540)%360+360)%360-180;
  const lonDelta = (a,b) => ((b-a+540)%360+360)%360-180;
  const meters = (a,b) => Math.hypot((b.lat-a.lat)*111320, lonDelta(a.lon,b.lon)*111320*Math.cos((a.lat+b.lat)/2*rad));
  const course = (a,b) => norm(Math.atan2(lonDelta(a.lon,b.lon)*Math.cos(a.lat*rad), b.lat-a.lat)/rad);
  function create() {
    let target = null, from = null, last = null, lastGood = null, t0 = 0, duration = 0, speed = 0;
    function frame(now) {
      if (!target) return null;
      const elapsed = Math.max(0, now-t0);
      const p = duration ? clamp(elapsed/duration,0,1) : 1;
      const shown = {
        lat: from.lat+(target.lat-from.lat)*p,
        lon: ((from.lon+lonDelta(from.lon,target.lon)*p+540)%360)-180,
        bearing: norm(from.bearing+delta(from.bearing,target.bearing)*p),
        moving: speed > 1.2
      };
      // Bridge a short delayed fix, not a full lost GPS signal.
      const over = speed ? clamp((elapsed-duration)/1000,0,.65) : 0;
      if (over) {
        const m = Math.min(12,speed*over), b = target.bearing*rad;
        shown.lat = clamp(shown.lat + m*Math.cos(b)/111320,-89.9,89.9);
        shown.lon = ((shown.lon + m*Math.sin(b)/(111320*Math.max(.05,Math.cos(shown.lat*rad)))+540)%360)-180;
      }
      shown.active = p < 1 || (speed > 0 && elapsed < duration+650);
      return shown;
    }
    function push(fix, now) {
      if (!Number.isFinite(fix.lat) || !Number.isFinite(fix.lon) || Math.abs(fix.lat)>90 || Math.abs(fix.lon)>180) return false;
      const acc = Number.isFinite(fix.accuracy) && fix.accuracy>=0 ? fix.accuracy : 100;
      const had = last;
      // Ignore approximate outliers after a precise fix, unless precision has been lost for some time.
      if (lastGood && acc > 65 && now-lastGood.time < 15000) return false;
      const gap = had ? now-had.time : 0;
      const d = had ? meters(had,fix) : 0;
      let v = Number.isFinite(fix.speed) && fix.speed>=0 ? clamp(fix.speed,0,80) : null;
      if (v===null) v = had && gap>=300 && gap<=5000 && d>Math.max(4,Math.min(15,acc*.5)) ? clamp(d/(gap/1000),0,80) : 0;
      if (had && gap>0 && gap<15000 && d>Math.max(100, (v+15)*gap/1000+acc*2) && acc>25) return false;
      let h = Number.isFinite(fix.heading) && fix.heading>=0 ? norm(fix.heading) : null;
      if (h===null && had && d>4 && v>1.2) h=course(had,fix);
      const prior = frame(now);
      const previousTarget = target;
      last = {...fix,time:now,accuracy:acc};
      if (acc<=65) lastGood=last;
      let next = {lat:fix.lat,lon:fix.lon,bearing:h===null ? (previousTarget?.bearing ?? 0) : h};
      // Small stationary GPS noise should not animate the car around the intersection.
      if (previousTarget && v<1.2 && meters(previousTarget,fix)<Math.max(4,Math.min(12,acc*.5))) {
        next.lat=previousTarget.lat; next.lon=previousTarget.lon;
      }
      if (previousTarget && v<1.2 && !fix.compass) next.bearing=previousTarget.bearing;
      speed = v>1.2 && acc<=35 && h!==null ? v : 0;
      const snap = !prior || (had && had.accuracy>65 && acc<=35) || (gap>15000 && meters(prior,next)>250);
      from = snap ? {...next} : {lat:prior.lat,lon:prior.lon,bearing:prior.bearing};
      target=next; t0=now; duration=snap ? 0 : clamp(gap*.78,220,850);
      return true;
    }
    function turn(h, now) {
      if (!target || !Number.isFinite(h) || speed>1.2) return false;
      const s=frame(now);
      from={lat:s.lat,lon:s.lon,bearing:s.bearing};
      target={...target,bearing:norm(h)};
      t0=now; duration=280; speed=0;
      return true;
    }
    return {push,turn,frame};
  }
  root.NoowMotion={create,delta,meters,norm};
})(typeof window!=='undefined' ? window : globalThis);
