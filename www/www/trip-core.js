/* A trip is detected from reliable moving fixes, not inferred from a single GPS spike.
   A connected car prevents timeout at a red light or in traffic. */
(function(root){
  'use strict';
  const IDLE_MS=180000;
  function create(){
    let active=false,parked=false,car=null,lastCarOff=null,stillSince=null,fixAt=null,fast=0,manual=false,lastSpeed=null;
    function carState(value,at){
      if(value!==true&&value!==false)return;
      if(value!==car){
        car=value;
        if(value){lastCarOff=null;stillSince=null;parked=false;}
        else lastCarOff=at;
      }
    }
    function sample(speed,accuracy,at,enabled=true){
      if(!Number.isFinite(speed)||speed<0||!Number.isFinite(accuracy)||accuracy>65)return null;
      fixAt=at;lastSpeed=speed;
      if(speed>=1.5){stillSince=null;}
      else if(stillSince===null)stillSince=at;
      if(speed>=20/3.6&&enabled){
        fast++;
        if(fast>=2&&!active){active=true;parked=false;manual=false;return 'start';}
      }else fast=0;
      return null;
    }
    function tick(at,enabled=true){
      if(!enabled)return null;
      if(car===true)return null;
      // Disconnect is a stronger signal, but a moving vehicle must never be stopped.
      const stationary=stillSince!==null&&lastSpeed<1.5;
      const base=lastCarOff!==null?Math.max(lastCarOff,stillSince??lastCarOff):stillSince;
      if(base===null||at-base<IDLE_MS)return null;
      if(!stationary)return null;
      if(car===null&&(!stationary||fixAt===null||at-fixAt>30000))return null;
      if(!active&&parked)return null;
      const was=active;active=false;parked=true;fast=0;manual=false;
      return was?'stop':'idle';
    }
    function suppress(){manual=true;}
    function stopManually(){active=false;parked=true;manual=true;fast=0;}
    function reset(){active=false;parked=false;manual=false;fast=0;stillSince=null;}
    return {sample,tick,carState,suppress,stopManually,reset,state:()=>({active,parked,car,manual,lastSpeed,fixAt,stillSince,lastCarOff})};
  }
  root.NoowTripCore={create,IDLE_MS};
})(typeof window!=='undefined'?window:globalThis);
