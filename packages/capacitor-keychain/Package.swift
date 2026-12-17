// swift-tools-version: 5.9
import PackageDescription

// Package, product and podspec names must equal what the Capacitor CLI derives
// from the npm name (@qesto/capacitor-keychain → QestoCapacitorKeychain):
// `cap sync ios` writes `.product(name: "QestoCapacitorKeychain", package:
// "QestoCapacitorKeychain")` into ios/App/CapApp-SPM/Package.swift.
let package = Package(
    name: "QestoCapacitorKeychain",
    platforms: [.iOS(.v16)],
    products: [
        .library(
            name: "QestoCapacitorKeychain",
            targets: ["QestoKeychainPlugin"])
    ],
    dependencies: [
        // Same source and floor as the official Capacitor 9 plugins.
        .package(url: "https://github.com/ionic-team/capacitor.git", from: "9.0.0")
    ],
    targets: [
        .target(
            name: "QestoKeychainPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor")
            ],
            path: "ios/Sources/QestoKeychainPlugin")
    ]
)
