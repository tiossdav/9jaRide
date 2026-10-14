import XCTest
@testable import NinejaCore

/// The map maths the ride screens depend on, and what comes back from the server's map service.
final class MapTests: XCTestCase {
    private let ibadan = MapPoint(7.3775, 3.9470)
    private let lagos = MapPoint(6.5244, 3.3792)
    private func obj(_ s: String) -> JSON { JSON(parsing: s)! }

    func testDistanceBetweenIbadanAndLagosIsAboutOneHundredAndFourteenKm() {
        let km = Routing.haversineKm(ibadan, lagos)
        XCTAssertTrue((110.0...118.0).contains(km), "got \(km)")
    }
    func testDistanceToTheSamePlaceIsZero() { XCTAssertEqual(Routing.haversineKm(ibadan, ibadan), 0, accuracy: 1e-9) }
    func testDistanceIsTheSameBothWays() { XCTAssertEqual(Routing.haversineKm(ibadan, lagos), Routing.haversineKm(lagos, ibadan), accuracy: 1e-9) }

    private let road = [MapPoint(0, 0), MapPoint(0, 1), MapPoint(0, 2)]
    func testCarStartsAtTheStart() { XCTAssertEqual(Routing.pointAt(road, 0), road.first) }
    func testCarEndsAtTheEnd() { XCTAssertEqual(Routing.pointAt(road, 1), road.last) }
    func testCarIsHalfwayAtHalf() { XCTAssertEqual(Routing.pointAt(road, 0.5).lng, 1.0, accuracy: 1e-6) }
    func testCarNeverLeavesTheRoad() {
        XCTAssertEqual(Routing.pointAt(road, -3), road.first)
        XCTAssertEqual(Routing.pointAt(road, 9), road.last)
    }
    func testNoRoadGivesAHarmlessPoint() { XCTAssertEqual(Routing.pointAt([], 0.5), MapPoint(0, 0)) }
    func testASinglePointRoadStaysPut() { XCTAssertEqual(Routing.pointAt([ibadan], 0.7), ibadan) }

    func testGooglesOwnExampleLineDecodes() {
        // the worked example in Google's polyline documentation
        let pts = PolylineCodec.decode("_p~iF~ps|U_ulLnnqC_mqNvxq`@")
        XCTAssertEqual(pts.count, 3)
        XCTAssertEqual(pts[0].lat, 38.5, accuracy: 1e-5); XCTAssertEqual(pts[0].lng, -120.2, accuracy: 1e-5)
        XCTAssertEqual(pts[1].lat, 40.7, accuracy: 1e-5); XCTAssertEqual(pts[1].lng, -120.95, accuracy: 1e-5)
        XCTAssertEqual(pts[2].lat, 43.252, accuracy: 1e-5); XCTAssertEqual(pts[2].lng, -126.453, accuracy: 1e-5)
    }

    func testABrokenLineGivesWhatCouldBeReadAndNeverCrashes() {
        XCTAssertTrue(PolylineCodec.decode("").isEmpty)
        _ = PolylineCodec.decode("_p~iF~ps|U_ulL") // cut off in the middle of a point
    }

    private let fallback = RouteInfo(points: [MapPoint(6.5, 3.3), MapPoint(6.6, 3.4)], distanceM: 15_000, durationS: 3000, estimated: true)

    func testARealRouteIsDrawnAndNotMarkedAsAGuess() {
        for source in ["road", "google", "mapbox"] {
            let r = Routing.parse(obj(#"{"distanceM":5230,"durationS":812,"polyline":"_p~iF~ps|U_ulLnnqC","source":"\#(source)"}"#), fallback: fallback)
            XCTAssertFalse(r.estimated, source)
            XCTAssertEqual(r.points.count, 2)
            XCTAssertEqual(r.distanceM, 5230); XCTAssertEqual(r.durationS, 812)
        }
    }

    func testAnEstimateFromTheServerStaysMarkedAsAGuess() {
        let r = Routing.parse(obj(#"{"distanceM":9000,"durationS":1200,"polyline":null,"source":"estimate"}"#), fallback: fallback)
        XCTAssertTrue(r.estimated)
        XCTAssertEqual(r.points, fallback.points) // a straight line, not an invented road
        XCTAssertEqual(r.distanceM, 9000)
        XCTAssertTrue(Routing.parse(obj(#"{"distanceM":9000,"durationS":1200,"polyline":"_p~iF~ps|U_ulLnnqC","source":"estimate"}"#), fallback: fallback).estimated)
    }

    func testAnUnusableAnswerFallsBackToTheStraightLine() {
        XCTAssertEqual(Routing.parse(obj(#"{"message":"nope"}"#), fallback: fallback), fallback)
    }

    func testPlacesAreReadWithTheirNamesAndDistances() {
        let places = Geocoding.parse(obj(#"""
        {"places":[
          {"id":"a","name":"Computer Village","address":"Ikeja, Lagos, Nigeria","lat":6.5964,"lng":3.3426,"distanceM":2300},
          {"id":"b","name":"KFC","address":"KFC, Ring Road, Ibadan, 200001, Nigeria","lat":7.35,"lng":3.88},
          {"id":"c","name":"No place","address":"x"}]}
        """#))
        XCTAssertEqual(places.count, 2) // the one without a position is dropped
        XCTAssertEqual(places[0].address, "Computer Village, Ikeja, Lagos")
        XCTAssertEqual(places[0].distanceKm!, 2.3, accuracy: 1e-9)
        XCTAssertEqual(places[1].address, "KFC, Ring Road, Ibadan") // the name is not said twice, the country and postcode are dropped
        XCTAssertNil(places[1].distanceKm)
    }

    func testNigerianShortNamesAreExpandedBeforeSearching() {
        XCTAssertEqual(Geocoding.expand("VI"), "Victoria Island, Lagos")
        XCTAssertEqual(Geocoding.expand("KFC Bodija"), "KFC Bodija")
    }

    // the banner of turns
    private let nav = [MapPoint(6.600, 3.35), MapPoint(6.610, 3.35), MapPoint(6.620, 3.35)]
    private var steps: [RouteStep] { [
        RouteStep("Head north on Allen Avenue", at: MapPoint(6.600, 3.35), type: "depart"),
        RouteStep("Turn left onto Obafemi Awolowo Way", at: MapPoint(6.610, 3.35), type: "turn left"),
        RouteStep("You have arrived", at: MapPoint(6.620, 3.35), type: "arrive"),
    ] }

    func testAtTheStartTheFirstInstructionIsShown() {
        XCTAssertEqual(RouteProgress.nextTurn(route: nav, steps: steps, car: MapPoint(6.6000, 3.35))?.instruction, "Head north on Allen Avenue")
    }

    func testOnTheWayTheNextTurnAndItsDistanceAreShown() {
        let t = RouteProgress.nextTurn(route: nav, steps: steps, car: MapPoint(6.6050, 3.35))! // about 555 m before the turn
        XCTAssertEqual(t.instruction, "Turn left onto Obafemi Awolowo Way")
        XCTAssertTrue((520...590).contains(t.distanceM), "distance was \(t.distanceM)")
        XCTAssertEqual(t.type, "turn left")
    }

    func testTheTurnStaysUntilTheCarIsPastItThenTheNextOneShows() {
        XCTAssertEqual(RouteProgress.nextTurn(route: nav, steps: steps, car: MapPoint(6.60995, 3.35))?.instruction, "Turn left onto Obafemi Awolowo Way")
        XCTAssertEqual(RouteProgress.nextTurn(route: nav, steps: steps, car: MapPoint(6.61005, 3.35))?.instruction, "Turn left onto Obafemi Awolowo Way") // GPS jitter must not skip it
        XCTAssertEqual(RouteProgress.nextTurn(route: nav, steps: steps, car: MapPoint(6.6120, 3.35))?.instruction, "You have arrived")
    }

    func testNoStepsOrNoRoadGivesNoBanner() {
        XCTAssertNil(RouteProgress.nextTurn(route: nav, steps: [], car: MapPoint(6.605, 3.35)))
        XCTAssertNil(RouteProgress.nextTurn(route: [], steps: steps, car: MapPoint(6.605, 3.35)))
    }

    func testTheServersStepsAreReadAndOnlyKeptForARealRoute() {
        let json = #"{"distanceM":2200,"durationS":300,"polyline":"_p~iF~ps|U_ulLnnqC","source":"road","steps":[{"instruction":"Turn left","distanceM":500,"lat":6.61,"lng":3.35,"type":"turn left"},{"distanceM":1,"lat":1.0}]}"#
        let r = Routing.parse(JSON(parsing: json)!, fallback: fallback)
        XCTAssertEqual(r.steps.count, 1) // the half-empty one is dropped
        XCTAssertEqual(r.steps[0].instruction, "Turn left")
        let est = Routing.parse(JSON(parsing: json.replacingOccurrences(of: "\"road\"", with: "\"estimate\""))!, fallback: fallback)
        XCTAssertTrue(est.steps.isEmpty)
    }

    // following a car along its road: an L-shaped road, 1 km north then 1 km east
    private let start = MapPoint(6.5000, 3.3500)
    private var corner: MapPoint { MapPoint(6.5000 + 1000 / 111_195.0, 3.3500) }
    private var end: MapPoint { MapPoint(corner.lat, 3.3500 + 1000 / (111_195.0 * cos(corner.lat * .pi / 180))) }
    private var ell: [MapPoint] { [start, corner, end] }

    func testTheRoadIsTwoKilometres() { XCTAssertEqual(RouteProgress.lengthM(ell), 2000, accuracy: 5) }

    func testACarOnTheRoadIsOnIt() {
        let fix = RouteProgress.locate(ell, MapPoint(start.lat + 500 / 111_195.0, start.lng))!
        XCTAssertLessThan(fix.offRouteM, 1)
        XCTAssertEqual(fix.remainingM, 1500, accuracy: 5)
        XCTAssertEqual(fix.ahead.count, 3) // where the car is, the corner, the end
    }

    func testAReadingBesideTheRoadIsMovedOntoIt() {
        let beside = MapPoint(start.lat + 300 / 111_195.0, start.lng - 20 / (111_195.0 * cos(start.lat * .pi / 180)))
        let fix = RouteProgress.locate(ell, beside)!
        XCTAssertEqual(fix.offRouteM, 20, accuracy: 1)
        XCTAssertEqual(fix.onRoad.lng, start.lng, accuracy: 1e-6)
        XCTAssertEqual(fix.remainingM, 1700, accuracy: 5)
    }

    func testACarThatTookAnotherWayIsOffRoute() {
        XCTAssertGreaterThan(RouteProgress.locate(ell, MapPoint(start.lat - 0.005, start.lng - 0.005))!.offRouteM, RouteProgress.offRouteM)
    }

    func testPastTheCornerOnlyTheLastLegIsAhead() {
        let fix = RouteProgress.locate(ell, MapPoint(corner.lat, (corner.lng + end.lng) / 2))!
        XCTAssertEqual(fix.remainingM, 500, accuracy: 5)
        XCTAssertEqual(fix.ahead.count, 2)
    }

    func testNoRoadNoFix() { XCTAssertNil(RouteProgress.locate([start], start)) }

    func testTimeLeftShrinksWithTheRoad() {
        XCTAssertEqual(RouteProgress.minutesLeft(routeDurationS: 600, routeLengthM: 2000, remainingM: 2000), 10)
        XCTAssertEqual(RouteProgress.minutesLeft(routeDurationS: 600, routeLengthM: 2000, remainingM: 1000), 5)
        XCTAssertEqual(RouteProgress.minutesLeft(routeDurationS: 600, routeLengthM: 2000, remainingM: 0), 1)
    }
}
