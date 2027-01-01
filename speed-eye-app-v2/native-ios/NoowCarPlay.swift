// Optional navigation CarPlay scene. Built only for an Apple-approved App ID.
import UIKit
import CarPlay
import MapKit
import CoreLocation

class NoowCarPlaySceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate, CPMapTemplateDelegate,
                               CPSearchTemplateDelegate, CPSessionConfigurationDelegate, MKMapViewDelegate, CLLocationManagerDelegate {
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
    // v306: when the map does not follow the car (route overview), the 2D/3D button becomes a "back to my car" button
    private var following = true { didSet { if oldValue != following { updateTopButtons() } } }
    private var askedStill = Set<String>()
    private var stillClosest: [String: Double] = [:]
    private var camDistance: Double = 650
    // v293: some cars block the keyboard while driving; an open keyboard is closed by itself
    private var session: CPSessionConfiguration?
    private var searchIdle: Timer?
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
        sign.font = UIFont.systemFont(ofSize: 12, weight: .heavy)
        sign.textColor = .black
        sign.backgroundColor = .white
        sign.layer.cornerRadius = 15
        sign.layer.borderWidth = 3
        sign.layer.borderColor = UIColor.systemRed.cgColor
        sign.clipsToBounds = true
        sign.adjustsFontSizeToFitWidth = true
        sign.text = "?"
        let speed = UILabel()
        speed.translatesAutoresizingMaskIntoConstraints = false
        speed.textAlignment = .center
        speed.font = UIFont.monospacedDigitSystemFont(ofSize: 12, weight: .heavy)
        speed.textColor = .white
        speed.backgroundColor = UIColor(white: 0.07, alpha: 0.92)
        speed.layer.cornerRadius = 15
        speed.layer.borderWidth = 2
        speed.layer.borderColor = UIColor.black.cgColor
        speed.clipsToBounds = true
        speed.adjustsFontSizeToFitWidth = true
        speed.text = "0"
        map.addSubview(sign)
        map.addSubview(speed)
        NSLayoutConstraint.activate([
            sign.widthAnchor.constraint(equalToConstant: 30), sign.heightAnchor.constraint(equalToConstant: 30),
            speed.widthAnchor.constraint(equalToConstant: 30), speed.heightAnchor.constraint(equalToConstant: 30),
            sign.leadingAnchor.constraint(equalTo: map.safeAreaLayoutGuide.leadingAnchor, constant: 8),
            sign.bottomAnchor.constraint(equalTo: map.safeAreaLayoutGuide.bottomAnchor, constant: -22),
            speed.leadingAnchor.constraint(equalTo: sign.trailingAnchor, constant: 5),
            speed.bottomAnchor.constraint(equalTo: sign.bottomAnchor)
        ])
        limitLabel = sign
        speedLabel = speed
        let cp = CPMapTemplate()
        cp.mapDelegate = self
        cp.automaticallyHidesNavigationBar = false
        cp.hidesButtonsWithNavigationBar = false
        template = cp
        // v293: Apple allows 4 buttons at the bottom right and 2 + 2 on top. Police, Crash, Parking and Deals are at the bottom right.
        let police = CPMapButton { [weak self] _ in self?.home { self?.askDirection("radar") } }
        police.image = NoowCarPlaySceneDelegate.barImage("👮", color: nil)
        let crash = CPMapButton { [weak self] _ in self?.home { self?.askDirection("crash") } }
        crash.image = NoowCarPlaySceneDelegate.barImage("💥", color: nil)
        let parking = CPMapButton { [weak self] _ in self?.home { self?.openParking() } }
        parking.image = NoowCarPlaySceneDelegate.barImage("P", color: UIColor(red: 0.04, green: 0.35, blue: 0.80, alpha: 1))
        let deals = CPMapButton { [weak self] _ in self?.home { self?.openDeals() } }
        deals.image = NoowCarPlaySceneDelegate.barImage("D", color: UIColor(red: 0.82, green: 0.02, blue: 0.18, alpha: 1))
        cp.mapButtons = [police, crash, parking, deals]
        updateTopButtons()
        interfaceController.setRootTemplate(cp, animated: false) { _, _ in }
        map.setUserTrackingMode(.none, animated: false)
        following = true
        NoowAudioPlugin.shared.setCarPlayConnected(true)
        session = CPSessionConfiguration(delegate: self)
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
        speedLabel = nil; limitLabel = nil
        searchIdle?.invalidate(); searchIdle = nil
        session = nil
        map = nil; controller = nil; template = nil
        NoowAudioPlugin.shared.setCarPlayConnected(false)
    }

    // icon for the top bar: takes the colour of the bar, so it is visible by day and by night
    private static func topImage(_ symbol: String) -> UIImage {
        let config = UIImage.SymbolConfiguration(pointSize: 14, weight: .bold)
        let picture = UIImage(systemName: symbol, withConfiguration: config) ?? UIImage()
        return picture.withRenderingMode(.alwaysTemplate)
    }

    // small picture for a map button: an emoji, or a white letter on a coloured square
    private static func barImage(_ text: String, color: UIColor?) -> UIImage {
        let size = CGSize(width: 22, height: 22)
        let picture = UIGraphicsImageRenderer(size: size).image { _ in
            if let color = color {
                color.setFill()
                UIBezierPath(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: 5).fill()
            }
            let font = color == nil ? UIFont.systemFont(ofSize: 18) : UIFont.systemFont(ofSize: 15, weight: .heavy)
            let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: UIColor.white]
            let word = text as NSString
            let t = word.size(withAttributes: attrs)
            word.draw(at: CGPoint(x: (size.width - t.width) / 2, y: (size.height - t.height) / 2), withAttributes: attrs)
        }
        return picture.withRenderingMode(.alwaysOriginal)
    }

    // top buttons: search (or stop while navigating), 2D/3D, -, +. The map always follows the car, so no arrow is needed.
    private func updateTopButtons() {
        guard let template = template else { return }
        let first: CPBarButton
        if navigation == nil {
            first = CPBarButton(image: NoowCarPlaySceneDelegate.topImage("magnifyingglass")) { [weak self] _ in self?.home { self?.openPlaces() } }
        } else {
            first = CPBarButton(image: NoowCarPlaySceneDelegate.topImage("xmark")) { [weak self] _ in self?.clearRoute(cancel: true) }
        }
        let view = CPBarButton(image: NoowCarPlaySceneDelegate.topImage(!following ? "location.fill" : (is3D ? "view.2d" : "view.3d"))) { [weak self] _ in
            guard let self = self else { return }
            if self.following { self.is3D.toggle() }
            self.following = true
            if let fix = self.lastFix { self.applyCamera(fix, animated: true) }
            self.updateTopButtons()
        }
        let zoomOut = CPBarButton(image: NoowCarPlaySceneDelegate.topImage("minus")) { [weak self] _ in self?.zoom(by: 1.7) }
        let zoomIn = CPBarButton(image: NoowCarPlaySceneDelegate.topImage("plus")) { [weak self] _ in self?.zoom(by: 1 / 1.7) }
        template.leadingNavigationBarButtons = [first, view]
        template.trailingNavigationBarButtons = [zoomIn, zoomOut]
    }

    // every button first closes what is still open (a list, the keyboard or a message)
    private func home(_ then: @escaping () -> Void) {
        guard let controller = controller else { return }
        let toMap: () -> Void = { [weak self] in
            guard let self = self, let controller = self.controller else { return }
            self.stopSearch()
            if controller.topTemplate === self.template { then(); return }
            controller.popToRootTemplate(animated: false) { _, _ in then() }
        }
        if controller.presentedTemplate != nil {
            controller.dismissTemplate(animated: false) { _, _ in toMap() }
        } else { toMap() }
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
        // v310: ≈50 (legal value in a settlement) or an approximate phone value shows grey with ≈; the alarm ignores it
        let limit = NoowAudioPlugin.shared.carPlayLimit(at: fix)   // real limit only: the red "too fast" disc
        if let shown = NoowAudioPlugin.shared.carPlayShownLimit(at: fix) {
            limitLabel?.text = shown.1 ? "≈\(shown.0)" : "\(shown.0)"
            limitLabel?.layer.borderColor = shown.1 ? UIColor.systemGray.cgColor : UIColor.systemRed.cgColor
        } else {
            limitLabel?.text = "?"
            limitLabel?.layer.borderColor = UIColor.systemGray.cgColor
        }
        let over = limit != nil && kmh > (limit ?? 999)
        // v293: too fast = black disc, red ring and red number, the same as on the phone (never a white ring)
        let red = UIColor(red: 1, green: 0.19, blue: 0.24, alpha: 1)
        speedLabel?.backgroundColor = over ? UIColor(red: 0.047, green: 0.047, blue: 0.063, alpha: 1) : UIColor(white: 0.07, alpha: 0.92)
        speedLabel?.textColor = over ? red : .white
        speedLabel?.layer.borderColor = over ? red.cgColor : UIColor.black.cgColor
    }

    private func zoom(by factor: Double) {
        camDistance = min(40_000, max(180, camDistance * factor))
        following = true
        if let fix = lastFix { applyCamera(fix, animated: true) }
    }

    // v269: the driver says which side of the road it is on, so reports do not mix the two directions
    private func askDirection(_ kind: String) {
        guard let controller = controller, controller.presentedTemplate == nil else { return }
        let mine = CPAlertAction(title: "My direction", style: .default) { [weak self] _ in self?.sendReport(kind, bothWays: false) }
        let both = CPAlertAction(title: "Both directions", style: .default) { [weak self] _ in self?.sendReport(kind, bothWays: true) }
        let cancel = CPAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
            self?.controller?.dismissTemplate(animated: true) { _, _ in }
        }
        let title = kind == "crash" ? "Crash: which direction?" : "Police: which direction?"
        controller.presentTemplate(CPAlertTemplate(titleVariants: [title], actions: [mine, both, cancel]), animated: true) { _, _ in }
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
        guard let controller = controller, navigation == nil else { return }
        if session?.limitedUserInterfaces.contains(.keyboard) == true {
            alert("Keyboard is blocked while driving", "Stop the car, or choose a recent place."); return
        }
        let searchTemplate = CPSearchTemplate()
        searchTemplate.delegate = self
        controller.pushTemplate(searchTemplate, animated: true) { [weak self] ok, _ in if ok { self?.keepSearchOpen() } }
    }

    // nobody types for 45 seconds: the keyboard goes away by itself
    private func keepSearchOpen() {
        searchIdle?.invalidate()
        searchIdle = Timer.scheduledTimer(withTimeInterval: 45, repeats: false) { [weak self] _ in self?.closeKeyboard() }
    }

    private func stopSearch() {
        searchIdle?.invalidate(); searchIdle = nil
        search?.cancel(); search = nil
        searchID = UUID()
    }

    private func closeKeyboard() {
        guard let controller = controller, controller.topTemplate is CPSearchTemplate else { return }
        stopSearch()
        controller.popToRootTemplate(animated: true) { _, _ in }
    }

    func sessionConfiguration(_ sessionConfiguration: CPSessionConfiguration,
                              limitedUserInterfacesChanged limitedUserInterfaces: CPLimitableUserInterface) {
        if limitedUserInterfaces.contains(.keyboard) { closeKeyboard() }
    }

    func searchTemplateSearchButtonPressed(_ searchTemplate: CPSearchTemplate) { keepSearchOpen() }

    func searchTemplate(_ searchTemplate: CPSearchTemplate, updatedSearchText searchText: String,
                        completionHandler: @escaping ([CPListItem]) -> Void) {
        keepSearchOpen()
        search?.cancel()
        let id = UUID(); searchID = id
        let term = String(searchText.trimmingCharacters(in: .whitespacesAndNewlines).prefix(160))
        guard term.count >= 2 else {
            completionHandler(recentPlaces().prefix(8).map { resultItem($0) }); return
        }
        let finish: ([MKMapItem]) -> Void = { [weak self] places in
            guard let self = self, self.searchID == id, self.controller != nil else { completionHandler([]); return }
            if places.isEmpty { completionHandler([CPListItem(text: "No place found", detailText: "Try another name")]); return }
            completionHandler(places.prefix(8).map { self.resultItem($0) })
        }
        // a short pause, so that not every letter asks the server. Every letter gets its answer, or the keyboard would wait.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
            guard let self = self, self.searchID == id else { completionHandler([]); return }
            let request = MKLocalSearch.Request()
            request.naturalLanguageQuery = term
            let near = self.currentFix(maxAge: 600)
            if let fix = near {
                request.region = MKCoordinateRegion(center: fix.coordinate, latitudinalMeters: 50_000, longitudinalMeters: 50_000)
            }
            let current = MKLocalSearch(request: request)
            self.search = current
            current.start { [weak self] response, _ in
                DispatchQueue.main.async {
                    guard let self = self, self.searchID == id else { completionHandler([]); return }
                    let found = response?.mapItems ?? []
                    if !found.isEmpty { finish(found); return }
                    self.photonSearch(term, near: near?.coordinate, done: finish)
                }
            }
        }
    }

    private func resultItem(_ place: MKMapItem) -> CPListItem {
        let item = CPListItem(text: place.name ?? "Destination", detailText: place.placemark.title)
        item.userInfo = place
        return item
    }

    // Apple knows few places in Kosovo: then ask the same OpenStreetMap search as the phone app
    private func photonSearch(_ term: String, near: CLLocationCoordinate2D?, done: @escaping ([MKMapItem]) -> Void) {
        var parts = URLComponents()
        parts.scheme = "https"; parts.host = "photon.komoot.io"; parts.path = "/api/"
        var query = [URLQueryItem(name: "limit", value: "8"), URLQueryItem(name: "q", value: term)]
        if let c = near {
            query.append(URLQueryItem(name: "lat", value: String(format: "%.4f", c.latitude)))
            query.append(URLQueryItem(name: "lon", value: String(format: "%.4f", c.longitude)))
        }
        parts.queryItems = query
        getJSON(parts.url) { reply in
            let features = ((reply as? [String: Any])?["features"] as? [[String: Any]]) ?? []
            var places: [MKMapItem] = []
            for f in features {
                guard let geometry = f["geometry"] as? [String: Any], let xy = geometry["coordinates"] as? [Any], xy.count >= 2,
                      let lon = (xy[0] as? NSNumber)?.doubleValue, let lat = (xy[1] as? NSNumber)?.doubleValue else { continue }
                let info = (f["properties"] as? [String: Any]) ?? [:]
                let street = (info["street"] as? String) ?? ""
                let city = (info["city"] as? String) ?? (info["country"] as? String) ?? ""
                let name = (info["name"] as? String) ?? (street.isEmpty ? city : street)
                guard !name.isEmpty else { continue }
                let item = MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lon)))
                item.name = (city.isEmpty || city == name) ? name : name + ", " + city
                places.append(item)
            }
            done(places)
        }
    }

    private func getJSON(_ url: URL?, done: @escaping (Any?) -> Void) {
        guard let url = url else { done(nil); return }
        let req = URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 10)
        URLSession.shared.dataTask(with: req) { data, response, _ in
            var value: Any? = nil
            if let res = response as? HTTPURLResponse, res.statusCode == 200, let data = data, data.count < 5_000_000 {
                value = try? JSONSerialization.jsonObject(with: data)
            }
            DispatchQueue.main.async { done(value) }
        }.resume()
    }

    func searchTemplate(_ searchTemplate: CPSearchTemplate, selectedResult item: CPListItem,
                        completionHandler: @escaping () -> Void) {
        defer { completionHandler() }
        guard let place = item.userInfo as? MKMapItem else { return }
        stopSearch()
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

    private func recentPlaces() -> [MKMapItem] {
        let rows = (UserDefaults.standard.array(forKey: recentKey) as? [[String: Any]]) ?? []
        var places: [MKMapItem] = []
        for row in rows {
            guard let lat = row["lat"] as? Double, let lon = row["lon"] as? Double else { continue }
            let place = MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lon)))
            place.name = row["name"] as? String
            places.append(place)
        }
        return places
    }

    // v293: one list for "where to": type a name, or a recent place. It has Apple's back button.
    private func openPlaces() {
        guard let controller = controller, navigation == nil else { return }
        let type = CPListItem(text: "Type a place or address", detailText: nil,
                              image: UIImage(systemName: "keyboard"))
        type.handler = { [weak self] _, done in
            done()
            self?.openSearch()
        }
        var sections = [CPListSection(items: [type])]
        let recent = recentPlaces().map { placeItem($0, detail: nil) }
        if !recent.isEmpty { sections.append(CPListSection(items: recent, header: "Recent", sectionIndexTitle: nil)) }
        controller.pushTemplate(CPListTemplate(title: "Where to?", sections: sections), animated: true) { _, _ in }
    }

    private func placeItem(_ place: MKMapItem, detail: String?) -> CPListItem {
        let item = CPListItem(text: place.name ?? "Destination", detailText: detail)
        item.handler = { [weak self] _, done in
            done()
            guard let self = self, let shown = self.controller?.topTemplate else { return }
            self.routeTo(place, from: shown)
        }
        return item
    }

    private struct NearPlace { let name: String; let detail: String; let coordinate: CLLocationCoordinate2D; let meters: Double }

    private func openNear(_ title: String, _ empty: String, load: @escaping (CLLocation, @escaping ([NearPlace]) -> Void) -> Void) {
        guard let controller = controller else { return }
        guard let fix = currentFix(maxAge: 120) else {
            alert("GPS unavailable", "Wait for a reliable location and try again."); return
        }
        let list = CPListTemplate(title: title, sections: [])
        list.emptyViewTitleVariants = ["Searching…"]
        controller.pushTemplate(list, animated: true) { _, _ in }
        load(fix) { [weak self, weak list] found in
            guard let self = self, let list = list else { return }
            let rows = found.sorted { $0.meters < $1.meters }.prefix(12).map { p -> CPListItem in
                let place = MKMapItem(placemark: MKPlacemark(coordinate: p.coordinate))
                place.name = p.name
                let away = p.meters < 1000 ? "\(Int((p.meters / 10).rounded()) * 10) m" : String(format: "%.1f km", p.meters / 1000)
                return self.placeItem(place, detail: p.detail.isEmpty ? away : away + " · " + p.detail)
            }
            list.emptyViewTitleVariants = [empty]
            list.updateSections(rows.isEmpty ? [] : [CPListSection(items: rows)])
        }
    }

    private static func near(_ fix: CLLocation, name: String, detail: String, lat: Any?, lon: Any?, within: Double) -> NearPlace? {
        guard let la = (lat as? NSNumber)?.doubleValue, let lo = (lon as? NSNumber)?.doubleValue else { return nil }
        let meters = fix.distance(from: CLLocation(latitude: la, longitude: lo))
        guard meters <= within else { return nil }
        return NearPlace(name: name, detail: detail, coordinate: CLLocationCoordinate2D(latitude: la, longitude: lo), meters: meters)
    }

    // the same parkings as on the phone: OpenStreetMap and the ones drivers added, within 500 m
    private func openParking() {
        openNear("Parking", "No parking within 500 m") { [weak self] fix, done in
            guard let self = self else { done([]); return }
            let at = String(format: "%.4f,%.4f", fix.coordinate.latitude, fix.coordinate.longitude)
            let question = "[out:json][timeout:10];nwr[\"amenity\"=\"parking\"][\"access\"!=\"private\"](around:500," + at + ");out center 60;"
            let body: [String: Any] = ["p_lat": fix.coordinate.latitude, "p_lon": fix.coordinate.longitude, "p_radius": 500]
            let price: (String) -> String = { $0 == "free" || $0 == "no" ? "Free" : ($0 == "paid" || $0 == "yes" ? "Paid" : "") }
            NoowAudioPlugin.shared.carPlayRPC("noow_get_community_parking", body) { [weak self] reply in
                guard let self = self else { return }
                var found: [NearPlace] = []
                for row in (reply as? [[String: Any]]) ?? [] {
                    if let p = NoowCarPlaySceneDelegate.near(fix, name: (row["name"] as? String) ?? "Parking", detail: price((row["fee"] as? String) ?? ""),
                                                             lat: row["lat"], lon: row["lon"], within: 500) { found.append(p) }
                }
                self.overpass(question, host: 0) { rows in
                    for row in rows {
                        let tags = (row["tags"] as? [String: Any]) ?? [:]
                        let center = (row["center"] as? [String: Any]) ?? row
                        if let p = NoowCarPlaySceneDelegate.near(fix, name: (tags["name"] as? String) ?? "Parking", detail: price((tags["fee"] as? String) ?? ""),
                                                                 lat: center["lat"], lon: center["lon"], within: 500) { found.append(p) }
                    }
                    done(found)
                }
            }
        }
    }

    private func overpass(_ question: String, host: Int, done: @escaping ([[String: Any]]) -> Void) {
        let hosts = ["overpass-api.de", "overpass.private.coffee"]
        guard host < hosts.count else { done([]); return }
        var parts = URLComponents()
        parts.scheme = "https"; parts.host = hosts[host]; parts.path = "/api/interpreter"
        parts.queryItems = [URLQueryItem(name: "data", value: question)]
        getJSON(parts.url) { [weak self] reply in
            if let rows = (reply as? [String: Any])?["elements"] as? [[String: Any]] { done(rows); return }
            guard let self = self else { done([]); return }
            self.overpass(question, host: host + 1, done: done)
        }
    }

    private func openDeals() {
        openNear("Deals", "No deals within 3 km") { fix, done in
            let body: [String: Any] = ["p_lat": (fix.coordinate.latitude * 1000).rounded() / 1000,
                                       "p_lon": (fix.coordinate.longitude * 1000).rounded() / 1000, "p_radius": 3000]
            NoowAudioPlugin.shared.carPlayRPC("noow_get_deals", body) { reply in
                var found: [NearPlace] = []
                for row in (reply as? [[String: Any]]) ?? [] {
                    let offer = (row["offer_label"] as? String) ?? ""
                    let title = (row["title"] as? String) ?? ""
                    let detail = [offer, title].filter { !$0.isEmpty }.joined(separator: " · ")
                    if let p = NoowCarPlaySceneDelegate.near(fix, name: (row["business_name"] as? String) ?? "Deal", detail: detail,
                                                             lat: row["lat"], lon: row["lon"], within: 3000) { found.append(p) }
                }
                done(found)
            }
        }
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
        updateTopButtons()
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
        updateTopButtons()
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

    func mapViewDidChangeVisibleRegion(_ mapView: MKMapView) { turnCar(mapView) }   // v310: arrow stays on the road while the map turns
    func mapView(_ mapView: MKMapView, didUpdate userLocation: MKUserLocation) {
        if let fix = userLocation.location { onFix(fix) }
    }

    private func onFix(_ fix: CLLocation) {
        guard let mapView = map, fix.horizontalAccuracy >= 0,
              fix.horizontalAccuracy <= 65, abs(fix.timestamp.timeIntervalSinceNow) < 15 else { return }
        if let lastFix, lastFix.timestamp >= fix.timestamp { return }
        lastFix = fix
        if fix.course >= 0 && fix.speed > 1.5 { carCourse = fix.course }   // slow / standing: keep the last direction
        applyCamera(fix, animated: true)
        turnCar(mapView)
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
        askStillThere(fix, points)
    }

    // v306: "Police still here?" on the car screen when you pass a report of another driver (once per report).
    // Yes keeps it for the others, No removes it. Your own reports are never asked about. Goes away by itself after 10 s.
    private func askStillThere(_ fix: CLLocation, _ points: [NoowPoint]) {
        guard let controller = controller, controller.presentedTemplate == nil else { return }
        var best: NoowPoint? = nil
        var bestD = Double.greatestFiniteMagnitude
        for p in points where !p.fixed && !p.local && (p.kind == "radar" || p.kind == "police" || p.kind == "crash") {
            if askedStill.contains(p.id) || NoowAudioPlugin.shared.carPlayIsOwn(p.id) { continue }
            let d = fix.distance(from: CLLocation(latitude: p.lat, longitude: p.lon))
            if d > 600 { stillClosest[p.id] = nil; continue }
            let c = min(stillClosest[p.id] ?? d, d)
            stillClosest[p.id] = c
            let atSpot = d <= 60 || (c <= 150 && d > c + 25)
            if atSpot && d < bestD { best = p; bestD = d }
        }
        guard let pick = best else { return }
        askedStill.insert(pick.id)
        let question = pick.kind == "crash" ? "Crash still here?" : "Police still here?"
        let yes = CPAlertAction(title: "Yes", style: .default) { [weak self] _ in
            NoowAudioPlugin.shared.carPlayVote(id: pick.id, stillThere: true, at: fix)
            self?.controller?.dismissTemplate(animated: true) { _, _ in }
        }
        let no = CPAlertAction(title: "No", style: .destructive) { [weak self] _ in
            NoowAudioPlugin.shared.carPlayVote(id: pick.id, stillThere: false, at: fix)
            if let self = self, let marker = self.markers.removeValue(forKey: pick.id) { self.map?.removeAnnotation(marker) }
            self?.controller?.dismissTemplate(animated: true) { _, _ in }
        }
        let box = CPAlertTemplate(titleVariants: [question], actions: [yes, no])
        controller.presentTemplate(box, animated: true) { _, _ in }
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self, weak box] in
            guard let self = self, let box = box, self.controller?.presentedTemplate === box else { return }
            self.controller?.dismissTemplate(animated: true) { _, _ in }
        }
    }

    func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
        guard let line = overlay as? MKPolyline else { return MKOverlayRenderer(overlay:overlay) }
        let renderer = MKPolylineRenderer(polyline:line); renderer.strokeColor = .systemBlue; renderer.lineWidth = 6
        return renderer
    }

    // v310: the car is NooW's red arrow, as on the phone. Apple's default blue dot draws a GPS-accuracy halo that grew
    // and pulsed like a wave in town centres (weak GPS between buildings) and showed only a dot when driving slowly.
    private var carView: MKAnnotationView?
    private var carCourse: CLLocationDirection = -1
    private static let carArrow: UIImage = {
        let size = CGSize(width: 34, height: 40)
        return UIGraphicsImageRenderer(size: size).image { ctx in
            let p = UIBezierPath()
            p.move(to: CGPoint(x: 17, y: 2)); p.addLine(to: CGPoint(x: 32, y: 37))
            p.addLine(to: CGPoint(x: 17, y: 29)); p.addLine(to: CGPoint(x: 2, y: 37)); p.close()
            ctx.cgContext.setShadow(offset: CGSize(width: 0, height: 1), blur: 3, color: UIColor.black.withAlphaComponent(0.55).cgColor)
            UIColor(red: 0.91, green: 0.2, blue: 0.29, alpha: 1).setFill(); p.fill()
            ctx.cgContext.setShadow(offset: .zero, blur: 0, color: nil)
            UIColor.white.setStroke(); p.lineWidth = 2.5; p.lineJoinStyle = .round; p.stroke()
        }
    }()
    private func turnCar(_ mapView: MKMapView) {
        guard let v = carView else { return }
        let rel = carCourse >= 0 ? carCourse - mapView.camera.heading : 0
        v.transform = CGAffineTransform(rotationAngle: CGFloat(rel * .pi / 180))
    }
    func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        if annotation is MKUserLocation {
            let v = mapView.dequeueReusableAnnotationView(withIdentifier: "noow-car") ?? MKAnnotationView(annotation: annotation, reuseIdentifier: "noow-car")
            v.annotation = annotation; v.image = Self.carArrow; v.canShowCallout = false
            v.centerOffset = .zero; v.displayPriority = .required; v.zPriority = .max
            carView = v; turnCar(mapView)
            return v
        }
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
        let box = CPAlertTemplate(titleVariants:[title+". "+subtitle],actions:[action])
        controller.presentTemplate(box, animated:true) { _, _ in }
        // v293: the message goes away by itself
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self, weak box] in
            guard let self = self, let box = box, self.controller?.presentedTemplate === box else { return }
            self.controller?.dismissTemplate(animated: true) { _, _ in }
        }
    }
}
