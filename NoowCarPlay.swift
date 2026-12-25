// Optional navigation CarPlay scene. Built only for an Apple-approved App ID.
import UIKit
import CarPlay
import MapKit
import CoreLocation

class NoowCarPlaySceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate, CPMapTemplateDelegate,
                               CPSearchTemplateDelegate, MKMapViewDelegate {
    private var controller: CPInterfaceController?
    private var template: CPMapTemplate?
    private var map: MKMapView?
    private var search: MKLocalSearch?
    private var directions: MKDirections?
    private var searchID = UUID()
    private var routeID = UUID()
    private var destination: MKMapItem?
    private var route: MKRoute?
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
        let root = UIViewController()
        root.view = map
        window.rootViewController = root
        self.map = map
        let cp = CPMapTemplate()
        cp.mapDelegate = self
        cp.automaticallyHidesNavigationBar = false
        template = cp
        cp.leadingNavigationBarButtons = [CPBarButton(title: "Search") { [weak self] _ in
            self?.openSearch()
        }]
        let recenter = CPMapButton { [weak self] _ in
            self?.map?.setUserTrackingMode(.followWithHeading, animated: true)
        }
        recenter.image = UIImage(systemName: "location.fill")
        cp.mapButtons = [recenter]
        interfaceController.setRootTemplate(cp, animated: false) { _, _ in }
        map.setUserTrackingMode(.followWithHeading, animated: false)
        NoowAudioPlugin.shared.setCarPlayConnected(true)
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
        searchID = UUID(); routeID = UUID()
        search?.cancel(); directions?.cancel()
        clearRoute(cancel: true)
        map?.delegate = nil
        map?.showsUserLocation = false
        markers.removeAll()
        lastFix = nil; markerRefresh = .distantPast
        map = nil; controller = nil; template = nil
        NoowAudioPlugin.shared.setCarPlayConnected(false)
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
        guard let place = item.userInfo as? MKMapItem, let fix = lastFix,
              abs(fix.timestamp.timeIntervalSinceNow) < 15, fix.horizontalAccuracy <= 50 else {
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
                guard let self, self.routeID == id, self.controller?.topTemplate === searchTemplate else { return }
                guard let route = response?.routes.first, route.distance > 0,
                      route.polyline.pointCount >= 2 else {
                    self.alert("Route unavailable", "No driving route was returned. Try another destination."); return
                }
                self.clearRoute(cancel: true)
                self.destination = place; self.route = route
                let km = String(format: "%.1f km", route.distance/1000)
                let mins = "\(Int((route.expectedTravelTime/60).rounded(.up))) min"
                let choice = CPRouteChoice(summaryVariants: [route.name.isEmpty ? km : route.name],
                                           additionalInformationVariants: [km], selectionSummaryVariants: [mins])
                let trip = CPTrip(origin: origin, destination: place, routeChoices: [choice])
                self.trip = trip
                self.map?.addOverlay(route.polyline)
                self.map?.setVisibleMapRect(route.polyline.boundingMapRect,
                    edgePadding: UIEdgeInsets(top: 45,left: 55,bottom: 45,right: 55), animated: true)
                self.controller?.popToRootTemplate(animated: true) { [weak self] ok, _ in
                    guard let self, ok, self.trip === trip else { return }
                    self.template?.showTripPreviews([trip], textConfiguration: nil)
                    self.template?.updateEstimates(self.estimates(route.distance, route.expectedTravelTime), for: trip)
                }
            }
        }
    }

    func mapTemplate(_ mapTemplate: CPMapTemplate, startedTrip trip: CPTrip, using routeChoice: CPRouteChoice) {
        guard self.trip === trip, let route, let fix = lastFix,
              abs(fix.timestamp.timeIntervalSinceNow) < 15 else { return }
        buildProgressGeometry(route)
        guard routeLength > 0, let start = projection(fix, constrained: false), start.cross <= 60 else {
            clearRoute(cancel: true); alert("Route changed", "Search for a new route from your current location."); return
        }
        lastProgress = start.progress; progressAt = fix.timestamp
        navigation = mapTemplate.startNavigationSession(for: trip)
        mapTemplate.hideTripPreviews()
        map?.setUserTrackingMode(.followWithHeading, animated: true)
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
        map?.setUserTrackingMode(.followWithHeading, animated: true)
    }

    private func buildProgressGeometry(_ route: MKRoute) {
        segments.removeAll(); instructions.removeAll(); routeLength = 0
        for step in route.steps {
            let text = step.instructions.trimmingCharacters(in: .whitespacesAndNewlines)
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
        let secPerMeter = route.expectedTravelTime/max(1,routeLength)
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
        guard let fix = userLocation.location, fix.horizontalAccuracy >= 0,
              fix.horizontalAccuracy <= 50, abs(fix.timestamp.timeIntervalSinceNow) < 15 else { return }
        if let lastFix, lastFix.timestamp >= fix.timestamp { return }
        lastFix = fix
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
