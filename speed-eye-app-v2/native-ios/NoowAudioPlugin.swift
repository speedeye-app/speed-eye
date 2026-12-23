import Foundation
import AVFoundation
import AudioToolbox
import CoreLocation
import UIKit
import UserNotifications
import Capacitor

// Uses the system-selected media output (CarPlay, Bluetooth A2DP, or phone).
// v208: also a native "watcher". While the screen is off or NooW is in the background, iOS can pause the web page,
// so the phone itself checks the cameras / reports / speed limits that the page sent, and speaks the alerts.
struct NoowPoint { let id: String; let lat: Double; let lon: Double; let fixed: Bool; let limit: Int; let say: String; let title: String; let expires: Double?; let heading: Double?; let local: Bool }
struct NoowWay { let limit: Int; let pts: [CLLocationCoordinate2D] }

@objc(NoowAudioPlugin)
public class NoowAudioPlugin: CAPPlugin, CAPBridgedPlugin, AVAudioPlayerDelegate, AVSpeechSynthesizerDelegate, CLLocationManagerDelegate {
    public let identifier = "NoowAudioPlugin"
    public let jsName = "NoowAudio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "playAlert", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopAlert", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getCarState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keepScreen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "rememberCar", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "notifyVisual", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setAlertData", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "markAlerted", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lockTest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCallRoute", returnType: CAPPluginReturnPromise)
    ]
    private let session = AVAudioSession.sharedInstance()
    private let speech = AVSpeechSynthesizer()
    private var player: AVAudioPlayer?
    private var utterance: AVSpeechUtterance?
    private var pendingText = ""
    private var busy = false
    private var activeSession = false
    private var timeout: DispatchWorkItem?
    private var confirmedCar = false
    // "phone line" mode: alerts go to the car through the hands-free (call) channel, for cars where
    // another phone plays the music over Bluetooth. Needs the microphone permission (nothing is recorded).
    private var callRoute = false
    private var callRouted = false
    private let carKey = "noow.confirmedAudioRoute"
    private var reportKey = ""
    private var reportBusy = false
    private var lastReportRequest = Date.distantPast
    private var lastReportSuccess = Date.distantPast
    private var blockedIds = Set<String>()
    private var watcherGeneration = 0
    private let reportURL = URL(string: "https://ajkrpwnvceemlnsltsbo.supabase.co/rest/v1/rpc/rk_get_reports_near")!
    private var storedCar: String? { UserDefaults.standard.string(forKey: carKey) }
    private func bluetoothPort() -> AVAudioSessionPortDescription? {
        return session.currentRoute.outputs.first { [.bluetoothA2DP, .bluetoothHFP, .bluetoothLE].contains($0.portType) }
    }
    private func carConnected() -> Bool {
        if session.currentRoute.outputs.contains(where: { $0.portType == .carAudio }) { return true }
        guard let stored = storedCar else { return false }
        return session.currentRoute.outputs.contains(where: { $0.uid == stored })
    }
    @objc public func rememberCar(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if call.getBool("clear") == true {
                UserDefaults.standard.removeObject(forKey: self.carKey)
                self.confirmedCar = false
                call.resolve(["ok": true])
                return
            }
            if self.output() == "car" { self.confirmedCar = true; call.resolve(["ok": true]); return }
            guard let port = self.bluetoothPort() else { call.resolve(["ok": false, "reason": "connect_bluetooth_first"]); return }
            UserDefaults.standard.set(port.uid, forKey: self.carKey)
            self.confirmedCar = true
            call.resolve(["ok": true, "name": port.portName])
        }
    }
    @objc public func keepScreen(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = call.getBool("enabled") ?? false
            call.resolve(["ok": true])
        }
    }

    // native watcher
    private var lm: CLLocationManager?
    private var points: [NoowPoint] = []
    private var ways: [NoowWay] = []
    private var waysAt = Date.distantPast
    private var alerted: [String: Int] = [:]
    private var watchOn = false
    private var soundMode = "voice"
    private var speedOn = true
    private var alertMeters: Double = 3000
    private var overSince: Date?
    private var lastOver = Date.distantPast
    private var lastWatchAlert = Date.distantPast
    private let stages: [Double] = [3000, 2000, 1500, 1000, 500, 300, 100]
    private var lastTest = ""

    public override func load() {
        speech.delegate = self
        // Configure a normal media route for older web versions, without activating
        // or ducking anyone's music until an actual alert is played.
        try? session.setCategory(.playback, mode: .voicePrompt, options: [.mixWithOthers])
        NotificationCenter.default.addObserver(self, selector: #selector(interrupted(_:)),
            name: AVAudioSession.interruptionNotification, object: session)
    }
    deinit { NotificationCenter.default.removeObserver(self) }

    private func output() -> String {
        let ports = session.currentRoute.outputs.map { $0.portType }
        if ports.contains(.carAudio) { return "car" }
        if ports.contains(.bluetoothA2DP) || ports.contains(.bluetoothHFP) || ports.contains(.bluetoothLE) { return "bluetooth" }
        if ports.contains(.builtInSpeaker) || ports.contains(.builtInReceiver) { return "phone" }
        if ports.contains(.headphones) { return "headphones" }
        return "system"
    }
    @objc public func setCallRoute(_ call: CAPPluginCall) {
        let on = call.getBool("enabled") ?? false
        if !on { DispatchQueue.main.async { self.callRoute = false; call.resolve(["ok": true, "enabled": false]) }; return }
        session.requestRecordPermission { granted in
            DispatchQueue.main.async {
                self.callRoute = granted
                call.resolve(["ok": granted, "enabled": granted, "reason": granted ? "" : "microphone_denied"])
            }
        }
    }
    private func handsFreePort() -> AVAudioSessionPortDescription? {
        return session.availableInputs?.first(where: { $0.portType == .bluetoothHFP })
    }
    @objc public func getStatus(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var d: [String: Any] = ["available": true, "busy": self.busy, "route": self.output(), "watch": true, "watchVersion": 234, "liveReportsAt": self.lastReportSuccess.timeIntervalSince1970, "watching": self.watchOn, "points": self.points.count, "ways": self.ways.count, "lastTest": self.lastTest,
                "location": Int(CLLocationManager.authorizationStatus().rawValue), "bg": self.lm?.allowsBackgroundLocationUpdates ?? false]
            let hands: Bool = self.handsFreePort() != nil
            d["callRoute"] = self.callRoute
            d["handsFree"] = hands
            call.resolve(d)
        }
    }
    @objc public func getCarState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let connected = self.carConnected()
            if connected { self.confirmedCar = true }
            // Generic Bluetooth may be headphones, so never infer a car from A2DP alone.
            call.resolve(["known": self.confirmedCar || self.storedCar != nil, "connected": connected])
        }
    }

    // Plays the alarm sound, then (optionally) speaks the text. Must run on the main thread.
    private func startAlert(fixed: Bool, count: Int, text: String) -> [String: Any] {
        if busy { return ["ok": false, "busy": true] }
        let filename = fixed ? "alarm-fixed" : "alarm"
        guard let url = Bundle.main.url(forResource: filename, withExtension: "wav", subdirectory: "public/assets") else {
            return ["ok": false, "reason": "audio_asset_missing"]
        }
        do {
            let p = try AVAudioPlayer(contentsOf: url)
            callRouted = false
            if callRoute && session.recordPermission == .granted {
                // open the car's phone line: the car switches to it like for a call, also when another phone plays the music
                try session.setCategory(.playAndRecord, mode: .default, options: [.allowBluetooth, .duckOthers])
                try session.setActive(true)
                if let hfp = handsFreePort() { try? session.setPreferredInput(hfp); callRouted = true }
            }
            if !callRouted {
                try session.setCategory(.playback, mode: .voicePrompt,
                    options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
                try session.setActive(true)
            }
            activeSession = true
            busy = true
            pendingText = String(text.prefix(160))
            player = p
            p.delegate = self
            p.numberOfLoops = max(1, min(5, count)) - 1
            p.volume = 1
            p.prepareToPlay()
            // the car needs about a second to open the phone line; start the sound after it
            guard (callRouted ? p.play(atTime: p.deviceCurrentTime + 1.3) : p.play()) else {
                finish(); return ["ok": false, "reason": "playback_failed"]
            }
            let deadline = DispatchWorkItem { [weak self] in self?.finish() }
            timeout = deadline
            DispatchQueue.main.asyncAfter(deadline: .now() + 18, execute: deadline)
            return ["ok": true, "route": callRouted ? "car-phone-line" : output()]
        } catch {
            finish()
            return ["ok": false, "reason": "audio_session_unavailable"]
        }
    }
    @objc public func playAlert(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let r = self.startAlert(fixed: call.getBool("fixed") ?? false, count: call.getInt("count") ?? 1, text: call.getString("text") ?? "")
            call.resolve(r)
        }
    }
    public func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        DispatchQueue.main.async {
            guard self.player === player, self.busy else { return }
            self.player = nil
            if flag && !self.pendingText.isEmpty {
                let u = AVSpeechUtterance(string: self.pendingText)
                u.voice = AVSpeechSynthesisVoice(language: "en-US")
                self.utterance = u
                self.pendingText = ""
                self.speech.speak(u)
            } else { self.finish() }
        }
    }
    public func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        DispatchQueue.main.async { if self.player === player { self.finish() } }
    }
    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        DispatchQueue.main.async { if self.utterance === utterance { self.finish() } }
    }
    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        DispatchQueue.main.async { if self.utterance === utterance { self.finish() } }
    }
    private func postNotification(id: String, title: String, body: String) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = nil
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: nil)) { _ in }
    }
    @objc public func notifyVisual(_ call: CAPPluginCall) {
        let center = UNUserNotificationCenter.current()
        let content = UNMutableNotificationContent()
        content.title = call.getString("title") ?? "NooW"
        content.body = call.getString("body") ?? "Radar ahead"
        content.sound = nil
        let id = "noow-visual-" + String(call.getInt("id") ?? 0)
        center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil)) { error in
            call.resolve(["ok": error == nil])
        }
    }
    @objc public func stopAlert(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.finish(); call.resolve(["ok": true]) }
    }
    @objc private func interrupted(_ notification: Notification) {
        if (notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue {
            DispatchQueue.main.async { if self.busy { self.finish() } }
        }
    }
    private func finish() {
        let wasBusy = busy
        busy = false
        timeout?.cancel(); timeout = nil
        player?.delegate = nil; player?.stop(); player = nil
        utterance = nil; pendingText = ""
        if speech.isSpeaking { speech.stopSpeaking(at: .immediate) }
        if callRouted { try? session.setPreferredInput(nil); callRouted = false }
        if activeSession {
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            activeSession = false
        }
        try? session.setCategory(.playback, mode: .voicePrompt, options: [.mixWithOthers])
        if wasBusy { notifyListeners("alertEnded", data: ["route": output()]) }
    }

    // ---------------- native watcher ----------------
    private func num(_ v: Any?) -> Double? {
        if let d = v as? Double { return d }
        if let n = v as? NSNumber { return n.doubleValue }
        if let i = v as? Int { return Double(i) }
        return nil
    }
    @objc public func setAlertData(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? true
        let sound = call.getString("sound") ?? "voice"
        let speed = call.getBool("speedAlert") ?? true
        let meters = num(call.options["alertM"]) ?? 3000
        let suppliedKey = call.getString("reportKey") ?? ""
        let blocked = Set((call.options["blockedIds"] as? [String]) ?? [])
        var pts: [NoowPoint] = []
        if let raw = call.options["points"] as? [Any] {
            for case let o as [String: Any] in raw {
                guard let lat = num(o["lat"]), let lon = num(o["lon"]), lat.isFinite, lon.isFinite, abs(lat) <= 90, abs(lon) <= 180 else { continue }
                let id = (o["id"] as? String) ?? String(format: "%.5f:%.5f", lat, lon)
                let fixed = (o["fixed"] as? Bool) ?? false
                let expires = num(o["expires"])
                if !fixed && (expires == nil || expires! <= Date().timeIntervalSince1970 * 1000) { continue }
                let rawLimit = num(o["limit"]) ?? 0
                let limit = rawLimit.isFinite && rawLimit >= 0 && rawLimit <= 200 ? Int(rawLimit) : 0
                pts.append(NoowPoint(id: id, lat: lat, lon: lon, fixed: fixed,
                    limit: limit, say: (o["say"] as? String) ?? "", title: (o["title"] as? String) ?? "Speed camera",
                    expires: expires, heading: num(o["heading"]), local: (o["local"] as? Bool) ?? false))
            }
        }
        var ws: [NoowWay] = []
        if let raw = call.options["ways"] as? [Any] {
            for case let o as [String: Any] in raw {
                guard let lim = num(o["l"]), lim.isFinite, lim > 0, lim <= 200, let arr = o["p"] as? [Any] else { continue }
                var c: [CLLocationCoordinate2D] = []
                for case let q as [Any] in arr where q.count >= 2 {
                    if let la = num(q[0]), let lo = num(q[1]) { c.append(CLLocationCoordinate2D(latitude: la, longitude: lo)) }
                }
                if c.count >= 2 { ws.append(NoowWay(limit: Int(lim), pts: c)) }
            }
        }
        DispatchQueue.main.async {
            self.points = pts
            self.blockedIds = blocked
            self.reportKey = self.isPublicKey(suppliedKey) ? suppliedKey : ""
            self.ways = ws
            self.waysAt = Date()
            let ids = Set(pts.map { $0.id })
            self.alerted = self.alerted.filter { ids.contains($0.key) }
            self.soundMode = sound
            self.speedOn = speed
            self.alertMeters = meters
            if enabled { self.startWatch() } else { self.stopWatch() }
            call.resolve(["ok": true, "points": pts.count, "ways": self.ways.count, "watching": self.watchOn])
        }
    }
    // test from Settings: lock the phone, 15 s later the phone itself speaks (camera, then speed)
    @objc public func lockTest(_ call: CAPPluginCall) {
        let delay = Double(call.getInt("seconds") ?? 15)
        DispatchQueue.main.async {
            self.lastTest = "started, waiting \(Int(delay)) s"
            var bg: UIBackgroundTaskIdentifier = .invalid
            bg = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(bg); bg = .invalid }
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                let off = UIApplication.shared.applicationState != .active
                self.postNotification(id: "noow-locktest", title: "NooW test · Fixed camera", body: "Limit 50 · " + (off ? "screen was off ✓" : "screen was on"))
                let r = self.startAlert(fixed: true, count: 1, text: "Test. Fixed camera ahead, limit 50.")
                let played: Bool = (r["ok"] as? Bool) ?? false
                let route: String = (r["route"] as? String) ?? "?"
                var reason: String = (r["reason"] as? String) ?? "?"
                if (r["busy"] as? Bool) == true { reason = "busy" }
                let screen: String = off ? "off" : "on"
                let sound: String = played ? ("sound played on " + route) : ("sound failed: " + reason)
                let watcher: String = self.watchOn ? "on" : "off"
                self.lastTest = "screen " + screen + " · " + sound + " · watcher " + watcher
                DispatchQueue.main.asyncAfter(deadline: .now() + 8) {
                    _ = self.startAlert(fixed: false, count: 1, text: "Test. Slow down. Speed limit 50.")
                    DispatchQueue.main.asyncAfter(deadline: .now() + 8) { if bg != .invalid { UIApplication.shared.endBackgroundTask(bg); bg = .invalid } }
                }
            }
            call.resolve(["ok": true])
        }
    }
    @objc public func markAlerted(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        let stage = call.getInt("stage") ?? 1
        DispatchQueue.main.async {
            if !id.isEmpty { self.alerted[id] = max(self.alerted[id] ?? 0, stage) }
            call.resolve(["ok": true])
        }
    }
    private func startWatch() {
        if watchOn { return }
        let m = lm ?? CLLocationManager()
        lm = m
        m.delegate = self
        m.desiredAccuracy = kCLLocationAccuracyBestForNavigation
        m.distanceFilter = 10
        m.activityType = .automotiveNavigation
        m.pausesLocationUpdatesAutomatically = false
        let modes = Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String] ?? []
        if modes.contains("location") {
            m.allowsBackgroundLocationUpdates = true
            m.showsBackgroundLocationIndicator = true
        }
        m.startUpdatingLocation()
        watchOn = true
    }
    private func stopWatch() {
        lm?.stopUpdatingLocation()
        watchOn = false
        watcherGeneration += 1
        reportBusy = false
        points.removeAll()
        ways.removeAll()
        alerted.removeAll()
        overSince = nil
    }
    // Only a public Supabase key is accepted; never a service-role/secret key.
    private func isPublicKey(_ key: String) -> Bool {
        if key.hasPrefix("sb_publishable_") { return true }
        let parts = key.split(separator: ".")
        guard parts.count == 3 else { return false }
        var payload = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while payload.count % 4 != 0 { payload.append("=") }
        guard let data = Data(base64Encoded: payload), let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
        return obj["role"] as? String == "anon"
    }
    private func refreshCommunity(_ loc: CLLocation) {
        guard watchOn, !reportKey.isEmpty, !reportBusy, Date().timeIntervalSince(lastReportRequest) >= 30 else { return }
        lastReportRequest = Date()
        reportBusy = true
        let generation = watcherGeneration
        var req = URLRequest(url: reportURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12)
        req.httpMethod = "POST"
        req.setValue(reportKey, forHTTPHeaderField: "apikey")
        if reportKey.hasPrefix("eyJ") { req.setValue("Bearer " + reportKey, forHTTPHeaderField: "Authorization") }
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let lat = (loc.coordinate.latitude * 1000).rounded() / 1000
        let lon = (loc.coordinate.longitude * 1000).rounded() / 1000
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["p_lat": lat, "p_lon": lon, "p_km": 60])
        URLSession.shared.dataTask(with: req) { [weak self] data, response, _ in
            DispatchQueue.main.async {
                guard let self = self, self.watcherGeneration == generation else { return }
                self.reportBusy = false
                guard self.watchOn, UIApplication.shared.applicationState != .active,
                    let res = response as? HTTPURLResponse else { return }
                if res.statusCode == 423 { self.stopWatch(); return }
                guard res.statusCode == 200,
                    let data = data, data.count < 4_000_000, let obj = try? JSONSerialization.jsonObject(with: data) else { return }
                if let wrapped = obj as? [String: Any], (wrapped["status"] as? Int) == 423 { self.stopWatch(); return }
                let rows = (obj as? [[String: Any]]) ?? ((obj as? [String: Any])?["body"] as? [[String: Any]])
                guard let rows = rows else { return }
                let now = Date().timeIntervalSince1970 * 1000
                var fresh: [NoowPoint] = []
                for row in rows.prefix(2000) {
                    guard let id = row["id"] as? String, !self.blockedIds.contains(id),
                        let la = self.num(row["lat"]), let lo = self.num(row["lon"]), abs(la) <= 90, abs(lo) <= 180,
                        let expires = self.num(row["expires"]), expires > now else { continue }
                    let k = row["kind"] as? String ?? "radar"
                    let titles = ["radar":"Reported speed camera", "suspect":"Possible hazard", "police":"Possible police check", "crash":"Crash", "closure":"Road closed", "hazard":"Road hazard"]
                    guard let title = titles[k] else { continue }
                    fresh.append(NoowPoint(id: id, lat: la, lon: lo, fixed: false, limit: 0, say: "Caution, " + title.lowercased() + " ahead",
                        title: title, expires: expires, heading: self.num(row["heading"]), local: false))
                }
                self.points = self.points.filter { $0.fixed || $0.local } + fresh
                self.lastReportSuccess = Date()
            }
        }.resume()
    }
    private func bearing(_ a: CLLocationCoordinate2D, _ b: CLLocationCoordinate2D) -> Double {
        let la1 = a.latitude * .pi / 180, la2 = b.latitude * .pi / 180, dl = (b.longitude - a.longitude) * .pi / 180
        let y = sin(dl) * cos(la2), x = cos(la1) * sin(la2) - sin(la1) * cos(la2) * cos(dl)
        return (atan2(y, x) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360)
    }
    private func angle(_ a: Double, _ b: Double) -> Double {
        let d = abs((a - b).truncatingRemainder(dividingBy: 360))
        return d > 180 ? 360 - d : d
    }
    private func limitHere(_ loc: CLLocation) -> Int? {
        let k = cos(loc.coordinate.latitude * .pi / 180) * 111195.0, K = 111195.0
        var best: (Double, Int)? = nil
        for w in ways {
            for j in 1..<w.pts.count {
                let a = w.pts[j - 1], b = w.pts[j]
                let ax = (a.longitude - loc.coordinate.longitude) * k, ay = (a.latitude - loc.coordinate.latitude) * K
                let bx = (b.longitude - loc.coordinate.longitude) * k, by = (b.latitude - loc.coordinate.latitude) * K
                let dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy
                if len <= 0 { continue }
                let t = max(0, min(1, -(ax * dx + ay * dy) / len))
                let x = ax + t * dx, y = ay + t * dy, d = (x * x + y * y).squareRoot()
                if d <= 25 && (best == nil || d < best!.0) { best = (d, w.limit) }
            }
        }
        return best?.1
    }
    private func threshold(_ limit: Int) -> Double {
        let t: [Int: Int] = [40: 60, 50: 70, 60: 80, 80: 100, 100: 130, 120: 140, 130: 150]
        return Double(t[limit] ?? (limit + 20))
    }
    private func say(_ text: String, fixed: Bool, count: Int, title: String, body: String, key: String) {
        postNotification(id: "noow-watch-" + key, title: title, body: body)
        if soundMode == "off" { return }
        if soundMode == "vibrate" { AudioServicesPlaySystemSound(kSystemSoundID_Vibrate); return }
        _ = startAlert(fixed: fixed, count: count, text: soundMode == "voice" ? text : "")
    }
    public func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard watchOn, let loc = locations.last, loc.horizontalAccuracy >= 0, loc.horizontalAccuracy <= 65,
            abs(loc.timestamp.timeIntervalSinceNow) <= 30 else { return }
        // the page does the alerts while it is on the screen
        if UIApplication.shared.applicationState == .active { return }
        let here = loc.coordinate
        let moving = loc.speed > 3 && loc.course >= 0
        let now = Date().timeIntervalSince1970 * 1000
        if moving { refreshCommunity(loc) }
        points.removeAll { !$0.fixed && ($0.expires ?? 0) <= now }
        // cameras and reports
        var next: (NoowPoint, Double, Int)? = nil
        for p in points {
            let d = loc.distance(from: CLLocation(latitude: p.lat, longitude: p.lon))
            if d > alertMeters + 1500 { alerted.removeValue(forKey: p.id); continue }
            if d > alertMeters { continue }
            if moving, let heading = p.heading, heading >= 0, heading < 360, angle(loc.course, heading) >= 135 { continue }
            if moving && d > 40 && angle(loc.course, bearing(here, CLLocationCoordinate2D(latitude: p.lat, longitude: p.lon))) > (p.fixed ? 65 : 85) { continue }
            let stage = max(1, stages.filter { d <= $0 && $0 <= max(alertMeters, 100) }.count)
            if stage <= (alerted[p.id] ?? 0) { continue }
            if next == nil || d < next!.1 { next = (p, d, stage) }
        }
        if let n = next, !busy {
            let p = n.0, d = n.1, stage = n.2
            alerted[p.id] = stage
            let m = Int(d.rounded())
            let dist = m >= 1000 ? String(format: "%.1f km", d / 1000) : "\(m) m"
            let limitText = p.fixed && p.limit > 0 ? ", limit \(p.limit)" : ""
            say((p.say.isEmpty ? (p.fixed ? "Speed camera ahead" : "Caution, police reported ahead") : p.say) + limitText,
                fixed: p.fixed, count: d <= 300 ? 3 : 1, title: "NooW · " + p.title, body: dist + " away" + (p.fixed && p.limit > 0 ? " · limit \(p.limit)" : ""), key: p.id)
            lastWatchAlert = Date()
            return
        }
        // speed limit
        guard speedOn, Date().timeIntervalSince(waysAt) < 300, loc.speed > 0, let limit = limitHere(loc) else { overSince = nil; return }
        let kmh = loc.speed * 3.6
        if kmh >= threshold(limit) {
            if overSince == nil { overSince = Date() }
            if Date().timeIntervalSince(overSince!) > 2.5 && Date().timeIntervalSince(lastOver) > 45 && !busy {
                lastOver = Date()
                say("Slow down. Speed limit \(limit)", fixed: false, count: 1, title: "NooW · Speed limit \(limit)", body: "Slow down", key: "speed")
            }
        } else { overSince = nil }
    }
    public func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
}

// Kept in the mandatory app target, even if the optional Live Activity build falls back.
class NoowAudioViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(NoowAudioPlugin())
    }
}
