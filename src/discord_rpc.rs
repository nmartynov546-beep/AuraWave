use std::fs::OpenOptions;
use std::io::{Read, Write};
use std::sync::mpsc::{self, Receiver, Sender};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const DISCORD_CLIENT_ID: &str = "802958833214423081";

#[derive(Debug, Clone)]
pub struct PresenceTrack {
    pub title: String,
    pub artist: String,
    pub artwork_url: String,
    pub playing: bool,
    pub position_sec: f64,
    pub duration_sec: f64,
}

enum RpcCommand {
    Update(PresenceTrack),
    SetEnabled(bool),
    Shutdown,
}

#[derive(Clone)]
pub struct DiscordRpcClient {
    tx: Sender<RpcCommand>,
}

impl DiscordRpcClient {
    pub fn start(enabled: bool) -> Self {
        let (tx, rx) = mpsc::channel();
        std::thread::Builder::new()
            .name("aw-discord-rpc".to_string())
            .spawn(move || rpc_worker(rx, enabled))
            .ok();
        Self { tx }
    }

    pub fn update(&self, track: PresenceTrack) {
        let _ = self.tx.send(RpcCommand::Update(track));
    }

    pub fn set_enabled(&self, enabled: bool) {
        let _ = self.tx.send(RpcCommand::SetEnabled(enabled));
    }

    pub fn shutdown(&self) {
        let _ = self.tx.send(RpcCommand::Shutdown);
    }
}

fn read_frame(file: &mut std::fs::File) -> std::io::Result<(u32, String)> {
    let mut hdr = [0u8; 8];
    file.read_exact(&mut hdr)?;
    let op = u32::from_le_bytes([hdr[0], hdr[1], hdr[2], hdr[3]]);
    let len = u32::from_le_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]) as usize;
    if len > 131072 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Discord IPC frame too large",
        ));
    }
    let mut buf = vec![0u8; len];
    if len > 0 {
        file.read_exact(&mut buf)?;
    }
    Ok((op, String::from_utf8_lossy(&buf).into_owned()))
}

fn connect_discord_pipe() -> Option<std::fs::File> {
    for idx in 0..10 {
        let pipe_path = format!(r"\\.\pipe\discord-ipc-{}", idx);
        if let Ok(mut file) = OpenOptions::new().read(true).write(true).open(&pipe_path) {
            let handshake = serde_json::json!({
                "v": 1,
                "client_id": DISCORD_CLIENT_ID
            });
            if write_frame(&mut file, 0, &handshake.to_string()).is_ok() {
                if let Ok((op, body)) = read_frame(&mut file) {
                    if op == 1 && body.contains("READY") {
                        return Some(file);
                    }
                }
            }
        }
    }
    None
}

fn write_frame(file: &mut std::fs::File, op: u32, json_payload: &str) -> std::io::Result<()> {
    let bytes = json_payload.as_bytes();
    let mut packet = Vec::with_capacity(8 + bytes.len());
    packet.extend_from_slice(&op.to_le_bytes());
    packet.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    packet.extend_from_slice(bytes);
    file.write_all(&packet)?;
    file.flush()
}

fn now_unix_sec() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn compute_timestamps(t: &PresenceTrack, now_sec: u64) -> Option<(u64, Option<u64>)> {
    if !t.playing || now_sec == 0 {
        return None;
    }
    let pos = t.position_sec.max(0.0).round() as u64;
    let dur = t.duration_sec.max(0.0).round() as u64;
    let start = now_sec.saturating_sub(pos);
    let end = if dur > 1 && pos <= dur + 2 {
        Some(start + dur)
    } else {
        None
    };
    Some((start, end))
}

fn build_activity_payload(track: Option<&PresenceTrack>, nonce: u64) -> String {
    build_activity_payload_at(track, nonce, now_unix_sec())
}

fn build_activity_payload_at(track: Option<&PresenceTrack>, nonce: u64, now_sec: u64) -> String {
    let pid = std::process::id();
    let activity = match track {
        Some(t) if !t.title.trim().is_empty() => {
            let details = clamp_rpc_text(t.title.trim(), 120);
            let state_raw = if !t.artist.trim().is_empty() {
                if t.playing {
                    format!("by {}", t.artist.trim())
                } else {
                    format!("by {} (Paused)", t.artist.trim())
                }
            } else if t.playing {
                "Listening on AuraWave".to_string()
            } else {
                "Paused on AuraWave".to_string()
            };
            let state_txt = clamp_rpc_text(&state_raw, 120);
            let large_img = if t.artwork_url.starts_with("https://") {
                t.artwork_url.clone()
            } else {
                "soundcloud".to_string()
            };
            let mut act = serde_json::json!({
                "type": 2,
                "details": details,
                "state": state_txt,
                "assets": {
                    "large_image": large_img,
                    "large_text": clamp_rpc_text(
                        &if t.artist.trim().is_empty() { t.title.trim().to_string() } else { format!("{} - {}", t.artist.trim(), t.title.trim()) },
                        120
                    ),
                    "small_image": if t.playing { "play" } else { "pause" },
                    "small_text": if t.playing { "Playing on AuraWave" } else { "Paused" }
                }
            });
            if let Some((start, end)) = compute_timestamps(t, now_sec) {
                act["timestamps"] = match end {
                    Some(e) => serde_json::json!({ "start": start, "end": e }),
                    None => serde_json::json!({ "start": start }),
                };
            }
            serde_json::Value::Object(act.as_object().cloned().unwrap_or_default())
        }
        _ => serde_json::Value::Null,
    };

    serde_json::json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "pid": pid,
            "activity": activity
        },
        "nonce": format!("aw-{}", nonce)
    })
    .to_string()
}

fn clamp_rpc_text(s: &str, max_chars: usize) -> String {
    let mut out: String = s.chars().take(max_chars).collect();
    if out.chars().count() < 2 {
        out.push_str("  ");
    }
    out
}

fn track_dirty(
    prev: Option<&PresenceTrack>,
    prev_ts: Option<(u64, Option<u64>)>,
    next: &PresenceTrack,
    now_sec: u64,
) -> bool {
    let meta_changed = match prev {
        Some(p) => {
            p.title != next.title
                || p.artist != next.artist
                || p.playing != next.playing
                || p.artwork_url != next.artwork_url
        }
        None => true,
    };
    if meta_changed {
        return true;
    }
    let next_ts = compute_timestamps(next, now_sec);
    match (prev_ts, next_ts) {
        (Some((ps, pe)), Some((ns, ne))) => {
            ps.abs_diff(ns) > 2
                || match (pe, ne) {
                    (Some(p_end), Some(n_end)) => p_end.abs_diff(n_end) > 2,
                    (None, None) => false,
                    _ => true,
                }
        }
        (None, None) => false,
        _ => true,
    }
}

fn rpc_worker(rx: Receiver<RpcCommand>, mut enabled: bool) {
    let mut pipe: Option<std::fs::File> = None;
    let mut last_track: Option<PresenceTrack> = None;
    let mut last_ts: Option<(u64, Option<u64>)> = None;
    let mut dirty = false;
    let mut nonce: u64 = 1;

    loop {
        match rx.recv_timeout(Duration::from_secs(4)) {
            Ok(RpcCommand::Shutdown) => {
                if let Some(ref mut p) = pipe {
                    nonce += 1;
                    if write_frame(p, 1, &build_activity_payload(None, nonce)).is_ok() {
                        let _ = read_frame(p);
                    }
                }
                break;
            }
            Ok(RpcCommand::SetEnabled(en)) => {
                enabled = en;
                dirty = true;
                if !enabled {
                    if let Some(ref mut p) = pipe {
                        nonce += 1;
                        if write_frame(p, 1, &build_activity_payload(None, nonce)).is_ok() {
                            let _ = read_frame(p);
                        }
                    }
                    pipe = None;
                    last_ts = None;
                }
            }
            Ok(RpcCommand::Update(track)) => {
                if track_dirty(last_track.as_ref(), last_ts, &track, now_unix_sec()) {
                    dirty = true;
                }
                last_track = Some(track);
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }

        while let Ok(cmd) = rx.try_recv() {
            match cmd {
                RpcCommand::Shutdown => {
                    if let Some(ref mut p) = pipe {
                        nonce += 1;
                        if write_frame(p, 1, &build_activity_payload(None, nonce)).is_ok() {
                            let _ = read_frame(p);
                        }
                    }
                    return;
                }
                RpcCommand::SetEnabled(en) => {
                    enabled = en;
                    dirty = true;
                }
                RpcCommand::Update(track) => {
                    if track_dirty(last_track.as_ref(), last_ts, &track, now_unix_sec()) {
                        dirty = true;
                    }
                    last_track = Some(track);
                }
            }
        }

        if !enabled {
            continue;
        }

        if pipe.is_none() && last_track.is_some() {
            pipe = connect_discord_pipe();
            if pipe.is_some() {
                dirty = true;
            }
        }

        if dirty {
            if let Some(ref mut p) = pipe {
                nonce += 1;
                let now_sec = now_unix_sec();
                let sent_ts = last_track.as_ref().and_then(|t| compute_timestamps(t, now_sec));
                let payload = build_activity_payload_at(last_track.as_ref(), nonce, now_sec);
                if write_frame(p, 1, &payload).is_ok() {
                    match read_frame(p) {
                        Ok((op, body)) if op == 1 && !body.contains("\"evt\":\"ERROR\"") => {
                            dirty = false;
                            last_ts = sent_ts;
                        }
                        _ => {
                            pipe = None;
                        }
                    }
                } else {
                    pipe = None;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_build_activity_payload_timestamps() {
        let now = 1_700_000_200u64;
        let playing = PresenceTrack {
            title: "Track One".to_string(),
            artist: "Artist One".to_string(),
            artwork_url: "https://i1.sndcdn.com/artworks-0001-t500x500.jpg".to_string(),
            playing: true,
            position_sec: 45.2,
            duration_sec: 180.4,
        };
        let v: serde_json::Value =
            serde_json::from_str(&build_activity_payload_at(Some(&playing), 1, now)).unwrap();
        let ts = &v["args"]["activity"]["timestamps"];
        assert_eq!(ts["start"], serde_json::json!(now - 45));
        assert_eq!(ts["end"], serde_json::json!(now - 45 + 180));

        let no_dur = PresenceTrack {
            duration_sec: 0.0,
            ..playing.clone()
        };
        let v_no_dur: serde_json::Value =
            serde_json::from_str(&build_activity_payload_at(Some(&no_dur), 2, now)).unwrap();
        assert_eq!(v_no_dur["args"]["activity"]["timestamps"]["start"], serde_json::json!(now - 45));
        assert!(v_no_dur["args"]["activity"]["timestamps"].get("end").is_none());

        let paused = PresenceTrack {
            playing: false,
            ..playing
        };
        let v_paused: serde_json::Value =
            serde_json::from_str(&build_activity_payload_at(Some(&paused), 3, now)).unwrap();
        assert!(v_paused["args"]["activity"].get("timestamps").is_none());
    }

    #[test]
    fn test_discord_rpc_connect_and_set_activity_live() {
        let pipe_exists = (0..10).any(|i| {
            OpenOptions::new()
                .read(true)
                .write(true)
                .open(format!(r"\\.\pipe\discord-ipc-{}", i))
                .is_ok()
        });
        if !pipe_exists {
            return;
        }
        let mut pipe = connect_discord_pipe().expect("connect_discord_pipe must succeed when Discord pipe exists");
        let track = PresenceTrack {
            title: "AuraWave Verification".to_string(),
            artist: "Test Artist".to_string(),
            artwork_url: "https://i1.sndcdn.com/artworks-0001-t500x500.jpg".to_string(),
            playing: true,
            position_sec: 12.0,
            duration_sec: 180.0,
        };
        let payload = build_activity_payload(Some(&track), 99);
        write_frame(&mut pipe, 1, &payload).expect("write SET_ACTIVITY");
        let (op, body) = read_frame(&mut pipe).expect("read SET_ACTIVITY ack");
        assert_eq!(op, 1, "unexpected opcode: {}", body);
        assert!(!body.contains("\"evt\":\"ERROR\""), "Discord RPC error: {}", body);

        let clear = build_activity_payload(None, 100);
        let _ = write_frame(&mut pipe, 1, &clear);
        let _ = read_frame(&mut pipe);
    }
}
