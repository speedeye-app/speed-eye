/* NooW vehicle detection, screen-awake setting, trip lifecycle and native car bridge. */
(function(){
  'use strict';
  const core=window.NoowTripCore.create();
  let nativeCar=null,busy=false,lock=null,lockPending=false,screenWanted=false,lastNative=null,configured='';
  const settings=()=>window.RK_SET?.()||{autoDrive:true,autoStop:true,autoCar:true,keepScreen:true,autoVideo:true,lockscreen:true};
  const C=window.Capacitor,plugin=()=>C?.Plugins?.NoowMobility || (C?.getPlatform?.()==='ios'?C?.Plugins?.LiveActivity:null);
  const visible=()=>document.visibilityState==='visible';
  const navigating=()=>document.body?.classList.contains('is-navigating');
  const drive=()=>document.body?.classList.contains('drive-on');
  const stationary=()=>{const s=core.state();return s.lastSpeed!==null&&s.lastSpeed<1.5&&s.fixAt!==null&&Date.now()-s.fixAt<30000;};
  function native(method,data={}){
    const audio=C?.Plugins?.NoowAudio;
    const p=(window.RK_SMART_AUDIO?.available() && (method==='getCarState' || (method==='setCarAutomation' && C?.getPlatform?.()==='android'))) ? audio : plugin();
    try {if(p?.[method])return Promise.resolve(p[method](data)).catch(()=>null)}catch{}
    return Promise.resolve(null);
  }
  function updateAwake(){
    const s=core.state(),want=Boolean(settings().keepScreen&&visible()&&(!s.parked||settings().autoStop===false||navigating())&&document.getElementById('map'));
    screenWanted=want;
    if(lastNative!==want){lastNative=want;void native('keepScreen',{enabled:want});}
    if(!want){if(lock){lock.release().catch(()=>{});lock=null;}return;}
    if(!lock&&!lockPending&&navigator.wakeLock?.request){
      lockPending=true;navigator.wakeLock.request('screen').then(l=>{
        if(!screenWanted){l.release().catch(()=>{});return}
        lock=l;l.addEventListener?.('release',()=>{if(lock===l)lock=null});
      }).catch(()=>{}).finally(()=>{lockPending=false});
    }
  }
  function display(auto){
    if(!auto||!settings().autoDrive||core.state().manual||!visible())return;
    if(!drive())window.RK_SET_DRIVE?.(true);
  }
  function finish(){
    window.RK_SET_DRIVE?.(false);
    window.RK_LA_END?.();
    window.RK_DRIVES?.endTrip?.();
    if(!visible()&&!navigating()&&core.state().car===false)window.RK_NATIVE_IDLE?.();
    updateAwake();
  }
  function act(action){if(action==='start'){window.RK_NATIVE_RESUME?.();display(true)}else if(action==='stop'||action==='idle')finish();updateAwake()}
  function fix(pos){
    const p=pos?.coords;
    if(!p)return;
    act(core.sample(p.speed,p.accuracy,Date.now(),true));
    if(settings().autoStop&&!navigating())act(core.tick(Date.now()));
    if(core.state().active)display(true);
    updateAwake();
  }
  function tick(){
    if(settings().autoStop&&!navigating())act(core.tick(Date.now()));
    updateAwake();
  }
  function noteCar(connected){
    if(connected!==true&&connected!==false)return;
    core.carState(connected,Date.now());
    if(connected){if(settings().autoCar)window.RK_NATIVE_RESUME?.();updateAwake();}
  }
  async function carPoll(){
    if(busy)return;busy=true;
    try {
      const p=await native('getCarState');
      if(p?.known===true){
        nativeCar=p;
        if(p.connected!==core.state().car)noteCar(p.connected);
      }
    }finally{busy=false}
  }
  function applySettings(){
    const set=settings(),key=JSON.stringify([set.autoCar,set.carAddress||'']);
    if(configured!==key){
      configured=key;void native('setCarAutomation',{enabled:set.autoCar,address:set.carAddress||''});
    }
    if(!set.autoDrive&&drive())window.RK_SET_DRIVE?.(false);
    if(!set.lockscreen)window.RK_LA_END?.();
    updateAwake();void carPoll();
  }
  async function chooseCar(){
    window.RK_MAP_BANNER?.('NooW uses the system audio output automatically. No separate car pairing is required.');
  }
  function onVisible(){
    lastNative=null;
    if(visible()){window.RK_NATIVE_RESUME?.();void carPoll();if(core.state().active)display(true);}
    updateAwake();
  }
  window.RK_MOBILITY={
    fix,tick,state:core.state,manualExit:()=>{if(stationary()&&!navigating()){core.stopManually();finish()}else core.suppress()},applySettings,chooseCar,noteCar,
    overlay:()=>native('openOverlaySettings'),
    canSuspend:()=>Boolean(settings().autoStop&&!navigating()&&core.state().parked&&core.state().car===false),
    canRenderVideo:()=>Boolean(visible()&&!navigating()&&!core.state().active&&stationary()),
    keepAwake:updateAwake,
    resume:()=>{window.RK_NATIVE_RESUME?.();updateAwake();void carPoll()}
  };
  document.addEventListener('visibilitychange',onVisible);
  document.addEventListener('DOMContentLoaded',()=>{applySettings();setInterval(tick,5000);setInterval(carPoll,7000)});
})();
