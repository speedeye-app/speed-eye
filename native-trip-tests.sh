#!/bin/bash
# Run on a Mac with Swift. Extracts the exact production state machine, not a substitute.
set -euo pipefail
ROOT="${1:?usage: bash native-trip-tests.sh /path/to/merged-tree}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
python3 - "$ROOT/native-ios/NoowAudioPlugin.swift" "$TMP/trip.swift" <<'PY'
import sys
from pathlib import Path
s=Path(sys.argv[1]).read_text()
a=s.index('private final class NoowNativeTrip {')
b=s.index('@objc(NoowAudioPlugin)',a)
Path(sys.argv[2]).write_text('import Foundation\n'+s[a:b])
PY
cat >> "$TMP/trip.swift" <<'SWIFT'
func time(_ n: Double) -> Date { Date(timeIntervalSince1970:n) }
func verify(_ condition: Bool,_ message: String) { if !condition { fatalError(message) } }
func cycle() {
    let t = NoowNativeTrip()
    t.noteCar(true,at:time(0))
    t.sample(kmh:19,at:time(1)); t.sample(kmh:19,at:time(2))
    verify(!t.active,"starts below 20")
    t.sample(kmh:20,at:time(3)); verify(t.active,"does not start at 20")
    t.sample(kmh:0,at:time(4));t.advance(time(600));verify(t.active,"stops during connected traffic queue")
    t.sample(kmh:0,at:time(601));t.noteCar(false,at:time(602))
    t.sample(kmh:5,at:time(650));t.advance(time(781.99));verify(t.active,"early stop")
    t.advance(time(782));verify(!t.active,"does not stop at three minutes with walking")
    t.noteCar(true,at:time(900));verify(!t.active,"starts from Bluetooth alone")
    t.sample(kmh:19,at:time(901));t.sample(kmh:20,at:time(902));verify(t.active,"not rearmed")
}
func runAll() {
cycle()
let t = NoowNativeTrip()
t.noteCar(true,at:time(0));t.sample(kmh:20,at:time(1));t.sample(kmh:60,at:time(2))
t.noteCar(false,at:time(3));t.advance(time(400));verify(t.active,"stopped at moving disconnect")
t.sample(kmh:50,at:time(401));t.sample(kmh:0,at:time(402));t.advance(time(581));verify(t.active,"stopped early after moving disconnect")
t.noteCar(true,at:time(581.5));t.advance(time(1000));verify(t.active,"reconnected car must cancel stop")
let u=NoowNativeTrip()
u.sample(kmh:20,at:time(1));u.sample(kmh:20,at:time(40));verify(!u.active,"GPS gap falsely activated")
u.sample(kmh:20,at:time(41));verify(u.active,"second fresh fix did not start")
u.sample(kmh:0,at:time(42));u.manualNavigation=true;u.advance(time(1000));verify(u.active,"manual navigation ended")
let unknown=NoowNativeTrip()
unknown.sample(kmh:20,at:time(1));unknown.sample(kmh:20,at:time(2));unknown.sample(kmh:0,at:time(3))
unknown.advance(time(182.99));verify(unknown.active,"unknown car stopped early")
unknown.advance(time(183));verify(!unknown.active,"unknown car fallback exceeds three minutes")
for _ in 0..<10000 { cycle() }
print("PASS native trip state machine: 10,000 cycles and edge cases")
}
runAll()
SWIFT
swift "$TMP/trip.swift"
