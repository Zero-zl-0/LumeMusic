#[cfg(target_os = "macos")]
fn link_mobile_extras() {
    if matches!(
        std::env::var("CARGO_CFG_TARGET_OS").as_deref(),
        Ok("ios")
    ) {
        let manifest =
            std::path::PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
        tauri_utils::build::link_apple_library("mobileextras", manifest.join("ios"));
    }
}

#[cfg(not(target_os = "macos"))]
fn link_mobile_extras() {}

fn main() {
    link_mobile_extras();
    tauri_build::build()
}
