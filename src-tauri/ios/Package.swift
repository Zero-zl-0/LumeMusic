// swift-tools-version:5.5
import PackageDescription

let package = Package(
  name: "mobileextras",
  platforms: [
    .iOS(.v15),
  ],
  products: [
    .library(
      name: "mobileextras",
      type: .static,
      targets: ["mobileextras"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "tauri-api")
  ],
  targets: [
    .target(
      name: "mobileextras",
      dependencies: [
        .byName(name: "Tauri")
      ],
      path: "Sources")
  ]
)
