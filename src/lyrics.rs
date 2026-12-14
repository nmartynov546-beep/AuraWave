use serde::{Deserialize, Serialize};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::settings::AppSettings;

pub const USER_AGENT: &str = "AuraWave/1.0";

#[derive(Deserialize)]
#[serde(tag = "type")]
enum IpcRequest {
    #[serde(rename = "getSettings")]
    GetSettings,
    #[serde(rename = "saveSettings")]
    SaveSettings {
        lyrics_provider: Option<String>,
        yandex_music_token: Option<String>,
        prefer_hq_audio: Option<bool>,
        #[serde(default)]
        clear_token: bool,
        custom_proxy: Option<String>,
        proxy_scope: Option<String>,
        auto_region_unlock: Option<bool>,
    },
    #[serde(rename = "autoDetectProxy")]
    AutoDetectProxy,
    #[serde(rename = "checkRegion")]
    CheckRegion,
    #[serde(rename = "autoUnlockRegion")]
    AutoUnlockRegion,
    #[serde(rename = "searchUnblockedTrack")]
    SearchUnblockedTrack {
        #[serde(alias = "requestId", default)]
        id: u64,
        #[serde(default)]
        artist: String,
        #[serde(default)]
        title: String,
        #[serde(default)]
        client_id: String,
    },
    #[serde(rename = "openExternal")]
    OpenExternal { url: String },
    #[serde(rename = "lyrics")]
    Lyrics {
        id: u64,
        artist: String,
        title: String,
        #[serde(default)]
        dur: f64,
    },
}

#[derive(Deserialize)]
struct UntypedLyricsReq {
    id: u64,
    artist: String,
    title: String,
    #[serde(default)]
    dur: f64,
}

#[derive(Deserialize, Default, Clone)]
pub struct Rec {
    #[serde(default, rename = "syncedLyrics")]
    pub synced: Option<String>,
    #[serde(default, rename = "plainLyrics")]
    pub plain: Option<String>,
    #[serde(default)]
    pub duration: Option<f64>,
    #[serde(default, rename = "artistName")]
    pub artist_name: Option<String>,
    #[serde(default, rename = "trackName")]
    pub track_name: Option<String>,
    #[serde(default, rename = "albumName")]
    pub album_name: Option<String>,
    #[serde(default, rename = "hasWordSync")]
    pub has_word_sync: Option<bool>,
    #[serde(default)]
    pub lyricsfile: Option<String>,
}

#[derive(Serialize)]
struct Line {
    t: f64,
    s: String,
}

#[derive(Serialize)]
struct Resp {
    #[serde(rename = "type")]
    kind: &'static str,
    id: u64,
    source: &'static str,
    synced: Vec<Line>,
    plain: String,
}

#[derive(Serialize)]
struct SettingsResp {
    #[serde(rename = "type")]
    kind: &'static str,
    lyrics_provider: String,
    has_yandex_token: bool,
    yandex_token_from_env: bool,
    prefer_hq_audio: bool,
    custom_proxy: String,
    proxy_scope: String,
    auto_region_unlock: bool,
}

#[derive(Serialize)]
struct ProxyDetectResp {
    #[serde(rename = "type")]
    kind: &'static str,
    found: bool,
    url: String,
    label: &'static str,
}

#[derive(Serialize)]
struct RegionStatusResp {
    #[serde(rename = "type")]
    kind: &'static str,
    ok: bool,
    country: String,
    unrestricted: bool,
    error: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    auto_proxy: Option<String>,
}

#[derive(Serialize)]
struct UnblockedTrackResp {
    #[serde(rename = "type")]
    kind: &'static str,
    #[serde(rename = "requestId")]
    request_id: u64,
    found: bool,
    title: String,
    artist: String,
    artwork: String,
    duration: u64,
    #[serde(rename = "transcodingUrl")]
    transcoding_url: String,
    permalink: String,
}

/// Parse a single LRC timestamp tag like `mm:ss`, `mm:ss.xx`, `mm:ss.xxx`, or `mm:ss:xx`.
fn parse_lrc_tag(tag: &str) -> Option<f64> {
    let trimmed = tag.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parts: Vec<&str> = trimmed.split(':').collect();
    let (m_str, s_val) = match parts.as_slice() {
        [m, s] => {
            if !m.chars().all(|c| c.is_ascii_digit()) || m.is_empty() {
                return None;
            }
            if !s.chars().all(|c| c.is_ascii_digit() || c == '.') {
                return None;
            }
            let s: f64 = s.parse().ok()?;
            (*m, s)
        }
        [m, s, frac] => {
            if !m.chars().all(|c| c.is_ascii_digit())
                || m.is_empty()
                || !s.chars().all(|c| c.is_ascii_digit())
                || s.is_empty()
                || !frac.chars().all(|c| c.is_ascii_digit())
                || frac.is_empty()
            {
                return None;
            }
            let sec: f64 = s.parse().ok()?;
            let frac_num: f64 = frac.parse().ok()?;
            let divisor = 10_f64.powi(frac.len().min(9) as i32);
            (*m, sec + frac_num / divisor)
        }
        _ => return None,
    };

    let m: f64 = m_str.parse().ok()?;
    let total = m * 60.0 + s_val;
    if total.is_finite() && total >= 0.0 {
        Some(total)
    } else {
        None
    }
}

/// Parse LRC text into `(seconds, text)` lines, sorted by timestamp.
pub fn parse_lrc(lrc: &str) -> Vec<(f64, String)> {
    let mut out = Vec::new();
    for raw in lrc.lines() {
        let mut rest = raw.trim();
        let mut times = Vec::new();
        while rest.starts_with('[') {
            let Some(end) = rest.find(']') else { break };
            let tag = &rest[1..end];
            let Some(t) = parse_lrc_tag(tag) else {
                break;
            };
            times.push(t);
            rest = rest[end + 1..].trim_start();
        }
        for t in times {
            out.push((t, rest.to_string()));
        }
    }
    out.sort_by(|a, b| a.0.total_cmp(&b.0));
    out
}

fn enc(s: &str) -> String {
    let mut o = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            o.push(b as char);
        } else {
            o.push_str(&format!("%{:02X}", b));
        }
    }
    o
}

fn has_synced(r: &Rec) -> bool {
    r.synced.as_deref().map_or(false, |s| !s.trim().is_empty())
}

fn has_word_sync_rec(r: &Rec) -> bool {
    (r.has_word_sync.unwrap_or(false)
        && r.lyricsfile.as_deref().map_or(false, |s| !s.trim().is_empty()))
        || r.synced
            .as_deref()
            .map_or(false, |s| s.contains('<') && s.contains('>'))
}

fn has_any(r: &Rec) -> bool {
    has_synced(r) || r.plain.as_deref().map_or(false, |s| !s.trim().is_empty())
}

fn fmt_lrc_ms(ms: u64) -> String {
    let mins = ms / 60_000;
    let rem = ms % 60_000;
    let secs = rem / 1000;
    let millis = rem % 1000;
    format!("{:02}:{:02}.{:03}", mins, secs, millis)
}

fn parse_yaml_scalar(raw: &str) -> String {
    let s = raw.trim();
    if s.len() >= 2 && s.starts_with('\'') && s.ends_with('\'') {
        return s[1..s.len() - 1].replace("''", "'");
    }
    if s.len() >= 2 && s.starts_with('"') && s.ends_with('"') {
        return s[1..s.len() - 1]
            .replace("\\\"", "\"")
            .replace("\\\\", "\\");
    }
    s.to_string()
}

/// Converts LRCLIB `lyricsfile` YAML into Enhanced LRC (`[MM:SS.mmm]<MM:SS.mmm>word ...<END_MM:SS.mmm>`).
pub fn parse_lyricsfile_to_elrc(yaml: &str) -> Option<String> {
    struct WordEntry {
        text: String,
        start_ms: Option<u64>,
        end_ms: Option<u64>,
    }
    struct LineEntry {
        text: String,
        start_ms: Option<u64>,
        end_ms: Option<u64>,
        words: Vec<WordEntry>,
    }

    let mut in_lines = false;
    let mut lines_indent = 0usize;
    let mut line_item_indent: Option<usize> = None;
    let mut in_words = false;
    let mut cur_line: Option<LineEntry> = None;
    let mut cur_word: Option<WordEntry> = None;
    let mut parsed_lines: Vec<LineEntry> = Vec::new();

    let flush_word = |cl: &mut Option<LineEntry>, cw: &mut Option<WordEntry>| {
        if let (Some(line), Some(w)) = (cl.as_mut(), cw.take()) {
            line.words.push(w);
        }
    };
    let flush_line = |out: &mut Vec<LineEntry>, cl: &mut Option<LineEntry>, cw: &mut Option<WordEntry>| {
        flush_word(cl, cw);
        if let Some(line) = cl.take() {
            out.push(line);
        }
    };

    for raw in yaml.lines() {
        let no_cr = raw.trim_end_matches('\r');
        let trimmed = no_cr.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let indent = no_cr.len() - no_cr.trim_start().len();

        if !in_lines {
            if trimmed == "lines:" || trimmed.starts_with("lines:") {
                in_lines = true;
                lines_indent = indent;
            }
            continue;
        }

        if indent <= lines_indent && !trimmed.starts_with('-') {
            break;
        }

        if let Some(after_dash) = trimmed.strip_prefix('-') {
            let after_dash = after_dash.trim_start();
            let is_new_line_item = !in_words
                || line_item_indent.map_or(false, |li| indent <= li);
            if is_new_line_item {
                if line_item_indent.is_none() {
                    line_item_indent = Some(indent);
                }
                flush_line(&mut parsed_lines, &mut cur_line, &mut cur_word);
                in_words = false;
                let text = after_dash
                    .strip_prefix("text:")
                    .map(parse_yaml_scalar)
                    .unwrap_or_default();
                cur_line = Some(LineEntry {
                    text,
                    start_ms: None,
                    end_ms: None,
                    words: Vec::new(),
                });
            } else {
                flush_word(&mut cur_line, &mut cur_word);
                let text = after_dash
                    .strip_prefix("text:")
                    .map(parse_yaml_scalar)
                    .unwrap_or_default();
                cur_word = Some(WordEntry {
                    text,
                    start_ms: None,
                    end_ms: None,
                });
            }
            continue;
        }

        if let Some((k, v)) = trimmed.split_once(':') {
            let k = k.trim();
            let v_trimmed = v.trim();
            if in_words {
                if let Some(w) = cur_word.as_mut() {
                    match k {
                        "text" => w.text = parse_yaml_scalar(v),
                        "start_ms" => w.start_ms = v_trimmed.parse::<u64>().ok(),
                        "end_ms" => w.end_ms = v_trimmed.parse::<u64>().ok(),
                        _ => {}
                    }
                    continue;
                }
            }
            if let Some(line) = cur_line.as_mut() {
                match k {
                    "text" => line.text = parse_yaml_scalar(v),
                    "start_ms" => line.start_ms = v_trimmed.parse::<u64>().ok(),
                    "end_ms" => line.end_ms = v_trimmed.parse::<u64>().ok(),
                    "words" => in_words = true,
                    _ => {}
                }
            }
        }
    }
    flush_line(&mut parsed_lines, &mut cur_line, &mut cur_word);

    let mut out = Vec::new();
    let mut has_any_word_tag = false;
    for line in parsed_lines {
        let mut timed_words: Vec<(u64, Option<u64>, String)> = Vec::new();
        for w in line.words {
            if let Some(ws) = w.start_ms {
                if !w.text.trim().is_empty() {
                    timed_words.push((ws, w.end_ms, w.text));
                }
            }
        }
        let Some(line_start) = line.start_ms.or_else(|| timed_words.first().map(|w| w.0)) else {
            continue;
        };
        if !timed_words.is_empty() {
            has_any_word_tag = true;
            let mut s = format!("[{}]", fmt_lrc_ms(line_start));
            let mut last_ws = line_start;
            let mut last_end = None;
            let total_w = timed_words.len();
            for (idx, (ws, we, wtxt)) in timed_words.into_iter().enumerate() {
                last_ws = ws;
                last_end = we;
                s.push('<');
                s.push_str(&fmt_lrc_ms(ws));
                s.push('>');
                if idx + 1 < total_w {
                    s.push_str(&wtxt);
                    if !wtxt.ends_with(char::is_whitespace) {
                        s.push(' ');
                    }
                } else {
                    s.push_str(wtxt.trim_end());
                }
            }
            if let Some(end_ms) = line.end_ms.or(last_end) {
                if end_ms > last_ws {
                    s.push('<');
                    s.push_str(&fmt_lrc_ms(end_ms));
                    s.push('>');
                }
            }
            out.push(s);
        } else if !line.text.trim().is_empty() {
            out.push(format!("[{}]{}", fmt_lrc_ms(line_start), line.text.trim()));
        }
    }

    if out.is_empty() || !has_any_word_tag {
        None
    } else {
        Some(out.join("\n"))
    }
}

fn xml_unescape(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
}

fn extract_xml_attr(attrs: &str, key: &str) -> Option<String> {
    let needle = format!("{}=", key);
    let mut pos = 0usize;
    while let Some(idx) = attrs[pos..].find(&needle) {
        let abs = pos + idx;
        if abs > 0 {
            let prev = attrs.as_bytes()[abs - 1];
            if prev.is_ascii_alphanumeric() || prev == b'_' || prev == b':' {
                pos = abs + needle.len();
                continue;
            }
        }
        let rest = attrs[abs + needle.len()..].trim_start();
        let quote = rest.chars().next()?;
        if quote != '"' && quote != '\'' {
            return None;
        }
        let val_start = 1;
        let val_end = rest[val_start..].find(quote)? + val_start;
        return Some(xml_unescape(&rest[val_start..val_end]));
    }
    None
}

fn parse_ttml_time(raw: &str) -> Option<u64> {
    let t = raw.trim().trim_end_matches('s').trim();
    if t.is_empty() {
        return None;
    }
    let parts: Vec<&str> = t.split(':').collect();
    let total_secs = match parts.as_slice() {
        [sec] => sec.parse::<f64>().ok()?,
        [m, sec] => m.parse::<f64>().ok()? * 60.0 + sec.parse::<f64>().ok()?,
        [h, m, sec] => {
            h.parse::<f64>().ok()? * 3600.0 + m.parse::<f64>().ok()? * 60.0 + sec.parse::<f64>().ok()?
        }
        _ => return None,
    };
    if !total_secs.is_finite() || total_secs < 0.0 {
        return None;
    }
    Some((total_secs * 1000.0).round() as u64)
}

fn strip_inner_xml_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for ch in s.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    xml_unescape(&out)
}

/// Converts Apple Music / BetterLyrics TTML into Enhanced LRC (`[MM:SS.mmm]<MM:SS.mmm>word ...<END_MM:SS.mmm>`).
pub fn parse_ttml_to_elrc(ttml: &str) -> Option<String> {
    let mut out = Vec::new();
    let mut has_word_spans = false;
    let mut cursor = 0usize;

    while let Some(rel_p) = ttml[cursor..].find("<p") {
        let p_start = cursor + rel_p;
        let next_ch = ttml.as_bytes().get(p_start + 2).copied().unwrap_or(b' ');
        if next_ch != b' ' && next_ch != b'>' && next_ch != b'\n' && next_ch != b'\r' && next_ch != b'\t' {
            cursor = p_start + 2;
            continue;
        }
        let Some(rel_gt) = ttml[p_start..].find('>') else {
            break;
        };
        let open_end = p_start + rel_gt;
        let attrs = &ttml[p_start + 2..open_end];
        let Some(rel_close) = ttml[open_end + 1..].find("</p>") else {
            cursor = open_end + 1;
            continue;
        };
        let inner = &ttml[open_end + 1..open_end + 1 + rel_close];
        cursor = open_end + 1 + rel_close + 4;

        let p_begin = extract_xml_attr(attrs, "begin").and_then(|s| parse_ttml_time(&s));
        let p_end = extract_xml_attr(attrs, "end").and_then(|s| parse_ttml_time(&s));

        let mut spans: Vec<(u64, Option<u64>, String, bool)> = Vec::new();
        let mut sc = 0usize;
        while let Some(rel_sp) = inner[sc..].find("<span") {
            let sp_start = sc + rel_sp;
            let between = &inner[sc..sp_start];
            let has_leading_space = between.chars().any(char::is_whitespace);
            if has_leading_space {
                if let Some(prev) = spans.last_mut() {
                    prev.3 = true;
                }
            }
            let Some(rel_sp_gt) = inner[sp_start..].find('>') else {
                break;
            };
            let sp_open_end = sp_start + rel_sp_gt;
            let sp_attrs = &inner[sp_start + 5..sp_open_end];
            let Some(rel_sp_close) = inner[sp_open_end + 1..].find("</span>") else {
                break;
            };
            let sp_inner = &inner[sp_open_end + 1..sp_open_end + 1 + rel_sp_close];
            sc = sp_open_end + 1 + rel_sp_close + 7;

            if sp_attrs.contains("x-bg") {
                continue;
            }
            let Some(s_begin) = extract_xml_attr(sp_attrs, "begin").and_then(|s| parse_ttml_time(&s)) else {
                continue;
            };
            let s_end = extract_xml_attr(sp_attrs, "end").and_then(|s| parse_ttml_time(&s));
            let text = strip_inner_xml_tags(sp_inner);
            let trimmed = text.trim();
            if trimmed.is_empty() {
                if let Some(prev) = spans.last_mut() {
                    prev.3 = true;
                }
                continue;
            }
            let tail_space = text.chars().last().map_or(false, char::is_whitespace);
            spans.push((s_begin, s_end, text.trim_start().to_string(), tail_space));
        }

        if let Some(between_tail) = inner.get(sc..) {
            if between_tail.chars().any(char::is_whitespace) {
                if let Some(prev) = spans.last_mut() {
                    prev.3 = true;
                }
            }
        }

        if spans.len() >= 2 {
            has_word_spans = true;
            let line_start = p_begin.unwrap_or(spans[0].0);
            let mut line_str = format!("[{}]", fmt_lrc_ms(line_start));
            let mut last_start = line_start;
            let mut last_end = None;
            let total_s = spans.len();
            for (idx, (sb, se, txt, has_space)) in spans.into_iter().enumerate() {
                last_start = sb;
                last_end = se;
                line_str.push('<');
                line_str.push_str(&fmt_lrc_ms(sb));
                line_str.push('>');
                let core = txt.trim_end();
                line_str.push_str(core);
                if idx + 1 < total_s && (has_space || txt.ends_with(char::is_whitespace)) {
                    line_str.push(' ');
                } else if idx + 1 < total_s && !core.ends_with('-') {
                    line_str.push(' ');
                }
            }
            if let Some(end_ms) = p_end.or(last_end) {
                if end_ms > last_start {
                    line_str.push('<');
                    line_str.push_str(&fmt_lrc_ms(end_ms));
                    line_str.push('>');
                }
            }
            out.push(line_str);
        } else if let Some(b) = p_begin {
            let plain = strip_inner_xml_tags(inner);
            let trimmed = plain.trim();
            if !trimmed.is_empty() {
                let mut line_str = format!("[{}]{}", fmt_lrc_ms(b), trimmed);
                if let Some(end_ms) = p_end {
                    if end_ms > b {
                        line_str.push('<');
                        line_str.push_str(&fmt_lrc_ms(end_ms));
                        line_str.push('>');
                    }
                }
                out.push(line_str);
            }
        }
    }

    if out.is_empty() || !has_word_spans {
        None
    } else {
        Some(out.join("\n"))
    }
}

#[derive(Deserialize)]
struct BoiduResp {
    #[serde(default)]
    ttml: Option<String>,
}

fn fetch_boidu_ttml(agent: &ureq::Agent, artist: &str, title: &str) -> Option<String> {
    let a = artist.trim();
    let t = title.trim();
    if a.is_empty() || t.is_empty() {
        return None;
    }
    let url = format!(
        "https://lyrics-api.boidu.dev/getLyrics?a={}&s={}",
        enc(a),
        enc(t)
    );
    let resp = agent
        .get(&url)
        .set("User-Agent", USER_AGENT)
        .timeout(Duration::from_secs(6))
        .call()
        .ok()?;
    if resp.status() != 200 {
        return None;
    }
    let body: BoiduResp = resp.into_json().ok()?;
    let ttml = body.ttml?;
    parse_ttml_to_elrc(&ttml)
}

fn lrclib_agent() -> ureq::Agent {
    let direct = || {
        ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(10))
            .build()
    };
    if crate::bypass::is_bypass_enabled() {
        if let Some(proxy_url) = crate::bypass::active_proxy_url() {
            if let Ok(proxy) = ureq::Proxy::new(&proxy_url) {
                return ureq::AgentBuilder::new()
                    .proxy(proxy)
                    .timeout(Duration::from_secs(10))
                    .build();
            }
        }
    }
    direct()
}

fn get_json<T: for<'a> Deserialize<'a>>(agent: &ureq::Agent, url: &str) -> Option<T> {
    agent
        .get(url)
        .set("User-Agent", USER_AGENT)
        .timeout(Duration::from_secs(10))
        .call()
        .ok()?
        .into_json()
        .ok()
}

pub trait LyricsProvider: Send + Sync {
    fn name(&self) -> &'static str;
    fn fetch(&self, artist: &str, title: &str, dur: f64) -> Rec;
}

pub struct LrclibProvider;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Script {
    Latin,
    Cyrillic,
    CjkKana,
    Hangul,
    Arabic,
}

fn dominant_script(text: &str) -> Option<Script> {
    let mut counts = [0usize; 5];
    for c in text.chars() {
        if c.is_ascii_alphabetic() || ('\u{00C0}'..='\u{024F}').contains(&c) {
            counts[0] += 1;
        } else if ('\u{0400}'..='\u{04FF}').contains(&c) {
            counts[1] += 1;
        } else if ('\u{3040}'..='\u{30FF}').contains(&c)
            || ('\u{4E00}'..='\u{9FFF}').contains(&c)
            || ('\u{3400}'..='\u{4DBF}').contains(&c)
        {
            counts[2] += 1;
        } else if ('\u{AC00}'..='\u{D7AF}').contains(&c) || ('\u{1100}'..='\u{11FF}').contains(&c)
        {
            counts[3] += 1;
        } else if ('\u{0600}'..='\u{06FF}').contains(&c) {
            counts[4] += 1;
        }
    }
    let scripts = [
        Script::Latin,
        Script::Cyrillic,
        Script::CjkKana,
        Script::Hangul,
        Script::Arabic,
    ];
    let mut best_idx = None;
    let mut best_cnt = 0usize;
    for (i, &cnt) in counts.iter().enumerate() {
        if cnt > best_cnt {
            best_cnt = cnt;
            best_idx = Some(i);
        }
    }
    best_idx.map(|i| scripts[i])
}

fn norm_tokens(s: &str) -> Vec<String> {
    s.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| !t.is_empty())
        .map(String::from)
        .collect()
}

fn token_overlap_ratio(a: &str, b: &str) -> f64 {
    let ta = norm_tokens(a);
    let tb = norm_tokens(b);
    if ta.is_empty() || tb.is_empty() {
        return 0.0;
    }
    let matches = ta.iter().filter(|t| tb.contains(t)).count();
    (matches as f64) / (ta.len().max(tb.len()) as f64)
}

fn strip_matching_delims(s: &str, pred: impl Fn(&str) -> bool) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0usize;
    while i < s.len() {
        let b = s.as_bytes()[i];
        if b == b'(' || b == b'[' {
            let close = if b == b'(' { ')' } else { ']' };
            if let Some(rel) = s[i + 1..].find(close) {
                let inner = &s[i + 1..i + 1 + rel];
                if pred(inner) {
                    i += 1 + rel + 1;
                    continue;
                }
            }
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

pub fn clean_query_title(title: &str) -> String {
    let tag_prefixes = [
        "ft.", "ft ", "feat.", "feat ", "featuring", "with ", "при уч.", "при уч ",
        "prod.", "prod ", "official", "lyric", "audio", "video", "visualizer",
        "visualiser", "remaster", "free download", "out now", "explicit", "clean",
        "sped up", "slowed", "reverb",
    ];
    let tag_keywords = [
        "official", "lyric", "audio", "video", "visualizer", "visualiser",
        "remaster", "free download", "out now", "prod.",
    ];
    let stripped = strip_matching_delims(title, |inner| {
        let low = inner.trim().to_lowercase();
        tag_prefixes.iter().any(|p| low.starts_with(p))
            || tag_keywords.iter().any(|k| low.contains(k))
    });
    let mut base = stripped.as_str();
    let lower = stripped.to_lowercase();
    for marker in [" feat.", " feat ", " ft.", " ft ", " featuring ", " при уч.", " при уч "] {
        if let Some(idx) = lower.find(marker) {
            base = &stripped[..idx];
            break;
        }
    }
    base.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn strip_all_brackets(s: &str) -> String {
    strip_matching_delims(s, |_| true)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn strip_lrc_timestamps_for_stub(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0usize;
    while i < s.len() {
        let ch = s[i..].chars().next().unwrap();
        if ch == '[' || ch == '<' {
            let close = if ch == '[' { ']' } else { '>' };
            if let Some(rel) = s[i + 1..].find(close) {
                let inner = &s[i + 1..i + 1 + rel];
                if !inner.is_empty()
                    && inner.contains(':')
                    && inner.chars().all(|c| c.is_ascii_digit() || c == ':' || c == '.')
                {
                    i += 1 + rel + 1;
                    continue;
                }
            }
        }
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

pub fn is_yandex_paywall_stub(text: &str) -> bool {
    let clean = strip_lrc_timestamps_for_stub(text);
    let trimmed = clean.trim();
    if trimmed.is_empty() {
        return true;
    }
    let non_empty_lines = trimmed.lines().filter(|l| !l.trim().is_empty()).count();
    if non_empty_lines <= 3 && trimmed.chars().count() <= 260 {
        let low = trimmed.to_lowercase();
        let phrases = [
            "подключите подписку на плюс",
            "подписку на плюс",
            "чтобы видеть тексты песен",
            "оформите подписку",
            "subscribe to yandex plus",
            "yandex plus subscription",
        ];
        if phrases.iter().any(|p| low.contains(p)) {
            return true;
        }
    }
    false
}

fn strip_duplicate_artist_prefix<'a>(artist: &str, title: &'a str) -> &'a str {
    let a = artist.trim();
    let t = title.trim();
    if a.is_empty() || t.is_empty() {
        return t;
    }
    for sep in [" - ", " – ", " — "] {
        if let Some((prefix, rest)) = t.split_once(sep) {
            if prefix.trim().to_lowercase() == a.to_lowercase() && !rest.trim().is_empty() {
                return rest.trim();
            }
        }
    }
    t
}

const TRANSLATION_MARKERS: [&str; 15] = [
    "translation",
    "translated",
    "перевод",
    "traduction",
    "traducción",
    "tradução",
    "übersetzung",
    "romaji",
    "romanized",
    "english ver",
    "spanish ver",
    "russian ver",
    "sub español",
    "eng sub",
    "rus sub",
];

impl LrclibProvider {
    fn score_rec(r: &Rec, artist: &str, title: &str, dur: f64, idx: usize) -> f64 {
        let mut score = if has_synced(r) { 1000.0 } else { 100.0 };
        let mut dur_ok = true;
        if dur > 0.0 {
            if let Some(rd) = r.duration {
                if rd.is_finite() && rd > 0.0 {
                    let diff = (rd - dur).abs();
                    score -= diff.min(300.0);
                    dur_ok = diff <= 6.0;
                }
            }
        }

        let mut artist_ok = true;
        let req_artist = artist.trim();
        if !req_artist.is_empty() {
            if let Some(ra) = r.artist_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                let ra_low = ra.to_lowercase();
                let req_low = req_artist.to_lowercase();
                if ra_low == req_low {
                    score += 40.0;
                } else {
                    let ratio = token_overlap_ratio(req_artist, ra);
                    if ratio > 0.0 || ra_low.contains(&req_low) || req_low.contains(&ra_low) {
                        score += 25.0 * ratio.max(0.4);
                    } else {
                        score -= 120.0;
                        artist_ok = false;
                    }
                }
            }
        }

        let mut title_ok = true;
        let req_title = title.trim();
        if !req_title.is_empty() {
            if let Some(rt) = r.track_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                let rt_low = rt.to_lowercase();
                let req_low = req_title.to_lowercase();
                if rt_low == req_low {
                    score += 35.0;
                } else {
                    let ratio = token_overlap_ratio(req_title, rt);
                    if ratio > 0.0 || rt_low.contains(&req_low) || req_low.contains(&rt_low) {
                        score += 20.0 * ratio.max(0.4);
                    } else {
                        score -= 80.0;
                        title_ok = false;
                    }
                }
            }
        }

        let title_low = req_title.to_lowercase();
        let meta_sample = format!(
            "{} {} {}",
            r.track_name.as_deref().unwrap_or(""),
            r.album_name.as_deref().unwrap_or(""),
            r.artist_name.as_deref().unwrap_or("")
        )
        .to_lowercase();
        let lyr_raw = r
            .synced
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or(r.plain.as_deref())
            .unwrap_or("");
        let lyr_head: String = lyr_raw.lines().take(6).collect::<Vec<_>>().join(" ").to_lowercase();

        let mut has_translation_marker = false;
        for marker in TRANSLATION_MARKERS {
            if !title_low.contains(marker)
                && (meta_sample.contains(marker) || lyr_head.contains(marker))
            {
                score -= 220.0;
                has_translation_marker = true;
                break;
            }
        }

        let mut is_dual_lang = false;
        if let Some(synced) = r.synced.as_deref().filter(|s| !s.trim().is_empty()) {
            let parsed = parse_lrc(synced);
            if parsed.len() >= 4 {
                let mut dup_count = 0usize;
                for i in 1..parsed.len() {
                    if (parsed[i].0 - parsed[i - 1].0).abs() < 0.05 {
                        dup_count += 1;
                    }
                }
                if (dup_count as f64) / (parsed.len() as f64) > 0.35 {
                    score -= 120.0;
                    is_dual_lang = true;
                }
            }
        }

        let req_meta = format!("{} {}", req_artist, req_title);
        let lyr_clean: String = if let Some(synced) = r.synced.as_deref().filter(|s| !s.trim().is_empty()) {
            parse_lrc(synced)
                .into_iter()
                .map(|(_, s)| s)
                .collect::<Vec<_>>()
                .join(" ")
        } else {
            lyr_raw.to_string()
        };
        if let (Some(req_script), Some(lyr_script)) =
            (dominant_script(&req_meta), dominant_script(&lyr_clean))
        {
            if req_script == lyr_script {
                score += 80.0;
            } else {
                score -= if req_script == Script::Latin {
                    35.0
                } else {
                    95.0
                };
            }
        }

        if has_word_sync_rec(r)
            && artist_ok
            && title_ok
            && dur_ok
            && !has_translation_marker
            && !is_dual_lang
        {
            score += 35.0;
        }

        score -= (idx as f64) * 0.5;
        score
    }

    fn pick_best(list: Vec<Rec>, artist: &str, title: &str, dur: f64) -> Rec {
        let mut best: Option<(f64, Rec)> = None;
        for (idx, r) in list.into_iter().enumerate() {
            if !has_any(&r) {
                continue;
            }
            let score = Self::score_rec(&r, artist, title, dur, idx);
            if best.as_ref().map_or(true, |(bs, _)| score > *bs) {
                best = Some((score, r));
            }
        }
        best.map(|(_, r)| r).unwrap_or_default()
    }

    fn query(&self, agent: &ureq::Agent, artist: &str, title: &str, dur: f64) -> Rec {
        let clean_title = strip_duplicate_artist_prefix(artist, title);
        if !artist.trim().is_empty() && !clean_title.is_empty() {
            let mut url = format!(
                "https://lrclib.net/api/get?artist_name={}&track_name={}",
                enc(artist),
                enc(clean_title)
            );
            if dur > 0.0 {
                url.push_str(&format!("&duration={}", dur.round() as i64));
            }
            if let Some(r) = get_json::<Rec>(agent, &url) {
                if has_any(&r) {
                    let r_score = Self::score_rec(&r, artist, clean_title, dur, 0);
                    if has_word_sync_rec(&r) && r_score >= 1020.0 {
                        return r;
                    }
                    let search_url = format!(
                        "https://lrclib.net/api/search?track_name={}&artist_name={}",
                        enc(clean_title),
                        enc(artist)
                    );
                    if let Some(mut list) = get_json::<Vec<Rec>>(agent, &search_url) {
                        list.push(r.clone());
                        let searched = Self::pick_best(list, artist, clean_title, dur);
                        if has_any(&searched) {
                            return searched;
                        }
                    }
                    return r;
                }
            }

            let url = format!(
                "https://lrclib.net/api/search?track_name={}&artist_name={}",
                enc(clean_title),
                enc(artist)
            );
            if let Some(list) = get_json::<Vec<Rec>>(agent, &url) {
                let picked = Self::pick_best(list, artist, clean_title, dur);
                if has_any(&picked) {
                    return picked;
                }
            }
        }

        let q = format!("{} {}", artist, clean_title).trim().to_string();
        if q.is_empty() {
            return Rec::default();
        }
        let url = format!("https://lrclib.net/api/search?q={}", enc(&q));
        let list: Vec<Rec> = get_json(agent, &url).unwrap_or_default();
        Self::pick_best(list, artist, clean_title, dur)
    }
}

impl LyricsProvider for LrclibProvider {
    fn name(&self) -> &'static str {
        "LRCLIB"
    }

    fn fetch(&self, artist: &str, title: &str, dur: f64) -> Rec {
        let agent = lrclib_agent();
        let clean_title = clean_query_title(strip_duplicate_artist_prefix(artist, title));
        let primary = self.query(&agent, artist, &clean_title, dur);
        if has_synced(&primary) {
            return primary;
        }
        let bare = strip_all_brackets(&clean_title);
        if !bare.is_empty() && bare != clean_title {
            let no_br = self.query(&agent, artist, &bare, dur);
            if has_synced(&no_br) || (!has_any(&primary) && has_any(&no_br)) {
                return no_br;
            }
        }
        if let Some((split_artist, split_title)) = split_artist_title(&clean_title) {
            let split = self.query(&agent, split_artist, split_title, dur);
            if has_synced(&split) || (!has_any(&primary) && has_any(&split)) {
                return split;
            }
        }
        primary
    }
}

pub struct YandexProvider;

const YANDEX_SIGN_KEY: &[u8] = b"p93jhgh689SBReK6ghtw62";

pub fn yandex_sign(track_id: &str, ts: u64) -> String {
    use base64::Engine;
    use hmac::{Hmac, Mac};
    let mut mac = Hmac::<sha2::Sha256>::new_from_slice(YANDEX_SIGN_KEY)
        .expect("HMAC key length is valid");
    mac.update(format!("{}{}", track_id, ts).as_bytes());
    base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes())
}

fn resolve_yandex_token() -> (Option<String>, bool) {
    if let Ok(env_tok) = std::env::var("YANDEX_MUSIC_TOKEN") {
        let trimmed = env_tok.trim();
        if !trimmed.is_empty() {
            return (Some(trimmed.to_string()), true);
        }
    }
    let cfg_tok = AppSettings::load().yandex_music_token;
    let trimmed = cfg_tok.trim();
    if !trimmed.is_empty() {
        return (Some(trimmed.to_string()), false);
    }
    (None, false)
}

fn yandex_get_json(url: &str, token: &str) -> Option<serde_json::Value> {
    ureq::get(url)
        .set("User-Agent", USER_AGENT)
        .set("Authorization", &format!("OAuth {}", token))
        .set("X-Yandex-Music-Client", "YandexMusicAndroid/24023231")
        .timeout(Duration::from_secs(10))
        .call()
        .ok()?
        .into_json()
        .ok()
}

fn pick_yandex_track_id(results: &[serde_json::Value], dur: f64) -> Option<String> {
    let mut best: Option<(f64, String)> = None;
    for (idx, item) in results.iter().enumerate() {
        let id = item["id"]
            .as_i64()
            .map(|i| i.to_string())
            .or_else(|| item["id"].as_str().map(String::from));
        let Some(id) = id else { continue };

        let has_sync = item["lyricsInfo"]["hasAvailableSyncLyrics"]
            .as_bool()
            .unwrap_or(false);
        let has_text = item["lyricsInfo"]["hasAvailableTextLyrics"]
            .as_bool()
            .unwrap_or(false);

        let mut score = if has_sync {
            1000.0
        } else if has_text {
            200.0
        } else {
            0.0
        };

        if dur > 0.0 {
            if let Some(ms) = item["durationMs"].as_f64() {
                if ms.is_finite() && ms > 0.0 {
                    score -= (ms / 1000.0 - dur).abs().min(300.0);
                }
            }
        }
        score -= (idx as f64) * 0.5;

        if best.as_ref().map_or(true, |(bs, _)| score > *bs) {
            best = Some((score, id));
        }
    }
    best.map(|(_, id)| id)
}

impl LyricsProvider for YandexProvider {
    fn name(&self) -> &'static str {
        "Yandex Music"
    }

    fn fetch(&self, artist: &str, title: &str, dur: f64) -> Rec {
        let (Some(token), _) = resolve_yandex_token() else {
            return Rec::default();
        };
        let clean_title = clean_query_title(strip_duplicate_artist_prefix(artist, title));
        let q = format!("{} {}", artist, clean_title).trim().to_string();
        if q.is_empty() {
            return Rec::default();
        }

        let search_url = format!(
            "https://api.music.yandex.net/search?text={}&type=track&page=0",
            enc(&q)
        );
        let Some(search_json) = yandex_get_json(&search_url, &token) else {
            return Rec::default();
        };
        let Some(results) = search_json["result"]["tracks"]["results"].as_array() else {
            return Rec::default();
        };
        let Some(id) = pick_yandex_track_id(results, dur) else {
            return Rec::default();
        };

        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let sign = yandex_sign(&id, ts);

        let lrc_url = format!(
            "https://api.music.yandex.net/tracks/{}/lyrics?format=LRC&timeStamp={}&sign={}",
            id,
            ts,
            enc(&sign)
        );
        if let Some(v) = yandex_get_json(&lrc_url, &token) {
            if let Some(dl) = v["result"]["downloadUrl"].as_str() {
                if let Ok(r) = ureq::get(dl)
                    .set("User-Agent", USER_AGENT)
                    .timeout(Duration::from_secs(10))
                    .call()
                {
                    let text = r.into_string().unwrap_or_default();
                    if !is_yandex_paywall_stub(&text) {
                        if !parse_lrc(&text).is_empty() {
                            return Rec {
                                synced: Some(text),
                                ..Rec::default()
                            };
                        }
                        return Rec {
                            plain: Some(text),
                            ..Rec::default()
                        };
                    }
                }
            }
        }

        let text_url = format!(
            "https://api.music.yandex.net/tracks/{}/lyrics?format=TEXT&timeStamp={}&sign={}",
            id,
            ts,
            enc(&sign)
        );
        if let Some(v) = yandex_get_json(&text_url, &token) {
            if let Some(dl) = v["result"]["downloadUrl"].as_str() {
                if let Ok(r) = ureq::get(dl)
                    .set("User-Agent", USER_AGENT)
                    .timeout(Duration::from_secs(10))
                    .call()
                {
                    let text = r.into_string().unwrap_or_default();
                    if !is_yandex_paywall_stub(&text) {
                        return Rec {
                            plain: Some(text),
                            ..Rec::default()
                        };
                    }
                }
            }
        }

        let supp_url = format!("https://api.music.yandex.net/tracks/{}/supplement", id);
        if let Some(v) = yandex_get_json(&supp_url, &token) {
            if let Some(full) = v["result"]["lyrics"]["fullLyrics"].as_str() {
                if !is_yandex_paywall_stub(full) {
                    return Rec {
                        plain: Some(full.to_string()),
                        ..Rec::default()
                    };
                }
            }
        }

        Rec::default()
    }
}

fn split_artist_title(title: &str) -> Option<(&str, &str)> {
    let (a, t) = title.split_once(" - ")?;
    let a = a.trim();
    let t = t.trim();
    if a.is_empty() || t.is_empty() {
        None
    } else {
        Some((a, t))
    }
}

fn strip_inline_word_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for ch in s.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out
}

fn lyrics_token_match_ratio(a: &str, b: &str) -> f64 {
    let ta: Vec<String> = norm_tokens(a).into_iter().take(80).collect();
    let tb: Vec<String> = norm_tokens(b).into_iter().take(80).collect();
    if ta.is_empty() || tb.is_empty() {
        return 0.0;
    }
    let hits = ta.iter().filter(|t| tb.contains(t)).count();
    (hits as f64) / (ta.len().min(tb.len()) as f64)
}

fn ttml_duration_ok(ttml_elrc: &str, dur: f64) -> bool {
    let parsed = parse_lrc(ttml_elrc);
    if parsed.len() < 3 {
        return false;
    }
    if dur > 0.0 {
        let last_t = parsed.last().map(|x| x.0).unwrap_or(0.0);
        if last_t > dur + 12.0 || (dur >= 45.0 && last_t < dur * 0.45) {
            return false;
        }
    }
    true
}

fn upgrade_word_sync(
    mut r: Rec,
    source: &'static str,
    artist: &str,
    title: &str,
    dur: f64,
) -> (Rec, &'static str) {
    if r.has_word_sync.unwrap_or(false) {
        if let Some(elrc) = r.lyricsfile.as_deref().and_then(parse_lyricsfile_to_elrc) {
            r.synced = Some(elrc);
            return (
                r,
                if source == "LRCLIB" {
                    "LRCLIB WordSync"
                } else {
                    source
                },
            );
        }
    }
    if has_word_sync_rec(&r) {
        return (
            r,
            if source == "LRCLIB" {
                "LRCLIB WordSync"
            } else {
                source
            },
        );
    }
    if source == "LRCLIB" {
        let clean_title = clean_query_title(strip_duplicate_artist_prefix(artist, title));
        if let Some(ttml_elrc) = fetch_boidu_ttml(&lrclib_agent(), artist, &clean_title) {
            let req_meta = format!("{} {}", artist, clean_title);
            let ttml_clean: String = parse_lrc(&ttml_elrc)
                .into_iter()
                .take(12)
                .map(|(_, s)| strip_inline_word_tags(&s))
                .collect::<Vec<_>>()
                .join(" ");
            let script_ok = match (dominant_script(&req_meta), dominant_script(&ttml_clean)) {
                (Some(a), Some(b)) => a == b,
                _ => true,
            };
            let existing_clean: String = r
                .synced
                .as_deref()
                .map(|s| {
                    parse_lrc(s)
                        .into_iter()
                        .take(12)
                        .map(|(_, line)| strip_inline_word_tags(&line))
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .unwrap_or_default();
            let content_ok = existing_clean.trim().is_empty()
                || lyrics_token_match_ratio(&existing_clean, &ttml_clean) >= 0.25;
            if script_ok && ttml_duration_ok(&ttml_elrc, dur) && content_ok {
                r.synced = Some(ttml_elrc);
                return (r, "Apple TTML");
            }
        }
    }
    (r, source)
}

fn fetch_with_providers(
    artist: &str,
    title: &str,
    dur: f64,
    preferred: &str,
) -> (Rec, &'static str) {
    let lrclib = LrclibProvider;
    let yandex = YandexProvider;
    let (primary, fallback): (&dyn LyricsProvider, &dyn LyricsProvider) =
        if preferred.eq_ignore_ascii_case("yandex") {
            (&yandex, &lrclib)
        } else {
            (&lrclib, &yandex)
        };

    let p_rec = primary.fetch(artist, title, dur);
    if has_synced(&p_rec) {
        return upgrade_word_sync(p_rec, primary.name(), artist, title, dur);
    }

    let f_rec = fallback.fetch(artist, title, dur);
    if has_synced(&f_rec) {
        return upgrade_word_sync(f_rec, fallback.name(), artist, title, dur);
    }

    let clean_title = clean_query_title(strip_duplicate_artist_prefix(artist, title));
    if let Some(ttml_elrc) = fetch_boidu_ttml(&lrclib_agent(), artist, &clean_title) {
        let req_meta = format!("{} {}", artist, clean_title);
        let ttml_clean: String = parse_lrc(&ttml_elrc)
            .into_iter()
            .take(12)
            .map(|(_, s)| strip_inline_word_tags(&s))
            .collect::<Vec<_>>()
            .join(" ");
        let script_ok = match (dominant_script(&req_meta), dominant_script(&ttml_clean)) {
            (Some(a), Some(b)) => a == b,
            _ => true,
        };
        if script_ok && ttml_duration_ok(&ttml_elrc, dur) {
            return (
                Rec {
                    synced: Some(ttml_elrc),
                    plain: p_rec.plain.or(f_rec.plain),
                    ..Default::default()
                },
                "Apple TTML",
            );
        }
    }

    if has_any(&p_rec) {
        return (p_rec, primary.name());
    }
    if has_any(&f_rec) {
        return (f_rec, fallback.name());
    }

    (Rec::default(), "")
}

fn settings_response() -> Option<String> {
    let s = AppSettings::load();
    let (tok, from_env) = resolve_yandex_token();
    serde_json::to_string(&SettingsResp {
        kind: "settings",
        lyrics_provider: s.lyrics_provider,
        has_yandex_token: tok.is_some(),
        yandex_token_from_env: from_env,
        prefer_hq_audio: s.prefer_hq_audio,
        custom_proxy: s.custom_proxy,
        proxy_scope: s.proxy_scope,
        auto_region_unlock: s.auto_region_unlock,
    })
    .ok()
}

#[derive(Deserialize, Default, Clone)]
pub struct ScUser {
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub avatar_url: Option<String>,
}

#[derive(Deserialize, Default, Clone)]
pub struct ScFormat {
    #[serde(default)]
    pub protocol: Option<String>,
}

#[derive(Deserialize, Default, Clone)]
pub struct ScTranscoding {
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub preset: Option<String>,
    #[serde(default)]
    pub snipped: Option<bool>,
    #[serde(default)]
    pub format: Option<ScFormat>,
}

#[derive(Deserialize, Default, Clone)]
pub struct ScMedia {
    #[serde(default)]
    pub transcodings: Vec<ScTranscoding>,
}

#[derive(Deserialize, Default, Clone)]
pub struct ScTrack {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub permalink_url: Option<String>,
    #[serde(default)]
    pub artwork_url: Option<String>,
    #[serde(default)]
    pub duration: Option<u64>,
    #[serde(default)]
    pub policy: Option<String>,
    #[serde(default)]
    pub snipped: Option<bool>,
    #[serde(default)]
    pub streamable: Option<bool>,
    #[serde(default)]
    pub user: Option<ScUser>,
    #[serde(default)]
    pub media: Option<ScMedia>,
}

#[derive(Deserialize, Default)]
struct ScSearchResp {
    #[serde(default)]
    collection: Vec<ScTrack>,
}

#[derive(Deserialize, Default)]
struct ScStreamResolveResp {
    #[serde(default)]
    url: Option<String>,
}

fn pick_unblocked_transcoding(track: &ScTrack) -> Option<(&str, bool)> {
    if let Some(policy) = track.policy.as_deref() {
        let up = policy.trim().to_ascii_uppercase();
        if up == "BLOCK" || up == "SNIP" {
            return None;
        }
    }
    if track.snipped.unwrap_or(false) || track.streamable == Some(false) {
        return None;
    }
    let media = track.media.as_ref()?;
    let playable: Vec<&ScTranscoding> = media
        .transcodings
        .iter()
        .filter(|t| {
            !t.snipped.unwrap_or(false)
                && t.url.as_deref().map_or(false, |u| !u.trim().is_empty())
        })
        .collect();
    if playable.is_empty() {
        return None;
    }
    if let Some(prog) = playable.iter().find(|t| {
        t.format
            .as_ref()
            .and_then(|f| f.protocol.as_deref())
            .map_or(false, |p| p.eq_ignore_ascii_case("progressive"))
    }) {
        return Some((prog.url.as_deref()?, true));
    }
    if let Some(mp3) = playable.iter().find(|t| {
        t.preset
            .as_deref()
            .map_or(false, |p| p.to_ascii_lowercase().contains("mp3"))
    }) {
        return Some((mp3.url.as_deref()?, false));
    }
    playable
        .first()
        .and_then(|t| t.url.as_deref().map(|u| (u, false)))
}

pub fn score_unblocked_mirror(
    track: &ScTrack,
    req_artist: &str,
    req_title: &str,
) -> Option<(f64, String, bool)> {
    let (tc_url, is_prog) = pick_unblocked_transcoding(track)?;
    let dur_ms = track.duration.unwrap_or(0);
    if dur_ms < 20_000 {
        return None;
    }

    let req_clean = clean_query_title(strip_duplicate_artist_prefix(req_artist, req_title));
    let cand_title_raw = track.title.as_deref().unwrap_or("").trim();
    let cand_clean = clean_query_title(cand_title_raw);
    let title_ratio = token_overlap_ratio(&req_clean, &cand_clean)
        .max(token_overlap_ratio(req_title, cand_title_raw));
    if !req_clean.is_empty()
        && title_ratio <= 0.0
        && !cand_clean
            .to_lowercase()
            .contains(&req_clean.to_lowercase())
    {
        return None;
    }

    let req_a = req_artist.trim();
    let cand_user = track
        .user
        .as_ref()
        .and_then(|u| u.username.as_deref())
        .unwrap_or("");
    let artist_match = if req_a.is_empty() {
        0.0
    } else {
        token_overlap_ratio(req_a, cand_user).max(token_overlap_ratio(req_a, cand_title_raw))
    };

    let mut score = title_ratio * 65.0 + artist_match * 30.0;
    if is_prog {
        score += 15.0;
    }

    let req_low = req_title.to_lowercase();
    let cand_low = cand_title_raw.to_lowercase();
    if dur_ms > 900_000
        && !req_low.contains("mix")
        && !req_low.contains("set")
        && !req_low.contains("live")
        && !req_low.contains("hour")
    {
        score -= 25.0;
    }

    for noise in [
        "nightcore",
        "8d",
        "bass boosted",
        "sped up",
        "slowed",
        "reverb",
        "karaoke",
        "instrumental",
        "acapella",
        "mashup",
    ] {
        if cand_low.contains(noise) && !req_low.contains(noise) {
            score -= 30.0;
        }
    }

    Some((score, tc_url.to_string(), is_prog))
}

pub fn pick_best_unblocked_mirror(
    tracks: &[ScTrack],
    req_artist: &str,
    req_title: &str,
) -> Option<(ScTrack, String)> {
    let has_tokens = !norm_tokens(req_title).is_empty();
    let mut best: Option<(f64, ScTrack, String)> = None;
    for tr in tracks {
        let Some((score, tc_url, _)) = score_unblocked_mirror(tr, req_artist, req_title) else {
            continue;
        };
        if has_tokens && score <= 15.0 {
            continue;
        }
        if best.as_ref().map_or(true, |(b_score, _, _)| score > *b_score) {
            best = Some((score, tr.clone(), tc_url));
        }
    }
    best.map(|(_, tr, tc_url)| (tr, tc_url))
}

fn resolve_sc_transcoding_url(agent: &ureq::Agent, tc_url: &str, client_id: &str) -> String {
    let sep = if tc_url.contains('?') { '&' } else { '?' };
    let resolve_url = format!("{}{}client_id={}", tc_url, sep, enc(client_id));
    if let Ok(resp) = agent
        .get(&resolve_url)
        .set("User-Agent", USER_AGENT)
        .set("Accept", "application/json")
        .timeout(Duration::from_secs(5))
        .call()
    {
        if let Ok(parsed) = resp.into_json::<ScStreamResolveResp>() {
            if let Some(url) = parsed.url.filter(|u| !u.trim().is_empty()) {
                return url;
            }
        }
    }
    tc_url.to_string()
}

fn extract_video_id_from_url(raw: &str) -> Option<String> {
    if let Some(pos) = raw.find("v=") {
        let rest = &raw[pos + 2..];
        let vid: String = rest
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        if !vid.is_empty() {
            return Some(vid);
        }
    }
    None
}

fn search_piped_or_invidious(
    agent: &ureq::Agent,
    id: u64,
    artist: &str,
    title: &str,
    clean_title: &str,
) -> Option<UnblockedTrackResp> {
    let a_trim = artist.trim();
    let base_q = if !a_trim.is_empty()
        && !clean_title.to_lowercase().contains(&a_trim.to_lowercase())
    {
        format!("{} {} audio", a_trim, clean_title)
    } else {
        format!("{} audio", clean_title)
    };
    let q_trim = base_q.trim();
    if q_trim.is_empty() {
        return None;
    }

    let req_low = title.to_lowercase();
    let noise_words = [
        "nightcore", "8d", "bass boosted", "sped up", "slowed", "reverb", "karaoke",
    ];
    let score_candidate = |cand_title: &str, cand_uploader: &str, dur_sec: u64| -> Option<f64> {
        if dur_sec > 0 && dur_sec < 20 {
            return None;
        }
        let tr = token_overlap_ratio(clean_title, cand_title).max(token_overlap_ratio(title, cand_title));
        if !clean_title.is_empty() && tr <= 0.0 && !cand_title.to_lowercase().contains(&clean_title.to_lowercase()) {
            return None;
        }
        let ar = if a_trim.is_empty() {
            0.0
        } else {
            token_overlap_ratio(a_trim, cand_uploader).max(token_overlap_ratio(a_trim, cand_title))
        };
        let mut s = tr * 65.0 + ar * 30.0;
        let cl = cand_title.to_lowercase();
        for n in noise_words {
            if cl.contains(n) && !req_low.contains(n) {
                s -= 30.0;
            }
        }
        if dur_sec > 900 && !req_low.contains("mix") && !req_low.contains("set") {
            s -= 25.0;
        }
        Some(s)
    };

    let piped_hosts = [
        "https://pipedapi.kavin.rocks",
        "https://api.piped.private.coffee",
        "https://pipedapi.adminforge.de",
    ];
    for base in piped_hosts {
        let search_url = format!("{}/search?q={}&filter=music_songs", base, enc(q_trim));
        let Ok(resp) = agent
            .get(&search_url)
            .set("User-Agent", USER_AGENT)
            .set("Accept", "application/json")
            .timeout(Duration::from_secs(4))
            .call()
        else {
            continue;
        };
        let Ok(val) = resp.into_json::<serde_json::Value>() else {
            continue;
        };
        let Some(items) = val.get("items").and_then(|v| v.as_array()) else {
            continue;
        };
        let mut best: Option<(f64, String, String, String, String, u64)> = None;
        for item in items.iter().take(10) {
            let url_str = item.get("url").and_then(|v| v.as_str()).unwrap_or("");
            let Some(vid) = extract_video_id_from_url(url_str) else {
                continue;
            };
            let ct = item.get("title").and_then(|v| v.as_str()).unwrap_or("");
            let cu = item.get("uploaderName").and_then(|v| v.as_str()).unwrap_or("");
            let dur = item.get("duration").and_then(|v| v.as_u64()).unwrap_or(0);
            let Some(sc) = score_candidate(ct, cu, dur) else {
                continue;
            };
            let art = item
                .get("thumbnail")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if best.as_ref().map_or(true, |(bs, ..)| sc > *bs) {
                best = Some((sc, vid, ct.to_string(), cu.to_string(), art, dur));
            }
        }
        let Some((_, vid, ct, cu, art, dur_s)) = best else {
            continue;
        };
        let stream_url = format!("{}/streams/{}", base, enc(&vid));
        let Ok(sresp) = agent
            .get(&stream_url)
            .set("User-Agent", USER_AGENT)
            .set("Accept", "application/json")
            .timeout(Duration::from_secs(4))
            .call()
        else {
            continue;
        };
        let Ok(sval) = sresp.into_json::<serde_json::Value>() else {
            continue;
        };
        let Some(streams) = sval.get("audioStreams").and_then(|v| v.as_array()) else {
            continue;
        };
        let mut picked_audio: Option<(i64, String)> = None;
        for st in streams {
            let Some(u) = st.get("url").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
                continue;
            };
            let mime = st.get("mimeType").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
            let bitrate = st.get("bitrate").and_then(|v| v.as_i64()).unwrap_or(0);
            let bonus = if mime.contains("audio/mp4") { 500_000 } else { 0 };
            let rank = bitrate + bonus;
            if picked_audio.as_ref().map_or(true, |(br, _)| rank > *br) {
                picked_audio = Some((rank, u.to_string()));
            }
        }
        if let Some((_, audio_url)) = picked_audio {
            let final_dur = sval
                .get("duration")
                .and_then(|v| v.as_u64())
                .unwrap_or(dur_s)
                .saturating_mul(1000);
            return Some(UnblockedTrackResp {
                kind: "unblockedTrack",
                request_id: id,
                found: true,
                title: if ct.is_empty() { title.to_string() } else { ct },
                artist: if !cu.is_empty() { cu } else { artist.to_string() },
                artwork: sval
                    .get("thumbnailUrl")
                    .and_then(|v| v.as_str())
                    .map(String::from)
                    .unwrap_or(art),
                duration: final_dur,
                transcoding_url: audio_url,
                permalink: format!("https://www.youtube.com/watch?v={}", vid),
            });
        }
    }

    let inv_hosts = [
        "https://inv.nadeko.net",
        "https://invidious.nerdvpn.de",
    ];
    for base in inv_hosts {
        let search_url = format!("{}/api/v1/search?q={}&type=video", base, enc(q_trim));
        let Ok(resp) = agent
            .get(&search_url)
            .set("User-Agent", USER_AGENT)
            .set("Accept", "application/json")
            .timeout(Duration::from_secs(4))
            .call()
        else {
            continue;
        };
        let Ok(items) = resp.into_json::<Vec<serde_json::Value>>() else {
            continue;
        };
        let mut best: Option<(f64, String, String, String, u64)> = None;
        for item in items.iter().take(10) {
            let Some(vid) = item.get("videoId").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
                continue;
            };
            let ct = item.get("title").and_then(|v| v.as_str()).unwrap_or("");
            let cu = item.get("author").and_then(|v| v.as_str()).unwrap_or("");
            let dur = item.get("lengthSeconds").and_then(|v| v.as_u64()).unwrap_or(0);
            let Some(sc) = score_candidate(ct, cu, dur) else {
                continue;
            };
            if best.as_ref().map_or(true, |(bs, ..)| sc > *bs) {
                best = Some((sc, vid.to_string(), ct.to_string(), cu.to_string(), dur));
            }
        }
        let Some((_, vid, ct, cu, dur_s)) = best else {
            continue;
        };
        let vid_url = format!("{}/api/v1/videos/{}", base, enc(&vid));
        let Ok(vresp) = agent
            .get(&vid_url)
            .set("User-Agent", USER_AGENT)
            .set("Accept", "application/json")
            .timeout(Duration::from_secs(4))
            .call()
        else {
            continue;
        };
        let Ok(vval) = vresp.into_json::<serde_json::Value>() else {
            continue;
        };
        let Some(formats) = vval.get("adaptiveFormats").and_then(|v| v.as_array()) else {
            continue;
        };
        let mut picked_audio: Option<(i64, String)> = None;
        for fmt in formats {
            let typ = fmt.get("type").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
            if !typ.starts_with("audio/") {
                continue;
            }
            let Some(u) = fmt.get("url").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
                continue;
            };
            let bitrate = fmt
                .get("bitrate")
                .and_then(|v| v.as_i64().or_else(|| v.as_str().and_then(|s| s.parse().ok())))
                .unwrap_or(0);
            let bonus = if typ.contains("audio/mp4") { 500_000 } else { 0 };
            let rank = bitrate + bonus;
            if picked_audio.as_ref().map_or(true, |(br, _)| rank > *br) {
                picked_audio = Some((rank, u.to_string()));
            }
        }
        if let Some((_, audio_url)) = picked_audio {
            let thumb = vval
                .get("videoThumbnails")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.first())
                .and_then(|t| t.get("url"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            return Some(UnblockedTrackResp {
                kind: "unblockedTrack",
                request_id: id,
                found: true,
                title: if ct.is_empty() { title.to_string() } else { ct },
                artist: if !cu.is_empty() { cu } else { artist.to_string() },
                artwork: thumb,
                duration: dur_s.saturating_mul(1000),
                transcoding_url: audio_url,
                permalink: format!("https://www.youtube.com/watch?v={}", vid),
            });
        }
    }

    None
}

fn search_unblocked_track(id: u64, artist: &str, title: &str, client_id: &str) -> UnblockedTrackResp {
    let empty_resp = || UnblockedTrackResp {
        kind: "unblockedTrack",
        request_id: id,
        found: false,
        title: String::new(),
        artist: String::new(),
        artwork: String::new(),
        duration: 0,
        transcoding_url: String::new(),
        permalink: String::new(),
    };

    let clean_title = clean_query_title(strip_duplicate_artist_prefix(artist, title));
    let a_trim = artist.trim();
    let q1 = if !a_trim.is_empty()
        && !clean_title.to_lowercase().contains(&a_trim.to_lowercase())
    {
        format!("{} {}", a_trim, clean_title).trim().to_string()
    } else {
        clean_title.trim().to_string()
    };
    let q2 = clean_title.trim().to_string();
    if q1.is_empty() && q2.is_empty() {
        return empty_resp();
    }

    let agent = lrclib_agent();
    let cid = client_id.trim();
    if !cid.is_empty() {
        let queries = if !q2.is_empty() && q2 != q1 {
            vec![q1.as_str(), q2.as_str()]
        } else {
            vec![q1.as_str()]
        };
        for q in queries {
            if q.is_empty() {
                continue;
            }
            let url = format!(
                "https://api-v2.soundcloud.com/search/tracks?q={}&client_id={}&limit=15&offset=0&linked_partitioning=1",
                enc(q),
                enc(cid)
            );
            let Ok(resp) = agent
                .get(&url)
                .set("User-Agent", USER_AGENT)
                .set("Accept", "application/json")
                .timeout(Duration::from_secs(6))
                .call()
            else {
                continue;
            };
            let Ok(search) = resp.into_json::<ScSearchResp>() else {
                continue;
            };
            if let Some((track, tc_url)) = pick_best_unblocked_mirror(&search.collection, artist, title) {
                let resolved_url = resolve_sc_transcoding_url(&agent, &tc_url, cid);
                let raw_art = track
                    .artwork_url
                    .or_else(|| track.user.as_ref().and_then(|u| u.avatar_url.clone()))
                    .unwrap_or_default();
                let artwork = if raw_art.contains("-large.") {
                    raw_art.replace("-large.", "-t500x500.")
                } else {
                    raw_art
                };

                return UnblockedTrackResp {
                    kind: "unblockedTrack",
                    request_id: id,
                    found: true,
                    title: track.title.unwrap_or_else(|| title.to_string()),
                    artist: track
                        .user
                        .and_then(|u| u.username)
                        .filter(|s| !s.trim().is_empty())
                        .unwrap_or_else(|| artist.to_string()),
                    artwork,
                    duration: track.duration.unwrap_or(0),
                    transcoding_url: resolved_url,
                    permalink: track.permalink_url.unwrap_or_default(),
                };
            }
        }
    }

    if let Some(alt) = search_piped_or_invidious(&agent, id, artist, title, &clean_title) {
        return alt;
    }

    empty_resp()
}

fn handle_auto_unlock_region() -> RegionStatusResp {
    if let Some((url, country, _label)) = crate::bypass::auto_detect_unrestricted_local_proxy() {
        let mut s = AppSettings::load();
        s.custom_proxy = url.clone();
        if s.proxy_scope.trim().is_empty() {
            s.proxy_scope = "soundcloud".to_string();
        }
        s.save();
        return RegionStatusResp {
            kind: "regionStatus",
            ok: true,
            country,
            unrestricted: true,
            error: String::new(),
            auto_proxy: Some(url),
        };
    }

    let mut fallback_country = "RU".to_string();
    if let Ok((country, unrestricted)) = crate::bypass::check_exit_region() {
        if unrestricted {
            let s = AppSettings::load();
            return RegionStatusResp {
                kind: "regionStatus",
                ok: true,
                country,
                unrestricted: true,
                error: String::new(),
                auto_proxy: if s.custom_proxy.trim().is_empty() {
                    None
                } else {
                    Some(s.custom_proxy)
                },
            };
        }
        fallback_country = country;
    }

    match crate::bypass::probe_foreign_proxies() {
        Ok((url, country)) => {
            let mut s = AppSettings::load();
            s.custom_proxy = url.clone();
            if s.proxy_scope.trim().is_empty() {
                s.proxy_scope = "soundcloud".to_string();
            }
            s.save();
            RegionStatusResp {
                kind: "regionStatus",
                ok: true,
                country,
                unrestricted: true,
                error: String::new(),
                auto_proxy: Some(url),
            }
        }
        Err(_) => RegionStatusResp {
            kind: "regionStatus",
            ok: true,
            country: fallback_country,
            unrestricted: false,
            error: "No free foreign node reachable right now — enable WARP / v2rayN / Clash or use Auto-Mirror playback".to_string(),
            auto_proxy: None,
        },
    }
}

/// Opens an `https://` or `http://` URL in the user's default browser.
pub fn open_external_url(raw_url: &str) -> bool {
    let trimmed = raw_url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") {
        return false;
    }
    let wide_op: Vec<u16> = "open\0".encode_utf16().collect();
    let wide_url: Vec<u16> = trimmed.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        let res = windows::Win32::UI::Shell::ShellExecuteW(
            None,
            windows::core::PCWSTR(wide_op.as_ptr()),
            windows::core::PCWSTR(wide_url.as_ptr()),
            None,
            None,
            windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL,
        );
        (res.0 as isize) > 32
    }
}

/// Handles a JS IPC request and returns a JSON response string.
pub fn handle_request(body: &str) -> Option<String> {
    if let Ok(req) = serde_json::from_str::<IpcRequest>(body) {
        match req {
            IpcRequest::OpenExternal { url } => {
                let _ = open_external_url(&url);
                return None;
            }
            IpcRequest::GetSettings => return settings_response(),
            IpcRequest::SaveSettings {
                lyrics_provider,
                yandex_music_token,
                prefer_hq_audio,
                clear_token,
                custom_proxy,
                proxy_scope,
                auto_region_unlock,
            } => {
                let mut s = AppSettings::load();
                if let Some(p) = lyrics_provider {
                    s.lyrics_provider = if p.eq_ignore_ascii_case("yandex") {
                        "yandex".to_string()
                    } else {
                        "lrclib".to_string()
                    };
                }
                if let Some(hq) = prefer_hq_audio {
                    s.prefer_hq_audio = hq;
                }
                if clear_token {
                    s.yandex_music_token.clear();
                } else if let Some(tok) = yandex_music_token {
                    let trimmed = tok.trim();
                    if !trimmed.is_empty() {
                        s.yandex_music_token = trimmed.to_string();
                    }
                }
                if let Some(px) = custom_proxy {
                    s.custom_proxy = px.trim().to_string();
                }
                if let Some(sc) = proxy_scope {
                    s.proxy_scope = crate::settings::normalize_proxy_scope(&sc).to_string();
                }
                if let Some(au) = auto_region_unlock {
                    s.auto_region_unlock = au;
                }
                s.save();
                return settings_response();
            }
            IpcRequest::AutoDetectProxy => {
                let resp = match crate::bypass::auto_detect_local_proxy() {
                    Some((url, label)) => ProxyDetectResp {
                        kind: "proxyDetect",
                        found: true,
                        url,
                        label,
                    },
                    None => ProxyDetectResp {
                        kind: "proxyDetect",
                        found: false,
                        url: String::new(),
                        label: "",
                    },
                };
                return serde_json::to_string(&resp).ok();
            }
            IpcRequest::CheckRegion => {
                let resp = match crate::bypass::check_exit_region() {
                    Ok((country, unrestricted)) => RegionStatusResp {
                        kind: "regionStatus",
                        ok: true,
                        country,
                        unrestricted,
                        error: String::new(),
                        auto_proxy: None,
                    },
                    Err(error) => RegionStatusResp {
                        kind: "regionStatus",
                        ok: false,
                        country: String::new(),
                        unrestricted: false,
                        error,
                        auto_proxy: None,
                    },
                };
                return serde_json::to_string(&resp).ok();
            }
            IpcRequest::AutoUnlockRegion => {
                let resp = handle_auto_unlock_region();
                return serde_json::to_string(&resp).ok();
            }
            IpcRequest::SearchUnblockedTrack {
                id,
                artist,
                title,
                client_id,
            } => {
                let resp = search_unblocked_track(id, &artist, &title, &client_id);
                return serde_json::to_string(&resp).ok();
            }
            IpcRequest::Lyrics {
                id,
                artist,
                title,
                dur,
            } => {
                let pref = AppSettings::load().lyrics_provider;
                let (rec, source) = fetch_with_providers(&artist, &title, dur, &pref);
                let synced = rec
                    .synced
                    .as_deref()
                    .map(parse_lrc)
                    .unwrap_or_default()
                    .into_iter()
                    .map(|(t, s)| Line { t, s })
                    .collect();
                return serde_json::to_string(&Resp {
                    kind: "lyrics",
                    id,
                    source,
                    synced,
                    plain: rec.plain.unwrap_or_default(),
                })
                .ok();
            }
        }
    }

    let req: UntypedLyricsReq = serde_json::from_str(body).ok()?;
    let pref = AppSettings::load().lyrics_provider;
    let (rec, source) = fetch_with_providers(&req.artist, &req.title, req.dur, &pref);
    let synced = rec
        .synced
        .as_deref()
        .map(parse_lrc)
        .unwrap_or_default()
        .into_iter()
        .map(|(t, s)| Line { t, s })
        .collect();
    serde_json::to_string(&Resp {
        kind: "lyrics",
        id: req.id,
        source,
        synced,
        plain: rec.plain.unwrap_or_default(),
    })
    .ok()
}

pub const OVERLAY_JS: &str = include_str!("overlay.js");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_lrc_formats_and_sorting() {
        let lrc = "\
[ar:Test Artist]
[00:12.500]Line two
[00:05.25]Line one
[00:20:50]Colon centis
[00:01]Whole seconds
";
        let parsed = parse_lrc(lrc);
        assert_eq!(parsed.len(), 4);
        assert!((parsed[0].0 - 1.0).abs() < 1e-6);
        assert_eq!(parsed[0].1, "Whole seconds");
        assert!((parsed[1].0 - 5.25).abs() < 1e-6);
        assert_eq!(parsed[1].1, "Line one");
        assert!((parsed[2].0 - 12.5).abs() < 1e-6);
        assert_eq!(parsed[2].1, "Line two");
        assert!((parsed[3].0 - 20.5).abs() < 1e-6);
        assert_eq!(parsed[3].1, "Colon centis");
    }

    #[test]
    fn parse_lrc_multi_tag_empty_and_bracketed_text() {
        let lrc = "\
[00:10.00][00:40.00]Chorus line
[00:15.00][Chorus] Keep brackets
[00:18.00]
";
        let parsed = parse_lrc(lrc);
        assert_eq!(parsed.len(), 4);
        assert_eq!(parsed[0], (10.0, "Chorus line".to_string()));
        assert_eq!(parsed[1], (15.0, "[Chorus] Keep brackets".to_string()));
        assert_eq!(parsed[2], (18.0, "".to_string()));
        assert_eq!(parsed[3], (40.0, "Chorus line".to_string()));
    }

    #[test]
    fn parse_lrc_rejects_nan_inf_negative_without_panic() {
        let lrc = "\
[NaN:00]Bad nan
[inf:10]Bad inf
[-01:00]Bad neg
[00:NaN]Bad sec nan
[00:02.00]Valid
";
        let parsed = parse_lrc(lrc);
        assert_eq!(parsed, vec![(2.0, "Valid".to_string())]);
    }

    #[test]
    fn yandex_hmac_sha256_sign_matches_expected() {
        use base64::Engine;
        use hmac::{Hmac, Mac};
        let mut mac = Hmac::<sha2::Sha256>::new_from_slice(b"p93jhgh689SBReK6ghtw62").unwrap();
        mac.update(b"1234561700000000");
        let expected = base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes());
        assert_eq!(yandex_sign("123456", 1700000000), expected);
        assert_eq!(USER_AGENT, "AuraWave/1.0");
    }

    #[test]
    fn overlay_js_contains_dedicated_lyrics_page_and_panel() {
        assert!(OVERLAY_JS.contains("#scl-page"));
        assert!(OVERLAY_JS.contains("__scLyricsOpenPage"));
        assert!(OVERLAY_JS.contains("__scToggleLyrics"));
        assert!(OVERLAY_JS.contains("#scl-panel{position:fixed;left:16px;"));
        assert!(!OVERLAY_JS.contains("#scl-btn{"));
        assert!(!OVERLAY_JS.contains("#scl-page-btn{"));
    }

    #[test]
    fn parse_lrc_preserves_inline_word_tags_and_overlay_supports_karaoke() {
        let lrc = "[00:12.00]<00:12.00>Hello <00:12.45>world";
        let parsed = parse_lrc(lrc);
        assert_eq!(parsed.len(), 1);
        assert!((parsed[0].0 - 12.0).abs() < 1e-6);
        assert_eq!(parsed[0].1, "<00:12.00>Hello <00:12.45>world");

        assert!(OVERLAY_JS.contains(".scl-w"));
        assert!(OVERLAY_JS.contains(".scl-w.now"));
        assert!(OVERLAY_JS.contains(".scl-w.done"));
        assert!(OVERLAY_JS.contains("tokenizeLine"));
        assert!(OVERLAY_JS.contains("prepareLines"));
        assert!(OVERLAY_JS.contains("requestAnimationFrame"));
    }

    #[test]
    fn lrclib_pick_best_locks_original_language_and_rejects_translations() {
        assert_eq!(
            strip_duplicate_artist_prefix("Кино", "Кино - Группа крови"),
            "Группа крови"
        );

        let translated = Rec {
            synced: Some("[00:10.00]Blood type on the sleeve\n[00:15.00]My serial number".to_string()),
            plain: None,
            duration: Some(284.0),
            artist_name: Some("Кино".to_string()),
            track_name: Some("Группа крови (English Translation)".to_string()),
            album_name: None,
            ..Default::default()
        };
        let dual_lang = Rec {
            synced: Some(
                "[00:10.00]Группа крови на рукаве\n[00:10.00]Blood type on the sleeve\n[00:15.00]Мой порядковый номер\n[00:15.00]My serial number"
                    .to_string(),
            ),
            plain: None,
            duration: Some(284.0),
            artist_name: Some("Кино".to_string()),
            track_name: Some("Группа крови".to_string()),
            album_name: None,
            ..Default::default()
        };
        let wrong_artist = Rec {
            synced: Some("[00:10.00]Группа крови на рукаве".to_string()),
            plain: None,
            duration: Some(284.0),
            artist_name: Some("Random Cover Band".to_string()),
            track_name: Some("Группа крови".to_string()),
            album_name: None,
            ..Default::default()
        };
        let original = Rec {
            synced: Some(
                "[00:10.00]Группа крови на рукаве\n[00:15.00]Мой порядковый номер на рукаве"
                    .to_string(),
            ),
            plain: None,
            duration: Some(284.0),
            artist_name: Some("Кино".to_string()),
            track_name: Some("Группа крови".to_string()),
            album_name: Some("Группа крови".to_string()),
            ..Default::default()
        };

        let picked = LrclibProvider::pick_best(
            vec![translated, dual_lang, wrong_artist, original],
            "Кино",
            "Группа крови",
            284.0,
        );
        assert_eq!(picked.track_name.as_deref(), Some("Группа крови"));
        assert_eq!(picked.artist_name.as_deref(), Some("Кино"));
        assert!(picked
            .synced
            .as_deref()
            .unwrap_or("")
            .contains("Мой порядковый номер на рукаве"));
    }

    #[test]
    fn parse_lyricsfile_yaml_to_enhanced_lrc_with_cyrillic_and_quotes() {
        let yaml = "\
version: '1.0'
metadata:
  title: Коми
  artist: SODA LUV
lines:
- text: Girls don't wanna wait
  start_ms: 14320
  end_ms: 15533
  words:
  - text: 'Girls '
    start_ms: 14320
  - text: 'don''t '
    start_ms: 14650
  - text: 'wait'
    start_ms: 15000
- text: Привет мир
  start_ms: 62050
  end_ms: 63500
  words:
  - text: 'Привет '
    start_ms: 62050
  - text: 'мир'
    start_ms: 62800
";
        let elrc = parse_lyricsfile_to_elrc(yaml).expect("must produce enhanced lrc");
        let lines = parse_lrc(&elrc);
        assert_eq!(lines.len(), 2);
        assert!((lines[0].0 - 14.32).abs() < 1e-3);
        assert_eq!(
            lines[0].1,
            "<00:14.320>Girls <00:14.650>don't <00:15.000>wait<00:15.533>"
        );
        assert!((lines[1].0 - 62.05).abs() < 1e-3);
        assert_eq!(
            lines[1].1,
            "<01:02.050>Привет <01:02.800>мир<01:03.500>"
        );
    }

    #[test]
    fn parse_ttml_word_sync_to_enhanced_lrc() {
        let ttml = r#"<tt><body><div><p begin="4.284" end="7.478"><span begin="4.284" end="4.892">Yeah,</span> <span begin="5.100" end="6.000">plan</span></p></div></body></tt>"#;
        let elrc = parse_ttml_to_elrc(ttml).expect("must parse word TTML");
        let lines = parse_lrc(&elrc);
        assert_eq!(lines.len(), 1);
        assert!((lines[0].0 - 4.284).abs() < 1e-3);
        assert_eq!(
            lines[0].1,
            "<00:04.284>Yeah, <00:05.100>plan<00:07.478>"
        );
    }

    #[test]
    fn word_sync_never_overrides_wrong_song_or_wrong_duration() {
        let exact_line = Rec {
            synced: Some("[00:14.00]Girls just wanna have fun".to_string()),
            duration: Some(187.0),
            artist_name: Some("LVL1".to_string()),
            track_name: Some("FVN!".to_string()),
            ..Default::default()
        };
        let wrong_title_ws = Rec {
            synced: Some("[00:10.00]Completely wrong track".to_string()),
            has_word_sync: Some(true),
            lyricsfile: Some("lines:\n- text: Wrong\n  start_ms: 10000\n  words:\n  - text: Wrong\n    start_ms: 10000".to_string()),
            duration: Some(187.0),
            artist_name: Some("LVL1".to_string()),
            track_name: Some("Totally Different Song".to_string()),
            ..Default::default()
        };
        let wrong_dur_ws = Rec {
            synced: Some("[00:14.00]Girls just wanna have fun".to_string()),
            has_word_sync: Some(true),
            lyricsfile: Some("lines:\n- text: Girls\n  start_ms: 14000\n  words:\n  - text: Girls\n    start_ms: 14000".to_string()),
            duration: Some(215.0),
            artist_name: Some("LVL1".to_string()),
            track_name: Some("FVN!".to_string()),
            ..Default::default()
        };

        let picked1 = LrclibProvider::pick_best(
            vec![wrong_title_ws, wrong_dur_ws, exact_line.clone()],
            "LVL1",
            "FVN!",
            187.0,
        );
        assert_eq!(picked1.track_name.as_deref(), Some("FVN!"));
        assert!(!has_word_sync_rec(&picked1));

        let exact_ws = Rec {
            synced: Some("[00:14.00]Girls just wanna have fun".to_string()),
            has_word_sync: Some(true),
            lyricsfile: Some("lines:\n- text: Girls\n  start_ms: 14000\n  words:\n  - text: Girls\n    start_ms: 14000".to_string()),
            duration: Some(188.0),
            artist_name: Some("LVL1".to_string()),
            track_name: Some("FVN!".to_string()),
            ..Default::default()
        };
        let picked2 = LrclibProvider::pick_best(vec![exact_line, exact_ws], "LVL1", "FVN!", 187.0);
        assert!(has_word_sync_rec(&picked2));
    }

    #[test]
    fn clean_query_title_strips_feat_and_noise_tags() {
        assert_eq!(clean_query_title("EDM (feat. Платина)"), "EDM");
        assert_eq!(clean_query_title("Track [ft. Someone] (Official Audio)"), "Track");
        assert_eq!(clean_query_title("Song feat. Artist & Friend"), "Song");
    }

    #[test]
    fn yandex_paywall_stub_detection() {
        assert!(is_yandex_paywall_stub(
            "[00:00.00] Подключите подписку на Плюс, чтобы видеть тексты песен"
        ));
        assert!(is_yandex_paywall_stub(""));
        assert!(!is_yandex_paywall_stub(
            "[00:10.00] Первая строчка песни\n[00:14.00] Вторая строчка песни\n[00:18.00] Третья строчка песни\n[00:22.00] Четвёртая строчка"
        ));
    }

    #[test]
    fn unblocked_mirror_scoring_filters_blocked_snipped_and_prefers_clean_progressive() {
        let mk_tc = |url: &str, proto: &str, preset: &str, snipped: bool| ScTranscoding {
            url: Some(url.to_string()),
            preset: Some(preset.to_string()),
            snipped: Some(snipped),
            format: Some(ScFormat {
                protocol: Some(proto.to_string()),
            }),
        };

        let blocked = ScTrack {
            title: Some("LVL1 - FVN!".to_string()),
            duration: Some(187_000),
            policy: Some("BLOCK".to_string()),
            user: Some(ScUser {
                username: Some("LVL1".to_string()),
                avatar_url: None,
            }),
            media: Some(ScMedia {
                transcodings: vec![mk_tc("https://api-v2.soundcloud.com/media/1/prog", "progressive", "mp3_0_1", false)],
            }),
            ..Default::default()
        };

        let snipped = ScTrack {
            title: Some("LVL1 - FVN!".to_string()),
            duration: Some(187_000),
            policy: Some("SNIP".to_string()),
            snipped: Some(true),
            user: Some(ScUser {
                username: Some("LVL1".to_string()),
                avatar_url: None,
            }),
            media: Some(ScMedia {
                transcodings: vec![mk_tc("https://api-v2.soundcloud.com/media/2/hls", "hls", "mp3_0_1", true)],
            }),
            ..Default::default()
        };

        let nightcore = ScTrack {
            title: Some("LVL1 - FVN! (Nightcore Sped Up)".to_string()),
            duration: Some(150_000),
            policy: Some("ALLOW".to_string()),
            user: Some(ScUser {
                username: Some("NightcoreUpload".to_string()),
                avatar_url: None,
            }),
            media: Some(ScMedia {
                transcodings: vec![mk_tc("https://api-v2.soundcloud.com/media/3/prog", "progressive", "mp3_0_1", false)],
            }),
            ..Default::default()
        };

        let clean_mirror = ScTrack {
            title: Some("LVL1 - FVN! (Full Audio)".to_string()),
            duration: Some(187_000),
            policy: Some("ALLOW".to_string()),
            user: Some(ScUser {
                username: Some("MirrorArchive".to_string()),
                avatar_url: None,
            }),
            media: Some(ScMedia {
                transcodings: vec![
                    mk_tc("https://api-v2.soundcloud.com/media/4/hls", "hls", "aac_160k", false),
                    mk_tc("https://api-v2.soundcloud.com/media/4/prog", "progressive", "mp3_0_1", false),
                ],
            }),
            ..Default::default()
        };

        let (picked, tc_url) =
            pick_best_unblocked_mirror(&[blocked, snipped, nightcore, clean_mirror], "LVL1", "FVN!")
                .expect("should pick clean mirror");
        assert_eq!(picked.title.as_deref(), Some("LVL1 - FVN! (Full Audio)"));
        assert_eq!(tc_url, "https://api-v2.soundcloud.com/media/4/prog");
    }
}
