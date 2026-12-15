use tauri::{LogicalSize, Manager, Size};

#[tauri::command]
fn set_compact_mode(app: tauri::AppHandle, compact: bool) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        let size = if compact {
            LogicalSize::new(420.0, 720.0)
        } else {
            LogicalSize::new(1060.0, 760.0)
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
        .expect("error while running Lemon Quick");
}
