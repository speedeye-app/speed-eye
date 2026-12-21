/* NooW Parking & Deals. Map discovery is static; availability is never inferred. */
(function(){
  'use strict';
  const C=window.NoowNearbyCore;
  if(!C)return;
  const STORE='noow-parking-watches-v1', CACHE='noow-parking-map-cache-v1';
  const RADIUS=3000, MAX_WATCHES=8;
  function get(key,fallback){try{return JSON.parse(localStorage.getItem(key)||'null')??fallback}catch{return fallback}}
  function save(key,value){try{localStorage.setItem(key,JSON.stringify(value))}catch{}}
  function readWatches(){
    const a=get(STORE,[]);
    return (Array.isArray(a)?a:[]).filter(w=>w&&C.ID.test(w.id)&&C.validCoord(w.lat,w.lon)).slice(0,MAX_WATCHES);
  }
  let watches=readWatches(),cached=get(CACHE,{}),parking=[],deals=[],rows=new Map(),mode='radar',panelMode='parking',filter='all',center=null;
  let parkingStatus='Tap Near me to search for parking.',dealsStatus='Tap Near me to search for nearby offers.',statusOnline=null,loading=false,busy=false,inFlight=false,lastFingerprint='',pollAt=0,alertTimer,searchId=0,lastSearchAt=0,lastSearchKey='',dealSearchId=0,retryAt=0;
  let parkMapLayer=null,glMap=null,glMarkers=[],markerKey='',ntid=2100000;
  let dialog,head,status,list,tools,filters,note,toast,toastText,alternative,closeToast,editor,editorKind=null;
  const $=id=>document.getElementById(id);
  const now=()=>Date.now();
  const text=(tag,content,cls)=>{const n=document.createElement(tag);if(cls)n.className=cls;n.textContent=String(content??'');return n};
  const btn=(label,click,cls)=>{const n=text('button',label,cls);n.type='button';n.onclick=click;return n};
  function gps(){try{const s=window.RK_API?.state();return s?.accurate&&C.validCoord(s.current?.lat,s.current?.lon)?s.current:null}catch{return null}}
  function moving(){const p=gps();return p&&Number.isFinite(p.speed)&&p.speed>2.8}
  function safeBrowse(){if(!moving())return true;showAlert('Park safely before browsing','Use parking and deals while stopped.','unknown',false);return false}
  function mapCenter(){
    try{
      const m=window.RK_GL_MAPS?.()[0];
      if(m&&!$('map3d')?.hidden&&!$('map3d')?.classList.contains('rk-loading')){const p=m.getCenter();if(C.validCoord(p.lat,p.lng))return {lat:p.lat,lon:p.lng}}
      const p=window.RK_LMAP?.getCenter();if(p&&C.validCoord(p.lat,p.lng))return {lat:p.lat,lon:p.lng};
    }catch{}
    return null;
  }
  function coords(from){return from==='map'?mapCenter():gps()}
  function statusFor(p){return C.availability(rows.get(p.id),now())}
  function distanceLabel(p){const c=gps()||center;if(!c)return '';const m=C.distance(c,p);return (m<1000?Math.round(m)+' m':(m/1000).toFixed(1)+' km')+' away (straight line)'}
  function feeLabel(p){return ({free:'Free of charge',paid:'Paid parking',conditional:'Price varies',unknown:'Price unknown'}[p.fee]||'Price unknown')+(p.community?' (reported)':'')}
  function ageLabel(at){if(!at)return '';const n=Math.max(0,Math.floor((now()-at)/60000));return n===0?'just now':n+' min ago'}
  function chipLabel(a){
    if(a.status==='conflict')return 'Conflicting reports';
    if(a.status==='unknown')return 'Availability unknown';
    if(a.source==='provider')return a.status==='full'?'Full · 0 spaces':a.spaces+' spaces free';
    return a.status==='full'?'Reported full':'Reported available';
  }
  function sourceLabel(a){
    if(a.status==='unknown')return 'No recent occupancy information';
    if(a.status==='conflict')return 'Drivers disagree · '+ageLabel(a.at);
    return (a.source==='provider'?(a.provider||'Parking operator'):'Community report · '+a.reports+' driver'+(a.reports===1?'':'s'))+' · '+ageLabel(a.at);
  }
  function setMode(next){
    mode=next;
    for(const m of ['radar','parking','deals'])$('noow-'+m)?.setAttribute('aria-pressed',String(next===m));
    updateMarkers(true);
  }
  function el(tag,cls){const n=document.createElement(tag);if(cls)n.className=cls;return n}
  function showAlert(title,body,state='unknown',withAlternative=false){
    if(!toast)return;
    toastText.replaceChildren(text('strong',title),text('small',body));
    toast.dataset.status=state;alternative.hidden=!withAlternative;toast.hidden=false;
    clearTimeout(alertTimer);alertTimer=setTimeout(()=>{toast.hidden=true},12000);
  }
  function notify(title,body){
    try{
      const N=window.Capacitor?.Plugins?.LocalNotifications;
      if(N?.schedule){N.schedule({notifications:[{id:++ntid,title,body}]}).catch(()=>{});return}
      if(typeof Notification!=='undefined'&&Notification.permission==='granted')new Notification(title,{body});
    }catch{}
  }
  function askNotifications(){
    try{
      const N=window.Capacitor?.Plugins?.LocalNotifications;
      if(N?.requestPermissions){Promise.resolve(N.requestPermissions()).catch(()=>{});return}
      if(typeof Notification!=='undefined'&&Notification.permission==='default')Notification.requestPermission().catch(()=>{});
    }catch{}
  }
  function checkWatchTransitions(){
    if(statusOnline!==true)return;
    let changed=false;
    for(const w of watches){
      const a=statusFor(w), prev=w.lastKnown||'unknown';
      // Do not re-notify an old state after an outage or expiry.
      if(!['full','available'].includes(a.status))continue;
      if(C.transition(prev,a.status)){
        w.lastKnown=a.status;changed=true;
        const label=a.status==='full'?'NooW Parking · Full':'NooW Parking · Space available';
        const body=w.name+' — '+chipLabel(a)+'. '+sourceLabel(a)+'.';
        showAlert(label,body,a.status,a.status==='full');
        notify(label,body);
      }
    }
    if(changed)save(STORE,watches);
  }
  async function requestJSON(url,options={},timeout=8000){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
    try{
      const response=await fetch(url,{...options,signal:controller.signal});
      if(!response.ok)throw Object.assign(Error('Service unavailable (HTTP '+response.status+')'),{status:response.status});
      try{return await response.json()}catch{throw Error('Invalid server response')}
    }finally{clearTimeout(timer)}
  }
  async function post(path,data,timeout=8000){
    return requestJSON(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store'},timeout);
  }
  async function poll(force=false){
    if(inFlight||(!force&&now()-pollAt<25000))return;
    if(!force&&document.visibilityState!=='visible'&&!watches.length)return;
    const ids=[...new Set([...watches.map(p=>p.id),...(mode==='parking'?parking.map(p=>p.id):[])])].slice(0,120);
    if(!ids.length)return;
    inFlight=true;pollAt=now();
    try{
      const out=await post('/noow-parking-status',{ids});
      if(!Array.isArray(out))throw Error('Status data unavailable');
      for(const id of ids)rows.delete(id);
      for(const r of out)if(ids.includes(r?.parking_id))rows.set(r.parking_id,r);
      statusOnline=true;checkWatchTransitions();
    }catch{
      // Existing reports naturally expire; stale cached reports are not presented as live.
      statusOnline=false;
    }finally{inFlight=false;render(false);updateMarkers()}
  }
  function watch(p){
    if(!safeBrowse())return;
    const existing=watches.find(w=>w.id===p.id);
    if(existing){watches=watches.filter(w=>w.id!==p.id);save(STORE,watches);render(true);return}
    if(watches.length>=MAX_WATCHES){showAlert('Watch limit','Remove a watched parking before adding another.');return}
    const a=statusFor(p);
    watches.push({...p,lastKnown:['full','available'].includes(a.status)?a.status:'unknown'});
    save(STORE,watches);askNotifications();
    if(a.status==='full')showAlert('Parking is already full',p.name+' — '+sourceLabel(a)+'. You will be notified when availability changes.','full',true);
    else showAlert('Parking watched','NooW will warn you when a fresh report changes to full or available.');
    render(true);void poll(true);
  }
  async function report(p,state){
    if(busy||!safeBrowse())return;
    const g=gps();
    if(!g||C.distance(g,p)>250){showAlert('GPS check required','Report only when you are stopped within 250 m of this parking.');return}
    busy=true;render(true);
    try{
      const ack=await post('/noow-parking-report',{id:p.id,status:state});
      if(!ack?.ok)throw Error(ack?.message||'Report was not accepted');
      showAlert('Parking report sent',p.name+' · '+(state==='full'?'Reported full':'Reported available'),state,state==='full');
      await poll(true);
    }catch(e){showAlert('Report not sent',String(e?.message||'Server unavailable').slice(0,180));}
    finally{busy=false;render(true)}
  }
  function route(p,watchAlso){
    if(!safeBrowse())return;
    if(watchAlso&&!watches.some(w=>w.id===p.id))watch(p);
    if(!window.RK_NEARBY_ROUTE){showAlert('Navigation unavailable','Try again when the map is ready.');return}
    if(dialog.open)dialog.close();
    window.RK_NEARBY_ROUTE({lat:p.lat,lon:p.lon,name:p.name||p.business});
  }
  function filteredParking(){
    const candidates=filter==='watched'?watches:parking;
    return candidates.filter(p=>filter==='watched'||C.matchFilter(p,statusFor(p),filter)).sort((a,b)=>{
      const c=gps()||center;
      return c?C.distance(c,a)-C.distance(c,b):0;
    });
  }
  function parkingCard(p){
    const a=statusFor(p),card=el('article','near-card'),top=el('div','near-card-head'),title=text('strong',p.name),chip=text('span',chipLabel(a),'near-chip '+a.status);
    top.style.cssText='display:flex;justify-content:space-between;gap:8px;align-items:start;flex-wrap:wrap';
    top.append(title,chip);card.append(top);
    const details=[p.community?'Community parking · unverified':'',feeLabel(p),distanceLabel(p),p.capacity===null?'':p.capacity+' total capacity',p.access==='restricted'?'Access restrictions may apply':p.access==='unknown'?'Access not verified':'',p.opening?'Hours: '+p.opening:'',p.maxstay?'Max stay: '+p.maxstay:''].filter(Boolean);
    card.append(text('div',details.join(' · '),'near-sub'),text('div',sourceLabel(a),'near-sub'));
    const controls=el('div','near-actions'),w=watches.some(r=>r.id===p.id);
    controls.append(btn(a.status==='full'?'Route anyway':'Route + watch',()=>route(p,true),'near-primary'),btn(w?'Watching ✓':'Watch',()=>watch(p)));
    const g=gps(),near=Boolean(g&&C.distance(g,p)<=250&&!moving());
    const f=btn('Report full',()=>void report(p,'full'),'near-danger'),v=btn('Report spaces',()=>void report(p,'available'),'near-success');
    f.disabled=v.disabled=busy||!near;
    controls.append(f,v);card.append(controls);
    if(!near)card.append(text('div','Reporting enabled when stopped near this parking.','near-sub'));
    return card;
  }
  function dealCard(p){
    const card=el('article','near-card');card.append(text('strong',p.title),text('div',p.business+' · '+distanceLabel(p),'near-sub'));
    if(p.offer)card.append(text('div',p.offer,'near-chip available'));
    if(p.description)card.append(text('div',p.description,'near-sub'));
    card.append(text('div','Valid until '+new Date(p.ends).toLocaleString(),'near-sub'));
    const controls=el('div','near-actions');controls.append(btn('Route',()=>route(p,false),'near-primary'));
    if(p.url)controls.append(btn('Website',()=>{try{window.open(p.url,'_blank','noopener,noreferrer')}catch{}}));
    card.append(controls);return card;
  }
  function render(force=false){
    if(!dialog?.open||editorKind)return;
    const isPark=panelMode==='parking',arr=isPark?filteredParking():deals.filter(p=>p.ends>now());
    const fingerprint=JSON.stringify([panelMode,filter,loading,statusOnline,parkingStatus,dealsStatus,busy,watches.map(p=>p.id),arr.map(p=>isPark?[p.id,chipLabel(statusFor(p)),sourceLabel(statusFor(p)),Boolean(gps()&&C.distance(gps(),p)<=250&&!moving())]:[p.id,p.ends])]);
    if(!force&&fingerprint===lastFingerprint)return;
    lastFingerprint=fingerprint;
    head.textContent=isPark?'Parking nearby':'Deals nearby';
    filters.hidden=!isPark;
    const nearbyBtn=btn('Near me',()=>void search('gps')),mapBtn=btn('Map area',()=>void search('map'));
    nearbyBtn.disabled=mapBtn.disabled=loading;
    tools.replaceChildren(btn(isPark?'＋ Report parking here':'＋ Add deal',()=>openEditor(isPark?'parking':'deals'),'near-primary'),nearbyBtn,mapBtn,
      btn('Show on map',()=>{setMode(panelMode);dialog.close()}),btn('Hide from map',()=>{setMode('radar');dialog.close()}));
    if(isPark){
      filters.replaceChildren(...[['all','All'],['free','Free of charge'],['available','Available now'],['both','Free + available'],['full','Full'],['watched','Watching ('+watches.length+')']].map(([id,label])=>{
        const b=btn(label,()=>{filter=id;render(true);updateMarkers(true)});b.setAttribute('aria-pressed',String(filter===id));return b;
      }));
      status.textContent=parkingStatus+(statusOnline===false?' · Live status temporarily unavailable.':'');
      note.textContent='Map locations and fee information: © OpenStreetMap contributors (ODbL). Availability comes from recent driver reports (15 min) or connected operators (5 min). Capacity is not an available-space count. Reports are unverified and spaces are never reserved.';
    }else{
      status.textContent=dealsStatus;
      note.textContent='Only published, currently valid offers from participating businesses are shown. Terms may apply.';
      filters.replaceChildren();
    }
    list.replaceChildren();
    if(!arr.length){
      const msg=loading?'Searching…':isPark?(filter==='watched'?'No parking watched yet.':filter==='available'||filter==='both'?'No parking with fresh available-space information in this area.':filter==='full'?'No fresh full-parking reports in this area.':filter==='free'?'No parking explicitly mapped as free in this area.':'No parking results in this area.'): 'No published deals in this area yet.';
      list.append(text('p',msg,'near-sub'));
    }
    for(const p of arr.slice(0,60))list.append(isPark?parkingCard(p):dealCard(p));
  }
  function markerClick(p){
    if(!safeBrowse())return;
    panelMode=C.ID.test(p.id)?'parking':'deals';
    if(!dialog.open)dialog.showModal();
    if(panelMode==='parking'&&!parking.some(x=>x.id===p.id)&&watches.some(x=>x.id===p.id))filter='watched';
    render(true);
    // Selected pin is promoted to the top of the sheet.
    const card=panelMode==='parking'?parkingCard(p):dealCard(p);
    list.prepend(card);
  }
  function clearMarkers(){
    try{parkMapLayer?.clearLayers();parkMapLayer?.remove()}catch{}
    parkMapLayer=null;
    for(const m of glMarkers){try{m.remove()}catch{}}
    glMarkers=[];glMap=null;markerKey='';
  }
  function updateMarkers(force=false){
    if(mode==='radar'){if(markerKey)clearMarkers();return}
    const m=window.RK_GL_MAPS?.()[0]||null,leaf=window.RK_LMAP;
    const arr=(mode==='parking'?filteredParking():deals.filter(p=>p.ends>now())).slice(0,60);
    const sig=JSON.stringify([mode,arr.map(p=>[p.id,mode==='parking'?statusFor(p).status:'deal'])]);
    if(!force&&sig===markerKey&&glMap===m)return;
    clearMarkers();markerKey=sig;glMap=m;
    if(leaf&&window.L)parkMapLayer=window.L.layerGroup().addTo(leaf);
    for(const p of arr){
      const pMode=mode==='parking',cls=pMode?'noow-parking-marker '+statusFor(p).status:'noow-deal-marker',label=pMode?'P':'%';
      if(parkMapLayer){
        try{
          const icon=window.L.divIcon({className:cls,html:label,iconSize:[30,30],iconAnchor:[15,15]});
          window.L.marker([p.lat,p.lon],{icon,title:p.name||p.business,keyboard:true,zIndexOffset:200}).on('click',()=>markerClick(p)).addTo(parkMapLayer);
        }catch{}
      }
      const Engine=m?.__noowEngine || window.maplibregl;
      if(m&&Engine){
        try{
          const element=btn(label,e=>{e?.stopPropagation?.();markerClick(p)},cls);
          element.setAttribute('aria-label',p.name||p.business);element.title=p.name||p.business;
          glMarkers.push(new Engine.Marker({element,anchor:'center'}).setLngLat([p.lon,p.lat]).addTo(m));
        }catch{}
      }
    }
  }
  async function osmLocations(lat,lon){
    const k=lat+','+lon,hit=cached?.[k];
    if(hit&&Array.isArray(hit.elements)&&now()-hit.at<30*60000)return {elements:hit.elements,cachedFallback:false};
    const query='[out:json][timeout:12];nwr["amenity"="parking"](around:4300,'+lat+','+lon+');out center 350;';
    if(now()<retryAt || (k===lastSearchKey&&now()-lastSearchAt<20000)){
      if(hit&&Array.isArray(hit.elements)&&now()-hit.at<7*86400000)return {elements:hit.elements,cachedFallback:true};
      throw Error('Wait before retrying the map search');
    }
    lastSearchKey=k;lastSearchAt=now();
    const endpoints=[window.RADAR_CONFIG?.parkingEndpoint||'https://overpass-api.de/api/interpreter','https://overpass.private.coffee/api/interpreter'];
    let throttled=false;
    for(const endpoint of [...new Set(endpoints)]){
      try{
        const u=new URL(endpoint);u.searchParams.set('data',query);
        const data=await requestJSON(u.toString(),{method:'GET',headers:{Accept:'application/json'}},14000);
        if(!Array.isArray(data?.elements))throw Error('Invalid map response');
        const elements=data.elements;
        cached={...(cached&&typeof cached==='object'?cached:{}),[k]:{at:now(),elements}};
        cached=Object.fromEntries(Object.entries(cached).sort((a,b)=>b[1].at-a[1].at).slice(0,8));save(CACHE,cached);
        return {elements,cachedFallback:false};
      }catch(e){if(e.status===429||e.status===503){throttled=true;break}}
    }
    if(throttled)retryAt=now()+60000;
    if(hit&&Array.isArray(hit.elements)&&now()-hit.at<7*86400000)return {elements:hit.elements,cachedFallback:true};
    throw Error('Mapped parking locations temporarily unavailable');
  }
  async function fetchCommunity(here){return C.normalizeCommunity(await post('/noow-community-parking',{lat:here.lat,lon:here.lon}),here,RADIUS)}
  async function search(from){
    if(loading||!safeBrowse())return;
    const here=coords(from);
    if(!here){const message='Location not ready. Enable precise location or use Map area.';if(panelMode==='parking')parkingStatus=message;else dealsStatus=message;render(true);return}
    center={lat:here.lat,lon:here.lon};
    loading=true;render(true);
    if(panelMode==='parking'){
      const ticket=++searchId;
      try{
        const lat=Math.round(center.lat*100)/100,lon=Math.round(center.lon*100)/100,here={...center};
        const communityTask=fetchCommunity(here).then(found=>{
          if(ticket===searchId&&panelMode==='parking'){
            parking=[...new Map([...parking.filter(p=>!p.community&&C.distance(here,p)<=RADIUS),...found].map(p=>[p.id,p])).values()];
            parkingStatus='Community parking loaded. Looking for mapped parking…';updateMarkers(true);render(true);void poll(true);
          }
          return found;
        });
        const [osm,community]=await Promise.allSettled([osmLocations(lat,lon),communityTask]);
        if(ticket!==searchId)return;
        const mapped=osm.status==='fulfilled'?C.normalizeParking(osm.value.elements,here,RADIUS):[];
        const reported=community.status==='fulfilled'?community.value:[];
        parking=[...new Map([...mapped,...reported].map(p=>[p.id,p])).values()];
        parkingStatus=parking.length+' parking locations within 3 km.'
          +(osm.status==='rejected'?' Mapped locations temporarily unavailable.':osm.value.cachedFallback?' Cached mapped locations.':'')
          +(community.status==='rejected'?' Community service unavailable.':'');
        if(filter==='watched')filter='all';if(panelMode==='parking')setMode('parking');void poll(true);
      }catch{parkingStatus='Parking search temporarily unavailable. Try Report parking here.';updateMarkers(true)}
      finally{loading=false;render(true)}
    }else{
      const ticket=++dealSearchId;
      try{
        const out=await post('/noow-deals',{lat:+center.lat.toFixed(3),lon:+center.lon.toFixed(3),radius:3000});
        if(ticket!==dealSearchId)return;
        deals=C.normalizeDeals(out,center);
        dealsStatus=deals.length+' published offers within 3 km.';
        if(panelMode==='deals')setMode('deals');
      }catch{deals=[];dealsStatus='Deals service is not connected yet or is temporarily unavailable.';updateMarkers(true)}
      finally{loading=false;render(true)}
    }
  }
  function editorField(form,label,kind,name,required=false,max=null,choices=null,initial=''){
    const l=text('label',label),field=el(kind);field.name=name;field.required=required;
    if(max)field.maxLength=max;
    if(choices)for(const [value,title] of choices){const opt=text('option',title);opt.value=value;field.append(opt)}
    field.value=initial;
    l.append(field);form.append(l);return field;
  }
  function closeEditor(){
    editorKind=null;editor.hidden=true;editor.replaceChildren();
    tools.hidden=status.hidden=list.hidden=note.hidden=false;
    filters.hidden=panelMode!=='parking';lastFingerprint='';render(true);
  }
  function openEditor(kind){
    if(!safeBrowse())return;
    editorKind=kind;head.textContent=kind==='parking'?'Report parking':'Add a deal';
    tools.hidden=filters.hidden=status.hidden=list.hidden=note.hidden=true;
    editor.hidden=false;editor.replaceChildren();
    const msg=text('p','','near-editor-message');msg.setAttribute('role','status');
    const say=(m,k='')=>{msg.textContent=m;msg.dataset.kind=k};
    const form=el('form','near-editor');editor.append(form);
    const isPark=kind==='parking';let location=null;
    if(isPark){
      form.append(text('p','Report a legal public parking place at your current location. Stop safely before reporting.','near-sub'));
      editorField(form,'Parking name (optional)','input','name',false,100,null,'');
      editorField(form,'Price','select','fee',true,null,[['free','Free of charge'],['paid','Paid'],['unknown','Price unknown']],'unknown');
      editorField(form,'Availability','select','status',true,null,[['available','Space available'],['full','Full']],'available');
    }else{
      form.append(text('p','Submit an offer for review. It appears publicly only after the owner approves it.','near-sub'));
      editorField(form,'Business name','input','business',true,100);
      editorField(form,'Offer title','input','title',true,100);
      editorField(form,'Discount or price (optional)','input','offer',false,80);
      editorField(form,'Description / terms','textarea','description',false,500);
      const website=editorField(form,'HTTPS website (optional)','input','website',false,500);website.type='url';
      editorField(form,'Valid for','select','days',true,null,[['1','1 day'],['3','3 days'],['7','7 days'],['14','14 days'],['30','30 days']],'7');
      const locLabel=text('p','Select the location of the business.','near-sub');
      const useLocation=(p,source)=>{if(!p){locLabel.textContent='Location unavailable. Try Map area.';return}location={lat:p.lat,lon:p.lon};locLabel.textContent=source+': '+p.lat.toFixed(5)+', '+p.lon.toFixed(5)};
      const locationTools=el('div','near-tools');
      locationTools.append(btn('Use GPS',()=>useLocation(gps(),'GPS location')),btn('Use map center',()=>useLocation(mapCenter(),'Map center')));
      form.append(locLabel,locationTools);
    }
    const confirm=el('label','near-check'),check=el('input');check.type='checkbox';check.required=true;check.name='confirm';
    confirm.append(check,text('span',isPark?'I am stopped and this is legal public parking.':'I confirm this is a genuine current offer and the location is correct.'));
    const buttons=el('div','near-actions'),submit=text('button',isPark?'Send parking report':'Submit for review','near-primary');submit.type='submit';
    buttons.append(btn('Back',closeEditor),submit);form.append(confirm,msg,buttons);
    form.addEventListener('submit',async ev=>{
      ev.preventDefault();if(busy||!safeBrowse()||!form.reportValidity())return;
      const data=Object.fromEntries(new FormData(form));const here=isPark?gps():location;
      if(!here){say(isPark?'Accurate GPS is required. Enable precise location.':'Select the business location first.','error');return}
      if(isPark&&moving()){say('Stop safely before reporting.','error');return}
      const site=(data.website||'').trim();
      if(!isPark&&site){try{if(new URL(site).protocol!=='https:')throw Error()}catch{say('Website must start with https://','error');return}}
      const payload=isPark?{lat:here.lat,lon:here.lon,name:(data.name||'').trim()||'Community parking',fee:data.fee,status:data.status}:
        {lat:here.lat,lon:here.lon,business:data.business.trim(),title:data.title.trim(),description:data.description.trim(),offer:data.offer.trim(),website:site,days:Number(data.days)};
      busy=true;submit.disabled=true;say('Sending…');
      try{
        const ack=await post(isPark?'/noow-report-parking-here':'/noow-submit-deal',payload);
        if(!ack?.ok||(isPark&&!C.ID.test(ack.parking_id||'')))throw Error(ack?.message||'The report was not accepted.');
        say(isPark?'Parking reported. Availability expires after 15 minutes.':'Offer submitted. Awaiting administrator approval.','success');
        submit.hidden=true;
        if(isPark){
          // Immediately load the saved community pin and its fresh status, even if the OSM endpoint is down.
          try{const fresh=await fetchCommunity(here);parking=[...new Map([...parking,...fresh].map(p=>[p.id,p])).values()];if(panelMode==='parking')setMode('parking');const freshStatus=await post('/noow-parking-status',{ids:[ack.parking_id]});for(const r of Array.isArray(freshStatus)?freshStatus:[])if(r.parking_id===ack.parking_id)rows.set(r.parking_id,r);updateMarkers(true);await poll(true)}catch{}
        }
      }catch(e){say('Not sent. '+String(e?.message||'Please try again.'),'error');submit.disabled=false}
      finally{busy=false}
    });
  }
  function open(which,initialFilter){
    if(!safeBrowse())return;
    if(editorKind)closeEditor();
    panelMode=which;
    if(which==='parking'&&initialFilter)filter=initialFilter;
    setMode(which);
    if(!dialog.open)dialog.showModal();
    render(true);
    if(which==='parking'&&parking.length===0&&filter!=='watched'&&!loading)void search(gps()?'gps':'map');
    else if(which==='deals'&&!deals.length&&!loading)void search(gps()?'gps':'map');
    else if(which==='parking')void poll();
  }
  function init(){
    if(!$('noow-parking')||!$('noow-deals')||$('noow-nearby'))return;
    dialog=el('dialog');dialog.id='noow-nearby';dialog.setAttribute('aria-labelledby','noow-nearby-title');
    const heading=el('div','near-head');head=text('h2','Parking nearby');head.id='noow-nearby-title';
    const close=btn('×',()=>{if(editorKind)closeEditor();else dialog.close()},'near-close');close.setAttribute('aria-label','Close');heading.append(head,close);
    tools=el('div','near-tools');filters=el('div','near-filters');status=text('p','','near-status');status.setAttribute('role','status');list=el('div','near-list');note=text('p','','near-note');
    editor=el('div','near-editor');editor.hidden=true;dialog.append(heading,tools,filters,status,list,note,editor);document.body.append(dialog);
    dialog.addEventListener('close',()=>{if(editorKind)closeEditor()});
    toast=el('div');toast.id='noow-near-alert';toast.hidden=true;toast.setAttribute('role','status');
    toastText=el('div');const actions=el('div','near-alert-actions');
    alternative=btn('Alternatives',()=>{toast.hidden=true;if(safeBrowse()){open('parking','available');if(!loading)void search(gps()?'gps':'map')}});closeToast=btn('×',()=>{toast.hidden=true});closeToast.setAttribute('aria-label','Dismiss');
    actions.append(alternative,closeToast);toast.append(toastText,actions);document.body.append(toast);
    $('noow-parking').onclick=()=>open('parking');
    $('noow-deals').onclick=()=>open('deals');
    // Only polling of opted-in watches or an open parking mode. No continuous global discovery.
    setInterval(()=>{if((dialog.open&&panelMode==='parking')||mode==='parking'||watches.length)void poll();if(dialog.open){if(moving())dialog.close();else render(false)}updateMarkers()},30000);
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){void poll(true);updateMarkers(true)}});
    // Marker rendering survives the renderer being recreated by the existing map fallback.
    setInterval(()=>{if(mode!=='radar')updateMarkers()},1500);
    if(watches.length)void poll(true);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
