// swift-tools-version:5.9
import PackageDescription

// One package, four parts:
//   NinejaCore  shared logic: the API client, money and text formats, routes, wallet top-ups, chat. Plain Swift.
//   RiderKit    everything the rider app decides (sign-in, booking, the ride in progress, wallet). Plain Swift.
//   DriverKit   everything the driver app decides (application, going online, offers, trips, earnings). Plain Swift.
//   NinejaUI    SwiftUI building blocks both apps share (colours, buttons, maps, the payment page). Apple platforms only.
// The first three import only Foundation and Observation, so they build and their tests run on a Mac AND in a Linux container. The screens that use
// SwiftUI, CoreLocation, MapKit and the camera live in the two app folders and talk to these parts through small protocols.
let package = Package(
    name: "Ninejaride",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "NinejaCore", targets: ["NinejaCore"]),
        .library(name: "RiderKit", targets: ["RiderKit"]),
        .library(name: "DriverKit", targets: ["DriverKit"]),
        .library(name: "NinejaUI", targets: ["NinejaUI"]),
    ],
    dependencies: [
        // Google Maps for the apps' map (NinejaUI/MapPanel). Only built for iPhone; the logic targets stay plain Swift.
        // Held to the 11.1 line because Google's Driver SDK 11.1 is built for exactly that Maps and Navigation version (see ios/project.yml).
        .package(url: "https://github.com/googlemaps/ios-maps-sdk", .upToNextMinor(from: "11.1.1")),
    ],
    targets: [
        .target(name: "NinejaCore"),
        .target(name: "RiderKit", dependencies: ["NinejaCore"]),
        .target(name: "DriverKit", dependencies: ["NinejaCore"]),
        .target(name: "NinejaUI", dependencies: ["NinejaCore", .product(name: "GoogleMaps", package: "ios-maps-sdk", condition: .when(platforms: [.iOS]))]),
        .testTarget(name: "NinejaCoreTests", dependencies: ["NinejaCore"]),
        .testTarget(name: "RiderKitTests", dependencies: ["RiderKit", "NinejaCore"]),
        .testTarget(name: "DriverKitTests", dependencies: ["DriverKit", "NinejaCore"]),
    ]
)
