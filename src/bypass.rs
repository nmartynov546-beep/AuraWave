use base64::Engine;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::io::{self, ErrorKind, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock, RwLock};
use std::thread;
use std::time::{Duration, Instant};

use windows::Win32::System::Threading::{
    GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_ABOVE_NORMAL,
};

use crate::settings::{normalize_proxy_scope, AppSettings};

const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_TLS_RECORD_PAYLOAD: usize = 16 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(4);
const READ_TIMEOUT: Duration = Duration::from_secs(4);
const DOH_CONNECT_TIMEOUT: Duration = Duration::from_millis(2500);
const DOH_READ_TIMEOUT: Duration = Duration::from_secs(3);

const DOH_ENDPOINTS: [&str; 4] = [
    "https://1.1.1.1/dns-query",
    "https://1.0.0.1/dns-query",
    "https://8.8.8.8/resolve",
    "https://8.8.4.4/resolve",
];

static ACTIVE_PROXY_URL: OnceLock<String> = OnceLock::new();
static PROXY_RUNNING: AtomicBool = AtomicBool::new(false);
static BYPASS_ENABLED: AtomicBool = AtomicBool::new(false);

pub fn active_proxy_url() -> Option<String> {
    if PROXY_RUNNING.load(Ordering::Acquire) {
        ACTIVE_PROXY_URL.get().cloned()
    } else {
        None
    }
}

pub fn is_bypass_enabled() -> bool {
    PROXY_RUNNING.load(Ordering::Acquire) && BYPASS_ENABLED.load(Ordering::Acquire)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BypassMode {
    Auto,
    TlsRecordSplit,
    TlsMultiFragment,
    TcpSplit,
    Off,
}

impl BypassMode {
    pub fn from_str_lossy(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "auto" => Self::Auto,
            "tls_split" | "tlssplit" => Self::TlsRecordSplit,
            "tls_multi" | "tlsmulti" => Self::TlsMultiFragment,
            "tcp_split" | "tcpsplit" => Self::TcpSplit,
            "off" | "direct" => Self::Off,
            _ => Self::Auto,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::TlsRecordSplit => "tls_split",
            Self::TlsMultiFragment => "tls_multi",
            Self::TcpSplit => "tcp_split",
            Self::Off => "off",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum BypassStrategy {
    TlsRecordSplitSni,
    TlsMultiFragment,
    TcpSplitSni,
    Direct,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BypassConfig {
    pub enabled: bool,
    pub mode: BypassMode,
    pub doh_enabled: bool,
    pub custom_proxy: String,
    pub proxy_scope: String,
}

impl BypassConfig {
    pub fn from_settings(s: &AppSettings) -> Self {
        Self {
            enabled: s.dpi_bypass_enabled,
            mode: BypassMode::from_str_lossy(&s.dpi_bypass_mode),
            doh_enabled: s.doh_enabled,
            custom_proxy: s.custom_proxy.trim().to_string(),
            proxy_scope: normalize_proxy_scope(&s.proxy_scope).to_string(),
        }
    }

    fn is_active_for_external(&self) -> bool {
        self.enabled
            && (self.mode != BypassMode::Off || self.doh_enabled || !self.custom_proxy.is_empty())
    }
}

pub fn should_use_custom_proxy(host: &str, scope: &str) -> bool {
    let bare = strip_ip_brackets(host).trim().to_ascii_lowercase();
    if bare.is_empty() || is_local_host(&bare) {
        return false;
    }
    if scope.trim().eq_ignore_ascii_case("all") {
        return true;
    }
    bare == "soundcloud.com"
        || bare.ends_with(".soundcloud.com")
        || bare == "sndcdn.com"
        || bare.ends_with(".sndcdn.com")
        || bare == "soundcloud.cloud"
        || bare.ends_with(".soundcloud.cloud")
        || bare == "lrclib.net"
        || bare.ends_with(".lrclib.net")
        || bare == "1.1.1.1"
}

const LOCAL_PROXY_CANDIDATES: &[(&str, &str, u16)] = &[
    ("socks5://127.0.0.1:40000", "Cloudflare WARP", 40000),
    ("socks5://127.0.0.1:10808", "v2rayN / Hiddify (SOCKS5)", 10808),
    ("http://127.0.0.1:10809", "v2rayN / Hiddify (HTTP)", 10809),
    ("socks5://127.0.0.1:12334", "Hiddify (SOCKS5)", 12334),
    ("http://127.0.0.1:12335", "Hiddify (HTTP)", 12335),
    ("socks5://127.0.0.1:2080", "Nekoray / Nekobox (SOCKS5)", 2080),
    ("http://127.0.0.1:2081", "Nekoray / Nekobox (HTTP)", 2081),
    ("http://127.0.0.1:7890", "Clash / Mihomo (HTTP)", 7890),
    ("socks5://127.0.0.1:7891", "Clash / Mihomo (SOCKS5)", 7891),
    ("socks5://127.0.0.1:1080", "Local SOCKS5 (1080)", 1080),
    ("socks5://127.0.0.1:9050", "Tor (9050)", 9050),
    ("socks5://127.0.0.1:9150", "Tor Browser (9150)", 9150),
];

const FOREIGN_PROXY_FEEDS: &[(&str, bool)] = &[
    ("https://api.proxyscrape.com/v2/?request=displayproxies&protocol=socks5&timeout=2500&country=NL,DE,US,FI,PL,GB,SE&ssl=all&anonymity=elite,anonymous", false),
    ("https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=2500&country=NL,DE,US,FI,PL,GB,SE&ssl=yes&anonymity=elite,anonymous", true),
    ("https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/countries/DE/data.txt", false),
    ("https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/countries/NL/data.txt", false),
    ("https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/countries/US/data.txt", false),
    ("https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/countries/FI/data.txt", false),
];

pub fn is_unrestricted_country(code: &str) -> bool {
    !matches!(
        code.trim().to_ascii_uppercase().as_str(),
        "RU" | "BY" | "CN" | "IR" | "KP"
    )
}

fn check_exit_region_via_proxy_timeout(
    proxy_url: &str,
    timeout: Duration,
) -> Result<(String, bool), String> {
    struct BridgeWake(u16);
    impl Drop for BridgeWake {
        fn drop(&mut self) {
            let addr = SocketAddr::from(([127, 0, 0, 1], self.0));
            let _ = TcpStream::connect_timeout(&addr, Duration::from_millis(40));
        }
    }

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Local bridge bind error: {}", e))?;
    let bridge_port = listener
        .local_addr()
        .map_err(|e| format!("Local bridge addr error: {}", e))?
        .port();
    let _wake = BridgeWake(bridge_port);

    let proxy_owned = proxy_url.to_string();
    let bridge_thread = thread::Builder::new()
        .name("aurawave-proxy-check".to_string())
        .spawn(move || {
            let Ok((mut client, _)) = listener.accept() else {
                return;
            };
            let _ = client.set_nodelay(true);
            let _ = client.set_read_timeout(Some(timeout));
            let _ = client.set_write_timeout(Some(timeout));
            let Ok((hdr_bytes, leftover)) = read_http_header(&mut client) else {
                return;
            };
            let Ok(hdr_str) = std::str::from_utf8(&hdr_bytes) else {
                return;
            };
            let first_line = hdr_str.lines().next().unwrap_or("").trim_end_matches('\r');
            let mut parts = first_line.split_whitespace();
            let (Some(method), Some(target)) = (parts.next(), parts.next()) else {
                let _ = client.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n");
                return;
            };
            if !method.eq_ignore_ascii_case("CONNECT") {
                let _ = client.write_all(b"HTTP/1.1 405 Method Not Allowed\r\n\r\n");
                return;
            }
            let Some((host, port)) = parse_host_port(target, 443) else {
                let _ = client.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n");
                return;
            };
            let Ok(mut upstream) =
                connect_via_custom_proxy_with_timeout(&proxy_owned, &host, port, timeout)
            else {
                let _ = client.write_all(b"HTTP/1.1 502 Bad Gateway\r\n\r\n");
                return;
            };
            if client
                .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                .is_err()
            {
                return;
            }
            let _ = client.flush();
            if !leftover.is_empty() && upstream.write_all(&leftover).is_err() {
                return;
            }
            let _ = client.set_read_timeout(None);
            let _ = client.set_write_timeout(None);
            relay(client, upstream);
        })
        .map_err(|e| format!("Bridge spawn error: {}", e))?;

    let proxy = ureq::Proxy::new(&format!("http://127.0.0.1:{}", bridge_port))
        .map_err(|e| format!("Proxy URL error: {}", e))?;
    let agent = ureq::AgentBuilder::new()
        .proxy(proxy)
        .timeout_connect(timeout)
        .timeout_read(timeout)
        .timeout(timeout + Duration::from_secs(1))
        .build();
    let res = agent
        .get("https://1.1.1.1/cdn-cgi/trace")
        .call()
        .map_err(|e| format!("Network error: {}", e))
        .and_then(|resp| {
            resp.into_string()
                .map_err(|e| format!("Read error: {}", e))
        })
        .and_then(|body| {
            let code = parse_cdn_trace_country(&body)
                .ok_or_else(|| "Country code not found in trace".to_string())?;
            let unrestricted = is_unrestricted_country(&code);
            Ok((code, unrestricted))
        });
    drop(_wake);
    let _ = bridge_thread.join();
    res
}

pub fn auto_detect_unrestricted_local_proxy() -> Option<(String, String, &'static str)> {
    let timeout = Duration::from_millis(180);
    let mut open_candidates = Vec::new();
    for &(url, label, port) in LOCAL_PROXY_CANDIDATES {
        let addr = SocketAddr::from(([127, 0, 0, 1], port));
        if let Ok(stream) = TcpStream::connect_timeout(&addr, timeout) {
            drop(stream);
            open_candidates.push((url, label));
        }
    }
    for (url, label) in open_candidates {
        if let Ok((country, true)) =
            check_exit_region_via_proxy_timeout(url, Duration::from_millis(2000))
        {
            return Some((url.to_string(), country, label));
        }
    }
    None
}

pub fn auto_detect_local_proxy() -> Option<(String, &'static str)> {
    let timeout = Duration::from_millis(180);
    let mut open_candidates = Vec::new();
    for &(url, label, port) in LOCAL_PROXY_CANDIDATES {
        let addr = SocketAddr::from(([127, 0, 0, 1], port));
        if let Ok(stream) = TcpStream::connect_timeout(&addr, timeout) {
            drop(stream);
            open_candidates.push((url, label));
        }
    }
    if open_candidates.is_empty() {
        return None;
    }
    for &(url, label) in &open_candidates {
        if let Ok((_, true)) = check_exit_region_via_proxy_timeout(url, Duration::from_millis(1500))
        {
            return Some((url.to_string(), label));
        }
    }
    for &(url, label) in &open_candidates {
        if connect_via_custom_proxy_with_timeout(url, "1.1.1.1", 443, Duration::from_millis(800))
            .is_ok()
        {
            return Some((url.to_string(), label));
        }
    }
    open_candidates
        .first()
        .map(|&(url, label)| (url.to_string(), label))
}

fn normalize_proxy_candidate_with_default(line: &str, default_http: bool) -> Option<String> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    let normalized = if lower.starts_with("socks5://")
        || lower.starts_with("socks5h://")
        || lower.starts_with("http://")
    {
        trimmed.to_string()
    } else if trimmed.contains("://") {
        return None;
    } else if trimmed.parse::<SocketAddr>().is_ok() {
        format!("{}://{}", if default_http { "http" } else { "socks5" }, trimmed)
    } else {
        return None;
    };

    let parsed = parse_custom_proxy_url(&normalized).ok()?;
    if parsed.auth.is_some() || parsed.port == 0 {
        return None;
    }
    let ip: IpAddr = strip_ip_brackets(&parsed.host).parse().ok()?;
    if ip.is_loopback() || ip.is_unspecified() {
        return None;
    }
    let scheme = if parsed.is_socks5 { "socks5" } else { "http" };
    Some(format!("{}://{}:{}", scheme, ip, parsed.port))
}

fn normalize_proxy_candidate(line: &str) -> Option<String> {
    normalize_proxy_candidate_with_default(line, false)
}

fn parse_proxy_candidates_with_default(
    body: &str,
    default_http: bool,
    out: &mut Vec<String>,
    seen: &mut HashSet<String>,
) {
    for line in body.lines() {
        if let Some(norm) = normalize_proxy_candidate_with_default(line, default_http) {
            if seen.insert(norm.clone()) {
                out.push(norm);
            }
        }
    }
}

fn parse_proxy_candidates(body: &str, out: &mut Vec<String>, seen: &mut HashSet<String>) {
    parse_proxy_candidates_with_default(body, false, out, seen);
}

fn probe_single_foreign_proxy(proxy_url: &str, stop: &AtomicBool) -> Option<(String, String)> {
    if stop.load(Ordering::Acquire) {
        return None;
    }
    connect_via_custom_proxy_with_timeout(
        proxy_url,
        "api-v2.soundcloud.com",
        443,
        Duration::from_millis(1800),
    )
    .ok()?;
    if stop.load(Ordering::Acquire) {
        return None;
    }
    let (country, unrestricted) =
        check_exit_region_via_proxy_timeout(proxy_url, Duration::from_millis(2400)).ok()?;
    if unrestricted {
        Some((proxy_url.to_string(), country))
    } else {
        None
    }
}

pub fn probe_foreign_proxies() -> Result<(String, String), String> {
    let mut feed_handles = Vec::with_capacity(FOREIGN_PROXY_FEEDS.len());
    for &(url, default_http) in FOREIGN_PROXY_FEEDS {
        let u = url.to_string();
        feed_handles.push(thread::spawn(move || {
            let agent = ureq::AgentBuilder::new()
                .timeout_connect(Duration::from_secs(3))
                .timeout_read(Duration::from_secs(4))
                .timeout(Duration::from_secs(5))
                .build();
            let direct = agent
                .get(&u)
                .set("User-Agent", "AuraWave/1.0")
                .call()
                .ok()
                .and_then(|r| r.into_string().ok());
            if let Some(body) = direct {
                return Some((body, default_http));
            }
            if let Some(local_proxy) = active_proxy_url() {
                if let Ok(px) = ureq::Proxy::new(&local_proxy) {
                    let proxied = ureq::AgentBuilder::new()
                        .proxy(px)
                        .timeout_connect(Duration::from_secs(3))
                        .timeout_read(Duration::from_secs(4))
                        .timeout(Duration::from_secs(5))
                        .build();
                    return proxied
                        .get(&u)
                        .set("User-Agent", "AuraWave/1.0")
                        .call()
                        .ok()
                        .and_then(|r| r.into_string().ok())
                        .map(|body| (body, default_http));
                }
            }
            None
        }));
    }

    let mut per_feed = Vec::new();
    for handle in feed_handles {
        if let Ok(Some((body, default_http))) = handle.join() {
            let mut list = Vec::new();
            let mut local_seen = HashSet::new();
            parse_proxy_candidates_with_default(&body, default_http, &mut list, &mut local_seen);
            if !list.is_empty() {
                per_feed.push(list);
            }
        }
    }

    let mut candidates = Vec::new();
    let mut seen = HashSet::new();
    let max_len = per_feed.iter().map(|v| v.len()).max().unwrap_or(0);
    for idx in 0..max_len {
        for feed in &per_feed {
            if let Some(cand) = feed.get(idx) {
                if seen.insert(cand.clone()) {
                    candidates.push(cand.clone());
                }
            }
        }
        if candidates.len() >= 60 {
            break;
        }
    }

    if candidates.is_empty() {
        return Err("Failed to fetch foreign proxy candidates".to_string());
    }

    for batch in candidates.chunks(30).take(2) {
        let stop = Arc::new(AtomicBool::new(false));
        let (tx, rx) = mpsc::channel::<Option<(String, String)>>();
        for cand in batch {
            let tx_c = tx.clone();
            let stop_c = stop.clone();
            let proxy_url = cand.clone();
            let _ = thread::Builder::new()
                .name("aurawave-proxy-probe".to_string())
                .spawn(move || {
                    let res = probe_single_foreign_proxy(&proxy_url, &stop_c);
                    let _ = tx_c.send(res);
                });
        }
        drop(tx);
        for res in rx.iter() {
            if let Some((proxy_url, country)) = res {
                stop.store(true, Ordering::Release);
                return Ok((proxy_url, country));
            }
        }
    }

    Err("No reachable foreign proxy node found".to_string())
}

pub fn parse_cdn_trace_country(body: &str) -> Option<String> {
    for line in body.lines() {
        if let Some(code) = line.trim().strip_prefix("loc=") {
            let trimmed = code.trim().to_ascii_uppercase();
            if trimmed.len() == 2 && trimmed.bytes().all(|b| b.is_ascii_alphabetic()) {
                return Some(trimmed);
            }
        }
    }
    None
}

pub fn check_exit_region() -> Result<(String, bool), String> {
    let mut builder = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(4))
        .timeout_read(Duration::from_secs(5));
    if let Some(proxy_url) = active_proxy_url() {
        if let Ok(proxy) = ureq::Proxy::new(&proxy_url) {
            builder = builder.proxy(proxy);
        }
    }
    let agent = builder.build();
    let resp = agent
        .get("https://1.1.1.1/cdn-cgi/trace")
        .call()
        .map_err(|e| format!("Network error: {}", e))?;
    let body = resp
        .into_string()
        .map_err(|e| format!("Read error: {}", e))?;
    let code = parse_cdn_trace_country(&body)
        .ok_or_else(|| "Country code not found in trace".to_string())?;
    let unrestricted = is_unrestricted_country(&code);
    Ok((code, unrestricted))
}

struct DohEntry {
    ips: Vec<IpAddr>,
    fresh_until: Instant,
    stale_until: Instant,
}

struct ProxyContext {
    config: RwLock<BypassConfig>,
    doh_cache: RwLock<HashMap<String, DohEntry>>,
    doh_in_flight: Mutex<HashSet<String>>,
    strategy_cache: RwLock<HashMap<String, BypassStrategy>>,
    doh_server_idx: AtomicUsize,
    doh_agent: ureq::Agent,
}

const DOH_FRESH_MIN_SECS: u64 = 300;
const DOH_FRESH_MAX_SECS: u64 = 900;
const DOH_STALE_SECS: u64 = 1800;

const PREWARM_HOSTS: &[&str] = &[
    "soundcloud.com",
    "api-v2.soundcloud.com",
    "a-v2.sndcdn.com",
    "cf-hls-media.sndcdn.com",
    "cf-hls-opus-media.sndcdn.com",
    "cf-media.sndcdn.com",
    "i1.sndcdn.com",
    "wave.sndcdn.com",
    "playback.media-streaming.soundcloud.cloud",
];

fn boost_proxy_thread_priority() {
    unsafe {
        let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL);
    }
}

pub struct BypassProxy {
    port: u16,
    stop: Arc<AtomicBool>,
    ctx: Arc<ProxyContext>,
}

impl BypassProxy {
    pub fn start(config: BypassConfig) -> io::Result<Self> {
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let port = listener.local_addr()?.port();
        let stop = Arc::new(AtomicBool::new(false));
        let doh_agent = ureq::AgentBuilder::new()
            .timeout_connect(DOH_CONNECT_TIMEOUT)
            .timeout_read(DOH_READ_TIMEOUT)
            .build();

        let active_flag = config.is_active_for_external();
        let prewarm_doh = config.doh_enabled && config.custom_proxy.is_empty();
        let ctx = Arc::new(ProxyContext {
            config: RwLock::new(config),
            doh_cache: RwLock::new(HashMap::new()),
            doh_in_flight: Mutex::new(HashSet::new()),
            strategy_cache: RwLock::new(HashMap::new()),
            doh_server_idx: AtomicUsize::new(0),
            doh_agent,
        });

        let proxy = Self { port, stop: stop.clone(), ctx: ctx.clone() };
        let _ = ACTIVE_PROXY_URL.set(proxy.http_proxy_url());
        BYPASS_ENABLED.store(active_flag, Ordering::Release);
        PROXY_RUNNING.store(true, Ordering::Release);

        thread::Builder::new()
            .name("aurawave-bypass-accept".to_string())
            .spawn(move || {
                accept_loop(listener, stop, ctx);
            })?;

        if prewarm_doh {
            let prewarm_ctx = proxy.ctx.clone();
            let prewarm_stop = proxy.stop.clone();
            let _ = thread::Builder::new()
                .name("aurawave-doh-prewarm".to_string())
                .spawn(move || {
                    for &host in PREWARM_HOSTS {
                        if prewarm_stop.load(Ordering::Acquire) {
                            break;
                        }
                        let _ = prewarm_ctx.resolve_host(host, 443, true);
                    }
                });
        }

        Ok(proxy)
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn http_proxy_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port())
    }

    pub fn current_custom_proxy(&self) -> String {
        self.ctx
            .config
            .read()
            .map(|g| g.custom_proxy.clone())
            .unwrap_or_default()
    }

    pub fn auto_detect_and_apply_on_startup(&self) -> Option<(String, String)> {
        let should_scan = self
            .ctx
            .config
            .read()
            .map(|g| g.enabled && g.custom_proxy.is_empty())
            .unwrap_or(false);
        if !should_scan {
            return None;
        }
        // Only auto-apply fast local proxies (WARP/v2rayN/Clash) at startup;
        // public foreign proxies can stall a-v2.sndcdn.com JS bundles and are used on-demand for geo-unlock.
        let detected = auto_detect_unrestricted_local_proxy().map(|(url, country, _label)| (url, country));
        let (url, country) = detected?;
        let mut applied = false;
        if let Ok(mut guard) = self.ctx.config.write() {
            if guard.enabled && guard.custom_proxy.is_empty() {
                guard.custom_proxy = url.clone();
                BYPASS_ENABLED.store(guard.is_active_for_external(), Ordering::Release);
                applied = true;
            }
        }
        if applied {
            Some((url, country))
        } else {
            None
        }
    }

    pub fn update_config(&self, cfg: BypassConfig) {
        let active_flag = cfg.is_active_for_external();
        let mut mode_changed = false;
        if let Ok(mut guard) = self.ctx.config.write() {
            mode_changed = guard.mode != cfg.mode || guard.enabled != cfg.enabled;
            *guard = cfg;
        }
        if mode_changed {
            if let Ok(mut cache) = self.ctx.strategy_cache.write() {
                cache.clear();
            }
        }
        BYPASS_ENABLED.store(active_flag, Ordering::Release);
    }

    pub fn shutdown(&self) {
        PROXY_RUNNING.store(false, Ordering::Release);
        BYPASS_ENABLED.store(false, Ordering::Release);
        if !self.stop.swap(true, Ordering::SeqCst) {
            let addr = SocketAddr::from(([127, 0, 0, 1], self.port));
            let _ = TcpStream::connect_timeout(&addr, Duration::from_millis(100));
        }
    }

    pub fn webview2_browser_args(&self) -> String {
        format!(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,UseEcoQoSForBackgroundProcess,Translate --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --autoplay-policy=no-user-gesture-required --disable-quic --proxy-server=http://127.0.0.1:{} --proxy-bypass-list=\"localhost;127.0.0.1;[::1]\"",
            self.port()
        )
    }
}

impl Drop for BypassProxy {
    fn drop(&mut self) {
        if !self.stop.swap(true, Ordering::SeqCst) {
            let addr = SocketAddr::from(([127, 0, 0, 1], self.port));
            let _ = TcpStream::connect_timeout(&addr, Duration::from_millis(50));
        }
    }
}

fn accept_loop(listener: TcpListener, stop: Arc<AtomicBool>, ctx: Arc<ProxyContext>) {
    boost_proxy_thread_priority();
    loop {
        if stop.load(Ordering::Acquire) {
            break;
        }
        match listener.accept() {
            Ok((stream, _addr)) => {
                if stop.load(Ordering::Acquire) {
                    break;
                }
                let c = ctx.clone();
                let _ = thread::Builder::new()
                    .name("aurawave-bypass-conn".to_string())
                    .spawn(move || {
                        handle_client(stream, c);
                    });
            }
            Err(e) if e.kind() == ErrorKind::Interrupted || e.kind() == ErrorKind::WouldBlock => {
                continue;
            }
            Err(_) => break,
        }
    }
}

fn is_valid_hostname(host: &str) -> bool {
    !host.is_empty()
        && host.len() <= 253
        && host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
}

fn strip_ip_brackets(host: &str) -> &str {
    host.strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(host)
}

fn is_local_host(host: &str) -> bool {
    let bare = strip_ip_brackets(host).trim();
    if bare.eq_ignore_ascii_case("localhost") || bare.to_ascii_lowercase().ends_with(".localhost") {
        return true;
    }
    if let Ok(ip) = bare.parse::<IpAddr>() {
        return ip.is_loopback() || ip.is_unspecified();
    }
    false
}

#[derive(Deserialize)]
struct DohJsonResponse {
    #[serde(default, rename = "Answer")]
    answer: Vec<DohAnswer>,
}

#[derive(Deserialize)]
struct DohAnswer {
    #[serde(default, rename = "type")]
    rr_type: u32,
    #[serde(default)]
    data: String,
    #[serde(default, rename = "TTL")]
    ttl: Option<u64>,
}

impl ProxyContext {
    fn store_doh_entry(&self, key: String, ips: Vec<IpAddr>, ttl_secs: u64) {
        let now = Instant::now();
        let fresh = Duration::from_secs(ttl_secs.clamp(DOH_FRESH_MIN_SECS, DOH_FRESH_MAX_SECS));
        let stale = Duration::from_secs(DOH_STALE_SECS);
        if let Ok(mut cache) = self.doh_cache.write() {
            if cache.len() > 512 {
                cache.retain(|_, entry| entry.stale_until > now);
            }
            cache.insert(
                key,
                DohEntry {
                    ips,
                    fresh_until: now + fresh,
                    stale_until: now + stale,
                },
            );
        }
    }

    fn spawn_doh_refresh(self: &Arc<Self>, key: String) {
        let should_spawn = match self.doh_in_flight.lock() {
            Ok(mut set) => set.insert(key.clone()),
            Err(_) => false,
        };
        if !should_spawn {
            return;
        }
        let ctx = Arc::clone(self);
        let _ = thread::Builder::new()
            .name("aurawave-doh-refresh".to_string())
            .spawn(move || {
                if let Some((ips, ttl_secs)) = ctx.query_doh(&key) {
                    ctx.store_doh_entry(key.clone(), ips, ttl_secs);
                }
                if let Ok(mut set) = ctx.doh_in_flight.lock() {
                    set.remove(&key);
                }
            });
    }

    fn resolve_host(self: &Arc<Self>, host: &str, port: u16, doh_enabled: bool) -> io::Result<Vec<IpAddr>> {
        let bare = strip_ip_brackets(host).trim();
        if let Ok(ip) = bare.parse::<IpAddr>() {
            return Ok(vec![ip]);
        }
        if bare.eq_ignore_ascii_case("localhost") {
            return Ok(vec![IpAddr::V4(Ipv4Addr::LOCALHOST)]);
        }
        if !is_valid_hostname(bare) {
            return Err(io::Error::new(
                ErrorKind::InvalidInput,
                "invalid target hostname",
            ));
        }

        let key = bare.to_ascii_lowercase();
        if doh_enabled {
            let mut stale_hit: Option<Vec<IpAddr>> = None;
            if let Ok(cache) = self.doh_cache.read() {
                if let Some(entry) = cache.get(&key) {
                    let now = Instant::now();
                    if !entry.ips.is_empty() {
                        if now < entry.fresh_until {
                            return Ok(entry.ips.clone());
                        }
                        if now < entry.stale_until {
                            stale_hit = Some(entry.ips.clone());
                        }
                    }
                }
            }
            if let Some(ips) = stale_hit {
                self.spawn_doh_refresh(key);
                return Ok(ips);
            }

            if let Some((ips, ttl_secs)) = self.query_doh(&key) {
                self.store_doh_entry(key, ips.clone(), ttl_secs);
                return Ok(ips);
            }
        }

        let mut v4 = Vec::new();
        let mut v6 = Vec::new();
        for sa in (bare, port).to_socket_addrs()? {
            let ip = sa.ip();
            match ip {
                IpAddr::V4(_) if !v4.contains(&ip) => v4.push(ip),
                IpAddr::V6(_) if !v6.contains(&ip) => v6.push(ip),
                _ => {}
            }
        }
        v4.extend(v6);
        if v4.is_empty() {
            Err(io::Error::new(ErrorKind::NotFound, "no addresses resolved"))
        } else {
            Ok(v4)
        }
    }

    fn query_doh(&self, host_lower: &str) -> Option<(Vec<IpAddr>, u64)> {
        let start = self.doh_server_idx.load(Ordering::Relaxed) % DOH_ENDPOINTS.len();
        for offset in 0..DOH_ENDPOINTS.len() {
            let idx = (start + offset) % DOH_ENDPOINTS.len();
            let url = format!("{}?name={}&type=A", DOH_ENDPOINTS[idx], host_lower);
            let Ok(resp) = self
                .doh_agent
                .get(&url)
                .set("Accept", "application/dns-json")
                .call()
            else {
                continue;
            };
            let Ok(parsed) = resp.into_json::<DohJsonResponse>() else {
                continue;
            };
            let mut ips = Vec::new();
            let mut min_ttl: Option<u64> = None;
            for ans in parsed.answer {
                if ans.rr_type == 1 {
                    if let Ok(v4) = ans.data.trim().parse::<Ipv4Addr>() {
                        let ip = IpAddr::V4(v4);
                        if !ips.contains(&ip) {
                            ips.push(ip);
                        }
                        if let Some(t) = ans.ttl {
                            min_ttl = Some(min_ttl.map_or(t, |cur| cur.min(t)));
                        }
                    }
                }
            }
            if !ips.is_empty() {
                self.doh_server_idx.store(idx, Ordering::Relaxed);
                return Some((ips, min_ttl.unwrap_or(60)));
            }
        }
        None
    }
}

/// Bounds-checked TLS ClientHello parser returning `(sni_start, sni_end)` offsets inside `payload`.
pub fn find_tls_sni(payload: &[u8]) -> Option<(usize, usize)> {
    if payload.len() < 4 || payload[0] != 0x01 {
        return None;
    }
    let hs_len =
        ((payload[1] as usize) << 16) | ((payload[2] as usize) << 8) | (payload[3] as usize);
    let end = payload.len().min(4usize.checked_add(hs_len)?);

    // ClientHello: legacy_version (2) + random (32)
    let mut pos = 4usize.checked_add(34)?;
    if pos >= end {
        return None;
    }

    // legacy_session_id
    let sid_len = *payload.get(pos)? as usize;
    pos = pos.checked_add(1 + sid_len)?;
    if pos + 2 > end {
        return None;
    }

    // cipher_suites
    let cs_len = u16::from_be_bytes([payload[pos], payload[pos + 1]]) as usize;
    pos = pos.checked_add(2 + cs_len)?;
    if pos >= end {
        return None;
    }

    // compression_methods
    let comp_len = *payload.get(pos)? as usize;
    pos = pos.checked_add(1 + comp_len)?;
    if pos + 2 > end {
        return None;
    }

    // extensions
    let ext_total_len = u16::from_be_bytes([payload[pos], payload[pos + 1]]) as usize;
    pos += 2;
    let ext_end = pos.checked_add(ext_total_len)?.min(end);

    while pos + 4 <= ext_end {
        let ext_type = u16::from_be_bytes([payload[pos], payload[pos + 1]]);
        let ext_len = u16::from_be_bytes([payload[pos + 2], payload[pos + 3]]) as usize;
        pos += 4;
        let this_ext_end = pos.checked_add(ext_len)?;
        if this_ext_end > ext_end {
            return None;
        }
        if ext_type == 0x0000 {
            if pos + 2 > this_ext_end {
                return None;
            }
            let list_len = u16::from_be_bytes([payload[pos], payload[pos + 1]]) as usize;
            let mut s_pos = pos + 2;
            let list_end = s_pos.checked_add(list_len)?.min(this_ext_end);
            while s_pos + 3 <= list_end {
                let name_type = payload[s_pos];
                let name_len = u16::from_be_bytes([payload[s_pos + 1], payload[s_pos + 2]]) as usize;
                s_pos += 3;
                let name_end = s_pos.checked_add(name_len)?;
                if name_end > list_end {
                    return None;
                }
                if name_type == 0x00 && name_len > 0 {
                    return Some((s_pos, name_end));
                }
                s_pos = name_end;
            }
            return None;
        }
        pos = this_ext_end;
    }
    None
}

/// Emits valid TLS handshake records `[0x16, ver[0], ver[1], len_hi, len_lo, ...chunk]`
/// whose payloads reassemble identically to `payload`.
pub fn build_tls_records(ver: [u8; 2], payload: &[u8], split_points: &[usize]) -> Vec<Vec<u8>> {
    if payload.is_empty() {
        return vec![vec![0x16, ver[0], ver[1], 0, 0]];
    }
    let mut pts: Vec<usize> = split_points
        .iter()
        .copied()
        .filter(|&p| p > 0 && p < payload.len())
        .collect();
    pts.sort_unstable();
    pts.dedup();

    let mut out = Vec::with_capacity(pts.len() + 1);
    let mut prev = 0usize;
    for pt in pts.into_iter().chain(std::iter::once(payload.len())) {
        let mut cursor = prev;
        while cursor < pt {
            let chunk_end = (cursor + MAX_TLS_RECORD_PAYLOAD).min(pt);
            let chunk = &payload[cursor..chunk_end];
            let len = chunk.len() as u16;
            let mut rec = Vec::with_capacity(5 + chunk.len());
            rec.push(0x16);
            rec.push(ver[0]);
            rec.push(ver[1]);
            rec.extend_from_slice(&len.to_be_bytes());
            rec.extend_from_slice(chunk);
            out.push(rec);
            cursor = chunk_end;
        }
        prev = pt;
    }
    out
}

fn slice_raw_chunks(data: &[u8], split_points: &[usize]) -> Vec<Vec<u8>> {
    if data.is_empty() {
        return Vec::new();
    }
    let mut pts: Vec<usize> = split_points
        .iter()
        .copied()
        .filter(|&p| p > 0 && p < data.len())
        .collect();
    pts.sort_unstable();
    pts.dedup();

    let mut out = Vec::with_capacity(pts.len() + 1);
    let mut prev = 0usize;
    for pt in pts.into_iter().chain(std::iter::once(data.len())) {
        out.push(data[prev..pt].to_vec());
        prev = pt;
    }
    out
}

pub fn fragment_client_hello(record: &[u8], strategy: BypassStrategy) -> Vec<Vec<u8>> {
    if strategy == BypassStrategy::Direct
        || record.len() < 6
        || record[0] != 0x16
        || record[1] != 0x03
    {
        return vec![record.to_vec()];
    }
    let rec_len = u16::from_be_bytes([record[3], record[4]]) as usize;
    if record.len() < 5 + rec_len || record[5] != 0x01 {
        return vec![record.to_vec()];
    }
    let ver = [record[1], record[2]];
    let payload = &record[5..5 + rec_len];
    let trailing = &record[5 + rec_len..];
    let sni = find_tls_sni(payload);

    let mut chunks = match strategy {
        BypassStrategy::Direct => vec![record[..5 + rec_len].to_vec()],
        BypassStrategy::TlsRecordSplitSni => {
            if let Some((s, e)) = sni {
                let mid = (s + ((e - s) / 2).max(2)).min(e);
                build_tls_records(ver, payload, &[(s + 1).min(e), mid])
            } else {
                build_tls_records(ver, payload, &[payload.len() / 2])
            }
        }
        BypassStrategy::TlsMultiFragment => {
            if let Some((s, e)) = sni {
                let step = ((e - s) / 4).max(3);
                let mut pts = Vec::with_capacity(6);
                for p in (s..e).step_by(step) {
                    pts.push(p);
                }
                pts.push(e);
                build_tls_records(ver, payload, &pts)
            } else {
                build_tls_records(ver, payload, &[payload.len() / 2])
            }
        }
        BypassStrategy::TcpSplitSni => {
            let rec_slice = &record[..5 + rec_len];
            if let Some((s, e)) = sni {
                let mid = (s + ((e - s) / 2).max(2)).min(e);
                slice_raw_chunks(rec_slice, &[5 + (s + 1).min(e), 5 + mid])
            } else {
                slice_raw_chunks(rec_slice, &[rec_slice.len() / 2])
            }
        }
    };

    if !trailing.is_empty() {
        chunks.push(trailing.to_vec());
    }
    chunks
}

fn parse_host_port(authority: &str, default_port: u16) -> Option<(String, u16)> {
    let trimmed = authority.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix('[') {
        let end_bracket = rest.find(']')?;
        let host = &rest[..end_bracket];
        let after = &rest[end_bracket + 1..];
        let port = if let Some(p_str) = after.strip_prefix(':') {
            p_str.parse::<u16>().ok()?
        } else if after.is_empty() {
            default_port
        } else {
            return None;
        };
        if host.is_empty() || port == 0 {
            return None;
        }
        return Some((host.to_string(), port));
    }
    if let Some((h, p_str)) = trimmed.rsplit_once(':') {
        if !h.contains(':') {
            let port = p_str.parse::<u16>().ok()?;
            if h.is_empty() || port == 0 {
                return None;
            }
            return Some((h.to_string(), port));
        }
    }
    Some((trimmed.to_string(), default_port))
}

struct ParsedProxyUrl {
    is_socks5: bool,
    host: String,
    port: u16,
    auth: Option<(String, String)>,
}

fn parse_custom_proxy_url(raw: &str) -> io::Result<ParsedProxyUrl> {
    let trimmed = raw.trim();
    let lower = trimmed.to_ascii_lowercase();
    let (is_socks5, default_port, rest) = if lower.starts_with("http://") {
        (false, 8080u16, &trimmed[7..])
    } else if lower.starts_with("https://") {
        (false, 443u16, &trimmed[8..])
    } else if lower.starts_with("socks5://") {
        (true, 1080u16, &trimmed[9..])
    } else if lower.starts_with("socks5h://") {
        (true, 1080u16, &trimmed[10..])
    } else {
        return Err(io::Error::new(
            ErrorKind::InvalidInput,
            "unsupported custom_proxy scheme (expected http://, https://, socks5://, or socks5h://)",
        ));
    };

    let authority_part = rest.split('/').next().unwrap_or("");
    let (auth, host_port) = if let Some((creds, hp)) = authority_part.rsplit_once('@') {
        let (user, pass) = creds.split_once(':').unwrap_or((creds, ""));
        (Some((user.to_string(), pass.to_string())), hp)
    } else {
        (None, authority_part)
    };

    let (host, port) = parse_host_port(host_port, default_port).ok_or_else(|| {
        io::Error::new(ErrorKind::InvalidInput, "invalid custom_proxy host:port")
    })?;
    Ok(ParsedProxyUrl {
        is_socks5,
        host,
        port,
        auth,
    })
}

fn connect_tcp_with_timeout(host: &str, port: u16, timeout: Duration) -> io::Result<TcpStream> {
    let bare = strip_ip_brackets(host);
    let mut last_err = None;
    for sa in (bare, port).to_socket_addrs()? {
        match TcpStream::connect_timeout(&sa, timeout) {
            Ok(s) => return Ok(s),
            Err(e) => last_err = Some(e),
        }
    }
    Err(last_err.unwrap_or_else(|| io::Error::new(ErrorKind::NotFound, "proxy host unresolved")))
}

pub fn connect_via_custom_proxy(
    proxy_url: &str,
    target_host: &str,
    target_port: u16,
) -> io::Result<TcpStream> {
    connect_via_custom_proxy_with_timeout(proxy_url, target_host, target_port, CONNECT_TIMEOUT)
}

fn connect_via_custom_proxy_with_timeout(
    proxy_url: &str,
    target_host: &str,
    target_port: u16,
    timeout: Duration,
) -> io::Result<TcpStream> {
    let parsed = parse_custom_proxy_url(proxy_url)?;
    let mut stream = connect_tcp_with_timeout(&parsed.host, parsed.port, timeout)?;
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));

    if parsed.is_socks5 {
        // Greeting: version 5, 1 or 2 auth methods
        if parsed.auth.is_some() {
            stream.write_all(&[0x05, 0x02, 0x00, 0x02])?;
        } else {
            stream.write_all(&[0x05, 0x01, 0x00])?;
        }
        stream.flush()?;

        let mut choice = [0u8; 2];
        stream.read_exact(&mut choice)?;
        if choice[0] != 0x05 {
            return Err(io::Error::new(ErrorKind::InvalidData, "invalid SOCKS5 greeting"));
        }
        match choice[1] {
            0x00 => {}
            0x02 => {
                let Some((user, pass)) = parsed.auth else {
                    return Err(io::Error::new(ErrorKind::PermissionDenied, "SOCKS5 auth required"));
                };
                let ub = user.as_bytes();
                let pb = pass.as_bytes();
                if ub.len() > 255 || pb.len() > 255 {
                    return Err(io::Error::new(ErrorKind::InvalidInput, "SOCKS5 credentials too long"));
                }
                let mut auth_req = Vec::with_capacity(3 + ub.len() + pb.len());
                auth_req.push(0x01);
                auth_req.push(ub.len() as u8);
                auth_req.extend_from_slice(ub);
                auth_req.push(pb.len() as u8);
                auth_req.extend_from_slice(pb);
                stream.write_all(&auth_req)?;
                stream.flush()?;

                let mut auth_resp = [0u8; 2];
                stream.read_exact(&mut auth_resp)?;
                if auth_resp[1] != 0x00 {
                    return Err(io::Error::new(ErrorKind::PermissionDenied, "SOCKS5 auth rejected"));
                }
            }
            _ => {
                return Err(io::Error::new(
                    ErrorKind::PermissionDenied,
                    "SOCKS5 auth method unsupported",
                ));
            }
        }

        // CONNECT with ATYP=0x03 (remote DNS)
        let hb = target_host.as_bytes();
        if hb.is_empty() || hb.len() > 255 {
            return Err(io::Error::new(ErrorKind::InvalidInput, "invalid target host length"));
        }
        let mut req = Vec::with_capacity(7 + hb.len());
        req.extend_from_slice(&[0x05, 0x01, 0x00, 0x03, hb.len() as u8]);
        req.extend_from_slice(hb);
        req.extend_from_slice(&target_port.to_be_bytes());
        stream.write_all(&req)?;
        stream.flush()?;

        let mut hdr = [0u8; 4];
        stream.read_exact(&mut hdr)?;
        if hdr[0] != 0x05 || hdr[1] != 0x00 {
            return Err(io::Error::new(
                ErrorKind::ConnectionRefused,
                format!("SOCKS5 connect failed with code {}", hdr[1]),
            ));
        }
        match hdr[3] {
            0x01 => {
                let mut skip = [0u8; 6];
                stream.read_exact(&mut skip)?;
            }
            0x03 => {
                let mut len = [0u8; 1];
                stream.read_exact(&mut len)?;
                let mut skip = vec![0u8; len[0] as usize + 2];
                stream.read_exact(&mut skip)?;
            }
            0x04 => {
                let mut skip = [0u8; 18];
                stream.read_exact(&mut skip)?;
            }
            _ => {
                return Err(io::Error::new(ErrorKind::InvalidData, "invalid SOCKS5 ATYP"));
            }
        }
    } else {
        // HTTP CONNECT upstream proxy
        let authority = if target_host.contains(':') {
            format!("[{}]:{}", target_host, target_port)
        } else {
            format!("{}:{}", target_host, target_port)
        };
        let mut req = format!(
            "CONNECT {} HTTP/1.1\r\nHost: {}\r\nProxy-Connection: Keep-Alive\r\n",
            authority, authority
        );
        if let Some((user, pass)) = parsed.auth {
            let token = base64::engine::general_purpose::STANDARD
                .encode(format!("{}:{}", user, pass).as_bytes());
            req.push_str(&format!("Proxy-Authorization: Basic {}\r\n", token));
        }
        req.push_str("\r\n");
        stream.write_all(req.as_bytes())?;
        stream.flush()?;

        let (hdr_bytes, _) = read_http_header(&mut stream)?;
        let status_line = std::str::from_utf8(&hdr_bytes)
            .unwrap_or("")
            .lines()
            .next()
            .unwrap_or("");
        let ok = status_line
            .split_whitespace()
            .nth(1)
            .and_then(|code| code.parse::<u16>().ok())
            .is_some_and(|code| (200..300).contains(&code));
        if !ok {
            return Err(io::Error::new(
                ErrorKind::ConnectionRefused,
                "upstream HTTP proxy rejected CONNECT",
            ));
        }
    }

    let _ = stream.set_read_timeout(None);
    let _ = stream.set_write_timeout(None);
    Ok(stream)
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n").map(|i| i + 4)
}

fn read_http_header(stream: &mut TcpStream) -> io::Result<(Vec<u8>, Vec<u8>)> {
    let mut buf = Vec::with_capacity(1024);
    let mut tmp = [0u8; 2048];
    loop {
        if let Some(end) = find_header_end(&buf) {
            let leftover = buf.split_off(end);
            return Ok((buf, leftover));
        }
        if buf.len() >= MAX_HEADER_BYTES {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                "HTTP proxy header exceeded 16 KB",
            ));
        }
        let max_read = (MAX_HEADER_BYTES - buf.len()).min(tmp.len());
        match stream.read(&mut tmp[..max_read]) {
            Ok(0) => return Err(io::Error::new(ErrorKind::UnexpectedEof, "EOF reading header")),
            Ok(n) => buf.extend_from_slice(&tmp[..n]),
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
}

fn read_initial_payload(client: &mut TcpStream, leftover: &[u8]) -> io::Result<(Vec<u8>, Vec<u8>)> {
    let mut buf = leftover.to_vec();
    let mut tmp = [0u8; 4096];

    while buf.len() < 5 {
        match client.read(&mut tmp) {
            Ok(0) => break,
            Ok(n) => buf.extend_from_slice(&tmp[..n]),
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(e) => {
                if buf.is_empty() {
                    return Err(e);
                }
                break;
            }
        }
    }

    if buf.is_empty() {
        return Err(io::Error::new(ErrorKind::UnexpectedEof, "empty client payload"));
    }

    if buf.len() >= 5 && buf[0] == 0x16 && buf[1] == 0x03 {
        let rec_len = u16::from_be_bytes([buf[3], buf[4]]) as usize;
        if rec_len <= MAX_TLS_RECORD_PAYLOAD {
            let total = 5 + rec_len;
            while buf.len() < total {
                let need = (total - buf.len()).min(tmp.len());
                match client.read(&mut tmp[..need]) {
                    Ok(0) => {
                        return Err(io::Error::new(
                            ErrorKind::UnexpectedEof,
                            "EOF inside TLS ClientHello",
                        ));
                    }
                    Ok(n) => buf.extend_from_slice(&tmp[..n]),
                    Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                    Err(e) => return Err(e),
                }
            }
            let trailing = buf.split_off(total);
            return Ok((buf, trailing));
        }
    }

    Ok((buf, Vec::new()))
}

fn handle_client(mut client: TcpStream, ctx: Arc<ProxyContext>) {
    boost_proxy_thread_priority();
    let _ = client.set_nodelay(true);
    let _ = client.set_read_timeout(Some(Duration::from_secs(10)));

    let Ok((hdr_bytes, leftover)) = read_http_header(&mut client) else {
        return;
    };
    let Ok(hdr_str) = std::str::from_utf8(&hdr_bytes) else {
        return;
    };
    let first_line = hdr_str.lines().next().unwrap_or("").trim_end_matches('\r');
    let mut parts = first_line.split_whitespace();
    let (Some(method), Some(target), Some(version)) = (parts.next(), parts.next(), parts.next())
    else {
        let _ = client.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n");
        return;
    };

    if method.eq_ignore_ascii_case("CONNECT") {
        let Some((host, port)) = parse_host_port(target, 443) else {
            let _ = client.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n");
            return;
        };
        handle_connect(client, &ctx, &host, port, leftover);
    } else {
        handle_plain_http(client, &ctx, method, target, version, hdr_str, leftover);
    }
}

fn parent_domain_key(host_lower: &str) -> Option<&'static str> {
    if host_lower == "sndcdn.com" || host_lower.ends_with(".sndcdn.com") {
        Some("sndcdn.com")
    } else if host_lower == "soundcloud.com" || host_lower.ends_with(".soundcloud.com") {
        Some("soundcloud.com")
    } else if host_lower == "soundcloud.cloud" || host_lower.ends_with(".soundcloud.cloud") {
        Some("soundcloud.cloud")
    } else {
        None
    }
}

fn build_strategy_order(
    cfg: &BypassConfig,
    host_lower: &str,
    cache: &RwLock<HashMap<String, BypassStrategy>>,
) -> Vec<BypassStrategy> {
    if !cfg.enabled || cfg.mode == BypassMode::Off || is_local_host(host_lower) {
        return vec![BypassStrategy::Direct];
    }
    let mut out = Vec::with_capacity(5);
    let mut push_unique = |s: BypassStrategy| {
        if !out.contains(&s) {
            out.push(s);
        }
    };
    match cfg.mode {
        BypassMode::Auto => {
            if let Ok(guard) = cache.read() {
                if let Some(&cached) = guard
                    .get(host_lower)
                    .or_else(|| parent_domain_key(host_lower).and_then(|p| guard.get(p)))
                {
                    push_unique(cached);
                }
            }
            push_unique(BypassStrategy::TlsRecordSplitSni);
            push_unique(BypassStrategy::TlsMultiFragment);
            push_unique(BypassStrategy::TcpSplitSni);
            push_unique(BypassStrategy::Direct);
        }
        BypassMode::TlsRecordSplit => {
            push_unique(BypassStrategy::TlsRecordSplitSni);
            push_unique(BypassStrategy::Direct);
        }
        BypassMode::TlsMultiFragment => {
            push_unique(BypassStrategy::TlsMultiFragment);
            push_unique(BypassStrategy::Direct);
        }
        BypassMode::TcpSplit => {
            push_unique(BypassStrategy::TcpSplitSni);
            push_unique(BypassStrategy::Direct);
        }
        BypassMode::Off => push_unique(BypassStrategy::Direct),
    }
    out
}

fn handle_connect(
    mut client: TcpStream,
    ctx: &Arc<ProxyContext>,
    host: &str,
    port: u16,
    leftover: Vec<u8>,
) {
    let cfg = ctx
        .config
        .read()
        .map(|g| g.clone())
        .unwrap_or_else(|_| BypassConfig {
            enabled: true,
            mode: BypassMode::Auto,
            doh_enabled: true,
            custom_proxy: String::new(),
            proxy_scope: "soundcloud".to_string(),
        });

    if !cfg.custom_proxy.is_empty() && should_use_custom_proxy(host, &cfg.proxy_scope) {
        let Ok(mut upstream) = connect_via_custom_proxy(&cfg.custom_proxy, host, port) else {
            let _ = client.write_all(b"HTTP/1.1 502 Bad Gateway\r\n\r\n");
            return;
        };
        if client
            .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
            .is_err()
        {
            return;
        }
        let _ = client.flush();
        let _ = client.set_read_timeout(None);
        let _ = client.set_write_timeout(None);
        if !leftover.is_empty() && upstream.write_all(&leftover).is_err() {
            return;
        }
        relay(client, upstream);
        return;
    }

    if client
        .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        .is_err()
    {
        return;
    }
    let _ = client.flush();

    let _ = client.set_read_timeout(Some(Duration::from_secs(5)));
    let Ok((initial_record, extra_trailing)) = read_initial_payload(&mut client, &leftover) else {
        return;
    };

    let Ok(ips) = ctx.resolve_host(host, port, cfg.doh_enabled) else {
        return;
    };
    if ips.is_empty() {
        return;
    }

    let host_lower = strip_ip_brackets(host).to_ascii_lowercase();
    let strategies = build_strategy_order(&cfg, &host_lower, &ctx.strategy_cache);
    let total_strats = strategies.len();
    let mut server_buf = [0u8; 4096];

    for (s_idx, strategy) in strategies.into_iter().enumerate() {
        let chunks = fragment_client_hello(&initial_record, strategy);
        let pace = match strategy {
            BypassStrategy::TlsRecordSplitSni
            | BypassStrategy::TcpSplitSni
            | BypassStrategy::TlsMultiFragment => Duration::from_millis(1),
            BypassStrategy::Direct => Duration::ZERO,
        };

        let has_fallback = s_idx + 1 < total_strats && strategy != BypassStrategy::Direct;
        let ip_limit = if has_fallback { 1 } else { 2 };
        let attempt_timeout = if has_fallback {
            Duration::from_millis(2500)
        } else {
            READ_TIMEOUT
        };

        for ip in ips.iter().take(ip_limit) {
            let addr = SocketAddr::new(*ip, port);
            let Ok(mut upstream) = TcpStream::connect_timeout(&addr, attempt_timeout) else {
                continue;
            };
            let _ = upstream.set_nodelay(true);
            let _ = upstream.set_write_timeout(Some(attempt_timeout));

            let mut write_ok = true;
            for (idx, chunk) in chunks.iter().enumerate() {
                if upstream.write_all(chunk).is_err() {
                    write_ok = false;
                    break;
                }
                if !pace.is_zero() && idx + 1 < chunks.len() {
                    let _ = upstream.flush();
                    thread::sleep(pace);
                }
            }
            if !write_ok || upstream.flush().is_err() {
                continue;
            }

            let _ = upstream.set_read_timeout(Some(attempt_timeout));
            match upstream.read(&mut server_buf) {
                Ok(n) if n > 0 => {
                    if initial_record[0] == 0x16
                        && server_buf[0] == 0x15
                        && strategy != BypassStrategy::Direct
                    {
                        continue;
                    }
                    if cfg.enabled && cfg.mode != BypassMode::Off && !is_local_host(&host_lower) {
                        if let Ok(mut cache) = ctx.strategy_cache.write() {
                            if cache.len() > 512 {
                                cache.clear();
                            }
                            if let Some(parent) = parent_domain_key(&host_lower) {
                                cache.insert(parent.to_string(), strategy);
                            }
                            cache.insert(host_lower, strategy);
                        }
                    }

                    let _ = client.set_read_timeout(None);
                    let _ = client.set_write_timeout(None);
                    let _ = upstream.set_read_timeout(None);
                    let _ = upstream.set_write_timeout(None);

                    if client.write_all(&server_buf[..n]).is_err() {
                        return;
                    }
                    let _ = client.flush();
                    if !extra_trailing.is_empty() && upstream.write_all(&extra_trailing).is_err() {
                        return;
                    }
                    relay(client, upstream);
                    return;
                }
                _ => continue,
            }
        }
    }
}

fn parse_absolute_http_uri(target: &str) -> Option<(String, u16, String)> {
    let lower = target.to_ascii_lowercase();
    let rest = if lower.starts_with("http://") {
        &target[7..]
    } else {
        return None;
    };
    let split_idx = rest.find(['/', '?']);
    let (authority, path) = match split_idx {
        Some(i) if rest.as_bytes()[i] == b'/' => (&rest[..i], rest[i..].to_string()),
        Some(i) => (&rest[..i], format!("/{}", &rest[i..])),
        None => (rest, "/".to_string()),
    };
    let (host, port) = parse_host_port(authority, 80)?;
    Some((host, port, path))
}

fn handle_plain_http(
    mut client: TcpStream,
    ctx: &Arc<ProxyContext>,
    method: &str,
    target: &str,
    version: &str,
    hdr_str: &str,
    leftover: Vec<u8>,
) {
    let Some((host, port, origin_path)) = parse_absolute_http_uri(target) else {
        let _ = client.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n");
        return;
    };

    let cfg = ctx
        .config
        .read()
        .map(|g| g.clone())
        .unwrap_or_else(|_| BypassConfig {
            enabled: true,
            mode: BypassMode::Auto,
            doh_enabled: true,
            custom_proxy: String::new(),
            proxy_scope: "soundcloud".to_string(),
        });

    let mut rewritten = String::with_capacity(hdr_str.len());
    rewritten.push_str(&format!("{} {} {}\r\n", method, origin_path, version));
    for line in hdr_str.split("\r\n").skip(1) {
        if line.is_empty() {
            continue;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("proxy-connection") {
                rewritten.push_str(&format!("Connection:{}\r\n", v));
                continue;
            }
        }
        rewritten.push_str(line);
        rewritten.push_str("\r\n");
    }
    rewritten.push_str("\r\n");

    let use_custom = !cfg.custom_proxy.is_empty() && should_use_custom_proxy(&host, &cfg.proxy_scope);
    let mut upstream = if use_custom {
        match connect_via_custom_proxy(&cfg.custom_proxy, &host, port) {
            Ok(s) => s,
            Err(_) => {
                let _ = client.write_all(b"HTTP/1.1 502 Bad Gateway\r\n\r\n");
                return;
            }
        }
    } else {
        let Ok(ips) = ctx.resolve_host(&host, port, cfg.doh_enabled) else {
            let _ = client.write_all(b"HTTP/1.1 502 Bad Gateway\r\n\r\n");
            return;
        };
        let mut connected = None;
        for ip in ips.iter().take(2) {
            if let Ok(s) = TcpStream::connect_timeout(&SocketAddr::new(*ip, port), CONNECT_TIMEOUT) {
                connected = Some(s);
                break;
            }
        }
        let Some(s) = connected else {
            let _ = client.write_all(b"HTTP/1.1 502 Bad Gateway\r\n\r\n");
            return;
        };
        s
    };

    let _ = upstream.set_nodelay(true);
    let _ = client.set_read_timeout(None);
    let _ = client.set_write_timeout(None);
    let _ = upstream.set_read_timeout(None);
    let _ = upstream.set_write_timeout(None);

    let raw_req = rewritten.as_bytes();
    let split_http = cfg.enabled
        && cfg.mode != BypassMode::Off
        && !use_custom
        && !is_local_host(&host);
    if split_http {
        if let Some(pos) = rewritten.to_ascii_lowercase().find("\r\nhost:") {
            let split_at = pos + 4; // splits inside "Host:" -> "\r\nHo" | "st:..."
            if upstream.write_all(&raw_req[..split_at]).is_err()
                || upstream.flush().is_err()
                || {
                    thread::sleep(Duration::from_millis(1));
                    upstream.write_all(&raw_req[split_at..]).is_err()
                }
            {
                return;
            }
        } else if upstream.write_all(raw_req).is_err() {
            return;
        }
    } else if upstream.write_all(raw_req).is_err() {
        return;
    }

    if !leftover.is_empty() && upstream.write_all(&leftover).is_err() {
        return;
    }
    let _ = upstream.flush();

    relay(client, upstream);
}

fn copy_and_shutdown(mut src: TcpStream, mut dst: TcpStream) {
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        match src.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                if dst.write_all(&buf[..n]).is_err() {
                    break;
                }
            }
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
    let _ = dst.shutdown(Shutdown::Write);
}

fn relay(client: TcpStream, upstream: TcpStream) {
    let Ok(c_clone) = client.try_clone() else {
        return;
    };
    let Ok(u_clone) = upstream.try_clone() else {
        return;
    };

    let t = thread::Builder::new()
        .name("aurawave-bypass-relay".to_string())
        .spawn(move || {
            boost_proxy_thread_priority();
            copy_and_shutdown(client, u_clone);
        });

    copy_and_shutdown(upstream, c_clone);
    if let Ok(handle) = t {
        let _ = handle.join();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_mock_client_hello(host: &str, padding_ext_len: usize, trailing_ext: bool) -> Vec<u8> {
        let mut exts = Vec::new();
        if padding_ext_len > 0 {
            // Simulate large PQ key_share (0x0033) before SNI
            exts.extend_from_slice(&[0x00, 0x33]);
            exts.extend_from_slice(&(padding_ext_len as u16).to_be_bytes());
            exts.extend(std::iter::repeat(0xABu8).take(padding_ext_len));
        }

        // server_name extension (0x0000)
        let hb = host.as_bytes();
        let sni_entry_len = 1 + 2 + hb.len();
        let sni_list_len = sni_entry_len;
        let sni_ext_len = 2 + sni_list_len;
        exts.extend_from_slice(&[0x00, 0x00]);
        exts.extend_from_slice(&(sni_ext_len as u16).to_be_bytes());
        exts.extend_from_slice(&(sni_list_len as u16).to_be_bytes());
        exts.push(0x00); // host_name
        exts.extend_from_slice(&(hb.len() as u16).to_be_bytes());
        exts.extend_from_slice(hb);

        if trailing_ext {
            // supported_versions (0x002b) after SNI
            exts.extend_from_slice(&[0x00, 0x2b, 0x00, 0x03, 0x02, 0x03, 0x04]);
        }

        let mut body = Vec::new();
        body.extend_from_slice(&[0x03, 0x03]); // legacy_version TLS 1.2
        body.extend_from_slice(&[0x11u8; 32]); // random
        body.push(32); // session_id len
        body.extend_from_slice(&[0x22u8; 32]); // session_id
        body.extend_from_slice(&[0x00, 0x04, 0x13, 0x01, 0x13, 0x02]); // cipher suites
        body.extend_from_slice(&[0x01, 0x00]); // compression methods
        body.extend_from_slice(&(exts.len() as u16).to_be_bytes());
        body.extend_from_slice(&exts);

        let hs_len = body.len();
        let mut payload = Vec::with_capacity(4 + hs_len);
        payload.push(0x01); // ClientHello
        payload.push(((hs_len >> 16) & 0xFF) as u8);
        payload.push(((hs_len >> 8) & 0xFF) as u8);
        payload.push((hs_len & 0xFF) as u8);
        payload.extend_from_slice(&body);
        payload
    }

    fn wrap_tls_record(payload: &[u8]) -> Vec<u8> {
        let mut rec = Vec::with_capacity(5 + payload.len());
        rec.extend_from_slice(&[0x16, 0x03, 0x01]);
        rec.extend_from_slice(&(payload.len() as u16).to_be_bytes());
        rec.extend_from_slice(payload);
        rec
    }

    #[test]
    fn tls_sni_parser_finds_exact_hostname_offset() {
        let std_payload = build_mock_client_hello("soundcloud.com", 0, true);
        let (s, e) = find_tls_sni(&std_payload).expect("SNI should be found");
        assert_eq!(&std_payload[s..e], b"soundcloud.com");

        let pq_payload = build_mock_client_hello("api-v2.soundcloud.com", 1400, true);
        assert!(pq_payload.len() > 1400);
        let (s2, e2) = find_tls_sni(&pq_payload).expect("PQ SNI should be found");
        assert_eq!(&pq_payload[s2..e2], b"api-v2.soundcloud.com");

        assert!(find_tls_sni(&[0x02, 0x00, 0x00, 0x05, 0x03, 0x03]).is_none());
        assert!(find_tls_sni(&std_payload[..20]).is_none());
    }

    #[test]
    fn tls_record_fragmentation_preserves_bytes_and_splits_sni() {
        let payload = build_mock_client_hello("soundcloud.com", 120, true);
        let record = wrap_tls_record(&payload);
        let needle = b"soundcloud.com";

        for strat in [
            BypassStrategy::TlsRecordSplitSni,
            BypassStrategy::TlsMultiFragment,
        ] {
            let frags = fragment_client_hello(&record, strat);
            assert!(frags.len() >= 3);
            let mut reassembled = Vec::new();
            for f in &frags {
                assert_eq!(f[0], 0x16);
                assert_eq!(&f[1..3], &[0x03, 0x01]);
                let flen = u16::from_be_bytes([f[3], f[4]]) as usize;
                assert_eq!(flen, f.len() - 5);
                assert!(!f.windows(needle.len()).any(|w| w == needle));
                reassembled.extend_from_slice(&f[5..]);
            }
            assert_eq!(reassembled, payload);
        }

        let tcp_chunks = fragment_client_hello(&record, BypassStrategy::TcpSplitSni);
        assert!(tcp_chunks.len() >= 3);
        let mut raw_reassembled = Vec::new();
        for c in &tcp_chunks {
            assert!(!c.windows(needle.len()).any(|w| w == needle));
            raw_reassembled.extend_from_slice(c);
        }
        assert_eq!(raw_reassembled, record);
    }

    #[test]
    fn local_proxy_connect_roundtrip_over_loopback() {
        let payload = build_mock_client_hello("soundcloud.com", 0, true);
        let record = wrap_tls_record(&payload);
        let expected_payload = payload.clone();

        let server_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let server_port = server_listener.local_addr().unwrap().port();
        let srv_thread = thread::spawn(move || {
            let (mut sock, _) = server_listener.accept().unwrap();
            let mut hdr = [0u8; 5];
            sock.read_exact(&mut hdr).unwrap();
            assert_eq!(hdr[0], 0x16);
            let len = u16::from_be_bytes([hdr[3], hdr[4]]) as usize;
            let mut body = vec![0u8; len];
            sock.read_exact(&mut body).unwrap();
            assert_eq!(body, expected_payload);

            // Mock ServerHello
            sock.write_all(&[0x16, 0x03, 0x03, 0x00, 0x05, 0x02, 0x00, 0x00, 0x01, 0x00])
                .unwrap();
            sock.flush().unwrap();

            let mut echo_buf = [0u8; 16];
            let n = sock.read(&mut echo_buf).unwrap();
            sock.write_all(&echo_buf[..n]).unwrap();
            sock.flush().unwrap();
        });

        let proxy = BypassProxy::start(BypassConfig {
            enabled: true,
            mode: BypassMode::Auto,
            doh_enabled: false,
            custom_proxy: String::new(),
            proxy_scope: "soundcloud".to_string(),
        })
        .unwrap();

        let mut client =
            TcpStream::connect(SocketAddr::from(([127, 0, 0, 1], proxy.port()))).unwrap();
        let connect_req = format!(
            "CONNECT 127.0.0.1:{} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\r\n",
            server_port, server_port
        );
        client.write_all(connect_req.as_bytes()).unwrap();
        let (resp_hdr, extra) = read_http_header(&mut client).unwrap();
        let resp_str = std::str::from_utf8(&resp_hdr).unwrap();
        assert!(resp_str.contains("200 Connection Established"));
        assert!(extra.is_empty());

        client.write_all(&record).unwrap();
        client.flush().unwrap();

        let mut sh = [0u8; 10];
        client.read_exact(&mut sh).unwrap();
        assert_eq!(&sh, &[0x16, 0x03, 0x03, 0x00, 0x05, 0x02, 0x00, 0x00, 0x01, 0x00]);

        client.write_all(b"PING").unwrap();
        client.flush().unwrap();
        let mut pong = [0u8; 4];
        client.read_exact(&mut pong).unwrap();
        assert_eq!(&pong, b"PING");

        proxy.shutdown();
        let _ = srv_thread.join();
    }

    #[test]
    fn local_proxy_auto_failover_recovers_from_dpi_reset() {
        let host = "dpi-blocked.soundcloud.test";
        let payload = build_mock_client_hello(host, 64, true);
        let record = wrap_tls_record(&payload);
        let expected_payload = payload.clone();

        let server_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let server_port = server_listener.local_addr().unwrap().port();
        let srv_thread = thread::spawn(move || {
            // Attempt 1 (TlsRecordSplitSni): simulate DPI drop/reset before ServerHello
            {
                let (mut s1, _) = server_listener.accept().unwrap();
                let mut tmp = [0u8; 256];
                let _ = s1.read(&mut tmp);
                drop(s1);
            }
            // Attempt 2 (TlsMultiFragment): read fragmented records and reassemble
            {
                let (mut s2, _) = server_listener.accept().unwrap();
                let mut reassembled = Vec::new();
                while reassembled.len() < expected_payload.len() {
                    let mut hdr = [0u8; 5];
                    s2.read_exact(&mut hdr).unwrap();
                    assert_eq!(hdr[0], 0x16);
                    let rlen = u16::from_be_bytes([hdr[3], hdr[4]]) as usize;
                    let mut chunk = vec![0u8; rlen];
                    s2.read_exact(&mut chunk).unwrap();
                    reassembled.extend_from_slice(&chunk);
                }
                assert_eq!(reassembled, expected_payload);

                s2.write_all(&[0x16, 0x03, 0x03, 0x00, 0x05, 0x02, 0x00, 0x00, 0x01, 0x00])
                    .unwrap();
                s2.flush().unwrap();

                let mut echo_buf = [0u8; 16];
                let n = s2.read(&mut echo_buf).unwrap();
                s2.write_all(&echo_buf[..n]).unwrap();
                s2.flush().unwrap();
            }
        });

        let proxy = BypassProxy::start(BypassConfig {
            enabled: true,
            mode: BypassMode::Auto,
            doh_enabled: true,
            custom_proxy: String::new(),
            proxy_scope: "soundcloud".to_string(),
        })
        .unwrap();

        // Pre-seed DoH cache so host resolves to loopback without external DNS
        {
            let now = Instant::now();
            let mut cache = proxy.ctx.doh_cache.write().unwrap();
            cache.insert(
                host.to_string(),
                DohEntry {
                    ips: vec![IpAddr::V4(Ipv4Addr::LOCALHOST)],
                    fresh_until: now + Duration::from_secs(60),
                    stale_until: now + Duration::from_secs(300),
                },
            );
        }

        let mut client =
            TcpStream::connect(SocketAddr::from(([127, 0, 0, 1], proxy.port()))).unwrap();
        let connect_req = format!(
            "CONNECT {}:{} HTTP/1.1\r\nHost: {}:{}\r\n\r\n",
            host, server_port, host, server_port
        );
        client.write_all(connect_req.as_bytes()).unwrap();
        let (resp_hdr, _) = read_http_header(&mut client).unwrap();
        assert!(std::str::from_utf8(&resp_hdr)
            .unwrap()
            .contains("200 Connection Established"));

        client.write_all(&record).unwrap();
        client.flush().unwrap();

        let mut sh = [0u8; 10];
        client.read_exact(&mut sh).unwrap();
        assert_eq!(&sh, &[0x16, 0x03, 0x03, 0x00, 0x05, 0x02, 0x00, 0x00, 0x01, 0x00]);

        client.write_all(b"RECOVERED").unwrap();
        client.flush().unwrap();
        let mut out = [0u8; 9];
        client.read_exact(&mut out).unwrap();
        assert_eq!(&out, b"RECOVERED");

        let cached_strat = proxy
            .ctx
            .strategy_cache
            .read()
            .unwrap()
            .get(host)
            .copied();
        assert_eq!(cached_strat, Some(BypassStrategy::TlsMultiFragment));

        proxy.shutdown();
        let _ = srv_thread.join();
    }

    #[test]
    fn local_proxy_auto_failover_recovers_from_tls_alert() {
        let host = "alert-test.soundcloud.test";
        let payload = build_mock_client_hello(host, 64, true);
        let record = wrap_tls_record(&payload);
        let expected_payload = payload.clone();

        let server_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let server_port = server_listener.local_addr().unwrap().port();
        let srv_thread = thread::spawn(move || {
            // Attempt 1 (TlsRecordSplitSni): return fatal TLS Alert (0x15)
            {
                let (mut s1, _) = server_listener.accept().unwrap();
                let mut tmp = [0u8; 512];
                let _ = s1.read(&mut tmp);
                s1.write_all(&[0x15, 0x03, 0x03, 0x00, 0x02, 0x02, 0x28])
                    .unwrap();
                s1.flush().unwrap();
            }
            // Attempt 2 (TlsMultiFragment): respond with ServerHello
            {
                let (mut s2, _) = server_listener.accept().unwrap();
                let mut reassembled = Vec::new();
                while reassembled.len() < expected_payload.len() {
                    let mut hdr = [0u8; 5];
                    s2.read_exact(&mut hdr).unwrap();
                    assert_eq!(hdr[0], 0x16);
                    let rlen = u16::from_be_bytes([hdr[3], hdr[4]]) as usize;
                    let mut chunk = vec![0u8; rlen];
                    s2.read_exact(&mut chunk).unwrap();
                    reassembled.extend_from_slice(&chunk);
                }
                assert_eq!(reassembled, expected_payload);

                s2.write_all(&[0x16, 0x03, 0x03, 0x00, 0x05, 0x02, 0x00, 0x00, 0x01, 0x00])
                    .unwrap();
                s2.flush().unwrap();

                let mut echo_buf = [0u8; 16];
                let n = s2.read(&mut echo_buf).unwrap();
                s2.write_all(&echo_buf[..n]).unwrap();
                s2.flush().unwrap();
            }
        });

        let proxy = BypassProxy::start(BypassConfig {
            enabled: true,
            mode: BypassMode::Auto,
            doh_enabled: true,
            custom_proxy: String::new(),
            proxy_scope: "soundcloud".to_string(),
        })
        .unwrap();

        {
            let now = Instant::now();
            let mut cache = proxy.ctx.doh_cache.write().unwrap();
            cache.insert(
                host.to_string(),
                DohEntry {
                    ips: vec![IpAddr::V4(Ipv4Addr::LOCALHOST)],
                    fresh_until: now + Duration::from_secs(60),
                    stale_until: now + Duration::from_secs(300),
                },
            );
        }

        let mut client =
            TcpStream::connect(SocketAddr::from(([127, 0, 0, 1], proxy.port()))).unwrap();
        let connect_req = format!(
            "CONNECT {}:{} HTTP/1.1\r\nHost: {}:{}\r\n\r\n",
            host, server_port, host, server_port
        );
        client.write_all(connect_req.as_bytes()).unwrap();
        let (resp_hdr, _) = read_http_header(&mut client).unwrap();
        assert!(std::str::from_utf8(&resp_hdr)
            .unwrap()
            .contains("200 Connection Established"));

        client.write_all(&record).unwrap();
        client.flush().unwrap();

        let mut sh = [0u8; 10];
        client.read_exact(&mut sh).unwrap();
        assert_eq!(&sh, &[0x16, 0x03, 0x03, 0x00, 0x05, 0x02, 0x00, 0x00, 0x01, 0x00]);

        client.write_all(b"ALERT_OK").unwrap();
        client.flush().unwrap();
        let mut out = [0u8; 8];
        client.read_exact(&mut out).unwrap();
        assert_eq!(&out, b"ALERT_OK");

        let cached_strat = proxy
            .ctx
            .strategy_cache
            .read()
            .unwrap()
            .get(host)
            .copied();
        assert_eq!(cached_strat, Some(BypassStrategy::TlsMultiFragment));

        proxy.shutdown();
        let _ = srv_thread.join();
    }

    #[test]
    fn gaming_anti_throttling_parent_domain_cache_and_swr_doh() {
        let proxy = BypassProxy::start(BypassConfig {
            enabled: true,
            mode: BypassMode::Auto,
            doh_enabled: false,
            custom_proxy: String::new(),
            proxy_scope: "soundcloud".to_string(),
        })
        .unwrap();

        let args = proxy.webview2_browser_args();
        assert!(args.contains("--disable-background-timer-throttling"));
        assert!(args.contains("--disable-backgrounding-occluded-windows"));
        assert!(args.contains("--disable-renderer-backgrounding"));
        assert!(args.contains("CalculateNativeWinOcclusion"));
        assert!(args.contains("IntensiveWakeUpThrottling"));
        assert!(args.contains("UseEcoQoSForBackgroundProcess"));

        assert_eq!(parent_domain_key("cf-hls-media.sndcdn.com"), Some("sndcdn.com"));
        assert_eq!(parent_domain_key("api-v2.soundcloud.com"), Some("soundcloud.com"));
        assert_eq!(
            parent_domain_key("playback.media-streaming.soundcloud.cloud"),
            Some("soundcloud.cloud")
        );
        assert_eq!(parent_domain_key("example.com"), None);

        let cfg = BypassConfig {
            enabled: true,
            mode: BypassMode::Auto,
            doh_enabled: true,
            custom_proxy: String::new(),
            proxy_scope: "soundcloud".to_string(),
        };
        {
            let mut sc = proxy.ctx.strategy_cache.write().unwrap();
            sc.insert("sndcdn.com".to_string(), BypassStrategy::TlsMultiFragment);
        }
        let order = build_strategy_order(&cfg, "cf-hls-opus-media.sndcdn.com", &proxy.ctx.strategy_cache);
        assert_eq!(order[0], BypassStrategy::TlsMultiFragment);

        let swr_host = "swr-test.invalid";
        let expected_ip = IpAddr::V4(Ipv4Addr::new(127, 0, 0, 2));
        {
            let now = Instant::now();
            let mut cache = proxy.ctx.doh_cache.write().unwrap();
            cache.insert(
                swr_host.to_string(),
                DohEntry {
                    ips: vec![expected_ip],
                    fresh_until: now - Duration::from_secs(5),
                    stale_until: now + Duration::from_secs(120),
                },
            );
        }
        let resolved = proxy.ctx.resolve_host(swr_host, 443, true).unwrap();
        assert_eq!(resolved, vec![expected_ip]);

        proxy.shutdown();
    }

    #[test]
    fn region_scope_socks5h_and_cdn_trace_parsing() {
        assert!(should_use_custom_proxy("soundcloud.com", "soundcloud"));
        assert!(should_use_custom_proxy("cf-hls-media.sndcdn.com", "soundcloud"));
        assert!(should_use_custom_proxy("playback.media-streaming.soundcloud.cloud", "soundcloud"));
        assert!(should_use_custom_proxy("lrclib.net", "soundcloud"));
        assert!(should_use_custom_proxy("1.1.1.1", "soundcloud"));
        assert!(!should_use_custom_proxy("api.music.yandex.net", "soundcloud"));
        assert!(!should_use_custom_proxy("127.0.0.1", "all"));
        assert!(should_use_custom_proxy("api.music.yandex.net", "all"));

        let parsed = parse_custom_proxy_url("socks5h://user:pass@127.0.0.1:10808").unwrap();
        assert!(parsed.is_socks5);
        assert_eq!(parsed.host, "127.0.0.1");
        assert_eq!(parsed.port, 10808);
        assert_eq!(parsed.auth, Some(("user".to_string(), "pass".to_string())));

        let trace = "fl=123f45\nh=1.1.1.1\nip=1.2.3.4\nts=1700000\nloc=DE\ntls=TLSv1.3\n";
        assert_eq!(parse_cdn_trace_country(trace), Some("DE".to_string()));
        assert_eq!(parse_cdn_trace_country("loc=invalid\n"), None);
        assert!(is_unrestricted_country("DE"));
        assert!(is_unrestricted_country("NL"));
        assert!(!is_unrestricted_country("RU"));
        assert!(!is_unrestricted_country("ru"));
        assert!(!is_unrestricted_country("BY"));
    }

    #[test]
    fn foreign_proxy_candidate_parsing_and_startup_guard() {
        assert_eq!(
            normalize_proxy_candidate("198.51.100.10:1080"),
            Some("socks5://198.51.100.10:1080".to_string())
        );
        assert_eq!(
            normalize_proxy_candidate("http://203.0.113.5:8080"),
            Some("http://203.0.113.5:8080".to_string())
        );
        assert_eq!(normalize_proxy_candidate("socks4://203.0.113.5:1080"), None);
        assert_eq!(normalize_proxy_candidate("127.0.0.1:10808"), None);
        assert_eq!(normalize_proxy_candidate("# comment"), None);

        let mut list = Vec::new();
        let mut seen = HashSet::new();
        parse_proxy_candidates(
            "198.51.100.1:1080\nsocks5://198.51.100.1:1080\nsocks4://198.51.100.2:1080\nhttp://203.0.113.7:3128\n",
            &mut list,
            &mut seen,
        );
        assert_eq!(
            list,
            vec![
                "socks5://198.51.100.1:1080".to_string(),
                "http://203.0.113.7:3128".to_string(),
            ]
        );

        let proxy = BypassProxy::start(BypassConfig {
            enabled: true,
            mode: BypassMode::Auto,
            doh_enabled: false,
            custom_proxy: "socks5://198.51.100.9:1080".to_string(),
            proxy_scope: "soundcloud".to_string(),
        })
        .unwrap();
        assert_eq!(
            proxy.current_custom_proxy(),
            "socks5://198.51.100.9:1080"
        );
        assert!(proxy.auto_detect_and_apply_on_startup().is_none());
        proxy.shutdown();
    }
}
