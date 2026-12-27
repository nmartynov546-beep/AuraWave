#![windows_subsystem = "windows"]
mod adblock;
mod audio_fx;
mod bypass;
mod discord_rpc;
mod ipc_instance;
mod lyrics;
mod settings;
mod themes;
mod toolbar;

use muda::{CheckMenuItem, ContextMenu, Menu, MenuEvent, MenuId, MenuItem, PredefinedMenuItem, Submenu};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tao::dpi::{LogicalSize, PhysicalPosition, PhysicalSize};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::platform::windows::WindowExtWindows;
use tao::window::{Fullscreen as TaoFullscreen, Icon as WindowIcon, Theme as TaoTheme, Window, WindowBuilder};
use tray_icon::{MouseButton, TrayIcon, TrayIconBuilder, TrayIconEvent};
use webview2_com::HistoryChangedEventHandler;
use windows::core::{BOOL, PWSTR};
use windows::Win32::Foundation::HWND;
use windows::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWINDOWATTRIBUTE, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR,
};
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::System::Threading::{
    GetCurrentProcess, ProcessPowerThrottling, SetProcessInformation,
    PROCESS_POWER_THROTTLING_EXECUTION_SPEED, PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION,
    PROCESS_POWER_THROTTLING_STATE,
};
use wry::{WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

const ICON_RGBA_64: &[u8] = include_bytes!("../assets/aurawave_rgba.bin");
const CUSTOM_THEME_STUDIO_JS: &str = include_str!("custom_theme_studio.js");
const ICON_SIZE: u32 = 64;

#[derive(Debug, Clone)]
pub enum UserEvent {
    Lyrics(String),
    SettingsUpdated,
    OpenRegionSettings,
    SetTheme(String),
    OpenMyWave,
    SetToolbarPrefs {
        height: Option<u16>,
        custom_bg_enabled: Option<bool>,
        custom_bg: Option<String>,
        size: Option<String>,
        reset: bool,
    },
    OpenToolbarEditor,
    GetToolbarPrefs,
    PipeMessage(String),
    Tray(TrayIconEvent),
    Menu(MenuEvent),
    Toolbar(toolbar::ToolbarAction),
    HistoryChanged,
    PlayerState {
        playing: bool,
        title: String,
        artist: String,
        artwork_url: String,
        track_url: String,
        page_url: String,
        position_sec: f64,
        duration_sec: f64,
    },
    LyricsState {
        open: bool,
        page_open: bool,
    },
    GlobalHotkey(i32),
    Shortcut(String),
    Nav(String),
}

pub struct AppState {
    pub settings: settings::AppSettings,
    pub theme: &'static themes::ThemeDefinition,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    pub playing: bool,
    pub track_label: String,
    pub track_url: String,
    pub current_page_url: String,
    pub lyrics_open: bool,
    pub lyrics_page_open: bool,
    pub mini_mode: bool,
    pub fullscreen: bool,
    pub maximized: bool,
    pub normal_bounds: Option<(i32, i32, u32, u32)>,
    pub normal_maximized: bool,
    pub fs_saved_bounds: Option<(i32, i32, u32, u32)>,
    pub fs_saved_maximized: bool,
}

impl AppState {
    pub fn new(mut s: settings::AppSettings) -> Self {
        let theme = themes::get_theme(&s.theme_id);
        s.theme_id = theme.id.to_string();
        let maximized = s.is_maximized;
        Self {
            settings: s,
            theme,
            can_go_back: false,
            can_go_forward: false,
            playing: false,
            track_label: "SoundCloud".to_string(),
            track_url: String::new(),
            current_page_url: "https://soundcloud.com/discover".to_string(),
            lyrics_open: false,
            lyrics_page_open: false,
            mini_mode: false,
            fullscreen: false,
            maximized,
            normal_bounds: None,
            normal_maximized: false,
            fs_saved_bounds: None,
            fs_saved_maximized: false,
        }
    }

    pub fn to_toolbar_state(&self) -> toolbar::ToolbarState {
        toolbar::ToolbarState {
            theme: toolbar::ToolbarTheme::from(self.theme),
            can_go_back: self.can_go_back,
            can_go_forward: self.can_go_forward,
            playing: self.playing,
            track_label: self.track_label.clone(),
            track_url: self.best_track_url(),
            lyrics_open: self.lyrics_open,
            mini_mode: self.mini_mode,
            always_on_top: self.settings.always_on_top,
            borderless: self.settings.borderless,
            maximized: self.maximized,
            toolbar_height: self.settings.toolbar_height.clamp(32, 64),
            toolbar_custom_bg_enabled: self.settings.toolbar_custom_bg_enabled,
            toolbar_custom_bg: self.settings.toolbar_custom_bg.clone(),
            toolbar_size: self.settings.toolbar_size.clone(),
        }
    }

    pub fn best_track_url(&self) -> String {
        if !self.track_url.is_empty() {
            self.track_url.clone()
        } else if !self.current_page_url.is_empty() {
            self.current_page_url.clone()
        } else {
            "https://soundcloud.com".to_string()
        }
    }
}

pub struct TrayState {
    pub tray: TrayIcon,
    pub show_id: MenuId,
    pub play_id: MenuId,
    pub next_id: MenuId,
    pub prev_id: MenuId,
    pub lyrics_id: MenuId,
    pub page_id: MenuId,
    pub wave_id: MenuId,
    pub pin_id: MenuId,
    pub dpi_bypass_id: MenuId,
    pub close_to_tray_id: MenuId,
    pub quit_id: MenuId,
    pub theme_ids: Vec<(MenuId, &'static str)>,
    pub pin_item: CheckMenuItem,
    pub dpi_bypass_item: CheckMenuItem,
    pub close_to_tray_item: CheckMenuItem,
    pub play_item: MenuItem,
}

fn load_window_icon() -> Option<WindowIcon> {
    WindowIcon::from_rgba(ICON_RGBA_64.to_vec(), ICON_SIZE, ICON_SIZE).ok()
}

fn load_tray_icon() -> Option<tray_icon::Icon> {
    tray_icon::Icon::from_resource(1, Some((32, 32)))
        .ok()
        .or_else(|| tray_icon::Icon::from_rgba(ICON_RGBA_64.to_vec(), ICON_SIZE, ICON_SIZE).ok())
}

fn apply_dwm_theme(window: &Window, theme: &themes::ThemeDefinition) {
    let hwnd = HWND(window.hwnd() as *mut _);
    let dark = BOOL::from(theme.dark_title_bar);
    let caption = theme.toolbar_bg.colorref();
    let text = theme.text_primary.colorref();
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWINDOWATTRIBUTE(20),
            &dark as *const _ as *const _,
            std::mem::size_of::<BOOL>() as u32,
        );
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_CAPTION_COLOR,
            &caption as *const _ as *const _,
            std::mem::size_of::<u32>() as u32,
        );
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_TEXT_COLOR,
            &text as *const _ as *const _,
            std::mem::size_of::<u32>() as u32,
        );
    }
}

fn load_custom_bg_data_uri(path: &str) -> Option<String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return None;
    }
    let p = std::path::Path::new(trimmed);
    let ext = p.extension()?.to_string_lossy().to_ascii_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => return None,
    };
    let bytes = std::fs::read(p).ok()?;
    if bytes.is_empty() || bytes.len() > 20 * 1024 * 1024 {
        return None;
    }
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Some(format!("data:{};base64,{}", mime, b64))
}

fn pick_background_image() -> Option<String> {
    let ps = "Add-Type -AssemblyName System.Windows.Forms; \
        $f = New-Object System.Windows.Forms.OpenFileDialog; \
        $f.Title = 'Select Background Image'; \
        $f.Filter = 'Images (*.png;*.jpg;*.jpeg;*.webp)|*.png;*.jpg;*.jpeg;*.webp'; \
        if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.FileName }";
    let mut cmd = std::process::Command::new("powershell");
    cmd.args(["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", ps]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if path.is_empty() {
        None
    } else {
        Some(path)
    }
}

fn build_theme_css_script(theme: &themes::ThemeDefinition, settings: &settings::AppSettings) -> String {
    let t = theme;
    let is_light = !t.dark_title_bar;
    let acc_lum = (t.accent_color.r as u32 * 299 + t.accent_color.g as u32 * 587 + t.accent_color.b as u32 * 114) / 1000;
    let acc_text = if acc_lum > 175 { "#06131a" } else { "#ffffff" };
    let base_css = concat!(
        ".sc-button-cta,.sc-button-primary,.sc-button-orange,.playButton{background-color:var(--sc-accent)!important;border-color:var(--sc-accent)!important;color:var(--sc-accent-text,#fff)!important;transition:filter .18s ease,transform .15s ease,box-shadow .2s ease!important;}",
        ".sc-button-cta:hover,.sc-button-primary:hover,.playButton:hover{filter:brightness(1.1);box-shadow:0 4px 18px rgba(var(--sc-accent-rgb,168,85,247),.35)!important;}",
        ".sc-button-selected.sc-button-like,.sc-button-selected.sc-button-repost,.sc-button-selected.sc-button-follow,.sc-button-selected{color:var(--sc-accent)!important;border-color:var(--sc-accent)!important;}",
        ".sc-button-selected svg,.sc-button-selected svg path{fill:var(--sc-accent)!important;}",
        ".playbackTimeline__progressBar,.playbackTimeline__progressHandle,.volume__sliderProgress,.volume__sliderHandle{background-color:var(--sc-accent)!important;}",
        ".playControls__control,.repeatControl,.shuffleControl,.playControls__play{box-sizing:border-box!important;overflow:visible!important;}",
        ".shuffleControl.m-shuffling,.repeatControl.m-one,.repeatControl.m-all,.playControls__control.m-active{color:var(--sc-accent)!important;}",
        ".shuffleControl.m-shuffling svg path,.repeatControl.m-one svg path,.repeatControl.m-all svg path,.playControls__control.m-active svg path{fill:var(--sc-accent)!important;}",
        ".header{backdrop-filter:blur(18px) saturate(1.4)!important;-webkit-backdrop-filter:blur(18px) saturate(1.4)!important;background-color:rgba(var(--sc-toolbar-rgb,19,19,28),.82)!important;border-bottom:1px solid var(--sc-border)!important;}",
        ".header__inner{width:100%!important;max-width:1240px!important;margin:0 auto!important;padding:0 16px!important;display:flex!important;align-items:center!important;justify-content:space-between!important;box-sizing:border-box!important;background:transparent!important;border-bottom:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;}",
        ".header__left{display:flex!important;align-items:center!important;flex:0 0 auto!important;float:none!important;height:100%!important;min-width:0!important;overflow:visible!important;}",
        ".header__logo{display:flex!important;align-items:center!important;flex:0 0 auto!important;float:none!important;height:100%!important;margin:0!important;background:transparent!important;}",
        ".header__logoLink{display:flex!important;align-items:center!important;justify-content:center!important;flex:0 0 auto!important;height:100%!important;visibility:visible!important;opacity:1!important;}",
        ".header__navWrapper,.header__navMenu,.header__navMenu>li{display:flex!important;align-items:center!important;float:none!important;height:100%!important;margin-top:0!important;margin-bottom:0!important;}",
        ".header__navMenu{margin:0!important;padding:0!important;}",
        ".header__navMenu>li>a{display:inline-flex!important;align-items:center!important;justify-content:center!important;height:100%!important;padding:0 16px!important;line-height:1!important;white-space:nowrap!important;box-sizing:border-box!important;}",
        ".header__middle{display:flex!important;align-items:center!important;flex:1 1 auto!important;min-width:140px!important;float:none!important;height:100%!important;}",
        ".header__search{display:flex!important;align-items:center!important;width:100%!important;float:none!important;padding:0 10px!important;box-sizing:border-box!important;}",
        ".headerSearch{position:relative!important;display:flex!important;align-items:center!important;width:100%!important;margin:0!important;padding:0!important;}",
        ".headerSearch__input{height:28px!important;line-height:28px!important;padding-top:0!important;padding-bottom:0!important;margin:0!important;box-sizing:border-box!important;}",
        ".headerSearch__submit{top:50%!important;transform:translateY(-50%)!important;margin-top:0!important;right:8px!important;height:20px!important;width:20px!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;}",
        ".header__right,.header__userNav{display:flex!important;align-items:center!important;flex:0 0 auto!important;float:none!important;height:100%!important;margin:0!important;padding:0!important;}",
        ".header__userNavItem,.header__link,.header__userNavButton,.header__userNavUsernameButton,.header__moreButton{display:inline-flex!important;align-items:center!important;justify-content:center!important;float:none!important;height:100%!important;padding-top:0!important;padding-bottom:0!important;line-height:1!important;white-space:nowrap!important;box-sizing:border-box!important;vertical-align:middle!important;}",
        ".header__moreButton{margin:0!important;}",
        ".header,.header__link,.header__navMenu>li>a,.header__userNavItem,.header__userNavItem>a,.header__userNavItem>button,.header__userNavButton,.header__userNavUsernameButton,.header__moreButton,.header__upload,.header a[href*='artists'],.header a[href*='/upload'],.header__proUpsell a{color:var(--sc-muted)!important;}",
        ".header__navMenu>li>a:hover,.header__navMenu>li>a.selected,.header__navMenu>li>a[aria-current='page'],.header__navMenu>li>a.active,.header__link:hover,.header__userNavItem:hover,.header__userNavItem>a:hover,.header__userNavItem>button:hover,.header__userNavButton:hover,.header__userNavUsernameButton:hover,.header__moreButton:hover,.header__upload:hover,.header a[href*='artists']:hover,.header a[href*='/upload']:hover,.headerSearch__submit:hover{color:var(--sc-text)!important;}",
        ".header__userNavItem svg,.header__userNavButton svg,.header__moreButton svg,.headerSearch__submit svg,.header__navMenu svg,.header__link svg{color:inherit!important;}",
        ".header__userNavItem svg path:not([fill='none']),.header__userNavItem svg circle:not([fill='none']),.header__userNavItem svg rect:not([fill='none']),.header__userNavItem svg polygon:not([fill='none']),.header__userNavButton svg path:not([fill='none']),.header__moreButton svg path:not([fill='none']),.header__moreButton svg circle:not([fill='none']),.headerSearch__submit svg path:not([fill='none']),.header__navMenu svg path:not([fill='none']),.header__link svg path:not([fill='none']){fill:currentColor!important;}",
        ".header__userNavItem svg [stroke]:not([stroke='none']),.header__userNavButton svg [stroke]:not([stroke='none']),.header__moreButton svg [stroke]:not([stroke='none']),.headerSearch__submit svg [stroke]:not([stroke='none']),.header__navMenu svg [stroke]:not([stroke='none']),.header__link svg [stroke]:not([stroke='none']){stroke:currentColor!important;}",
        ".header__moreButton,.headerSearch__submit{color:var(--sc-muted)!important;}",
        ".l-sidebar-right{bottom:60px!important;max-height:calc(100vh - 116px)!important;overflow-y:auto!important;overflow-x:hidden!important;scrollbar-width:thin!important;padding-bottom:12px!important;box-sizing:border-box!important;}",
        ".l-sidebar-right>.streamSidebar{position:static!important;max-height:none!important;}",
        ".homeSduiEmbed,.homeSduiEmbed .webiEmbeddedModule{background:transparent!important;background-color:transparent!important;}",
        "iframe.webiEmbeddedModuleIframe,iframe[src*='/n/embeds/']{background:transparent!important;background-color:transparent!important;}",
        ".l-sidebar-right .homeCreditTracker{padding:0!important;overflow:hidden!important;background:var(--sc-surface)!important;border:1px solid var(--sc-border)!important;border-radius:10px!important;}",
        ".l-sidebar-right .homeCreditTracker .sidebarModule{padding:0!important;margin:0!important;border:0!important;background:transparent!important;border-radius:0!important;}",
        ".l-sidebar-right .sidebarModule:has(iframe.webiEmbeddedModuleIframe):not(.homeCreditTracker .sidebarModule),.l-sidebar-right .sidebarModule:has(iframe[src*='/n/embeds/']):not(.homeCreditTracker .sidebarModule){padding:0!important;overflow:hidden!important;background:var(--sc-surface)!important;border:1px solid var(--sc-border)!important;border-radius:10px!important;}",
        ".l-sidebar-right .webiEmbeddedModule{padding:0!important;margin:0!important;overflow:hidden!important;background:transparent!important;border-radius:10px!important;}",
        ".l-sidebar-right iframe.webiEmbeddedModuleIframe,.l-sidebar-right iframe[src*='/n/embeds/']{width:100%!important;display:block!important;margin:0!important;border:0!important;background:transparent!important;}",
        ".playableTile,.audibleTile{border-radius:14px!important;padding:8px!important;transition:transform .2s cubic-bezier(.22,1,.36,1),box-shadow .22s ease,border-color .22s ease!important;border:1px solid transparent!important;}",
        ".playableTile:hover,.audibleTile:hover{transform:translateY(-2px);box-shadow:0 12px 28px rgba(0,0,0,.28),0 0 0 1px rgba(var(--sc-accent-rgb,168,85,247),.28)!important;}",
        ".playableTile__artwork,.audibleTile__artwork,.sound__coverArt,.soundBadge__avatar,.trackItem__artwork,.compactTrackListItem__artwork,.queueItemView__artwork{border-radius:6px!important;overflow:hidden!important;background:transparent!important;}",
        ".playableTile__artwork .image,.audibleTile__artwork .image,.sound__coverArt .image,.soundBadge__avatar .image,.trackItem__artwork .image,.compactTrackListItem__artwork .image,.queueItemView__artwork .image{border-radius:6px!important;overflow:hidden!important;background:transparent!important;}",
        ".playableTile__artwork .image__full,.audibleTile__artwork .image__full,.sound__coverArt .image__full,.soundBadge__avatar .image__full,.trackItem__artwork .image__full,.compactTrackListItem__artwork .image__full,.queueItemView__artwork .image__full{border-radius:6px!important;overflow:hidden!important;background-color:transparent!important;}",
        ".playbackSoundBadge__avatar,.playbackSoundBadge__avatar .image{border-radius:5px!important;overflow:hidden!important;background:transparent!important;}",
        ".playbackSoundBadge__avatar .sc-artwork,.playbackSoundBadge__avatar .image__full{border-radius:5px!important;overflow:hidden!important;background-color:transparent!important;}",
        ".image__lightOutline::after{border-radius:inherit!important;}",
        "html[data-sc-theme]:not(.sc-desktop-mini) .playControls{position:fixed!important;z-index:1000!important;background-color:rgba(var(--sc-toolbar-rgb,19,19,28),0.72)!important;backdrop-filter:blur(18px) saturate(1.4)!important;-webkit-backdrop-filter:blur(18px) saturate(1.4)!important;border-top:1px solid var(--sc-border)!important;overflow:visible!important;}",
        ".playControls__bg,.playControls__wrapper,.playControls__inner,.playControls__elements,.playControls__soundBadge,.playbackSoundBadge{background:transparent!important;background-color:transparent!important;border:0!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;}",
        ".playControls__wrapper,.playControls__inner{transform:none!important;filter:none!important;overflow:visible!important;}",
        ".playControls,.playControls__inner,.playControls__wrapper{width:100%!important;max-width:100%!important;min-width:0!important;box-sizing:border-box!important;overflow:visible!important;}",
        ".playControls__inner{padding-left:12px!important;padding-right:12px!important;}",
        ".playControls__elements{width:100%!important;min-width:0!important;display:flex!important;align-items:center!important;gap:4px!important;overflow:visible!important;box-sizing:border-box!important;}",
        ".playControls__control,.playControls__volume,.volume,.skipControl,.playControl,.shuffleControl,.repeatControl,.volume__button{flex-shrink:0!important;overflow:visible!important;box-sizing:border-box!important;}",
        ".playControls__volume,.volume{position:relative!important;z-index:80!important;}",
        ".volume__sliderWrapper{z-index:260!important;pointer-events:auto!important;}",
        ".playControls__timeline{flex:1 1 220px!important;min-width:120px!important;}",
        ".playControls__soundBadge{width:auto!important;flex:0 1 360px!important;min-width:180px!important;max-width:38vw!important;overflow:visible!important;box-sizing:border-box!important;}",
        ".playbackSoundBadge{width:100%!important;min-width:0!important;display:flex!important;align-items:center!important;overflow:visible!important;box-sizing:border-box!important;}",
        ".playbackSoundBadge__titleContextContainer{flex:1 1 80px!important;min-width:60px!important;overflow:hidden!important;}",
        ".playControls__queue,.queue,.queue__panel{z-index:260!important;width:auto;height:auto;max-width:none;max-height:none;}",
        ".playControls .sc-text,.playbackSoundBadge__titleLink,.playbackTimeline__duration{color:var(--sc-text)!important;}",
        ".playbackSoundBadge__lightLink,.playbackTimeline__timePassed{color:var(--sc-muted)!important;}",
        ".playbackSoundBadge__actions{display:flex!important;align-items:center!important;gap:4px!important;}",
        ".playbackSoundBadge__actions .sc-button,.playbackSoundBadge__actions button{width:26px!important;height:26px!important;min-width:26px!important;min-height:26px!important;max-width:26px!important;max-height:26px!important;box-sizing:border-box!important;padding:0!important;border-radius:6px!important;}",
        ".playbackSoundBadge__showQueue,.playControls .playbackSoundBadge__showQueue,.playbackSoundBadge__actions .playbackSoundBadge__showQueue,.playbackSoundBadge__queueCircle,.queueControl,button.playbackSoundBadge__showQueue,button[title*='Next up' i],button[aria-label*='Next up' i],button[title*='Queue' i],button[aria-label*='Queue' i],button[title*='Очередь' i],button[aria-label*='Очередь' i]{width:26px!important;height:26px!important;min-width:26px!important;min-height:26px!important;max-width:26px!important;max-height:26px!important;box-sizing:border-box!important;padding:0!important;margin:0 2px!important;border:1px solid var(--sc-border)!important;border-radius:6px!important;background-color:transparent!important;color:var(--sc-text)!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;vertical-align:middle!important;cursor:pointer!important;line-height:1!important;}",
        ".playbackSoundBadge__showQueue:hover,.playControls .playbackSoundBadge__showQueue:hover,.playbackSoundBadge__actions .playbackSoundBadge__showQueue:hover,.playbackSoundBadge__queueCircle:hover,.queueControl:hover,button.playbackSoundBadge__showQueue:hover,button[title*='Next up' i]:hover,button[aria-label*='Next up' i]:hover,button[title*='Queue' i]:hover,button[aria-label*='Queue' i]:hover,button[title*='Очередь' i]:hover,button[aria-label*='Очередь' i]:hover{background-color:var(--sc-hover)!important;border-color:var(--sc-accent)!important;}",
        ".playbackSoundBadge.m-queueVisible .playbackSoundBadge__showQueue,.playbackSoundBadge__showQueue.m-active,.playbackSoundBadge__showQueue.sc-button-selected,.queueControl.m-active{background-color:var(--sc-accent)!important;border-color:var(--sc-accent)!important;color:var(--sc-accent-text,#fff)!important;}",
        ".playbackSoundBadge__showQueue svg,.playControls .playbackSoundBadge__showQueue svg,.playbackSoundBadge__actions .playbackSoundBadge__showQueue svg,.playbackSoundBadge__queueCircle svg,.queueControl svg,button.playbackSoundBadge__showQueue svg,button[title*='Next up' i] svg,button[aria-label*='Next up' i] svg,button[title*='Queue' i] svg,button[aria-label*='Queue' i] svg,button[title*='Очередь' i] svg,button[aria-label*='Очередь' i] svg{width:16px!important;height:16px!important;max-width:16px!important;max-height:16px!important;display:block!important;margin:auto!important;fill:currentColor!important;}",
        ".playbackSoundBadge.m-queueVisible .playbackSoundBadge__showQueue svg path,.playbackSoundBadge__showQueue.m-active svg path,.playbackSoundBadge__showQueue.sc-button-selected svg path,.queueControl.m-active svg path{fill:var(--sc-accent-text,#fff)!important;}",
        ".mobileApps,.mobileAppsButtons,.sidebarModule:has(.mobileAppsButtons),.sidebarModule:has(.mobileApps),.l-footer,footer.l-footer,.localeSelector,.sidebarModule:has(.l-footer),.l-sidebar-right .l-footer,.l-sidebar-right .localeSelector{display:none!important;}"
    );
    let page_css = if t.id != "original" {
        concat!(
            "html,body,html.theme-dark,body.theme-dark,[data-theme='dark'],[data-sc-theme]{--special-color:var(--sc-accent)!important;--special-rgb:var(--sc-accent-rgb)!important;--font-special-color:var(--sc-accent)!important;--primary-color:var(--sc-accent)!important;--secondary-color:var(--sc-surface-2)!important;--surface-color:var(--sc-surface)!important;--background-surface-color:var(--sc-bg)!important;--background-highlight-color:var(--sc-surface-2)!important;--background-base-color:var(--sc-bg)!important;--background-surface:var(--sc-surface)!important;--background-surface-elevation:var(--sc-surface-2)!important;--surface-primary:var(--sc-surface)!important;--surface-secondary:var(--sc-surface-2)!important;--surface-tertiary:var(--sc-surface-2)!important;--border-primary:var(--sc-border)!important;--border-secondary:var(--sc-border)!important;--font-primary-color:var(--sc-text)!important;--font-secondary-color:var(--sc-muted)!important;--link-color:var(--sc-accent)!important;--font-link-color:var(--sc-accent)!important;--button-special-background-color:var(--sc-accent)!important;--button-special-font-color:var(--sc-accent-text)!important;--button-special-border-color:var(--sc-accent)!important;--button-primary-background-color:var(--sc-accent)!important;--button-primary-font-color:var(--sc-accent-text)!important;--button-primary-border-color:var(--sc-accent)!important;--button-secondary-background-color:var(--sc-surface-2)!important;--button-secondary-font-color:var(--sc-text)!important;--button-secondary-border-color:var(--sc-border)!important;--checkbox-checked-background-color:var(--sc-accent)!important;--checkbox-checked-border-color:var(--sc-accent)!important;--toggle-on-body-background-color:var(--sc-accent)!important;}",
            "::-webkit-scrollbar{width:10px;height:10px;}::-webkit-scrollbar-track{background:var(--sc-bg);}::-webkit-scrollbar-thumb{background:var(--sc-hover);border-radius:5px;border:2px solid var(--sc-bg);}::-webkit-scrollbar-thumb:hover{background:var(--sc-accent);}",
            "body,#app,#content,.l-container:not(.playControls__inner):not(.playControls__wrapper):not(.header__inner),.l-content,.l-main,.l-fluid-fixed,.l-sidebar-right,.l-inner-fullwidth:not(.playControls__inner):not(.playControls__wrapper):not(.playControls__elements):not(.header__inner),.home,.stream__list,.searchList__item,.userMain__content,.sc-background-dark,.sc-background-light,.sc-background-white{background-color:var(--sc-bg)!important;color:var(--sc-text)!important;border-color:var(--sc-border)!important;}",
            ".soundList__item,.sound__body,.sidebarModule,.whoToFollowModule,.mixedSelectionModule,.recentlyPlayedModule,.likesModule,.trendingByGenre,.trendingTracksModule,.artistToolsModule,.artistStatsModule,.playableTile,.audibleTile,.tileGallery,.tileGallery__sliderPanel,.trackItem,.compactTrackListItem,.modal__modal,.dropdownContent,.commentForm__wrapper,.listenEngagement,.queue,.queue__panel,.queueItemView{background-color:var(--sc-surface)!important;color:var(--sc-text)!important;border-color:var(--sc-border)!important;border-radius:14px!important;}",
            ".trendingByGenre button,.trendingByGenre a.sc-button,.trendingByGenre .sc-tag,.artistToolsModule button,.artistToolsModule a,.sidebarModule .sc-button-secondary,.tileGallery__sliderButton,.sc-pill,.sc-tag{background-color:var(--sc-surface-2)!important;color:var(--sc-text)!important;border-color:var(--sc-border)!important;}",
            ".mixedSelectionModule *,.trendingByGenre *,.likesModule *,.recentlyPlayedModule *,.sidebarModule *,.artistToolsModule *,.artistStatsModule *{border-color:var(--sc-border);}",
            ".mixedSelectionModule h2,.mixedSelectionModule h3,.trendingByGenre h2,.trendingByGenre h3,.likesModule h2,.likesModule h3,.sidebarModule h2,.sidebarModule h3,.artistToolsModule h2,.artistToolsModule h3,.artistStatsModule h2,.artistStatsModule h3,.sidebarModule .sidebarHeader__title,.sidebarHeader__actualTitle{color:var(--sc-text)!important;}",
            ".mixedSelectionModule p,.trendingByGenre p,.likesModule p,.sidebarModule p,.artistToolsModule p,.artistStatsModule p,.sidebarHeader__more,.sidebarModule__header{color:var(--sc-muted)!important;}",
            ".playControls{color:var(--sc-text)!important;}",
            ".playControls__bg,.playControls__wrapper,.playControls__inner,.playControls__elements,.playControls__soundBadge,.playbackSoundBadge{background:transparent!important;background-color:transparent!important;border:0!important;color:var(--sc-text)!important;}",
            ".playControls,.playControls__wrapper,.playControls__inner{isolation:auto!important;opacity:1!important;will-change:auto!important;contain:none!important;}",
            ".g-tabs,.g-tabs-link,.sc-border-light,.sc-border-light-top,.sc-border-light-bottom,.sc-border-light-left,.sc-border-light-right{border-color:var(--sc-border)!important;}",
            "input,textarea,.headerSearch__input{background-color:var(--sc-surface-2)!important;color:var(--sc-text)!important;border-color:var(--sc-border)!important;border-radius:10px!important;}",
            "input::placeholder,textarea::placeholder{color:var(--sc-muted)!important;}",
            ".trackItem:hover,.compactTrackListItem:hover,.dropdownContent a:hover,.dropdownContent button:hover,.queueItemView:hover{background-color:var(--sc-surface-2)!important;}",
            ".trackList__item{width:100%!important;box-sizing:border-box!important;margin:0 0 4px 0!important;padding:0!important;border:0!important;background:transparent!important;}",
            ".trackItem{width:100%!important;box-sizing:border-box!important;margin:0 0 4px 0!important;padding-right:16px!important;border:1px solid var(--sc-border)!important;border-radius:10px!important;}",
            ".trackItem:hover,.trackItem.hover{width:100%!important;box-sizing:border-box!important;margin:0 0 4px 0!important;padding-right:16px!important;border:1px solid var(--sc-border)!important;border-radius:10px!important;background-color:var(--sc-surface-2)!important;}",
            ".trackItem__additional,.trackItem__actions{right:12px!important;padding-right:4px!important;}",
            ".trackItem__actions{background:transparent!important;background-color:transparent!important;}",
            ".g-nav-item.active>.g-nav-link,.g-nav-link.active,.g-nav-item.active>a{background-color:var(--sc-accent)!important;color:var(--sc-accent-text,#fff)!important;border-radius:8px!important;}",
            "h1,h2,h3,h4,.sc-text,.sc-link-primary,.sc-link-dark,.soundTitle__title,.trackItem__trackTitle,.compactTrackListItem__trackTitle,.playableTile__mainHeading,.header__navMenu>li>a.selected,.header__navMenu>li>a[aria-current='page'],.header__navMenu>li>a.active{color:var(--sc-text)!important;}",
            ".sc-text-light,.sc-text-secondary,.sc-link-light,.sc-link-secondary,.soundTitle__username,.soundTitle__uploadTime,.trackItem__username,.compactTrackListItem__userName,.playableTile__usernameHeading,.sc-ministats{color:var(--sc-muted)!important;}",
            "a:hover,.sc-link-primary:hover,.sc-link-dark:hover,.soundTitle__title:hover,.playbackSoundBadge__titleLink:hover,.header__navMenu>li>a.selected,.header__navMenu>li>a[aria-current='page'],.header__navMenu>li>a.active{color:var(--sc-accent)!important;}",
            "html[data-sc-theme='aurawave'] #content{background-image:radial-gradient(ellipse at 16% 10%,rgba(168,85,247,.10),transparent 46%),radial-gradient(ellipse at 86% 80%,rgba(34,211,238,.08),transparent 50%)!important;}",
            "html[data-sc-theme='retro'] body::after{content:'';position:fixed;inset:0;pointer-events:none;z-index:2147483640;background:repeating-linear-gradient(0deg,rgba(255,122,47,.035) 0px,rgba(255,122,47,.035) 1px,transparent 1px,transparent 3px);mix-blend-mode:screen;}",
            "html[data-sc-theme='retro'] #content{background-image:radial-gradient(ellipse at 20% 15%,rgba(255,122,47,.12),transparent 48%),radial-gradient(ellipse at 82% 85%,rgba(236,72,153,.10),transparent 52%)!important;}",
            "html[data-sc-theme='retro'] .playButton,html[data-sc-theme='retro'] .sc-button-cta{background:linear-gradient(135deg,#FF7A2F,#E6458C)!important;box-shadow:0 0 18px rgba(255,122,47,.42),0 0 32px rgba(230,69,140,.2)!important;}",
            "html[data-sc-theme='retro'] .playableTile:hover,html[data-sc-theme='retro'] .audibleTile:hover{border-color:rgba(255,122,47,.48)!important;box-shadow:0 10px 26px rgba(255,122,47,.18),0 0 16px rgba(230,69,140,.14)!important;}",
            "html[data-sc-theme='snoop'] #content{background-image:radial-gradient(ellipse at 18% 12%,rgba(245,197,66,.09),transparent 48%),radial-gradient(ellipse at 84% 78%,rgba(16,185,129,.11),transparent 52%)!important;}",
            "html[data-sc-theme='snoop'] .header,html[data-sc-theme='snoop']:not(.sc-desktop-mini) .playControls{border-color:rgba(245,197,66,.32)!important;}",
            "html[data-sc-theme='snoop'] .playableTile:hover,html[data-sc-theme='snoop'] .audibleTile:hover,html[data-sc-theme='snoop'] .soundList__item{border-color:rgba(245,197,66,.26)!important;}",
            "html[data-sc-theme='snoop'] .playbackTimeline__progressBar,html[data-sc-theme='snoop'] .playButton,html[data-sc-theme='snoop'] .sc-button-cta{background:linear-gradient(135deg,#F5C542,#D49B1A)!important;box-shadow:0 0 14px rgba(245,197,66,.44)!important;color:#08120D!important;}",
            "html[data-sc-theme='yandex'] #content{background-image:radial-gradient(ellipse at 22% 14%,rgba(255,204,0,.09),transparent 45%),radial-gradient(ellipse at 78% 76%,rgba(255,51,75,.09),transparent 50%)!important;}",
            "html[data-sc-theme='yandex'] .playButton,html[data-sc-theme='yandex'] .sc-button-cta,html[data-sc-theme='yandex'] .playbackTimeline__progressBar{background:linear-gradient(135deg,#FFCC00,#FF334B)!important;box-shadow:0 0 16px rgba(255,120,30,.36)!important;color:#0C0C0F!important;}",
            "html[data-sc-theme='yandex'] .playableTile:hover,html[data-sc-theme='yandex'] .audibleTile:hover{border-color:rgba(255,204,0,.42)!important;box-shadow:0 12px 28px rgba(255,51,75,.16)!important;}"
        )
    } else {
        ""
    };
    let custom_bg_css = if t.id == "custom" {
        let dim = (settings.custom_bg_dim.clamp(0, 90) as f32) / 100.0;
        let blur = settings.custom_bg_blur.clamp(0, 24);
        if let Some(data_uri) = load_custom_bg_data_uri(&settings.custom_bg_path) {
            format!(
                "html[data-sc-theme='custom'] body::before{{content:'';position:fixed;inset:0;z-index:-2;background-image:url(\"{}\");background-size:cover;background-position:center;background-repeat:no-repeat;filter:blur({}px);transform:scale(1.06);pointer-events:none;}}\
                html[data-sc-theme='custom'] body::after{{content:'';position:fixed;inset:0;z-index:-1;background:rgba(10,10,14,{:.2});pointer-events:none;}}\
                html[data-sc-theme='custom'] body,html[data-sc-theme='custom'] #app,html[data-sc-theme='custom'] #content,html[data-sc-theme='custom'] .l-container,html[data-sc-theme='custom'] .l-content,html[data-sc-theme='custom'] .l-main,html[data-sc-theme='custom'] .l-fluid-fixed,html[data-sc-theme='custom'] .l-sidebar-right,html[data-sc-theme='custom'] .stream__list,html[data-sc-theme='custom'] .searchList__item,html[data-sc-theme='custom'] .userMain__content{{background-color:transparent!important;}}\
                html[data-sc-theme='custom'] .soundList__item,html[data-sc-theme='custom'] .sound__body,html[data-sc-theme='custom'] .sidebarModule,html[data-sc-theme='custom'] .whoToFollowModule,html[data-sc-theme='custom'] .mixedSelectionModule,html[data-sc-theme='custom'] .recentlyPlayedModule,html[data-sc-theme='custom'] .playableTile,html[data-sc-theme='custom'] .audibleTile,html[data-sc-theme='custom'] .tileGallery__sliderPanel,html[data-sc-theme='custom'] .trackItem,html[data-sc-theme='custom'] .compactTrackListItem,html[data-sc-theme='custom'] .modal__modal,html[data-sc-theme='custom'] .dropdownContent,html[data-sc-theme='custom'] .commentForm__wrapper,html[data-sc-theme='custom'] .listenEngagement,html[data-sc-theme='custom'] .queue,html[data-sc-theme='custom'] .queue__panel,html[data-sc-theme='custom'] .queueItemView{{background-color:rgba(20,20,26,0.72)!important;backdrop-filter:blur(12px)!important;-webkit-backdrop-filter:blur(12px)!important;}}",
                data_uri, blur, dim
            )
        } else {
            String::new()
        }
    } else {
        String::new()
    };
    let theme_css = format!("{}{}{}", base_css, page_css, custom_bg_css);
    let dyn_accent_flag = if settings.dynamic_cover_accent { "true" } else { "false" };
    format!(
        r#"(function(){{
if(window.top!==window)return;
window.__scDynAccent={};
const apply=()=>{{
  const r=document.documentElement;
  if(r){{
    r.dataset.scTheme={:?};
    r.dataset.scDark={:?};
    r.style.colorScheme={:?};
    r.style.setProperty('--sc-toolbar','rgb({},{},{})');
    r.style.setProperty('--sc-toolbar-rgb','{},{},{}');
    r.style.setProperty('--sc-bg','rgb({},{},{})');
    r.style.setProperty('--sc-bg-rgb','{},{},{}');
    r.style.setProperty('--sc-surface','rgb({},{},{})');
    r.style.setProperty('--sc-surface-2','rgb({},{},{})');
    r.style.setProperty('--sc-border','rgb({},{},{})');
    r.style.setProperty('--sc-text','rgb({},{},{})');
    r.style.setProperty('--sc-text-rgb','{},{},{}');
    r.style.setProperty('--sc-muted','rgb({},{},{})');
    if(r.dataset.scTheme!=='custom'){{
      window.__awPhotoAccentActive=false;
      const accSt=document.getElementById('aw-custom-studio-style');
      if(accSt)accSt.textContent='';
      r.style.removeProperty('--sc-accent');
      r.style.removeProperty('--sc-accent-rgb');
      r.style.removeProperty('--sc-accent-text');
    }}
    if(!window.__awPhotoAccentActive){{
      r.style.setProperty('--sc-accent','rgb({},{},{})');
      r.style.setProperty('--sc-accent-rgb','{},{},{}');
      r.style.setProperty('--sc-accent-text',{:?});
    }}
    r.style.setProperty('--sc-hover','rgb({},{},{})');
    r.style.setProperty('--sc-down','rgb({},{},{})');
  }}
  let st=document.getElementById('aurawave-theme');
  if(!st){{st=document.createElement('style');st.id='aurawave-theme';(document.head||r).appendChild(st);}}
  st.textContent={:?};
  if(!window.__scIfrTimer){{
    const scDeskEmbedRemap=(idoc,id,isLight,kind)=>{{
      try{{
        const iroot=idoc.documentElement;
        if(!iroot||!idoc.body)return;
        const cState=(id==='custom'&&window.__awCustomEmbedState)?window.__awCustomEmbedState:null;
        const key=id+'|'+(isLight?'1':'0')+'|'+(kind||'')+'|'+(cState?cState.key:'');
        iroot.setAttribute('data-sc-embed',id);
        if(kind)iroot.setAttribute('data-sc-embed-kind',kind);
        else iroot.removeAttribute('data-sc-embed-kind');
        let seen=idoc.__awEmbSeen;
        if(!seen){{seen=new WeakMap();idoc.__awEmbSeen=seen;}}
        const redo=key!==idoc.__awEmbKey;
        idoc.__awEmbKey=key;
        const all=idoc.querySelectorAll('body *');
        const scrim=new Map();
        const hasScrim=(el)=>{{
          let n=0;
          for(let p=el;p&&p!==iroot&&n<14;p=p.parentElement,n++){{
            let v=scrim.get(p);
            if(v===undefined){{
              const bi=idoc.defaultView.getComputedStyle(p).backgroundImage;
              v=bi!=='none'&&(bi.indexOf('url(')!==-1||bi.indexOf('rgba(0, 0, 0')!==-1||bi.indexOf('rgb(0, 0, 0')!==-1);
              scrim.set(p,v);
            }}
            if(v)return true;
          }}
          return false;
        }};
        for(let i=0;i<all.length;i++){{
          const e=all[i];
          if(!redo&&seen.has(e))continue;
          seen.set(e,1);
          if(e.tagName==='IMG'||e.tagName==='VIDEO'||e.tagName==='SCRIPT'||e.tagName==='STYLE'||e.tagName==='SVG')continue;
          if(id==='original'){{
            if(e.__scEmb){{e.style.removeProperty('background-color');e.style.removeProperty('color');e.__scEmb=0;}}
            continue;
          }}
          const cs=idoc.defaultView.getComputedStyle(e);
          const m=cs.backgroundColor.match(/[\d.]+/g);
          if(m&&m.length>=3){{
            const a=m.length>3?parseFloat(m[3]):1;
            const mx=Math.max(+m[0],+m[1],+m[2]);
            const mn=Math.min(+m[0],+m[1],+m[2]);
            if(a>0.3&&((mx<90)||(isLight&&mn>220))){{
              const isRootWrap=e.id==='root'||e.id==='app'||e.parentElement===idoc.body;
              const isOuterCard=kind==='credit-tracker'&&!e.parentElement?.closest('.MuiCard-root,.MuiPaper-root');
              const surf=isLight?(mn<248):(mx>=28);
              let v;
              if(kind==='home-sdui'&&(isRootWrap||(e.tagName==='MAIN'&&!e.matches('.MuiCard-root,.MuiPaper-root'))||(!surf&&!e.matches('.MuiCard-root,.MuiPaper-root')))){{
                v='transparent';
              }}else if(kind==='credit-tracker'&&(isRootWrap||(isOuterCard&&e.matches('.MuiCard-root,.MuiPaper-root')))){{
                v='transparent';
              }}else if(id==='custom'){{
                const cRgb=cState&&cState.tintRgb?cState.tintRgb:'var(--sc-bg-rgb)';
                const cOp=cState&&typeof cState.cardOpacity==='number'?cState.cardOpacity:0.55;
                v=surf?('rgba('+cRgb+','+cOp+')'):'transparent';
              }}else if(kind==='credit-tracker'){{
                v=surf?'var(--sc-surface-2)':'transparent';
              }}else{{
                v=surf?'var(--sc-surface)':'var(--sc-bg)';
                if(a<0.97)v='rgba(var(--sc-bg-rgb),'+a+')';
              }}
              e.style.setProperty('background-color',v,'important');
              e.__scEmb=1;
            }}
          }}
          if(isLight){{
            const c=cs.color.match(/[\d.]+/g);
            if(c&&c.length>=3){{
              const ca=c.length>3?parseFloat(c[3]):1;
              const mn=Math.min(+c[0],+c[1],+c[2]);
              if(ca>0.3&&mn>120&&!hasScrim(e)){{
                e.style.setProperty('color',(ca<0.85||mn<200)?'var(--sc-muted)':'var(--sc-text)','important');
                e.__scEmb=1;
              }}
            }}
          }}
          if(e.tagName==='BUTTON'||e.tagName==='A'||e.getAttribute('role')==='button'){{
            const fm=idoc.defaultView.getComputedStyle(e).backgroundColor.match(/[\d.]+/g);
            if(fm&&fm.length>=3){{
              const fa=fm.length>3?parseFloat(fm[3]):1;
              const flum=(+fm[0]*299+ +fm[1]*587+ +fm[2]*114)/1000;
              if(fa>0.5&&flum>180){{
                e.style.setProperty('color','#18181b','important');
                e.__scEmb=1;
                e.querySelectorAll('span,p,div,svg').forEach(ch=>{{
                  ch.style.setProperty('color','#18181b','important');
                  ch.__scEmb=1;
                }});
              }}
            }}
          }}
        }}
      }}catch(_){{}}
    }};
    const fixIfr=()=>{{
      const rt=document.documentElement;
      const d=rt.dataset;
      const id=d.scTheme||'original';
      const isLight=d.scDark==='0';
      if(id!=='original'){{
        const want=isLight?'light':'dark';
        document.querySelectorAll('iframe[src*="theme="]').forEach(f=>{{
          const s=f.getAttribute('src')||'';
          const n=s.replace(/([?&])theme=(dark|light)/,'$1theme='+want);
          if(n!==s)f.setAttribute('src',n);
        }});
      }}
      const g=(k)=>rt.style.getPropertyValue(k).trim();
      const bg=g('--sc-bg'),bgRgb=g('--sc-bg-rgb'),surf=g('--sc-surface'),surf2=g('--sc-surface-2'),
            brd=g('--sc-border'),txt=g('--sc-text'),mut=g('--sc-muted'),acc=g('--sc-accent'),
            accRgb=g('--sc-accent-rgb'),accTxt=g('--sc-accent-text')||'#fff',hov=g('--sc-hover');
      const isCustom=id==='custom';
      const css=id==='original'?'':(
        ':root,html,body{{--sc-bg:'+bg+';--sc-bg-rgb:'+bgRgb+';--sc-surface:'+surf+';--sc-surface-2:'+surf2+
        ';--sc-border:'+brd+';--sc-text:'+txt+';--sc-muted:'+mut+';--sc-accent:'+acc+';--sc-accent-rgb:'+accRgb+
        ';--sc-accent-text:'+accTxt+';--sc-hover:'+hov+';background-color:transparent'+
        '!important;color:var(--sc-text)!important;color-scheme:'+(isLight?'light':'dark')+';}}'+
        '.sdui-carousel-nav-overlay{{background:'+(isCustom?'transparent':'linear-gradient(90deg,rgba(var(--sc-bg-rgb),0) 0%,rgba(var(--sc-bg-rgb),.92) 70%,var(--sc-bg) 100%)')+'!important;}}'
      );
      document.querySelectorAll('iframe.webiEmbeddedModuleIframe,iframe[src*="/n/embeds/"]').forEach(f=>{{
        try{{
          const idoc=f.contentDocument;
          if(!idoc||!idoc.documentElement)return;
          const src=f.getAttribute('src')||'';
          const isCredit=src.includes('credit-tracker');
          const isHome=src.includes('home-sdui');
          const kind=isCredit?'credit-tracker':(isHome?'home-sdui':'');
          const homeCss=isHome&&id!=='original'?(
            'html,body,#root,#app,main,body>div:first-child{{background:transparent!important;background-color:transparent!important;background-image:none!important;}}'
          ):'';
          const creditCss=isCredit?(
            'html,body,#root,#app,body>div:first-child{{margin:0!important;padding:0!important;width:100%!important;box-sizing:border-box!important;overflow-x:hidden!important;background:transparent!important;background-color:transparent!important;background-image:none!important;}}'+
            '.MuiCard-root,.MuiPaper-root{{width:100%!important;max-width:100%!important;margin:0!important;padding:0!important;box-sizing:border-box!important;border-radius:10px!important;background-color:'+(id==='original'?'':'transparent')+'!important;box-shadow:none!important;}}'+
            '.MuiCardContent-root,body>div:first-child:not(:has(.MuiCardContent-root)){{padding:12px!important;margin:0!important;width:100%!important;box-sizing:border-box!important;}}'+
            'a,button{{max-width:100%!important;min-width:0!important;white-space:normal!important;overflow-wrap:anywhere!important;line-height:1.25!important;box-sizing:border-box!important;}}'
          ):'';
          const fullCss=css+homeCss+creditCss;
          let ist=idoc.getElementById('aw-ifr-theme');
          if(!ist){{ist=idoc.createElement('style');ist.id='aw-ifr-theme';(idoc.head||idoc.documentElement).appendChild(ist);}}
          if(ist.textContent!==fullCss)ist.textContent=fullCss;
          scDeskEmbedRemap(idoc,id,isLight,kind);
        }}catch(_){{}}
      }});
    }};
    window.__awFixIfr=fixIfr;
    fixIfr();
    window.__scIfrTimer=setInterval(fixIfr,700);
  }}else if(window.__awFixIfr){{
    window.__awFixIfr();
  }}
  if(window.__scDynAccent&&!window.__scDynAccentTimer){{
    let lastSrc='';
    const sample=()=>{{
      if(!window.__scDynAccent||window.__awPhotoAccentActive)return;
      try{{
        const el=document.querySelector('.playbackSoundBadge__avatar .sc-artwork, .playbackSoundBadge__avatar img, .playbackSoundBadge__avatar span[style*="background-image"]');
        if(!el)return;
        let src='';
        if(el.tagName==='IMG')src=el.currentSrc||el.src||'';
        else{{const bg=getComputedStyle(el).backgroundImage||'';const m=bg.match(/url\(["']?([^"')]+)["']?\)/);if(m)src=m[1];}}
        if(!src||src===lastSrc)return;
        lastSrc=src;
        const img=new Image();
        img.crossOrigin='anonymous';
        img.onload=()=>{{
          try{{
            const c=document.createElement('canvas');c.width=16;c.height=16;
            const ctx=c.getContext('2d');if(!ctx)return;
            ctx.drawImage(img,0,0,16,16);
            const d=ctx.getImageData(0,0,16,16).data;
            let rs=0,gs=0,bs=0,cnt=0;
            for(let i=0;i<d.length;i+=4){{
              const r0=d[i],g0=d[i+1],b0=d[i+2],a0=d[i+3];
              if(a0<128)continue;
              const mx=Math.max(r0,g0,b0),mn=Math.min(r0,g0,b0);
              if(mx<35||mn>235)continue;
              const sat=(mx-mn)/Math.max(1,mx);
              const w=0.5+sat*2.0;
              rs+=r0*w;gs+=g0*w;bs+=b0*w;cnt+=w;
            }}
            if(cnt<1)return;
            const rr=Math.round(rs/cnt),gg=Math.round(gs/cnt),bb=Math.round(bs/cnt);
            const lum=(rr*299+gg*587+bb*114)/1000;
            if(window.__awPhotoAccentActive)return;
            const root=document.documentElement;
            root.style.setProperty('--sc-accent','rgb('+rr+','+gg+','+bb+')');
            root.style.setProperty('--sc-accent-rgb',rr+','+gg+','+bb);
            root.style.setProperty('--sc-accent-text',lum>175?'#06131a':'#ffffff');
          }}catch(_e){{}}
        }};
        img.src=src;
      }}catch(_e){{}}
    }};
    sample();
    window.__scDynAccentTimer=setInterval(sample,2500);
  }}
}};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',apply);else apply();
}})();"#,
        dyn_accent_flag,
        t.id,
        if is_light { "0" } else { "1" },
        if is_light { "light" } else { "dark" },
        t.toolbar_bg.r, t.toolbar_bg.g, t.toolbar_bg.b,
        t.toolbar_bg.r, t.toolbar_bg.g, t.toolbar_bg.b,
        t.body_bg.r, t.body_bg.g, t.body_bg.b,
        t.body_bg.r, t.body_bg.g, t.body_bg.b,
        t.toolbar_bg.r, t.toolbar_bg.g, t.toolbar_bg.b,
        t.button_hover.r, t.button_hover.g, t.button_hover.b,
        t.border_color.r, t.border_color.g, t.border_color.b,
        t.text_primary.r, t.text_primary.g, t.text_primary.b,
        t.text_primary.r, t.text_primary.g, t.text_primary.b,
        t.text_muted.r, t.text_muted.g, t.text_muted.b,
        t.accent_color.r, t.accent_color.g, t.accent_color.b,
        t.accent_color.r, t.accent_color.g, t.accent_color.b,
        acc_text,
        t.button_hover.r, t.button_hover.g, t.button_hover.b,
        t.button_down.r, t.button_down.g, t.button_down.b,
        theme_css
    )
}

fn build_audio_quality_script(prefer_hq: bool) -> String {
    format!(
        r#"(function(){{
if(window.top!==window||window.__scAudioQualityInit)return;
window.__scAudioQualityInit=true;
window.__scHqAudio={};
const score=(t)=>{{
  if(!t||typeof t!=='object')return -1;
  if(t.snipped)return -1000;
  const mime=String((t.format&&t.format.mime_type)||'').toLowerCase();
  const proto=String((t.format&&t.format.protocol)||'').toLowerCase();
  const preset=String(t.preset||'').toLowerCase();
  let s=t.quality==='hq'?1000:0;
  if(mime.includes('opus')||preset.includes('opus'))s+=300;
  else if(mime.includes('mp4a')||preset.includes('aac'))s+=200;
  else if(mime.includes('mpeg')||preset.includes('mp3'))s+=100;
  if(proto==='progressive')s+=20;
  else if(proto==='hls')s+=10;
  return s;
}};
const prioritize=(node,depth)=>{{
  if(!node||typeof node!=='object'||depth>5)return;
  if(Array.isArray(node)){{for(let i=0;i<node.length;i++)prioritize(node[i],depth+1);return;}}
  if(node.media&&Array.isArray(node.media.transcodings)&&node.media.transcodings.length>1){{
    node.media.transcodings=[...node.media.transcodings].sort((a,b)=>score(b)-score(a));
  }}
  for(const k of Object.keys(node)){{
    if(k!=='media'&&typeof node[k]==='object')prioritize(node[k],depth+1);
  }}
}};
const origFetch=window.fetch;
if(typeof origFetch==='function'){{
  window.__scLastGeoblockId=window.__scLastGeoblockId||'';
  const inspectGeoblock=(node,depth)=>{{
    if(!node||typeof node!=='object'||depth>4)return;
    if(Array.isArray(node)){{for(let i=0;i<node.length;i++)inspectGeoblock(node[i],depth+1);return;}}
    if(node.kind==='track'&&typeof node.title==='string'){{
      const blocked=(node.policy==='BLOCK')||(node.monetization_model==='BLACKBOX'&&(!node.media||!Array.isArray(node.media.transcodings)||node.media.transcodings.length===0));
      if(blocked){{
        const tid=String(node.id||node.permalink_url||node.title);
        if(tid!==window.__scLastGeoblockId){{
          window.__scLastGeoblockId=tid;
          try{{
            window.dispatchEvent(new CustomEvent('aurawave-geoblock',{{detail:{{title:node.title||'',artist:(node.user&&node.user.username)||''}}}}));
          }}catch(_e){{}}
        }}
      }}
    }}
    for(const k of Object.keys(node)){{
      if(k!=='media'&&typeof node[k]==='object')inspectGeoblock(node[k],depth+1);
    }}
  }};
  window.fetch=async function(...args){{
    const resp=await origFetch.apply(this,args);
    try{{
      const url=typeof args[0]==='string'?args[0]:(args[0]&&args[0].url)||'';
      if(!url.includes('api-v2.soundcloud.com/'))return resp;
      const ct=(resp.headers.get('content-type')||'').toLowerCase();
      if(!ct.includes('application/json'))return resp;
      const clone=resp.clone();
      const data=await clone.json();
      inspectGeoblock(data,0);
      if(!window.__scHqAudio)return resp;
      prioritize(data,0);
      return new Response(JSON.stringify(data),{{status:resp.status,statusText:resp.statusText,headers:resp.headers}});
    }}catch(_e){{
      return resp;
    }}
  }};
}}
}})();"#,
        prefer_hq
    )
}

fn show_and_focus(window: &Window) {
    window.set_visible(true);
    window.set_minimized(false);
    window.set_focus();
}

fn save_window_geometry(window: &Window, st: &AppState) {
    let mut s = st.settings.clone();
    let max = window.is_maximized();
    s.is_maximized = max;
    if !max && !window.is_minimized() && !st.mini_mode && !st.fullscreen {
        if let Ok(pos) = window.outer_position() {
            if (-10000..=30000).contains(&pos.x) && (-10000..=30000).contains(&pos.y) {
                s.window_x = Some(pos.x);
                s.window_y = Some(pos.y);
            }
        }
        let size = window.inner_size();
        let scale = window.scale_factor().max(1.0);
        let w = (size.width as f64 / scale).round() as i32;
        let h = (size.height as f64 / scale).round() as i32;
        if w >= 420 && h >= 140 {
            s.window_width = w;
            s.window_height = h;
        }
    }
    s.save();
}

fn apply_webview_zoom(webview: &WebView, zoom: f64) {
    let _ = webview.zoom(zoom);
}

fn build_tray(proxy: &EventLoopProxy<UserEvent>, initial_state: &AppState) -> Option<TrayState> {
    let tray_menu = Menu::new();
    let show_item = MenuItem::new("Show AuraWave", true, None);
    let play_item = MenuItem::new(if initial_state.playing { "Pause" } else { "Play" }, true, None);
    let next_item = MenuItem::new("Next", true, None);
    let prev_item = MenuItem::new("Previous", true, None);
    let lyrics_item = MenuItem::new("Toggle Lyrics (Alt+L)", true, None);
    let page_item = MenuItem::new("Open Lyrics Page", true, None);
    let wave_item = MenuItem::new("Open My Wave (Моя волна)", true, None);
    let theme_sub = Submenu::new("Theme", true);
    let mut theme_ids = Vec::new();
    for theme in themes::THEMES {
        let item = MenuItem::new(theme.name, true, None);
        theme_ids.push((item.id().clone(), theme.id));
        let _ = theme_sub.append(&item);
    }
    let pin_item = CheckMenuItem::new("Always on Top", true, initial_state.settings.always_on_top, None);
    let dpi_bypass_item = CheckMenuItem::new(
        "Bypass DPI (No VPN)",
        true,
        initial_state.settings.dpi_bypass_enabled,
        None,
    );
    let close_to_tray_item = CheckMenuItem::new("Close to Tray", true, initial_state.settings.close_to_tray, None);
    let quit_item = MenuItem::new("Quit", true, None);

    let _ = tray_menu.append(&show_item);
    let _ = tray_menu.append(&PredefinedMenuItem::separator());
    let _ = tray_menu.append(&play_item);
    let _ = tray_menu.append(&next_item);
    let _ = tray_menu.append(&prev_item);
    let _ = tray_menu.append(&lyrics_item);
    let _ = tray_menu.append(&page_item);
    let _ = tray_menu.append(&wave_item);
    let _ = tray_menu.append(&PredefinedMenuItem::separator());
    let _ = tray_menu.append(&theme_sub);
    let _ = tray_menu.append(&pin_item);
    let _ = tray_menu.append(&dpi_bypass_item);
    let _ = tray_menu.append(&close_to_tray_item);
    let _ = tray_menu.append(&PredefinedMenuItem::separator());
    let _ = tray_menu.append(&quit_item);

    let show_id = show_item.id().clone();
    let play_id = play_item.id().clone();
    let next_id = next_item.id().clone();
    let prev_id = prev_item.id().clone();
    let lyrics_id = lyrics_item.id().clone();
    let page_id = page_item.id().clone();
    let wave_id = wave_item.id().clone();
    let pin_id = pin_item.id().clone();
    let dpi_bypass_id = dpi_bypass_item.id().clone();
    let close_to_tray_id = close_to_tray_item.id().clone();
    let quit_id = quit_item.id().clone();

    let p1 = proxy.clone();
    TrayIconEvent::set_event_handler(Some(move |ev| {
        let _ = p1.send_event(UserEvent::Tray(ev));
    }));
    let p2 = proxy.clone();
    MenuEvent::set_event_handler(Some(move |ev| {
        let _ = p2.send_event(UserEvent::Menu(ev));
    }));

    let icon = load_tray_icon()?;
    let tray = TrayIconBuilder::new()
        .with_menu(Box::new(tray_menu))
        .with_tooltip("AuraWave")
        .with_icon(icon)
        .build()
        .ok()?;

    Some(TrayState {
        tray,
        show_id,
        play_id,
        next_id,
        prev_id,
        lyrics_id,
        page_id,
        wave_id,
        pin_id,
        dpi_bypass_id,
        close_to_tray_id,
        quit_id,
        theme_ids,
        pin_item,
        dpi_bypass_item,
        close_to_tray_item,
        play_item,
    })
}

fn build_theme_menu(active_id: &str) -> (Menu, Vec<(MenuId, &'static str)>, MenuId) {
    let menu = Menu::new();
    let mut theme_ids = Vec::new();
    for theme in themes::THEMES {
        let is_checked = theme.id.eq_ignore_ascii_case(active_id);
        let item = CheckMenuItem::new(theme.name, true, is_checked, None);
        theme_ids.push((item.id().clone(), theme.id));
        let _ = menu.append(&item);
    }
    let _ = menu.append(&PredefinedMenuItem::separator());
    let studio_item = MenuItem::new("Custom Theme Studio...", true, None);
    let studio_id = studio_item.id().clone();
    let _ = menu.append(&studio_item);
    (menu, theme_ids, studio_id)
}

struct SettingsMenuEntries {
    menu: Menu,
    toolbar_id: MenuId,
    mini_id: MenuId,
    fullscreen_id: MenuId,
    borderless_id: MenuId,
    theme_ids: Vec<(MenuId, &'static str)>,
    bg_pick_id: MenuId,
    bg_clear_id: MenuId,
    dyn_accent_id: MenuId,
    bg_dim_ids: Vec<(MenuId, u8)>,
    bg_blur_ids: Vec<(MenuId, u8)>,
    pin_id: MenuId,
    clean_id: MenuId,
    close_to_tray_id: MenuId,
    lyrics_page_id: MenuId,
    wave_id: MenuId,
    lyrics_lrclib_id: MenuId,
    lyrics_yandex_id: MenuId,
    prefer_hq_id: MenuId,
    discord_rpc_id: MenuId,
    dpi_enabled_id: MenuId,
    doh_enabled_id: MenuId,
    auto_unlock_id: MenuId,
    dpi_mode_ids: Vec<(MenuId, &'static str)>,
    scope_sc_id: MenuId,
    scope_all_id: MenuId,
    open_region_proxy_id: MenuId,
    zoom_in_id: MenuId,
    zoom_out_id: MenuId,
    zoom_reset_id: MenuId,
    copy_url_id: MenuId,
    open_browser_id: MenuId,
    quit_id: MenuId,
}

fn build_settings_menu(st: &AppState) -> SettingsMenuEntries {
    let menu = Menu::new();

    let tb_item = CheckMenuItem::new("Show Toolbar (Ctrl+H)", true, st.settings.show_toolbar, None);
    let mini_item = CheckMenuItem::new("Mini-Player (Ctrl+M)", true, st.mini_mode, None);
    let fs_item = CheckMenuItem::new("Fullscreen (F11)", true, st.fullscreen, None);
    let bl_item = CheckMenuItem::new("Borderless Window (No Titlebar)", true, st.settings.borderless, None);

    let theme_sub = Submenu::new("Theme", true);
    let mut theme_ids = Vec::new();
    for theme in themes::THEMES {
        let is_checked = theme.id.eq_ignore_ascii_case(st.theme.id);
        let item = CheckMenuItem::new(theme.name, true, is_checked, None);
        theme_ids.push((item.id().clone(), theme.id));
        let _ = theme_sub.append(&item);
    }

    let bg_sub = Submenu::new("Background & Accent", true);
    let bg_pick_item = MenuItem::new("Pick Background Image...", true, None);
    let bg_clear_item = MenuItem::new("Clear Background Image", !st.settings.custom_bg_path.is_empty(), None);
    let dyn_accent_item = CheckMenuItem::new("Dynamic Cover Accent", true, st.settings.dynamic_cover_accent, None);
    let dim_sub = Submenu::new("Background Dim", true);
    let mut bg_dim_ids = Vec::new();
    for (label, val) in [("Low (35%)", 35u8), ("Medium (55%)", 55u8), ("High (75%)", 75u8)] {
        let item = CheckMenuItem::new(label, true, st.settings.custom_bg_dim == val, None);
        bg_dim_ids.push((item.id().clone(), val));
        let _ = dim_sub.append(&item);
    }
    let blur_sub = Submenu::new("Background Blur", true);
    let mut bg_blur_ids = Vec::new();
    for (label, val) in [("None (0px)", 0u8), ("Low (4px)", 4u8), ("Medium (8px)", 8u8), ("High (16px)", 16u8)] {
        let item = CheckMenuItem::new(label, true, st.settings.custom_bg_blur == val, None);
        bg_blur_ids.push((item.id().clone(), val));
        let _ = blur_sub.append(&item);
    }
    let _ = bg_sub.append(&bg_pick_item);
    let _ = bg_sub.append(&bg_clear_item);
    let _ = bg_sub.append(&PredefinedMenuItem::separator());
    let _ = bg_sub.append(&dyn_accent_item);
    let _ = bg_sub.append(&dim_sub);
    let _ = bg_sub.append(&blur_sub);
    let _ = theme_sub.append(&PredefinedMenuItem::separator());
    let _ = theme_sub.append(&bg_sub);

    let pin_item = CheckMenuItem::new("Always on Top", true, st.settings.always_on_top, None);
    let clean_item = CheckMenuItem::new(
        "Block Ads && Upsells",
        true,
        st.settings.block_ads || st.settings.hide_upsell_banners,
        None,
    );
    let tray_item = CheckMenuItem::new("Close to Tray", true, st.settings.close_to_tray, None);

    let lyrics_sub = Submenu::new("Lyrics", true);
    let lyrics_page_item = MenuItem::new("Open Lyrics Page", true, None);
    let wave_item = MenuItem::new("Open My Wave (Моя волна)", true, None);
    let is_yandex = st.settings.lyrics_provider.eq_ignore_ascii_case("yandex");
    let lrclib_item = CheckMenuItem::new("LRCLIB (Default, Yandex fallback)", true, !is_yandex, None);
    let yandex_item = CheckMenuItem::new("Yandex Music (LRCLIB fallback)", true, is_yandex, None);
    let _ = lyrics_sub.append(&lyrics_page_item);
    let _ = lyrics_sub.append(&PredefinedMenuItem::separator());
    let _ = lyrics_sub.append(&lrclib_item);
    let _ = lyrics_sub.append(&yandex_item);

    let prefer_hq_item = CheckMenuItem::new(
        "Prefer HQ Audio (Opus)",
        true,
        st.settings.prefer_hq_audio,
        None,
    );
    let discord_rpc_item = CheckMenuItem::new(
        "Discord Rich Presence",
        true,
        st.settings.discord_rpc_enabled,
        None,
    );

    let network_sub = Submenu::new("Network / Anti-DPI", true);
    let dpi_enabled_item = CheckMenuItem::new(
        "Bypass DPI (No VPN)",
        true,
        st.settings.dpi_bypass_enabled,
        None,
    );
    let doh_enabled_item = CheckMenuItem::new(
        "DNS-over-HTTPS (DoH)",
        true,
        st.settings.doh_enabled,
        None,
    );
    let auto_unlock_item = CheckMenuItem::new(
        "Auto-Unlock All Regions",
        true,
        st.settings.auto_region_unlock,
        None,
    );
    let cur_mode = settings::normalize_dpi_bypass_mode(&st.settings.dpi_bypass_mode);
    let dpi_modes = [
        (bypass::BypassMode::Auto.as_str(), "Mode: Auto (Recommended)"),
        (bypass::BypassMode::TlsRecordSplit.as_str(), "Mode: TLS Record Split (SNI)"),
        (bypass::BypassMode::TlsMultiFragment.as_str(), "Mode: TLS Multi-Fragment (Strict)"),
        (bypass::BypassMode::TcpSplit.as_str(), "Mode: TCP Segment Split"),
        (bypass::BypassMode::Off.as_str(), "Mode: Direct (Off)"),
    ];
    let _ = network_sub.append(&dpi_enabled_item);
    let _ = network_sub.append(&doh_enabled_item);
    let _ = network_sub.append(&auto_unlock_item);
    let _ = network_sub.append(&PredefinedMenuItem::separator());
    let mut dpi_mode_ids = Vec::with_capacity(dpi_modes.len());
    for (mode_key, label) in dpi_modes {
        let item = CheckMenuItem::new(label, true, cur_mode == mode_key, None);
        dpi_mode_ids.push((item.id().clone(), mode_key));
        let _ = network_sub.append(&item);
    }
    let is_all_scope = settings::normalize_proxy_scope(&st.settings.proxy_scope) == "all";
    let scope_sc_item = CheckMenuItem::new("Region Proxy Scope: SoundCloud Only", true, !is_all_scope, None);
    let scope_all_item = CheckMenuItem::new("Region Proxy Scope: All Traffic", true, is_all_scope, None);
    let open_region_item = MenuItem::new("Open Region Proxy Settings...", true, None);
    let _ = network_sub.append(&PredefinedMenuItem::separator());
    let _ = network_sub.append(&scope_sc_item);
    let _ = network_sub.append(&scope_all_item);
    let _ = network_sub.append(&PredefinedMenuItem::separator());
    let _ = network_sub.append(&open_region_item);

    let zoom_in_item = MenuItem::new("Zoom In (Ctrl++)", true, None);
    let zoom_out_item = MenuItem::new("Zoom Out (Ctrl+-)", true, None);
    let zoom_reset_item = MenuItem::new("Reset Zoom (Ctrl+0)", true, None);

    let copy_url_item = MenuItem::new("Copy Track URL", true, None);
    let open_browser_item = MenuItem::new("Open Current Page in Browser", true, None);
    let quit_item = MenuItem::new("Quit", true, None);

    let _ = menu.append(&tb_item);
    let _ = menu.append(&mini_item);
    let _ = menu.append(&fs_item);
    let _ = menu.append(&bl_item);
    let _ = menu.append(&theme_sub);
    let _ = menu.append(&PredefinedMenuItem::separator());
    let _ = menu.append(&pin_item);
    let _ = menu.append(&clean_item);
    let _ = menu.append(&tray_item);
    let _ = menu.append(&wave_item);
    let _ = menu.append(&lyrics_sub);
    let _ = menu.append(&prefer_hq_item);
    let _ = menu.append(&discord_rpc_item);
    let _ = menu.append(&network_sub);
    let _ = menu.append(&PredefinedMenuItem::separator());
    let _ = menu.append(&zoom_in_item);
    let _ = menu.append(&zoom_out_item);
    let _ = menu.append(&zoom_reset_item);
    let _ = menu.append(&PredefinedMenuItem::separator());
    let _ = menu.append(&copy_url_item);
    let _ = menu.append(&open_browser_item);
    let _ = menu.append(&PredefinedMenuItem::separator());
    let _ = menu.append(&quit_item);

    SettingsMenuEntries {
        toolbar_id: tb_item.id().clone(),
        mini_id: mini_item.id().clone(),
        fullscreen_id: fs_item.id().clone(),
        borderless_id: bl_item.id().clone(),
        theme_ids,
        bg_pick_id: bg_pick_item.id().clone(),
        bg_clear_id: bg_clear_item.id().clone(),
        dyn_accent_id: dyn_accent_item.id().clone(),
        bg_dim_ids,
        bg_blur_ids,
        pin_id: pin_item.id().clone(),
        clean_id: clean_item.id().clone(),
        close_to_tray_id: tray_item.id().clone(),
        lyrics_page_id: lyrics_page_item.id().clone(),
        wave_id: wave_item.id().clone(),
        lyrics_lrclib_id: lrclib_item.id().clone(),
        lyrics_yandex_id: yandex_item.id().clone(),
        prefer_hq_id: prefer_hq_item.id().clone(),
        discord_rpc_id: discord_rpc_item.id().clone(),
        dpi_enabled_id: dpi_enabled_item.id().clone(),
        doh_enabled_id: doh_enabled_item.id().clone(),
        auto_unlock_id: auto_unlock_item.id().clone(),
        dpi_mode_ids,
        scope_sc_id: scope_sc_item.id().clone(),
        scope_all_id: scope_all_item.id().clone(),
        open_region_proxy_id: open_region_item.id().clone(),
        zoom_in_id: zoom_in_item.id().clone(),
        zoom_out_id: zoom_out_item.id().clone(),
        zoom_reset_id: zoom_reset_item.id().clone(),
        copy_url_id: copy_url_item.id().clone(),
        open_browser_id: open_browser_item.id().clone(),
        quit_id: quit_item.id().clone(),
        menu,
    }
}

fn sync_toolbar_state(toolbar_webview: &WebView, st: &AppState) {
    let tb_state = st.to_toolbar_state();
    if let Ok(json) = serde_json::to_string(&tb_state) {
        let script = format!("window.__tbUpdate&&window.__tbUpdate({});", json);
        let _ = toolbar_webview.evaluate_script(&script);
    }
}

fn sync_studio_toolbar_prefs(content_webview: &WebView, st: &AppState) {
    let prefs = serde_json::json!({
        "height": st.settings.toolbar_height.clamp(32, 64),
        "customBgEnabled": st.settings.toolbar_custom_bg_enabled,
        "customBg": if st.settings.toolbar_custom_bg.is_empty() { "#202024" } else { &st.settings.toolbar_custom_bg },
        "size": settings::normalize_toolbar_size(&st.settings.toolbar_size),
    });
    let script = format!(
        "window.__awSetToolbarPrefs?window.__awSetToolbarPrefs({}):(window.__awToolbarPrefs={});",
        prefs, prefs
    );
    let _ = content_webview.evaluate_script(&script);
}

fn update_layout(
    window: &Window,
    toolbar_webview: &WebView,
    content_webview: &WebView,
    st: &AppState,
) {
    let size = window.inner_size();
    let scale = window.scale_factor();
    let toolbar_visible = st.settings.show_toolbar && !st.mini_mode && !st.fullscreen && !st.lyrics_page_open;
    let bounds = toolbar::compute_webview_bounds_with_height(
        size.width,
        size.height,
        scale,
        toolbar_visible,
        st.settings.toolbar_height as f64,
    );

    let _ = toolbar_webview.set_bounds(bounds.toolbar);
    let _ = toolbar_webview.set_visible(bounds.show_toolbar);
    let _ = content_webview.set_bounds(bounds.content);
}

fn handle_theme_selection(
    window: &Window,
    toolbar_wv: &WebView,
    content_wv: &WebView,
    st: &mut AppState,
    theme_id: &str,
) {
    let t = themes::get_theme(theme_id);
    st.theme = t;
    st.settings.theme_id = t.id.to_string();
    st.settings.save();

    window.set_theme(Some(if t.dark_title_bar {
        TaoTheme::Dark
    } else {
        TaoTheme::Light
    }));
    apply_dwm_theme(window, t);

    let js = build_theme_css_script(t, &st.settings);
    let _ = content_wv.evaluate_script(&js);
    sync_toolbar_state(toolbar_wv, st);
}

fn handle_mini_toggle(
    window: &Window,
    toolbar_wv: &WebView,
    content_wv: &WebView,
    st: &mut AppState,
) {
    if st.fullscreen {
        handle_fullscreen_toggle(window, toolbar_wv, content_wv, st);
    }
    if !st.mini_mode {
        let pos = window.outer_position().unwrap_or(PhysicalPosition::new(100, 100));
        let size = window.inner_size();
        st.normal_bounds = Some((pos.x, pos.y, size.width, size.height));
        st.normal_maximized = window.is_maximized();

        st.mini_mode = true;
        if window.is_maximized() {
            window.set_maximized(false);
        }
        window.set_min_inner_size(Some(LogicalSize::new(360.0, 110.0)));
        window.set_always_on_top(true);
        window.set_inner_size(LogicalSize::new(480.0, 148.0));
        let _ = content_wv.evaluate_script("window.__scDesktop&&window.__scDesktop.setMiniMode(true);");
    } else {
        st.mini_mode = false;
        let _ = content_wv.evaluate_script("window.__scDesktop&&window.__scDesktop.setMiniMode(false);");
        window.set_min_inner_size(Some(LogicalSize::new(420.0, 140.0)));
        window.set_always_on_top(st.settings.always_on_top);

        if let Some((x, y, w, h)) = st.normal_bounds {
            window.set_outer_position(PhysicalPosition::new(x, y));
            window.set_inner_size(PhysicalSize::new(w, h));
        }
        if st.normal_maximized {
            window.set_maximized(true);
        }
    }
    update_layout(window, toolbar_wv, content_wv, st);
    sync_toolbar_state(toolbar_wv, st);
}

fn handle_fullscreen_toggle(
    window: &Window,
    toolbar_wv: &WebView,
    content_wv: &WebView,
    st: &mut AppState,
) {
    if st.mini_mode {
        handle_mini_toggle(window, toolbar_wv, content_wv, st);
    }
    if !st.fullscreen {
        let pos = window.outer_position().unwrap_or(PhysicalPosition::new(100, 100));
        let size = window.inner_size();
        st.fs_saved_bounds = Some((pos.x, pos.y, size.width, size.height));
        st.fs_saved_maximized = window.is_maximized();

        st.fullscreen = true;
        window.set_fullscreen(Some(TaoFullscreen::Borderless(None)));
    } else {
        st.fullscreen = false;
        window.set_fullscreen(None);
        window.set_decorations(!st.settings.borderless);
        if let Some((x, y, w, h)) = st.fs_saved_bounds {
            window.set_outer_position(PhysicalPosition::new(x, y));
            window.set_inner_size(PhysicalSize::new(w, h));
        }
        if st.fs_saved_maximized {
            window.set_maximized(true);
        }
    }
    update_layout(window, toolbar_wv, content_wv, st);
    sync_toolbar_state(toolbar_wv, st);
}

fn adjust_zoom(content_wv: &WebView, st: &mut AppState, delta: f64) {
    set_zoom(content_wv, st, st.settings.zoom_factor + delta);
}

fn set_zoom(content_wv: &WebView, st: &mut AppState, factor: f64) {
    let clamped = (factor * 100.0).round() / 100.0;
    st.settings.zoom_factor = clamped.clamp(0.5, 2.0);
    apply_webview_zoom(content_wv, st.settings.zoom_factor);
    st.settings.save();
}

fn parse_content_ipc(body: &str) -> Option<UserEvent> {
    #[derive(serde::Deserialize)]
    #[serde(tag = "type")]
    enum Msg {
        #[serde(rename = "playerState")]
        PlayerState {
            playing: bool,
            #[serde(default)]
            title: String,
            #[serde(default)]
            artist: String,
            #[serde(default, rename = "artworkUrl")]
            artwork_url: String,
            #[serde(default, rename = "trackUrl")]
            track_url: String,
            #[serde(default, rename = "pageUrl")]
            page_url: String,
            #[serde(default, rename = "positionSec")]
            position_sec: Option<f64>,
            #[serde(default, rename = "durationSec")]
            duration_sec: Option<f64>,
        },
        #[serde(rename = "lyricsState")]
        LyricsState {
            open: bool,
            #[serde(default, rename = "pageOpen")]
            page_open: bool,
        },
        #[serde(rename = "shortcut")]
        Shortcut { name: String },
        #[serde(rename = "nav")]
        Nav { action: String },
        #[serde(rename = "openRegionSettings")]
        OpenRegionSettings,
        #[serde(rename = "setTheme")]
        SetTheme {
            #[serde(alias = "themeId", alias = "theme_id", alias = "id")]
            theme_id: String,
        },
        #[serde(rename = "openMyWave")]
        OpenMyWave,
        #[serde(rename = "setToolbarPrefs")]
        SetToolbarPrefs {
            #[serde(default)]
            height: Option<u16>,
            #[serde(default, rename = "customBgEnabled")]
            custom_bg_enabled: Option<bool>,
            #[serde(default, rename = "customBg")]
            custom_bg: Option<String>,
            #[serde(default)]
            size: Option<String>,
            #[serde(default)]
            reset: bool,
        },
        #[serde(rename = "openToolbarEditor")]
        OpenToolbarEditor,
        #[serde(rename = "getToolbarPrefs")]
        GetToolbarPrefs,
    }

    if let Ok(m) = serde_json::from_str::<Msg>(body) {
        match m {
            Msg::PlayerState {
                playing,
                title,
                artist,
                artwork_url,
                track_url,
                page_url,
                position_sec,
                duration_sec,
            } => Some(UserEvent::PlayerState {
                playing,
                title,
                artist,
                artwork_url,
                track_url,
                page_url,
                position_sec: position_sec.filter(|v| v.is_finite()).unwrap_or(0.0),
                duration_sec: duration_sec.filter(|v| v.is_finite()).unwrap_or(0.0),
            }),
            Msg::LyricsState { open, page_open } => Some(UserEvent::LyricsState { open, page_open }),
            Msg::Shortcut { name } => Some(UserEvent::Shortcut(name)),
            Msg::Nav { action } => Some(UserEvent::Nav(action)),
            Msg::OpenRegionSettings => Some(UserEvent::OpenRegionSettings),
            Msg::SetTheme { theme_id } => Some(UserEvent::SetTheme(theme_id)),
            Msg::OpenMyWave => Some(UserEvent::OpenMyWave),
            Msg::SetToolbarPrefs {
                height,
                custom_bg_enabled,
                custom_bg,
                size,
                reset,
            } => Some(UserEvent::SetToolbarPrefs {
                height,
                custom_bg_enabled,
                custom_bg,
                size,
                reset,
            }),
            Msg::OpenToolbarEditor => Some(UserEvent::OpenToolbarEditor),
            Msg::GetToolbarPrefs => Some(UserEvent::GetToolbarPrefs),
        }
    } else {
        None
    }
}

fn handle_shortcut(
    name: &str,
    window: &Window,
    toolbar_wv: &WebView,
    content_wv: &WebView,
    st: &mut AppState,
    _tray_state: &Option<TrayState>,
    pipe_stop: &Arc<AtomicBool>,
    bypass_proxy: &Option<Arc<bypass::BypassProxy>>,
    control_flow: &mut ControlFlow,
) {
    match name {
        "toggle_toolbar" | "toggleToolbar" => {
            st.settings.show_toolbar = !st.settings.show_toolbar;
            st.settings.save();
            update_layout(window, toolbar_wv, content_wv, st);
            sync_toolbar_state(toolbar_wv, st);
        }
        "mini_mode" | "toggleMini" | "toggle_mini" => {
            handle_mini_toggle(window, toolbar_wv, content_wv, st);
        }
        "fullscreen" | "toggleFullscreen" | "toggle_fullscreen" => {
            handle_fullscreen_toggle(window, toolbar_wv, content_wv, st);
        }
        "toggle_lyrics" | "toggleLyrics" => {
            let _ = content_wv.evaluate_script("window.__scToggleLyrics&&window.__scToggleLyrics();");
        }
        "toggle_audio_fx" | "toggleAudioFx" => {
            let _ = content_wv.evaluate_script("window.__awToggleAudioFx&&window.__awToggleAudioFx();");
        }
        "open_lyrics_page" | "openLyricsPage" => {
            let _ = content_wv.evaluate_script("window.__scLyricsOpenPage&&window.__scLyricsOpenPage();");
        }
        "open_my_wave" | "openMyWave" => {
            let _ = content_wv.evaluate_script("window.__scOpenMyWave&&window.__scOpenMyWave();");
        }
        "zoom_in" | "zoomIn" => {
            adjust_zoom(content_wv, st, 0.1);
        }
        "zoom_out" | "zoomOut" => {
            adjust_zoom(content_wv, st, -0.1);
        }
        "zoom_reset" | "zoomReset" => {
            set_zoom(content_wv, st, 1.0);
        }
        "copy_url" | "copyUrl" | "copyTrackUrl" => {
            let _ = toolbar::copy_to_clipboard(window.hwnd() as isize, &st.best_track_url());
        }
        "open_browser" | "openBrowser" => {
            let _ = lyrics::open_external_url(&st.best_track_url());
        }
        "close" => {
            save_window_geometry(window, st);
            if st.settings.close_to_tray {
                window.set_visible(false);
            } else {
                pipe_stop.store(true, Ordering::Relaxed);
                if let Some(bp) = bypass_proxy {
                    bp.shutdown();
                }
                *control_flow = ControlFlow::Exit;
            }
        }
        "play_pause" | "playPause" => {
            let _ = content_wv.evaluate_script("window.__scDesktop&&window.__scDesktop.playPause();");
        }
        "prev" => {
            let _ = content_wv.evaluate_script("window.__scDesktop&&window.__scDesktop.prev();");
        }
        "next" => {
            let _ = content_wv.evaluate_script("window.__scDesktop&&window.__scDesktop.next();");
        }
        _ => {}
    }
}

fn spawn_global_hotkey_thread(proxy: EventLoopProxy<UserEvent>) {
    use windows::Win32::UI::WindowsAndMessaging::{GetMessageW, MSG, WM_HOTKEY};

    #[link(name = "user32")]
    extern "system" {
        fn RegisterHotKey(hWnd: isize, id: i32, fsModifiers: u32, vk: u32) -> i32;
        fn UnregisterHotKey(hWnd: isize, id: i32) -> i32;
    }

    const MOD_ALT: u32 = 0x0001;
    const MOD_CONTROL: u32 = 0x0002;
    const MOD_NOREPEAT: u32 = 0x4000;
    const MODS: u32 = MOD_CONTROL | MOD_ALT | MOD_NOREPEAT;

    std::thread::Builder::new()
        .name("aw-global-hotkeys".to_string())
        .spawn(move || unsafe {
            let bindings: &[(i32, u32)] = &[
                (1, 0x20), // Ctrl+Alt+Space -> Play/Pause
                (2, 0x27), // Ctrl+Alt+Right -> Next
                (3, 0x25), // Ctrl+Alt+Left -> Prev
                (4, 0x4C), // Ctrl+Alt+L -> Like
                (5, 0x4D), // Ctrl+Alt+M -> Mini
                (6, 0x45), // Ctrl+Alt+E -> Audio Studio FX
                (7, 0x43), // Ctrl+Alt+C -> Clutch Mode 12%
            ];
            for &(id, vk) in bindings {
                let _ = RegisterHotKey(0, id, MODS, vk);
            }
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                if msg.message == WM_HOTKEY {
                    let _ = proxy.send_event(UserEvent::GlobalHotkey(msg.wParam.0 as i32));
                }
            }
            for &(id, _) in bindings {
                let _ = UnregisterHotKey(0, id);
            }
        })
        .ok();
}

fn disable_process_power_throttling() {
    let state = PROCESS_POWER_THROTTLING_STATE {
        Version: 1,
        ControlMask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED
            | PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION,
        StateMask: 0,
    };
    unsafe {
        let _ = SetProcessInformation(
            GetCurrentProcess(),
            ProcessPowerThrottling,
            &state as *const _ as *const _,
            std::mem::size_of::<PROCESS_POWER_THROTTLING_STATE>() as u32,
        );
    }
}

fn main() {
    disable_process_power_throttling();

    let args: Vec<String> = std::env::args().collect();
    let pending_url = args.get(1).filter(|a| !a.starts_with('-')).cloned();

    let _guard = match ipc_instance::SingleInstanceGuard::acquire_or_notify(pending_url.as_deref()) {
        Some(g) => g,
        None => return,
    };

    let settings = settings::AppSettings::load();
    let mut st = AppState::new(settings);

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let discord_rpc = discord_rpc::DiscordRpcClient::start(st.settings.discord_rpc_enabled);
    if st.settings.global_hotkeys_enabled {
        spawn_global_hotkey_thread(proxy.clone());
    }

    let pipe_stop = Arc::new(AtomicBool::new(false));
    let p_pipe = proxy.clone();
    ipc_instance::spawn_pipe_server(pipe_stop.clone(), move |msg| {
        let _ = p_pipe.send_event(UserEvent::PipeMessage(msg));
    });

    let mut wb = WindowBuilder::new()
        .with_title("AuraWave - SoundCloud Desktop")
        .with_inner_size(LogicalSize::new(
            st.settings.window_width as f64,
            st.settings.window_height as f64,
        ))
        .with_min_inner_size(LogicalSize::new(420.0, 140.0))
        .with_decorations(!st.settings.borderless)
        .with_always_on_top(st.settings.always_on_top)
        .with_theme(Some(if st.theme.dark_title_bar {
            TaoTheme::Dark
        } else {
            TaoTheme::Light
        }));

    if let (Some(x), Some(y)) = (st.settings.window_x, st.settings.window_y) {
        if (-10000..=30000).contains(&x) && (-10000..=30000).contains(&y) {
            wb = wb.with_position(PhysicalPosition::new(x, y));
        }
    }
    if let Some(icon) = load_window_icon() {
        wb = wb.with_window_icon(Some(icon));
    }

    let window = wb.build(&event_loop).expect("Failed to build window");
    apply_dwm_theme(&window, st.theme);
    if st.settings.is_maximized {
        window.set_maximized(true);
    }

    let tray_state = build_tray(&proxy, &st);

    let win_size = window.inner_size();
    let scale = window.scale_factor();
    let toolbar_visible = st.settings.show_toolbar && !st.mini_mode && !st.fullscreen && !st.lyrics_page_open;
    let bounds = toolbar::compute_webview_bounds_with_height(
        win_size.width,
        win_size.height,
        scale,
        toolbar_visible,
        st.settings.toolbar_height as f64,
    );

    let mut web_context = WebContext::new(Some(settings::AppSettings::webview_data_folder()));
    let mut toolbar_context = WebContext::new(Some(settings::AppSettings::webview_toolbar_data_folder()));

    let p_tb = proxy.clone();
    let toolbar_wv = WebViewBuilder::new_with_web_context(&mut toolbar_context)
        .with_html(toolbar::TOOLBAR_HTML)
        .with_bounds(bounds.toolbar)
        .with_visible(bounds.show_toolbar)
        .with_ipc_handler(move |req| {
            if let Some(action) = toolbar::parse_toolbar_action(req.body()) {
                let _ = p_tb.send_event(UserEvent::Toolbar(action));
            }
        })
        .build_as_child(&window)
        .expect("Failed to build toolbar webview");

    let initial_url = pending_url
        .filter(|u| settings::is_valid_soundcloud_url(u))
        .unwrap_or_else(|| st.settings.home_url.clone());

    let adblock_enabled = Arc::new(AtomicBool::new(
        st.settings.block_ads || st.settings.hide_upsell_banners,
    ));

    let theme_script = build_theme_css_script(st.theme, &st.settings);
    let adblock_script = adblock::build_dom_adblock_script(
        st.settings.block_ads,
        st.settings.hide_upsell_banners,
    );
    let hq_script = build_audio_quality_script(st.settings.prefer_hq_audio);

    let bypass_proxy = bypass::BypassProxy::start(bypass::BypassConfig::from_settings(&st.settings))
        .ok()
        .map(Arc::new);

    if st.settings.custom_proxy.is_empty() && st.settings.auto_region_unlock {
        if let Some(bp_bg) = bypass_proxy.as_ref().map(Arc::clone) {
            std::thread::spawn(move || {
                let _ = bp_bg.auto_detect_and_apply_on_startup();
            });
        }
    }

    let p_lyrics = proxy.clone();
    let p_content = proxy.clone();
    let mut content_builder = WebViewBuilder::new_with_web_context(&mut web_context)
        .with_url(&initial_url)
        .with_bounds(bounds.content)
        .with_visible(true)
        .with_initialization_script(&theme_script)
        .with_initialization_script(&adblock_script)
        .with_initialization_script(&hq_script)
        .with_initialization_script(toolbar::DESKTOP_BRIDGE_JS)
        .with_initialization_script(lyrics::OVERLAY_JS)
        .with_initialization_script(audio_fx::AUDIO_FX_JS)
        .with_initialization_script(CUSTOM_THEME_STUDIO_JS)
        .with_ipc_handler(move |req| {
            let body = req.body().to_string();
            if let Some(ev) = parse_content_ipc(&body) {
                let _ = p_content.send_event(ev);
            } else {
                let p_bg = p_lyrics.clone();
                std::thread::spawn(move || {
                    let reload_settings =
                        body.contains("\"saveSettings\"") || body.contains("\"autoUnlockRegion\"");
                    if let Some(resp) = lyrics::handle_request(&body) {
                        if reload_settings {
                            let _ = p_bg.send_event(UserEvent::SettingsUpdated);
                        }
                        let _ = p_bg.send_event(UserEvent::Lyrics(resp));
                    }
                });
            }
        });
    if let Some(bp) = &bypass_proxy {
        content_builder = content_builder.with_additional_browser_args(&bp.webview2_browser_args());
    }
    let content_wv = content_builder
        .build_as_child(&window)
        .expect("Failed to build content webview");

    unsafe {
        if let Ok(core) = content_wv.controller().CoreWebView2() {
            adblock::install_adblock_filter(&core, adblock_enabled.clone());

            let p_hist = proxy.clone();
            let handler = HistoryChangedEventHandler::create(Box::new(move |_sender, _args| {
                let _ = p_hist.send_event(UserEvent::HistoryChanged);
                Ok(())
            }));
            let mut token = 0i64;
            let _ = core.add_HistoryChanged(&handler, &mut token);
        }
    }

    apply_webview_zoom(&content_wv, st.settings.zoom_factor);
    sync_toolbar_state(&toolbar_wv, &st);
    sync_studio_toolbar_prefs(&content_wv, &st);

    let mut active_theme_ids: Vec<(MenuId, &'static str)> = Vec::new();
    let mut active_custom_studio_id: Option<MenuId> = None;
    let mut active_settings_entries: Option<SettingsMenuEntries> = None;

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;

        match event {
            Event::WindowEvent { event, .. } => match event {
                WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
                    st.maximized = window.is_maximized();
                    update_layout(&window, &toolbar_wv, &content_wv, &st);
                    sync_toolbar_state(&toolbar_wv, &st);
                }
                WindowEvent::Moved(_) => {
                    save_window_geometry(&window, &st);
                }
                WindowEvent::CloseRequested => {
                    save_window_geometry(&window, &st);
                    if st.settings.close_to_tray {
                        window.set_visible(false);
                    } else {
                        discord_rpc.shutdown();
                        pipe_stop.store(true, Ordering::Relaxed);
                        if let Some(bp) = &bypass_proxy {
                            bp.shutdown();
                        }
                        *control_flow = ControlFlow::Exit;
                    }
                }
                _ => {}
            },
            Event::UserEvent(user_event) => match user_event {
                UserEvent::PipeMessage(msg) => {
                    show_and_focus(&window);
                    let target = msg.trim();
                    let url = if let Some(stripped) = target.strip_prefix("NAV:") {
                        stripped.trim()
                    } else {
                        target
                    };
                    if settings::is_valid_soundcloud_url(url) {
                        let _ = content_wv.load_url(url);
                    }
                }
                UserEvent::HistoryChanged => unsafe {
                    if let Ok(core) = content_wv.controller().CoreWebView2() {
                        let mut can_back = BOOL(0);
                        if core.CanGoBack(&mut can_back).is_ok() {
                            st.can_go_back = can_back.as_bool();
                        }
                        let mut can_forward = BOOL(0);
                        if core.CanGoForward(&mut can_forward).is_ok() {
                            st.can_go_forward = can_forward.as_bool();
                        }
                        let mut uri = PWSTR::null();
                        if core.Source(&mut uri).is_ok() && !uri.is_null() {
                            st.current_page_url = adblock::pwstr_to_string(uri);
                            CoTaskMemFree(Some(uri.as_ptr() as *const _));
                        }
                        sync_toolbar_state(&toolbar_wv, &st);
                    }
                },
                UserEvent::PlayerState {
                    playing,
                    title,
                    artist,
                    artwork_url,
                    track_url,
                    page_url,
                    position_sec,
                    duration_sec,
                } => {
                    st.playing = playing;
                    let label = if !title.is_empty() && !artist.is_empty() {
                        format!("{} - {}", title, artist)
                    } else if !title.is_empty() {
                        title.clone()
                    } else {
                        "SoundCloud".to_string()
                    };
                    st.track_label = label;
                    if !track_url.is_empty() {
                        st.track_url = track_url;
                    }
                    if !page_url.is_empty() {
                        st.current_page_url = page_url;
                    }
                    discord_rpc.update(discord_rpc::PresenceTrack {
                        title,
                        artist,
                        artwork_url,
                        playing,
                        position_sec,
                        duration_sec,
                    });
                    if let Some(tray) = &tray_state {
                        let _ = tray.tray.set_tooltip(Some(format!("AuraWave - {}", st.track_label)));
                        tray.play_item.set_text(if st.playing { "Pause" } else { "Play" });
                    }
                    sync_toolbar_state(&toolbar_wv, &st);
                }
                UserEvent::GlobalHotkey(id) => {
                    if st.settings.global_hotkeys_enabled {
                        match id {
                            1 => {
                                let _ = content_wv.evaluate_script("window.__scDesktop&&window.__scDesktop.togglePlay();");
                            }
                            2 => {
                                let _ = content_wv.evaluate_script("window.__scDesktop&&window.__scDesktop.next();");
                            }
                            3 => {
                                let _ = content_wv.evaluate_script("window.__scDesktop&&window.__scDesktop.prev();");
                            }
                            4 => {
                                let _ = content_wv.evaluate_script("window.__awToggleLike&&window.__awToggleLike();");
                            }
                            5 => {
                                handle_mini_toggle(&window, &toolbar_wv, &content_wv, &mut st);
                            }
                            6 => {
                                show_and_focus(&window);
                                let _ = content_wv.evaluate_script("window.__awToggleAudioFx&&window.__awToggleAudioFx();");
                            }
                            7 => {
                                let _ = content_wv.evaluate_script("window.__awToggleClutch&&window.__awToggleClutch();");
                            }
                            _ => {}
                        }
                    }
                }
                UserEvent::LyricsState { open, page_open } => {
                    let page_changed = st.lyrics_page_open != page_open;
                    st.lyrics_open = open;
                    st.lyrics_page_open = page_open;
                    if page_changed {
                        if page_open {
                            show_and_focus(&window);
                        }
                        update_layout(&window, &toolbar_wv, &content_wv, &st);
                    }
                    sync_toolbar_state(&toolbar_wv, &st);
                }
                UserEvent::Lyrics(payload) => {
                    let script = format!("window.__scLyricsReply&&window.__scLyricsReply({});", payload);
                    let _ = content_wv.evaluate_script(&script);
                }
                UserEvent::SettingsUpdated => {
                    let loaded = settings::AppSettings::load();
                    st.settings.lyrics_provider = loaded.lyrics_provider;
                    st.settings.yandex_music_token = loaded.yandex_music_token;
                    st.settings.prefer_hq_audio = loaded.prefer_hq_audio;
                    st.settings.custom_proxy = loaded.custom_proxy;
                    st.settings.proxy_scope = loaded.proxy_scope;
                    st.settings.auto_region_unlock = loaded.auto_region_unlock;
                    if let Some(bp) = &bypass_proxy {
                        bp.update_config(bypass::BypassConfig::from_settings(&st.settings));
                    }
                }
                UserEvent::OpenRegionSettings => {
                    show_and_focus(&window);
                    let _ = content_wv.evaluate_script("window.__scOpenRegionSettings&&window.__scOpenRegionSettings();");
                }
                UserEvent::SetTheme(theme_id) => {
                    handle_theme_selection(&window, &toolbar_wv, &content_wv, &mut st, &theme_id);
                }
                UserEvent::OpenMyWave => {
                    show_and_focus(&window);
                    let _ = content_wv.evaluate_script("window.__scOpenMyWave&&window.__scOpenMyWave();");
                }
                UserEvent::SetToolbarPrefs {
                    height,
                    custom_bg_enabled,
                    custom_bg,
                    size,
                    reset,
                } => {
                    if reset {
                        st.settings.toolbar_height = 38;
                        st.settings.toolbar_custom_bg_enabled = false;
                        st.settings.toolbar_custom_bg.clear();
                        st.settings.toolbar_size = "m".to_string();
                    } else {
                        if let Some(h) = height {
                            st.settings.toolbar_height = h.clamp(32, 64);
                        }
                        if let Some(en) = custom_bg_enabled {
                            st.settings.toolbar_custom_bg_enabled = en;
                        }
                        if let Some(bg) = custom_bg {
                            st.settings.toolbar_custom_bg = bg.trim().to_string();
                        }
                        if let Some(sz) = size {
                            st.settings.toolbar_size = settings::normalize_toolbar_size(&sz).to_string();
                        }
                    }
                    st.settings.save();
                    update_layout(&window, &toolbar_wv, &content_wv, &st);
                    sync_toolbar_state(&toolbar_wv, &st);
                    sync_studio_toolbar_prefs(&content_wv, &st);
                }
                UserEvent::OpenToolbarEditor => {
                    show_and_focus(&window);
                    let _ = toolbar_wv.evaluate_script("window.__tbOpenEditor&&window.__tbOpenEditor();");
                }
                UserEvent::GetToolbarPrefs => {
                    sync_studio_toolbar_prefs(&content_wv, &st);
                }
                UserEvent::Shortcut(name) => {
                    handle_shortcut(
                        &name,
                        &window,
                        &toolbar_wv,
                        &content_wv,
                        &mut st,
                        &tray_state,
                        &pipe_stop,
                        &bypass_proxy,
                        control_flow,
                    );
                }
                UserEvent::Nav(action) => match action.as_str() {
                    "home" => {
                        let _ = content_wv.load_url(&st.settings.home_url);
                    }
                    "back" => unsafe {
                        if let Ok(core) = content_wv.controller().CoreWebView2() {
                            let _ = core.GoBack();
                        }
                    },
                    "forward" => unsafe {
                        if let Ok(core) = content_wv.controller().CoreWebView2() {
                            let _ = core.GoForward();
                        }
                    },
                    "reload" => unsafe {
                        if let Ok(core) = content_wv.controller().CoreWebView2() {
                            let _ = core.Reload();
                        }
                    },
                    _ => {}
                },
                UserEvent::Tray(ev) => match ev {
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        ..
                    }
                    | TrayIconEvent::DoubleClick {
                        button: MouseButton::Left,
                        ..
                    } => {
                        show_and_focus(&window);
                    }
                    _ => {}
                },
                UserEvent::Menu(ev) => {
                    if let Some(tray) = &tray_state {
                        if ev.id == tray.show_id {
                            show_and_focus(&window);
                        } else if ev.id == tray.play_id {
                            let _ = content_wv.evaluate_script("window.__scDesktop&&window.__scDesktop.playPause();");
                        } else if ev.id == tray.next_id {
                            let _ = content_wv.evaluate_script("window.__scDesktop&&window.__scDesktop.next();");
                        } else if ev.id == tray.prev_id {
                            let _ = content_wv.evaluate_script("window.__scDesktop&&window.__scDesktop.prev();");
                        } else if ev.id == tray.lyrics_id {
                            let _ = content_wv.evaluate_script("window.__scToggleLyrics&&window.__scToggleLyrics();");
                        } else if ev.id == tray.page_id {
                            let _ = content_wv.evaluate_script("window.__scLyricsOpenPage&&window.__scLyricsOpenPage();");
                        } else if ev.id == tray.wave_id {
                            show_and_focus(&window);
                            let _ = content_wv.evaluate_script("window.__scOpenMyWave&&window.__scOpenMyWave();");
                        } else if ev.id == tray.pin_id {
                            st.settings.always_on_top = !st.settings.always_on_top;
                            window.set_always_on_top(st.settings.always_on_top);
                            st.settings.save();
                            tray.pin_item.set_checked(st.settings.always_on_top);
                            sync_toolbar_state(&toolbar_wv, &st);
                        } else if ev.id == tray.dpi_bypass_id {
                            st.settings.dpi_bypass_enabled = !st.settings.dpi_bypass_enabled;
                            st.settings.save();
                            tray.dpi_bypass_item.set_checked(st.settings.dpi_bypass_enabled);
                            if let Some(bp) = &bypass_proxy {
                                bp.update_config(bypass::BypassConfig::from_settings(&st.settings));
                            }
                        } else if ev.id == tray.close_to_tray_id {
                            st.settings.close_to_tray = !st.settings.close_to_tray;
                            st.settings.save();
                            tray.close_to_tray_item.set_checked(st.settings.close_to_tray);
                        } else if ev.id == tray.quit_id {
                            save_window_geometry(&window, &st);
                            pipe_stop.store(true, Ordering::Relaxed);
                            if let Some(bp) = &bypass_proxy {
                                bp.shutdown();
                            }
                            *control_flow = ControlFlow::Exit;
                        } else {
                            for (t_id, theme_name) in &tray.theme_ids {
                                if ev.id == *t_id {
                                    handle_theme_selection(&window, &toolbar_wv, &content_wv, &mut st, theme_name);
                                    break;
                                }
                            }
                        }
                    }
                    if active_custom_studio_id.as_ref().is_some_and(|cid| *cid == ev.id) {
                        sync_studio_toolbar_prefs(&content_wv, &st);
                        let _ = content_wv.evaluate_script(
                            "window.__awToggleCustomStudio?window.__awToggleCustomStudio():(window.__awOpenCustomStudio&&window.__awOpenCustomStudio());",
                        );
                    }
                    for (t_id, theme_name) in &active_theme_ids {
                        if ev.id == *t_id {
                            handle_theme_selection(&window, &toolbar_wv, &content_wv, &mut st, theme_name);
                            break;
                        }
                    }
                    if let Some(se) = &active_settings_entries {
                        if ev.id == se.toolbar_id {
                            st.settings.show_toolbar = !st.settings.show_toolbar;
                            st.settings.save();
                            update_layout(&window, &toolbar_wv, &content_wv, &st);
                            sync_toolbar_state(&toolbar_wv, &st);
                        } else if ev.id == se.mini_id {
                            handle_mini_toggle(&window, &toolbar_wv, &content_wv, &mut st);
                        } else if ev.id == se.fullscreen_id {
                            handle_fullscreen_toggle(&window, &toolbar_wv, &content_wv, &mut st);
                        } else if ev.id == se.borderless_id {
                            st.settings.borderless = !st.settings.borderless;
                            st.settings.save();
                            if !st.fullscreen {
                                window.set_decorations(!st.settings.borderless);
                            }
                            update_layout(&window, &toolbar_wv, &content_wv, &st);
                            sync_toolbar_state(&toolbar_wv, &st);
                        } else if ev.id == se.pin_id {
                            st.settings.always_on_top = !st.settings.always_on_top;
                            window.set_always_on_top(st.settings.always_on_top);
                            st.settings.save();
                            if let Some(tray) = &tray_state {
                                tray.pin_item.set_checked(st.settings.always_on_top);
                            }
                            sync_toolbar_state(&toolbar_wv, &st);
                        } else if ev.id == se.clean_id {
                            let cur = st.settings.block_ads || st.settings.hide_upsell_banners;
                            let new_val = !cur;
                            st.settings.block_ads = new_val;
                            st.settings.hide_upsell_banners = new_val;
                            adblock_enabled.store(new_val, Ordering::Relaxed);
                            st.settings.save();
                            let js = adblock::build_dom_adblock_script(new_val, new_val);
                            let _ = content_wv.evaluate_script(&js);
                        } else if ev.id == se.close_to_tray_id {
                            st.settings.close_to_tray = !st.settings.close_to_tray;
                            st.settings.save();
                            if let Some(tray) = &tray_state {
                                tray.close_to_tray_item.set_checked(st.settings.close_to_tray);
                            }
                        } else if ev.id == se.lyrics_page_id {
                            let _ = content_wv.evaluate_script("window.__scLyricsOpenPage&&window.__scLyricsOpenPage();");
                        } else if ev.id == se.wave_id {
                            let _ = content_wv.evaluate_script("window.__scOpenMyWave&&window.__scOpenMyWave();");
                        } else if ev.id == se.lyrics_lrclib_id {
                            st.settings.lyrics_provider = "lrclib".to_string();
                            st.settings.save();
                        } else if ev.id == se.lyrics_yandex_id {
                            st.settings.lyrics_provider = "yandex".to_string();
                            st.settings.save();
                        } else if ev.id == se.prefer_hq_id {
                            st.settings.prefer_hq_audio = !st.settings.prefer_hq_audio;
                            st.settings.save();
                            let js = build_audio_quality_script(st.settings.prefer_hq_audio);
                            let _ = content_wv.evaluate_script(&js);
                        } else if ev.id == se.discord_rpc_id {
                            st.settings.discord_rpc_enabled = !st.settings.discord_rpc_enabled;
                            st.settings.save();
                            discord_rpc.set_enabled(st.settings.discord_rpc_enabled);
                        } else if ev.id == se.dpi_enabled_id {
                            st.settings.dpi_bypass_enabled = !st.settings.dpi_bypass_enabled;
                            st.settings.save();
                            if let Some(tray) = &tray_state {
                                tray.dpi_bypass_item.set_checked(st.settings.dpi_bypass_enabled);
                            }
                            if let Some(bp) = &bypass_proxy {
                                bp.update_config(bypass::BypassConfig::from_settings(&st.settings));
                            }
                        } else if ev.id == se.doh_enabled_id {
                            st.settings.doh_enabled = !st.settings.doh_enabled;
                            st.settings.save();
                            if let Some(bp) = &bypass_proxy {
                                bp.update_config(bypass::BypassConfig::from_settings(&st.settings));
                            }
                        } else if ev.id == se.auto_unlock_id {
                            st.settings.auto_region_unlock = !st.settings.auto_region_unlock;
                            st.settings.save();
                            if st.settings.auto_region_unlock && st.settings.custom_proxy.is_empty() {
                                if let Some(bp_bg) = bypass_proxy.as_ref().map(Arc::clone) {
                                    std::thread::spawn(move || {
                                        let _ = bp_bg.auto_detect_and_apply_on_startup();
                                    });
                                }
                            }
                        } else if ev.id == se.scope_sc_id {
                            st.settings.proxy_scope = "soundcloud".to_string();
                            st.settings.save();
                            if let Some(bp) = &bypass_proxy {
                                bp.update_config(bypass::BypassConfig::from_settings(&st.settings));
                            }
                        } else if ev.id == se.scope_all_id {
                            st.settings.proxy_scope = "all".to_string();
                            st.settings.save();
                            if let Some(bp) = &bypass_proxy {
                                bp.update_config(bypass::BypassConfig::from_settings(&st.settings));
                            }
                        } else if ev.id == se.open_region_proxy_id {
                            let _ = content_wv.evaluate_script("window.__scOpenRegionSettings&&window.__scOpenRegionSettings();");
                        } else if ev.id == se.zoom_in_id {
                            adjust_zoom(&content_wv, &mut st, 0.1);
                        } else if ev.id == se.zoom_out_id {
                            adjust_zoom(&content_wv, &mut st, -0.1);
                        } else if ev.id == se.zoom_reset_id {
                            set_zoom(&content_wv, &mut st, 1.0);
                        } else if ev.id == se.copy_url_id {
                            let _ = toolbar::copy_to_clipboard(window.hwnd() as isize, &st.best_track_url());
                        } else if ev.id == se.open_browser_id {
                            let _ = lyrics::open_external_url(&st.best_track_url());
                        } else if ev.id == se.quit_id {
                            save_window_geometry(&window, &st);
                            discord_rpc.shutdown();
                            pipe_stop.store(true, Ordering::Relaxed);
                            if let Some(bp) = &bypass_proxy {
                                bp.shutdown();
                            }
                            *control_flow = ControlFlow::Exit;
                        } else {
                            let mut handled = false;
                            for (m_id, mode_key) in &se.dpi_mode_ids {
                                if ev.id == *m_id {
                                    st.settings.dpi_bypass_mode = (*mode_key).to_string();
                                    st.settings.save();
                                    if let Some(bp) = &bypass_proxy {
                                        bp.update_config(bypass::BypassConfig::from_settings(&st.settings));
                                    }
                                    handled = true;
                                    break;
                                }
                            }
                            if !handled {
                                if ev.id == se.bg_pick_id {
                                    if let Some(path) = pick_background_image() {
                                        st.settings.custom_bg_path = path;
                                        handle_theme_selection(&window, &toolbar_wv, &content_wv, &mut st, "custom");
                                    }
                                    handled = true;
                                } else if ev.id == se.bg_clear_id {
                                    st.settings.custom_bg_path.clear();
                                    st.settings.save();
                                    let js = build_theme_css_script(st.theme, &st.settings);
                                    let _ = content_wv.evaluate_script(&js);
                                    handled = true;
                                } else if ev.id == se.dyn_accent_id {
                                    st.settings.dynamic_cover_accent = !st.settings.dynamic_cover_accent;
                                    st.settings.save();
                                    let js = build_theme_css_script(st.theme, &st.settings);
                                    let _ = content_wv.evaluate_script(&js);
                                    handled = true;
                                } else {
                                    for (d_id, val) in &se.bg_dim_ids {
                                        if ev.id == *d_id {
                                            st.settings.custom_bg_dim = *val;
                                            st.settings.save();
                                            let js = build_theme_css_script(st.theme, &st.settings);
                                            let _ = content_wv.evaluate_script(&js);
                                            handled = true;
                                            break;
                                        }
                                    }
                                    if !handled {
                                        for (b_id, val) in &se.bg_blur_ids {
                                            if ev.id == *b_id {
                                                st.settings.custom_bg_blur = *val;
                                                st.settings.save();
                                                let js = build_theme_css_script(st.theme, &st.settings);
                                                let _ = content_wv.evaluate_script(&js);
                                                handled = true;
                                                break;
                                            }
                                        }
                                    }
                                }
                            }
                            if !handled {
                                for (t_id, theme_name) in &se.theme_ids {
                                    if ev.id == *t_id {
                                        handle_theme_selection(&window, &toolbar_wv, &content_wv, &mut st, theme_name);
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
                UserEvent::Toolbar(action) => match action {
                    toolbar::ToolbarAction::Back => unsafe {
                        if let Ok(core) = content_wv.controller().CoreWebView2() {
                            let _ = core.GoBack();
                        }
                    },
                    toolbar::ToolbarAction::Forward => unsafe {
                        if let Ok(core) = content_wv.controller().CoreWebView2() {
                            let _ = core.GoForward();
                        }
                    },
                    toolbar::ToolbarAction::Reload => unsafe {
                        if let Ok(core) = content_wv.controller().CoreWebView2() {
                            let _ = core.Reload();
                        }
                    },
                    toolbar::ToolbarAction::Navigate { url } => {
                        let target = if url.eq_ignore_ascii_case("home") {
                            st.settings.home_url.clone()
                        } else {
                            url
                        };
                        if settings::is_valid_soundcloud_url(&target) {
                            let _ = content_wv.load_url(&target);
                        }
                    }
                    toolbar::ToolbarAction::CopyTrackUrl => {
                        let url = st.best_track_url();
                        let _ = toolbar::copy_to_clipboard(window.hwnd() as isize, &url);
                    }
                    toolbar::ToolbarAction::Prev => {
                        let _ = content_wv.evaluate_script("window.__scDesktop&&window.__scDesktop.prev();");
                    }
                    toolbar::ToolbarAction::PlayPause => {
                        let _ = content_wv.evaluate_script("window.__scDesktop&&window.__scDesktop.playPause();");
                    }
                    toolbar::ToolbarAction::Next => {
                        let _ = content_wv.evaluate_script("window.__scDesktop&&window.__scDesktop.next();");
                    }
                    toolbar::ToolbarAction::ToggleLyrics => {
                        let _ = content_wv.evaluate_script("window.__scToggleLyrics&&window.__scToggleLyrics();");
                    }
                    toolbar::ToolbarAction::OpenLyricsPage => {
                        let _ = content_wv.evaluate_script("window.__scLyricsOpenPage&&window.__scLyricsOpenPage();");
                    }
                    toolbar::ToolbarAction::ToggleAudioFx => {
                        let _ = content_wv.evaluate_script("window.__awToggleAudioFx&&window.__awToggleAudioFx();");
                    }
                    toolbar::ToolbarAction::OpenMyWave => {
                        let _ = content_wv.evaluate_script("window.__scOpenMyWave&&window.__scOpenMyWave();");
                    }
                    toolbar::ToolbarAction::OpenCustomStudio => {
                        sync_studio_toolbar_prefs(&content_wv, &st);
                        let _ = content_wv.evaluate_script(
                            "window.__awToggleCustomStudio?window.__awToggleCustomStudio():(window.__awOpenCustomStudio&&window.__awOpenCustomStudio());",
                        );
                    }
                    toolbar::ToolbarAction::SetToolbarSize { size } => {
                        st.settings.toolbar_size = settings::normalize_toolbar_size(&size).to_string();
                        st.settings.save();
                        sync_toolbar_state(&toolbar_wv, &st);
                        sync_studio_toolbar_prefs(&content_wv, &st);
                    }
                    toolbar::ToolbarAction::Ready => {
                        sync_toolbar_state(&toolbar_wv, &st);
                    }
                    toolbar::ToolbarAction::ShowThemeMenu { x, y } => {
                        let (menu, ids, studio_id) = build_theme_menu(st.theme.id);
                        unsafe {
                            let _ = menu.show_context_menu_for_hwnd(
                                window.hwnd() as isize,
                                Some(muda::dpi::LogicalPosition::new(x, y).into()),
                            );
                        }
                        active_theme_ids = ids;
                        active_custom_studio_id = Some(studio_id);
                    }
                    toolbar::ToolbarAction::ToggleMini => {
                        handle_mini_toggle(&window, &toolbar_wv, &content_wv, &mut st);
                    }
                    toolbar::ToolbarAction::TogglePin => {
                        st.settings.always_on_top = !st.settings.always_on_top;
                        window.set_always_on_top(st.settings.always_on_top);
                        st.settings.save();
                        if let Some(tray) = &tray_state {
                            tray.pin_item.set_checked(st.settings.always_on_top);
                        }
                        sync_toolbar_state(&toolbar_wv, &st);
                    }
                    toolbar::ToolbarAction::ShowSettingsMenu { x, y } => {
                        let entries = build_settings_menu(&st);
                        unsafe {
                            let _ = entries.menu.show_context_menu_for_hwnd(
                                window.hwnd() as isize,
                                Some(muda::dpi::LogicalPosition::new(x, y).into()),
                            );
                        }
                        active_settings_entries = Some(entries);
                    }
                    toolbar::ToolbarAction::DragWindow => {
                        let _ = window.drag_window();
                    }
                    toolbar::ToolbarAction::MinimizeWindow => {
                        window.set_minimized(true);
                    }
                    toolbar::ToolbarAction::MaximizeWindow => {
                        let next = !window.is_maximized();
                        window.set_maximized(next);
                        st.maximized = next;
                        sync_toolbar_state(&toolbar_wv, &st);
                    }
                    toolbar::ToolbarAction::CloseWindow => {
                        save_window_geometry(&window, &st);
                        if st.settings.close_to_tray {
                            window.set_visible(false);
                        } else {
                            pipe_stop.store(true, Ordering::Relaxed);
                            if let Some(bp) = &bypass_proxy {
                                bp.shutdown();
                            }
                            *control_flow = ControlFlow::Exit;
                        }
                    }
                    toolbar::ToolbarAction::Shortcut { name } => {
                        handle_shortcut(
                            &name,
                            &window,
                            &toolbar_wv,
                            &content_wv,
                            &mut st,
                            &tray_state,
                            &pipe_stop,
                            &bypass_proxy,
                            control_flow,
                        );
                    }
                },
            },
            Event::LoopDestroyed => {
                discord_rpc.shutdown();
                pipe_stop.store(true, Ordering::Relaxed);
                if let Some(bp) = &bypass_proxy {
                    bp.shutdown();
                }
            }
            _ => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_content_ipc() {
        let msg = r#"{"type":"playerState","playing":true,"title":"My Song","artist":"My Artist","trackUrl":"https://soundcloud.com/artist/song","pageUrl":"https://soundcloud.com/discover"}"#;
        match parse_content_ipc(msg) {
            Some(UserEvent::PlayerState {
                playing,
                title,
                artist,
                artwork_url: _,
                track_url,
                page_url,
                position_sec,
                duration_sec,
            }) => {
                assert!(playing);
                assert_eq!(title, "My Song");
                assert_eq!(artist, "My Artist");
                assert_eq!(track_url, "https://soundcloud.com/artist/song");
                assert_eq!(page_url, "https://soundcloud.com/discover");
                assert_eq!(position_sec, 0.0);
                assert_eq!(duration_sec, 0.0);
            }
            _ => panic!("Expected PlayerState"),
        }

        let pos_msg = r#"{"type":"playerState","playing":true,"title":"S","positionSec":42.5,"durationSec":180.0}"#;
        match parse_content_ipc(pos_msg) {
            Some(UserEvent::PlayerState {
                position_sec,
                duration_sec,
                ..
            }) => {
                assert_eq!(position_sec, 42.5);
                assert_eq!(duration_sec, 180.0);
            }
            _ => panic!("Expected PlayerState with positions"),
        }

        let l_msg = r#"{"type":"lyricsState","open":true}"#;
        match parse_content_ipc(l_msg) {
            Some(UserEvent::LyricsState { open, page_open }) => {
                assert!(open);
                assert!(!page_open);
            }
            _ => panic!("Expected LyricsState"),
        }

        let lp_msg = r#"{"type":"lyricsState","open":true,"pageOpen":true}"#;
        match parse_content_ipc(lp_msg) {
            Some(UserEvent::LyricsState { open, page_open }) => {
                assert!(open);
                assert!(page_open);
            }
            _ => panic!("Expected LyricsState with pageOpen"),
        }

        let s_msg = r#"{"type":"shortcut","name":"toggle_toolbar"}"#;
        match parse_content_ipc(s_msg) {
            Some(UserEvent::Shortcut(name)) => assert_eq!(name, "toggle_toolbar"),
            _ => panic!("Expected Shortcut"),
        }

        let n_msg = r#"{"type":"nav","action":"home"}"#;
        match parse_content_ipc(n_msg) {
            Some(UserEvent::Nav(act)) => assert_eq!(act, "home"),
            _ => panic!("Expected Nav"),
        }

        let th_msg = r#"{"type":"setTheme","themeId":"retro"}"#;
        match parse_content_ipc(th_msg) {
            Some(UserEvent::SetTheme(id)) => assert_eq!(id, "retro"),
            _ => panic!("Expected SetTheme"),
        }

        let w_msg = r#"{"type":"openMyWave"}"#;
        match parse_content_ipc(w_msg) {
            Some(UserEvent::OpenMyWave) => {}
            _ => panic!("Expected OpenMyWave"),
        }

        let tb_msg = r##"{"type":"setToolbarPrefs","height":50,"customBgEnabled":true,"customBg":"#112233","size":"l"}"##;
        match parse_content_ipc(tb_msg) {
            Some(UserEvent::SetToolbarPrefs {
                height,
                custom_bg_enabled,
                custom_bg,
                size,
                reset,
            }) => {
                assert_eq!(height, Some(50));
                assert_eq!(custom_bg_enabled, Some(true));
                assert_eq!(custom_bg.as_deref(), Some("#112233"));
                assert_eq!(size.as_deref(), Some("l"));
                assert!(!reset);
            }
            _ => panic!("Expected SetToolbarPrefs"),
        }

        match parse_content_ipc(r#"{"type":"openToolbarEditor"}"#) {
            Some(UserEvent::OpenToolbarEditor) => {}
            _ => panic!("Expected OpenToolbarEditor"),
        }

        match parse_content_ipc(r#"{"type":"getToolbarPrefs"}"#) {
            Some(UserEvent::GetToolbarPrefs) => {}
            _ => panic!("Expected GetToolbarPrefs"),
        }

        assert!(parse_content_ipc("invalid json").is_none());
        assert!(parse_content_ipc(r#"{"type":"unknown"}"#).is_none());
    }

    #[test]
    fn test_app_state_best_track_url() {
        let mut st = AppState::new(settings::AppSettings::default());
        st.track_url = "".to_string();
        st.current_page_url = "".to_string();
        assert_eq!(st.best_track_url(), "https://soundcloud.com");

        st.current_page_url = "https://soundcloud.com/discover".to_string();
        assert_eq!(st.best_track_url(), "https://soundcloud.com/discover");

        st.track_url = "https://soundcloud.com/artist/track".to_string();
        assert_eq!(st.best_track_url(), "https://soundcloud.com/artist/track");
    }

    #[test]
    fn test_app_state_to_toolbar_state() {
        let mut st = AppState::new(settings::AppSettings::default());
        st.playing = true;
        st.can_go_back = true;
        st.track_label = "Song Title".to_string();
        let tb = st.to_toolbar_state();
        assert!(tb.playing);
        assert!(tb.can_go_back);
        assert_eq!(tb.track_label, "Song Title");
        assert_eq!(tb.theme.accent_color, "#a855f7");
    }

    #[test]
    fn test_theme_and_audio_scripts() {
        let theme = themes::get_theme("aurawave");
        let script = build_theme_css_script(theme, &settings::AppSettings::default());
        assert!(script.contains("--sc-toolbar"));
        assert!(script.contains("--sc-accent"));
        assert!(script.contains("aurawave-theme"));
        assert!(script.contains("aw-ifr-theme"));
        assert!(script.contains("scDeskEmbedRemap"));
        assert!(script.contains("playbackSoundBadge__showQueue"));
        assert!(script.contains(".mobileApps"));
        assert!(script.contains(".l-footer"));
        assert!(script.contains(".localeSelector"));

        let hq_true = build_audio_quality_script(true);
        assert!(hq_true.contains("window.__scHqAudio=true;"));
        let hq_false = build_audio_quality_script(false);
        assert!(hq_false.contains("window.__scHqAudio=false;"));
    }

    #[test]
    fn test_menu_builders() {
        let (theme_menu, theme_ids, _studio_id) = build_theme_menu("aurawave");
        assert_eq!(theme_ids.len(), themes::THEMES.len());
        assert_eq!(theme_menu.items().len(), themes::THEMES.len() + 2);

        let st = AppState::new(settings::AppSettings::default());
        let settings_entries = build_settings_menu(&st);
        assert_eq!(settings_entries.theme_ids.len(), themes::THEMES.len());
        assert_eq!(settings_entries.dpi_mode_ids.len(), 5);
        assert!(!settings_entries.menu.items().is_empty());

        let has_network_submenu = settings_entries
            .menu
            .items()
            .iter()
            .any(|item| item.as_submenu().is_some_and(|sub| sub.text() == "Network / Anti-DPI"));
        assert!(has_network_submenu);
    }

    #[test]
    fn test_webview2_browser_args_format() {
        let bp = bypass::BypassProxy::start(bypass::BypassConfig::from_settings(
            &settings::AppSettings::default(),
        ))
        .unwrap();
        let args = bp.webview2_browser_args();
        assert!(args.contains("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection"));
        assert!(args.contains("--autoplay-policy=no-user-gesture-required"));
        assert!(args.contains("--disable-quic"));
        assert!(args.contains(&format!("--proxy-server=http://127.0.0.1:{}", bp.port())));
        assert!(args.contains("--proxy-bypass-list=\"localhost;127.0.0.1;[::1]\""));
        assert!(!args.contains("<-loopback>"));
        bp.shutdown();
    }
}
