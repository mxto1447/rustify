#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    rustify_lib::perf::configure_webview_environment();

    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .max_blocking_threads(4)
        .thread_stack_size(512 * 1024)
        .enable_all()
        .build()
        .expect("failed to initialize compact async runtime");

    tauri::async_runtime::set(runtime.handle().clone());
    rustify_lib::run();
}
