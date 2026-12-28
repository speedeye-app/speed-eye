// Optional navigation CarPlay scene. Built only for an Apple-approved App ID.
import UIKit
import CarPlay
import MapKit
import CoreLocation

class NoowCarPlaySceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate, CPMapTemplateDelegate,
                               CPSearchTemplateDelegate, MKMapViewDelegate, CLLocationManagerDelegate {
    private var controller: CPInterfaceController?
    private var template: CPMapTemplate?
    private var map: MKMapView?
    private var search: MKLocalSearch?
    private var directions: MKDirections?
    private var searchID = UUID()
    private var routeID = UUID()
    private var destination: MKMapItem?
    private struct NavStep { let text: String; let polyline: MKPolyline }
    private struct NavRoute { let distance: Double; let time: Double; let polyline: MKPolyline; let name: String; let steps: [NavStep] }
    private var route: NavRoute?
    // v265: own GPS feed (MKMapView only reports when the position changes, so a parked car looked like "GPS unavailable")
    private var gps: CLLocationManager?
    private var trip: CPTrip?
    private var navigation: CPNavigationSession?
    private var lastFix: CLLocation?
    private var gpsWatchdog: Timer?
    private var markerRefresh = Date.distantPast
    private var markers: [String: MKPointAnnotation] = [:]
    private var maneuver: CPManeuver?
    private var maneuverIndex = -1
    private var offRouteFixes = 0
    private var lastProgress: Double = 0
    private var progressAt: Date?
    private var segments: [Segment] = []
    private var instructions: [(distance: Double, text: String)] = []
    private var routeLength: Double = 0
    // v264: own camera so the map is 3D, turns with the car and zooms with the buttons
    private var is3D = true
    private var following = true
    private var camDistance: Double = 650
    private var threeDButton: CPMapButton?
    // v264: speed and speed-limit sign on the car screen, like on the phone
    private var speedLabel: UILabel?
    private var limitLabel: UILabel?

    private struct Segment {
        let a: MKMapPoint
        let b: MKMapPoint
        let start: Double
        let length: Double
    }

    func templateApplicationScene(_ templateApplicationScene: CPTemplateApplicationScene,
                                  didConnect interfaceController: CPInterfaceController, to window: CPWindow) {
        controller = interfaceController
        let map = MKMapView(frame: .zero)
        map.delegate = self
        map.showsUserLocation = true
        map.isUserInteractionEnabled = false
        map.showsBuildings = true
        map.isPitchEnabled = true
        map.showsCompass = false
        if #available(iOS 16.0, *) {
            let cfg = MKStandardMapConfiguration()
            cfg.elevationStyle = .realistic
            cfg.showsTraffic = true
            map.preferredConfiguration = cfg
        } else {
            map.showsTraffic = true
        }
        let root = UIViewController()
        root.view = map
        window.rootViewController = root
        self.map = map
        let sign = UILabel()
        sign.translatesAutoresizingMaskIntoConstraints = false
        sign.textAlignment = .center
        sign.font = UIFont.systemFont(ofSize: 15, weight: .heavy)
        sign.textColor = .black
        sign.backgroundColor = .white
        sign.layer.cornerRadius = 20
        sign.layer.borderWidth = 4
        sign.layer.borderColor = UIColor.systemRed.cgColor
        sign.clipsToBounds = true
        sign.adjustsFontSizeToFitWidth = true
        sign.text = "?"
        let speed = UILabel()
        speed.translatesAutoresizingMaskIntoConstraints = false
        speed.textAlignment = .center
        speed.font = UIFont.monospacedDigitSystemFont(ofSize: 15, weight: .heavy)
        speed.textColor = .white
        speed.backgroundColor = UIColor(white: 0.07, alpha: 0.92)
        speed.layer.cornerRadius = 20
        speed.layer.borderWidth = 2
        speed.layer.borderColor = UIColor.white.cgColor
        speed.clipsToBounds = true
        speed.adjustsFontSizeToFitWidth = true
        speed.text = "0"
        map.addSubview(sign)
        map.addSubview(speed)
        NSLayoutConstraint.activate([
            sign.widthAnchor.constraint(equalToConstant: 40), sign.heightAnchor.constraint(equalToConstant: 40),
            speed.widthAnchor.constraint(equalToConstant: 40), speed.heightAnchor.constraint(equalToConstant: 40),
            sign.leadingAnchor.constraint(equalTo: map.safeAreaLayoutGuide.leadingAnchor, constant: 8),
            sign.bottomAnchor.constraint(equalTo: map.safeAreaLayoutGuide.bottomAnchor, constant: -8),
            speed.leadingAnchor.constraint(equalTo: sign.trailingAnchor, constant: 6),
            speed.bottomAnchor.constraint(equalTo: sign.bottomAnchor)
        ])
        limitLabel = sign
        speedLabel = speed
        let cp = CPMapTemplate()
        cp.mapDelegate = self
        cp.automaticallyHidesNavigationBar = false
        cp.hidesButtonsWithNavigationBar = false
        template = cp
        cp.leadingNavigationBarButtons = [CPBarButton(title: "Search") { [weak self] _ in
            self?.openSearch()
        }, CPBarButton(title: "Recent") { [weak self] _ in
            self?.openRecent()
        }]
        cp.trailingNavigationBarButtons = [CPBarButton(title: "Report") { [weak self] _ in
            self?.openReport()
        }]
        // SF Symbols are not always drawn on CarPlay map buttons: use real bitmaps.
        let recenter = CPMapButton { [weak self] _ in
            guard let self = self else { return }
            self.following = true
            if let fix = self.lastFix { self.applyCamera(fix, animated: true) }
        }
        recenter.image = NoowCarPlaySceneDelegate.buttonImage("location.fill", fallback: "Me")
        let threeD = CPMapButton { [weak self] _ in
            guard let self = self else { return }
            self.is3D.toggle()
            self.threeDButton?.image = NoowCarPlaySceneDelegate.buttonImage(self.is3D ? "view.2d" : "view.3d", fallback: self.is3D ? "2D" : "3D")
            self.following = true
            if let fix = self.lastFix { self.applyCamera(fix, animated: true) }
        }
        threeD.image = NoowCarPlaySceneDelegate.buttonImage("view.2d", fallback: "2D")
        threeDButton = threeD
        let zoomIn = CPMapButton { [weak self] _ in self?.zoom(by: 1 / 1.7) }
        zoomIn.image = NoowCarPlaySceneDelegate.buttonImage("plus", fallback: "+")
        let zoomOut = CPMapButton { [weak self] _ in self?.zoom(by: 1.7) }
        zoomOut.image = NoowCarPlaySceneDelegate.buttonImage("minus", fallback: "-")
        cp.mapButtons = [zoomIn, zoomOut, threeD, recenter]
        interfaceController.setRootTemplate(cp, animated: false) { _, _ in }
        map.setUserTrackingMode(.none, animated: false)
        following = true
        NoowAudioPlugin.shared.setCarPlayConnected(true)
        let lm = CLLocationManager()
        lm.delegate = self
        lm.desiredAccuracy = kCLLocationAccuracyBestForNavigation
        lm.distanceFilter = kCLDistanceFilterNone
        lm.activityType = .automotiveNavigation
        lm.startUpdatingLocation()
        gps = lm
        if let cached = lm.location { onFix(cached) }
        gpsWatchdog?.invalidate()
        gpsWatchdog = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            guard let self, let nav = self.navigation else { return }
            if self.lastFix.map({ abs($0.timestamp.timeIntervalSinceNow) > 15 }) ?? true {
                nav.upcomingManeuvers = []
                self.maneuver = nil; self.maneuverIndex = -1
            }
        }
    }

    func templateApplicationScene(_ templateApplicationScene: CPTemplateApplicationScene,
                                  didDisconnect interfaceController: CPInterfaceController, from window: CPWindow) {
        gpsWatchdog?.invalidate(); gpsWatchdog = nil
        gps?.stopUpdatingLocation(); gps?.delegate = nil; gps = nil
        searchID = UUID(); routeID = UUID()
        search?.cancel(); directions?.cancel()
        clearRoute(cancel: true)
        map?.delegate = nil
        map?.showsUserLocation = false
        markers.removeAll()
        lastFix = nil; markerRefresh = .distantPast
        speedLabel = nil; limitLabel = nil; threeDButton = nil
        map = nil; controller = nil; template = nil
        NoowAudioPlugin.shared.setCarPlayConnected(false)
    }

    private static func buttonImage(_ symbol: String, fallback: String) -> UIImage {
        let size = CGSize(width: 30, height: 30)
        let config = UIImage.SymbolConfiguration(pointSize: 21, weight: .bold)
        let renderer = UIGraphicsImageRenderer(size: size)
        let picture = renderer.image { _ in
            if let sym = UIImage(systemName: symbol, withConfiguration: config)?.withTintColor(.white, renderingMode: .alwaysOriginal) {
                let s = sym.size
                sym.draw(in: CGRect(x: (size.width - s.width) / 2, y: (size.height - s.height) / 2, width: s.width, height: s.height))
            } else {
                let text = fallback as NSString
                let attrs: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 14, weight: .heavy),
                                                            .foregroundColor: UIColor.white]
                let t = text.size(withAttributes: attrs)
                text.draw(at: CGPoint(x: (size.width - t.width) / 2, y: (size.height - t.height) / 2), withAttributes: attrs)
            }
        }
        return picture.withRenderingMode(.alwaysOriginal)
    }

    private func currentFix(maxAge: TimeInterval) -> CLLocation? {
        var cands: [CLLocation] = []
        if let f = lastFix { cands.append(f) }
        if let f = map?.userLocation.location { cands.append(f) }
        if let f = gps?.location { cands.append(f) }
        let ok = cands.filter { $0.horizontalAccuracy >= 0 && $0.horizontalAccuracy <= 100 && abs($0.timestamp.timeIntervalSinceNow) <= maxAge }
        return ok.max(by: { $0.timestamp < $1.timestamp })
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let fix = locations.last else { return }
        onFix(fix)
    }

    private func applyCamera(_ fix: CLLocation, animated: Bool) {
        guard let map = map, following else { return }
        let heading: CLLocationDirection = (fix.course >= 0 && fix.speed > 1.5) ? fix.course : map.camera.heading
        let camera = MKMapCamera(lookingAtCenter: fix.coordinate, fromDistance: camDistance,
                                 pitch: is3D ? 55 : 0, heading: heading)
        map.setCamera(camera, animated: animated)
    }

    private func updateSpeedPanel(_ fix: CLLocation) {
        let kmh = fix.speed >= 0 ? Int((fix.speed * 3.6).rounded()) : -1
        speedLabel?.text = kmh >= 0 ? "\(kmh)" : "–"
        let limit = NoowAudioPlugin.shared.carPlayLimit(at: fix)
        if let l = limit {
            limitLabel?.text = "\(l)"
            limitLabel?.layer.borderColor = UIColor.systemRed.cgColor
        } else {
            limitLabel?.text = "?"
            limitLabel?.layer.borderColor = UIColor.systemGray.cgColor
        }
        let over = limit != nil && kmh > (limit ?? 999)
        speedLabel?.backgroundColor = over ? UIColor.systemRed : UIColor(white: 0.07, alpha: 0.92)
    }

    private func zoom(by factor: Double) {
        camDistance = min(40_000, max(180, camDistance * factor))
        following = true
        if let fix = lastFix { applyCamera(fix, animated: true) }
    }

    private func openReport() {
        guard let controller = controller, controller.presentedTemplate == nil else { return }
        let ask: (String) -> Void = { [weak self] kind in
            // v269: the driver says which side of the road it is on, so reports do not mix the two directions
            self?.controller?.dismissTemplate(animated: true) { [weak self] _, _ in
                guard let self = self, let controller = self.controller else { return }
                let mine = CPAlertAction(title: "My direction", style: .default) { [weak self] _ in self?.sendReport(kind, bothWays: false) }
                let both = CPAlertAction(title: "Both directions", style: .default) { [weak self] _ in self?.sendReport(kind, bothWays: true) }
                let cancel = CPAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
                    self?.controller?.dismissTemplate(animated: true) { _, _ in }
                }
                controller.presentTemplate(CPAlertTemplate(titleVariants: ["Which direction?"], actions: [mine, both, cancel]),
                                           animated: true) { _, _ in }
            }
        }
        let police = CPAlertAction(title: "Police", style: .default) { _ in ask("radar") }
        let crash = CPAlertAction(title: "Crash", style: .destructive) { _ in ask("crash") }
        let cancel = CPAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
            self?.controller?.dismissTemplate(animated: true) { _, _ in }
        }
        controller.presentTemplate(CPAlertTemplate(titleVariants: ["What is on the road?"], actions: [police, crash, cancel]),
                                   animated: true) { _, _ in }
    }

    private func sendReport(_ kind: String, bothWays: Bool) {
        controller?.dismissTemplate(animated: true) { [weak self] _, _ in
            guard let self = self else { return }
            guard let fix = self.currentFix(maxAge: 60) else {
                self.alert("GPS unavailable", "Wait for a reliable location and try again."); return
            }
            if !bothWays, fix.course < 0 || fix.speed < 2 {
                self.alert("Direction unknown", "Drive a few metres so NooW knows your direction, or choose Both directions."); return
            }
            NoowAudioPlugin.shared.carPlayReport(kind: kind, at: fix, bothWays: bothWays) { [weak self] ok, message in
                if ok { NoowAudioPlugin.shared.carPlayConfirm(kind == "crash" ? "Crash reported. Thank you." : "Police reported. Thank you.") }
                self?.alert(ok ? "Reported" : "Not sent", message)
            }
        }
    }

    private func openSearch() {
        guard let controller, navigation == nil else { return }
        let searchTemplate = CPSearchTemplate()
        searchTemplate.delegate = self
        controller.pushTemplate(searchTemplate, animated: true) { _, _ in }
    }

    func searchTemplate(_ searchTemplate: CPSearchTemplate, updatedSearchText searchText: String,
                        completionHandler: @escaping ([CPListItem]) -> Void) {
        search?.cancel()
        let id = UUID(); searchID = id
        let term = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard term.count >= 3 else { completionHandler([]); return }
        let request = MKLocalSearch.Request()
        request.naturalLanguageQuery = String(term.prefix(160))
        if let fix = lastFix {
            request.region = MKCoordinateRegion(center: fix.coordinate, latitudinalMeters: 50_000, longitudinalMeters: 50_000)
        }
        let current = MKLocalSearch(request: request); search = current
        current.start { [weak self] response, _ in
            DispatchQueue.main.async {
                guard let self, self.searchID == id, self.controller != nil else { completionHandler([]); return }
                let items = (response?.mapItems ?? []).prefix(8).map { place -> CPListItem in
                    let item = CPListItem(text: place.name ?? "Destination", detailText: place.placemark.title)
                    item.userInfo = place
                    return item
                }
                completionHandler(items)
            }
        }
    }

    func searchTemplate(_ searchTemplate: CPSearchTemplate, selectedResult item: CPListItem,
                        completionHandler: @escaping () -> Void) {
        defer { completionHandler() }
        guard let place = item.userInfo as? MKMapItem else { return }
        rememberPlace(place)
        routeTo(place, from: searchTemplate)
    }

    // v264: the keyboard is blocked by Apple while the car moves, so recent destinations are one tap away.
    private let recentKey = "noow.carplayRecent.v1"

    private func rememberPlace(_ place: MKMapItem) {
        let c = place.placemark.coordinate
        guard CLLocationCoordinate2DIsValid(c) else { return }
        let name = place.name ?? "Destination"
        var list = (UserDefaults.standard.array(forKey: recentKey) as? [[String: Any]]) ?? []
        list.removeAll { ($0["name"] as? String) == name }
        list.insert(["name": name, "detail": place.placemark.title ?? "", "lat": c.latitude, "lon": c.longitude], at: 0)
        UserDefaults.standard.set(Array(list.prefix(12)), forKey: recentKey)
    }

    private func openRecent() {
        guard let controller = controller, navigation == nil else { return }
        let rows = (UserDefaults.standard.array(forKey: recentKey) as? [[String: Any]]) ?? []
        var items: [CPListItem] = []
        for row in rows {
            guard let lat = row["lat"] as? Double, let lon = row["lon"] as? Double else { continue }
            let item = CPListItem(text: row["name"] as? String ?? "Destination", detailText: row["detail"] as? String)
            item.handler = { [weak self] _, done in
                defer { done() }
                guard let self = self, let shown = self.controller?.topTemplate else { return }
                let place = MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lon)))
                place.name = row["name"] as? String
                self.routeTo(place, from: shown)
            }
            items.append(item)
        }
        if items.isEmpty {
            alert("No recent places", "Search once while stopped; your places appear here.")
            return
        }
        let list = CPListTemplate(title: "Recent", sections: [CPListSection(items: items)])
        controller.pushTemplate(list, animated: true) { _, _ in }
    }

    private func routeTo(_ place: MKMapItem, from shown: CPTemplate) {
        guard let fix = currentFix(maxAge: 120) else {
            alert("GPS unavailable", "Wait for a reliable location and try again."); return
        }
        directions?.cancel()
        let id = UUID(); routeID = id
        let origin = MKMapItem(placemark: MKPlacemark(coordinate: fix.coordinate))
        origin.name = "Current location"
        let request = MKDirections.Request()
        request.source = origin; request.destination = place; request.transportType = .automobile
        let calculation = MKDirections(request: request); directions = calculation
        calculation.calculate { [weak self] response, _ in
            DispatchQueue.main.async {
                guard let self = self, self.routeID == id else { return }
                if let r = response?.routes.first, r.distance > 0, r.polyline.pointCount >= 2 {
                    let steps = r.steps.map { NavStep(text: $0.instructions, polyline: $0.polyline) }
                    self.showRoute(NavRoute(distance: r.distance, time: r.expectedTravelTime, polyline: r.polyline,
                                            name: r.name, steps: steps), origin: origin, place: place, shown: shown, id: id)
                    return
                }
                // Apple Maps gives no driving route here: use the same OpenStreetMap router as the phone app.
                self.osrmRoute(from: fix.coordinate, to: place.placemark.coordinate) { [weak self] nav in
                    guard let self = self, self.routeID == id else { return }
                    guard let nav = nav else {
                        self.alert("Route unavailable", "No driving route was returned. Try another destination."); return
                    }
                    self.showRoute(nav, origin: origin, place: place, shown: shown, id: id)
                }
            }
        }
    }

    private func showRoute(_ nav: NavRoute, origin: MKMapItem, place: MKMapItem, shown: CPTemplate, id: UUID) {
        guard routeID == id, controller != nil else { return }
        clearRoute(cancel: true)
        destination = place; route = nav
        let km = String(format: "%.1f km", nav.distance / 1000)
        let mins = "\(Int((nav.time / 60).rounded(.up))) min"
        let choice = CPRouteChoice(summaryVariants: [nav.name.isEmpty ? km : nav.name],
                                   additionalInformationVariants: [km], selectionSummaryVariants: [mins])
        let newTrip = CPTrip(origin: origin, destination: place, routeChoices: [choice])
        trip = newTrip
        map?.addOverlay(nav.polyline)
        following = false
        map?.setVisibleMapRect(nav.polyline.boundingMapRect,
            edgePadding: UIEdgeInsets(top: 45, left: 55, bottom: 45, right: 55), animated: true)
        let present: () -> Void = { [weak self] in
            guard let self = self, self.trip === newTrip else { return }
            self.template?.showTripPreviews([newTrip], textConfiguration: nil)
            self.template?.updateEstimates(self.estimates(nav.distance, nav.time), for: newTrip)
        }
        if controller?.topTemplate === template { present() }
        else { controller?.popToRootTemplate(animated: true) { ok, _ in if ok { present() } } }
    }

    private func osrmRoute(from a: CLLocationCoordinate2D, to b: CLLocationCoordinate2D, done: @escaping (NavRoute?) -> Void) {
        let coords = String(format: "%.6f,%.6f;%.6f,%.6f", a.longitude, a.latitude, b.longitude, b.latitude)
        let hosts = ["https://routing.openstreetmap.de/routed-car/route/v1/driving/",
                     "https://router.project-osrm.org/route/v1/driving/"]
        func attempt(_ i: Int) {
            guard i < hosts.count, let url = URL(string: hosts[i] + coords + "?overview=full&geometries=geojson&steps=true") else {
                DispatchQueue.main.async { done(nil) }; return
            }
            let req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12)
            URLSession.shared.dataTask(with: req) { data, response, _ in
                var result: NavRoute? = nil
                if let res = response as? HTTPURLResponse, res.statusCode == 200, let data = data,
                   let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let routes = obj["routes"] as? [[String: Any]], let r = routes.first {
                    result = NoowCarPlaySceneDelegate.parseOSRM(r)
                }
                if result == nil { attempt(i + 1); return }
                DispatchQueue.main.async { done(result) }
            }.resume()
        }
        attempt(0)
    }

    private static func line(_ geometry: Any?) -> MKPolyline? {
        guard let g = geometry as? [String: Any], let pts = g["coordinates"] as? [[Any]] else { return nil }
        var cs: [CLLocationCoordinate2D] = []
        for p in pts where p.count >= 2 {
            if let lo = (p[0] as? NSNumber)?.doubleValue, let la = (p[1] as? NSNumber)?.doubleValue {
                cs.append(CLLocationCoordinate2D(latitude: la, longitude: lo))
            }
        }
        guard cs.count >= 2 else { return nil }
        return MKPolyline(coordinates: cs, count: cs.count)
    }

    private static func parseOSRM(_ r: [String: Any]) -> NavRoute? {
        guard let dist = (r["distance"] as? NSNumber)?.doubleValue, dist > 0,
              let time = (r["duration"] as? NSNumber)?.doubleValue,
              let whole = line(r["geometry"]) else { return nil }
        var steps: [NavStep] = []
        var name = ""
        for leg in (r["legs"] as? [[String: Any]]) ?? [] {
            for s in (leg["steps"] as? [[String: Any]]) ?? [] {
                guard let pl = line(s["geometry"]) else { continue }
                let road = (s["name"] as? String) ?? ""
                if name.isEmpty, !road.isEmpty { name = road }
                let m = (s["maneuver"] as? [String: Any]) ?? [:]
                steps.append(NavStep(text: instruction(type: m["type"] as? String ?? "", modifier: m["modifier"] as? String ?? "", road: road), polyline: pl))
            }
        }
        return NavRoute(distance: dist, time: time, polyline: whole, name: name, steps: steps)
    }

    private static func instruction(type: String, modifier: String, road: String) -> String {
        let onto = road.isEmpty ? "" : " onto " + road
        let dir: String
        switch modifier {
        case "left": dir = "Turn left"
        case "right": dir = "Turn right"
        case "slight left": dir = "Keep left"
        case "slight right": dir = "Keep right"
        case "sharp left": dir = "Turn sharp left"
        case "sharp right": dir = "Turn sharp right"
        case "uturn": dir = "Make a U-turn"
        default: dir = "Continue"
        }
        switch type {
        case "depart": return road.isEmpty ? "Start" : "Head on " + road
        case "arrive": return "Arrive at your destination"
        case "roundabout", "rotary", "roundabout turn": return "At the roundabout, take the exit" + onto
        case "merge": return "Merge" + onto
        case "on ramp": return "Take the ramp" + onto
        case "off ramp": return "Take the exit" + onto
        case "fork": return (modifier.contains("left") ? "Keep left" : "Keep right") + onto
        case "new name", "continue": return "Continue" + onto
        default: return dir + onto
        }
    }

    func mapTemplate(_ mapTemplate: CPMapTemplate, startedTrip trip: CPTrip, using routeChoice: CPRouteChoice) {
        guard self.trip === trip, let route, let fix = currentFix(maxAge: 60) else {
            alert("GPS unavailable", "Wait for a reliable location and try again."); return
        }
        buildProgressGeometry(route)
        guard routeLength > 0, let start = projection(fix, constrained: false), start.cross <= 60 else {
            clearRoute(cancel: true); alert("Route changed", "Search for a new route from your current location."); return
        }
        lastProgress = start.progress; progressAt = fix.timestamp
        navigation = mapTemplate.startNavigationSession(for: trip)
        mapTemplate.hideTripPreviews()
        following = true
        applyCamera(fix, animated: true)
        NoowAudioPlugin.shared.setCarPlayNavigation(true)
        updateGuidance(fix)
    }

    func mapTemplateDidCancelNavigation(_ mapTemplate: CPMapTemplate) {
        // The system already ended the session.
        navigation = nil; clearRoute(cancel: true)
    }

    private func clearRoute(cancel: Bool) {
        if cancel { navigation?.cancelTrip() } else { navigation?.finishTrip() }
        navigation = nil; maneuver = nil; maneuverIndex = -1
        offRouteFixes = 0; lastProgress = 0; progressAt = nil
        segments.removeAll(); instructions.removeAll(); routeLength = 0
        if let route { map?.removeOverlay(route.polyline) }
        route = nil; trip = nil; destination = nil
        template?.hideTripPreviews()
        NoowAudioPlugin.shared.setCarPlayNavigation(false)
        following = true
        if let fix = lastFix { applyCamera(fix, animated: true) }
    }

    private func buildProgressGeometry(_ route: NavRoute) {
        segments.removeAll(); instructions.removeAll(); routeLength = 0
        for step in route.steps {
            let text = step.text.trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty { instructions.append((routeLength, text)) }
            let p = step.polyline.points()
            guard step.polyline.pointCount > 1 else { continue }
            for i in 1..<step.polyline.pointCount {
                let a = p[i-1], b = p[i], length = a.distance(to: b)
                if length > 0 { segments.append(Segment(a: a,b: b,start: routeLength,length: length)); routeLength += length }
            }
        }
    }

    private func projection(_ fix: CLLocation, constrained: Bool) -> (progress: Double, cross: Double)? {
        let p = MKMapPoint(fix.coordinate)
        let dt = max(1,min(30,fix.timestamp.timeIntervalSince(progressAt ?? fix.timestamp)))
        let advance = max(100,max(0,fix.speed)*dt+100)
        var best: (progress: Double, cross: Double)?
        for s in segments {
            if constrained && (s.start+s.length < lastProgress-40 || s.start > lastProgress+advance) { continue }
            let dx=s.b.x-s.a.x, dy=s.b.y-s.a.y
            let f=max(0,min(1,((p.x-s.a.x)*dx+(p.y-s.a.y)*dy)/(dx*dx+dy*dy)))
            let q=MKMapPoint(x:s.a.x+f*dx,y:s.a.y+f*dy)
            let candidate=(progress:s.start+f*s.length,cross:p.distance(to:q))
            if constrained && (candidate.progress < lastProgress-40 || candidate.progress > lastProgress+advance) { continue }
            if best == nil || candidate.cross < best!.cross { best=candidate }
        }
        return best
    }

    private func estimates(_ distance: Double, _ seconds: Double) -> CPTravelEstimates {
        CPTravelEstimates(distanceRemaining: Measurement(value:max(0,distance),unit:UnitLength.meters),
                          timeRemaining:max(0,seconds))
    }

    private func updateGuidance(_ fix: CLLocation) {
        guard let nav = navigation, let route, let trip else { return }
        guard let p = projection(fix, constrained: true), p.cross <= 60 else {
            offRouteFixes += 1
            // Stop showing stale instructions. Never claim a route recalculation without a route.
            nav.upcomingManeuvers = []
            maneuver = nil; maneuverIndex = -1
            if offRouteFixes >= 3 {
                clearRoute(cancel:true)
                alert("Route lost", "Search for a new route when safe.")
            }
            return
        }
        offRouteFixes = 0; lastProgress = max(lastProgress,p.progress); progressAt = fix.timestamp
        let remaining = max(0,routeLength-lastProgress)
        if remaining <= 25, let destination,
           fix.distance(from: CLLocation(latitude:destination.placemark.coordinate.latitude,
                                         longitude:destination.placemark.coordinate.longitude)) < 45 {
            clearRoute(cancel: false); return
        }
        let secPerMeter = route.time/max(1,routeLength)
        template?.updateEstimates(estimates(remaining,remaining*secPerMeter),for:trip)
        if let index = instructions.firstIndex(where: { $0.distance > lastProgress-5 }) {
            if index != maneuverIndex || maneuver == nil {
                let m = CPManeuver()
                m.instructionVariants = [instructions[index].text]
                maneuver = m; maneuverIndex = index; nav.upcomingManeuvers = [m]
            }
            if let maneuver {
                let d = instructions[index].distance-lastProgress
                nav.updateEstimates(estimates(d,d*secPerMeter),for:maneuver)
            }
        } else { nav.upcomingManeuvers = []; maneuver = nil; maneuverIndex = -1 }
    }

    func mapView(_ mapView: MKMapView, didUpdate userLocation: MKUserLocation) {
        if let fix = userLocation.location { onFix(fix) }
    }

    private func onFix(_ fix: CLLocation) {
        guard let mapView = map, fix.horizontalAccuracy >= 0,
              fix.horizontalAccuracy <= 65, abs(fix.timestamp.timeIntervalSinceNow) < 15 else { return }
        if let lastFix, lastFix.timestamp >= fix.timestamp { return }
        lastFix = fix
        applyCamera(fix, animated: true)
        updateSpeedPanel(fix)
        updateGuidance(fix)
        guard Date().timeIntervalSince(markerRefresh) >= 3 else { return }
        markerRefresh = Date()
        let points = NoowAudioPlugin.shared.carPlayPoints(near: fix)
        let ids = Set(points.map { $0.id })
        for id in Array(markers.keys) where !ids.contains(id) {
            if let marker = markers.removeValue(forKey: id) { mapView.removeAnnotation(marker) }
        }
        for point in points {
            if let marker = markers[point.id] {
                marker.coordinate = CLLocationCoordinate2D(latitude:point.lat,longitude:point.lon)
            } else {
                let marker = MKPointAnnotation()
                marker.coordinate = CLLocationCoordinate2D(latitude:point.lat,longitude:point.lon)
                marker.title = point.title
                markers[point.id] = marker; mapView.addAnnotation(marker)
            }
        }
    }

    func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
        guard let line = overlay as? MKPolyline else { return MKOverlayRenderer(overlay:overlay) }
        let renderer = MKPolylineRenderer(polyline:line); renderer.strokeColor = .systemBlue; renderer.lineWidth = 6
        return renderer
    }

    func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        guard annotation is MKPointAnnotation else { return nil }
        let view = mapView.dequeueReusableAnnotationView(withIdentifier:"road-alert") as? MKMarkerAnnotationView
            ?? MKMarkerAnnotationView(annotation:annotation,reuseIdentifier:"road-alert")
        view.annotation = annotation; view.markerTintColor = .systemRed
        view.glyphImage = UIImage(systemName:"exclamationmark.triangle.fill")
        view.canShowCallout = false
        return view
    }

    private func alert(_ title: String, _ subtitle: String) {
        guard let controller, controller.presentedTemplate == nil else { return }
        let action = CPAlertAction(title:"OK",style:.default) { [weak self] _ in
            self?.controller?.dismissTemplate(animated:true) { _, _ in }
        }
        controller.presentTemplate(CPAlertTemplate(titleVariants:[title+". "+subtitle],actions:[action]),
                                   animated:true) { _, _ in }
    }
}
