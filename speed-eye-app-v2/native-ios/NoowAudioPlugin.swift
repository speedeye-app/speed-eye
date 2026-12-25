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
struct NoowPoint { let id: String; let lat: Double; let lon: Double; let fixed: Bool; let limit: Int; let say: String; let title: String; let expires: Double?; let heading: Double?; let local: Bool; let kind: String }
struct NoowWay { let limit: Int; let pts: [CLLocationCoordinate2D]; let one: Bool; let rev: Bool }

@objc(NoowAudioPlugin)
public class NoowAudioPlugin: CAPPlugin, CAPBridgedPlugin, AVAudioPlayerDelegate, AVSpeechSynthesizerDelegate, CLLocationManagerDelegate {
    public let identifier = "NoowAudioPlugin"
    public let jsName = "NoowAudio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "playAlert", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reportClick", returnType: CAPPluginReturnPromise),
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
    private var callRoute = UserDefaults.standard.bool(forKey: "noow.callRoute")
    private var callRouted = false
    private var speakerOverride = false
    private var alertToken = UUID()
    private var pendingStart: (([String: Any]) -> Void)?
    private var pendingFinish: ((Bool) -> Void)?
    private var reportSoundID: SystemSoundID = 0
    private var lastAlertRoute = "not tested"
    private var lastAlertResult = "not tested"
    private var lastAttempt = "not tested"
    private let carNameKey = "noow.confirmedAudioName"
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
        let name = UserDefaults.standard.string(forKey: carNameKey)
        return (session.currentRoute.outputs + session.currentRoute.inputs).contains(where: { $0.uid == stored || (name != nil && $0.portName == name!) })
    }
    @objc public func rememberCar(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if call.getBool("clear") == true {
                UserDefaults.standard.removeObject(forKey: self.carKey)
                UserDefaults.standard.removeObject(forKey: self.carNameKey)
                self.confirmedCar = false
                call.resolve(["ok": true])
                return
            }
            if self.output() == "car" { self.confirmedCar = true; call.resolve(["ok": true]); return }
            guard let port = self.bluetoothPort() ?? self.handsFreePort() else { call.resolve(["ok": false, "reason": "connect_bluetooth_first"]); return }
            UserDefaults.standard.set(port.uid, forKey: self.carKey)
            UserDefaults.standard.set(port.portName, forKey: self.carNameKey)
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
    // Same five distance bands in web and native, even with a shorter user radius.
    // A single claim ledger survives foreground/background swaps, temporary cache loss and stopWatch.
    private let roadStages: [Double] = [2000, 1000, 500, 300, 100]
    private var roadAlerted: [String: (stage: Int, at: Date)] = [:]
    private var roadPrunedAt = Date.distantPast
    private func cappedRoad(_ p: NoowPoint) -> Bool {
        return p.fixed || p.kind == "radar" || p.kind == "police" || (p.kind == "suspect" && !p.local)
    }
    private func roadStageSeen(_ id: String) -> Int {
        if let entry = roadAlerted[id] {
            if Date().timeIntervalSince(entry.at) < 3600 { return entry.stage }
            roadAlerted.removeValue(forKey: id)
        }
        return 0
    }
    private func claimRoadStage(_ id: String, _ stage: Int) -> Bool {
        guard !id.isEmpty, id.count <= 256, (1...5).contains(stage), stage > roadStageSeen(id) else { return false }
        let now = Date()
        roadAlerted[id] = (stage, now)
        if now.timeIntervalSince(roadPrunedAt) > 60 { roadPrunedAt = now; roadAlerted = roadAlerted.filter { now.timeIntervalSince($0.value.at) < 3600 } }
        return true
    }
    private var lastTest = ""

    public override func load() {
        speech.delegate = self
        speech.usesApplicationAudioSession = true
        // Configure a normal media route for older web versions, without activating
        // or ducking anyone's music until an actual alert is played.
        try? session.setCategory(.playback, mode: .voicePrompt, options: [.mixWithOthers])
        NotificationCenter.default.addObserver(self, selector: #selector(interrupted(_:)),
            name: AVAudioSession.interruptionNotification, object: session)
        NotificationCenter.default.addObserver(self, selector: #selector(routeChanged(_:)), name: AVAudioSession.routeChangeNotification, object: session)
    }
    deinit {
        NotificationCenter.default.removeObserver(self)
        if reportSoundID != 0 { AudioServicesDisposeSystemSoundID(reportSoundID) }
    }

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
        let request = call.getBool("requestPermission") ?? true
        let update: (Bool) -> Void = { granted in
            DispatchQueue.main.async {
                self.callRoute = granted
                UserDefaults.standard.set(granted, forKey: "noow.callRoute")
                call.resolve(["ok": granted || !on, "enabled": granted, "reason": granted || !on ? "" : "microphone_denied"])
            }
        }
        if !on { update(false); return }
        if session.recordPermission == .granted { update(true); return }
        if session.recordPermission == .denied || !request { update(false); return }
        session.requestRecordPermission(update)
    }
    private func handsFreePort() -> AVAudioSessionPortDescription? {
        let ports = (session.availableInputs ?? []).filter { $0.portType == .bluetoothHFP }
        let name = UserDefaults.standard.string(forKey: carNameKey)
        if let match = ports.first(where: { $0.uid == storedCar || (name != nil && $0.portName == name!) }) { return match }
        // v248: a remembered car (e.g. BMW) must never block the car you are in now (e.g. Audi)
        return ports.first
    }
    @objc public func getStatus(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var d: [String: Any] = ["available": true, "busy": self.busy, "route": self.output(), "watch": true, "watchVersion": 257, "liveReportsAt": self.lastReportSuccess.timeIntervalSince1970, "watching": self.watchOn, "points": self.points.count, "ways": self.ways.count, "lastTest": self.lastTest,
                "location": Int(CLLocationManager.authorizationStatus().rawValue), "bg": self.lm?.allowsBackgroundLocationUpdates ?? false]
            let hands: Bool = self.handsFreePort() != nil
            d["callRoute"] = self.callRoute
            d["handsFree"] = hands
            d["lastAlertRoute"] = self.lastAlertRoute
            d["lastAlertResult"] = self.lastAlertResult
            d["lastAttempt"] = self.lastAttempt
            d["mic"] = self.micState()
            d["outputs"] = self.session.currentRoute.outputs.map { $0.portType.rawValue }.joined(separator: ",")
            d["trafficAt"] = self.lastTrafficSuccess.timeIntervalSince1970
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

    // Route negotiation is asynchronous. iOS can switch A2DP/HFP after setPreferredInput returns.
    // No recording or fake phone calls. Use the selected HFP line only after verifying the active output.
    private func startAlert(fixed: Bool, count: Int, text: String,
                            completion: @escaping ([String: Any]) -> Void,
                            finished: ((Bool) -> Void)? = nil) {
        guard !busy else { completion(["ok": false, "busy": true]); return }
        let filename = fixed ? "alarm-fixed" : "alarm"
        guard let url = Bundle.main.url(forResource: filename, withExtension: "wav", subdirectory: "public/assets") else {
            completion(["ok": false, "reason": "audio_asset_missing"]); return
        }
        do {
            let p = try AVAudioPlayer(contentsOf: url)
            busy = true
            alertToken = UUID()
            let token = alertToken
            pendingStart = completion
            pendingFinish = finished
            pendingText = String(text.prefix(160))
            player = p
            p.delegate = self
            p.numberOfLoops = max(1, min(5, count)) - 1
            p.volume = 1
            callRouted = false
            speakerOverride = false
            let deadline = DispatchWorkItem { [weak self] in self?.finish(success: false, reason: "audio_timeout") }
            timeout = deadline
            DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: deadline)
            // v248: in a Bluetooth car the phone line (HFP) is the only channel the car always plays,
            // also when it is on FM/DAB radio. Used automatically when Bluetooth is connected (not CarPlay).
            lastAttempt = "bt:" + (bluetoothPort() != nil ? "yes" : "no") + " mic:" + micState() + " callRoute:" + (callRoute ? "on" : "off")
            if (callRoute || bluetoothPort() != nil) && session.recordPermission == .granted && output() != "car" {
                do {
                    try session.setCategory(.playAndRecord, mode: .default, options: [.allowBluetooth, .allowBluetoothA2DP, .duckOthers])
                    try session.setActive(true)
                    activeSession = true
                    if let hfp = handsFreePort() {
                        try session.setPreferredInput(hfp)
                        lastAttempt += " hfp:found"
                        waitForHandsFree(token: token, port: hfp, attempts: 20)
                        return
                    }
                    lastAttempt += " hfp:none"
                } catch {
                    lastAttempt += " hfp:error(" + String((error as NSError).code) + ")"
                }
                // phone line not available: normal Bluetooth / phone sound, never silence
                fallbackMedia(token: token)
                return
            }
            try session.setCategory(.playback, mode: .voicePrompt, options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
            try session.setActive(true)
            activeSession = true
            beginSound(token: token, route: output())
        } catch {
            if busy { finish(success: false, reason: "audio_session_unavailable") }
            else { completion(["ok": false, "reason": "audio_session_unavailable"]) }
        }
    }
    private func waitForHandsFree(token: UUID, port: AVAudioSessionPortDescription, attempts: Int) {
        guard busy, alertToken == token else { return }
        let routed = session.currentRoute.outputs.contains { $0.portType == .bluetoothHFP && ($0.uid == port.uid || $0.portName == port.portName) }
        if routed {
            callRouted = true
            // Wait briefly for the head unit to open the phone audio channel, then confirm again.
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
                guard let self = self, self.busy, self.alertToken == token else { return }
                if self.session.currentRoute.outputs.contains(where: { $0.portType == .bluetoothHFP && ($0.uid == port.uid || $0.portName == port.portName) }) {
                    self.lastAttempt += " line:open"
                    self.beginSound(token: token, route: "car-phone-line")
                } else { self.lastAttempt += " line:closed"; self.fallbackMedia(token: token) }
            }
        } else if attempts > 0 {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in self?.waitForHandsFree(token: token, port: port, attempts: attempts - 1) }
        } else { lastAttempt += " line:timeout"; fallbackMedia(token: token) }
    }
    // v248: the normal media route (car Bluetooth audio, CarPlay or phone). Phone speaker only if even this fails.
    private func fallbackMedia(token: UUID) {
        guard busy, alertToken == token else { return }
        do {
            try? session.setPreferredInput(nil)
            try session.setCategory(.playback, mode: .voicePrompt, options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
            try session.setActive(true)
            activeSession = true
            callRouted = false
            lastAttempt += " media:" + output()
            beginSound(token: token, route: output())
        } catch {
            lastAttempt += " media:error(" + String((error as NSError).code) + ")"
            fallbackSpeaker(token: token)
        }
    }
    private func micState() -> String {
        switch session.recordPermission {
        case .granted: return "granted"
        case .denied: return "denied"
        default: return "not asked"
        }
    }
    private func fallbackSpeaker(token: UUID) {
        guard busy, alertToken == token else { return }
        do {
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .duckOthers])
            try session.setActive(true)
            activeSession = true
            try session.setPreferredInput(nil)
            try session.overrideOutputAudioPort(.speaker)
            speakerOverride = true
            callRouted = false
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
                guard let self = self, self.busy, self.alertToken == token else { return }
                guard self.session.currentRoute.outputs.contains(where: { $0.portType == .builtInSpeaker }) else {
                    self.finish(success: false, reason: "no_verified_audio_route"); return
                }
                self.beginSound(token: token, route: "phone-speaker-fallback")
            }
        } catch { finish(success: false, reason: "audio_focus_unavailable") }
    }
    private func beginSound(token: UUID, route: String) {
        guard busy, alertToken == token, let p = player else { return }
        p.prepareToPlay()
        guard p.play() else { finish(success: false, reason: "playback_failed"); return }
        lastAlertRoute = route
        lastAlertResult = "started"
        let callback = pendingStart
        pendingStart = nil
        callback?(["ok": true, "route": route, "routeVerified": route == "car-phone-line" || route == "phone-speaker-fallback" || route == "car", "fallback": route == "phone-speaker-fallback"])
    }
    // Local acknowledgement, NOT a road alarm. No AVAudioSession changes or HFP negotiation.
    @objc public func reportClick(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let feedback = UIImpactFeedbackGenerator(style: .light)
            feedback.impactOccurred()
            guard call.getBool("sound") != false, !self.busy else {
                call.resolve(["ok": true, "sound": false]); return
            }
            if self.reportSoundID == 0 {
                guard let url = Bundle.main.url(forResource: "report-click", withExtension: "wav", subdirectory: "public/assets") else {
                    call.resolve(["ok": false, "reason": "report_click_asset_missing"]); return
                }
                var sid: SystemSoundID = 0
                guard AudioServicesCreateSystemSoundID(url as CFURL, &sid) == 0 else {
                    call.resolve(["ok": false, "reason": "report_click_unavailable"]); return
                }
                self.reportSoundID = sid
            }
            AudioServicesPlaySystemSound(self.reportSoundID)
            call.resolve(["ok": true, "sound": true])
        }
    }
    @objc public func playAlert(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let id = call.getString("roadAlertId") ?? ""
            let stage = call.getInt("roadAlertStage") ?? 0
            let capped = !id.isEmpty && (1...5).contains(stage)
            if capped {
                if self.busy { call.resolve(["ok": false, "busy": true]); return }
                if !self.claimRoadStage(id, stage) {
                    call.resolve(["ok": true, "skipped": true, "route": "already-alerted"]); return
                }
            }
            self.startAlert(fixed: call.getBool("fixed") ?? false, count: capped ? 1 : (call.getInt("count") ?? 1), text: call.getString("text") ?? "", completion: { call.resolve($0) })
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
            } else { self.finish(success: flag, reason: flag ? "completed" : "playback_failed") }
        }
    }
    public func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        DispatchQueue.main.async { if self.player === player { self.finish(success: false, reason: "decode_error") } }
    }
    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        DispatchQueue.main.async { if self.utterance === utterance { self.finish(success: true) } }
    }
    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        DispatchQueue.main.async { if self.utterance === utterance { self.finish(success: false, reason: "speech_cancelled") } }
    }
    private func postNotification(id: String, title: String, body: String, audible: Bool = false) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = audible ? .default : nil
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
        DispatchQueue.main.async { self.finish(success: false, reason: "stopped"); call.resolve(["ok": true]) }
    }
    @objc private func interrupted(_ notification: Notification) {
        if (notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue {
            DispatchQueue.main.async { if self.busy { self.finish(success: false, reason: "interrupted") } }
        }
    }
    @objc private func routeChanged(_ notification: Notification) {
        DispatchQueue.main.async {
            guard self.busy, self.pendingStart == nil else { return }
            if self.callRouted && !self.session.currentRoute.outputs.contains(where: { $0.portType == .bluetoothHFP }) {
                self.finish(success:false,reason:"hands_free_disconnected")
            } else if self.speakerOverride && !self.session.currentRoute.outputs.contains(where: { $0.portType == .builtInSpeaker }) {
                self.finish(success:false,reason:"speaker_route_changed")
            }
        }
    }
    private func finish(success: Bool = true, reason: String = "completed") {
        let wasBusy = busy
        let start = pendingStart
        let end = pendingFinish
        pendingStart = nil; pendingFinish = nil
        busy = false
        alertToken = UUID()
        timeout?.cancel(); timeout = nil
        player?.delegate = nil; player?.stop(); player = nil
        utterance = nil; pendingText = ""
        if speech.isSpeaking { speech.stopSpeaking(at: .immediate) }
        if speakerOverride { try? session.overrideOutputAudioPort(.none); speakerOverride = false }
        if activeSession { try? session.setPreferredInput(nil) }
        callRouted = false
        if activeSession {
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            activeSession = false
        }
        try? session.setCategory(.playback, mode: .voicePrompt, options: [.mixWithOthers])
        if wasBusy {
            lastAlertResult = success ? "completed" : reason
            notifyListeners("alertEnded", data: ["route": lastAlertRoute, "ok": success, "reason": reason])
        }
        start?(["ok": false, "reason": reason])
        end?(success)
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
                    expires: expires, heading: num(o["heading"]), local: (o["local"] as? Bool) ?? false, kind: (o["kind"] as? String) ?? (fixed ? "fixed" : "hazard")))
            }
        }
        var ws: [NoowWay] = []
        if let raw = call.options["ways"] as? [Any] {
            for case let o as [String: Any] in raw {
                guard let lim = num(o["l"]), lim.isFinite, lim > 0, lim <= 200, let arr = o["p"] as? [Any] else { continue }
                var c: [CLLocationCoordinate2D] = []
                for case let q as [Any] in arr where q.count >= 2 {
                    if let la = num(q[0]), let lo = num(q[1]), la.isFinite, lo.isFinite, abs(la)<=90, abs(lo)<=180 { c.append(CLLocationCoordinate2D(latitude: la, longitude: lo)) }
                }
                if c.count >= 2 { ws.append(NoowWay(limit: Int(lim), pts: c, one: (o["one"] as? Bool) ?? false, rev: (o["rev"] as? Bool) ?? false)) }
            }
        }
        DispatchQueue.main.async {
            let suppliedTrafficKey = call.getString("trafficKey") ?? ""
            if self.trafficKey != suppliedTrafficKey {
                self.trafficGeneration += 1
                self.nativeFlowBusy = false; self.nativeIncidentBusy = false
                self.trafficKey = suppliedTrafficKey
            }
            // Preserve newly fetched native incidents if a background WebView wakes briefly.
            let nativeLocal = UIApplication.shared.applicationState != .active && !self.trafficKey.isEmpty ? self.points.filter { $0.local && ($0.expires ?? 0) > Date().timeIntervalSince1970*1000 } : []
            let freshIds = Set(pts.map { $0.id })
            self.points = pts.filter { self.trafficKey != "" || !$0.local } + nativeLocal.filter { !freshIds.contains($0.id) }
            let webFlowAt = Date(timeIntervalSince1970: (self.num(call.options["trafficFlowAt"]) ?? 0)/1000)
            let webIncAt = Date(timeIntervalSince1970: (self.num(call.options["trafficIncAt"]) ?? 0)/1000)
            self.lastFlowRequest = max(self.lastFlowRequest, min(Date(),webFlowAt))
            self.lastIncidentRequest = max(self.lastIncidentRequest, min(Date(),webIncAt))
            self.blockedIds = blocked
            self.reportKey = self.isPublicKey(suppliedKey) ? suppliedKey : ""
            self.ways = ws
            self.waysAt = Date(timeIntervalSince1970: (self.num(call.options["waysAt"]) ?? 0) / 1000)
            let ids = Set(self.points.map { $0.id })
            self.alerted = self.alerted.filter { ids.contains($0.key) }
            self.lastAudioAttempt = self.lastAudioAttempt.filter { ids.contains($0.key) || $0.key == "speed" }
            self.soundMode = sound
            self.speedOn = speed
            self.alertMeters = meters.isFinite ? max(100,min(2000,meters)) : 2000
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
                self.startAlert(fixed: true, count: 1, text: "Test. Fixed camera ahead, limit 50.", completion: { r in
                    let played = (r["ok"] as? Bool) == true
                    let route = (r["route"] as? String) ?? (r["reason"] as? String ?? "unknown")
                    self.lastTest = "screen " + (off ? "off" : "on") + " · " + (played ? "started on " : "failed: ") + route
                    if !played {
                        self.postNotification(id: "noow-locktest", title: "NooW test failed", body: route, audible: true)
                    }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 10) {
                        self.startAlert(fixed: false, count: 1, text: "Test. Slow down. Speed limit 50.", completion: { _ in })
                        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { if bg != .invalid { UIApplication.shared.endBackgroundTask(bg); bg = .invalid } }
                    }
                })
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
        let auth = CLLocationManager.authorizationStatus()
        guard auth == .authorizedAlways || auth == .authorizedWhenInUse else { watchOn = false; return }
        m.startUpdatingLocation()
        watchOn = true
    }
    private func stopWatch() {
        lm?.stopUpdatingLocation()
        watchOn = false
        watcherGeneration += 1
        trafficGeneration += 1
        nativeFlowBusy=false; nativeIncidentBusy=false
        reportBusy = false
        points.removeAll()
        ways.removeAll()
        alerted.removeAll()
        lastAudioAttempt.removeAll()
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
                        title: title, expires: expires, heading: self.num(row["heading"]), local: false, kind: k))
                }
                self.points = self.points.filter { $0.fixed || $0.local } + fresh
                self.lastReportSuccess = Date()
            }
        }.resume()
    }
    // Traffic calls only while the native watcher owns background updates. No privileged key.
    private var trafficKey = ""
    private var lastTrafficSuccess = Date.distantPast
    private var lastFlowRequest = Date.distantPast
    private var lastIncidentRequest = Date.distantPast
    private var flowRetryAt = Date.distantPast
    private var incidentRetryAt = Date.distantPast
    private var nativeFlowBusy = false
    private var nativeIncidentBusy = false
    private var flowTurn = 0
    private var lastFlowLocation: CLLocation?
    private var trafficGeneration = 0
    private func trafficBudget(_ category: String, maximum: Int) -> Bool {
        let day = Int(Date().timeIntervalSince1970 / 86400)
        let k = "noow.native.traffic." + category
        let pref = UserDefaults.standard
        if pref.integer(forKey: k + ".day") != day {
            pref.set(day, forKey: k + ".day"); pref.set(0, forKey: k + ".count")
        }
        let n = pref.integer(forKey: k + ".count")
        guard n < maximum else { return false }
        pref.set(n + 1, forKey: k + ".count")
        return true
    }
    private func trafficURL(_ path: String, _ query: [URLQueryItem]) -> URL? {
        guard !trafficKey.isEmpty else { return nil }
        var c = URLComponents()
        c.scheme = "https"; c.host = "api.tomtom.com"; c.path = path
        c.queryItems = query + [URLQueryItem(name: "key", value: trafficKey)]
        return c.url
    }
    private func requestTraffic(_ url: URL, generation: Int, done: @escaping ([String: Any]?, Bool) -> Void) {
        let req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
        URLSession.shared.dataTask(with: req) { [weak self] data, response, _ in
            DispatchQueue.main.async {
                guard let self = self, self.trafficGeneration == generation else { return }
                guard self.watchOn, UIApplication.shared.applicationState != .active,
                    (response as? HTTPURLResponse)?.statusCode == 200,
                    let data = data, data.count < 3_000_000,
                    let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { done(nil,false); return }
                done(obj,true)
            }
        }.resume()
    }
    private func trafficCoordinate(_ lat: Double, _ lon: Double) -> CLLocationCoordinate2D? {
        guard lat.isFinite, lon.isFinite, abs(lat) <= 90, abs(lon) <= 180 else { return nil }
        return CLLocationCoordinate2D(latitude: lat, longitude: lon)
    }
    private func trafficDistance(_ a: CLLocationCoordinate2D, _ b: CLLocationCoordinate2D) -> Double {
        return CLLocation(latitude: a.latitude, longitude: a.longitude).distance(from: CLLocation(latitude: b.latitude, longitude: b.longitude))
    }
    private func dateMillis(_ value: Any?) -> Double? {
        guard let text = value as? String else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: text) { return d.timeIntervalSince1970 * 1000 }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: text).map { $0.timeIntervalSince1970 * 1000 }
    }
    private func incidentPoints(_ json: [String: Any], loc: CLLocation) -> [NoowPoint] {
        let rows = json["incidents"] as? [[String: Any]] ?? []
        let now = Date().timeIntervalSince1970 * 1000
        let kinds: [Int: (String,String)] = [1:("crash","Accident"),8:("closure","Road closed"),7:("hazard","Lane closed"),9:("hazard","Roadworks"),14:("hazard","Broken-down car"),6:("hazard","Traffic jam")]
        var out: [NoowPoint] = []
        for row in rows.prefix(300) {
            guard let p = row["properties"] as? [String: Any], let g = row["geometry"] as? [String: Any],
                let category = p["iconCategory"] as? Int, let k = kinds[category] else { continue }
            if category == 6 && (num(p["magnitudeOfDelay"]) ?? 0) < 2 { continue }
            if let end = dateMillis(p["endTime"]), end <= now { continue }
            if let start = dateMillis(p["startTime"]), start > now { continue }
            let raw: [[Double]]
            if (g["type"] as? String) == "Point", let xy = g["coordinates"] as? [Double] { raw = [xy] }
            else if (g["type"] as? String) == "LineString", let line = g["coordinates"] as? [[Double]] { raw = line }
            else { continue }
            let coords = raw.compactMap { q -> CLLocationCoordinate2D? in
                guard q.count >= 2 else { return nil }; return trafficCoordinate(q[1],q[0])
            }
            guard let first = coords.first else { continue }
            var spot = first
            var heading: Double? = nil
            if let next = coords.dropFirst().first(where: { trafficDistance(first,$0)>15 }) { heading = bearing(first,next) }
            // For long incidents use an ahead point near the car; direction still checked below.
            if coords.count > 1 {
                let ahead = coords.filter { trafficDistance(loc.coordinate,$0)>40 && angle(loc.course,bearing(loc.coordinate,$0))<60 }
                if let near = ahead.min(by:{trafficDistance(loc.coordinate,$0)<trafficDistance(loc.coordinate,$1)}) { spot = near }
            }
            let id = "ti-" + String((p["id"] as? String ?? String(format:"%.4f%.4f",first.latitude,first.longitude)).prefix(60))
            out.append(NoowPoint(id:id,lat:spot.latitude,lon:spot.longitude,fixed:false,limit:0,say:"Caution, "+k.1.lowercased()+" ahead",title:k.1,expires:min(dateMillis(p["endTime"]) ?? now+900000,now+900000),heading:heading,local:true,kind:k.0))
        }
        return Array(out.prefix(60))
    }
    private func flowPoint(_ json: [String: Any], loc: CLLocation, ahead: CLLocationCoordinate2D) {
        guard let f = json["flowSegmentData"] as? [String: Any], (num(f["confidence"]) ?? 0) >= 0.6,
            let obj = f["coordinates"] as? [String: Any], let rows = obj["coordinate"] as? [[String: Any]] else { return }
        let coords = rows.compactMap { r -> CLLocationCoordinate2D? in
            guard let lat = num(r["latitude"]), let lon = num(r["longitude"]) else { return nil }; return trafficCoordinate(lat,lon)
        }
        guard coords.count >= 2, let idx = coords.indices.min(by:{trafficDistance(ahead,coords[$0])<trafficDistance(ahead,coords[$1])}),
            trafficDistance(ahead,coords[idx]) <= 150 else { return }
        let a = coords[max(0,idx-1)], b = coords[min(coords.count-1,max(1,idx))]
        let h = bearing(a,b), spot = coords[idx]
        guard trafficDistance(a,b)>10, angle(h,loc.course)<=65, trafficDistance(loc.coordinate,spot)>=150,
            angle(loc.course,bearing(loc.coordinate,spot))<=65 else { return }
        let closed = (f["roadClosure"] as? Bool) == true
        let free = num(f["freeFlowSpeed"]) ?? -1, current = num(f["currentSpeed"]) ?? -1
        func sameSegment(_ p: NoowPoint) -> Bool {
            guard p.local, p.id.hasPrefix("tc-") || p.id.hasPrefix("tt-"), let coord = trafficCoordinate(p.lat,p.lon) else { return false }
            return trafficDistance(spot,coord)<150 && (p.heading == nil || angle(h,p.heading!)<45)
        }
        if (f["roadClosure"] as? Bool) == false { points.removeAll { $0.kind == "closure" && sameSegment($0) } }
        if !closed && !(free>=40 && current>=0 && current<=free*0.6 && free-current>=15 && loc.speed*3.6>=free*0.6) { return }
        let kind = closed ? "closure" : "suspect", prefix = closed ? "tc-" : "tt-"
        let title = closed ? "Road closed" : "Traffic slowdown"
        let prior = points.first(where:{ $0.kind == kind && sameSegment($0) })
        let id = prior?.id ?? prefix+String(Int((spot.latitude*10000).rounded()))+"-"+String(Int((spot.longitude*10000).rounded()))
        points.removeAll { sameSegment($0) }
        points.append(NoowPoint(id:id,lat:spot.latitude,lon:spot.longitude,fixed:false,limit:0,say:"Caution, "+title.lowercased()+" ahead",title:title,expires:Date().timeIntervalSince1970*1000+360000,heading:h,local:true,kind:kind))
    }
    private func refreshTraffic(_ loc: CLLocation) {
        guard watchOn, !trafficKey.isEmpty, loc.horizontalAccuracy <= 50, loc.course >= 0, loc.speed >= 1.5 else { return }
        let now = Date(), gen = trafficGeneration
        if !nativeIncidentBusy && now >= incidentRetryAt && now.timeIntervalSince(lastIncidentRequest)>=120 && trafficBudget("inc",maximum:300) {
            let dy = 12000.0/111000, dx = dy/max(0.2,cos(loc.coordinate.latitude * .pi/180))
            let c = loc.coordinate
            let bbox = [c.longitude-dx,c.latitude-dy,c.longitude+dx,c.latitude+dy].map { String(format:"%.4f",$0) }.joined(separator:",")
            let fields = "{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,startTime,endTime}}}"
            if let url = trafficURL("/traffic/services/5/incidentDetails",[URLQueryItem(name:"bbox",value:bbox),URLQueryItem(name:"fields",value:fields),URLQueryItem(name:"timeValidityFilter",value:"present"),URLQueryItem(name:"language",value:"en-GB")]) {
                nativeIncidentBusy=true;lastIncidentRequest=now
                requestTraffic(url,generation:gen) { [weak self] json,ok in
                    guard let self=self else { return }
                    self.nativeIncidentBusy=false
                    guard self.watchOn, UIApplication.shared.applicationState != .active else { return }
                    guard ok, let json=json, json["incidents"] is [[String:Any]] else { self.incidentRetryAt=Date().addingTimeInterval(240+Double.random(in:0...30));return }
                    self.points.removeAll { $0.local && $0.id.hasPrefix("ti-") }
                    self.points += self.incidentPoints(json,loc:loc)
                    self.lastTrafficSuccess=Date()
                }
            }
        }
        if !nativeFlowBusy && now >= flowRetryAt && now.timeIntervalSince(lastFlowRequest)>=30
            && (lastFlowLocation == nil || loc.distance(from:lastFlowLocation!)>=300) && trafficBudget("flow",maximum:700) {
            let distance = flowTurn % 2 == 0 ? 600.0 : 1300.0
            flowTurn += 1
            let la=loc.coordinate.latitude * .pi/180, lon=loc.coordinate.longitude * .pi/180, h=loc.course * .pi/180, d=distance/6371000
            let la2=asin(sin(la)*cos(d)+cos(la)*sin(d)*cos(h))
            let lon2=lon+atan2(sin(h)*sin(d)*cos(la),cos(d)-sin(la)*sin(la2))
            guard let ahead=trafficCoordinate(la2*180 / .pi,((lon2*180 / .pi+540).truncatingRemainder(dividingBy:360))-180),
                let url=trafficURL("/traffic/services/4/flowSegmentData/absolute/12/json",[URLQueryItem(name:"point",value:String(format:"%.5f,%.5f",ahead.latitude,ahead.longitude)),URLQueryItem(name:"unit",value:"KMPH"),URLQueryItem(name:"openLr",value:"false")]) else { return }
            nativeFlowBusy=true;lastFlowRequest=now;lastFlowLocation=loc
            requestTraffic(url,generation:gen) { [weak self] json,ok in
                guard let self=self else { return }
                self.nativeFlowBusy=false
                guard self.watchOn, UIApplication.shared.applicationState != .active else { return }
                guard ok,let json=json,json["flowSegmentData"] is [String:Any] else { self.flowRetryAt=Date().addingTimeInterval(120+Double.random(in:0...30));return }
                self.flowPoint(json,loc:loc,ahead:ahead);self.lastTrafficSuccess=Date()
            }
        }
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
        guard loc.horizontalAccuracy <= 25, loc.course >= 0, loc.speed >= 1.5 else { return nil }
        var best: (Double, Int)? = nil
        var candidates: [(Double, Int)] = []
        for w in ways {
            for j in 1..<w.pts.count {
                let a = w.pts[j - 1], b = w.pts[j]
                let ax = (a.longitude - loc.coordinate.longitude) * k, ay = (a.latitude - loc.coordinate.latitude) * K
                let bx = (b.longitude - loc.coordinate.longitude) * k, by = (b.latitude - loc.coordinate.latitude) * K
                let dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy
                if len <= 0 { continue }
                let t = max(0, min(1, -(ax * dx + ay * dy) / len))
                let x = ax + t * dx, y = ay + t * dy, d = (x * x + y * y).squareRoot()
                if d > 25 { continue }
                let course = (atan2(dx,dy)*180 / .pi + 360).truncatingRemainder(dividingBy: 360)
                let direct = angle(loc.course, course)
                if w.one ? (w.rev ? direct < 120 : direct > 60) : min(direct, 180-direct) > 55 { continue }
                candidates.append((d,w.limit))
                if best == nil || d < best!.0 { best = (d,w.limit) }
            }
        }
        guard let chosen = best else { return nil }
        if candidates.contains(where: { $0.1 != chosen.1 && $0.0 <= chosen.0 + max(6,loc.horizontalAccuracy*0.55) }) { return nil }
        return chosen.1
    }
    private func threshold(_ limit: Int) -> Double {
        let t: [Int: Int] = [40: 60, 50: 70, 60: 80, 80: 100, 100: 130, 120: 140, 130: 150]
        return Double(t[limit] ?? (limit + 20))
    }
    private var lastAudioAttempt: [String: Date] = [:]
    private func say(_ text: String, fixed: Bool, count: Int, title: String, body: String, key: String, capped: Bool = false, completed: @escaping (Bool) -> Void) {
        postNotification(id: "noow-watch-" + key, title: title, body: body)
        if soundMode == "off" { completed(true); return }
        if soundMode == "vibrate" { AudioServicesPlaySystemSound(kSystemSoundID_Vibrate); completed(true); return }
        lastAudioAttempt[key] = Date()
        var started = false
        startAlert(fixed: fixed, count: count, text: soundMode == "voice" ? text : "", completion: { [weak self] result in
            started = (result["ok"] as? Bool) == true
            if !started && (result["reason"] as? String) != "audio_focus_unavailable" && (result["reason"] as? String) != "interrupted" {
                self?.postNotification(id: "noow-watch-" + key, title: title, body: body, audible: true)
            }
        }, finished: { [weak self] ok in
            if !capped && !ok && started && self?.lastAlertResult != "stopped" && self?.lastAlertResult != "interrupted" { self?.postNotification(id: "noow-watch-" + key, title: title, body: body, audible: true) }
            completed(ok)
        })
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
        refreshTraffic(loc)
        points.removeAll { !$0.fixed && ($0.expires ?? 0) <= now }
        if lastAudioAttempt.count > 4000 { lastAudioAttempt = lastAudioAttempt.filter { Date().timeIntervalSince($0.value) < 1800 } }
        // cameras and reports
        var next: (NoowPoint, Double, Int)? = nil
        for p in points {
            let d = loc.distance(from: CLLocation(latitude: p.lat, longitude: p.lon))
            if d > alertMeters + 1500 { alerted.removeValue(forKey: p.id); continue }
            if d > alertMeters || blockedIds.contains(p.id) { continue }
            if moving, let heading = p.heading, heading >= 0, heading < 360, angle(loc.course, heading) >= (p.local ? 60 : 135) { continue }
            if moving && d > 40 && angle(loc.course, bearing(here, CLLocationCoordinate2D(latitude: p.lat, longitude: p.lon))) > (p.fixed ? 65 : 85) { continue }
            let bounded = cappedRoad(p)
            let stage = bounded ? max(1, roadStages.filter { d <= $0 }.count) : max(1, stages.filter { d <= $0 && $0 <= max(alertMeters, 100) }.count)
            let seen = bounded ? roadStageSeen(p.id) : (alerted[p.id] ?? 0)
            if stage <= seen || Date().timeIntervalSince(lastAudioAttempt[p.id] ?? .distantPast) < 8 { continue }
            if next == nil || (p.kind == "closure" && next!.0.kind != "closure") || ((p.kind == "closure") == (next!.0.kind == "closure") && d < next!.1) { next = (p, d, stage) }
        }
        if let n = next, !busy {
            let p = n.0, d = n.1, stage = n.2
            let bounded = cappedRoad(p)
            if bounded && !claimRoadStage(p.id, stage) { return }
            let m = Int(d.rounded())
            let dist = m >= 1000 ? String(format: "%.1f km", d / 1000) : "\(m) m"
            let limitText = p.fixed && p.limit > 0 ? ", limit \(p.limit)" : ""
            say((p.say.isEmpty ? (p.fixed ? "Speed camera ahead" : "Caution, police reported ahead") : p.say) + limitText,
                fixed: p.fixed, count: bounded ? 1 : (d <= 300 ? 3 : 1), title: "NooW · " + p.title, body: dist + " away" + (p.fixed && p.limit > 0 ? " · limit \(p.limit)" : ""), key: p.id, capped: bounded, completed: { [weak self] ok in
                    if ok, let self=self { self.alerted[p.id] = max(self.alerted[p.id] ?? 0,stage) }
                })
            lastWatchAlert = Date()
            return
        }
        // speed limit
        guard speedOn, Date().timeIntervalSince(waysAt) < 300, loc.speed > 0, let limit = limitHere(loc) else { overSince = nil; return }
        let kmh = loc.speed * 3.6
        if kmh >= threshold(limit) {
            if overSince == nil { overSince = Date() }
            if Date().timeIntervalSince(overSince!) > 2.5 && Date().timeIntervalSince(lastOver) > 45 && !busy {
                if Date().timeIntervalSince(lastAudioAttempt["speed"] ?? .distantPast) >= 8 {
                    say("Slow down. Speed limit \(limit)", fixed: false, count: 1, title: "NooW · Speed limit \(limit)", body: "Slow down", key: "speed", completed: { [weak self] ok in if ok { self?.lastOver = Date() } })
                }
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
