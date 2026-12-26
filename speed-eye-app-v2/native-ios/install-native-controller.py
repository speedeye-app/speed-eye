"""Install the active NooW controller for modern Capacitor scenes and legacy storyboards.

Capacitor 8.5+ normally creates the root view controller in SceneDelegate.swift.
Changing only Main.storyboard leaves that programmatic controller unchanged.
"""
import plistlib
import re
import sys
from pathlib import Path
import xml.etree.ElementTree as ET

ALLOWED = {"CAPBridgeViewController", "NoowAudioViewController", "MainViewController"}
ROOT_ASSIGNMENT = re.compile(
    r"(?m)^([ \t]*(?:self\.)?window[?!]?\s*\.\s*rootViewController\s*=\s*)"
    r"(CAPBridgeViewController|NoowAudioViewController|MainViewController)"
    r"(\s*\(\s*\))(?=\s*(?:$|//))"
)

def install(path, controller):
    if controller not in ALLOWED - {"CAPBridgeViewController"}:
        raise SystemExit("Invalid NooW controller")
    app = path.parent.parent
    # Validate every required source before writing either. Modern scenes must
    # use the same subclass as the legacy storyboard, including Live Activity.
    scene = app / "SceneDelegate.swift"
    scene_source = None
    if scene.is_file():
        original = scene.read_text()
        matches = list(ROOT_ASSIGNMENT.finditer(original))
        if len(matches) == 1:
            scene_source = ROOT_ASSIGNMENT.sub(
                lambda m: m.group(1) + controller + m.group(3), original, count=1
            )
            verified = list(ROOT_ASSIGNMENT.finditer(scene_source))
            if len(verified) != 1 or verified[0].group(2) != controller:
                raise SystemExit("SceneDelegate root controller verification failed")
        else:
            raise SystemExit(
                "Unexpected SceneDelegate.swift: expected exactly one known "
                "programmatic window.rootViewController assignment. "
                "Cannot guarantee NoowAudio registration; review generated template."
            )
    else:
        # Legacy apps may rely on Main.storyboard. Do not silently accept a
        # modern scene manifest pointing at an absent SceneDelegate.swift.
        plist = app / "Info.plist"
        if plist.is_file():
            data = plistlib.loads(plist.read_bytes())
            roles = data.get("UIApplicationSceneManifest", {}).get("UISceneConfigurations", {})
            phone = roles.get("UIWindowSceneSessionRoleApplication", [])
            if any(str(x.get("UISceneDelegateClassName", "")).split(".")[-1] == "SceneDelegate" and
                   not x.get("UISceneStoryboardFile") for x in phone):
                raise SystemExit("Modern SceneDelegate configured but source is missing")

    tree = ET.parse(path)
    root = tree.getroot()
    initial = root.get("initialViewController")
    controllers = [node for node in root.iter("viewController") if node.get("id") == initial]
    if not initial or len(controllers) != 1:
        raise SystemExit("Cannot identify exactly one initial iOS bridge controller")
    node = controllers[0]
    if node.get("customClass") not in ALLOWED:
        raise SystemExit("Unexpected initial controller: " + str(node.get("customClass")))
    node.set("customClass", controller)
    node.set("customModule", "App")
    node.set("customModuleProvider", "target")
    tree.write(path, encoding="utf-8", xml_declaration=True)
    result = ET.parse(path).getroot()
    active = [n for n in result.iter("viewController") if n.get("id") == initial]
    assert len(active) == 1 and active[0].get("customClass") == controller
    assert active[0].get("customModule") == "App"
    if scene_source is not None:
        scene.write_text(scene_source)
        assert ROOT_ASSIGNMENT.search(scene.read_text()).group(2) == controller
        print("NooW v276: ACTIVE SceneDelegate root controller:", controller)
    else:
        print("NooW v276: legacy storyboard controller:", controller)
    print("Initial native bridge storyboard controller:", controller)

if __name__ == "__main__":
    install(Path(sys.argv[1]), sys.argv[2])
