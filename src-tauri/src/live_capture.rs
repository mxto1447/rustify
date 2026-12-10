#[cfg(windows)]
mod win_impl {
    use image::codecs::jpeg::JpegEncoder;
    use image::ExtendedColorType;
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, BOOL, HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, ReleaseDC, SelectObject, SetStretchBltMode, StretchBlt, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HALFTONE, SRCCOPY,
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

    const PW_RENDERFULLCONTENT: PRINT_WINDOW_FLAGS = PRINT_WINDOW_FLAGS(2);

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

    pub fn find_wallpaper_hwnd() -> Option<isize> {
        let mut ctx = SearchCtx {
            best_hwnd: None,
            best_area: 0,
        };
        unsafe {
            let _ = EnumWindows(Some(enum_top_proc), LPARAM(&mut ctx as *mut SearchCtx as isize));
        }
        ctx.best_hwnd.map(|h| h.0 as isize)
    }

    pub fn capture_wallpaper_jpeg(max_width: u32) -> Option<Vec<u8>> {
        let hwnd_raw = find_wallpaper_hwnd()?;
        let hwnd = HWND(hwnd_raw as *mut core::ffi::c_void);

        unsafe {
            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect).is_err() {
                return None;
            }
            let src_w = rect.right - rect.left;
            let src_h = rect.bottom - rect.top;
            if src_w <= 0 || src_h <= 0 {
                return None;
            }

            let dst_w = if src_w as u32 > max_width {
                max_width as i32
            } else {
                src_w
            };
            let dst_h = ((src_h as f64 / src_w as f64) * dst_w as f64).round().max(1.0) as i32;

            let screen_dc = GetDC(HWND::default());
            if screen_dc.is_invalid() {
                return None;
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

            let result = if captured {
                let dst_dc = CreateCompatibleDC(screen_dc);
                let dst_bmp = CreateCompatibleBitmap(screen_dc, dst_w, dst_h);
                let old_dst = SelectObject(dst_dc, dst_bmp);

                let _ = SetStretchBltMode(dst_dc, HALFTONE);
                let stretch_ok = StretchBlt(
                    dst_dc, 0, 0, dst_w, dst_h, src_dc, 0, 0, src_w, src_h, SRCCOPY,
                )
                .as_bool();

                let jpeg = if stretch_ok {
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

                    let mut bgra = vec![0u8; (dst_w as usize) * (dst_h as usize) * 4];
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
                        let mut rgb = Vec::with_capacity((dst_w as usize) * (dst_h as usize) * 3);
                        let mut non_black: usize = 0;
                        let total_pixels = (dst_w as usize) * (dst_h as usize);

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
                            let mut out = Vec::with_capacity(64 * 1024);
                            let mut enc = JpegEncoder::new_with_quality(&mut out, 82);
                            if enc
                                .encode(&rgb, dst_w as u32, dst_h as u32, ExtendedColorType::Rgb8)
                                .is_ok()
                            {
                                Some(out)
                            } else {
                                None
                            }
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                } else {
                    None
                };

                SelectObject(dst_dc, old_dst);
                let _ = DeleteObject(dst_bmp);
                let _ = DeleteDC(dst_dc);
                jpeg
            } else {
                None
            };

            SelectObject(src_dc, old_src);
            let _ = DeleteObject(src_bmp);
            let _ = DeleteDC(src_dc);
            let _ = ReleaseDC(HWND::default(), screen_dc);

            result
        }
    }
}

#[cfg(windows)]
pub use win_impl::{capture_wallpaper_jpeg, find_wallpaper_hwnd};

#[cfg(not(windows))]
pub fn find_wallpaper_hwnd() -> Option<isize> {
    None
}

#[cfg(not(windows))]
pub fn capture_wallpaper_jpeg(_max_width: u32) -> Option<Vec<u8>> {
    None
}
