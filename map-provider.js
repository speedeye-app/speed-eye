/* OpenFreeMap / MapLibre primary map. */
(function(root){
 const isOverlaySource=id=>/^(?:rk-|radar-3d-)/i.test(String(id||''));
 root.NoowMapProvider={state:'openfreemap',variant:'vector',reason:'',ready:Promise.resolve('openfreemap'),engine:()=>root.maplibregl,options:()=>({style:root.RK_STYLE(),attributionControl:false}),layer:d=>d,isOverlaySource,isAccessError:()=>false,retryClassic:()=>false,disable:()=>{},isBasemapTile:e=>!!(e?.sourceId&&!isOverlaySource(e.sourceId)&&e.sourceDataType==='content'&&e.coord&&!['errored','unloaded','loading'].includes(e.tile?.state)),isBasemapError:e=>!isOverlaySource(e?.sourceId)&&!!(e?.sourceId||/tiles|\.pbf|openfreemap/i.test(String(e?.error?.url||''))),probe:async()=>{try{const r=await fetch('https://tiles.openfreemap.org/planet');return 'OpenFreeMap HTTP '+r.status}catch{return 'OpenFreeMap connection failed'}}};
})(window);
