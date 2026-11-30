// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "NyteKit",
    platforms: [
        .iOS(.v18),
        .macOS(.v15),
    ],
    products: [
        .library(name: "NyteKit", targets: ["NyteKit"]),
    ],
    targets: [
        .target(
            name: "NyteKit",
            swiftSettings: [
                .enableUpcomingFeature("ExistentialAny"),
            ]
        ),
        .testTarget(
            name: "NyteKitTests",
            dependencies: ["NyteKit"]
        ),
    ]
)
