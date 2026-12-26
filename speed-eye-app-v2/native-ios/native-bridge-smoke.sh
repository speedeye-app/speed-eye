#!/bin/bash
# CI: real release-configuration iOS simulator app, not a JavaScript mock.
# Local test page in a disposable build only; no requests to production or paid APIs.
set -euo pipefail
ROOT="${1:?source root}"
test -s "$ROOT/native-ios/NoowAudioPlugin.swift"
: "${RUNNER_TEMP:?}"
rm -f "$RUNNER_TEMP/bridge-smoke-result.json" "$RUNNER_TEMP/bridge-smoke-runtime.log"
TMP=$(mktemp -d)
UDID=""
BUNDLE=""
cleanup() {
  if [ -n "$UDID" ] && [ -n "$BUNDLE" ]; then
    xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
    xcrun simctl uninstall "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP"
}
trap cleanup EXIT
echo "NooW v276: selecting an iPhone simulator for mandatory native bridge test"
xcrun simctl list devices available -j > "$TMP/devices.json"
UDID=$(python3 - "$TMP/devices.json" <<'PY'
import json,re,sys
devices=json.load(open(sys.argv[1]))["devices"]
candidates=[]
for runtime,entries in devices.items():
    if "iOS-" not in runtime: continue
    version=tuple(map(int,re.findall(r'\d+',runtime.rsplit('iOS-',1)[-1])))
    for entry in entries:
        if entry.get("isAvailable") and entry.get("name","").startswith("iPhone"):
            candidates.append((entry.get("state")=="Booted",version,entry["udid"]))
if not candidates:
    raise SystemExit("No iPhone simulator runtime found. Install an iOS simulator runtime before uploading.")
print(max(candidates)[2])
PY
)
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b
(
  cd ios/App
  SRC=(-project App.xcodeproj)
  [ ! -d App.xcworkspace ] || SRC=(-workspace App.xcworkspace)
  xcodebuild "${SRC[@]}" -scheme App -configuration Release -sdk iphonesimulator \
    -destination "id=$UDID" -derivedDataPath "$TMP/derived" \
    CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO build
) 2>&1 | tee "$RUNNER_TEMP/bridge-smoke-build.log"
APP="$TMP/derived/Build/Products/Release-iphonesimulator/App.app"
test -d "$APP" || { echo "error: No simulator App.app produced"; exit 1; }
BUNDLE=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Info.plist")
# Test the actual compiled app and storyboard, but load a tiny local page.
# This edits ONLY the temporary simulator product, never the archive or source.
python3 - "$APP" <<'PY'
import json,sys
from pathlib import Path
app=Path(sys.argv[1])
p=app/"capacitor.config.json"
c=json.loads(p.read_text())
assert not any(x.rsplit(".",1)[-1]=="NoowAudioPlugin" for x in c.get("packageClassList",[])), "Double native registration"
c.get("server",{}).pop("url",None)
c.get("server",{}).pop("appStartPath",None)
c.pop("appStartPath",None)
p.write_text(json.dumps(c))
(app/"public").mkdir(exist_ok=True)
(app/"public/index.html").write_text("""<!doctype html><meta charset="utf-8"><title>NooW bridge smoke</title>
<body>Checking native bridge
<script>
(async function(){
  if(document.readyState==='loading') await new Promise(r=>document.addEventListener('DOMContentLoaded',r,{once:true}));
  const deadline=Date.now()+30000;
  const bounded=(promise)=>Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('Swift response timed out')),10000))]);
  while(Date.now()<deadline){
    const C=window.Capacitor;
    const h=C?.PluginHeaders?.find?.(p=>p.name==='NoowAudio');
    if(h && typeof C.nativePromise==='function'){
      const names=h.methods.map(m=>m.name);
      if(!['getStatus','playAlert','reportClick','speedObservation','setAlertData','getCarState','setCallRoute'].every(m=>names.includes(m)))throw Error('Missing plugin methods');
      const s=await bounded(C.nativePromise('NoowAudio','getStatus',{}));
      if(s.available!==true || s.bridgeRegistered!==true || s.watchVersion!==276 || s.callRoute!==false)throw Error('Invalid native response');
      await bounded(C.nativePromise('NoowAudio','getStatus',{bridgeSmokeAck:true,watchVersion:s.watchVersion}));
      document.body.textContent='NooW bridge verified';
      return;
    }
    await new Promise(r=>setTimeout(r,200));
  }
  throw Error('NoowAudio header missing');
})().catch(e=>{document.body.textContent=String(e);console.error(e)});
</script></body>""")
PY
# macOS may require an ad-hoc signature after replacing local test resources.
codesign --force --deep --sign - "$APP"
# CI simulator only; ensure no stale receipt can satisfy the test.
xcrun simctl uninstall "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
xcrun simctl install "$UDID" "$APP"
xcrun simctl launch "$UDID" "$BUNDLE" --noow-bridge-smoke
DATA=$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data)
REPORT="$DATA/Documents/noow-bridge-smoke.json"
for i in $(seq 1 60); do
  if [ -s "$REPORT" ]; then
    python3 - "$REPORT" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
assert d=={"watchVersion":276,"bridgeRegistered":True,"callRoute":False,"roundTrip":True},d
print("PASS: NooW native v276 header, Swift response, JavaScript round trip and call-route disabled.")
PY
    cp "$REPORT" "$RUNNER_TEMP/bridge-smoke-result.json"
    exit 0
  fi
  sleep 1
done
echo "error: NoowAudio failed native bridge round trip. TestFlight upload blocked."
xcrun simctl spawn "$UDID" log show --last 3m --predicate 'process == "App"' > "$RUNNER_TEMP/bridge-smoke-runtime.log" 2>/dev/null || true
echo "Native smoke milestones:"
grep -F "NooW v276 smoke:" "$RUNNER_TEMP/bridge-smoke-runtime.log" || echo "No custom controller/plugin milestones recorded"
exit 1
