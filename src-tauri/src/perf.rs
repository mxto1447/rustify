use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};

static WINDOW_VISIBLE: AtomicBool = AtomicBool::new(true);
static WINDOW_FOCUSED: AtomicBool = AtomicBool::new(true);

pub fn is_window_visible() -> bool {
    WINDOW_VISIBLE.load(Ordering::Relaxed)
}

pub fn set_window_visible(visible: bool) {
    WINDOW_VISIBLE.store(visible, Ordering::Relaxed);
}

pub fn is_window_focused() -> bool {
    WINDOW_FOCUSED.load(Ordering::Relaxed)
}

pub fn set_window_focused(focused: bool) {
    WINDOW_FOCUSED.store(focused, Ordering::Relaxed);
}

/// Configure WebView2 Chromium engine flags before initialization to minimize
/// process count, V8 heap growth, GPU/disk caches, and background services
/// while keeping WebAudio, HTML5 video, iframes, and fetch 100% intact.
pub fn configure_webview_environment() {
    #[cfg(windows)]
    {
        if std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_none() {
            let flags = [
                "--enable-low-end-device-mode",
                "--renderer-process-limit=1",
                "--process-per-site",
                "--num-raster-threads=1",
                "--gpu-rasterization-msaa-sample-count=0",
                "--disable-gpu-shader-disk-cache",
                "--enable-features=NetworkServiceInProcess2",
                "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate,OptimizationHints,MediaRouter,DialMediaRouteProvider,AutofillServerCommunication,CertificateTransparencyComponentUpdater,InterestFeedContentSuggestions,SpareRendererForSitePerProcess,AudioServiceOutOfProcess,CalculateNativeWinOcclusion",
                "--disable-background-networking",
                "--disable-component-update",
                "--disable-domain-reliability",
                "--disable-sync",
                "--disable-extensions",
                "--disable-breakpad",
                "--disk-cache-size=8388608",
                "--media-cache-size=8388608",
                "--js-flags=--max-old-space-size=32 --optimize-for-size",
            ]
            .join(" ");
            std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", flags);
        }
    }
}

#[cfg(windows)]
mod win_perf {
    use super::HashSet;
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows::core::PWSTR;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::Threading::{QueryFullProcessImageNameW, PROCESS_NAME_WIN32};

    const TH32CS_SNAPPROCESS: u32 = 0x00000002;
    const PROCESS_TERMINATE_RIGHT: u32 = 0x0001;
    const PROCESS_SET_QUOTA_RIGHT: u32 = 0x0100;
    const PROCESS_QUERY_LIMITED_INFO_RIGHT: u32 = 0x1000;
    const PROCESS_MEMORY_PRIORITY_CLASS: i32 = 0;
    const MEMORY_PRIORITY_LOW: u32 = 2;
    const MEMORY_PRIORITY_NORMAL: u32 = 5;
    const PROCESS_POWER_THROTTLING_CLASS: i32 = 4;
    const PROCESS_POWER_THROTTLING_CURRENT_VERSION: u32 = 1;
    const PROCESS_POWER_THROTTLING_EXECUTION_SPEED: u32 = 0x1;

    #[repr(C)]
    struct MemoryPriorityInformation {
        memory_priority: u32,
    }

    #[repr(C)]
    struct ProcessEntry32W {
        dw_size: u32,
        cnt_usage: u32,
        th32_process_id: u32,
        th32_default_heap_id: usize,
        th32_module_id: u32,
        cnt_threads: u32,
        th32_parent_process_id: u32,
        pc_pri_class_base: i32,
        dw_flags: u32,
        sz_exe_file: [u16; 260],
    }

    #[repr(C)]
    struct ProcessPowerThrottlingState {
        version: u32,
        control_mask: u32,
        state_mask: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(
            dw_desired_access: u32,
            b_inherit_handle: i32,
            dw_process_id: u32,
        ) -> *mut core::ffi::c_void;
        fn TerminateProcess(h_process: *mut core::ffi::c_void, u_exit_code: u32) -> i32;
        fn CloseHandle(h_object: *mut core::ffi::c_void) -> i32;

        fn SetProcessWorkingSetSize(
            h_process: *mut core::ffi::c_void,
            dw_minimum_working_set_size: usize,
            dw_maximum_working_set_size: usize,
        ) -> i32;

        fn SetProcessInformation(
            h_process: *mut core::ffi::c_void,
            process_information_class: i32,
            process_information: *const core::ffi::c_void,
            process_information_size: u32,
        ) -> i32;

        fn CreateToolhelp32Snapshot(dw_flags: u32, th32_process_id: u32) -> *mut core::ffi::c_void;
        fn Process32FirstW(
            h_snapshot: *mut core::ffi::c_void,
            lppe: *mut ProcessEntry32W,
        ) -> i32;
        fn Process32NextW(
            h_snapshot: *mut core::ffi::c_void,
            lppe: *mut ProcessEntry32W,
        ) -> i32;
    }

    fn current_process_raw() -> *mut core::ffi::c_void {
        (-1isize) as *mut core::ffi::c_void
    }

    fn invalid_handle_raw() -> *mut core::ffi::c_void {
        (-1isize) as *mut core::ffi::c_void
    }

    fn entry_exe_lower(entry: &ProcessEntry32W) -> String {
        let len = entry
            .sz_exe_file
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(entry.sz_exe_file.len());
        OsString::from_wide(&entry.sz_exe_file[..len])
            .to_string_lossy()
            .to_lowercase()
    }

    fn snapshot_processes() -> Vec<(u32, u32, String)> {
        let mut out = Vec::new();
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap.is_null() || snap == invalid_handle_raw() {
                return out;
            }
            let mut entry: ProcessEntry32W = std::mem::zeroed();
            entry.dw_size = std::mem::size_of::<ProcessEntry32W>() as u32;

            if Process32FirstW(snap, &mut entry) != 0 {
                loop {
                    out.push((
                        entry.th32_process_id,
                        entry.th32_parent_process_id,
                        entry_exe_lower(&entry),
                    ));
                    if Process32NextW(snap, &mut entry) == 0 {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }
        out
    }

    pub fn trim_working_set(include_children: bool, skip_audio_engine: bool) {
        unsafe {
            let _ = SetProcessWorkingSetSize(current_process_raw(), usize::MAX, usize::MAX);
        }
        if !include_children {
            return;
        }

        let root_pid = std::process::id();
        let procs = snapshot_processes();
        let mut tree_pids: HashSet<u32> = HashSet::new();
        tree_pids.insert(root_pid);

        // Propagate parent -> child across WebView2 / helper process tree
        for _ in 0..4 {
            let mut added = false;
            for &(pid, ppid, _) in &procs {
                if pid != 0 && tree_pids.contains(&ppid) && tree_pids.insert(pid) {
                    added = true;
                }
            }
            if !added {
                break;
            }
        }

        for (pid, _, name) in procs {
            if pid == root_pid || !tree_pids.contains(&pid) {
                continue;
            }
            if skip_audio_engine && name == "soloist.exe" {
                continue;
            }
            unsafe {
                let raw = OpenProcess(PROCESS_SET_QUOTA_RIGHT, 0, pid);
                if !raw.is_null() {
                    let _ = SetProcessWorkingSetSize(raw, usize::MAX, usize::MAX);
                    let _ = CloseHandle(raw);
                }
            }
        }
    }

    pub fn set_eco_qos(enabled: bool) {
        let state = ProcessPowerThrottlingState {
            version: PROCESS_POWER_THROTTLING_CURRENT_VERSION,
            control_mask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
            state_mask: if enabled {
                PROCESS_POWER_THROTTLING_EXECUTION_SPEED
            } else {
                0
            },
        };
        let mem_prio = MemoryPriorityInformation {
            memory_priority: if enabled {
                MEMORY_PRIORITY_LOW
            } else {
                MEMORY_PRIORITY_NORMAL
            },
        };
        unsafe {
            let _ = SetProcessInformation(
                current_process_raw(),
                PROCESS_POWER_THROTTLING_CLASS,
                (&state as *const ProcessPowerThrottlingState).cast(),
                std::mem::size_of::<ProcessPowerThrottlingState>() as u32,
            );
            let _ = SetProcessInformation(
                current_process_raw(),
                PROCESS_MEMORY_PRIORITY_CLASS,
                (&mem_prio as *const MemoryPriorityInformation).cast(),
                std::mem::size_of::<MemoryPriorityInformation>() as u32,
            );
        }
    }

    pub fn is_any_process_running(targets_lower: &[&str]) -> bool {
        for (_, _, name) in snapshot_processes() {
            if targets_lower.iter().any(|t| *t == name) {
                return true;
            }
        }
        false
    }

    pub fn terminate_pid_if_matches(pid: u32, expected_exe_lower: &str) -> bool {
        if pid == 0 {
            return false;
        }
        unsafe {
            let raw = OpenProcess(
                PROCESS_QUERY_LIMITED_INFO_RIGHT | PROCESS_TERMINATE_RIGHT,
                0,
                pid,
            );
            if raw.is_null() {
                return false;
            }
            let handle = HANDLE(raw);
            let mut buf = [0u16; 512];
            let mut size = buf.len() as u32;
            let matched = if QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut size,
            )
            .is_ok()
            {
                let full = OsString::from_wide(&buf[..size as usize])
                    .to_string_lossy()
                    .to_lowercase();
                full.rsplit(['\\', '/']).next() == Some(expected_exe_lower)
            } else {
                false
            };

            let killed = if matched {
                TerminateProcess(raw, 1) != 0
            } else {
                false
            };
            let _ = CloseHandle(raw);
            killed
        }
    }
}

pub fn trim_working_set(include_children: bool, skip_audio_engine: bool) {
    #[cfg(windows)]
    win_perf::trim_working_set(include_children, skip_audio_engine);
    #[cfg(not(windows))]
    let _ = (include_children, skip_audio_engine);
}

pub fn set_eco_qos(enabled: bool) {
    #[cfg(windows)]
    win_perf::set_eco_qos(enabled);
    #[cfg(not(windows))]
    let _ = enabled;
}

pub fn is_any_process_running(targets_lower: &[&str]) -> bool {
    #[cfg(windows)]
    {
        win_perf::is_any_process_running(targets_lower)
    }
    #[cfg(not(windows))]
    {
        let _ = targets_lower;
        false
    }
}

pub fn terminate_pid_if_matches(pid: u32, expected_exe_lower: &str) -> bool {
    #[cfg(windows)]
    {
        win_perf::terminate_pid_if_matches(pid, expected_exe_lower)
    }
    #[cfg(not(windows))]
    {
        let _ = (pid, expected_exe_lower);
        false
    }
}
