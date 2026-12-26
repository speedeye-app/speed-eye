"""Idempotently install early native recovery in the generated Capacitor iOS app."""
import json, re, sys
from pathlib import Path
root=Path(sys.argv[1])
delegate=root/"AppDelegate.swift"
config=root/"capacitor.config.json"
source=delegate.read_text()
hook="NoowAudioPlugin.bootstrap()"
if hook not in source:
    pattern=r"\bfunc\s+application\s*\([^{}]*?\bdidFinishLaunchingWithOptions\b[^{}]*?\)\s*->\s*Bool\s*\{"
    matches=list(re.finditer(pattern,source,re.S))
    if len(matches)!=1:
        raise SystemExit("Expected one AppDelegate didFinishLaunchingWithOptions; merge bootstrap manually")
    end=matches[0].end()
    source=source[:end]+"\n        "+hook+" // One native watcher, including location relaunch.\n"+source[end:]
    delegate.write_text(source)
assert delegate.read_text().count(hook)==1
c=json.loads(config.read_text())
# Register exactly one shared instance from NoowAudioViewController. A second
# auto-instantiated plugin would otherwise produce duplicate CLLocationManager/alerts.
items=c.get("packageClassList",[])
c["packageClassList"]=[n for n in items if n.rsplit(".",1)[-1]!="NoowAudioPlugin"]
config.write_text(json.dumps(c,indent=2)+"\n")
print("Native recovery bootstrap installed; duplicate NoowAudioPlugin auto-registration removed.")
