pub enum LiveFrameOutcome {
    Frame { bytes: Vec<u8>, etag: String },
    Unchanged { etag: String },
    Empty,
}

#[cfg(windows)]
mod win_impl {
    use super::LiveFrameOutcome;
    use image::codecs::jpeg::JpegEncoder;
    use image::ExtendedColorType;
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use std::sync::atomic::{AtomicIsize, Ordering};
    use std::sync::Mutex;
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, BOOL, HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, ReleaseDC, SelectObject, StretchBlt, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        DIB_RGB_COLORS, SRCCOPY,
    };
    use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, EnumWindows, GetClassNameW, GetWindowRect, GetWindowThreadProcessId,
        IsWindowVisible,
    };

    #[link(name = "gdi32")]
    extern "system" {
        fn SetStretchBltMode(hdc: *mut core::ffi::c_void, mode: i32) -> i32;
    }
    const STRETCH_COLORONCOLOR: i32 = 3;

    const PW_RENDERFULLCONTENT: PRINT_WINDOW_FLAGS = PRINT_WINDOW_FLAGS(2);

    static CACHED_WALLPAPER_HWND: AtomicIsize = AtomicIsize::new(0);

    #[derive(Default)]
    struct CaptureScratch {
        bgra: Vec<u8>,
        rgb: Vec<u8>,
    }

    static SCRATCH: Mutex<CaptureScratch> = Mutex::new(CaptureScratch {
        bgra: Vec::new(),
        rgb: Vec::new(),
    });

    pub fn release_capture_buffers() {
        if let Ok(mut guard) = SCRATCH.lock() {
            guard.bgra = Vec::new();
            guard.rgb = Vec::new();
        }
    }

    fn process_name_for_pid(pid: u32) -> Option<String> {
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 512];
            let mut size = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut size,
            )
            .is_ok();
            let _ = CloseHandle(handle);
            if !ok {
                return None;
            }
            let full = OsString::from_wide(&buf[..size as usize])
                .to_string_lossy()
                .to_lowercase();
            full.rsplit(['\\', '/']).next().map(|s| s.to_string())
        }
    }

    fn class_name(hwnd: HWND) -> String {
        unsafe {
            let mut buf = [0u16; 256];
            let len = GetClassNameW(hwnd, &mut buf);
            if len > 0 {
                String::from_utf16_lossy(&buf[..len as usize])
            } else {
                String::new()
            }
        }
    }

    struct SearchCtx {
        best_hwnd: Option<HWND>,
        best_area: i64,
    }

    fn check_candidate(hwnd: HWND, ctx: &mut SearchCtx) {
        unsafe {
            if !IsWindowVisible(hwnd).as_bool() {
                return;
            }
            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect).is_err() {
                return;
            }
            let w = (rect.right - rect.left) as i64;
            let h = (rect.bottom - rect.top) as i64;
            if w < 320 || h < 200 {
                return;
            }

            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 {
                return;
            }
            if let Some(name) = process_name_for_pid(pid) {
                if name == "wallpaper64.exe"
                    || name == "wallpaper32.exe"
                    || name == "webwallpaper32.exe"
                {
                    let area = w * h;
                    if area > ctx.best_area {
                        ctx.best_area = area;
                        ctx.best_hwnd = Some(hwnd);
                    }
                }
            }
        }
    }

    unsafe extern "system" fn enum_child_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut SearchCtx);
        check_candidate(hwnd, ctx);
        BOOL(1)
    }

    unsafe extern "system" fn enum_top_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut SearchCtx);
        let cls = class_name(hwnd);
        if cls == "WorkerW" || cls == "Progman" {
            let _ = EnumChildWindows(hwnd, Some(enum_child_proc), lparam);
        } else {
            check_candidate(hwnd, ctx);
        }
        BOOL(1)
    }

    fn is_valid_cached_hwnd(raw: isize) -> bool {
        if raw == 0 {
            return false;
        }
        unsafe {
            let hwnd = HWND(raw as *mut core::ffi::c_void);
            if !IsWindowVisible(hwnd).as_bool() {
                return false;
            }
            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect).is_err() {
                return false;
            }
            (rect.right - rect.left) >= 320 && (rect.bottom - rect.top) >= 200
        }
    }

    pub fn find_wallpaper_hwnd() -> Option<isize> {
        let cached = CACHED_WALLPAPER_HWND.load(Ordering::Relaxed);
        if is_valid_cached_hwnd(cached) {
            return Some(cached);
        }

        let mut ctx = SearchCtx {
            best_hwnd: None,
            best_area: 0,
        };
        unsafe {
            let _ = EnumWindows(Some(enum_top_proc), LPARAM(&mut ctx as *mut SearchCtx as isize));
        }
        let found = ctx.best_hwnd.map(|h| h.0 as isize);
        CACHED_WALLPAPER_HWND.store(found.unwrap_or(0), Ordering::Relaxed);
        found
    }

    fn fast_frame_hash(bgra: &[u8], width: usize, height: usize) -> u64 {
        let mut hash: u64 = 0xcbf29ce484222325;
        let stride = ((bgra.len() / 4) / 512).max(1) * 4;
        hash ^= (width as u64) << 16 ^ (height as u64);
        let mut idx = 0usize;
        while idx + 2 < bgra.len() {
            // Quantize low noise bits (& 0xFC) so identical scenes with 1-bit DWM dither don't re-encode
            let sample = ((bgra[idx] & 0xFC) as u64)
                | (((bgra[idx + 1] & 0xFC) as u64) << 8)
                | (((bgra[idx + 2] & 0xFC) as u64) << 16);
            hash ^= sample;
            hash = hash.wrapping_mul(0x100000001b3);
            idx += stride;
        }
        hash
    }

    pub fn capture_wallpaper_frame(max_width: u32, prev_etag: Option<&str>) -> LiveFrameOutcome {
        let Some(hwnd_raw) = find_wallpaper_hwnd() else {
            return LiveFrameOutcome::Empty;
        };
        let hwnd = HWND(hwnd_raw as *mut core::ffi::c_void);

        unsafe {
            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect).is_err() {
                CACHED_WALLPAPER_HWND.store(0, Ordering::Relaxed);
                return LiveFrameOutcome::Empty;
            }
            let src_w = rect.right - rect.left;
            let src_h = rect.bottom - rect.top;
            if src_w <= 0 || src_h <= 0 {
                return LiveFrameOutcome::Empty;
            }

            let dst_w = if src_w as u32 > max_width {
                max_width as i32
            } else {
                src_w
            };
            let dst_h = ((src_h as f64 / src_w as f64) * dst_w as f64).round().max(1.0) as i32;

            let screen_dc = GetDC(HWND::default());
            if screen_dc.is_invalid() {
                return LiveFrameOutcome::Empty;
            }

            let src_dc = CreateCompatibleDC(screen_dc);
            let src_bmp = CreateCompatibleBitmap(screen_dc, src_w, src_h);
            let old_src = SelectObject(src_dc, src_bmp);

            // Try PrintWindow with PW_RENDERFULLCONTENT first (captures DX/DWM surfaces behind other windows)
            let mut captured = PrintWindow(hwnd, src_dc, PW_RENDERFULLCONTENT).as_bool();
            if !captured {
                let win_dc = GetDC(hwnd);
                if !win_dc.is_invalid() {
                    captured = BitBlt(src_dc, 0, 0, src_w, src_h, win_dc, 0, 0, SRCCOPY).is_ok();
                    let _ = ReleaseDC(hwnd, win_dc);
                }
            }

            let outcome = if captured {
                let dst_dc = CreateCompatibleDC(screen_dc);
                let dst_bmp = CreateCompatibleBitmap(screen_dc, dst_w, dst_h);
                let old_dst = SelectObject(dst_dc, dst_bmp);

                let _ = SetStretchBltMode(dst_dc.0, STRETCH_COLORONCOLOR);
                let stretch_ok = StretchBlt(
                    dst_dc, 0, 0, dst_w, dst_h, src_dc, 0, 0, src_w, src_h, SRCCOPY,
                )
                .as_bool();

                let frame_res = if stretch_ok {
                    let mut bmi = BITMAPINFO {
                        bmiHeader: BITMAPINFOHEADER {
                            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                            biWidth: dst_w,
                            biHeight: -dst_h, // top-down DIB
                            biPlanes: 1,
                            biBitCount: 32,
                            biCompression: BI_RGB.0,
                            ..Default::default()
                        },
                        ..Default::default()
                    };

                    let total_pixels = (dst_w as usize) * (dst_h as usize);
                    let needed_bgra = total_pixels * 4;
                    let mut guard = SCRATCH.lock().unwrap_or_else(|e| e.into_inner());
                    let CaptureScratch {
                        ref mut bgra,
                        ref mut rgb,
                    } = *guard;
                    if bgra.len() != needed_bgra {
                        bgra.resize(needed_bgra, 0);
                    }

                    let lines = GetDIBits(
                        dst_dc,
                        dst_bmp,
                        0,
                        dst_h as u32,
                        Some(bgra.as_mut_ptr() as *mut core::ffi::c_void),
                        &mut bmi,
                        DIB_RGB_COLORS,
                    );

                    if lines > 0 {
                        let etag = format!("\"{:016x}\"", fast_frame_hash(bgra, dst_w as usize, dst_h as usize));
                        if prev_etag == Some(etag.as_str()) {
                            LiveFrameOutcome::Unchanged { etag }
                        } else {
                            rgb.clear();
                            let needed_rgb = total_pixels * 3;
                            if rgb.capacity() < needed_rgb {
                                rgb.reserve(needed_rgb - rgb.capacity());
                            }
                            let mut non_black: usize = 0;

                            for chunk in bgra.chunks_exact(4) {
                                let b = chunk[0];
                                let g = chunk[1];
                                let r = chunk[2];
                                if r > 4 || g > 4 || b > 4 {
                                    non_black += 1;
                                }
                                rgb.push(r);
                                rgb.push(g);
                                rgb.push(b);
                            }

                            // Reject completely black frames (e.g., Wallpaper Engine paused or exclusive swapchain)
                            if non_black * 100 >= total_pixels {
                                let mut out = Vec::with_capacity(32 * 1024);
                                let quality = if dst_w <= 640 { 72 } else { 78 };
                                let mut enc = JpegEncoder::new_with_quality(&mut out, quality);
                                if enc
                                    .encode(rgb, dst_w as u32, dst_h as u32, ExtendedColorType::Rgb8)
                                    .is_ok()
                                {
                                    LiveFrameOutcome::Frame { bytes: out, etag }
                                } else {
                                    LiveFrameOutcome::Empty
                                }
                            } else {
                                LiveFrameOutcome::Empty
                            }
                        }
                    } else {
                        LiveFrameOutcome::Empty
                    }
                } else {
                    LiveFrameOutcome::Empty
                };

                SelectObject(dst_dc, old_dst);
                let _ = DeleteObject(dst_bmp);
                let _ = DeleteDC(dst_dc);
                frame_res
            } else {
                LiveFrameOutcome::Empty
            };

            SelectObject(src_dc, old_src);
            let _ = DeleteObject(src_bmp);
            let _ = DeleteDC(src_dc);
            let _ = ReleaseDC(HWND::default(), screen_dc);

            outcome
        }
    }
}

#[cfg(windows)]
pub use win_impl::{capture_wallpaper_frame, find_wallpaper_hwnd, release_capture_buffers};

#[cfg(not(windows))]
pub fn find_wallpaper_hwnd() -> Option<isize> {
    None
}

#[cfg(not(windows))]
pub fn release_capture_buffers() {}

#[cfg(not(windows))]
pub fn capture_wallpaper_frame(_max_width: u32, _prev_etag: Option<&str>) -> LiveFrameOutcome {
    LiveFrameOutcome::Empty
}
