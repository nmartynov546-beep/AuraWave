use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    pub home_url: String,
    pub theme_id: String,
    pub show_toolbar: bool,
    pub always_on_top: bool,
    pub close_to_tray: bool,
    pub block_ads: bool,
    pub hide_upsell_banners: bool,
    pub prefer_hq_audio: bool,
    pub zoom_factor: f64,
    pub window_x: Option<i32>,
    pub window_y: Option<i32>,
    pub window_width: i32,
    pub window_height: i32,
    pub is_maximized: bool,
    pub lyrics_provider: String,
    pub yandex_music_token: String,
    pub dpi_bypass_enabled: bool,
    pub dpi_bypass_mode: String,
    pub doh_enabled: bool,
    pub custom_proxy: String,
    pub proxy_scope: String,
    pub borderless: bool,
    #[serde(default = "default_auto_unlock")]
    pub auto_region_unlock: bool,
    #[serde(default = "default_true")]
    pub discord_rpc_enabled: bool,
    #[serde(default = "default_true")]
    pub global_hotkeys_enabled: bool,
    #[serde(default)]
    pub custom_bg_path: String,
    #[serde(default = "default_bg_dim")]
    pub custom_bg_dim: u8,
    #[serde(default = "default_bg_blur")]
    pub custom_bg_blur: u8,
    #[serde(default)]
    pub dynamic_cover_accent: bool,
    #[serde(default = "default_toolbar_height")]
    pub toolbar_height: u16,
    #[serde(default)]
    pub toolbar_custom_bg_enabled: bool,
    #[serde(default)]
    pub toolbar_custom_bg: String,
    #[serde(default = "default_toolbar_size")]
    pub toolbar_size: String,
}

fn default_toolbar_height() -> u16 {
    38
}

fn default_toolbar_size() -> String {
    "m".to_string()
}

fn default_auto_unlock() -> bool {
    true
}

fn default_true() -> bool {
    true
}

fn default_bg_dim() -> u8 {
    55
}

fn default_bg_blur() -> u8 {
    8
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            home_url: "https://soundcloud.com/discover".to_string(),
            theme_id: "aurawave".to_string(),
            show_toolbar: true,
            always_on_top: false,
            close_to_tray: true,
            block_ads: true,
            hide_upsell_banners: true,
            prefer_hq_audio: true,
            zoom_factor: 1.0,
            window_x: None,
            window_y: None,
            window_width: 1280,
            window_height: 820,
            is_maximized: false,
            lyrics_provider: "lrclib".to_string(),
            yandex_music_token: String::new(),
            dpi_bypass_enabled: true,
            dpi_bypass_mode: "auto".to_string(),
            doh_enabled: true,
            custom_proxy: String::new(),
            proxy_scope: "soundcloud".to_string(),
            borderless: false,
            auto_region_unlock: true,
            discord_rpc_enabled: true,
            global_hotkeys_enabled: true,
            custom_bg_path: String::new(),
            custom_bg_dim: default_bg_dim(),
            custom_bg_blur: default_bg_blur(),
            dynamic_cover_accent: false,
            toolbar_height: default_toolbar_height(),
            toolbar_custom_bg_enabled: false,
            toolbar_custom_bg: String::new(),
            toolbar_size: default_toolbar_size(),
        }
    }
}

impl AppSettings {
    pub fn app_data_folder() -> PathBuf {
        let base = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        base.join("AuraWave")
    }

    pub fn webview_data_folder() -> PathBuf {
        Self::app_data_folder().join("WebView2")
    }

    pub fn webview_toolbar_data_folder() -> PathBuf {
        Self::app_data_folder().join("WebView2Toolbar")
    }

    pub fn settings_path() -> PathBuf {
        Self::app_data_folder().join("settings.json")
    }

    pub fn load() -> Self {
        let path = Self::settings_path();
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&raw) {
                if !is_valid_soundcloud_url(&parsed.home_url) {
                    parsed.home_url = "https://soundcloud.com/discover".to_string();
                }
                parsed.zoom_factor = parsed.zoom_factor.clamp(0.5, 2.0);
                let bad_x = matches!(parsed.window_x, Some(x) if !(-10000..=30000).contains(&x));
                let bad_y = matches!(parsed.window_y, Some(y) if !(-10000..=30000).contains(&y));
                if bad_x || bad_y {
                    parsed.window_x = None;
                    parsed.window_y = None;
                }
                if parsed.window_width < 420 {
                    parsed.window_width = 1280;
                }
                if parsed.window_height < 140 {
                    parsed.window_height = 820;
                }
                if !parsed.lyrics_provider.eq_ignore_ascii_case("yandex") {
                    parsed.lyrics_provider = "lrclib".to_string();
                } else {
                    parsed.lyrics_provider = "yandex".to_string();
                }
                parsed.dpi_bypass_mode = normalize_dpi_bypass_mode(&parsed.dpi_bypass_mode).to_string();
                parsed.custom_proxy = parsed.custom_proxy.trim().to_string();
                parsed.proxy_scope = normalize_proxy_scope(&parsed.proxy_scope).to_string();
                parsed.custom_bg_path = parsed.custom_bg_path.trim().to_string();
                parsed.custom_bg_dim = parsed.custom_bg_dim.clamp(0, 90);
                parsed.custom_bg_blur = parsed.custom_bg_blur.clamp(0, 24);
                parsed.toolbar_height = parsed.toolbar_height.clamp(32, 64);
                parsed.toolbar_custom_bg = parsed.toolbar_custom_bg.trim().to_string();
                parsed.toolbar_size = normalize_toolbar_size(&parsed.toolbar_size).to_string();
                return parsed;
            }
        }
        Self::default()
    }

    pub fn save(&self) {
        let dir = Self::app_data_folder();
        let _ = fs::create_dir_all(&dir);
        if let Ok(json) = serde_json::to_string_pretty(self) {
            let _ = fs::write(Self::settings_path(), json);
        }
    }
}

pub fn normalize_dpi_bypass_mode(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "auto" => "auto",
        "tls_split" | "tlssplit" => "tls_split",
        "tls_multi" | "tlsmulti" => "tls_multi",
        "tcp_split" | "tcpsplit" => "tcp_split",
        "off" | "direct" => "off",
        _ => "auto",
    }
}

pub fn normalize_toolbar_size(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "s" => "s",
        "l" => "l",
        _ => "m",
    }
}

pub fn normalize_proxy_scope(raw: &str) -> &'static str {
    if raw.trim().eq_ignore_ascii_case("all") {
        "all"
    } else {
        "soundcloud"
    }
}

pub fn is_valid_soundcloud_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") {
        return false;
    }
    let after_scheme = trimmed.split("://").nth(1).unwrap_or("");
    let host_port = after_scheme.split(['/', '?', '#']).next().unwrap_or("");
    let host = host_port.split(':').next().unwrap_or("").to_ascii_lowercase();
    host == "soundcloud.com" || host.ends_with(".soundcloud.com") || host == "on.soundcloud.com"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aurawave_isolation_and_defaults() {
        assert!(AppSettings::app_data_folder().ends_with("AuraWave"));
        assert!(AppSettings::webview_data_folder().ends_with("WebView2"));
        assert!(AppSettings::settings_path().ends_with("settings.json"));
        let def = AppSettings::default();
        assert_eq!(def.theme_id, "aurawave");
        assert_eq!(def.lyrics_provider, "lrclib");
        assert!(def.prefer_hq_audio);
        assert!(def.dpi_bypass_enabled);
        assert_eq!(def.dpi_bypass_mode, "auto");
        assert!(def.doh_enabled);
        assert_eq!(def.custom_proxy, "");
        assert_eq!(def.proxy_scope, "soundcloud");
        assert!(def.auto_region_unlock);
    }

    #[test]
    fn backwards_compat_and_dpi_mode_normalization() {
        let legacy_json = r#"{"theme_id":"midnight","lyrics_provider":"yandex"}"#;
        let parsed: AppSettings = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(parsed.theme_id, "midnight");
        assert_eq!(parsed.lyrics_provider, "yandex");
        assert!(parsed.dpi_bypass_enabled);
        assert_eq!(parsed.dpi_bypass_mode, "auto");
        assert!(parsed.doh_enabled);
        assert_eq!(parsed.custom_proxy, "");
        assert_eq!(parsed.proxy_scope, "soundcloud");
        assert!(parsed.auto_region_unlock);
        assert_eq!(normalize_proxy_scope("ALL"), "all");
        assert_eq!(normalize_proxy_scope("soundcloud"), "soundcloud");
        assert_eq!(normalize_proxy_scope("other"), "soundcloud");

        assert_eq!(normalize_dpi_bypass_mode("AUTO"), "auto");
        assert_eq!(normalize_dpi_bypass_mode(" tls_split "), "tls_split");
        assert_eq!(normalize_dpi_bypass_mode("tls_multi"), "tls_multi");
        assert_eq!(normalize_dpi_bypass_mode("tcp_split"), "tcp_split");
        assert_eq!(normalize_dpi_bypass_mode("off"), "off");
        assert_eq!(normalize_dpi_bypass_mode("direct"), "off");
        assert_eq!(normalize_dpi_bypass_mode("unknown_mode"), "auto");
    }

    #[test]
    fn soundcloud_url_validation() {
        assert!(is_valid_soundcloud_url("https://soundcloud.com/discover"));
        assert!(is_valid_soundcloud_url("https://m.soundcloud.com/artist/track"));
        assert!(is_valid_soundcloud_url("https://on.soundcloud.com/abc123"));
        assert!(!is_valid_soundcloud_url("https://evil.com/soundcloud.com"));
        assert!(!is_valid_soundcloud_url("javascript:alert(1)"));
        assert!(!is_valid_soundcloud_url(""));
    }
}
