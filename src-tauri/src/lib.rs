#[cfg(desktop)]
mod desktop;
mod diagnostics;
mod downloads;
#[cfg(windows)]
mod frame;
mod http_proxy;
#[cfg(desktop)]
mod migrate;
#[cfg(mobile)]
mod mobile;
mod platform;
mod playback;
mod update;
#[cfg(desktop)]
use tauri::Manager;

#[cfg(desktop)]
fn setup_desktop(app: &tauri::App) -> tauri::Result<()> {
    use tauri::{
        menu::{Menu, MenuItem},
        tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    };
    #[cfg(windows)]
    if let Some(win) = app.get_webview_window("main") {
        // No system backdrop (Mica/Acrylic): the page paints its own rounded
        // shell, and transparent corners must show the desktop instead of a
        // light system backdrop.
        if let Err(e) = frame::fit_to_monitor(&win) {
            diagnostics::record(
                diagnostics::Level::Warn,
                diagnostics::Area::App,
                "窗口尺寸适配失败，已尝试居中",
                String::new(),
            );
            eprintln!("Window sizing unavailable: {e}");
            let _ = win.center();
        }
        frame::attach(&win);
        win.show()?;
        let _ = win.set_focus();
    }
    let open = MenuItem::with_id(app, "open", "显示 LumeMusic", true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &exit])?;
    fn show(app: &tauri::AppHandle) {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.show();
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    }
    let mut tray = TrayIconBuilder::new()
        .tooltip("LumeMusic")
        .menu(&menu)
        .show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.on_menu_event(|app, event| match event.id().as_ref() {
        "open" => show(app),
        "quit" => app.exit(0),
        _ => {}
    })
    .on_tray_icon_event(|tray, event| {
        if matches!(
            event,
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
        ) {
            show(tray.app_handle());
        }
    })
    .build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(desktop)]
    migrate::migrate_legacy_data();
    let app = tauri::Builder::default()
        .setup(|app| {
            diagnostics::init(app);
            #[cfg(desktop)]
            setup_desktop(app)?;
            Ok(())
        })
        .manage(http_proxy::Requests::default())
        .manage(playback::Streams::default())
        .register_asynchronous_uri_scheme_protocol("lumeaudio", playback::serve)
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_sql::Builder::default().build());
    #[cfg(mobile)]
    let app = app
        .plugin(mobile::extras_plugin())
        .manage(downloads::Downloads::default())
        .manage(update::UpdateState::default())
        .invoke_handler(tauri::generate_handler![
            http_proxy::cloud_request,
            diagnostics::append_logs,
            diagnostics::read_logs,
            diagnostics::clear_logs,
            http_proxy::http_proxy,
            http_proxy::cancel_request,
            http_proxy::media_bytes,
            playback::open_audio,
            playback::close_audio,
            playback::whole_audio,
            mobile::open_platform,
            mobile::open_link,
            mobile::platform_lists,
            mobile::platform_daily,
            mobile::platform_login,
            mobile::download_audio,
            mobile::cancel_download,
            mobile::download_directory,
            mobile::save_export,
            mobile::update_check,
            mobile::update_download,
            mobile::update_install,
            mobile::playback_state,
            mobile::mobile_audio,
            mobile::open_playback_settings,
            mobile::lyric_state
        ]);
    #[cfg(desktop)]
    let app = app
        .manage(downloads::Downloads::default())
        .manage(update::UpdateState::default())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            http_proxy::cloud_request,
            diagnostics::append_logs,
            diagnostics::read_logs,
            diagnostics::clear_logs,
            http_proxy::http_proxy,
            http_proxy::cancel_request,
            http_proxy::media_bytes,
            playback::open_audio,
            playback::close_audio,
            playback::whole_audio,
            desktop::open_platform,
            desktop::platform_lists,
            desktop::platform_daily,
            desktop::platform_login,
            desktop::caption_window,
            desktop::save_export,
            desktop::open_link,
            downloads::download_audio,
            downloads::cancel_download,
            downloads::download_directory,
            update::update_check,
            update::update_download,
            update::update_install
        ])
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.app_handle().exit(0)
            }
        });
    let context = tauri::generate_context!();
    #[cfg(windows)]
    let context = {
        let mut config = context;
        if let Some(main) = config
            .config_mut()
            .app
            .windows
            .iter_mut()
            .find(|w| w.label == "main")
        {
            // Only show the main window after sizing and clipping its client area.
            main.visible = false;
            main.shadow = false;
        }
        config
    };
    app.run(context).expect("LumeMusic 启动失败");
}
