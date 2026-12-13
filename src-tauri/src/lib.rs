use tauri::{LogicalSize, Manager, Size};

#[tauri::command]
fn set_compact_mode(app: tauri::AppHandle, compact: bool, with_tube: bool) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        let size = if compact {
            let width = if with_tube { 520.0 } else { 400.0 };
            LogicalSize::new(width, 720.0)
        } else {
            LogicalSize::new(1240.0, 780.0)
        };
        window
            .set_size(Size::Logical(size))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn set_always_on_top(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window
            .set_always_on_top(enabled)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![set_compact_mode, set_always_on_top])
        .run(tauri::generate_context!())
        .expect("error while running Lemon Timelines Chat");
}
