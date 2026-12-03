// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "NoiseRepBLE",
    platforms: [
        .iOS(.v15),
        .macOS(.v12)
    ],
    products: [
        .library(
            name: "NoiseRepBLE",
            targets: ["NoiseRepBLE"]
        )
    ],
    targets: [
        .target(
            name: "NoiseRepBLE",
            path: "Sources/NoiseRepBLE"
        )
    ]
)
