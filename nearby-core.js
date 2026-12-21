/* NooW nearby services: normalize public map data and time-limited availability. */
(function(root){
  'use strict';
  const ID=/^(?:osm:(node|way|relation):[1-9][0-9]{0,18}|noow:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
  const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
  const validCoord=(lat,lon)=>Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180;
  const safeText=(v,n=180)=>typeof v==='string'?v.trim().slice(0,n):'';
  const integer=v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:typeof v==='string'&&/^\d{1,7}$/.test(v)?Number(v):null;
  function distance(a,b){
    const r=Math.PI/180, t=(b.lat-a.lat)*r, l=(b.lon-a.lon)*r;
    const x=Math.sin(t/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(l/2)**2;
    return 12742000*Math.asin(Math.sqrt(clamp(x,0,1)));
  }
  function normalizeParking(elements, center, radius){
    const seen=new Map();
    for(const e of Array.isArray(elements)?elements:[]){
      if(!e||typeof e!=='object')continue;
      const t=e.tags||{}, id='osm:'+e.type+':'+e.id;
      const lat=e.type==='node'?e.lat:e.center?.lat, lon=e.type==='node'?e.lon:e.center?.lon;
      if(!ID.test(id)||!validCoord(lat,lon)||t.amenity!=='parking') continue;
      if(['private','no','residents','permit','delivery','employees'].includes(t.access)||['private','no','permit','delivery','employees'].includes(t.motor_vehicle))continue;
      const conditional=Boolean(t['fee:conditional']||t['access:conditional']||t['motor_vehicle:conditional']||t['fee:hours']);
      const restricted=Boolean((t.access&&!['yes','public','permissive'].includes(t.access))||(t.motor_vehicle&&!['yes','public','permissive'].includes(t.motor_vehicle))||t['access:conditional']||t['motor_vehicle:conditional']);
      const fee=conditional||restricted&&t.fee==='no'?'conditional':t.fee==='no'?'free':t.fee==='yes'?'paid':'unknown';
      const p={id,lat,lon,name:safeText(t.name)||safeText(t.operator)||'Parking',fee,capacity:integer(t.capacity),access:restricted?'restricted':t.access||'unknown',type:safeText(t.parking,45),opening:safeText(t.opening_hours,100),maxstay:safeText(t.maxstay,40)};
      if(center&&radius&&distance(center,p)>radius)continue;
      seen.set(id,p);
    }
    return [...seen.values()].sort((a,b)=>center?distance(a,center)-distance(b,center):0).slice(0,100);
  }
  function normalizeCommunity(entries,center,radius){
    return (Array.isArray(entries)?entries:[]).flatMap(r=>{
      if(!r||!String(r.parking_id||'').startsWith('noow:')||!ID.test(r.parking_id)||!validCoord(r.lat,r.lon))return [];
      const p={id:r.parking_id,name:safeText(r.name,100)||'Community parking',lat:r.lat,lon:r.lon,
        fee:['free','paid'].includes(r.fee)?r.fee:'unknown',capacity:null,access:'unknown',community:true};
      return center&&radius&&distance(center,p)>radius?[]:[p];
    }).slice(0,100);
  }
  function unknown(){return {status:'unknown',source:null,spaces:null,at:null,reports:0};}
  function availability(row,now=Date.now()){
    if(!row||!ID.test(row.parking_id||'')||!['available','full','conflict'].includes(row.status))return unknown();
    const at=Date.parse(row.observed_at);
    const provider=row.source==='provider',community=row.source==='community';
    if(!provider&&!community||!Number.isFinite(at)||at>now+30000||now-at>(provider?5:15)*60000)return unknown();
    if(row.status==='conflict')return {...unknown(),status:'conflict',source:'community',at,reports:integer(row.report_count)||0};
    const spaces=provider?integer(row.available_spaces):null;
    if(provider&&(spaces===null||((spaces===0)!==(row.status==='full'))))return unknown();
    return {status:row.status,source:row.source,provider:provider?safeText(row.provider,100):'',spaces,at,reports:integer(row.report_count)||0};
  }
  function matchFilter(p,a,filter){
    // "Available" includes explicitly reported availability, not unknown capacity or stale data.
    if(filter==='free')return p.fee==='free';
    if(filter==='available')return a.status==='available';
    if(filter==='both')return p.fee==='free'&&a.status==='available';
    if(filter==='full')return a.status==='full';
    return true;
  }
  function transition(previous,next){return ['full','available'].includes(next)&&previous!==next?next:null;}
  function normalizeDeals(rows,center,now=Date.now()){
    return (Array.isArray(rows)?rows:[]).flatMap(r=>{
      if(!r||r.lat==null||r.lon==null||!validCoord(Number(r.lat),Number(r.lon)))return [];
      const start=Date.parse(r.starts_at),end=Date.parse(r.ends_at);
      if(!Number.isFinite(start)||!Number.isFinite(end)||start>now||end<=now)return [];
      const title=safeText(r.title,100),business=safeText(r.business_name,100);
      if(!title||!business)return [];
      let url='';try{const u=new URL(r.website||'');if(u.protocol==='https:')url=u.href;}catch{}
      return [{id:String(r.id),lat:Number(r.lat),lon:Number(r.lon),title,business,description:safeText(r.description,500),offer:safeText(r.offer_label,80),ends:end,url}];
    }).sort((a,b)=>center?distance(a,center)-distance(b,center):a.ends-b.ends).slice(0,50);
  }
  root.NoowNearbyCore={ID,validCoord,distance,normalizeParking,normalizeCommunity,availability,matchFilter,transition,normalizeDeals,unknown};
})(typeof window!=='undefined'?window:globalThis);
