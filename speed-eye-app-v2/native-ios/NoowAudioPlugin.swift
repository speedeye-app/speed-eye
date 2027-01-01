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
struct NoowWay { var limit: Int; let pts: [CLLocationCoordinate2D]; let one: Bool; let rev: Bool
    var hw: String = ""; var tagged = false; var legal = false }   // v310: legal = Kosovo settlement value (≈50), never for alarms

// v259: the native trip controller is independent of the WebView and its timers.
// Car connection means a known audio route, not every Bluetooth accessory.
private final class NoowNativeTrip {
    private(set) var active = false
    private(set) var car: Bool? = nil
    private(set) var lastSpeed: Double? = nil // km/h
    private(set) var lastFix: Date? = nil
    private var recent: [Double] = []
    private var slowSince: Date?
    private var stillSince: Date?
    private var departedAt: Date?
    var manualNavigation = false
    var deadline: Date? {
        guard active, !manualNavigation, car != true else { return nil }
        if let departure = departedAt, let slow = slowSince {
            return max(departure, slow).addingTimeInterval(180)
        }
        // Unknown car: three minutes stationary by request. A queue is indistinguishable; motion re-arms the trip.
        if let still = stillSince { return still.addingTimeInterval(180) }
        return nil
    }
    func noteCar(_ connected: Bool?, at: Date) {
        let was = car
        car = connected
        if connected == nil { departedAt = nil }
        if connected == true {
            departedAt = nil
            slowSince = lastSpeed.map { $0 < 8 } == true ? at : nil
            stillSince = nil
        } else if was == true && connected == false {
            departedAt = at
            if let speed = lastSpeed, let fix = lastFix, speed < 8, at.timeIntervalSince(fix) <= 60 { slowSince = at }
            else { slowSince = nil; stillSince = nil }
        }
    }
    func sample(kmh: Double, at: Date) {
        guard kmh.isFinite, kmh >= 0, kmh <= 350 else { return }
        if let last = lastFix {
            guard at > last else { return }
            if at.timeIntervalSince(last) > 30 { recent.removeAll(); if kmh >= 8 { slowSince = nil; stillSince = nil } }
        }
        lastFix = at; lastSpeed = kmh
        if kmh < 8 { if slowSince == nil { slowSince = at } } else { slowSince = nil }
        if kmh < 5.4 { if stillSince == nil { stillSince = at } } else { stillSince = nil }
        if !active {
            recent.append(kmh); if recent.count > 3 { recent.removeFirst() }
            // Start only at >=20; a preceding >=18 fix tolerates ordinary GPS jitter.
            if kmh >= 20 && recent.filter({ $0 >= 18 }).count >= 2 {
                active = true; recent.removeAll()
            }
        }
    }
    func advance(_ now: Date) {
        if manualNavigation { active = true; return }
        if let end = deadline, now >= end {
            active = false; recent.removeAll(); slowSince = nil; stillSince = nil
        }
    }
    func reset() {
        active = false; car = nil; lastSpeed = nil; lastFix = nil
        recent.removeAll(); slowSince = nil; stillSince = nil; departedAt = nil; manualNavigation = false
    }
}

@objc(NoowAudioPlugin)
public class NoowAudioPlugin: CAPPlugin, CAPBridgedPlugin, AVAudioPlayerDelegate, AVSpeechSynthesizerDelegate, CLLocationManagerDelegate {
    public let identifier = "NoowAudioPlugin"
    public let jsName = "NoowAudio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "playAlert", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reportClick", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "speedObservation", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopAlert", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getCarState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keepScreen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "rememberCar", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "notifyVisual", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setAlertData", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "markAlerted", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lockTest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCallRoute", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "alertLog", returnType: CAPPluginReturnPromise)
    ]
    // Shared instance is registered by NoowAudioViewController, never also by packageClassList.
    static let shared = NoowAudioPlugin()
    static func bootstrap() { shared.prepareNative(); shared.restoreAutomation() }
    private var nativePrepared = false
    private var bridgeReady = false
    private let recoveryKey = "noow.tripRecovery.v260"
    private var recoveryArmed = false
    private var recoveryRestored = false
    private let session = AVAudioSession.sharedInstance()
    private let speech = AVSpeechSynthesizer()
    private var player: AVAudioPlayer?
    private var utterance: AVSpeechUtterance?
    private var pendingText = ""
    private var busy = false
    private var activeSession = false
    private var timeout: DispatchWorkItem?
    private var confirmedCar = false
    // NooW v258 uses output-only navigation audio; never enable HFP or a microphone session.
    private let callRoute = false
    private var speedPlaying = false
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
    // v306: your own reports (from the phone or this car screen): shown on the CarPlay map, never warned or asked about
    private var ownIds = Set<String>()
    private var carPlayOwnPoints: [NoowPoint] = []
    private var watcherGeneration = 0
    private let reportURL = URL(string: "https://ajkrpwnvceemlnsltsbo.supabase.co/rest/v1/rpc/rk_get_reports_near")!
    private var storedCar: String? { UserDefaults.standard.string(forKey: carKey) }
    private func bluetoothPort() -> AVAudioSessionPortDescription? {
        return session.currentRoute.outputs.first { [.bluetoothA2DP, .bluetoothHFP, .bluetoothLE].contains($0.portType) }
    }
    // A connected CarPlay scene must not make a locked phone look foreground.
    private var carPlayConnected = false
    private var carPlayNavigation = false
    private var webManualNavigation = false
    private var phoneForeground: Bool {
        let phoneScenes = UIApplication.shared.connectedScenes.filter { $0.session.role == .windowApplication }
        if !phoneScenes.isEmpty { return phoneScenes.contains { $0.activationState == .foregroundActive } }
        return !carPlayConnected && UIApplication.shared.applicationState == .active
    }
    // Scene delegate calls on main; do not create another alert watcher or audio player.
    func setCarPlayConnected(_ connected: Bool) {
        carPlayConnected = connected
        if connected { confirmedCar = true; loadBundledCameras(); restoreAutomation() }
        updateTrip()
    }
    func setCarPlayNavigation(_ navigating: Bool) {
        carPlayNavigation = navigating
        trip.manualNavigation = webManualNavigation || carPlayNavigation
        updateTrip()
    }
    // v264: report a police check / radar or a crash from the CarPlay screen (same server function as the web app).
    func carPlayReport(kind: String, at loc: CLLocation, bothWays: Bool = false, completion: @escaping (Bool, String) -> Void) {
        guard kind == "radar" || kind == "crash" else { completion(false, "Unknown report."); return }
        var key = reportKey
        if !isPublicKey(key), let d = UserDefaults.standard.dictionary(forKey: recoveryKey),
           let saved = d["publicReportKey"] as? String, isPublicKey(saved) { key = saved }
        guard isPublicKey(key) else { completion(false, "Open NooW on the phone once, then try again."); return }
        guard let url = URL(string: "https://ajkrpwnvceemlnsltsbo.supabase.co/rest/v1/rpc/rk_submit_report_v2") else {
            completion(false, "Server unavailable."); return
        }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12)
        req.httpMethod = "POST"
        req.setValue(key, forHTTPHeaderField: "apikey")
        if key.hasPrefix("eyJ") { req.setValue("Bearer " + key, forHTTPHeaderField: "Authorization") }
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let heading: Double = (bothWays || loc.course < 0 || loc.speed < 2) ? 360 : loc.course
        let body: [String: Any] = ["p_lat": loc.coordinate.latitude, "p_lon": loc.coordinate.longitude,
                                   "p_heading": heading, "p_road": "unknown road", "p_kind": kind,
                                   "p_device": carPlayDeviceId()]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: req) { data, response, _ in
            var ok = false
            var message = "Report was not accepted. Try again in a minute."
            if let res = response as? HTTPURLResponse, res.statusCode == 200 {
                ok = true
                if let data = data, let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let status = obj["status"] as? Int, status >= 300 {
                    ok = false
                    if let b = obj["body"] as? [String: Any], let e = b["error"] as? String, !e.isEmpty { message = e }
                }
            }
            DispatchQueue.main.async {
                if ok {
                    var id = "cp-" + UUID().uuidString.lowercased()
                    if let data = data, let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                        let b = (obj["body"] as? [String: Any]) ?? obj
                        if let v = b["id"] as? String, !v.isEmpty { id = v }
                    }
                    let title = kind == "crash" ? "Crash" : "Police"
                    self.ownIds.insert(id); self.blockedIds.insert(id)
                    self.carPlayOwnPoints.append(NoowPoint(id: id, lat: loc.coordinate.latitude, lon: loc.coordinate.longitude, fixed: false, limit: 0,
                        say: "Caution, " + title.lowercased() + " ahead", title: title, expires: Date().timeIntervalSince1970 * 1000 + 3_600_000,
                        heading: heading, local: false, kind: kind))
                }
                completion(ok, ok ? "Thanks, reported." : message)
            }
        }.resume()
    }
    // v306: "Still there?" from the car screen: Yes keeps the report for the others, No removes it (same server functions as the phone)
    func carPlayIsOwn(_ id: String) -> Bool { ownIds.contains(id) || blockedIds.contains(id) }
    func carPlayVote(id: String, stillThere: Bool, at loc: CLLocation) {
        let lat = loc.coordinate.latitude, lon = loc.coordinate.longitude
        if stillThere {
            carPlayRPC("rk_confirm_report", ["p_id": id, "p_device": carPlayDeviceId(), "p_lat": lat, "p_lon": lon]) { _ in }
        } else {
            blockedIds.insert(id)
            points.removeAll { $0.id == id }
            carPlayRPC("rk_dismiss_report_v2", ["p_id": id, "p_lat": lat, "p_lon": lon, "p_device": carPlayDeviceId()]) { _ in }
        }
    }
    // v293: reads public lists (parkings, deals) for the car screen
    func carPlayRPC(_ name: String, _ body: [String: Any], completion: @escaping (Any?) -> Void) {
        var key = reportKey
        if !isPublicKey(key), let d = UserDefaults.standard.dictionary(forKey: recoveryKey),
           let saved = d["publicReportKey"] as? String, isPublicKey(saved) { key = saved }
        guard isPublicKey(key), let url = URL(string: "https://ajkrpwnvceemlnsltsbo.supabase.co/rest/v1/rpc/" + name) else { completion(nil); return }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
        req.httpMethod = "POST"
        req.setValue(key, forHTTPHeaderField: "apikey")
        if key.hasPrefix("eyJ") { req.setValue("Bearer " + key, forHTTPHeaderField: "Authorization") }
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: req) { data, response, _ in
            var value: Any? = nil
            if let res = response as? HTTPURLResponse, res.statusCode == 200, let data = data { value = try? JSONSerialization.jsonObject(with: data) }
            DispatchQueue.main.async { completion(value) }
        }.resume()
    }
    private func carPlayDeviceId() -> String {
        let key = "noow.carplayDevice"
        if let id = UserDefaults.standard.string(forKey: key), id.count == 36 { return id }
        let id = UUID().uuidString.lowercased()
        UserDefaults.standard.set(id, forKey: key)
        return id
    }
    // v264: the speed limit for the CarPlay screen: the phone page's value while it is open, else the native road copy.
    // v265: short spoken confirmation after a report from the car screen (click, then the sentence in Voice mode)
    func carPlayConfirm(_ text: String) {
        guard soundMode != "off" else { return }
        if soundMode == "vibrate" { AudioServicesPlaySystemSound(kSystemSoundID_Vibrate); return }
        startAlert(fixed: false, count: 1, text: soundMode == "voice" ? text : "", asset: "report-click", completion: { _ in })
    }
    // v265: keep the last limit while the car stands still (a parked car has no direction, so no road match)
    private var carLimitHold: (limit: Int, at: Date, loc: CLLocation)? = nil
    // v268: many roads have no limit in the map copy; like the phone page, ask TomTom (limited per day).
    private var ttLimitBusy = false
    private var ttLimitAt = Date.distantPast
    private var ttLimitAsked: CLLocation?
    private var ttLimitLast: (limit: Int, loc: CLLocation, course: Double, at: Date)? = nil
    private func courseGap(_ a: Double, _ b: Double) -> Double {
        return abs((a - b + 540).truncatingRemainder(dividingBy: 360) - 180)
    }
    private func tomTomLimit(_ loc: CLLocation) -> Int? {
        if let t = ttLimitLast, Date().timeIntervalSince(t.at) < 90, loc.distance(from: t.loc) < 250,
           loc.course < 0 || t.course < 0 || courseGap(loc.course, t.course) < 40 { return t.limit }
        let key = trafficKey.isEmpty ? (UserDefaults.standard.string(forKey: "noow.ttKey") ?? "") : trafficKey
        guard !key.isEmpty, !ttLimitBusy, loc.horizontalAccuracy >= 0, loc.horizontalAccuracy <= 30,
              loc.speed >= 2, loc.course >= 0, Date().timeIntervalSince(ttLimitAt) > 8 else { return nil }
        if let asked = ttLimitAsked, loc.distance(from: asked) < 120, Date().timeIntervalSince(ttLimitAt) < 30 { return nil }
        guard trafficBudget("limit", maximum: 600) else { return nil }
        var c = URLComponents()
        c.scheme = "https"; c.host = "api.tomtom.com"
        c.path = String(format: "/search/2/reverseGeocode/%.6f,%.6f.json", loc.coordinate.latitude, loc.coordinate.longitude)
        c.queryItems = [URLQueryItem(name: "returnSpeedLimit", value: "true"), URLQueryItem(name: "radius", value: "30"),
                        URLQueryItem(name: "heading", value: String(format: "%.1f", loc.course)), URLQueryItem(name: "key", value: key)]
        guard let url = c.url else { return nil }
        ttLimitBusy = true; ttLimitAt = Date(); ttLimitAsked = loc
        let req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        URLSession.shared.dataTask(with: req) { [weak self] data, response, _ in
            var value: Int? = nil
            if let res = response as? HTTPURLResponse, res.statusCode == 200, let data = data,
               let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let list = obj["addresses"] as? [[String: Any]], let first = list.first,
               let address = first["address"] as? [String: Any], let text = address["speedLimit"] as? String {
                let digits = text.prefix { $0.isNumber || $0 == "." }
                if let n = Double(digits), n > 0 {
                    let kmh = text.uppercased().contains("MPH") ? n * 1.609344 : n
                    let r = Int(kmh.rounded())
                    if r >= 5 && r <= 200 { value = r }
                }
            }
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.ttLimitBusy = false
                if let v = value { self.ttLimitLast = (limit: v, loc: loc, course: loc.course, at: Date()) }
            }
        }.resume()
        return nil
    }
    func carPlayLimit(at loc: CLLocation) -> Int? {
        // v268: the phone page's limit wins only when it knows one; "unknown" on the phone falls through to
        // the road copy and TomTom instead of blanking the car screen (the sign kept disappearing)
        var found: Int? = nil
        if Date().timeIntervalSince(webLimitAt) < 5, webLimit > 0 { found = webLimit }
        if found == nil {
            ensureNativeRoads(loc)
            found = (Date().timeIntervalSince(waysAt) < 1800 ? limitHere(loc) : nil) ?? tomTomLimit(loc)
        }
        if let f = found { carLimitHold = (limit: f, at: Date(), loc: loc); return f }
        if let h = carLimitHold {
            let age = Date().timeIntervalSince(h.at), away = loc.distance(from: h.loc)
            // parked: keep it 10 min; driving: keep it through short gaps (junctions, weak GPS) for 25 s / 400 m
            if loc.speed < 2, age < 600, away < 80 { return h.limit }
            if age < 25, away < 400 { return h.limit }
        }
        return nil
    }
    // v310: what the car screen shows. (limit, approximate). The alarm keeps using carPlayLimit (never ≈ values).
    func carPlayShownLimit(at loc: CLLocation) -> (Int, Bool)? {
        if let l = carPlayLimit(at: loc) { return (l, false) }
        if Date().timeIntervalSince(webShownAt) < 5, webShown > 0 { return (webShown, webShownApprox) }
        if Date().timeIntervalSince(waysAt) < 1800, let l = limitHereInfo(loc, legal: true), l.1 { return (l.0, true) }
        return nil
    }
    func ensureNativeRoads(_ loc: CLLocation) {
        let lat = loc.coordinate.latitude, lon = loc.coordinate.longitude
        guard lat.isFinite, lon.isFinite, abs(lat) <= 90, abs(lon) <= 180 else { return }
        if let b = nativeRoadsBox, Date().timeIntervalSince(waysAt) < 1800,
           lat > b.s + 0.006, lat < b.n - 0.006, lon > b.w + 0.008, lon < b.e - 0.008 { return }
        guard !nativeRoadsBusy, Date().timeIntervalSince(nativeRoadsTried) > 20 else { return }
        nativeRoadsBusy = true
        nativeRoadsTried = Date()
        DispatchQueue.global(qos: .utility).async { [weak self] in
            guard let self = self else { return }
            let result = self.loadRoads(lat: lat, lon: lon)
            DispatchQueue.main.async {
                self.nativeRoadsBusy = false
                if let r = result {
                    self.ways = r.ways
                    self.waysAt = Date()
                    self.nativeRoadsBox = r.box
                }
            }
        }
    }
    private final class JSONBox { var value: Any? = nil }
    private func fetchJSON(_ address: String, timeout: Double) -> Any? {
        guard let url = URL(string: address) else { return nil }
        let req = URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: timeout)
        let box = JSONBox()
        let done = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: req) { data, response, _ in
            if let res = response as? HTTPURLResponse, res.statusCode == 200, let data = data, data.count < 25_000_000 {
                box.value = try? JSONSerialization.jsonObject(with: data)
            }
            done.signal()
        }.resume()
        _ = done.wait(timeout: .now() + timeout + 2)
        return box.value
    }
    // Runs on a background queue only (one load at a time).
    private func loadRoads(lat: Double, lon: Double) -> (ways: [NoowWay], box: (s: Double, w: Double, n: Double, e: Double))? {
        if roadRegions.isEmpty || Date().timeIntervalSince(roadRegionsAt) > 6 * 3600 {
            var list: [(base: String, name: String, bbox: [Double])] = []
            for base in roadBases {
                guard let d = fetchJSON(base + "regions.json", timeout: 8) as? [String: Any],
                      let regs = d["regions"] as? [[String: Any]] else { continue }
                for r in regs {
                    guard let name = r["name"] as? String, let bb = r["bbox"] as? [Any] else { continue }
                    let nums = bb.compactMap { ($0 as? NSNumber)?.doubleValue }
                    if nums.count == 4 { list.append((base: base, name: name, bbox: nums)) }
                }
            }
            if list.isEmpty { list = [(base: roadBases[0], name: "kosovo", bbox: [20.0175, 41.853, 21.7778, 43.278])] }
            roadRegions = list
            roadRegionsAt = Date()
        }
        for r in roadRegions where lon >= r.bbox[0] && lon <= r.bbox[2] && lat >= r.bbox[1] && lat <= r.bbox[3] {
            let id = r.base + r.name
            if roadManifests[id] == nil, let m = fetchJSON(id + "/manifest.json", timeout: 8) as? [String: Any],
               let cell = (m["cell"] as? NSNumber)?.doubleValue, cell > 0, let roads = m["roads"] as? [String] {
                roadManifests[id] = (cell: cell, has: Set(roads))
            }
            guard let man = roadManifests[id] else { continue }
            let cy = Int(floor(lat / man.cell)), cx = Int(floor(lon / man.cell))
            guard man.has.contains("\(cy)_\(cx)") else { continue }
            var found: [NoowWay] = []
            for y in (cy - 1)...(cy + 1) {
                for x in (cx - 1)...(cx + 1) {
                    let key = "\(y)_\(x)"
                    guard man.has.contains(key),
                          let d = fetchJSON(id + "/roads/" + key + ".json", timeout: 10) as? [String: Any],
                          let els = d["elements"] as? [[String: Any]] else { continue }
                    for e in els { if let w = parseRoad(e) { found.append(w) } }
                }
            }
            if found.isEmpty { return nil }
            if r.name == "kosovo" { applyKosovoUrban(&found) }
            let box = (s: Double(cy - 1) * man.cell, w: Double(cx - 1) * man.cell,
                       n: Double(cy + 2) * man.cell, e: Double(cx + 2) * man.cell)
            return (ways: found, box: box)
        }
        return nil
    }
    // v310: Ligji 08/L-186 neni 52: in a settlement 50 km/h unless a sign says otherwise. A street without any limit
    // in the map data gets 50 as a legal value (shown ≈50, never used for the over-speed alarm): residential streets,
    // and other roads where many residential streets are close. Motorways, links, service roads are left unknown.
    private func applyKosovoUrban(_ ways: inout [NoowWay]) {
        let G = 0.002
        var cells: [String: Set<Int>] = [:]
        for (i, w) in ways.enumerated() where w.hw == "residential" {
            var j = 0
            while j < w.pts.count {
                let p = w.pts[j]
                cells["\(Int(floor(p.latitude / G)))_\(Int(floor(p.longitude / G)))", default: []].insert(i)
                j += 3
            }
        }
        func town(_ p: CLLocationCoordinate2D) -> Bool {
            let y = Int(floor(p.latitude / G)), x = Int(floor(p.longitude / G))
            var ids = Set<Int>()
            for a in -1...1 { for b in -1...1 { if let c = cells["\(y + a)_\(x + b)"] { ids.formUnion(c) } } }
            return ids.count >= 4
        }
        let others: Set<String> = ["unclassified", "tertiary", "secondary", "primary", "road"]
        for i in ways.indices where ways[i].limit == 0 && !ways[i].tagged {
            let w = ways[i]
            var ok = w.hw == "residential"
            if !ok && others.contains(w.hw) { ok = town(w.pts[0]) && town(w.pts[w.pts.count / 2]) && town(w.pts[w.pts.count - 1]) }
            if ok { ways[i].limit = 50; ways[i].legal = true }
        }
    }
    private func roadSpeed(_ v: Any?) -> Int? {
        guard let s = v as? String, let n = Int(s.trimmingCharacters(in: .whitespaces)), n > 0, n <= 200 else { return nil }
        return n
    }
    private func parseRoad(_ e: [String: Any]) -> NoowWay? {
        let tags = (e["tags"] as? [String: Any]) ?? (e["t"] as? [String: Any]) ?? [:]
        var pts: [CLLocationCoordinate2D] = []
        if let g = e["geometry"] as? [[String: Any]] {
            for q in g {
                if let la = (q["lat"] as? NSNumber)?.doubleValue, let lo = (q["lon"] as? NSNumber)?.doubleValue {
                    pts.append(CLLocationCoordinate2D(latitude: la, longitude: lo))
                }
            }
        } else if let g = e["g"] as? [Any] {
            let nums = g.compactMap { ($0 as? NSNumber)?.doubleValue }
            var i = 0
            while i + 1 < nums.count {
                pts.append(CLLocationCoordinate2D(latitude: nums[i], longitude: nums[i + 1]))
                i += 2
            }
        }
        guard pts.count >= 2 else { return nil }
        let hw = tags["highway"] as? String ?? ""
        let ow = tags["oneway"] as? String ?? ""
        let round = (tags["junction"] as? String) == "roundabout"
        let one = ["yes", "1", "true", "-1"].contains(ow) || (ow != "no" && (hw == "motorway" || round))
        var limit = roadSpeed(tags["maxspeed"]) ?? 0
        let fwd = roadSpeed(tags["maxspeed:forward"]), bwd = roadSpeed(tags["maxspeed:backward"])
        if fwd != nil || bwd != nil { limit = (fwd != nil && fwd == bwd) ? (fwd ?? 0) : 0 }
        if tags["maxspeed:conditional"] != nil { limit = 0 }
        var w = NoowWay(limit: limit, pts: pts, one: one, rev: ow == "-1")
        w.hw = hw; w.tagged = tags.keys.contains { $0.hasPrefix("maxspeed") }
        return w
    }
    func carPlayPoints(near loc: CLLocation) -> [NoowPoint] {
        let now = Date().timeIntervalSince1970 * 1000
        var seen = Set<String>()
        // v306: with the phone app in the background the car screen still gets new reports (every 30 s)
        if carPlayConnected && !phoneForeground { refreshCommunity(loc) }
        carPlayOwnPoints = carPlayOwnPoints.filter { own in (own.expires ?? 0) > now && !points.contains(where: { q in q.id == own.id }) }
        let webFixedNearby = points.contains { $0.fixed && loc.distance(from: CLLocation(latitude:$0.lat,longitude:$0.lon)) < 15_000 }
        let carPlayCandidates = (webFixedNearby ? points : points + nearbyBundledCameras(loc)) + carPlayOwnPoints
        let nearby = carPlayCandidates.compactMap { p -> (NoowPoint, Double)? in
            guard !blockedIds.contains(p.id) || ownIds.contains(p.id), p.fixed || (p.expires ?? 0) > now,
                  seen.insert(p.id).inserted else { return nil }
            let d = loc.distance(from: CLLocation(latitude:p.lat,longitude:p.lon))
            return d <= 5_000 ? (p,d) : nil
        }
        return nearby.sorted { $0.1 < $1.1 }.prefix(25).map { $0.0 }
    }
    private func carConnected() -> Bool {
        if carPlayConnected { return true }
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
    private var offlineFixedCells: [String:[NoowPoint]] = [:]
    private var offlineFixedLoading = false
    private var offlineFixedReady = false
    private static func cameraCell(_ lat: Double, _ lon: Double) -> String {
        "\(Int(floor(lat*2))):\(Int(floor(lon*2)))"
    }
    private func loadBundledCameras() {
        guard !offlineFixedLoading && !offlineFixedReady else { return }
        guard let url = Bundle.main.url(forResource:"fixed-europe",withExtension:"json",subdirectory:"public/data") else { offlineFixedReady = true; return }
        offlineFixedLoading = true
        DispatchQueue.global(qos:.utility).async { [weak self] in
            var cells: [String:[NoowPoint]] = [:]
            if let data = try? Data(contentsOf:url), data.count < 15_000_000,
               let obj = (try? JSONSerialization.jsonObject(with:data)) as? [String:Any],
               let rows = obj["points"] as? [[Any]] {
                for row in rows.prefix(500000) {
                    guard row.count >= 2, let lat = (row[0] as? NSNumber)?.doubleValue, let lon = (row[1] as? NSNumber)?.doubleValue,
                          lat.isFinite,lon.isFinite,abs(lat)<=90,abs(lon)<=180 else { continue }
                    let raw = row.count > 4 ? (row[4] as? NSNumber)?.doubleValue ?? 0 : 0
                    let limit = raw.isFinite && raw>=0 && raw<=200 ? Int(raw) : 0
                    let id = "fixed:\(lat):\(lon)"
                    let p = NoowPoint(id:id,lat:lat,lon:lon,fixed:true,limit:limit,say:"Camera ahead",title:"Camera",expires:nil,heading:nil,local:false,kind:"fixed")
                    cells[NoowAudioPlugin.cameraCell(lat,lon),default:[]].append(p)
                }
            }
            let builtCells = cells
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.offlineFixedCells = builtCells; self.offlineFixedLoading = false; self.offlineFixedReady = true
            }
        }
    }
    private func nearbyBundledCameras(_ loc: CLLocation) -> [NoowPoint] {
        let y = Int(floor(loc.coordinate.latitude*2)), x = Int(floor(loc.coordinate.longitude*2))
        var nearby: [NoowPoint] = []
        for dy in -1...1 { for dx in -1...1 { nearby += offlineFixedCells["\(y+dy):\(x+dx)"] ?? [] } }
        return nearby
    }
    private var ways: [NoowWay] = []
    private var waysAt = Date.distantPast
    private var alerted: [String: Int] = [:]
    private var watchOn = false
    private var passMin: [String: Double] = [:]   // v310: closest distance per report
    // v310: the last 40 warnings spoken by the iPhone code, kept only on this phone (Settings → Recent warnings)
    private let alertLogKey = "noow.alertLog.v310"
    private func logAlert(_ p: NoowPoint, d: Double, loc: CLLocation) {
        let src = p.fixed ? "Fixed camera" : p.id.hasPrefix("ns-") ? (p.kind == "hazard" ? "GPS Sense (queue)" : "GPS Sense (drivers braking)") : p.kind == "suspect" ? (p.local ? "TomTom traffic" : "Possible hazard") : p.local ? (p.id.hasPrefix("ns-") ? "GPS Sense (drivers braking)" : "TomTom") : p.id.hasPrefix("hs-") ? "Frequent police spot" : "Driver report"
        let b = bearing(loc.coordinate, CLLocationCoordinate2D(latitude: p.lat, longitude: p.lon))
        var e: [String: Any] = ["t": Date().timeIntervalSince1970 * 1000, "x": p.say.isEmpty ? p.title : p.say, "src": src, "k": p.kind,
                                "id": String(p.id.prefix(8)), "m": Int(d.rounded()), "br": Int(b.rounded())]
        if loc.speed >= 0 { e["v"] = Int((loc.speed * 3.6).rounded()) }
        if loc.course >= 0 { e["hd"] = Int(loc.course.rounded()) }
        if let h = p.heading, h >= 0, h < 360 { e["rh"] = Int(h.rounded()) }
        var list = (UserDefaults.standard.array(forKey: alertLogKey) as? [[String: Any]]) ?? []
        list.insert(e, at: 0)
        if list.count > 40 { list.removeLast(list.count - 40) }
        UserDefaults.standard.set(list, forKey: alertLogKey)
    }
    @objc public func alertLog(_ call: CAPPluginCall) {
        call.resolve(["log": (UserDefaults.standard.array(forKey: alertLogKey) as? [[String: Any]]) ?? []])
    }
    private var watchRequested = false
    private var autoStopTrip = true
    private var autoCarTrip = true
    private let trip = NoowNativeTrip()
    private var tripTimer: DispatchWorkItem?
    private var tripTimerAt: Date?
    private var lastTripSignature = ""
    private var tripCanAlert: Bool { !autoStopTrip || trip.active }
    private func tripInfo() -> [String: Any] {
        var d: [String: Any] = ["tripNative": watchOn && autoStopTrip, "tripActive": trip.active,
            "tripParked": !trip.active, "tripPhase": trip.active ? "driving" : "standby"]
        if let car = trip.car { d["tripCar"] = car }
        return d
    }
    private func updateTripCar(at: Date) {
        guard autoCarTrip else { if trip.car != nil { trip.noteCar(nil, at: at) }; return }
        let connected = carConnected()
        if connected { confirmedCar = true }
        let known = confirmedCar || storedCar != nil
        let detected: Bool? = known ? connected : nil
        if detected != trip.car { trip.noteCar(detected, at: at) }
    }
    private func updateTrip(_ now: Date = Date()) {
        guard watchOn else { return }
        let before = trip.active
        updateTripCar(at: now)
        if autoStopTrip { trip.advance(now) }
        // Standby is still armed for GPS, not a stopped watcher. No report/traffic queries
        // or automatic sound until the next moving trip starts.
        let driving = tripCanAlert
        let desired = driving ? kCLLocationAccuracyBestForNavigation : kCLLocationAccuracyNearestTenMeters
        if lm?.desiredAccuracy != desired { lm?.desiredAccuracy = desired }
        if autoStopTrip && before && !trip.active {
            if busy { finish(success:false,reason:"trip_ended") }
            overSince = nil; belowSince = nil; speedEpisodePlayed = false
            // Cancel effects of in-flight responses without dropping cached fixed camera data.
            watcherGeneration += 1; trafficGeneration += 1
            reportBusy = false; nativeFlowBusy = false; nativeIncidentBusy = false
        }
        let sig = "\(autoStopTrip):\(trip.active):\(String(describing:trip.car))"
        if sig != lastTripSignature {
            lastTripSignature = sig
            if bridgeReady { notifyListeners("tripState", data: tripInfo()) }
        }
        let deadline = autoStopTrip ? trip.deadline : nil
        if deadline != tripTimerAt {
            tripTimer?.cancel(); tripTimer = nil; tripTimerAt = deadline
            if let due = deadline {
                let work = DispatchWorkItem { [weak self] in
                    guard let self = self, self.tripTimerAt == due else { return }
                    self.tripTimerAt = nil; self.tripTimer = nil
                    self.updateTrip()
                }
                tripTimer = work
                DispatchQueue.main.asyncAfter(deadline:.now() + max(0.05,due.timeIntervalSinceNow), execute:work)
            }
        }
    }
    private var soundMode = "voice"
    private var speedOn = false
    // v264: km/h over the posted limit before the speeding alarm (web Settings: +5/+10/+15/+25)
    private var speedMargin: Double = 25
    private var webLimit = 0
    private var webLimitAt = Date.distantPast
    private var webShown = 0, webShownApprox = false, webShownAt = Date.distantPast   // v310: the sign on the phone, ≈ included
    // v264: own road + speed-limit data (same GitHub copy as the web app) for CarPlay and the locked phone
    private var nativeRoadsBox: (s: Double, w: Double, n: Double, e: Double)? = nil
    private var nativeRoadsBusy = false
    private var nativeRoadsTried = Date.distantPast
    private var roadRegions: [(base: String, name: String, bbox: [Double])] = []
    private var roadRegionsAt = Date.distantPast
    private var roadManifests: [String: (cell: Double, has: Set<String>)] = [:]
    private let roadBases = ["https://raw.githubusercontent.com/speedeye-app/speed-eye/main/osm/",
                             "https://raw.githubusercontent.com/speedeye-app/noow-maps/main/osm/"]
    private func validMargin(_ v: Double?) -> Double? { guard let v = v, [5.0, 10.0, 15.0, 20.0, 25.0].contains(v) else { return nil }; return v }
    private var alertMeters: Double = 3000
    private var overSince: Date?
    private var belowSince: Date?
    private var speedEpisodePlayed = false
    private var lastSpeedSample = Date.distantPast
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
        bridgeReady = true
#if targetEnvironment(simulator)
        if ProcessInfo.processInfo.arguments.contains("--noow-bridge-smoke") {
            NSLog("NooW v276 smoke: plugin load executed")
        }
#endif
        prepareNative()
        restoreAutomation()
    }
    private func prepareNative() {
        guard !nativePrepared else { return }
        nativePrepared = true
        speech.delegate = self
        speech.usesApplicationAudioSession = true
        // Configure a normal media route for older web versions, without activating
        // or ducking anyone's music until an actual alert is played.
        try? session.setCategory(.playback, mode: .voicePrompt, options: [.mixWithOthers])
        NotificationCenter.default.addObserver(self, selector: #selector(interrupted(_:)),
            name: AVAudioSession.interruptionNotification, object: session)
        NotificationCenter.default.addObserver(self, selector: #selector(routeChanged(_:)), name: AVAudioSession.routeChangeNotification, object: session)
    }
    // Restore only a prior user-enabled auto trip, with Always permission. No user
    // location, trip history, microphone info, device ID or privileged keys are persisted.
    private func persistAutomation(_ enabled: Bool) {
        guard enabled && autoStopTrip else { UserDefaults.standard.removeObject(forKey: recoveryKey); return }
        var d: [String: Any] = ["enabled": true, "car": autoCarTrip, "sound": soundMode,
                                "speedSound": speedOn, "alertM": alertMeters, "speedOver": speedMargin]
        if isPublicKey(reportKey) { d["publicReportKey"] = reportKey }
        if let previous = UserDefaults.standard.dictionary(forKey: recoveryKey),
           NSDictionary(dictionary: previous).isEqual(to: d) { return }
        UserDefaults.standard.set(d, forKey: recoveryKey)
    }
    private func restoreAutomation() {
        guard !watchOn, !watchRequested,
              let d = UserDefaults.standard.dictionary(forKey: recoveryKey), d["enabled"] as? Bool == true,
              CLLocationManager.authorizationStatus() == .authorizedAlways,
              CLLocationManager.locationServicesEnabled() else { return }
        autoStopTrip = true; autoCarTrip = d["car"] as? Bool != false
        let chosen = d["sound"] as? String ?? "voice"
        soundMode = ["voice","tone","vibrate","off"].contains(chosen) ? chosen : "voice"
        speedOn = d["speedSound"] as? Bool == true
        if let m = validMargin(num(d["speedOver"])) { speedMargin = m }
        let meters = num(d["alertM"]) ?? 2000
        alertMeters = meters.isFinite ? min(2000,max(100,meters)) : 2000
        if let key = d["publicReportKey"] as? String, isPublicKey(key) { reportKey = key }
        // Start in standby, not blindly in a stale active trip.
        watchRequested = true; recoveryRestored = true
        startWatch(); updateTrip()
    }
    private func updateRecoveryMonitoring() {
        guard let m = lm else { return }
        let eligible = watchRequested && autoStopTrip && m.authorizationStatus == .authorizedAlways &&
            CLLocationManager.significantLocationChangeMonitoringAvailable()
        if eligible && !recoveryArmed {
            recoveryArmed = true; m.startMonitoringSignificantLocationChanges()
        } else if !eligible && recoveryArmed {
            recoveryArmed = false; m.stopMonitoringSignificantLocationChanges()
        }
        if !eligible { disarmWakeRegion() }
    }
    // v310: after a swipe-up (force quit) iOS does not reliably relaunch an app for significant location changes.
    // Region monitoring is the location service that iOS uses to relaunch such an app. While the car is parked
    // (trip standby) a 150 m exit region is kept around it; leaving it relaunches NooW in the background, which
    // restores the user-enabled automatic trip (Always permission only). No location is stored by NooW itself.
    private let wakeRegionId = "noow.wake.v310"
    private var wakeCenter: CLLocation?
    private func armWakeRegion(_ loc: CLLocation) {
        guard let m = lm, watchRequested, autoStopTrip, m.authorizationStatus == .authorizedAlways,
              CLLocationManager.isMonitoringAvailable(for: CLCircularRegion.self),
              loc.horizontalAccuracy >= 0, loc.horizontalAccuracy <= 65 else { return }
        if let c = wakeCenter, c.distance(from: loc) < (trip.active ? 400 : 120) { return }   // driving: every 400 m, parked: 120 m
        let r = CLCircularRegion(center: loc.coordinate, radius: 150, identifier: wakeRegionId)
        r.notifyOnExit = true; r.notifyOnEntry = false
        m.startMonitoring(for: r)
        wakeCenter = loc
    }
    private func disarmWakeRegion() {
        guard let m = lm else { return }
        for r in m.monitoredRegions where r.identifier == wakeRegionId { m.stopMonitoring(for: r) }
        wakeCenter = nil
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
        DispatchQueue.main.async {
            UserDefaults.standard.set(false, forKey: "noow.callRoute")
            call.resolve(["ok": true, "enabled": false, "reason": "navigation_media_only"])
        }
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
            var d: [String: Any] = ["available": true, "busy": self.busy, "route": self.output(), "watch": true, "watchVersion": 276, "liveReportsAt": self.lastReportSuccess.timeIntervalSince1970, "watching": self.watchOn, "points": self.points.count, "ways": self.ways.count, "lastTest": self.lastTest,
                "location": Int(CLLocationManager.authorizationStatus().rawValue), "bg": self.lm?.allowsBackgroundLocationUpdates ?? false]
            let hands: Bool = self.handsFreePort() != nil
            d["bridgeRegistered"] = self.bridgeReady
            d["nativeBuild"] = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "unknown"
            d["carPlayConnected"] = self.carPlayConnected
            d["callRoute"] = self.callRoute
            d["handsFree"] = hands
            d["lastAlertRoute"] = self.lastAlertRoute
            d["lastAlertResult"] = self.lastAlertResult
            d["lastAttempt"] = self.lastAttempt
            d["mic"] = self.micState()
            d["outputs"] = self.session.currentRoute.outputs.map { $0.portType.rawValue }.joined(separator: ",")
            d["trafficAt"] = self.lastTrafficSuccess.timeIntervalSince1970
            d["recoveryArmed"] = self.recoveryArmed
            d["recoveryRestored"] = self.recoveryRestored
            d["locationAlways"] = CLLocationManager.authorizationStatus() == .authorizedAlways
            d["preciseLocation"] = self.lm?.accuracyAuthorization == .fullAccuracy
            d["backgroundRefresh"] = UIApplication.shared.backgroundRefreshStatus == .available
            for (key,value) in self.tripInfo() { d[key] = value }
#if targetEnvironment(simulator)
            if ProcessInfo.processInfo.arguments.contains("--noow-bridge-smoke") {
                NSLog("NooW v276 smoke: getStatus received; bridgeRegistered=%@", self.bridgeReady ? "yes" : "no")
            }
            // CI-only round trip: JS must first receive the native response, then
            // acknowledge the exact version. Never available in a device build.
            if ProcessInfo.processInfo.arguments.contains("--noow-bridge-smoke"),
               call.getBool("bridgeSmokeAck") == true,
               call.getInt("watchVersion") == 276,
               self.bridgeReady {
                NSLog("NooW v276 smoke: JS received Swift status and acknowledged v276")
                do {
                    let directory = try FileManager.default.url(for: .documentDirectory,
                        in: .userDomainMask, appropriateFor: nil, create: true)
                    let result = try JSONSerialization.data(withJSONObject: [
                        "watchVersion": 276, "bridgeRegistered": true,
                        "callRoute": self.callRoute, "roundTrip": true
                    ])
                    try result.write(to: directory.appendingPathComponent("noow-bridge-smoke.json"), options: .atomic)
                } catch {
                    call.reject("NooW simulator smoke receipt could not be written")
                    return
                }
            }
#endif
            call.resolve(d)
        }
    }
    @objc public func getCarState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let connected = self.carConnected()
            if connected { self.confirmedCar = true }
            // Generic Bluetooth may be headphones, so never infer a car from A2DP alone.
            self.updateTrip()
            var d = self.tripInfo()
            d["known"] = self.confirmedCar || self.storedCar != nil; d["connected"] = connected
            call.resolve(d)
        }
    }

    // Use Apple's output-only navigation prompt mode. Never negotiate HFP.
    // A2DP may be inaudible when FM/DAB is selected; there is no public API to switch the head unit's source.
    private func startAlert(fixed: Bool, count: Int, text: String, asset: String? = nil,
                            completion: @escaping ([String: Any]) -> Void,
                            finished: ((Bool) -> Void)? = nil) {
        guard !busy else { completion(["ok": false, "busy": true]); return }
        if session.currentRoute.outputs.contains(where: { $0.portType == .bluetoothHFP }) { completion(["ok":false,"reason":"hands_free_route_not_allowed"]); return }
        let filename = asset ?? (fixed ? "alarm-fixed" : "alarm")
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
            speedPlaying = asset == "speed-warning"
            let deadline = DispatchWorkItem { [weak self] in self?.finish(success: false, reason: "audio_timeout") }
            timeout = deadline
            DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: deadline)
            lastAttempt = "navigation-media-only"
            try session.setCategory(.playback, mode: .voicePrompt, options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
            try session.setActive(true)
            activeSession = true
            // Give the OS a short window to establish its media output. No preferred input.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
                guard let self = self, self.busy, self.alertToken == token else { return }
                guard !self.session.currentRoute.outputs.contains(where: { $0.portType == .bluetoothHFP }) else {
                    self.finish(success:false,reason:"hands_free_route_not_allowed"); return
                }
                self.lastAttempt += " output:" + self.output()
                self.beginSound(token: token, route: self.output())
            }
        } catch {
            if busy { finish(success: false, reason: "audio_session_unavailable") }
            else { completion(["ok": false, "reason": "audio_session_unavailable"]) }
        }
    }
    private func micState() -> String {
        switch session.recordPermission {
        case .granted: return "granted"
        case .denied: return "denied"
        default: return "not asked"
        }
    }
    private func beginSound(token: UUID, route: String) {
        guard busy, alertToken == token, let p = player else { return }
        p.prepareToPlay()
        guard p.play() else { finish(success: false, reason: "playback_failed"); return }
        lastAlertRoute = route
        lastAlertResult = "started"
        let callback = pendingStart
        pendingStart = nil
        callback?(["ok": true, "route": route, "routeVerified": route == "car" || route == "bluetooth" || route == "phone", "fallback": false])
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
                if self.watchOn && !self.tripCanAlert { call.resolve(["ok":false,"reason":"trip_standby"]); return }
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
                self.speech.usesApplicationAudioSession = true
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
            self.updateTrip()
            guard self.busy, self.pendingStart == nil else { return }
            if self.session.currentRoute.outputs.contains(where: { $0.portType == .bluetoothHFP }) {
                self.finish(success:false,reason:"hands_free_route_not_allowed")
            }
        }
    }
    private func finish(success: Bool = true, reason: String = "completed") {
        let wasBusy = busy
        let wasSpeed = speedPlaying
        speedPlaying = false
        let start = pendingStart
        let end = pendingFinish
        pendingStart = nil; pendingFinish = nil
        busy = false
        alertToken = UUID()
        timeout?.cancel(); timeout = nil
        player?.delegate = nil; player?.stop(); player = nil
        utterance = nil; pendingText = ""
        if speech.isSpeaking { speech.stopSpeaking(at: .immediate) }
        if activeSession {
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            activeSession = false
        }
        // Leave the audio session deactivated. Do not reconfigure it during a real call.
        if wasBusy {
            lastAlertResult = success ? "completed" : reason
            if bridgeReady && !wasSpeed { notifyListeners("alertEnded", data: ["route": lastAlertRoute, "ok": success, "reason": reason]) }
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
        let speed = call.getBool("speedSound") == true
        let meters = num(call.options["alertM"]) ?? 3000
        let suppliedKey = call.getString("reportKey") ?? ""
        let blocked = Set((call.options["blockedIds"] as? [String]) ?? [])
        var ownFromWeb = Set<String>()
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
                    limit: limit, say: (o["say"] as? String) ?? "", title: (o["title"] as? String) ?? "Camera",
                    expires: expires, heading: num(o["heading"]), local: (o["local"] as? Bool) ?? false, kind: (o["kind"] as? String) ?? (fixed ? "fixed" : "hazard")))
                if (o["own"] as? Bool) == true { ownFromWeb.insert(id) }
            }
        }
        var ws: [NoowWay] = []
        if let raw = call.options["ways"] as? [Any] {
            for case let o as [String: Any] in raw {
                guard let lim = num(o["l"]), lim.isFinite, lim >= 0, lim <= 200, let arr = o["p"] as? [Any] else { continue }
                var c: [CLLocationCoordinate2D] = []
                for case let q as [Any] in arr where q.count >= 2 {
                    if let la = num(q[0]), let lo = num(q[1]), la.isFinite, lo.isFinite, abs(la)<=90, abs(lo)<=180 { c.append(CLLocationCoordinate2D(latitude: la, longitude: lo)) }
                }
                if c.count >= 2 {
                    var w = NoowWay(limit: Int(lim), pts: c, one: (o["one"] as? Bool) ?? false, rev: (o["rev"] as? Bool) ?? false)
                    if lim == 0, let g = num(o["g"]), g >= 5, g <= 130 { w.limit = Int(g); w.legal = true }   // v310
                    ws.append(w)
                }
            }
        }
        DispatchQueue.main.async {
            let suppliedTrafficKey = call.getString("trafficKey") ?? ""
            if self.trafficKey != suppliedTrafficKey {
                self.trafficGeneration += 1
                self.nativeFlowBusy = false; self.nativeIncidentBusy = false
                self.trafficKey = suppliedTrafficKey
                UserDefaults.standard.set(suppliedTrafficKey, forKey: "noow.ttKey")
            }
            // Preserve newly fetched native incidents if a background WebView wakes briefly.
            let nativeLocal = !self.phoneForeground && !self.trafficKey.isEmpty ? self.points.filter { $0.local && ($0.expires ?? 0) > Date().timeIntervalSince1970*1000 } : []
            let freshIds = Set(pts.map { $0.id })
            self.points = pts.filter { self.trafficKey != "" || !$0.local } + nativeLocal.filter { !freshIds.contains($0.id) }
            let webFlowAt = Date(timeIntervalSince1970: (self.num(call.options["trafficFlowAt"]) ?? 0)/1000)
            let webIncAt = Date(timeIntervalSince1970: (self.num(call.options["trafficIncAt"]) ?? 0)/1000)
            self.lastFlowRequest = max(self.lastFlowRequest, min(Date(),webFlowAt))
            self.lastIncidentRequest = max(self.lastIncidentRequest, min(Date(),webIncAt))
            self.blockedIds = blocked
            self.ownIds = self.ownIds.union(ownFromWeb)
            self.reportKey = self.isPublicKey(suppliedKey) ? suppliedKey : ""
            self.ways = ws
            self.nativeRoadsBox = nil
            self.waysAt = Date(timeIntervalSince1970: (self.num(call.options["waysAt"]) ?? 0) / 1000)
            let ids = Set(self.points.map { $0.id })
            self.alerted = self.alerted.filter { ids.contains($0.key) }
            self.lastAudioAttempt = self.lastAudioAttempt.filter { ids.contains($0.key) || $0.key == "speed" }
            self.soundMode = sound
            self.speedOn = speed
            if let m = self.validMargin(self.num(call.options["speedOver"])) { self.speedMargin = m }
            if !speed && self.speedPlaying { self.finish(success:false,reason:"speed_disabled") }
            self.alertMeters = meters.isFinite ? max(100,min(2000,meters)) : 2000
            self.autoStopTrip = call.getBool("autoStopTrip") == true
            self.autoCarTrip = call.getBool("autoCarTrip") != false
            self.webManualNavigation = call.getBool("manualNavigation") == true
            self.trip.manualNavigation = self.webManualNavigation || self.carPlayNavigation
            self.watchRequested = enabled
            self.persistAutomation(enabled)
            if enabled { self.startWatch(); self.updateRecoveryMonitoring(); self.updateTrip() } else { self.stopWatch() }
            call.resolve(["ok": true, "points": pts.count, "ways": self.ways.count, "watching": self.watchOn])
        }
    }
    // Lock test plays only the camera prompt.
    @objc public func lockTest(_ call: CAPPluginCall) {
        let delay = Double(call.getInt("seconds") ?? 15)
        DispatchQueue.main.async {
            self.lastTest = "started, waiting \(Int(delay)) s"
            var bg: UIBackgroundTaskIdentifier = .invalid
            bg = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(bg); bg = .invalid }
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                let off = !self.phoneForeground
                self.postNotification(id: "noow-locktest", title: "NooW test · Fixed camera", body: "Limit 50 · " + (off ? "screen was off ✓" : "screen was on"))
                self.startAlert(fixed: true, count: 1, text: "Test. Fixed camera ahead, limit 50.", completion: { r in
                    let played = (r["ok"] as? Bool) == true
                    let route = (r["route"] as? String) ?? (r["reason"] as? String ?? "unknown")
                    self.lastTest = "screen " + (off ? "off" : "on") + " · " + (played ? "started on " : "failed: ") + route
                    if !played {
                        self.postNotification(id: "noow-locktest", title: "NooW test failed", body: route, audible: true)
                    }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 10) {
                        if bg != .invalid { UIApplication.shared.endBackgroundTask(bg); bg = .invalid }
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
        watchOn = true
        m.startUpdatingLocation()
        updateRecoveryMonitoring()
    }
    private func stopWatch() {
        let wasWatching = watchOn
        lm?.stopUpdatingLocation()
        lm?.stopMonitoringSignificantLocationChanges()
        disarmWakeRegion()
        recoveryArmed = false; recoveryRestored = false
        UserDefaults.standard.removeObject(forKey: recoveryKey)
        watchOn = false
        watchRequested = false
        tripTimer?.cancel(); tripTimer = nil; tripTimerAt = nil
        trip.reset(); lastTripSignature = ""
        if wasWatching && bridgeReady { notifyListeners("tripState", data: tripInfo()) }
        watcherGeneration += 1
        trafficGeneration += 1
        nativeFlowBusy=false; nativeIncidentBusy=false
        reportBusy = false
        points.removeAll()
        ways.removeAll()
        alerted.removeAll()
        passMin.removeAll()
        lastAudioAttempt.removeAll()
        overSince = nil; belowSince = nil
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
        guard watchOn || carPlayConnected, !reportKey.isEmpty, !reportBusy, Date().timeIntervalSince(lastReportRequest) >= 30 else { return }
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
                guard self.watchOn || self.carPlayConnected, !self.phoneForeground,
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
                    guard let id = row["id"] as? String, !self.blockedIds.contains(id) || self.ownIds.contains(id),
                        let la = self.num(row["lat"]), let lo = self.num(row["lon"]), abs(la) <= 90, abs(lo) <= 180,
                        let expires = self.num(row["expires"]), expires > now else { continue }
                    let k = row["kind"] as? String ?? "radar"
                    let titles = ["radar":"Police", "suspect":"Possible hazard", "police":"Possible police check", "crash":"Crash", "closure":"Road closed", "hazard":"Road hazard"]
                    guard var title = titles[k] else { continue }
                    if id.hasPrefix("ns-") && k == "hazard" { title = "Slow traffic" }   // v311: queue warning from NooW drivers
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
                guard self.watchOn, !self.phoneForeground,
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
                    guard self.watchOn, !self.phoneForeground else { return }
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
                guard self.watchOn, !self.phoneForeground else { return }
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
    private func limitHere(_ loc: CLLocation) -> Int? { limitHereInfo(loc, legal: false)?.0 }
    private func limitHereInfo(_ loc: CLLocation, legal useLegal: Bool) -> (Int, Bool)? {
        let k = cos(loc.coordinate.latitude * .pi / 180) * 111195.0, K = 111195.0
        guard loc.horizontalAccuracy <= 25, loc.course >= 0, loc.speed >= 1.5 else { return nil }
        var best: (Double, Int)? = nil
        var candidates: [(Double, Int)] = []
        var legalHit = Set<Int>()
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
                let v = w.legal && !useLegal ? 0 : w.limit
                candidates.append((d,v)); if w.legal && v > 0 { legalHit.insert(v) }
                if best == nil || d < best!.0 { best = (d,v) }
            }
        }
        guard let chosen = best else { return nil }
        if candidates.contains(where: { $0.1 != chosen.1 && $0.0 <= chosen.0 + max(6,loc.horizontalAccuracy*0.55) }) { return nil }
        guard chosen.1 > 0 else { return nil }
        // the chosen value is "legal" when it came only from a legal street (a real sign of the same value wins)
        let legalOnly = useLegal && legalHit.contains(chosen.1) && !ways.contains { !$0.legal && $0.limit == chosen.1 && nearWay($0, loc) }
        return (chosen.1, legalOnly)
    }
    private func nearWay(_ w: NoowWay, _ loc: CLLocation) -> Bool {
        let k = cos(loc.coordinate.latitude * .pi / 180) * 111195.0, K = 111195.0
        for j in 1..<w.pts.count {
            let a = w.pts[j - 1], b = w.pts[j]
            let ax = (a.longitude - loc.coordinate.longitude) * k, ay = (a.latitude - loc.coordinate.latitude) * K
            let bx = (b.longitude - loc.coordinate.longitude) * k, by = (b.latitude - loc.coordinate.latitude) * K
            let dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy
            if len <= 0 { continue }
            let t = max(0, min(1, -(ax * dx + ay * dy) / len)), x = ax + t * dx, y = ay + t * dy
            if (x * x + y * y).squareRoot() <= 25 { return true }
        }
        return false
    }
    // Shared foreground/background speeding episode. Missing data cannot re-arm it.
    private func observeSpeed(kmh: Double, limit: Double, enabled: Bool, mode: String, mayPlay: Bool = true) {
        let now = Date()
        if now.timeIntervalSince(lastSpeedSample) > 4 { overSince = nil; belowSince = nil }
        lastSpeedSample = now
        guard enabled, kmh.isFinite, kmh >= 0 else {
            overSince = nil; belowSince = nil; return
        }
        if kmh <= 2 {
            overSince = nil
            if belowSince == nil { belowSince = now }
            if now.timeIntervalSince(belowSince!) >= 5 { speedEpisodePlayed = false }
            return
        }
        guard limit.isFinite, limit > 0, limit <= 200 else { overSince = nil; belowSince = nil; return }
        if kmh <= limit {
            overSince = nil
            if belowSince == nil { belowSince = now }
            if now.timeIntervalSince(belowSince!) >= 5 { speedEpisodePlayed = false }
            return
        }
        belowSince = nil
        guard kmh >= limit + speedMargin else { overSince = nil; return }
        if overSince == nil { overSince = now }
        guard !speedEpisodePlayed, now.timeIntervalSince(overSince!) >= 1, mayPlay, !busy, mode != "off" else { return }
        speedEpisodePlayed = true
        if mode == "vibrate" { AudioServicesPlaySystemSound(kSystemSoundID_Vibrate); return }
        startAlert(fixed:false,count:1,text:"",asset:"speed-warning",completion:{ _ in })
    }
    @objc public func speedObservation(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            // Ignore delayed foreground messages once app is in background.
            guard self.phoneForeground else { call.resolve(["ok":false]); return }
            let on = call.getBool("enabled") == true
            self.speedOn=on
            if let m = self.validMargin(self.num(call.options["over"])) { self.speedMargin = m }
            let shownLimit = self.num(call.options["limit"]) ?? 0
            self.webLimit = shownLimit.isFinite && shownLimit > 0 && shownLimit <= 200 ? Int(shownLimit) : 0
            self.webLimitAt = Date()
            let sign = self.num(call.options["shown"]) ?? 0
            self.webShown = sign.isFinite && sign > 0 && sign <= 200 ? Int(sign) : 0
            self.webShownApprox = call.getBool("approx") == true; self.webShownAt = Date()
            if !on && self.speedPlaying { self.finish(success:false,reason:"speed_disabled") }
            // v296: when the phone page has no limit, use the same road copy / TomTom answer as CarPlay,
            // so the phone shows the same sign as the car screen and the alarm uses it too.
            let kmh = self.num(call.options["kmh"]) ?? -1
            var alarmLimit = self.webLimit > 0 ? Double(self.webLimit) : 0
            var fallback: Int? = nil
            if self.webLimit == 0, let lat = self.num(call.options["lat"]), let lon = self.num(call.options["lon"]),
               lat.isFinite, lon.isFinite, abs(lat) <= 90, abs(lon) <= 180 {
                let acc = self.num(call.options["acc"]) ?? 20, course = self.num(call.options["course"]) ?? -1
                let loc = CLLocation(coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lon), altitude: 0,
                                     horizontalAccuracy: acc.isFinite && acc >= 0 ? acc : 20, verticalAccuracy: -1,
                                     course: course.isFinite && course >= 0 ? course : -1,
                                     speed: kmh.isFinite && kmh >= 0 ? kmh / 3.6 : -1, timestamp: Date())
                self.ensureNativeRoads(loc)
                fallback = (Date().timeIntervalSince(self.waysAt) < 1800 ? self.limitHere(loc) : nil) ?? self.tomTomLimit(loc)
                if let f = fallback { alarmLimit = Double(f) }
            }
            self.observeSpeed(kmh:kmh,limit:alarmLimit,
                              enabled:on && (!self.watchOn || self.tripCanAlert),mode:call.getString("sound") ?? "voice")
            var out: [String: Any] = ["ok":true]
            if let f = fallback { out["limit"] = f }
            call.resolve(out)
        }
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
        // Track trip lifecycle before the foreground short-circuit; the WebView may be suspended.
        let nowDate = Date()
        updateTripCar(at: nowDate)
        if loc.speed.isFinite && loc.speed >= 0 { trip.sample(kmh:loc.speed*3.6,at:loc.timestamp) }
        updateTrip(nowDate)
        armWakeRegion(loc)   // v310: geofence around the car (re-centred as it moves), so a swipe-up never ends the automatic start
        guard tripCanAlert else { return }
        // the page does the alerts while it is on the screen
        if phoneForeground { return }
        let here = loc.coordinate
        let moving = loc.speed > 3 && loc.course >= 0
        let now = Date().timeIntervalSince1970 * 1000
        if moving {
            refreshCommunity(loc)
            if !offlineFixedReady && !offlineFixedLoading { loadBundledCameras() }
        }
        refreshTraffic(loc)
        points.removeAll { !$0.fixed && ($0.expires ?? 0) <= now }
        if lastAudioAttempt.count > 4000 { lastAudioAttempt = lastAudioAttempt.filter { Date().timeIntervalSince($0.value) < 1800 } }
        // cameras and reports
        var next: (NoowPoint, Double, Int)? = nil
        let hasNearbyWebFixed = points.contains { $0.fixed && loc.distance(from:CLLocation(latitude:$0.lat,longitude:$0.lon)) < 15000 }
        let candidates = hasNearbyWebFixed ? points : points + nearbyBundledCameras(loc)
        for p in candidates {
            let d = loc.distance(from: CLLocation(latitude: p.lat, longitude: p.lon))
            if d > alertMeters + 1500 { alerted.removeValue(forKey: p.id); passMin.removeValue(forKey: p.id); continue }
            if d > alertMeters || blockedIds.contains(p.id) { continue }
            // v310: passed = moving away from it (also without a GPS course, e.g. phone in a pocket): no warning
            let was = passMin[p.id]
            if was == nil || d < was! { passMin[p.id] = d } else if d > was! + 40 + was! * 0.15 { continue }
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
            logAlert(p, d: d, loc: loc)
            say((p.say.isEmpty ? (p.fixed ? "Camera ahead" : "Caution, police ahead") : p.say) + limitText,
                fixed: p.fixed, count: bounded ? 1 : (d <= 300 ? 3 : 1), title: "NooW · " + p.title, body: dist + " away" + (p.fixed && p.limit > 0 ? " · limit \(p.limit)" : ""), key: p.id, capped: bounded, completed: { [weak self] ok in
                    if ok, let self=self { self.alerted[p.id] = max(self.alerted[p.id] ?? 0,stage) }
                })
            lastWatchAlert = Date()
            return
        }
        // Only confirmed mapped limits, no voice and no repeated interval alarm.
        if !phoneForeground && (speedOn || carPlayConnected) { ensureNativeRoads(loc) }
        // v296: with CarPlay the alarm uses exactly the limit shown on the car screen
        let limit = carPlayConnected ? carPlayLimit(at: loc) : ((Date().timeIntervalSince(waysAt) < 1800 ? limitHere(loc) : nil) ?? tomTomLimit(loc))
        observeSpeed(kmh:loc.speed >= 0 ? loc.speed*3.6 : -1,limit:Double(limit ?? 0),enabled:speedOn,mode:soundMode)
    }
    public func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let auth = manager.authorizationStatus
        if auth == .denied || auth == .restricted { if watchOn || watchRequested { stopWatch() }; return }
        if watchRequested && !watchOn { startWatch(); updateTrip() }
        updateRecoveryMonitoring()
    }
    public func locationManagerDidPauseLocationUpdates(_ manager: CLLocationManager) {
        // A pause is unexpected for the armed native watcher. Ask CoreLocation to resume.
        if watchRequested && watchOn { manager.startUpdatingLocation(); updateRecoveryMonitoring() }
    }
    public func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
    public func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) {
        guard region.identifier == wakeRegionId else { return }
        wakeCenter = nil
        if !watchOn { restoreAutomation() }
        if watchRequested && watchOn { manager.startUpdatingLocation(); updateTrip() }
    }
    public func locationManager(_ manager: CLLocationManager, monitoringDidFailFor region: CLRegion?, withError error: Error) {
        if region?.identifier == wakeRegionId { wakeCenter = nil }
    }
}

// Kept in the mandatory app target, even if the optional Live Activity build falls back.
class NoowAudioViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        guard let bridge = bridge else {
            assertionFailure("NooW: Capacitor bridge not initialized")
            return
        }
#if targetEnvironment(simulator)
        if ProcessInfo.processInfo.arguments.contains("--noow-bridge-smoke") {
            NSLog("NooW v276 smoke: active custom controller %@", String(describing: type(of: self)))
        }
#endif
        bridge.registerPluginInstance(NoowAudioPlugin.shared)
    }
}
