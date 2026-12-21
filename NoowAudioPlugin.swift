import Foundation
import AVFoundation
import UIKit
import UserNotifications
import Capacitor

// Uses the system-selected media output (CarPlay, Bluetooth A2DP, or phone).
// No microphone, car pairing, Shortcuts, or persistent audio session is required.
@objc(NoowAudioPlugin)
public class NoowAudioPlugin: CAPPlugin, CAPBridgedPlugin, AVAudioPlayerDelegate, AVSpeechSynthesizerDelegate {
    public let identifier = "NoowAudioPlugin"
    public let jsName = "NoowAudio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "playAlert", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopAlert", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getCarState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "notifyVisual", returnType: CAPPluginReturnPromise)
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
    @objc public func getStatus(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(["available": true, "busy": self.busy, "route": self.output()])
        }
    }
    @objc public func getCarState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let connected = self.output() == "car"
            if connected { self.confirmedCar = true }
            // Generic Bluetooth may be headphones, so never infer a car from A2DP alone.
            call.resolve(["known": self.confirmedCar, "connected": connected])
        }
    }
    @objc public func playAlert(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.busy { call.resolve(["ok": false, "busy": true]); return }
            let fixed = call.getBool("fixed") ?? false
            let count = max(1, min(5, call.getInt("count") ?? 1))
            let text = String((call.getString("text") ?? "").prefix(160))
            let filename = fixed ? "alarm-fixed" : "alarm"
            guard let url = Bundle.main.url(forResource: filename, withExtension: "wav", subdirectory: "public/assets") else {
                call.resolve(["ok": false, "reason": "audio_asset_missing"]); return
            }
            do {
                let p = try AVAudioPlayer(contentsOf: url)
                try self.session.setCategory(.playback, mode: .voicePrompt,
                    options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
                try self.session.setActive(true)
                self.activeSession = true
                self.busy = true
                self.pendingText = text
                self.player = p
                p.delegate = self
                p.numberOfLoops = count - 1
                p.volume = 1
                p.prepareToPlay()
                guard p.play() else {
                    self.finish(); call.resolve(["ok": false, "reason": "playback_failed"]); return
                }
                let deadline = DispatchWorkItem { [weak self] in self?.finish() }
                self.timeout = deadline
                DispatchQueue.main.asyncAfter(deadline: .now() + 18, execute: deadline)
                call.resolve(["ok": true, "route": self.output()])
            } catch {
                self.finish()
                call.resolve(["ok": false, "reason": "audio_session_unavailable"])
            }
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
        if activeSession {
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            activeSession = false
        }
        try? session.setCategory(.playback, mode: .voicePrompt, options: [.mixWithOthers])
        if wasBusy { notifyListeners("alertEnded", data: ["route": output()]) }
    }
}

// Kept in the mandatory app target, even if the optional Live Activity build falls back.
class NoowAudioViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(NoowAudioPlugin())
    }
}
