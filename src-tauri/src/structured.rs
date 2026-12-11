//! Structured (terminal-less) agents. Instead of a TUI in a PTY, the CLI runs in a machine
//! mode and Prism reads typed events — so the UI can show a clean conversation, tool steps and
//! approval cards without ever exposing a terminal.
//!
//!   Claude Code   `claude -p --input-format stream-json --output-format stream-json`
//!                 (one long-lived process; approvals via --permission-prompt-tool → our MCP)
//!   Codex         `codex exec --json …` per turn, then `codex exec resume <thread> …`
//!                 (messages that arrive mid-turn are queued for the next turn)

use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::{Arc, Mutex, Weak};

use base64::Engine as _;
use serde::Serialize;
use serde_json::{json, Value};

use crate::sys;

/// What a driver reports back to the broker.
pub enum Event {
    /// session id the CLI assigned/confirmed
    Started(String),
    TurnStart,
    /// a complete assistant message
    Text(String),
    /// what the agent is thinking right now (reasoning it streams before acting)
    Thought(String),
    /// a tool it ran has returned its result (`id` as given with its `Tool`)
    ToolEnd { id: String },
    /// a tool the agent decided to use. `id`: it is running now and a `ToolEnd` with this id
    /// follows; None when it is already over (or belongs to a sub-agent) — nothing to wait for
    Tool { name: String, input: Value, id: Option<String> },
    TurnEnd { result: Option<String>, cost: Option<f64>, error: bool },
    Exit(Option<i32>),
    /// how many tokens the conversation held in its last request (its size right now)
    Context(u64),
    /// the tokens one turn used, for one model (`model` "" = the member's own model). `context` is
    /// the largest conversation a request of the turn sent, when the CLI reports only the turn's total
    Tokens { model: String, input: u64, output: u64, cache_read: u64, cache_write: u64, context: u64 },
}

/// Where a driver reports. Drivers may call it from inside `send`/`kill`, i.e. while their caller
/// holds locks, so a sink must never block or take those locks itself (TeamManager's queues the
/// event for its own thread).
pub type Sink = Arc<dyn Fn(Event) + Send + Sync>;

/// Photos a message names (see `attached_images`), read at send time. Empty when there are none.
pub type Images = Vec<std::path::PathBuf>;

/// The image types every structured CLI here takes (Claude, Codex and Antigravity all read these).
const IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp"];
/// The biggest photo sent inline: Claude's API refuses an image over 5 MB (the path text still says where it is).
const MAX_INLINE_IMAGE: u64 = 5 * 1024 * 1024;

/// The photos a message refers to: paths under the project's attachment folder with an image
/// extension, in the order they appear, each once. A file name may hold spaces, so a path runs to
/// the first image extension that ends a word and never across a line break.
pub fn attached_images(text: &str, attach_dir: &str) -> Images {
    let prefix = format!("{}/", attach_dir.trim_end_matches('/'));
    let mut out: Images = vec![];
    let mut rest = text;
    while let Some(i) = rest.find(&prefix) {
        let from = &rest[i..];
        // a path stops before the next attachment's path (a file that isn't a photo, say, ends there)
        let stop = from[prefix.len()..].find(&prefix).map_or(from.len(), |j| j + prefix.len());
        match image_path_end(&from[..stop]) {
            Some(end) => {
                let p = std::path::PathBuf::from(&from[..end]);
                let small = std::fs::metadata(&p).is_ok_and(|m| m.is_file() && m.len() <= MAX_INLINE_IMAGE);
                if small && !out.contains(&p) {
                    out.push(p);
                }
                rest = &from[end..];
            }
            None => rest = &from[prefix.len()..],
        }
    }
    out
}

/// Where a path that starts `s` ends: just after the first `.ext` (an image extension) that ends a word.
fn image_path_end(s: &str) -> Option<usize> {
    for (k, c) in s.char_indices() {
        if c == '\n' {
            return None;
        }
        if c != '.' {
            continue;
        }
        let word: String = s[k + 1..].chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
        if IMAGE_EXTS.contains(&word.to_ascii_lowercase().as_str()) {
            return Some(k + 1 + word.len());
        }
    }
    None
}

/// The MIME type and base64 bytes of a photo file, when it is an image type we send inline.
fn inline_image(path: &std::path::Path) -> Option<(&'static str, String)> {
    let ext = path.extension()?.to_string_lossy().to_ascii_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => return None,
    };
    let bytes = std::fs::read(path).ok()?;
    Some((mime, base64::engine::general_purpose::STANDARD.encode(bytes)))
}

pub trait Driver: Send + Sync {
    /// Send the user's (or a manager's) message as the next turn, with the photos it refers to.
    fn send(&self, text: &str, images: &[std::path::PathBuf]) -> Result<(), String>;
    fn kill(&self);
    /// Ask the agent to stop the turn it's on (best effort; `kill` follows when it doesn't).
    fn cancel(&self) {}
}

/// The last few KB of a child's stderr, plus a signal for when the drain has seen its end.
struct StderrTail {
    text: Arc<Mutex<String>>,
    /// disconnects (returns at once) when the drain thread has finished reading stderr
    done: std::sync::mpsc::Receiver<()>,
}

/// Keeps the last few KB of a child's stderr. Every piped stderr must be drained: a CLI that
/// logs more than the pipe holds (~64 KB) otherwise blocks on its next write and goes silent
/// mid-turn — no output, no exit, a turn that never ends.
fn drain_stderr(err: Option<std::process::ChildStderr>) -> StderrTail {
    let text = Arc::new(Mutex::new(String::new()));
    let (done_tx, done) = std::sync::mpsc::channel::<()>();
    if let Some(err) = err {
        let text = text.clone();
        std::thread::spawn(move || {
            let _done_tx = done_tx; // dropped when the stream ends
            for line in BufReader::new(err).lines().map_while(Result::ok) {
                let mut t = text.lock().unwrap();
                t.push_str(&line);
                t.push('\n');
                if t.len() > 4000 {
                    let mut cut = t.len() - 4000;
                    while !t.is_char_boundary(cut) {
                        cut += 1;
                    }
                    t.drain(..cut);
                }
            }
        });
    }
    StderrTail { text, done }
}

/// How long to wait for a child's stderr to finish before giving up on its last words
/// (a grandchild holding the pipe open must not hold up the turn's end).
const STDERR_SETTLE: std::time::Duration = std::time::Duration::from_secs(2);

/// The last non-empty stderr line, for "why did it stop". Call only once the process has ended:
/// it first waits (briefly) for stderr to be fully read, so the final message isn't missing.
fn last_line(tail: &StderrTail) -> Option<String> {
    let _ = tail.done.recv_timeout(STDERR_SETTLE);
    tail.text.lock().unwrap().lines().rev().map(str::trim).find(|l| !l.is_empty()).map(String::from)
}

/// Why a process ended mid-turn, in plain words.
fn exit_reason(who: &str, code: Option<i32>, tail: &StderrTail) -> String {
    let mut msg = match code {
        Some(c) => format!("{who} 프로그램이 일하던 중에 끝났어요 (코드 {c})"),
        None => format!("{who} 프로그램이 일하던 중에 끝났어요"),
    };
    if let Some(l) = last_line(tail) {
        msg += &format!(" — {}", l.chars().take(200).collect::<String>());
    }
    msg
}

/// One line in an agent's conversation, as the UI shows it.
#[derive(Serialize, serde::Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub at: u64,
    /// "in" (message to the agent) | "text" (agent said) | "tool" (agent did) | "done" | "error"
    pub kind: String,
    pub text: String,
}

// ── process plumbing ──────────────────────────────────

pub struct Spawn {
    pub program: String,
    pub args: Vec<String>,
    pub cwd: String,
    pub env: Vec<(String, String)>,
}

/// Waits between tries when the program isn't there: a CLI updating itself (Claude Code swaps
/// `~/.local/bin/claude` to a new version and deletes the old one) is gone only for a moment.
const MISSING_RETRY: [std::time::Duration; 3] =
    [std::time::Duration::from_millis(200), std::time::Duration::from_millis(600), std::time::Duration::from_millis(1500)];

/// Words a start failure carries when the program itself couldn't be found (see `cli_missing`).
const MISSING_MARK: &str = "프로그램을 찾지 못했어요";

/// Whether a start error means the CLI wasn't found (being updated, or uninstalled) — worth
/// waiting for and trying again rather than failing the card.
pub fn cli_missing(err: &str) -> bool {
    err.contains(MISSING_MARK)
}

/// The name people know a CLI by, for messages.
fn cli_label(program: &str) -> String {
    let name = std::path::Path::new(program).file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| program.into());
    match name.as_str() {
        "claude" => "Claude".into(),
        "codex" => "Codex".into(),
        "agy" => "Antigravity".into(),
        "gemini" => "Gemini".into(),
        _ => name,
    }
}

/// Starts the process. The program is looked up again on every try (never a remembered, resolved
/// path), so a CLI that updated itself is found at its new version. When it isn't there (ENOENT),
/// the search path is re-read and it is tried again a few times, briefly.
fn spawn(s: &Spawn) -> Result<Child, String> {
    spawn_with(s, &MISSING_RETRY)
}

fn spawn_with(s: &Spawn, waits: &[std::time::Duration]) -> Result<Child, String> {
    // ENOENT also comes from a missing working folder: that one waiting won't fix
    if !s.cwd.is_empty() && !std::path::Path::new(&s.cwd).is_dir() {
        return Err(format!("작업 폴더가 없어요: {}", s.cwd));
    }
    let mut tries = waits.iter();
    let mut refreshed = false;
    loop {
        match spawn_once(s) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let Some(wait) = tries.next() else {
                    let who = cli_label(&s.program);
                    return Err(format!("{who} {MISSING_MARK} — {who}가 업데이트 중일 수 있어요. 잠시 뒤 다시 시도해요 ({}: {e})", s.program));
                };
                std::thread::sleep(*wait);
                // installed somewhere new (or PATH changed): read the search path again, once
                if !refreshed && !std::path::Path::new(&s.program).is_absolute() && sys::which(&s.program).is_none() {
                    sys::refresh_path();
                    refreshed = true;
                }
            }
            Err(e) => return Err(format!("{} 실행 실패: {e}", s.program)),
            Ok(c) => return Ok(c),
        }
    }
}

fn spawn_once(s: &Spawn) -> std::io::Result<Child> {
    let mut cmd = sys::command(&s.program);
    cmd.args(&s.args).current_dir(&s.cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    // run as a top-level session even if Prism itself was launched from inside one
    for (k, _) in std::env::vars() {
        // (and never let Antigravity fall back to a billed API key)
        if k == "CLAUDECODE" || k.starts_with("CLAUDE_CODE_") || k == "CLAUDE_PID" || k == "CLAUDE_EFFORT" || k == "GEMINI_API_KEY" || k == "GOOGLE_API_KEY" {
            cmd.env_remove(&k);
        }
    }
    for (k, v) in &s.env {
        cmd.env(k, v);
    }
    cmd.spawn()
}

/// Waits for a driver's process to end without holding its lock (a blocking `wait()` under the
/// lock would also block `kill()` — the stop button — until the process exits on its own).
/// Polls `try_wait`; gives up when the driver itself is gone (its `Drop` reaps the process).
fn reap<T>(weak: &Weak<T>, child: impl Fn(&T) -> &Mutex<Child>) -> Option<i32> {
    loop {
        let me = weak.upgrade()?;
        match child(&me).lock().unwrap().try_wait() {
            Ok(Some(st)) => return st.code(),
            Err(_) => return None,
            Ok(None) => {}
        }
        drop(me);
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
}

/// Kill and reap on drop, so a dropped driver never leaves a zombie process behind.
fn reap_on_drop(child: &mut Child) {
    if let Ok(None) = child.try_wait() {
        let _ = sys::kill_tree(child);
        let _ = child.wait();
    }
}

// ── Claude Code (stream-json) ─────────────────────────

pub struct Claude {
    stdin: Mutex<Option<ChildStdin>>,
    child: Mutex<Child>,
    /// a turn was sent and its `result` hasn't come yet
    busy: Arc<std::sync::atomic::AtomicBool>,
}

impl Claude {
    pub fn start(s: Spawn, sink: Sink) -> Result<Arc<Self>, String> {
        let mut child = spawn(&s)?;
        let stdin = child.stdin.take();
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let stderr = child.stderr.take();
        let busy = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let me = Arc::new(Self { stdin: Mutex::new(stdin), child: Mutex::new(child), busy: busy.clone() });

        // stderr: keep the tail for error reporting
        let tail = drain_stderr(stderr);

        let weak = Arc::downgrade(&me);
        std::thread::spawn(move || {
            // the model of the latest assistant message (the turn's total carries no model when it names none)
            let mut model = String::new();
            // the process's running token counts per model, as of the last turn (see claude_tokens)
            let mut seen = std::collections::HashMap::new();
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
                match v.get("type").and_then(Value::as_str) {
                    Some("system") if v.get("subtype").and_then(Value::as_str) == Some("init") => {
                        if let Some(id) = v.get("session_id").and_then(Value::as_str) {
                            sink(Event::Started(id.into()));
                        }
                    }
                    Some("assistant") => {
                        if let Some(m) = v.pointer("/message/model").and_then(Value::as_str) {
                            model = m.to_string();
                        }
                        if let (Some(u), true) = (v.pointer("/message/usage"), v.get("parent_tool_use_id").is_none_or(Value::is_null)) {
                            let n: u64 = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"].iter().filter_map(|k| u.get(k).and_then(Value::as_u64)).sum();
                            if n > 0 {
                                sink(Event::Context(n));
                            }
                        }
                        // a sub-agent's (Agent/Task tool) own steps: shown, but its outer tool is what runs
                        let outer = v.get("parent_tool_use_id").is_none_or(Value::is_null);
                        for block in v.pointer("/message/content").and_then(Value::as_array).into_iter().flatten() {
                            match block.get("type").and_then(Value::as_str) {
                                Some("text") => {
                                    let t = block.get("text").and_then(Value::as_str).unwrap_or("").trim();
                                    if !t.is_empty() {
                                        sink(Event::Text(t.into()));
                                    }
                                }
                                Some("thinking") => {
                                    let t = block.get("thinking").and_then(Value::as_str).unwrap_or("").trim();
                                    if !t.is_empty() {
                                        sink(Event::Thought(t.into()));
                                    }
                                }
                                Some("tool_use") => sink(Event::Tool {
                                    name: block.get("name").and_then(Value::as_str).unwrap_or("").into(),
                                    input: block.get("input").cloned().unwrap_or(Value::Null),
                                    id: block.get("id").and_then(Value::as_str).filter(|_| outer).map(String::from),
                                }),
                                _ => {}
                            }
                        }
                    }
                    // tool results: only the main conversation's end its tools (a sub-agent's don't)
                    Some("user") if v.get("parent_tool_use_id").is_none_or(Value::is_null) => {
                        for block in v.pointer("/message/content").and_then(Value::as_array).into_iter().flatten() {
                            if block.get("type").and_then(Value::as_str) == Some("tool_result") {
                                if let Some(id) = block.get("tool_use_id").and_then(Value::as_str) {
                                    sink(Event::ToolEnd { id: id.into() });
                                }
                            }
                        }
                    }
                    Some("result") => {
                        busy.store(false, std::sync::atomic::Ordering::SeqCst);
                        for ev in claude_tokens(&v, &model, &mut seen) {
                            sink(ev);
                        }
                        let error = v.get("is_error").and_then(Value::as_bool).unwrap_or(false);
                        let mut result = v.get("result").and_then(Value::as_str).map(String::from);
                        if error && result.as_deref().is_none_or(|r| r.trim().is_empty()) {
                            // an error result without a message still says what kind it was
                            result = v.get("subtype").and_then(Value::as_str).map(|s| format!("Claude가 오류로 끝났어요 ({s})"));
                        }
                        sink(Event::TurnEnd { result, cost: v.get("total_cost_usd").and_then(Value::as_f64), error })
                    }
                    _ => {}
                }
            }
            let code = reap(&weak, |m: &Claude| &m.child);
            // died mid-turn: the turn ends here, with the reason (otherwise it'd show "working" forever)
            if busy.swap(false, std::sync::atomic::Ordering::SeqCst) {
                sink(Event::TurnEnd { result: Some(exit_reason("Claude", code, &tail)), cost: None, error: true });
            } else if code.is_some_and(|c| c != 0) {
                if let Some(l) = last_line(&tail) {
                    sink(Event::Text(format!("⚠ {l}")));
                }
            }
            sink(Event::Exit(code));
        });
        Ok(me)
    }
}

/// The tokens of a finished Claude turn, one event per model.
///
/// `modelUsage` counts from the start of the process, not the turn: one `claude` process runs many turns,
/// so this turn is the change since the last result (`seen` keeps the last counts per model). Without
/// `modelUsage`, the turn's own `usage` is used as the total.
fn claude_tokens(v: &Value, model: &str, seen: &mut std::collections::HashMap<String, [u64; 4]>) -> Vec<Event> {
    let n = |u: &Value, k: &str| u.get(k).and_then(Value::as_u64).unwrap_or(0);
    if let Some(models) = v.get("modelUsage").and_then(Value::as_object) {
        let mut out = Vec::new();
        for (name, u) in models {
            let now = [n(u, "inputTokens"), n(u, "outputTokens"), n(u, "cacheReadInputTokens"), n(u, "cacheCreationInputTokens")];
            let before = seen.insert(name.clone(), now).unwrap_or([0; 4]);
            let d = |i: usize| now[i].saturating_sub(before[i]);
            if (0..4).any(|i| d(i) > 0) {
                out.push(Event::Tokens { model: name.clone(), input: d(0), output: d(1), cache_read: d(2), cache_write: d(3), context: 0 });
            }
        }
        return out;
    }
    match v.get("usage") {
        Some(u) => vec![Event::Tokens {
            model: model.to_string(),
            input: n(u, "input_tokens"),
            output: n(u, "output_tokens"),
            cache_read: n(u, "cache_read_input_tokens"),
            cache_write: n(u, "cache_creation_input_tokens"),
            context: 0,
        }],
        None => vec![],
    }
}

/// Claude's user message content: the plain text when there is no photo (as before), else the text
/// and one `image` block per photo it could read.
fn claude_content(text: &str, images: &[std::path::PathBuf]) -> Value {
    let blocks: Vec<Value> = images
        .iter()
        .filter_map(|p| inline_image(p))
        .map(|(mime, data)| json!({ "type": "image", "source": { "type": "base64", "media_type": mime, "data": data } }))
        .collect();
    if blocks.is_empty() {
        return json!(text);
    }
    let mut content = vec![json!({ "type": "text", "text": text })];
    content.extend(blocks);
    Value::Array(content)
}

impl Driver for Claude {
    fn send(&self, text: &str, images: &[std::path::PathBuf]) -> Result<(), String> {
        let mut g = self.stdin.lock().unwrap();
        let w = g.as_mut().ok_or("에이전트가 종료됐어요")?;
        let msg = json!({ "type": "user", "message": { "role": "user", "content": claude_content(text, images) } });
        writeln!(w, "{msg}").map_err(|e| e.to_string())?;
        w.flush().map_err(|e| e.to_string())?;
        self.busy.store(true, std::sync::atomic::Ordering::SeqCst);
        Ok(())
    }

    fn kill(&self) {
        self.stdin.lock().unwrap().take(); // EOF lets it finish cleanly
        let _ = sys::kill_tree(&mut self.child.lock().unwrap());
    }

    fn cancel(&self) {
        let mut g = self.stdin.lock().unwrap();
        if let Some(w) = g.as_mut() {
            let msg = json!({ "type": "control_request", "request_id": "prism-cancel", "request": { "subtype": "interrupt" } });
            let _ = writeln!(w, "{msg}").and_then(|_| w.flush());
        }
    }
}

// ── Codex (exec --json, one process per turn) ─────────

/// One message waiting for, or running as, a Codex turn: its text and the photos it refers to.
#[derive(Clone)]
struct Turn {
    text: String,
    images: Images,
}

/// The argv of one `codex exec` turn. `head` is `exec` (+ its options) for a new conversation, or
/// `exec resume` (+ options) with `thread` for a saved one. Each photo goes in with `-i`, then `--`
/// so the prompt is never read as a photo name. No photos = the argv as it was before.
fn codex_turn_argv(mut head: Vec<String>, thread: Option<String>, turn: &Turn) -> Vec<String> {
    for img in &turn.images {
        head.extend(["-i".into(), img.to_string_lossy().into_owned()]);
    }
    if !turn.images.is_empty() {
        head.push("--".into());
    }
    head.extend(thread);
    head.push(turn.text.clone());
    head
}

pub struct Codex {
    program: String,
    first_args: Mutex<Vec<String>>,
    resume_args: Mutex<Vec<String>>,
    /// models to try when the plan doesn't allow the chosen one
    fallbacks: Mutex<std::collections::VecDeque<String>>,
    current: Mutex<Option<Turn>>,
    cwd: String,
    env: Vec<(String, String)>,
    sink: Sink,
    thread: Mutex<Option<String>>,
    queue: Mutex<std::collections::VecDeque<Turn>>,
    running: Mutex<Option<Child>>,
    killed: std::sync::atomic::AtomicBool,
    /// what a brand-new conversation needs to pick up the work (the card) when the saved one is gone
    fresh_context: Mutex<Option<String>>,
}

/// Codex can't find the saved conversation it was asked to continue (its rollout file is gone, or
/// lives under another account's CODEX_HOME): "thread/resume failed: no rollout found for thread id …".
pub fn codex_thread_lost(msg: &str) -> bool {
    let m = msg.to_lowercase();
    m.contains("no rollout found") || m.contains("thread/resume failed") || m.contains("thread not found")
}

impl Codex {
    pub fn new(s: Spawn, resume_args: Vec<String>, fallbacks: Vec<String>, sink: Sink) -> Arc<Self> {
        Arc::new(Self {
            program: s.program,
            first_args: Mutex::new(s.args),
            resume_args: Mutex::new(resume_args),
            fallbacks: Mutex::new(fallbacks.into()),
            current: Mutex::new(None),
            cwd: s.cwd,
            env: s.env,
            sink,
            thread: Mutex::new(None),
            queue: Mutex::new(Default::default()),
            running: Mutex::new(None),
            killed: Default::default(),
            fresh_context: Mutex::new(None),
        })
    }

    /// Start the next queued turn if nothing is running.
    fn pump(self: &Arc<Self>) {
        let mut running = self.running.lock().unwrap();
        if running.is_some() || self.killed.load(std::sync::atomic::Ordering::Relaxed) {
            return;
        }
        let Some(turn) = self.queue.lock().unwrap().pop_front() else { return };
        *self.current.lock().unwrap() = Some(turn.clone());
        let args = match self.thread.lock().unwrap().clone() {
            Some(id) => codex_turn_argv([vec!["exec".to_string(), "resume".to_string()], self.resume_args.lock().unwrap().clone()].concat(), Some(id), &turn),
            None => codex_turn_argv([vec!["exec".to_string()], self.first_args.lock().unwrap().clone()].concat(), None, &turn),
        };
        let spawned = spawn(&Spawn { program: self.program.clone(), args, cwd: self.cwd.clone(), env: self.env.clone() });
        let mut child = match spawned {
            Ok(c) => c,
            Err(e) => {
                (self.sink)(Event::TurnEnd { result: Some(e), cost: None, error: true });
                return;
            }
        };
        drop(child.stdin.take());
        let stdout = child.stdout.take();
        let tail = drain_stderr(child.stderr.take());
        *running = Some(child);
        drop(running);
        (self.sink)(Event::TurnStart);

        let me = self.clone();
        std::thread::spawn(move || {
            let mut last_text: Option<String> = None;
            let mut ended = false;
            // items seen starting (a command running now): their completion ends them
            let mut started: std::collections::HashSet<String> = Default::default();
            // stream events as they arrive
            for line in stdout.map(BufReader::new).into_iter().flat_map(|r| r.lines().map_while(Result::ok)) {
                let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
                let s = |p: &str| v.pointer(p).and_then(Value::as_str).map(String::from);
                match v.get("type").and_then(Value::as_str) {
                    Some("thread.started") => {
                        if let Some(id) = s("/thread_id") {
                            *me.thread.lock().unwrap() = Some(id.clone());
                            (me.sink)(Event::Started(id));
                        }
                    }
                    Some("item.started") => {
                        if let (Some("command_execution" | "mcp_tool_call"), Some(id)) = (v.pointer("/item/type").and_then(Value::as_str), s("/item/id")) {
                            let input = match s("/item/command") {
                                Some(c) => json!({ "command": c }),
                                None => json!({ "server": s("/item/server").unwrap_or_default(), "tool": s("/item/tool").unwrap_or_default() }),
                            };
                            let name = if v.pointer("/item/type").and_then(Value::as_str) == Some("command_execution") { "shell".to_string() } else { s("/item/tool").unwrap_or_else(|| "도구".into()) };
                            started.insert(id.clone());
                            (me.sink)(Event::Tool { name, input, id: Some(id) });
                        }
                    }
                    Some("item.completed") if s("/item/id").is_some_and(|id| started.remove(&id)) => {
                        (me.sink)(Event::ToolEnd { id: s("/item/id").unwrap_or_default() });
                    }
                    Some("item.completed") => match v.pointer("/item/type").and_then(Value::as_str) {
                        Some("agent_message") => {
                            if let Some(t) = s("/item/text").filter(|t| !t.trim().is_empty()) {
                                last_text = Some(t.clone());
                                (me.sink)(Event::Text(t));
                            }
                        }
                        Some("reasoning") => {
                            if let Some(t) = s("/item/text").filter(|t| !t.trim().is_empty()) {
                                (me.sink)(Event::Thought(t));
                            }
                        }
                        Some("command_execution") => (me.sink)(Event::Tool { name: "shell".into(), input: json!({ "command": s("/item/command").unwrap_or_default() }), id: None }),
                        Some("file_change") => {
                            let path = v.pointer("/item/changes/0/path").and_then(Value::as_str).unwrap_or("").to_string();
                            (me.sink)(Event::Tool { name: "apply_patch".into(), input: json!({ "file_path": path }), id: None })
                        }
                        Some("web_search") => (me.sink)(Event::Tool { name: "WebSearch".into(), input: json!({ "query": s("/item/query").unwrap_or_default() }), id: None }),
                        _ => {}
                    },
                    Some("turn.completed") => {
                        ended = true;
                        // `input_tokens` counts the cached part too: split it so the parts add up like Claude's
                        if let Some(u) = v.get("usage") {
                            let n = |k: &str| u.get(k).and_then(Value::as_u64).unwrap_or(0);
                            let (input, cache_read, cache_write) = (n("input_tokens"), n("cached_input_tokens"), n("cache_write_input_tokens"));
                            (me.sink)(Event::Tokens {
                                model: me.model().unwrap_or_default(),
                                input: input.saturating_sub(cache_read + cache_write),
                                output: n("output_tokens"),
                                cache_read,
                                cache_write,
                                context: input,
                            });
                        }
                        (me.sink)(Event::TurnEnd { result: last_text.take(), cost: None, error: false });
                    }
                    Some("turn.failed") | Some("error") => {
                        if !ended {
                            ended = true;
                            let msg = s("/error/message").or_else(|| s("/message")).unwrap_or_else(|| "알 수 없는 오류".into());
                            // the saved conversation is gone: quietly start a new one with the same message
                            if codex_thread_lost(&msg) && me.start_over() {
                                continue;
                            }
                            // the plan doesn't include this model: switch to the next one and retry
                            if msg.contains("not supported") && me.switch_model() {
                                let next = me.model().unwrap_or_default();
                                (me.sink)(Event::Text(format!("⚠ 지금 요금제에서 쓸 수 없는 모델이라 {next}(으)로 바꿔서 다시 할게요.")));
                                if let Some(t) = me.current.lock().unwrap().clone() {
                                    me.queue.lock().unwrap().push_front(t);
                                }
                                continue;
                            }
                            (me.sink)(Event::TurnEnd { result: Some(msg), cost: None, error: true });
                        }
                    }
                    _ => {}
                }
            }
            let child = me.running.lock().unwrap().take();
            let code = child.and_then(|mut c| c.wait().ok()).and_then(|s| s.code());
            if !ended && !me.killed.load(std::sync::atomic::Ordering::Relaxed) {
                let _ = tail.done.recv_timeout(STDERR_SETTLE);
                let lost = codex_thread_lost(&tail.text.lock().unwrap());
                if lost && me.start_over() {
                    me.pump();
                    return;
                }
                let why = if code == Some(0) && last_line(&tail).is_none() { "Codex가 응답 없이 끝났어요".to_string() } else { exit_reason("Codex", code, &tail) };
                (me.sink)(Event::TurnEnd { result: Some(why), cost: None, error: true });
            }
            me.pump();
        });
    }
}

impl Codex {
    /// Pick up an earlier conversation: the next turn runs `exec resume <thread>`.
    pub fn continue_thread(&self, thread: &str) {
        *self.thread.lock().unwrap() = Some(thread.to_string());
    }

    /// What to tell a new conversation if the saved one turns out to be gone (see `start_over`).
    pub fn set_fresh_context(&self, text: String) {
        *self.fresh_context.lock().unwrap() = Some(text);
    }

    /// The turn tried to continue a conversation Codex no longer has: forget it and queue the same
    /// message again as the first one of a new conversation, led by the card so the work carries on.
    /// False when there was no saved conversation (a real failure, shown as one).
    fn start_over(&self) -> bool {
        if self.thread.lock().unwrap().take().is_none() {
            return false;
        }
        let Some(turn) = self.current.lock().unwrap().clone() else { return true };
        let note = "(이전 대화 기록을 찾을 수 없어서 새 대화로 이어서 해요. 지금까지 한 일은 이 폴더의 파일과 git 기록에 있어요.)";
        let text = match self.fresh_context.lock().unwrap().take() {
            Some(ctx) => format!("{ctx}\n\n{note}\n\n{}", turn.text),
            None => format!("{note}\n\n{}", turn.text),
        };
        self.queue.lock().unwrap().push_front(Turn { text, images: turn.images });
        true
    }

    fn model(&self) -> Option<String> {
        let a = self.first_args.lock().unwrap();
        a.iter().position(|x| x == "-m").and_then(|i| a.get(i + 1).cloned())
    }

    /// Use the next fallback model for every later turn. False when none are left.
    fn switch_model(&self) -> bool {
        let Some(next) = self.fallbacks.lock().unwrap().pop_front() else { return false };
        for args in [&self.first_args, &self.resume_args] {
            let mut a = args.lock().unwrap();
            match a.iter().position(|x| x == "-m") {
                Some(i) if i + 1 < a.len() => a[i + 1] = next.clone(),
                _ => a.extend(["-m".to_string(), next.clone()]),
            }
        }
        true
    }
}

/// `Arc<Codex>` is the driver (it needs to re-arm itself between turns).
pub struct CodexHandle(pub Arc<Codex>);

impl Driver for CodexHandle {
    fn send(&self, text: &str, images: &[std::path::PathBuf]) -> Result<(), String> {
        if self.0.killed.load(std::sync::atomic::Ordering::Relaxed) {
            return Err("에이전트가 종료됐어요".into());
        }
        self.0.queue.lock().unwrap().push_back(Turn { text: text.to_string(), images: images.to_vec() });
        self.0.pump();
        Ok(())
    }

    fn kill(&self) {
        self.0.killed.store(true, std::sync::atomic::Ordering::Relaxed);
        self.0.queue.lock().unwrap().clear();
        if let Some(c) = self.0.running.lock().unwrap().as_mut() {
            let _ = sys::kill_tree(c);
        }
        (self.0.sink)(Event::Exit(Some(0)));
    }
}

// ── Antigravity (ACP over stdio) ──────────────────────

/// What an ACP session needs at `session/new`.
pub struct AcpSetup {
    pub cwd: String,
    pub system: String,
    /// stdio MCP server: our own executable in `--mcp-bridge <url>` mode
    pub bridge: (String, Vec<String>),
    pub model: String,
    /// load this earlier session instead of creating one
    pub resume: Option<String>,
    /// the team lets members drive Chrome: this session also gets the chrome-devtools MCP server
    pub chrome: bool,
    /// design engines (figcraft, deckcraft): stdio servers, each `(name, command, args)` — Prism's
    /// bridge in `--mcp-bridge <engine url>` mode. Empty unless the member does design work.
    pub engines: Vec<(String, String, Vec<String>)>,
    /// reasoning effort for the session ("" = Antigravity's default); set only if it offers that level
    pub effort: String,
}

impl AcpSetup {
    /// The MCP servers of this session: Prism's bridge, the design engines, plus chrome-devtools when Chrome is on.
    pub(crate) fn mcp_servers(&self) -> Value {
        let mut servers = vec![json!({ "name": "prism", "command": self.bridge.0, "args": self.bridge.1, "env": [] })];
        for (name, command, args) in &self.engines {
            servers.push(json!({ "name": name, "command": command, "args": args, "env": [] }));
        }
        if self.chrome {
            let (command, args) = crate::launch::chrome_mcp();
            servers.push(json!({ "name": crate::launch::CHROME_MCP_NAME, "command": command, "args": args, "env": [] }));
        }
        Value::Array(servers)
    }

    /// The part of `session/new` and `session/load` that is the same for both: the system prompt
    /// and the stdio MCP servers. Sent once per session (not per turn).
    fn session_params(&self) -> Value {
        json!({
            "cwd": self.cwd,
            "mcpServers": self.mcp_servers(),
            "_meta": { "antigravity": { "systemPrompt": { "append": self.system }, "disabledTools": ["run_workflow"] } },
        })
    }
}

/// Blocks until the person answers an approval card; true = allow.
pub type Ask = Arc<dyn Fn(String, Value) -> bool + Send + Sync>;

pub struct Acp {
    stdin: Mutex<Option<ChildStdin>>,
    child: Mutex<Child>,
    session: Mutex<Option<String>>,
    busy: std::sync::atomic::AtomicBool,
    /// id of the `session/prompt` request in flight: its answer (result *or* error) ends the turn
    prompt: Mutex<Option<u64>>,
    queue: Mutex<std::collections::VecDeque<Turn>>,
    next_id: std::sync::atomic::AtomicU64,
    /// the agent said in `initialize` that its prompts take images (`promptCapabilities.image`)
    image_ok: std::sync::atomic::AtomicBool,
    sink: Sink,
}

/// The `session/prompt` content blocks of a turn: its text, then one `image` block per photo when
/// the agent takes images (else the photos stay only as paths in the text).
fn acp_prompt(turn: &Turn, image_ok: bool) -> Value {
    let mut blocks = vec![json!({ "type": "text", "text": turn.text })];
    if image_ok {
        for p in &turn.images {
            if let Some((mime, data)) = inline_image(p) {
                blocks.push(json!({ "type": "image", "data": data, "mimeType": mime }));
            }
        }
    }
    Value::Array(blocks)
}

/// The thought levels (reasoning effort) a session offers, from its `configOptions` (`thought_level`).
fn thought_levels(session: &Value) -> Vec<String> {
    session
        .get("configOptions")
        .and_then(Value::as_array)
        .and_then(|opts| opts.iter().find(|o| o.get("id").and_then(Value::as_str) == Some("thought_level")))
        .and_then(|o| o.get("options").and_then(Value::as_array))
        .map(|v| v.iter().filter_map(|x| x.get("value").and_then(Value::as_str).map(String::from)).collect())
        .unwrap_or_default()
}

/// A JSON-RPC id as we got it: agents may use numbers or strings, and a reply must echo it as-is.
fn rpc_id(v: &Value) -> Option<Value> {
    v.get("id").filter(|i| i.is_number() || i.is_string()).cloned()
}

impl Acp {
    fn write(&self, msg: &Value) -> Result<(), String> {
        let mut g = self.stdin.lock().unwrap();
        let w = g.as_mut().ok_or("에이전트가 종료됐어요")?;
        writeln!(w, "{msg}").map_err(|e| e.to_string())?;
        w.flush().map_err(|e| e.to_string())
    }

    fn request(&self, method: &str, params: Value) -> Result<u64, String> {
        let id = self.next_id.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        self.write(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))?;
        Ok(id)
    }

    /// End the running turn (whatever ended it) and move on to the next queued prompt.
    fn finish(&self, result: Option<String>, error: bool) {
        *self.prompt.lock().unwrap() = None;
        self.busy.store(false, std::sync::atomic::Ordering::SeqCst);
        (self.sink)(Event::TurnEnd { result, cost: None, error });
        self.pump();
    }

    /// Send the next queued prompt when the session is ready and idle.
    fn pump(&self) {
        let Some(sid) = self.session.lock().unwrap().clone() else { return };
        if self.busy.swap(true, std::sync::atomic::Ordering::SeqCst) {
            return;
        }
        let Some(turn) = self.queue.lock().unwrap().pop_front() else {
            self.busy.store(false, std::sync::atomic::Ordering::SeqCst);
            return;
        };
        (self.sink)(Event::TurnStart);
        // hold the slot while writing so a fast reply can't arrive before we know its id
        let mut slot = self.prompt.lock().unwrap();
        let prompt = acp_prompt(&turn, self.image_ok.load(std::sync::atomic::Ordering::SeqCst));
        match self.request("session/prompt", json!({ "sessionId": sid, "prompt": prompt })) {
            Ok(id) => *slot = Some(id),
            Err(e) => {
                drop(slot);
                self.busy.store(false, std::sync::atomic::Ordering::SeqCst);
                (self.sink)(Event::TurnEnd { result: Some(e), cost: None, error: true });
            }
        }
    }

    pub fn start(s: Spawn, setup: AcpSetup, sink: Sink, ask: Ask) -> Result<Arc<Self>, String> {
        let mut child = spawn(&s)?;
        let stdin = child.stdin.take();
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let tail = drain_stderr(child.stderr.take());
        let me = Arc::new(Self {
            stdin: Mutex::new(stdin),
            child: Mutex::new(child),
            session: Mutex::new(None),
            busy: Default::default(),
            prompt: Mutex::new(None),
            queue: Mutex::new(Default::default()),
            next_id: std::sync::atomic::AtomicU64::new(1),
            image_ok: Default::default(),
            sink: sink.clone(),
        });
        let init = me.request(
            "initialize",
            json!({ "protocolVersion": 1, "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false } }),
        )?;

        let weak = Arc::downgrade(&me);
        std::thread::spawn(move || {
            let mut new_session_id: Option<u64> = None;
            let mut set_model_id: Option<u64> = None;
            let mut loading = setup.resume.is_some(); // replayed history while loading: don't re-show it
            let mut fell_back = false; // the saved session couldn't be loaded: a new one was made instead
            let mut text = String::new();
            let flush = |text: &mut String, me: &Acp| {
                let t = text.trim().to_string();
                text.clear();
                if !t.is_empty() {
                    (me.sink)(Event::Text(t.clone()));
                }
                t
            };
            let mut last_text = String::new();
            let mut thought = String::new();
            let mut thought_sent = std::time::Instant::now();
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                let Some(me) = weak.upgrade() else { break };
                let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
                let rid = rpc_id(&v);
                let id = rid.as_ref().and_then(Value::as_u64);
                let method = v.get("method").and_then(Value::as_str).map(String::from);
                match (rid, method.as_deref()) {
                    // our requests' responses
                    (Some(_), None) => {
                        let Some(id) = id else { continue };
                        let is_prompt = *me.prompt.lock().unwrap() == Some(id);
                        if let Some(err) = v.get("error") {
                            let mut msg = err.get("message").and_then(Value::as_str).unwrap_or("오류").to_string();
                            if let Some(d) = err.get("data").and_then(|d| d.as_str().map(String::from).or_else(|| d.get("message").and_then(Value::as_str).map(String::from))) {
                                msg += &format!(" ({d})");
                            }
                            if Some(id) == set_model_id {
                                // the chosen model isn't available: carry on with Antigravity's default
                                (me.sink)(Event::Text(format!("⚠ 고른 모델을 쓸 수 없어 기본 모델로 진행해요 ({msg})")));
                                continue;
                            }
                            let hint = if msg.to_lowercase().contains("auth") { " (계정에서 Google 로그인이 필요해요)" } else { "" };
                            let why = format!("{msg}{hint}");
                            if is_prompt {
                                flush(&mut text, &me); // whatever it had said still shows
                                last_text.clear();
                                me.finish(Some(why), true);
                            } else if Some(id) == new_session_id && setup.resume.is_some() && !fell_back {
                                // the saved conversation is gone (or can't be loaded): start a new one.
                                // Messages already queued go to it; the first turn then runs without the old history.
                                fell_back = true;
                                loading = false;
                                (me.sink)(Event::Text(format!("⚠ 이전 대화를 불러오지 못해 새 대화로 이어서 해요 ({msg})")));
                                new_session_id = me.request("session/new", setup.session_params()).ok();
                            } else if id == init || Some(id) == new_session_id {
                                // no session, so nothing could ever run: say why and stop the process
                                (me.sink)(Event::TurnEnd { result: Some(format!("Antigravity를 시작하지 못했어요: {why}")), cost: None, error: true });
                                me.kill();
                            } else {
                                (me.sink)(Event::Text(format!("⚠ {why}")));
                            }
                            continue;
                        }
                        if id == init {
                            let images = v.pointer("/result/agentCapabilities/promptCapabilities/image").and_then(Value::as_bool).unwrap_or(false);
                            me.image_ok.store(images, std::sync::atomic::Ordering::SeqCst);
                            let mut params = setup.session_params();
                            let method = match &setup.resume {
                                Some(sid) => {
                                    params["sessionId"] = json!(sid);
                                    "session/load"
                                }
                                None => "session/new",
                            };
                            new_session_id = me.request(method, params).ok();
                        } else if Some(id) == new_session_id {
                            // session/new answers with the id; session/load answers without one
                            loading = false;
                            let sid = v.pointer("/result/sessionId").and_then(Value::as_str).map(String::from).or_else(|| setup.resume.clone());
                            if let Some(sid) = sid.as_deref() {
                                *me.session.lock().unwrap() = Some(sid.to_string());
                                (me.sink)(Event::Started(sid.to_string()));
                                if !setup.model.is_empty() {
                                    set_model_id = me.request("session/set_model", json!({ "sessionId": sid, "modelId": setup.model })).ok();
                                }
                                // reasoning effort: only a level this session offers (a loaded session lists none: just try it)
                                if !setup.effort.is_empty() {
                                    let levels = thought_levels(v.get("result").unwrap_or(&Value::Null));
                                    if levels.is_empty() || levels.contains(&setup.effort) {
                                        let _ = me.request("session/set_config_option", json!({ "sessionId": sid, "configId": "thought_level", "value": setup.effort }));
                                    } else {
                                        (me.sink)(Event::Text(format!("⚠ 이 추론 강도({})는 Antigravity에 없어 기본 강도로 진행해요 (고를 수 있는 것: {})", setup.effort, levels.join(", "))));
                                    }
                                }
                                me.pump();
                            }
                        } else if is_prompt || v.pointer("/result/stopReason").is_some() {
                            // a prompt turn finished
                            let t = flush(&mut text, &me);
                            if !t.is_empty() {
                                last_text = t;
                            }
                            let stop = v.pointer("/result/stopReason").and_then(Value::as_str).unwrap_or("end_turn");
                            let result = std::mem::take(&mut last_text);
                            match stop {
                                "end_turn" | "cancelled" => me.finish(Some(result), false),
                                "refusal" => me.finish(Some("에이전트가 이 요청을 거절했어요".into()), true),
                                // max_tokens, max_turn_requests…: it stopped short, say so
                                other if result.is_empty() => me.finish(Some(format!("에이전트가 중간에 멈췄어요 ({other})")), true),
                                _ => me.finish(Some(result), false),
                            }
                        }
                    }
                    // streaming updates (skipped while session/load replays old history)
                    (None, Some("session/update")) if loading => {}
                    (None, Some("session/update")) => {
                        let u = v.pointer("/params/update").cloned().unwrap_or(Value::Null);
                        match u.get("sessionUpdate").and_then(Value::as_str) {
                            Some("agent_thought_chunk") => {
                                if let Some(t) = u.pointer("/content/text").and_then(Value::as_str) {
                                    thought.push_str(t);
                                    if thought_sent.elapsed() > std::time::Duration::from_millis(300) {
                                        thought_sent = std::time::Instant::now();
                                        (me.sink)(Event::Thought(thought.trim().to_string()));
                                    }
                                }
                            }
                            Some("agent_message_chunk") => {
                                if !thought.is_empty() {
                                    (me.sink)(Event::Thought(std::mem::take(&mut thought).trim().to_string()));
                                }
                                if let Some(t) = u.pointer("/content/text").and_then(Value::as_str) {
                                    text.push_str(t);
                                }
                            }
                            Some("tool_call") => {
                                if !thought.is_empty() {
                                    (me.sink)(Event::Thought(std::mem::take(&mut thought).trim().to_string()));
                                }
                                let t = flush(&mut text, &me);
                                if !t.is_empty() {
                                    last_text = t;
                                }
                                let title = u.get("title").and_then(Value::as_str).unwrap_or("작업").to_string();
                                if !title.to_lowercase().contains("prism") {
                                    // a call already reported over (or with no id) isn't waited on
                                    let done = matches!(u.get("status").and_then(Value::as_str), Some("completed" | "failed"));
                                    let id = u.get("toolCallId").and_then(Value::as_str).filter(|_| !done).map(String::from);
                                    (me.sink)(Event::Tool { name: title, input: u.get("rawInput").cloned().unwrap_or(Value::Null), id });
                                }
                            }
                            Some("tool_call_update") if matches!(u.get("status").and_then(Value::as_str), Some("completed" | "failed")) => {
                                if let Some(id) = u.get("toolCallId").and_then(Value::as_str) {
                                    (me.sink)(Event::ToolEnd { id: id.into() });
                                }
                            }
                            _ => {}
                        }
                    }
                    // the agent asks us something (its ids may be strings: echo them back as given)
                    (Some(rid), Some("session/request_permission")) => {
                        let params = v.get("params").cloned().unwrap_or(Value::Null);
                        let title = params.pointer("/toolCall/title").and_then(Value::as_str).unwrap_or("도구 사용").to_string();
                        let raw = params.pointer("/toolCall/rawInput").cloned().unwrap_or(Value::Null);
                        let options = params.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
                        let pick = |kinds: &[&str]| {
                            options.iter().find(|o| kinds.contains(&o.get("kind").and_then(Value::as_str).unwrap_or(""))).and_then(|o| o.get("optionId").cloned())
                        };
                        let (allow, reject) = (pick(&["allow_once", "allow_always"]), pick(&["reject_once", "reject_always"]));
                        let ask = ask.clone();
                        let me2 = me.clone();
                        std::thread::spawn(move || {
                            // a panicking approval path must still answer, or the agent waits forever
                            let ok = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| ask(title, raw))).unwrap_or(false);
                            let outcome = match (ok, allow, reject) {
                                (true, Some(o), _) | (false, _, Some(o)) => json!({ "outcome": "selected", "optionId": o }),
                                _ => json!({ "outcome": "cancelled" }),
                            };
                            let _ = me2.write(&json!({ "jsonrpc": "2.0", "id": rid, "result": { "outcome": outcome } }));
                        });
                    }
                    // anything else it asks (fs/terminal we didn't offer…): refuse right away so it doesn't wait on us
                    (Some(rid), Some(m)) => {
                        let _ = me.write(&json!({ "jsonrpc": "2.0", "id": rid, "error": { "code": -32601, "message": format!("{m} is not supported by this client") } }));
                    }
                    _ => {}
                }
            }
            // stdout closed: the process is gone (or going). Report it even if the driver was
            // already dropped — a silent end is what leaves the UI "working" forever.
            let code = reap(&weak, |m: &Acp| &m.child);
            let me = weak.upgrade();
            if let Some(me) = &me {
                if me.busy.swap(false, std::sync::atomic::Ordering::SeqCst) {
                    *me.prompt.lock().unwrap() = None;
                    sink(Event::TurnEnd { result: Some(exit_reason("Antigravity", code, &tail)), cost: None, error: true });
                }
            }
            sink(Event::Exit(code));
        });
        Ok(me)
    }
}

impl Drop for Acp {
    fn drop(&mut self) {
        reap_on_drop(self.child.get_mut().unwrap());
    }
}

impl Drop for Claude {
    fn drop(&mut self) {
        reap_on_drop(self.child.get_mut().unwrap());
    }
}

impl Driver for Acp {
    fn send(&self, text: &str, images: &[std::path::PathBuf]) -> Result<(), String> {
        if self.stdin.lock().unwrap().is_none() {
            return Err("에이전트가 종료됐어요".into());
        }
        self.queue.lock().unwrap().push_back(Turn { text: text.to_string(), images: images.to_vec() });
        self.pump();
        Ok(())
    }

    fn kill(&self) {
        self.stdin.lock().unwrap().take();
        let _ = sys::kill_tree(&mut self.child.lock().unwrap());
    }

    fn cancel(&self) {
        if let Some(sid) = self.session.lock().unwrap().clone() {
            let _ = self.write(&json!({ "jsonrpc": "2.0", "method": "session/cancel", "params": { "sessionId": sid } }));
        }
    }
}

// ── stdio ↔ HTTP MCP bridge ───────────────────────────

/// `prism --mcp-bridge <url>`: a stdio MCP server that forwards every message to Prism's
/// HTTP MCP endpoint (for CLIs that only speak stdio MCP, like Antigravity's ACP mode).
pub fn run_mcp_bridge(url: &str) {
    let client = reqwest::blocking::Client::builder().timeout(std::time::Duration::from_secs(620)).build().unwrap_or_default();
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    for line in stdin.lock().lines().map_while(Result::ok) {
        if line.trim().is_empty() {
            continue;
        }
        let res = client.post(url).header("Content-Type", "application/json").header("Accept", "application/json").body(line).send();
        if let Ok(r) = res {
            if let Ok(body) = r.text() {
                if !body.trim().is_empty() {
                    let _ = writeln!(out, "{}", body.trim());
                    let _ = out.flush();
                }
            }
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::sync::mpsc;

    /// A fake ACP agent (a shell script): answers initialize (id 1) and session/new (id 2), then `rest`.
    fn run_fake(rest: &str, ask: Ask) -> mpsc::Receiver<String> {
        let script = format!(
            "read l; echo '{{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{{}}}}'\n\
             read l; echo '{{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{{\"sessionId\":\"s1\"}}}}'\n{rest}"
        );
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let sink: Sink = Arc::new(move |ev| {
            let s = match ev {
                Event::TurnStart => "start".to_string(),
                Event::TurnEnd { result, error, .. } => format!("end:{error}:{}", result.unwrap_or_default()),
                Event::Exit(c) => format!("exit:{c:?}"),
                _ => return,
            };
            let _ = tx.lock().unwrap().send(s);
        });
        let spawn = Spawn { program: "sh".into(), args: vec!["-c".into(), script], cwd: ".".into(), env: vec![] };
        let setup = AcpSetup { cwd: ".".into(), system: String::new(), bridge: ("x".into(), vec![]), model: String::new(), resume: None, chrome: false, engines: vec![], effort: String::new() };
        let acp = Acp::start(spawn, setup, sink, ask).unwrap();
        acp.send("hi", &[]).unwrap();
        // keep the driver alive for the test's duration
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(10));
            drop(acp);
        });
        rx
    }

    fn next(rx: &mpsc::Receiver<String>) -> String {
        rx.recv_timeout(std::time::Duration::from_secs(5)).expect("event")
    }

    fn no_ask() -> Ask {
        Arc::new(|_, _| true)
    }

    #[test]
    fn prompt_error_ends_the_turn() {
        let rx = run_fake("read l; echo '{\"jsonrpc\":\"2.0\",\"id\":3,\"error\":{\"code\":-32000,\"message\":\"boom\"}}'; read l", no_ask());
        assert_eq!(next(&rx), "start");
        assert_eq!(next(&rx), "end:true:boom");
    }

    #[test]
    fn dying_mid_turn_ends_the_turn() {
        let rx = run_fake("read l; echo 'fatal: something broke' >&2; exit 3", no_ask());
        assert_eq!(next(&rx), "start");
        let end = next(&rx);
        assert!(end.starts_with("end:true:") && end.contains("코드 3") && end.contains("something broke"), "{end}");
        assert_eq!(next(&rx), "exit:Some(3)");
    }

    #[test]
    fn permission_request_with_string_id_is_answered() {
        let rest = "read l\n\
            echo '{\"jsonrpc\":\"2.0\",\"id\":\"p-1\",\"method\":\"session/request_permission\",\"params\":{\"options\":[{\"kind\":\"allow_once\",\"optionId\":\"ok\"}]}}'\n\
            read r\n\
            case \"$r\" in *'\"p-1\"'*'\"ok\"'*) echo '{\"jsonrpc\":\"2.0\",\"id\":3,\"result\":{\"stopReason\":\"end_turn\"}}';; esac\n\
            read l";
        let rx = run_fake(rest, no_ask());
        assert_eq!(next(&rx), "start");
        assert_eq!(next(&rx), "end:false:");
    }

    /// A saved session that can't be loaded (say, Antigravity lost it) must not end the agent:
    /// a new session is made, and the message queued meanwhile goes to it.
    #[test]
    fn a_lost_saved_session_falls_back_to_a_new_one() {
        let script = "read l; echo '{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}'\n\
            read l; case \"$l\" in *'session/load'*) echo '{\"jsonrpc\":\"2.0\",\"id\":2,\"error\":{\"code\":-32002,\"message\":\"Resource not found\"}}';; *) exit 9;; esac\n\
            read l; case \"$l\" in *'session/new'*) echo '{\"jsonrpc\":\"2.0\",\"id\":3,\"result\":{\"sessionId\":\"s2\"}}';; *) exit 9;; esac\n\
            read l; case \"$l\" in *'\"sessionId\":\"s2\"'*) echo '{\"jsonrpc\":\"2.0\",\"id\":4,\"result\":{\"stopReason\":\"end_turn\"}}';; *) echo '{\"jsonrpc\":\"2.0\",\"id\":4,\"result\":{\"stopReason\":\"refusal\"}}';; esac\n\
            read l";
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let sink: Sink = Arc::new(move |ev| {
            let s = match ev {
                Event::TurnStart => "start".to_string(),
                Event::TurnEnd { result, error, .. } => format!("end:{error}:{}", result.unwrap_or_default()),
                Event::Text(t) => format!("text:{t}"),
                _ => return,
            };
            let _ = tx.lock().unwrap().send(s);
        });
        let spawn = Spawn { program: "sh".into(), args: vec!["-c".into(), script.into()], cwd: ".".into(), env: vec![] };
        let setup = AcpSetup { cwd: ".".into(), system: String::new(), bridge: ("x".into(), vec![]), model: String::new(), resume: Some("gone".into()), chrome: false, engines: vec![], effort: String::new() };
        let acp = Acp::start(spawn, setup, sink, no_ask()).unwrap();
        acp.send("hi", &[]).unwrap();
        let first = next(&rx);
        assert!(first.starts_with("text:") && first.contains("새 대화"), "{first}");
        assert_eq!(next(&rx), "start");
        assert_eq!(next(&rx), "end:false:");
        drop(acp);
    }
}

#[cfg(test)]
mod chrome_session_tests {
    use super::*;

    fn setup(chrome: bool) -> AcpSetup {
        AcpSetup { cwd: "/w".into(), system: String::new(), bridge: ("prism".into(), vec!["--mcp-bridge".into()]), model: String::new(), resume: None, chrome, engines: vec![], effort: String::new() }
    }

    #[test]
    fn chrome_off_gives_the_session_only_prisms_bridge() {
        let servers = setup(false).mcp_servers();
        assert_eq!(servers.as_array().map(Vec::len), Some(1));
        assert_eq!(servers[0]["name"], "prism");
    }

    #[test]
    fn chrome_on_adds_the_chrome_devtools_server_to_the_session() {
        let servers = setup(true).mcp_servers();
        let list = servers.as_array().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0]["name"], "prism", "Prism's bridge stays first");
        assert_eq!(list[1]["name"], "chrome-devtools");
        assert_eq!(list[1]["command"], "npx");
        assert_eq!(list[1]["args"][0], "-y");
        assert_eq!(list[1]["args"][1], "chrome-devtools-mcp@1.16.0");
    }
}

#[cfg(test)]
mod token_tests {
    use std::sync::mpsc;
    use super::*;
    use std::collections::HashMap;

    fn fresh() -> HashMap<String, [u64; 4]> {
        HashMap::new()
    }

    /// Field names as Claude Code 2.x prints them (checked against real `claude -p --output-format stream-json` runs).
    #[test]
    fn a_claude_result_gives_tokens_per_model() {
        let v = json!({
            "type": "result",
            "usage": { "input_tokens": 2, "output_tokens": 4, "cache_read_input_tokens": 11837, "cache_creation_input_tokens": 12507 },
            "modelUsage": {
                "claude-haiku-5-5": { "inputTokens": 2, "outputTokens": 4, "cacheReadInputTokens": 11837, "cacheCreationInputTokens": 12507, "costUSD": 0.0026 },
                "claude-opus-5-5": { "inputTokens": 1, "outputTokens": 9, "cacheReadInputTokens": 0, "cacheCreationInputTokens": 0, "costUSD": 0.01 }
            }
        });
        let evs = claude_tokens(&v, "claude-haiku-5-5", &mut fresh());
        assert_eq!(evs.len(), 2);
        let haiku = evs.iter().find_map(|e| match e {
            Event::Tokens { model, input, output, cache_read, cache_write, .. } if model == "claude-haiku-5-5" => Some((*input, *output, *cache_read, *cache_write)),
            _ => None,
        });
        assert_eq!(haiku, Some((2, 4, 11837, 12507)));
    }

    /// `modelUsage` is cumulative for the process: the second turn of one process must only count its own part.
    /// Numbers from a real two-turn run: turn 2's `usage` is its own (input 2, output 3), `modelUsage` is the running total.
    #[test]
    fn the_second_turn_of_a_process_counts_only_its_own_tokens() {
        let mut seen = fresh();
        let first = json!({
            "type": "result",
            "usage": { "input_tokens": 2, "output_tokens": 3, "cache_read_input_tokens": 11839, "cache_creation_input_tokens": 10771 },
            "modelUsage": { "claude-haiku-5-5": { "inputTokens": 2, "outputTokens": 3, "cacheReadInputTokens": 11839, "cacheCreationInputTokens": 10771 } }
        });
        let second = json!({
            "type": "result",
            "usage": { "input_tokens": 2, "output_tokens": 3, "cache_read_input_tokens": 14968, "cache_creation_input_tokens": 9498 },
            "modelUsage": { "claude-haiku-5-5": { "inputTokens": 4, "outputTokens": 6, "cacheReadInputTokens": 26807, "cacheCreationInputTokens": 20269 } }
        });
        claude_tokens(&first, "claude-haiku-5-5", &mut seen);
        let evs = claude_tokens(&second, "claude-haiku-5-5", &mut seen);
        assert!(matches!(&evs[..], [Event::Tokens { input: 2, output: 3, cache_read: 14968, cache_write: 9498, .. }]));
    }

    #[test]
    fn without_modelusage_the_turns_total_is_filed_under_the_last_model_seen() {
        let v = json!({ "type": "result", "usage": { "input_tokens": 5, "output_tokens": 6, "cache_read_input_tokens": 7, "cache_creation_input_tokens": 8 } });
        let evs = claude_tokens(&v, "claude-sonnet-5-5", &mut fresh());
        assert!(matches!(&evs[..], [Event::Tokens { model, input: 5, output: 6, cache_read: 7, cache_write: 8, .. }] if model == "claude-sonnet-5-5"));
    }

    #[test]
    fn a_result_without_usage_gives_nothing() {
        assert!(claude_tokens(&json!({ "type": "result", "is_error": true }), "x", &mut fresh()).is_empty());
    }

    #[cfg(unix)] // the stand-in CLI is a shell script
    /// A fake `codex`: `exec resume …` fails the way a lost conversation does (as a JSON event, or
    /// only on stderr), a plain `exec …` starts thread "new-thread" and echoes its message back.
    fn fake_codex(name: &str, lost_on_stderr: bool) -> (Arc<Codex>, mpsc::Receiver<String>) {
        let dir = std::env::temp_dir().join(format!("prism-t118-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("codex");
        let fail = if lost_on_stderr {
            "echo 'Error: thread/resume failed: no rollout found for thread id old-thread' >&2; exit 1"
        } else {
            r#"echo '{"type":"error","message":"thread/resume failed: no rollout found for thread id old-thread"}'; exit 1"#
        };
        std::fs::write(
            &script,
            format!(
                "#!/bin/sh\nif [ \"$2\" = resume ]; then {fail}; fi\n\
                 for a; do last=\"$a\"; done\n\
                 echo '{{\"type\":\"thread.started\",\"thread_id\":\"new-thread\"}}'\n\
                 printf '%s\\n' \"$last\" | python3 -I -c 'import json,sys; print(json.dumps({{\"type\":\"item.completed\",\"item\":{{\"type\":\"agent_message\",\"text\":sys.stdin.read()}}}}))'\n\
                 echo '{{\"type\":\"turn.completed\"}}'\n"
            ),
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let sink: Sink = Arc::new(move |ev| {
            let s = match ev {
                Event::Started(id) => format!("started:{id}"),
                Event::Text(t) => format!("text:{t}"),
                Event::TurnEnd { result, error, .. } => format!("end:{error}:{}", result.unwrap_or_default()),
                _ => return,
            };
            let _ = tx.lock().unwrap().send(s);
        });
        let spawn = Spawn { program: script.to_string_lossy().into_owned(), args: vec!["--json".into()], cwd: ".".into(), env: vec![] };
        let codex = Codex::new(spawn, vec!["--json".into()], vec![], sink);
        codex.continue_thread("old-thread");
        codex.set_fresh_context("[작업 카드 T-1] 버튼 고치기".into());
        (codex, rx)
    }

    #[cfg(unix)] // the stand-in CLI is a shell script
    fn until_end(rx: &mpsc::Receiver<String>) -> Vec<String> {
        let mut seen = vec![];
        while let Ok(e) = rx.recv_timeout(std::time::Duration::from_secs(10)) {
            let end = e.starts_with("end:");
            seen.push(e);
            if end {
                break;
            }
        }
        seen
    }

    #[cfg(unix)] // the stand-in CLI is a shell script
    #[test]
    fn a_lost_codex_conversation_starts_a_new_one_without_an_error() {
        for (name, on_stderr) in [("event", false), ("stderr", true)] {
            let (codex, rx) = fake_codex(name, on_stderr);
            CodexHandle(codex.clone()).send("이어서 해 줘", &[]).unwrap();
            let seen = until_end(&rx);
            assert!(seen.iter().all(|e| !e.starts_with("end:true")), "{name}: 오류가 화면에 나오면 안 된다: {seen:?}");
            assert!(seen.contains(&"started:new-thread".to_string()), "{name}: 새 대화가 시작된다: {seen:?}");
            let text = seen.iter().find(|e| e.starts_with("text:")).expect("새 대화의 답");
            assert!(text.contains("[작업 카드 T-1]") && text.contains("이어서 해 줘"), "{name}: 카드와 원래 메시지가 넘어간다: {text}");
            assert_eq!(codex.thread.lock().unwrap().as_deref(), Some("new-thread"));
        }
    }

    #[cfg(unix)] // the stand-in CLI is a shell script
    #[test]
    fn a_lost_conversation_only_restarts_once() {
        // a fresh conversation that fails the same way is a real error, not a loop
        assert!(codex_thread_lost("thread/resume failed: no rollout found for thread id x"));
        assert!(!codex_thread_lost("You've hit your usage limit"));
        let (codex, _rx) = fake_codex("once", false);
        *codex.current.lock().unwrap() = Some(Turn { text: "hi".into(), images: vec![] });
        assert!(codex.start_over());
        assert!(!codex.start_over(), "no saved conversation left: report the error");
    }
}

/// Claude Code updating itself while Prism runs: `~/.local/bin/claude` is a link to
/// `…/versions/<ver>`; the update points it at a new version and deletes the old file.
#[cfg(all(test, unix))]
mod cli_update_tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};
    use std::path::{Path, PathBuf};
    use std::time::Duration;

    fn version(dir: &Path, name: &str) -> PathBuf {
        let f = dir.join("versions").join(name);
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(&f, "#!/bin/sh\nexit 0\n").unwrap();
        std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
        f
    }

    fn relink(link: &Path, to: &Path) {
        let tmp = link.with_extension("new");
        let _ = std::fs::remove_file(&tmp);
        symlink(to, &tmp).unwrap();
        std::fs::rename(&tmp, link).unwrap();
    }

    fn run(link: &Path, waits: &[Duration]) -> Result<Option<i32>, String> {
        let s = Spawn { program: link.to_string_lossy().into_owned(), args: vec![], cwd: ".".into(), env: vec![] };
        let mut c = spawn_with(&s, waits)?;
        Ok(c.wait().unwrap().code())
    }

    fn setup() -> (PathBuf, PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!("prism-cli-{}", uuid::Uuid::new_v4()));
        let v1 = version(&dir, "1.0.0");
        let link = dir.join("bin").join("claude");
        std::fs::create_dir_all(link.parent().unwrap()).unwrap();
        relink(&link, &v1);
        (dir, v1, link)
    }

    #[test]
    fn updated_cli_is_found_at_its_new_version() {
        let (dir, v1, link) = setup();
        assert_eq!(run(&link, &[]).unwrap(), Some(0));
        // the update: new version in, link moved, old version deleted
        let v2 = version(&dir, "2.0.0");
        relink(&link, &v2);
        std::fs::remove_file(&v1).unwrap();
        assert_eq!(run(&link, &[]).unwrap(), Some(0));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn start_mid_update_waits_and_tries_again() {
        let (dir, v1, link) = setup();
        // mid-update: the old version is gone, the link not yet moved
        std::fs::remove_file(&v1).unwrap();
        let v2 = dir.join("versions").join("2.0.0");
        let (l2, d2) = (link.clone(), dir.clone());
        let fixer = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(150));
            let v = version(&d2, "2.0.0");
            relink(&l2, &v);
        });
        let waits = [Duration::from_millis(100), Duration::from_millis(300), Duration::from_millis(600)];
        assert_eq!(run(&link, &waits).unwrap(), Some(0));
        fixer.join().unwrap();
        assert!(v2.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn still_missing_says_so_in_plain_words() {
        let (dir, v1, link) = setup();
        std::fs::remove_file(&v1).unwrap();
        let err = run(&link, &[Duration::from_millis(10)]).unwrap_err();
        assert!(cli_missing(&err), "{err}");
        assert!(err.starts_with("Claude 프로그램을 찾지 못했어요"), "{err}");
        assert!(err.contains("업데이트 중"), "{err}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_work_folder_is_not_taken_for_a_missing_cli() {
        let s = Spawn { program: "sh".into(), args: vec![], cwd: "/no/such/prism/folder".into(), env: vec![] };
        let err = spawn_with(&s, &[Duration::from_millis(10)]).unwrap_err();
        assert!(!cli_missing(&err), "{err}");
    }
}

#[cfg(test)]
mod attachment_tests {
    use super::*;

    /// A fresh attachments folder with the given files (name, bytes).
    fn folder(name: &str, files: &[(&str, &[u8])]) -> PathBuf {
        let d = std::env::temp_dir().join(format!("prism-t263-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        for (f, bytes) in files {
            std::fs::write(d.join(f), bytes).unwrap();
        }
        d
    }

    use std::path::PathBuf;

    #[test]
    fn a_message_names_its_photos_and_nothing_else() {
        let dir = folder("names", &[("1-a.png", b"png"), ("2-스크린샷 3.JPG", b"jpg"), ("3-notes.txt", b"txt")]);
        let d = dir.to_string_lossy().into_owned();
        let text = format!("첨부 파일: {d}/1-a.png, {d}/2-스크린샷 3.JPG, {d}/3-notes.txt, {d}/9-missing.png");
        let got = attached_images(&text, &d);
        assert_eq!(got, vec![dir.join("1-a.png"), dir.join("2-스크린샷 3.JPG")]);
        // the same photo named twice is sent once; a path outside the folder is not a photo of this project
        assert_eq!(attached_images(&format!("{d}/1-a.png {d}/1-a.png /elsewhere/x.png"), &d), vec![dir.join("1-a.png")]);
        assert!(attached_images("글만 있어요", &d).is_empty());
    }

    #[test]
    fn a_path_never_runs_across_a_line_break() {
        let dir = folder("lines", &[("1-a.png", b"png")]);
        let d = dir.to_string_lossy().into_owned();
        let text = format!("첨부\n{d}/1-a.png\n다음 줄");
        assert_eq!(attached_images(&text, &d), vec![dir.join("1-a.png")]);
    }

    #[test]
    fn claude_gets_the_photo_as_an_image_block_and_plain_text_without_one() {
        let dir = folder("claude", &[("a.png", b"\x89PNG")]);
        let plain = claude_content("안녕", &[]);
        assert_eq!(plain, json!("안녕"), "no photo: the content stays a plain string, as before");
        let with = claude_content("이 사진 봐", &[dir.join("a.png")]);
        assert_eq!(with[0], json!({ "type": "text", "text": "이 사진 봐" }));
        assert_eq!(with[1]["type"], "image");
        assert_eq!(with[1]["source"]["type"], "base64");
        assert_eq!(with[1]["source"]["media_type"], "image/png");
        assert_eq!(with[1]["source"]["data"], base64::engine::general_purpose::STANDARD.encode(b"\x89PNG"));
    }

    #[test]
    fn a_photo_type_claude_cannot_read_stays_a_path() {
        let dir = folder("heic", &[("a.heic", b"x")]);
        assert_eq!(claude_content("사진", &[dir.join("a.heic")]), json!("사진"));
    }

    #[test]
    fn codex_argv_without_photos_is_unchanged_and_with_photos_passes_each_as_image() {
        let plain = Turn { text: "해 줘".into(), images: vec![] };
        let head = vec!["exec".to_string(), "--json".into()];
        assert_eq!(codex_turn_argv(head.clone(), None, &plain), vec!["exec", "--json", "해 줘"]);
        assert_eq!(codex_turn_argv(head.clone(), Some("t1".into()), &plain), vec!["exec", "--json", "t1", "해 줘"]);
        let pics = Turn { text: "봐".into(), images: vec![PathBuf::from("/p/a.png"), PathBuf::from("/p/b.jpg")] };
        assert_eq!(codex_turn_argv(head.clone(), None, &pics), vec!["exec", "--json", "-i", "/p/a.png", "-i", "/p/b.jpg", "--", "봐"]);
        assert_eq!(codex_turn_argv(head, Some("t1".into()), &pics), vec!["exec", "--json", "-i", "/p/a.png", "-i", "/p/b.jpg", "--", "t1", "봐"]);
    }

    #[test]
    fn acp_prompt_adds_image_blocks_only_when_the_agent_takes_them() {
        let dir = folder("acp", &[("a.webp", b"web")]);
        let turn = Turn { text: "봐".into(), images: vec![dir.join("a.webp")] };
        assert_eq!(acp_prompt(&turn, false), json!([{ "type": "text", "text": "봐" }]));
        let with = acp_prompt(&turn, true);
        assert_eq!(with[1]["type"], "image");
        assert_eq!(with[1]["mimeType"], "image/webp");
        assert_eq!(with[1]["data"], base64::engine::general_purpose::STANDARD.encode(b"web"));
    }

    #[test]
    fn antigravity_reads_the_thought_levels_it_offers() {
        let s = json!({ "configOptions": [
            { "id": "model", "options": [{ "value": "m" }] },
            { "id": "thought_level", "options": [{ "value": "low" }, { "value": "high" }, { "value": "xhigh" }] }
        ] });
        assert_eq!(thought_levels(&s), vec!["low", "high", "xhigh"]);
        assert!(thought_levels(&json!({})).is_empty(), "a loaded session lists none");
    }
}
