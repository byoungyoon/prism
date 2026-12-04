//! Remaining subscription usage, fetched the way Orca does it:
//!   Claude      GET api.anthropic.com/api/oauth/usage   (OAuth token from Keychain / .credentials.json)
//!   Codex       GET chatgpt.com/backend-api/wham/usage  (token from $CODEX_HOME/auth.json)
//! Tokens are only read locally and sent to the provider's own endpoint; never refreshed or stored.

use std::io::Read;
use std::path::PathBuf;
use std::process::{Command, Output, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};


#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UsageWindow {
    /// "five_hour" | "seven_day" | other bucket id
    pub id: String,
    pub label: String,
    /// 0–100
    pub used_percent: f64,
    /// epoch seconds or ISO string
    pub resets_at: Option<Value>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    /// "claude" | "codex" | "antigravity"
    pub provider: String,
    pub windows: Vec<UsageWindow>,
    pub plan: Option<String>,
    /// why there are no windows (not signed in, API billing, …)
    pub note: Option<String>,
    pub updated_at: u64,
    /// a passing failure (rate limit, server down): `windows` are the last ones fetched, as of
    /// `updated_at`; with no windows, keep whatever is already shown
    #[serde(default)]
    pub stale: bool,
}

fn now_ms() -> u64 {
    crate::projects::now_ms()
}

fn win(id: &str, label: &str, used: f64, resets_at: Option<Value>) -> UsageWindow {
    UsageWindow { id: id.into(), label: label.into(), used_percent: used.clamp(0.0, 100.0), resets_at }
}

fn note(provider: &str, msg: &str) -> Usage {
    Usage { provider: provider.into(), windows: vec![], plan: None, note: Some(msg.into()), updated_at: now_ms(), stale: false }
}

fn http() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder().timeout(Duration::from_secs(10)).build().unwrap_or_default()
}

/// `Command::output` with a time limit: a keychain prompt or a stuck CLI must not stall usage forever.
/// None when it can't start or doesn't finish in time (it is killed). Only stdout is collected.
fn output_within(cmd: &mut Command, limit: Duration) -> Option<Output> {
    let deadline = Instant::now() + limit;
    let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let mut pipe = child.stdout.take()?;
    // read on the side: a process it leaves behind can hold the pipe open after it exits
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = vec![];
        let _ = pipe.read_to_end(&mut buf);
        let _ = tx.send(buf);
    });
    let Ok(stdout) = rx.recv_timeout(limit) else {
        let _ = crate::sys::kill_tree(&mut child);
        let _ = child.wait();
        return None;
    };
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Some(Output { status, stdout, stderr: vec![] }),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = crate::sys::kill_tree(&mut child);
                let _ = child.wait();
                return None;
            }
        }
    }
}

/// Run every provider's fetch at once, handing each result to `publish` as soon as it's ready.
/// One that hasn't answered within `limit` (or crashed) is reported as failed.
pub fn fetch_each(jobs: Vec<(&'static str, Box<dyn FnOnce() -> Usage + Send>)>, limit: Duration, mut publish: impl FnMut(Usage)) {
    let deadline = Instant::now() + limit;
    let (tx, rx) = mpsc::channel();
    let mut waiting: Vec<&str> = vec![];
    for (provider, job) in jobs {
        waiting.push(provider);
        let tx = tx.clone();
        std::thread::spawn(move || {
            let _ = tx.send(job());
        });
    }
    drop(tx);
    while !waiting.is_empty() {
        let Ok(u) = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) else { break };
        waiting.retain(|p| *p != u.provider);
        publish(u);
    }
    for provider in waiting {
        publish(note(provider, "사용량을 못 가져왔어요 (응답이 없어요)"));
    }
}

// ── Claude ────────────────────────────────────────────

/// Keychain service for a config dir: "Claude Code-credentials" or "…-<sha256(dir)[..8]>".
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn claude_service(config_dir: Option<&str>) -> String {
    match config_dir {
        None => "Claude Code-credentials".into(),
        Some(dir) => {
            let hash = Sha256::digest(dir.as_bytes());
            format!("Claude Code-credentials-{}", hex8(&hash))
        }
    }
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn hex8(bytes: &[u8]) -> String {
    bytes.iter().take(4).map(|b| format!("{b:02x}")).collect()
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn keychain_account() -> String {
    let user = std::env::var("USER").or_else(|_| std::env::var("USERNAME")).unwrap_or_default();
    if !user.is_empty() && user.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)) { user } else { "claude-code-user".into() }
}

fn claude_credentials(config_dir: Option<&str>) -> Option<Value> {
    #[cfg(target_os = "macos")]
    {
        let mut services = vec![claude_service(config_dir)];
        if let Some(real) = config_dir.and_then(|d| std::fs::canonicalize(d).ok()).map(|p| p.to_string_lossy().into_owned()) {
            if Some(real.as_str()) != config_dir {
                services.push(claude_service(Some(&real)));
            }
        }
        for service in services {
            let mut cmd = crate::sys::command("/usr/bin/security");
            cmd.args(["find-generic-password", "-s", &service, "-a", &keychain_account(), "-w"]);
            if let Some(out) = output_within(&mut cmd, Duration::from_secs(10)) {
                if out.status.success() {
                    if let Ok(v) = serde_json::from_slice::<Value>(&out.stdout) {
                        return Some(v);
                    }
                }
            }
        }
    }
    let dir = config_dir.map(PathBuf::from).or_else(|| std::env::home_dir().map(|h| h.join(".claude")))?;
    serde_json::from_str(&std::fs::read_to_string(dir.join(".credentials.json")).ok()?).ok()
}

/// Several Prism apps (and `tauri dev`) may poll the same account; a fetch this recent is reused.
const CLAUDE_FRESH_MS: u64 = 4 * 60 * 1000;
/// Waits between tries after a passing failure without Retry-After: 1, 2, 4 … up to 30 minutes.
const CLAUDE_BACKOFF_MS: u64 = 60 * 1000;
const CLAUDE_BACKOFF_MAX_MS: u64 = 30 * 60 * 1000;
const CLAUDE_RETRY_NOTE: &str = "잠시 뒤 다시 확인할게요";

/// What one request to the usage endpoint came to.
enum Fetched {
    Ok(Usage),
    /// rate limited, server trouble or no connection: try again later (seconds the server asked for)
    Later(Option<u64>),
    /// an answer to show as is (signed out, unreadable reply …); not cached
    Final(Usage),
}

/// Last good answer and the retry schedule, shared by every app on this machine for one account.
#[derive(Serialize, Deserialize, Default)]
struct Shared {
    last: Option<Usage>,
    fails: u32,
    /// epoch ms before which nobody should ask again
    next_try: u64,
}

fn shared_path(config_dir: Option<&str>) -> PathBuf {
    let hash = Sha256::digest(config_dir.unwrap_or("default").as_bytes());
    std::env::temp_dir().join(format!("prism-claude-usage-{}.json", hex8(&hash)))
}

fn load_shared(path: &std::path::Path) -> Shared {
    std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save_shared(path: &std::path::Path, shared: &Shared) {
    let Ok(text) = serde_json::to_string(shared) else { return };
    // write aside then rename, so another app never reads half a file
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    if std::fs::write(&tmp, text).is_ok() && std::fs::rename(&tmp, path).is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
}

/// The last numbers, marked as not fresh; with none, a plain "later" note.
fn stale_or_note(last: Option<Usage>) -> Usage {
    match last {
        Some(mut u) => {
            u.stale = true;
            u.note = Some(CLAUDE_RETRY_NOTE.into());
            u
        }
        None => Usage { stale: true, ..note("claude", CLAUDE_RETRY_NOTE) },
    }
}

/// Reuse a recent fetch, respect the retry schedule, and on a passing failure keep the last numbers.
fn claude_cached(path: &std::path::Path, now: u64, fetch: impl FnOnce() -> Fetched) -> Usage {
    let mut shared = load_shared(path);
    if let Some(last) = &shared.last {
        if shared.fails == 0 && now.saturating_sub(last.updated_at) < CLAUDE_FRESH_MS {
            return last.clone();
        }
    }
    if now < shared.next_try {
        return stale_or_note(shared.last);
    }
    match fetch() {
        Fetched::Ok(u) => {
            save_shared(path, &Shared { last: Some(u.clone()), fails: 0, next_try: 0 });
            u
        }
        Fetched::Later(retry_after) => {
            shared.fails = shared.fails.saturating_add(1);
            let backoff = CLAUDE_BACKOFF_MS.saturating_mul(1 << (shared.fails - 1).min(10));
            let wait = retry_after.map(|s| s.saturating_mul(1000)).unwrap_or(backoff).min(CLAUDE_BACKOFF_MAX_MS);
            shared.next_try = now + wait;
            save_shared(path, &shared);
            stale_or_note(shared.last)
        }
        Fetched::Final(u) => u,
    }
}

/// What `set_usage` should keep instead of `incoming`: the numbers already on screen when the new
/// answer is a passing failure with nothing better, or older than them.
pub fn keep_shown(shown: Option<&Usage>, incoming: &Usage) -> Option<Usage> {
    let shown = shown.filter(|s| !s.windows.is_empty())?;
    if !incoming.stale {
        return None;
    }
    if incoming.windows.is_empty() {
        let mut keep = shown.clone();
        keep.stale = true;
        keep.note = incoming.note.clone();
        return Some(keep);
    }
    // the screen already has newer numbers (a running agent's status line, say)
    (shown.updated_at > incoming.updated_at).then(|| shown.clone())
}

/// The installed Claude Code's version for the User-Agent (looked up once), else a known one.
fn claude_user_agent() -> &'static str {
    static UA: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    UA.get_or_init(|| {
        let version = crate::sys::which("claude")
            .and_then(|_| output_within(crate::sys::command("claude").arg("--version"), Duration::from_secs(5)))
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8_lossy(&o.stdout).split_whitespace().next().map(String::from))
            .filter(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_digit() || c == '.'));
        format!("claude-code/{}", version.as_deref().unwrap_or("2.1.0"))
    })
}

pub fn claude(config_dir: Option<&str>) -> Usage {
    // the inherited "default" account may itself point at a custom CLAUDE_CONFIG_DIR
    let env_dir = std::env::var("CLAUDE_CONFIG_DIR").ok();
    let dir = config_dir.map(String::from).or(env_dir);
    let Some(creds) = claude_credentials(dir.as_deref()) else {
        return note("claude", "구독 로그인 정보가 없어요");
    };
    let Some(token) = creds.pointer("/claudeAiOauth/accessToken").and_then(Value::as_str) else {
        return note("claude", "구독 로그인 정보가 없어요");
    };
    let plan = creds.pointer("/claudeAiOauth/subscriptionType").and_then(Value::as_str).map(String::from);
    claude_cached(&shared_path(dir.as_deref()), now_ms(), || claude_fetch(token, plan))
}

fn claude_fetch(token: &str, plan: Option<String>) -> Fetched {
    let res = http()
        .get("https://api.anthropic.com/api/oauth/usage")
        .header("Authorization", format!("Bearer {token}"))
        .header("anthropic-beta", "oauth-2025-04-20")
        .header("User-Agent", claude_user_agent())
        .send();
    let res = match res {
        Ok(r) if r.status().as_u16() == 401 => return Fetched::Final(note("claude", "Claude를 한 번 실행하면 갱신돼요")),
        Ok(r) if r.status().as_u16() == 429 || r.status().as_u16() == 408 || r.status().is_server_error() => {
            let after = r.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<u64>().ok());
            return Fetched::Later(after);
        }
        Ok(r) if !r.status().is_success() => return Fetched::Final(note("claude", &format!("사용량을 못 가져왔어요 ({})", r.status().as_u16()))),
        Ok(r) => r,
        Err(_) => return Fetched::Later(None),
    };
    let Ok(v) = res.json::<Value>() else { return Fetched::Later(None) };
    let window = |key: &str| {
        let w = v.get(key)?;
        let used = w.get("utilization").or_else(|| w.get("used_percentage")).and_then(Value::as_f64)?;
        Some((used, w.get("resets_at").cloned()))
    };
    let mut windows = vec![];
    if let Some((u, r)) = window("five_hour") {
        windows.push(win("five_hour", "5시간", u, r));
    }
    if let Some((u, r)) = window("seven_day") {
        windows.push(win("seven_day", "주간", u, r));
    }
    for key in ["seven_day_opus", "seven_day_fable", "fable_seven_day", "seven_day_sonnet"] {
        if let Some((u, r)) = window(key) {
            let model = ["opus", "fable", "sonnet"].into_iter().find(|m| key.contains(m)).unwrap_or("");
            windows.push(win(key, &format!("주간 · {}", model[..1].to_uppercase() + &model[1..]), u, r));
        }
    }
    Fetched::Ok(Usage { provider: "claude".into(), windows, plan, note: None, updated_at: now_ms(), stale: false })
}

// ── Codex ─────────────────────────────────────────────

pub fn codex(home: Option<&str>) -> Usage {
    let file = crate::launch::codex_account_home(home).join("auth.json");
    let Some(auth) = std::fs::read_to_string(file).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else {
        return note("codex", "ChatGPT 로그인 정보가 없어요");
    };
    let Some(token) = auth.pointer("/tokens/access_token").and_then(Value::as_str) else {
        return note("codex", "ChatGPT 구독 로그인이 아니에요");
    };
    let mut req = http()
        .get("https://chatgpt.com/backend-api/wham/usage")
        .header("Authorization", format!("Bearer {token}"))
        .header("User-Agent", "codex-cli")
        .header("OpenAI-Beta", "codex-1")
        .header("originator", "Codex Desktop");
    if let Some(acct) = auth.pointer("/tokens/account_id").and_then(Value::as_str) {
        req = req.header("ChatGPT-Account-Id", acct);
    }
    let v = match req.send() {
        Ok(r) if r.status().is_success() => match r.json::<Value>() {
            Ok(v) => v,
            Err(_) => return note("codex", "사용량 응답을 읽지 못했어요"),
        },
        Ok(r) if r.status().as_u16() == 401 => return note("codex", "Codex를 한 번 실행하면 갱신돼요"),
        Ok(r) => return note("codex", &format!("사용량 조회 실패 ({})", r.status().as_u16())),
        Err(_) => return note("codex", "사용량 서버에 연결하지 못했어요"),
    };
    let plan = v.get("plan_type").and_then(Value::as_str).map(String::from);
    let mut windows = vec![];
    for (i, key) in ["primary_window", "secondary_window"].into_iter().enumerate() {
        let Some(w) = v.pointer(&format!("/rate_limit/{key}")) else { continue };
        let Some(used) = w.get("used_percent").and_then(Value::as_f64) else { continue };
        let mins = w.get("limit_window_seconds").and_then(Value::as_f64).map(|s| (s / 60.0).ceil() as i64);
        let (id, label) = match mins {
            Some(m) if (m - 300).abs() <= 1 => ("five_hour", "5시간"),
            Some(m) if (m - 10080).abs() <= 1 => ("seven_day", "주간"),
            Some(m) if m >= 40000 => ("month", "월간"),
            Some(m) if m >= 1440 => ("day", "일간"),
            _ if i == 0 => ("five_hour", "5시간"),
            _ => ("seven_day", "주간"),
        };
        windows.push(win(id, label, used, w.get("reset_at").cloned()));
    }
    Usage { provider: "codex".into(), windows, plan, note: None, updated_at: now_ms(), stale: false }
}


// ── Antigravity (Google) ──────────────────────────────

/// `agy -p /usage --output-format json` (no model turn on agy ≥ 1.1.11).
pub fn antigravity() -> Usage {
    if crate::sys::which("agy").is_none() {
        return note("antigravity", "Antigravity가 설치돼 있지 않아요");
    }
    let mut cmd = crate::sys::command("agy");
    cmd.args(["-p", "/usage", "--output-format", "json", "--print-timeout", "20s"]).env("AGY_CLI_DISABLE_AUTO_UPDATE", "true");
    let Some(out) = output_within(&mut cmd, Duration::from_secs(30)) else { return note("antigravity", "Antigravity가 응답하지 않아요") };
    let text = String::from_utf8_lossy(&out.stdout);
    let Some(v) = text.lines().filter(|l| l.trim_start().starts_with('{')).filter_map(|l| serde_json::from_str::<Value>(l).ok()).find(|v| v.get("status").is_some()) else {
        return note("antigravity", "Google 계정으로 로그인해 주세요");
    };
    if v.get("status").and_then(Value::as_str) != Some("SUCCESS") {
        return note("antigravity", "Google 계정으로 로그인해 주세요");
    }
    // the most constrained enabled bucket per window
    let mut best: std::collections::HashMap<&str, (f64, Option<Value>)> = Default::default();
    for g in v.pointer("/command/data/groups").and_then(Value::as_array).into_iter().flatten() {
        for b in g.get("buckets").and_then(Value::as_array).into_iter().flatten() {
            if b.get("disabled").and_then(Value::as_bool) == Some(true) {
                continue;
            }
            let Some(rem) = b.get("remaining_fraction").and_then(Value::as_f64) else { continue };
            let used = ((1.0 - rem) * 100.0).round();
            let key = match b.get("window").and_then(Value::as_str) {
                Some("5h") => "five_hour",
                Some("weekly") => "seven_day",
                _ => continue,
            };
            if best.get(key).is_none_or(|(u, _)| used > *u) {
                best.insert(key, (used, b.get("reset_time").cloned()));
            }
        }
    }
    let mut windows = vec![];
    for (key, label) in [("five_hour", "5시간"), ("seven_day", "주간")] {
        if let Some((u, r)) = best.remove(key) {
            windows.push(win(key, label, u, r));
        }
    }
    Usage { provider: "antigravity".into(), windows, plan: None, note: None, updated_at: now_ms(), stale: false }
}

#[cfg(test)]
mod tests {
    use std::process::Command;
    use std::time::{Duration, Instant};

    #[cfg(unix)]
    #[test]
    fn stuck_command_is_cut_off() {
        let limit = Duration::from_millis(500);
        let start = Instant::now();
        assert!(super::output_within(Command::new("/bin/sh").args(["-c", "exec sleep 20"]), limit).is_none());
        // exits at once but leaves a child holding stdout open
        assert!(super::output_within(Command::new("/bin/sh").args(["-c", "sleep 3 & echo hi"]), limit).is_none());
        assert!(start.elapsed() < Duration::from_secs(3));
        let out = super::output_within(Command::new("/bin/sh").args(["-c", "echo hi"]), Duration::from_secs(5)).unwrap();
        assert_eq!(out.stdout, b"hi\n");
    }

    #[test]
    fn slow_or_crashed_provider_does_not_hold_back_the_others() {
        let mut got = vec![];
        super::fetch_each(
            vec![
                ("claude", Box::new(|| super::note("claude", "ok"))),
                ("codex", Box::new(|| panic!("boom"))),
                ("antigravity", Box::new(|| {
                    std::thread::sleep(Duration::from_secs(5));
                    super::note("antigravity", "late")
                })),
            ],
            Duration::from_millis(300),
            |u| got.push((u.provider, u.note.unwrap())),
        );
        assert_eq!(got[0], ("claude".to_string(), "ok".to_string()));
        assert_eq!(got.len(), 3);
        assert!(got[1..].iter().all(|(_, n)| n.contains("못 가져왔어요")));
    }

    fn tmp_cache(name: &str) -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!("prism-usage-test-{name}-{}.json", std::process::id()));
        let _ = std::fs::remove_file(&p);
        p
    }

    fn good(at: u64, used: f64) -> super::Usage {
        super::Usage { provider: "claude".into(), windows: vec![super::win("five_hour", "5시간", used, None)], plan: None, note: None, updated_at: at, stale: false }
    }

    #[test]
    fn rate_limit_keeps_last_numbers_and_waits() {
        use super::{claude_cached, Fetched};
        let path = tmp_cache("keep");
        let t0 = 1_000_000_000;
        let u = claude_cached(&path, t0, || Fetched::Ok(good(t0, 30.0)));
        assert!(!u.stale && u.windows.len() == 1);
        // another app a minute later: no request, same numbers
        let u = claude_cached(&path, t0 + 60_000, || panic!("should reuse the shared answer"));
        assert_eq!(u.windows[0].used_percent, 30.0);
        // past the fresh window the server says 429, retry after 114s
        let t1 = t0 + 5 * 60_000;
        let u = claude_cached(&path, t1, || Fetched::Later(Some(114)));
        assert!(u.stale);
        assert_eq!(u.windows[0].used_percent, 30.0);
        assert_eq!(u.updated_at, t0, "shown as of the last good fetch");
        // within Retry-After nobody asks again
        let u = claude_cached(&path, t1 + 100_000, || panic!("must wait for Retry-After"));
        assert!(u.stale && u.windows.len() == 1);
        // after it, ask again and recover
        let u = claude_cached(&path, t1 + 115_000, || Fetched::Ok(good(t1 + 115_000, 40.0)));
        assert!(!u.stale);
        assert_eq!(u.windows[0].used_percent, 40.0);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn failures_without_retry_after_back_off_longer() {
        use super::{claude_cached, load_shared, Fetched};
        let path = tmp_cache("backoff");
        let t = 2_000_000_000;
        let u = claude_cached(&path, t, || Fetched::Later(None));
        // nothing fetched yet: a plain note, no numbers
        assert!(u.windows.is_empty() && u.stale);
        assert_eq!(u.note.as_deref(), Some("잠시 뒤 다시 확인할게요"));
        assert_eq!(load_shared(&path).next_try, t + 60_000);
        let t2 = t + 60_000;
        claude_cached(&path, t2, || Fetched::Later(None));
        assert_eq!(load_shared(&path).next_try, t2 + 120_000);
        let t3 = t2 + 120_000;
        claude_cached(&path, t3, || Fetched::Later(None));
        assert_eq!(load_shared(&path).next_try, t3 + 240_000);
        // capped at 30 minutes, also for a huge Retry-After
        claude_cached(&path, t3 + 240_000, || Fetched::Later(Some(99_999)));
        assert_eq!(load_shared(&path).next_try, t3 + 240_000 + 30 * 60_000);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn screen_keeps_numbers_through_a_passing_failure() {
        let shown = good(500, 20.0);
        let blank = super::Usage { stale: true, ..super::note("claude", "잠시 뒤 다시 확인할게요") };
        let keep = super::keep_shown(Some(&shown), &blank).expect("keep the numbers");
        assert!(keep.stale && keep.windows.len() == 1);
        // a fresh answer replaces them
        assert!(super::keep_shown(Some(&shown), &good(900, 25.0)).is_none());
        // an older cached answer does not override newer status-line numbers
        let mut older = good(100, 10.0);
        older.stale = true;
        let keep = super::keep_shown(Some(&shown), &older).unwrap();
        assert_eq!(keep.windows[0].used_percent, 20.0);
        assert!(!keep.stale);
        // nothing shown yet: take what came
        assert!(super::keep_shown(None, &blank).is_none());
    }

    /// live check against the real endpoints: `cargo test usage_live -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn usage_live() {
        for u in [super::claude(None), super::codex(None)] {
            let w: Vec<String> = u.windows.iter().map(|w| format!("{} {:.0}% used (reset {:?})", w.label, w.used_percent, w.resets_at)).collect();
            println!("{:<12} plan={:?} note={:?} {:?}", u.provider, u.plan, u.note, w);
        }
    }
}
