"""Set and verify the initial storyboard controller without fragile string matching."""
import sys
from pathlib import Path
import xml.etree.ElementTree as ET

def install(path, controller):
    allowed = {"CAPBridgeViewController", "NoowAudioViewController", "MainViewController"}
    if controller not in allowed - {"CAPBridgeViewController"}:
        raise SystemExit("Invalid NooW controller")
    tree = ET.parse(path)
    root = tree.getroot()
    initial = root.get("initialViewController")
    controllers = [node for node in root.iter("viewController") if node.get("id") == initial]
    if not initial or len(controllers) != 1:
        raise SystemExit("Cannot identify exactly one initial iOS bridge controller")
    node = controllers[0]
    if node.get("customClass") not in allowed:
        raise SystemExit("Unexpected initial controller: " + str(node.get("customClass")))
    node.set("customClass", controller)
    node.set("customModule", "App")
    node.set("customModuleProvider", "target")
    tree.write(path, encoding="utf-8", xml_declaration=True)
    result = ET.parse(path).getroot()
    active = [n for n in result.iter("viewController") if n.get("id") == initial]
    assert len(active) == 1 and active[0].get("customClass") == controller
    assert active[0].get("customModule") == "App"
    print("Initial native bridge controller:", controller)

if __name__ == "__main__":
    install(Path(sys.argv[1]), sys.argv[2])
