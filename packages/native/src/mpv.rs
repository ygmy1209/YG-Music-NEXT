use std::ffi::{CStr, CString, c_char, c_double, c_int, c_ulong, c_void};
use std::path::{Path, PathBuf};
use std::ptr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Instant;

use libloading::Library;

// ==================== libmpv C ABI 常量（对齐 mpv/client.h & mpv/render.h v2.6） ====================

const MPV_FORMAT_NONE: c_int = 0;
const MPV_FORMAT_STRING: c_int = 1;
const MPV_FORMAT_FLAG: c_int = 3;
const MPV_FORMAT_INT64: c_int = 4;
const MPV_FORMAT_DOUBLE: c_int = 5;

const MPV_EVENT_NONE: c_int = 0;
const MPV_EVENT_SHUTDOWN: c_int = 1;
const MPV_EVENT_END_FILE: c_int = 7;
const MPV_EVENT_FILE_LOADED: c_int = 8;
const MPV_EVENT_VIDEO_RECONFIG: c_int = 17;
const MPV_EVENT_PLAYBACK_RESTART: c_int = 21;
const MPV_EVENT_PROPERTY_CHANGE: c_int = 22;

const MPV_END_FILE_REASON_EOF: c_int = 0;
const MPV_END_FILE_REASON_STOP: c_int = 2;
const MPV_END_FILE_REASON_QUIT: c_int = 3;
const MPV_END_FILE_REASON_ERROR: c_int = 4;
const MPV_END_FILE_REASON_REDIRECT: c_int = 5;

const MPV_RENDER_PARAM_INVALID: c_int = 0;
const MPV_RENDER_PARAM_API_TYPE: c_int = 1;
const MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME: c_int = 12;
const MPV_RENDER_PARAM_SW_SIZE: c_int = 17;
const MPV_RENDER_PARAM_SW_FORMAT: c_int = 18;
const MPV_RENDER_PARAM_SW_STRIDE: c_int = 19;
const MPV_RENDER_PARAM_SW_POINTER: c_int = 20;

const MPV_RENDER_UPDATE_FRAME: u64 = 1;

const OBS_TIME_POS: u64 = 1;
const OBS_DURATION: u64 = 2;
const OBS_PAUSE: u64 = 3;
const OBS_AUDIO_DEVICES: u64 = 4;
const OBS_TRACK_LIST: u64 = 5;

#[repr(C)]
struct MpvEvent {
    event_id: c_int,
    error: c_int,
    reply_userdata: u64,
    data: *mut c_void,
}

#[repr(C)]
struct MpvEventProperty {
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
}

#[repr(C)]
struct MpvEventEndFile {
    reason: c_int,
    error: c_int,
    playlist_entry_id: i64,
    playlist_insert_id: i64,
    playlist_insert_num_entries: c_int,
}

#[repr(C)]
struct MpvRenderParam {
    param_type: c_int,
    data: *mut c_void,
}

type MpvRenderUpdateFn = unsafe extern "C" fn(cb_ctx: *mut c_void);

type FnMpvClientApiVersion = unsafe extern "C" fn() -> c_ulong;
type FnMpvErrorString = unsafe extern "C" fn(error: c_int) -> *const c_char;
type FnMpvFree = unsafe extern "C" fn(data: *mut c_void);
type FnMpvCreate = unsafe extern "C" fn() -> *mut c_void;
type FnMpvInitialize = unsafe extern "C" fn(ctx: *mut c_void) -> c_int;
type FnMpvTerminateDestroy = unsafe extern "C" fn(ctx: *mut c_void);
type FnMpvSetOptionString =
    unsafe extern "C" fn(ctx: *mut c_void, name: *const c_char, data: *const c_char) -> c_int;
type FnMpvSetProperty = unsafe extern "C" fn(
    ctx: *mut c_void,
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
) -> c_int;
type FnMpvSetPropertyString =
    unsafe extern "C" fn(ctx: *mut c_void, name: *const c_char, data: *const c_char) -> c_int;
type FnMpvGetProperty = unsafe extern "C" fn(
    ctx: *mut c_void,
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
) -> c_int;
type FnMpvGetPropertyString =
    unsafe extern "C" fn(ctx: *mut c_void, name: *const c_char) -> *mut c_char;
type FnMpvCommand = unsafe extern "C" fn(ctx: *mut c_void, args: *const *const c_char) -> c_int;
type FnMpvObserveProperty = unsafe extern "C" fn(
    ctx: *mut c_void,
    reply_userdata: u64,
    name: *const c_char,
    format: c_int,
) -> c_int;
type FnMpvWaitEvent = unsafe extern "C" fn(ctx: *mut c_void, timeout: c_double) -> *mut MpvEvent;
type FnMpvWakeup = unsafe extern "C" fn(ctx: *mut c_void);

type FnMpvRenderContextCreate = unsafe extern "C" fn(
    res: *mut *mut c_void,
    mpv: *mut c_void,
    params: *mut MpvRenderParam,
) -> c_int;
type FnMpvRenderContextSetUpdateCallback = unsafe extern "C" fn(
    ctx: *mut c_void,
    callback: Option<MpvRenderUpdateFn>,
    callback_ctx: *mut c_void,
);
type FnMpvRenderContextUpdate = unsafe extern "C" fn(ctx: *mut c_void) -> u64;
type FnMpvRenderContextRender =
    unsafe extern "C" fn(ctx: *mut c_void, params: *mut MpvRenderParam) -> c_int;
type FnMpvRenderContextFree = unsafe extern "C" fn(ctx: *mut c_void);

#[cfg(unix)]
unsafe extern "C" {
    fn setlocale(category: c_int, locale: *const c_char) -> *const c_char;
}

#[cfg(unix)]
fn ensure_c_numeric_locale() {
    #[cfg(target_os = "macos")]
    const LC_NUMERIC: c_int = 4;
    #[cfg(not(target_os = "macos"))]
    const LC_NUMERIC: c_int = 1;

    unsafe {
        let _ = setlocale(LC_NUMERIC, c"C".as_ptr());
    }
}

#[cfg(not(unix))]
fn ensure_c_numeric_locale() {}

struct MpvApi {
    _library: Library,
    library_path: String,
    client_api_version: FnMpvClientApiVersion,
    error_string: FnMpvErrorString,
    free: FnMpvFree,
    create: FnMpvCreate,
    initialize: FnMpvInitialize,
    terminate_destroy: FnMpvTerminateDestroy,
    set_option_string: FnMpvSetOptionString,
    set_property: FnMpvSetProperty,
    set_property_string: FnMpvSetPropertyString,
    get_property: FnMpvGetProperty,
    get_property_string: FnMpvGetPropertyString,
    command: FnMpvCommand,
    observe_property: FnMpvObserveProperty,
    wait_event: FnMpvWaitEvent,
    wakeup: FnMpvWakeup,
    render_context_create: Option<FnMpvRenderContextCreate>,
    render_context_set_update_callback: Option<FnMpvRenderContextSetUpdateCallback>,
    render_context_update: Option<FnMpvRenderContextUpdate>,
    render_context_render: Option<FnMpvRenderContextRender>,
    render_context_free: Option<FnMpvRenderContextFree>,
}

// SAFETY: libloading::Library 与所有导出的 C 函数指针在库生命周期内只读且可跨线程安全调用。
unsafe impl Send for MpvApi {}
unsafe impl Sync for MpvApi {}

impl MpvApi {
    fn load(path_or_name: &str) -> Result<Self, String> {
        unsafe {
            let library = Library::new(path_or_name)
                .map_err(|err| format!("failed to load '{path_or_name}': {err}"))?;

            let client_api_version = *library
                .get::<FnMpvClientApiVersion>(b"mpv_client_api_version\0")
                .map_err(|err| format!("missing mpv_client_api_version: {err}"))?;
            let error_string = *library
                .get::<FnMpvErrorString>(b"mpv_error_string\0")
                .map_err(|err| format!("missing mpv_error_string: {err}"))?;
            let free = *library
                .get::<FnMpvFree>(b"mpv_free\0")
                .map_err(|err| format!("missing mpv_free: {err}"))?;
            let create = *library
                .get::<FnMpvCreate>(b"mpv_create\0")
                .map_err(|err| format!("missing mpv_create: {err}"))?;
            let initialize = *library
                .get::<FnMpvInitialize>(b"mpv_initialize\0")
                .map_err(|err| format!("missing mpv_initialize: {err}"))?;
            let terminate_destroy = *library
                .get::<FnMpvTerminateDestroy>(b"mpv_terminate_destroy\0")
                .map_err(|err| format!("missing mpv_terminate_destroy: {err}"))?;
            let set_option_string = *library
                .get::<FnMpvSetOptionString>(b"mpv_set_option_string\0")
                .map_err(|err| format!("missing mpv_set_option_string: {err}"))?;
            let set_property = *library
                .get::<FnMpvSetProperty>(b"mpv_set_property\0")
                .map_err(|err| format!("missing mpv_set_property: {err}"))?;
            let set_property_string = *library
                .get::<FnMpvSetPropertyString>(b"mpv_set_property_string\0")
                .map_err(|err| format!("missing mpv_set_property_string: {err}"))?;
            let get_property = *library
                .get::<FnMpvGetProperty>(b"mpv_get_property\0")
                .map_err(|err| format!("missing mpv_get_property: {err}"))?;
            let get_property_string = *library
                .get::<FnMpvGetPropertyString>(b"mpv_get_property_string\0")
                .map_err(|err| format!("missing mpv_get_property_string: {err}"))?;
            let command = *library
                .get::<FnMpvCommand>(b"mpv_command\0")
                .map_err(|err| format!("missing mpv_command: {err}"))?;
            let observe_property = *library
                .get::<FnMpvObserveProperty>(b"mpv_observe_property\0")
                .map_err(|err| format!("missing mpv_observe_property: {err}"))?;
            let wait_event = *library
                .get::<FnMpvWaitEvent>(b"mpv_wait_event\0")
                .map_err(|err| format!("missing mpv_wait_event: {err}"))?;
            let wakeup = *library
                .get::<FnMpvWakeup>(b"mpv_wakeup\0")
                .map_err(|err| format!("missing mpv_wakeup: {err}"))?;

            let render_context_create = library
                .get::<FnMpvRenderContextCreate>(b"mpv_render_context_create\0")
                .ok()
                .map(|s| *s);
            let render_context_set_update_callback = library
                .get::<FnMpvRenderContextSetUpdateCallback>(
                    b"mpv_render_context_set_update_callback\0",
                )
                .ok()
                .map(|s| *s);
            let render_context_update = library
                .get::<FnMpvRenderContextUpdate>(b"mpv_render_context_update\0")
                .ok()
                .map(|s| *s);
            let render_context_render = library
                .get::<FnMpvRenderContextRender>(b"mpv_render_context_render\0")
                .ok()
                .map(|s| *s);
            let render_context_free = library
                .get::<FnMpvRenderContextFree>(b"mpv_render_context_free\0")
                .ok()
                .map(|s| *s);

            Ok(Self {
                _library: library,
                library_path: path_or_name.to_string(),
                client_api_version,
                error_string,
                free,
                create,
                initialize,
                terminate_destroy,
                set_option_string,
                set_property,
                set_property_string,
                get_property,
                get_property_string,
                command,
                observe_property,
                wait_event,
                wakeup,
                render_context_create,
                render_context_set_update_callback,
                render_context_update,
                render_context_render,
                render_context_free,
            })
        }
    }

    fn format_error(&self, code: c_int) -> String {
        unsafe {
            let ptr = (self.error_string)(code);
            if ptr.is_null() {
                format!("mpv error {code}")
            } else {
                format!(
                    "{} (code {code})",
                    CStr::from_ptr(ptr).to_string_lossy().into_owned()
                )
            }
        }
    }

    fn api_version_string(&self) -> String {
        let raw = unsafe { (self.client_api_version)() };
        let major = (raw >> 16) & 0xFFFF;
        let minor = raw & 0xFFFF;
        format!("{major}.{minor}")
    }
}

#[derive(Debug, Clone)]
pub struct LibmpvProbeInfo {
    pub available: bool,
    pub library_path: Option<String>,
    pub api_version: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct MpvEventRecord {
    pub kind: String,
    pub position_ms: Option<f64>,
    pub duration_ms: Option<f64>,
    pub paused: Option<bool>,
    pub reason: Option<String>,
    pub error: Option<String>,
    pub video_width: Option<u32>,
    pub video_height: Option<u32>,
    pub json_payload: Option<String>,
}

impl MpvEventRecord {
    fn simple(kind: &str) -> Self {
        Self {
            kind: kind.to_string(),
            position_ms: None,
            duration_ms: None,
            paused: None,
            reason: None,
            error: None,
            video_width: None,
            video_height: None,
            json_payload: None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct VideoFrameSnapshot {
    pub width: u32,
    pub height: u32,
    pub seq: u64,
    pub rgba: Vec<u8>,
}

#[derive(Clone, Copy)]
struct HandlePtr(*mut c_void);

// SAFETY: mpv_handle 支持多线程调用属性与命令，事件循环仅由单一线程调用 mpv_wait_event。
unsafe impl Send for HandlePtr {}
unsafe impl Sync for HandlePtr {}

struct RenderNotify {
    dirty: Mutex<bool>,
    condvar: Condvar,
}

impl RenderNotify {
    fn new() -> Self {
        Self {
            dirty: Mutex::new(false),
            condvar: Condvar::new(),
        }
    }

    fn mark_dirty(&self) {
        if let Ok(mut guard) = self.dirty.lock() {
            *guard = true;
            self.condvar.notify_one();
        }
    }
}

unsafe extern "C" fn mpv_render_update_trampoline(cb_ctx: *mut c_void) {
    if cb_ctx.is_null() {
        return;
    }
    // SAFETY: cb_ctx 在 render_context_free 完成前始终有效，且不调用任何 mpv API。
    let notify = unsafe { &*(cb_ctx as *const RenderNotify) };
    notify.mark_dirty();
}

struct RenderSharedState {
    notify: Arc<RenderNotify>,
    shutdown: AtomicBool,
    video_active: AtomicBool,
    target_size: Mutex<(u32, u32)>,
    frame_seq: AtomicU64,
    latest_frame: Mutex<Option<VideoFrameSnapshot>>,
}

fn platform_lib_names() -> &'static [&'static str] {
    if cfg!(target_os = "windows") {
        &["libmpv-2.dll", "mpv-2.dll"]
    } else if cfg!(target_os = "macos") {
        &["libmpv.2.dylib", "libmpv.dylib"]
    } else {
        &["libmpv.so.2", "libmpv.so"]
    }
}

fn platform_arch_dir() -> String {
    let os = if cfg!(target_os = "windows") {
        "win32"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else {
        "linux"
    };
    let arch = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else if cfg!(target_arch = "x86_64") {
        "x64"
    } else {
        std::env::consts::ARCH
    };
    format!("{os}-{arch}")
}

fn collect_candidate_paths(custom_path: Option<&str>) -> Vec<String> {
    let mut candidates: Vec<String> = Vec::new();
    let names = platform_lib_names();
    let plat_arch = platform_arch_dir();

    if let Some(p) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        candidates.push(p.to_string());
    }

    if let Ok(env_path) = std::env::var("YG_LIBMPV_PATH") {
        let trimmed = env_path.trim();
        if !trimmed.is_empty() {
            candidates.push(trimmed.to_string());
        }
    }

    let mut search_roots: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        search_roots.push(cwd.clone());
        if let Some(parent) = cwd.parent() {
            search_roots.push(parent.to_path_buf());
            if let Some(grand) = parent.parent() {
                search_roots.push(grand.to_path_buf());
            }
        }
    }
    if let Ok(exe) = std::env::current_exe()
        && let Some(exe_dir) = exe.parent()
    {
        search_roots.push(exe_dir.to_path_buf());
        search_roots.push(exe_dir.join("resources"));
        // 兼容 macOS .app 包结构（Contents/MacOS/../Resources）
        if let Some(contents_dir) = exe_dir.parent() {
            search_roots.push(contents_dir.join("Resources"));
        }
    }
    // 兼容编译期工作区目录（开发与 cargo test 环境）
    let manifest_root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    search_roots.push(manifest_root);

    let subdirs = [
        format!("tmp/libmpv/{plat_arch}"),
        "tmp/libmpv".to_string(),
        format!("resources/libmpv/{plat_arch}"),
        "resources/libmpv".to_string(),
        format!("libmpv/{plat_arch}"),
        "libmpv".to_string(),
    ];

    for root in &search_roots {
        for sub in &subdirs {
            let dir = root.join(sub);
            for name in names {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    let s = candidate.to_string_lossy().to_string();
                    if !candidates.contains(&s) {
                        candidates.push(s);
                    }
                }
            }
        }
    }

    if cfg!(target_os = "macos") {
        for dir in ["/opt/homebrew/lib", "/usr/local/lib"] {
            for name in names {
                let p = Path::new(dir).join(name);
                if p.is_file() {
                    candidates.push(p.to_string_lossy().to_string());
                }
            }
        }
    } else if cfg!(target_os = "linux") {
        for dir in [
            "/usr/lib",
            "/usr/lib64",
            "/usr/lib/x86_64-linux-gnu",
            "/usr/lib/aarch64-linux-gnu",
            "/usr/local/lib",
        ] {
            for name in names {
                let p = Path::new(dir).join(name);
                if p.is_file() {
                    candidates.push(p.to_string_lossy().to_string());
                }
            }
        }
    }

    for name in names {
        let s = (*name).to_string();
        if !candidates.contains(&s) {
            candidates.push(s);
        }
    }

    candidates
}

fn load_mpv_api(custom_path: Option<&str>) -> Result<Arc<MpvApi>, String> {
    let candidates = collect_candidate_paths(custom_path);
    let mut last_error = String::from("no libmpv candidate found");

    for candidate in &candidates {
        match MpvApi::load(candidate) {
            Ok(api) => return Ok(Arc::new(api)),
            Err(err) => {
                last_error = err;
            }
        }
    }

    Err(format!(
        "libmpv dynamic library not available (last error: {last_error})"
    ))
}

pub fn probe_libmpv(custom_path: Option<&str>) -> LibmpvProbeInfo {
    match load_mpv_api(custom_path) {
        Ok(api) => LibmpvProbeInfo {
            available: true,
            library_path: Some(api.library_path.clone()),
            api_version: Some(api.api_version_string()),
            error: None,
        },
        Err(err) => LibmpvProbeInfo {
            available: false,
            library_path: None,
            api_version: None,
            error: Some(err),
        },
    }
}

fn normalize_render_dimensions(width: u32, height: u32) -> (u32, u32) {
    // 限制软件渲染缓冲最大 1280x720，并将宽度对齐到 16 像素（stride = 64 字节对齐，触发 libmpv SIMD 路径）
    let clamped_w = width.clamp(64, 1280);
    let aligned_w = (clamped_w / 16).max(4) * 16;
    let clamped_h = height.clamp(64, 720);
    let aligned_h = (clamped_h / 2).max(32) * 2;
    (aligned_w, aligned_h)
}

fn check_mpv(api: &MpvApi, code: c_int, context: &str) -> Result<(), String> {
    if code >= 0 {
        Ok(())
    } else {
        Err(format!("{context}: {}", api.format_error(code)))
    }
}

fn set_option(api: &MpvApi, handle: HandlePtr, name: &str, value: &str) -> Result<(), String> {
    let c_name = CString::new(name).map_err(|_| format!("invalid option name: {name}"))?;
    let c_val = CString::new(value).map_err(|_| format!("invalid option value for {name}"))?;
    let rc = unsafe { (api.set_option_string)(handle.0, c_name.as_ptr(), c_val.as_ptr()) };
    check_mpv(api, rc, &format!("mpv_set_option_string({name})"))
}

fn get_i64_property(api: &MpvApi, handle: HandlePtr, name: &str) -> Option<i64> {
    let c_name = CString::new(name).ok()?;
    let mut val: i64 = 0;
    let rc = unsafe {
        (api.get_property)(
            handle.0,
            c_name.as_ptr(),
            MPV_FORMAT_INT64,
            ptr::addr_of_mut!(val).cast(),
        )
    };
    if rc >= 0 { Some(val) } else { None }
}

fn get_f64_property(api: &MpvApi, handle: HandlePtr, name: &str) -> Option<f64> {
    let c_name = CString::new(name).ok()?;
    let mut val: f64 = 0.0;
    let rc = unsafe {
        (api.get_property)(
            handle.0,
            c_name.as_ptr(),
            MPV_FORMAT_DOUBLE,
            ptr::addr_of_mut!(val).cast(),
        )
    };
    if rc >= 0 && val.is_finite() {
        Some(val)
    } else {
        None
    }
}

pub struct MpvPlayer {
    api: Arc<MpvApi>,
    handle: HandlePtr,
    destroyed: AtomicBool,
    render_state: Arc<RenderSharedState>,
    render_thread: Mutex<Option<JoinHandle<()>>>,
    event_thread: Mutex<Option<JoinHandle<()>>>,
}

// SAFETY: 句柄与线程句柄均通过原子标志和互斥锁保护，销毁严格按顺序执行。
unsafe impl Send for MpvPlayer {}
unsafe impl Sync for MpvPlayer {}

impl MpvPlayer {
    pub fn new<F>(
        custom_library_path: Option<&str>,
        audio_null_for_test: bool,
        on_event: F,
    ) -> Result<Self, String>
    where
        F: Fn(MpvEventRecord) + Send + 'static,
    {
        ensure_c_numeric_locale();
        let api = load_mpv_api(custom_library_path)?;
        let raw_handle = unsafe { (api.create)() };
        if raw_handle.is_null() {
            return Err("mpv_create() returned null (check LC_NUMERIC or memory)".to_string());
        }
        let handle = HandlePtr(raw_handle);

        let init_options: &[(&str, &str)] = &[
            ("idle", "yes"),
            ("keep-open", "no"),
            ("terminal", "no"),
            ("osc", "no"),
            ("osd-level", "0"),
            ("input-default-bindings", "no"),
            ("input-vo-keyboard", "no"),
            ("audio-client-name", "YG-Music-NEXT"),
            // 嵌入封面由 lofty + BLAKE3 独立渲染，音频曲目不启动视频输出节省 CPU
            ("audio-display", "no"),
            // 强制经由 libmpv render API 离屏输出，绝不弹出原生独立窗口
            ("vo", "libmpv"),
            ("hwdec", "auto-copy"),
            ("sw-fast", "yes"),
            ("video-timing-offset", "0"),
            ("gapless-audio", "yes"),
            ("replaygain", "no"),
        ];

        for &(k, v) in init_options {
            let _ = set_option(&api, handle, k, v);
        }
        if audio_null_for_test {
            let _ = set_option(&api, handle, "ao", "null");
        }

        if let Err(err) = check_mpv(
            &api,
            unsafe { (api.initialize)(handle.0) },
            "mpv_initialize",
        ) {
            unsafe { (api.terminate_destroy)(handle.0) };
            return Err(err);
        }

        // 订阅核心播放属性变化
        let observed: &[(&str, u64, c_int)] = &[
            ("time-pos", OBS_TIME_POS, MPV_FORMAT_DOUBLE),
            ("duration", OBS_DURATION, MPV_FORMAT_DOUBLE),
            ("pause", OBS_PAUSE, MPV_FORMAT_FLAG),
            ("audio-device-list", OBS_AUDIO_DEVICES, MPV_FORMAT_STRING),
            ("track-list", OBS_TRACK_LIST, MPV_FORMAT_STRING),
        ];
        for &(name, userdata, fmt) in observed {
            if let Ok(c_name) = CString::new(name) {
                unsafe {
                    (api.observe_property)(handle.0, userdata, c_name.as_ptr(), fmt);
                }
            }
        }

        let render_state = Arc::new(RenderSharedState {
            notify: Arc::new(RenderNotify::new()),
            shutdown: AtomicBool::new(false),
            video_active: AtomicBool::new(false),
            target_size: Mutex::new((960, 540)),
            frame_seq: AtomicU64::new(0),
            latest_frame: Mutex::new(None),
        });

        let render_thread =
            Self::spawn_render_thread(Arc::clone(&api), handle, Arc::clone(&render_state))?;

        let event_api = Arc::clone(&api);
        let event_render_state = Arc::clone(&render_state);
        let event_thread = thread::Builder::new()
            .name("yg-mpv-events".to_string())
            .spawn(move || {
                Self::run_event_loop(event_api, handle, event_render_state, on_event);
            })
            .map_err(|err| format!("failed to spawn mpv event thread: {err}"))?;

        Ok(Self {
            api,
            handle,
            destroyed: AtomicBool::new(false),
            render_state,
            render_thread: Mutex::new(render_thread),
            event_thread: Mutex::new(Some(event_thread)),
        })
    }

    fn spawn_render_thread(
        api: Arc<MpvApi>,
        handle: HandlePtr,
        render_state: Arc<RenderSharedState>,
    ) -> Result<Option<JoinHandle<()>>, String> {
        let (Some(rc_create), Some(rc_set_cb), Some(rc_update), Some(rc_render), Some(rc_free)) = (
            api.render_context_create,
            api.render_context_set_update_callback,
            api.render_context_update,
            api.render_context_render,
            api.render_context_free,
        ) else {
            return Ok(None);
        };

        let mut raw_render_ctx: *mut c_void = ptr::null_mut();
        let api_type_sw = c"sw";
        let mut create_params = [
            MpvRenderParam {
                param_type: MPV_RENDER_PARAM_API_TYPE,
                data: api_type_sw.as_ptr() as *mut c_void,
            },
            MpvRenderParam {
                param_type: MPV_RENDER_PARAM_INVALID,
                data: ptr::null_mut(),
            },
        ];

        let rc = unsafe { rc_create(&mut raw_render_ctx, handle.0, create_params.as_mut_ptr()) };
        if rc < 0 || raw_render_ctx.is_null() {
            return Ok(None);
        }

        let render_ctx = HandlePtr(raw_render_ctx);
        let notify_raw = Arc::into_raw(Arc::clone(&render_state.notify)) as *mut c_void;
        let notify_ptr = HandlePtr(notify_raw);
        unsafe {
            rc_set_cb(render_ctx.0, Some(mpv_render_update_trampoline), notify_raw);
        }

        let handle_join = thread::Builder::new()
            .name("yg-mpv-render".to_string())
            .spawn(move || {
                let render_ctx = render_ctx;
                let notify_ptr = notify_ptr;
                let mut scratch: Vec<u8> = Vec::new();
                let format_rgb0 = c"rgb0";

                loop {
                    {
                        let Ok(mut dirty) = render_state.notify.dirty.lock() else {
                            break;
                        };
                        while !*dirty && !render_state.shutdown.load(Ordering::Acquire) {
                            let Ok(guard) = render_state.notify.condvar.wait(dirty) else {
                                return;
                            };
                            dirty = guard;
                        }
                        *dirty = false;
                    }

                    if render_state.shutdown.load(Ordering::Acquire) {
                        break;
                    }

                    let flags = unsafe { rc_update(render_ctx.0) };
                    if (flags & MPV_RENDER_UPDATE_FRAME) == 0 {
                        continue;
                    }

                    if !render_state.video_active.load(Ordering::Acquire) {
                        continue;
                    }

                    let (width, height) = render_state
                        .target_size
                        .lock()
                        .map(|g| *g)
                        .unwrap_or((960, 540));

                    let stride: usize = (width as usize) * 4;
                    let byte_len = stride * (height as usize);
                    if scratch.len() != byte_len {
                        scratch.resize(byte_len, 0);
                    }

                    let mut size_param: [c_int; 2] = [width as c_int, height as c_int];
                    let mut stride_param: usize = stride;
                    let mut block_for_target: c_int = 0;

                    let mut render_params = [
                        MpvRenderParam {
                            param_type: MPV_RENDER_PARAM_SW_SIZE,
                            data: size_param.as_mut_ptr().cast(),
                        },
                        MpvRenderParam {
                            param_type: MPV_RENDER_PARAM_SW_FORMAT,
                            data: format_rgb0.as_ptr() as *mut c_void,
                        },
                        MpvRenderParam {
                            param_type: MPV_RENDER_PARAM_SW_STRIDE,
                            data: ptr::addr_of_mut!(stride_param).cast(),
                        },
                        MpvRenderParam {
                            param_type: MPV_RENDER_PARAM_SW_POINTER,
                            data: scratch.as_mut_ptr().cast(),
                        },
                        MpvRenderParam {
                            param_type: MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME,
                            data: ptr::addr_of_mut!(block_for_target).cast(),
                        },
                        MpvRenderParam {
                            param_type: MPV_RENDER_PARAM_INVALID,
                            data: ptr::null_mut(),
                        },
                    ];

                    let render_rc = unsafe { rc_render(render_ctx.0, render_params.as_mut_ptr()) };
                    if render_rc >= 0 {
                        // rgb0 的第 4 字节未初始化，统一置 255 以兼容 Canvas ImageData RGBA
                        for px in scratch.as_chunks_mut::<4>().0 {
                            px[3] = 255;
                        }
                        let seq = render_state.frame_seq.fetch_add(1, Ordering::AcqRel) + 1;
                        if let Ok(mut latest) = render_state.latest_frame.lock() {
                            *latest = Some(VideoFrameSnapshot {
                                width,
                                height,
                                seq,
                                rgba: scratch.clone(),
                            });
                        }
                    }
                }

                // 严格按 render.h 约束先注销回调、释放 render_context，再回收 notify Arc
                unsafe {
                    rc_set_cb(render_ctx.0, None, ptr::null_mut());
                    rc_free(render_ctx.0);
                    drop(Arc::from_raw(notify_ptr.0 as *const RenderNotify));
                }
            })
            .map_err(|err| format!("failed to spawn mpv render thread: {err}"))?;

        Ok(Some(handle_join))
    }

    fn run_event_loop<F>(
        api: Arc<MpvApi>,
        handle: HandlePtr,
        render_state: Arc<RenderSharedState>,
        on_event: F,
    ) where
        F: Fn(MpvEventRecord) + Send + 'static,
    {
        let mut last_time_emit = Instant::now();
        let mut last_emitted_pos_ms: f64 = -1000.0;

        loop {
            if render_state.shutdown.load(Ordering::Acquire) {
                break;
            }

            let evt_ptr = unsafe { (api.wait_event)(handle.0, 0.1) };
            if evt_ptr.is_null() {
                continue;
            }
            let evt = unsafe { &*evt_ptr };

            match evt.event_id {
                MPV_EVENT_NONE => continue,
                MPV_EVENT_SHUTDOWN => break,
                MPV_EVENT_FILE_LOADED => {
                    let duration_ms =
                        get_f64_property(&api, handle, "duration").map(|d| d * 1000.0);
                    let vw = get_i64_property(&api, handle, "dwidth")
                        .filter(|&v| v > 0)
                        .map(|v| v as u32);
                    let vh = get_i64_property(&api, handle, "dheight")
                        .filter(|&v| v > 0)
                        .map(|v| v as u32);
                    let has_video = vw.is_some() && vh.is_some();
                    render_state
                        .video_active
                        .store(has_video, Ordering::Release);
                    if has_video {
                        render_state.notify.mark_dirty();
                    }

                    let mut rec = MpvEventRecord::simple("file-loaded");
                    rec.duration_ms = duration_ms;
                    rec.video_width = vw;
                    rec.video_height = vh;
                    on_event(rec);
                }
                MPV_EVENT_VIDEO_RECONFIG => {
                    let vw = get_i64_property(&api, handle, "dwidth")
                        .filter(|&v| v > 0)
                        .map(|v| v as u32);
                    let vh = get_i64_property(&api, handle, "dheight")
                        .filter(|&v| v > 0)
                        .map(|v| v as u32);
                    let has_video = vw.is_some() && vh.is_some();
                    render_state
                        .video_active
                        .store(has_video, Ordering::Release);
                    if has_video {
                        render_state.notify.mark_dirty();
                    }

                    let mut rec = MpvEventRecord::simple("video-reconfig");
                    rec.video_width = vw;
                    rec.video_height = vh;
                    on_event(rec);
                }
                MPV_EVENT_PLAYBACK_RESTART => {
                    if let Some(pos_sec) = get_f64_property(&api, handle, "time-pos") {
                        let pos_ms = (pos_sec * 1000.0).max(0.0);
                        last_emitted_pos_ms = pos_ms;
                        last_time_emit = Instant::now();
                        let mut rec = MpvEventRecord::simple("time-pos");
                        rec.position_ms = Some(pos_ms);
                        on_event(rec);
                    }
                    if render_state.video_active.load(Ordering::Acquire) {
                        render_state.notify.mark_dirty();
                    }
                }
                MPV_EVENT_END_FILE => {
                    render_state.video_active.store(false, Ordering::Release);
                    if let Ok(mut latest) = render_state.latest_frame.lock() {
                        *latest = None;
                    }
                    let mut rec = MpvEventRecord::simple("end-file");
                    if !evt.data.is_null() {
                        let end_info = unsafe { &*(evt.data as *const MpvEventEndFile) };
                        rec.reason = Some(
                            match end_info.reason {
                                MPV_END_FILE_REASON_EOF => "eof",
                                MPV_END_FILE_REASON_STOP => "stop",
                                MPV_END_FILE_REASON_QUIT => "quit",
                                MPV_END_FILE_REASON_ERROR => "error",
                                MPV_END_FILE_REASON_REDIRECT => "redirect",
                                _ => "unknown",
                            }
                            .to_string(),
                        );
                        if end_info.reason == MPV_END_FILE_REASON_ERROR && end_info.error < 0 {
                            rec.error = Some(api.format_error(end_info.error));
                        }
                    }
                    on_event(rec);
                }
                MPV_EVENT_PROPERTY_CHANGE => {
                    if evt.data.is_null() {
                        continue;
                    }
                    let prop = unsafe { &*(evt.data as *const MpvEventProperty) };
                    if prop.format == MPV_FORMAT_NONE || prop.data.is_null() {
                        continue;
                    }

                    match evt.reply_userdata {
                        OBS_TIME_POS if prop.format == MPV_FORMAT_DOUBLE => {
                            let secs = unsafe { *(prop.data as *const f64) };
                            if secs.is_finite() {
                                let pos_ms = (secs * 1000.0).max(0.0);
                                let jumped = (pos_ms - last_emitted_pos_ms).abs() >= 450.0;
                                if jumped || last_time_emit.elapsed().as_millis() >= 100 {
                                    last_emitted_pos_ms = pos_ms;
                                    last_time_emit = Instant::now();
                                    let mut rec = MpvEventRecord::simple("time-pos");
                                    rec.position_ms = Some(pos_ms);
                                    on_event(rec);
                                }
                            }
                        }
                        OBS_DURATION if prop.format == MPV_FORMAT_DOUBLE => {
                            let secs = unsafe { *(prop.data as *const f64) };
                            if secs.is_finite() && secs >= 0.0 {
                                let mut rec = MpvEventRecord::simple("duration");
                                rec.duration_ms = Some(secs * 1000.0);
                                on_event(rec);
                            }
                        }
                        OBS_PAUSE if prop.format == MPV_FORMAT_FLAG => {
                            let flag = unsafe { *(prop.data as *const c_int) };
                            let mut rec = MpvEventRecord::simple("pause");
                            rec.paused = Some(flag != 0);
                            on_event(rec);
                        }
                        OBS_AUDIO_DEVICES if prop.format == MPV_FORMAT_STRING => {
                            let raw_ptr = unsafe { *(prop.data as *const *const c_char) };
                            if !raw_ptr.is_null() {
                                let json = unsafe { CStr::from_ptr(raw_ptr) }
                                    .to_string_lossy()
                                    .into_owned();
                                let mut rec = MpvEventRecord::simple("audio-devices-changed");
                                rec.json_payload = Some(json);
                                on_event(rec);
                            }
                        }
                        OBS_TRACK_LIST if prop.format == MPV_FORMAT_STRING => {
                            let raw_ptr = unsafe { *(prop.data as *const *const c_char) };
                            if !raw_ptr.is_null() {
                                let json = unsafe { CStr::from_ptr(raw_ptr) }
                                    .to_string_lossy()
                                    .into_owned();
                                let mut rec = MpvEventRecord::simple("tracks-changed");
                                rec.json_payload = Some(json);
                                on_event(rec);
                            }
                        }
                        _ => {}
                    }
                }
                _ => {}
            }
        }
    }

    pub fn library_path(&self) -> &str {
        &self.api.library_path
    }

    pub fn api_version(&self) -> String {
        self.api.api_version_string()
    }

    pub fn load_file(
        &self,
        file_path: &str,
        start_sec: Option<f64>,
        end_sec: Option<f64>,
        auto_play: bool,
        enable_video: bool,
    ) -> Result<(), String> {
        self.ensure_alive()?;

        if let Some(start) = start_sec.filter(|&v| v.is_finite() && v > 0.0) {
            self.set_property_string("start", &format!("{start:.3}"))?;
        } else {
            let _ = self.set_property_string("start", "none");
        }

        if let Some(end) = end_sec.filter(|&v| v.is_finite() && v > 0.0) {
            self.set_property_string("end", &format!("{end:.3}"))?;
        } else {
            let _ = self.set_property_string("end", "none");
        }

        let _ = self.set_property_string("vid", if enable_video { "auto" } else { "no" });
        self.render_state
            .video_active
            .store(enable_video, Ordering::Release);
        if !enable_video && let Ok(mut latest) = self.render_state.latest_frame.lock() {
            *latest = None;
        }

        self.set_flag_property("pause", !auto_play)?;
        self.command(&["loadfile", file_path, "replace"])
    }

    pub fn play(&self) -> Result<(), String> {
        self.ensure_alive()?;
        self.set_flag_property("pause", false)
    }

    pub fn pause(&self) -> Result<(), String> {
        self.ensure_alive()?;
        self.set_flag_property("pause", true)
    }

    pub fn stop(&self) -> Result<(), String> {
        self.ensure_alive()?;
        self.render_state
            .video_active
            .store(false, Ordering::Release);
        if let Ok(mut latest) = self.render_state.latest_frame.lock() {
            *latest = None;
        }
        self.command(&["stop"])
    }

    pub fn seek_seconds(&self, seconds: f64) -> Result<(), String> {
        self.ensure_alive()?;
        let clamped = if seconds.is_finite() {
            seconds.max(0.0)
        } else {
            0.0
        };
        let target = format!("{clamped:.3}");
        self.command(&["seek", &target, "absolute"])
    }

    pub fn set_volume(&self, volume: f64) -> Result<(), String> {
        self.ensure_alive()?;
        let mut clamped = if volume.is_finite() {
            volume.clamp(0.0, 100.0)
        } else {
            80.0
        };
        let c_name = c"volume";
        let rc = unsafe {
            (self.api.set_property)(
                self.handle.0,
                c_name.as_ptr(),
                MPV_FORMAT_DOUBLE,
                ptr::addr_of_mut!(clamped).cast(),
            )
        };
        check_mpv(&self.api, rc, "set volume")
    }

    pub fn set_muted(&self, muted: bool) -> Result<(), String> {
        self.ensure_alive()?;
        self.set_flag_property("mute", muted)
    }

    pub fn set_property_string(&self, name: &str, value: &str) -> Result<(), String> {
        self.ensure_alive()?;
        let c_name = CString::new(name).map_err(|_| format!("invalid property name: {name}"))?;
        let c_val = CString::new(value).map_err(|_| format!("invalid property value: {name}"))?;
        let rc = unsafe {
            (self.api.set_property_string)(self.handle.0, c_name.as_ptr(), c_val.as_ptr())
        };
        check_mpv(&self.api, rc, &format!("set_property_string({name})"))
    }

    pub fn get_property_string(&self, name: &str) -> Result<Option<String>, String> {
        self.ensure_alive()?;
        let c_name = CString::new(name).map_err(|_| format!("invalid property name: {name}"))?;
        let raw_ptr = unsafe { (self.api.get_property_string)(self.handle.0, c_name.as_ptr()) };
        if raw_ptr.is_null() {
            return Ok(None);
        }
        let value = unsafe { CStr::from_ptr(raw_ptr) }
            .to_string_lossy()
            .into_owned();
        unsafe { (self.api.free)(raw_ptr.cast()) };
        Ok(Some(value))
    }

    pub fn command(&self, args: &[&str]) -> Result<(), String> {
        self.ensure_alive()?;
        let c_strings: Vec<CString> = args
            .iter()
            .map(|s| CString::new(*s).map_err(|_| format!("invalid command arg: {s}")))
            .collect::<Result<_, _>>()?;
        let mut ptrs: Vec<*const c_char> = c_strings.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(ptr::null());
        let rc = unsafe { (self.api.command)(self.handle.0, ptrs.as_ptr()) };
        check_mpv(&self.api, rc, &format!("command({:?})", args.first()))
    }

    pub fn set_video_viewport(&self, width: u32, height: u32) {
        let normalized = normalize_render_dimensions(width, height);
        if let Ok(mut guard) = self.render_state.target_size.lock() {
            *guard = normalized;
        }
        if self.render_state.video_active.load(Ordering::Acquire) {
            self.render_state.notify.mark_dirty();
        }
    }

    pub fn take_video_frame(&self, after_seq: u64) -> Option<VideoFrameSnapshot> {
        if self.render_state.frame_seq.load(Ordering::Acquire) <= after_seq {
            return None;
        }
        let guard = self.render_state.latest_frame.lock().ok()?;
        guard.as_ref().filter(|f| f.seq > after_seq).cloned()
    }

    pub fn destroy(&self) {
        if self.destroyed.swap(true, Ordering::AcqRel) {
            return;
        }
        self.render_state.shutdown.store(true, Ordering::Release);
        self.render_state.notify.mark_dirty();

        // 1. 必须先结束渲染线程并释放 mpv_render_context
        if let Ok(mut guard) = self.render_thread.lock()
            && let Some(join) = guard.take()
        {
            let _ = join.join();
        }

        // 2. 唤醒事件循环线程并等待退出
        unsafe { (self.api.wakeup)(self.handle.0) };
        if let Ok(mut guard) = self.event_thread.lock()
            && let Some(join) = guard.take()
        {
            let _ = join.join();
        }

        // 3. 销毁 mpv 核心句柄
        unsafe { (self.api.terminate_destroy)(self.handle.0) };
    }

    fn ensure_alive(&self) -> Result<(), String> {
        if self.destroyed.load(Ordering::Acquire) {
            Err("MpvPlayer instance has already been destroyed".to_string())
        } else {
            Ok(())
        }
    }

    fn set_flag_property(&self, name: &str, value: bool) -> Result<(), String> {
        let c_name = CString::new(name).map_err(|_| format!("invalid flag property: {name}"))?;
        let mut flag: c_int = if value { 1 } else { 0 };
        let rc = unsafe {
            (self.api.set_property)(
                self.handle.0,
                c_name.as_ptr(),
                MPV_FORMAT_FLAG,
                ptr::addr_of_mut!(flag).cast(),
            )
        };
        check_mpv(&self.api, rc, &format!("set_flag({name})"))
    }
}

impl Drop for MpvPlayer {
    fn drop(&mut self) {
        self.destroy();
    }
}
