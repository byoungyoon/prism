//! How to launch each agent CLI as a Prism team member: model, role prompt, our MCP server
//! (delegate / report / escalate), status hooks and permission settings — all per process, so the
//! user's own CLI config is left alone.

use std::path::{Path, PathBuf};

use serde_json::json;

use crate::sys;

pub struct Ctx<'a> {
    /// "claude" | "codex"
    pub kind: &'a str,
    pub agent_id: &'a str,
    pub project_id: &'a str,
    /// http://127.0.0.1:PORT
    pub base: &'a str,
    pub token: &'a str,
    /// where per-agent config files go
    pub dir: &'a Path,
    pub model: &'a str,
    pub effort: &'a str,
    /// "default" | "acceptEdits" | "bypassPermissions" (Claude names; mapped per CLI)
    pub permission_mode: &'a str,
    pub system: &'a str,
    pub prompt: Option<String>,
    pub session_id: &'a str,
    /// continue this earlier session instead of starting a new one
    pub resume: Option<String>,
    pub cwd: &'a str,
    /// folders the engine MCP servers may read besides `cwd` (never written): the 총괄's and
    /// 팀장's view of the workers' folders. Created if missing, since the server needs them to exist.
    pub extra_read_roots: Vec<String>,
    /// files the user attached (readable without prompting)
    pub attach_dir: Option<String>,
    /// account home (CLAUDE_CONFIG_DIR / CODEX_HOME / …); None = the CLI's default
    pub home: Option<String>,
    /// design work: also attach figcraft and deckcraft (their tool lists are long, so others get none)
    pub design_tools: bool,
    /// Claude 작업자 only: the stronger model that advises it when stuck ("" = none). Set by
    /// `advisor_model`; passed to the CLI only when it supports the option (see `advisor_supported`).
    pub advisor: &'a str,
    /// the team lets members drive Chrome (see `chrome_mcp`; Claude gets `--chrome` instead)
    pub chrome: bool,
}

/// The MCP server that gives Codex and Antigravity members Chrome: Google's chrome-devtools-mcp,
/// pinned to a version. It is added to one run's config only (never to the user's ~/.codex or ~/.gemini).
pub const CHROME_MCP_NAME: &str = "chrome-devtools";
const CHROME_MCP_ARGS: &[&str] = &["-y", "chrome-devtools-mcp@1.16.0"];

/// The stdio command and args that start the chrome-devtools MCP server.
pub fn chrome_mcp() -> (String, Vec<String>) {
    ("npx".into(), CHROME_MCP_ARGS.iter().map(|s| s.to_string()).collect())
}

pub struct Launch {
    pub program: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    /// for structured agents: the opening message, sent once the process is up
    pub first_message: Option<String>,
    /// Codex: options for `codex exec resume` turns
    pub resume_args: Vec<String>,
    /// Antigravity: what the ACP session is created with
    pub acp: Option<crate::structured::AcpSetup>,
    /// Codex: other models to try if the plan doesn't allow the chosen one
    pub fallback_models: Vec<String>,
}

/// Tools the CLI lets through without asking. Only Prism's own tools: every shell command (and every
/// other tool that needs a say) goes to `mcp__prism__approve`, where `team.rs` decides by rule — the
/// safe list passes at once with no 총괄 turn, and installs, stash, checkout, push, deletes and
/// anything unknown still go to the 총괄 (then the user). A pre-allowed prefix such as `Bash(npx:*)`
/// or `Bash(git checkout:*)` would skip that check, so none are listed here.
pub const SAFE_TOOLS: &[&str] = &["mcp__prism"];

impl Ctx<'_> {
    fn mcp_url(&self) -> String {
        format!("{}/mcp/{}/{}?t={}", self.base, self.project_id, self.agent_id, self.token)
    }
    fn file(&self, ext: &str) -> PathBuf {
        self.dir.join(format!("{}.{ext}", self.agent_id))
    }
}

/// An engine's CLI if it is installed: `$PRISM_<ENGINE>_CLI` when that file exists, else
/// `~/.prism/engines/<engine>/<engine>-cli`. None = no MCP server for agents.
fn engine_cli_at(engine: &str, env: Option<PathBuf>, home: &Path) -> Option<PathBuf> {
    let default = home.join(format!(".prism/engines/{engine}/{engine}-cli"));
    env.into_iter().chain(std::iter::once(default)).find(|p| p.is_file())
}

/// figcraft's CLI (`PRISM_FIGCRAFT_CLI` overrides the default location).
pub fn figcraft_cli() -> Option<PathBuf> {
    engine_cli_at("figcraft", std::env::var_os("PRISM_FIGCRAFT_CLI").map(PathBuf::from), &home_dir())
}

/// deckcraft's CLI (`PRISM_DECKCRAFT_CLI` overrides the default location).
pub fn deckcraft_cli() -> Option<PathBuf> {
    engine_cli_at("deckcraft", std::env::var_os("PRISM_DECKCRAFT_CLI").map(PathBuf::from), &home_dir())
}

/// Every installed engine CLI that agents get an MCP server for: (server name, CLI path).
fn installed_engines() -> Vec<(&'static str, PathBuf)> {
    [("figcraft", figcraft_cli()), ("deckcraft", deckcraft_cli())]
        .into_iter()
        .filter_map(|(name, cli)| cli.map(|p| (name, p)))
        .collect()
}

/// Words that make a card design or slide work (case ignored). Such members get figcraft and deckcraft.
const DESIGN_WORDS: &[&str] = &[
    "디자인", "시안", "목업", "와이어프레임", "피그마", "figma", "figcraft", "슬라이드", "발표", "프레젠테이션", "덱", "deckcraft", "pptx", "ppt", "로고", "아이콘", "일러스트", "포스터", "배너", "썸네일",
];

/// Whether a card (its title, goal, files, done-when…) is design or slide work.
pub fn is_design_work(text: &str) -> bool {
    let t = text.to_lowercase();
    DESIGN_WORDS.iter().any(|w| t.contains(w))
}

/// The engines this member gets: the installed ones when it does design work, none otherwise.
fn engines_for(c: &Ctx) -> Vec<(&'static str, PathBuf)> {
    if c.design_tools { installed_engines() } else { vec![] }
}

/// An engine's MCP server (`<cli> mcp`). Writes only inside the agent's folder; reads inside that
/// folder and the extra read roots. Same for every engine: the flags are the engines' shared
/// `--automation-*` confinement (each flag may repeat).
fn engine_mcp_args(c: &Ctx) -> Vec<String> {
    let mut args = vec!["mcp".to_string(), "--automation-read-root".into(), c.cwd.into()];
    for root in &c.extra_read_roots {
        args.extend(["--automation-read-root".into(), root.clone()]);
    }
    args.extend(["--automation-write-root".into(), c.cwd.into()]);
    args
}

fn url_encode(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.~/".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

/// Where a member's CLI reaches an engine: through Prism, which starts the engine (with the
/// member's own roots from `engine_mcp_args`) only when it is first used and stops it when idle
/// (see `engines.rs`). `r`/`w` carry the read/write roots.
fn engine_url(c: &Ctx, name: &str) -> String {
    let args = engine_mcp_args(c);
    let mut q = format!("t={}", url_encode(c.token));
    for w in args.windows(2) {
        let k = match w[0].as_str() {
            "--automation-read-root" => "r",
            "--automation-write-root" => "w",
            _ => continue,
        };
        q += &format!("&{k}={}", url_encode(&w[1]));
    }
    format!("{}/engine/{name}/{}/{}?{q}", c.base, url_encode(c.project_id), url_encode(c.agent_id))
}

/// The `mcpServers` object for Claude's --mcp-config: Prism's own server, plus each installed engine.
fn claude_mcp_servers(c: &Ctx, engines: &[(&str, PathBuf)]) -> serde_json::Value {
    let mut servers = json!({ "prism": { "type": "http", "url": c.mcp_url() } });
    for (name, _cli) in engines {
        servers[*name] = json!({ "type": "http", "url": engine_url(c, name) });
    }
    servers
}

pub fn build(c: &Ctx) -> Result<Launch, String> {
    std::fs::create_dir_all(c.dir).map_err(|e| e.to_string())?;
    for root in &c.extra_read_roots {
        std::fs::create_dir_all(root).map_err(|e| e.to_string())?;
    }
    match c.kind {
        "claude" => claude(c),
        "codex" => codex(c),
        "antigravity" => antigravity(c),
        k => Err(format!("지원하지 않는 에이전트: {k}")),
    }
}

/// Where every member of a project builds: one shared cargo target folder, so a work copy doesn't
/// grow its own (3–8 GB each) and a build a teammate already did is reused. Sent to each member's
/// process as `CARGO_TARGET_DIR`.
pub fn shared_build_env(project: &str) -> Vec<(String, String)> {
    vec![("CARGO_TARGET_DIR".into(), build_cache_dir(project).to_string_lossy().into_owned())]
}

/// `<project>/.prism/cargo-target`: the shared build folder of a project's team.
pub fn build_cache_dir(project: &str) -> PathBuf {
    PathBuf::from(project).join(".prism").join("cargo-target")
}

/// Pre-accept the CLI's "trust this folder?" prompt for `dir`.
pub fn trust(kind: &str, dir: &str, home: Option<&str>) {
    match kind {
        "claude" => sys::ensure_claude_trust(dir, home),
        "codex" => codex_trust(dir, home),
        _ => {}
    }
}

// ── Claude Code ───────────────────────────────────────

/// Whether Claude Code has a conversation `session_id` it can resume from `cwd`. It keeps them per
/// folder (`<config>/projects/<cwd with every non-alphanumeric char as '-'>/<id>.jsonl`) and only
/// writes one once the session gets its first message — so a lead that clocked in but was never
/// spoken to, or one whose team moved to another folder, has nothing to `--resume` (doing so exits
/// with "No conversation found"). `home` is the account's CLAUDE_CONFIG_DIR (None → ~/.claude).
pub fn claude_session_exists(home: Option<&str>, session_id: &str, cwd: &str) -> bool {
    let base = match home {
        Some(h) => std::path::PathBuf::from(h),
        None => match std::env::var_os("CLAUDE_CONFIG_DIR") {
            Some(d) => d.into(),
            None => match std::env::home_dir() {
                Some(h) => h.join(".claude"),
                None => return true, // can't tell: let --resume try
            },
        },
    };
    let folder: String = cwd.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    base.join("projects").join(folder).join(format!("{session_id}.jsonl")).is_file()
}

fn claude(c: &Ctx) -> Result<Launch, String> {
    let mcp_path = c.file("mcp.json");
    let settings_path = c.file("settings.json");
    // structured mode: events come over stdout, approvals through our MCP `approve` tool,
    // so no hooks or status line are needed
    let settings = json!({});
    std::fs::write(&mcp_path, json!({ "mcpServers": claude_mcp_servers(c, &engines_for(c)) }).to_string()).map_err(|e| e.to_string())?;
    std::fs::write(&settings_path, settings.to_string()).map_err(|e| e.to_string())?;

    // --allowedTools and --mcp-config are variadic: put them first, one argv entry per rule,
    // and end with a single-value flag right before the positional prompt
    let mut args: Vec<String> = vec!["--allowedTools".into()];
    args.extend(SAFE_TOOLS.iter().map(|t| t.to_string()));
    if let Some(d) = &c.attach_dir {
        args.extend(["--add-dir".into(), d.clone()]);
    }
    args.extend([
        "--mcp-config".into(), mcp_path.to_string_lossy().into_owned(),
        "--settings".into(), settings_path.to_string_lossy().into_owned(),
        "--model".into(), c.model.into(),
        if c.resume.is_some() { "--resume".into() } else { "--session-id".into() }, c.session_id.into(),
        "--append-system-prompt".into(), c.system.into(),
    ]);
    if !c.effort.is_empty() {
        args.extend(["--effort".into(), c.effort.into()]);
    }
    args.extend(advisor_args(advisor_supported(), c.advisor));
    args.extend([
        "-p".into(),
        "--input-format".into(), "stream-json".into(),
        "--output-format".into(), "stream-json".into(),
        "--verbose".into(),
        "--permission-prompt-tool".into(), "mcp__prism__approve".into(),
        "--permission-mode".into(), c.permission_mode.into(),
    ]);
    // Claude in Chrome: a flag only when the team has it on (off = no argument, as before)
    args.extend(chrome_args_claude(c.chrome));
    let mut env: Vec<(String, String)> = c.home.clone().map(|h| ("CLAUDE_CONFIG_DIR".to_string(), h)).into_iter().collect();
    env.push(("MCP_TOOL_TIMEOUT".into(), "600000".into())); // approvals wait for a person
    env.extend(claude_model_env(c.model));
    Ok(Launch { program: "claude".into(), args, env, first_message: c.prompt.clone(), resume_args: vec![], acp: None, fallback_models: vec![] })
}

/// Keeps a Claude member on the model it was given:
/// - the sub-agents it starts itself (Agent tool, workflows) run on that same model — with
///   `_FORCE` the Agent tool loses its `model` choice, so it can't pick opus for them;
/// - fast mode stays off (on a model without it, turning it on switches the session to Opus).
/// With no model set (the CLI's default) there is nothing to pin sub-agents to.
fn claude_model_env(model: &str) -> Vec<(String, String)> {
    let mut env = vec![("CLAUDE_CODE_DISABLE_FAST_MODE".to_string(), "1".to_string())];
    if !model.is_empty() {
        env.extend([
            ("CLAUDE_CODE_SUBAGENT_MODEL".to_string(), model.to_string()),
            ("CLAUDE_CODE_SUBAGENT_MODEL_FORCE".to_string(), "1".to_string()),
            ("CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL".to_string(), model.to_string()),
        ]);
    }
    env
}

/// The CLI option that names a Claude 작업자's advisor model. It is hidden (not in `--help`), so the
/// check is by CLI version: `--advisor <model>` exists from Claude Code 2.1.337 on.
const ADVISOR_FLAG: &str = "--advisor";
/// The first Claude Code version with `ADVISOR_FLAG`.
const ADVISOR_MIN_VERSION: (u32, u32, u32) = (2, 1, 337);

/// Whether the installed `claude` is new enough for `ADVISOR_FLAG`. Checked once per process;
/// if the version can't be read, the advisor stays off.
pub fn advisor_supported() -> bool {
    static SUPPORTED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *SUPPORTED.get_or_init(|| {
        let out = std::process::Command::new("claude").arg("--version").output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned());
        out.is_ok_and(|v| version_supports_advisor(&v))
    })
}

/// Whether a `claude --version` text ("2.1.337 (Claude Code)") is `ADVISOR_MIN_VERSION` or newer.
/// Anything unreadable counts as too old.
fn version_supports_advisor(version_out: &str) -> bool {
    let Some(first) = version_out.split_whitespace().next() else { return false };
    let mut parts = first.split('.').map(|p| p.parse::<u32>());
    match (parts.next(), parts.next(), parts.next()) {
        (Some(Ok(a)), Some(Ok(b)), Some(Ok(c))) => (a, b, c) >= ADVISOR_MIN_VERSION,
        _ => false,
    }
}

/// Claude's argv for Chrome: `--chrome` when the team has it on, nothing otherwise (so an off team
/// starts exactly as before).
fn chrome_args_claude(on: bool) -> Vec<String> {
    if on { vec!["--chrome".into()] } else { vec![] }
}

/// The argv pair that sets a member's advisor: none when the CLI lacks the option or there is no advisor.
fn advisor_args(supported: bool, model: &str) -> Vec<String> {
    if supported && !model.is_empty() { vec![ADVISOR_FLAG.into(), model.into()] } else { vec![] }
}

/// The advisor for a member: only a Claude 작업자 on sonnet or opus gets one (other models make the
/// CLI stop with "does not support the advisor tool"). The advisor is `leader_model` (the 팀장's, or the
/// 총괄's without one) and must be opus or sonnet and stronger than the worker. fable is swapped for
/// opus, since fable as advisor needs a consent step that blocks the run. None otherwise.
pub fn advisor_model(kind: &str, role: &str, worker_model: &str, leader_model: &str) -> Option<String> {
    let leader_model = leader_model.trim();
    if kind != "claude" || role != "worker" || leader_model.is_empty() {
        return None;
    }
    if !matches!(claude_model_rank(worker_model), Some(2) | Some(3)) {
        return None; // haiku, the CLI default (unknown), or another model: no advisor
    }
    let advisor = match claude_model_rank(leader_model) {
        Some(4) => "opus", // fable: avoid the consent step
        Some(2) | Some(3) => leader_model,
        _ => return None, // haiku or a model we can't rank
    };
    above_model(advisor, worker_model).then(|| advisor.to_string())
}

/// How strong (and costly) a Claude model is: haiku < sonnet < opus < fable. None = not a Claude
/// model name we know (another CLI's model, or empty = the CLI's default).
pub fn claude_model_rank(m: &str) -> Option<u8> {
    let m = m.to_ascii_lowercase();
    [("haiku", 1), ("sonnet", 2), ("opus", 3), ("fable", 4)].into_iter().find(|(n, _)| m.contains(n)).map(|(_, r)| r)
}

/// Whether `used` is a stronger Claude model than `allowed` (the member's set model).
pub fn above_model(used: &str, allowed: &str) -> bool {
    matches!((claude_model_rank(used), claude_model_rank(allowed)), (Some(u), Some(a)) if u > a)
}

/// The model a member works with: the team setting for its role (`limit`), or the card's own
/// model when that is the same or cheaper. A card can lower the model, never raise it above what
/// the user set. With no team model (the CLI's default, often Opus) a card may only pick
/// sonnet or haiku. A card model we can't rank is ignored.
pub fn capped_model(card: Option<&str>, limit: &str) -> String {
    let Some(card) = card.map(str::trim).filter(|m| !m.is_empty()) else { return limit.into() };
    match (claude_model_rank(card), claude_model_rank(limit)) {
        (Some(c), Some(l)) if c <= l => card.into(),
        (Some(c), None) if limit.is_empty() && c <= 2 => card.into(),
        _ => limit.into(),
    }
}

// ── Codex ─────────────────────────────────────────────

fn home_dir() -> PathBuf {
    std::env::home_dir().unwrap_or_else(|| PathBuf::from("."))
}

/// Codex `-c` override that adds an engine's MCP server (the same Prism endpoint as for Claude).
fn codex_engine_config(c: &Ctx, name: &str) -> Vec<String> {
    vec!["-c".into(), format!("mcp_servers.{name}.url={}", serde_json::to_string(&engine_url(c, name)).unwrap_or_default())]
}

/// Codex `-c` overrides that add the chrome-devtools MCP server for this run (empty when chrome is off).
fn codex_chrome_config(c: &Ctx) -> Vec<String> {
    if !c.chrome {
        return vec![];
    }
    let (command, args) = chrome_mcp();
    let toml_str = |v: &str| serde_json::to_string(v).unwrap_or_default(); // JSON string == TOML basic string
    let args: Vec<String> = args.iter().map(|a| toml_str(a)).collect();
    vec![
        "-c".into(), format!("mcp_servers.{CHROME_MCP_NAME}.command={}", toml_str(&command)),
        "-c".into(), format!("mcp_servers.{CHROME_MCP_NAME}.args=[{}]", args.join(",")),
    ]
}

/// The account's CODEX_HOME (default ~/.codex).
pub fn codex_account_home(home: Option<&str>) -> PathBuf {
    home.map(PathBuf::from)
        .or_else(|| std::env::var_os("CODEX_HOME").map(PathBuf::from))
        .unwrap_or_else(|| home_dir().join(".codex"))
}

/// Whether Codex still has conversation `thread` saved under the account's CODEX_HOME. It keeps
/// each as `sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl` and only writes one once the
/// first turn starts — so an id saved before that, one from another account (a different
/// CODEX_HOME), or one Codex has archived or deleted can't be resumed ("no rollout found").
pub fn codex_thread_exists(home: Option<&str>, thread: &str) -> bool {
    fn find(dir: &std::path::Path, suffix: &str, depth: u8) -> bool {
        let Ok(rd) = std::fs::read_dir(dir) else { return false };
        rd.flatten().any(|e| {
            let p = e.path();
            if p.is_dir() {
                depth > 0 && find(&p, suffix, depth - 1)
            } else {
                p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("rollout-") && n.ends_with(suffix))
            }
        })
    }
    if thread.is_empty() {
        return false;
    }
    let sessions = codex_account_home(home).join("sessions");
    if !sessions.is_dir() {
        return false;
    }
    find(&sessions, &format!("{thread}.jsonl"), 3)
}

fn codex(c: &Ctx) -> Result<Launch, String> {
    // Structured: `codex exec --json` per turn, `codex exec resume <thread>` after that.
    // Uses the account's own CODEX_HOME (no hooks needed — events come from --json).
    let toml_str = |v: &str| serde_json::to_string(v).unwrap_or_default(); // JSON string == TOML basic string
    let git_dir = sys::git(c.cwd, &["rev-parse", "--path-format=absolute", "--git-common-dir"]).ok();
    // config shared by the first turn and every resume
    let mut shared: Vec<String> = vec![
        "--json".into(),
        "--skip-git-repo-check".into(),
        "-c".into(), format!("mcp_servers.prism.url={}", toml_str(&c.mcp_url())),
        "-c".into(), "mcp_servers.prism.default_tools_approval_mode=\"approve\"".into(),
        "-c".into(), format!("developer_instructions={}", toml_str(c.system)),
        "-c".into(), format!("projects.{}.trust_level=\"trusted\"", toml_str(c.cwd)),
    ];
    for (name, _cli) in engines_for(c) {
        shared.extend(codex_engine_config(c, name));
    }
    shared.extend(codex_chrome_config(c));
    if !c.model.is_empty() {
        shared.extend(["-m".into(), c.model.into()]);
    }
    if !c.effort.is_empty() {
        shared.extend(["-c".into(), format!("model_reasoning_effort=\"{}\"", c.effort)]);
    }
    let mut first = shared.clone();
    let mut resume = shared;
    if c.permission_mode == "bypassPermissions" {
        first.push("--dangerously-bypass-approvals-and-sandbox".into());
        resume.push("--dangerously-bypass-approvals-and-sandbox".into());
    } else {
        // edits inside the project; anything riskier goes to Codex's automatic reviewer
        let mode = if c.permission_mode == "default" { "read-only" } else { "workspace-write" };
        first.extend(["-s".into(), mode.into()]);
        if c.permission_mode != "default" {
            first.push("--approve-for-me".into());
        }
        resume.extend(["-c".into(), format!("sandbox_mode=\"{mode}\"")]);
        // commits from a worktree write into the main repo's .git
        if let Some(g) = &git_dir {
            first.extend(["--add-dir".into(), g.clone()]);
            resume.extend(["-c".into(), format!("sandbox_workspace_write.writable_roots=[{}]", toml_str(g))]);
        }
    }
    let env = c.home.clone().map(|h| vec![("CODEX_HOME".to_string(), h)]).unwrap_or_default();
        let fallback_models = models_for("codex", c.home.clone()).into_iter().map(|m| m.id).filter(|m| m != c.model).collect();
    Ok(Launch { program: "codex".into(), args: first, env, first_message: c.prompt.clone(), resume_args: resume, acp: None, fallback_models })
}

// ── Antigravity (Google) ──────────────────────────────

/// Claude's model names (opus, sonnet-4-5…): meaningless to Gemini or Codex, which then use their default.
pub fn is_claude_model(m: &str) -> bool {
    let m = m.to_lowercase();
    ["opus", "sonnet", "haiku", "fable", "claude"].iter().any(|n| m.starts_with(n))
}

fn antigravity(c: &Ctx) -> Result<Launch, String> {
    // ACP over stdio. Antigravity only takes stdio MCP servers, so it gets Prism's own
    // executable in bridge mode, which forwards to the HTTP MCP endpoint.
    let exe = std::env::current_exe().map_err(|e| e.to_string())?.to_string_lossy().into_owned();
    let mut args = vec!["acp".to_string()];
    if c.permission_mode == "bypassPermissions" {
        args.push("--dangerously-skip-permissions".into());
    }
    if let Ok(g) = sys::git(c.cwd, &["rev-parse", "--path-format=absolute", "--git-common-dir"]) {
        args.extend(["--add-dir".into(), g]);
    }
    Ok(Launch {
        program: "agy".into(),
        args,
        env: vec![("AGY_CLI_DISABLE_AUTO_UPDATE".into(), "true".into())],
        first_message: c.prompt.clone(),
        resume_args: vec![],
        acp: Some(crate::structured::AcpSetup {
            cwd: c.cwd.into(),
            system: c.system.into(),
            bridge: (exe.clone(), vec!["--mcp-bridge".into(), c.mcp_url()]),
            // a Claude name left over from a preset would make Antigravity refuse the session's model
            model: if is_claude_model(c.model) { String::new() } else { c.model.into() },
            resume: c.resume.clone(),
            chrome: c.chrome,
            engines: acp_engines(c, &engines_for(c), &exe),
            effort: c.effort.into(),
        }),
        fallback_models: vec![],
    })
}

/// The design engines an Antigravity session gets. Antigravity takes stdio MCP servers only, so each
/// engine is Prism's own executable in `--mcp-bridge <engine url>` mode: the same Prism endpoint
/// (and the same folder limits) that Claude's and Codex's engine servers use.
fn acp_engines(c: &Ctx, engines: &[(&str, PathBuf)], exe: &str) -> Vec<(String, String, Vec<String>)> {
    engines.iter().map(|(name, _cli)| (name.to_string(), exe.to_string(), vec!["--mcp-bridge".into(), engine_url(c, name)])).collect()
}

/// Trust is passed per launch (`-c projects."…".trust_level`), nothing to write.
fn codex_trust(_dir: &str, _home: Option<&str>) {}

// ── model lists ───────────────────────────────────────

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    pub id: String,
    pub label: String,
    pub note: String,
    pub efforts: Vec<String>,
}

/// Models for Codex (from the CLI's own cache) and Antigravity (`agy models`); Claude's list
/// lives in the UI. Async so it never runs on the UI thread — `agy models` takes ~2s, and the
/// settings screen asks once per role.
#[tauri::command]
pub async fn models_list(provider: String, home: Option<String>) -> Vec<ModelInfo> {
    tauri::async_runtime::spawn_blocking(move || models_for(&provider, home)).await.unwrap_or_default()
}

/// Fetch slow model lists in the background at startup, so the settings screen opens instantly.
pub fn warm_models() {
    std::thread::spawn(|| {
        if sys::which("agy").is_some() {
            agy_models();
        }
    });
}

/// Whether agy is signed in, by its own account: it lists models only then ("Auth mode is
/// unspecified … returning empty response" otherwise). A "no" is re-asked at most every 15 s,
/// since the account sheet polls while the user signs in and each ask takes ~2 s.
pub fn agy_signed_in() -> bool {
    static LAST_NO: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);
    if LAST_NO.lock().unwrap().is_some_and(|t| t.elapsed() < std::time::Duration::from_secs(15)) {
        return false;
    }
    let yes = !agy_models().is_empty();
    *LAST_NO.lock().unwrap() = (!yes).then(std::time::Instant::now);
    yes
}

/// `agy models`, remembered for a while: one run serves every role (callers queue on the lock).
fn agy_models() -> Vec<ModelInfo> {
    static CACHE: std::sync::Mutex<Option<(std::time::Instant, Vec<ModelInfo>)>> = std::sync::Mutex::new(None);
    let mut cache = CACHE.lock().unwrap();
    if let Some((at, list)) = cache.as_ref() {
        if at.elapsed() < std::time::Duration::from_secs(600) && !list.is_empty() {
            return list.clone();
        }
    }
    // `agy models` prints "<id>\t<label>"
    let Ok(out) = sys::command("agy").arg("models").env("AGY_CLI_DISABLE_AUTO_UPDATE", "true").output() else { return vec![] };
    let list: Vec<ModelInfo> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| {
            let (id, label) = l.split_once('\t')?;
            Some(ModelInfo { id: id.trim().into(), label: label.trim().into(), note: String::new(), efforts: vec![] })
        })
        .collect();
    *cache = Some((std::time::Instant::now(), list.clone()));
    list
}

pub fn models_for(provider: &str, home: Option<String>) -> Vec<ModelInfo> {
    match provider {
        "codex" => {
            let file = codex_account_home(home.as_deref()).join("models_cache.json");
            let Ok(text) = std::fs::read_to_string(file) else { return vec![] };
            let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { return vec![] };
            v.get("models")
                .and_then(|m| m.as_array())
                .map(|ms| {
                    ms.iter()
                        .filter(|m| m.get("visibility").and_then(|x| x.as_str()) == Some("list"))
                        .filter_map(|m| {
                            Some(ModelInfo {
                                id: m.get("slug")?.as_str()?.into(),
                                label: m.get("display_name").and_then(|x| x.as_str()).unwrap_or("").into(),
                                note: m.get("description").and_then(|x| x.as_str()).unwrap_or("").into(),
                                efforts: m
                                    .get("supported_reasoning_levels")
                                    .and_then(|x| x.as_array())
                                    .map(|a| a.iter().filter_map(|r| r.get("effort").and_then(|e| e.as_str()).map(String::from)).collect())
                                    .unwrap_or_default(),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default()
        }
        "antigravity" => agy_models(),
        _ => vec![],
    }
}

#[cfg(test)]
mod figcraft_tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("prism-t21-launch-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn ctx<'a>(dir: &'a Path, cwd: &'a str) -> Ctx<'a> {
        Ctx {
            kind: "claude", agent_id: "a1", project_id: "p1", base: "http://127.0.0.1:1", token: "t", dir,
            model: "", effort: "", permission_mode: "default", system: "", prompt: None, session_id: "s",
            resume: None, cwd, extra_read_roots: vec![], attach_dir: None, home: None, design_tools: false, advisor: "", chrome: false,
        }
    }

    #[test]
    fn env_path_wins_only_when_it_exists_else_default_location() {
        let home = tmp("home");
        let default = home.join(".prism/engines/figcraft/figcraft-cli");
        assert_eq!(engine_cli_at("figcraft", None, &home), None, "nothing installed");
        std::fs::create_dir_all(default.parent().unwrap()).unwrap();
        std::fs::write(&default, "").unwrap();
        assert_eq!(engine_cli_at("figcraft", None, &home), Some(default.clone()));
        // env path missing → still the default
        assert_eq!(engine_cli_at("figcraft", Some(home.join("nope")), &home), Some(default.clone()));
        // env path present → it wins
        let custom = home.join("custom-cli");
        std::fs::write(&custom, "").unwrap();
        assert_eq!(engine_cli_at("figcraft", Some(custom.clone()), &home), Some(custom));
    }

    #[test]
    fn claude_config_without_figcraft_is_unchanged() {
        let dir = tmp("nofc");
        let c = ctx(&dir, "/work/wt");
        let v = claude_mcp_servers(&c, &[]);
        assert_eq!(v.to_string(), json!({ "prism": { "type": "http", "url": c.mcp_url() } }).to_string());
    }

    #[test]
    fn claude_config_with_figcraft_limits_it_to_the_agent_folder() {
        let dir = tmp("fc");
        let c = ctx(&dir, "/work/wt");
        let v = claude_mcp_servers(&c, &[("figcraft", PathBuf::from("/opt/figcraft-cli"))]);
        assert_eq!(v["figcraft"]["type"], "http");
        assert_eq!(v["figcraft"]["url"], "http://127.0.0.1:1/engine/figcraft/p1/a1?t=t&r=/work/wt&w=/work/wt");
        assert!(v["prism"].is_object());
    }

    #[test]
    fn codex_overrides_name_the_same_server() {
        let out = codex_engine_config(&ctx(Path::new("/unused"), "/work/wt"), "figcraft");
        assert_eq!(out[0], "-c");
        assert_eq!(out[1], "mcp_servers.figcraft.url=\"http://127.0.0.1:1/engine/figcraft/p1/a1?t=t&r=/work/wt&w=/work/wt\"");
    }
}

#[cfg(test)]
mod deckcraft_tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("prism-t28-launch-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn ctx<'a>(dir: &'a Path, cwd: &'a str) -> Ctx<'a> {
        Ctx {
            kind: "claude", agent_id: "a1", project_id: "p1", base: "http://127.0.0.1:1", token: "t", dir,
            model: "", effort: "", permission_mode: "default", system: "", prompt: None, session_id: "s",
            resume: None, cwd, extra_read_roots: vec![], attach_dir: None, home: None, design_tools: false, advisor: "", chrome: false,
        }
    }

    #[test]
    fn env_path_wins_only_when_it_exists_else_default_location() {
        let home = tmp("home");
        let default = home.join(".prism/engines/deckcraft/deckcraft-cli");
        assert_eq!(engine_cli_at("deckcraft", None, &home), None, "nothing installed");
        std::fs::create_dir_all(default.parent().unwrap()).unwrap();
        std::fs::write(&default, "").unwrap();
        assert_eq!(engine_cli_at("deckcraft", None, &home), Some(default.clone()));
        // env path missing → still the default
        assert_eq!(engine_cli_at("deckcraft", Some(home.join("nope")), &home), Some(default.clone()));
        // env path present → it wins
        let custom = home.join("custom-cli");
        std::fs::write(&custom, "").unwrap();
        assert_eq!(engine_cli_at("deckcraft", Some(custom.clone()), &home), Some(custom));
        // a folder at the default location is not a CLI
        let home2 = tmp("home2");
        std::fs::create_dir_all(home2.join(".prism/engines/deckcraft/deckcraft-cli")).unwrap();
        assert_eq!(engine_cli_at("deckcraft", None, &home2), None);
    }

    #[test]
    fn claude_config_without_engines_is_unchanged() {
        let dir = tmp("none");
        let c = ctx(&dir, "/work/wt");
        let v = claude_mcp_servers(&c, &[]);
        assert_eq!(v.to_string(), json!({ "prism": { "type": "http", "url": c.mcp_url() } }).to_string());
        assert!(v.get("deckcraft").is_none());
    }

    #[test]
    fn claude_config_with_deckcraft_limits_it_to_the_agent_folder() {
        let dir = tmp("dc");
        let c = ctx(&dir, "/work/wt");
        let v = claude_mcp_servers(&c, &[("deckcraft", PathBuf::from("/opt/deckcraft-cli"))]);
        assert_eq!(v["deckcraft"]["type"], "http");
        assert_eq!(v["deckcraft"]["url"], "http://127.0.0.1:1/engine/deckcraft/p1/a1?t=t&r=/work/wt&w=/work/wt");
        assert!(v.get("figcraft").is_none());
        assert!(v["prism"].is_object());
    }

    #[test]
    fn codex_overrides_name_the_deckcraft_server() {
        let out = codex_engine_config(&ctx(Path::new("/unused"), "/work/wt"), "deckcraft");
        assert_eq!(out[0], "-c");
        assert_eq!(out[1], "mcp_servers.deckcraft.url=\"http://127.0.0.1:1/engine/deckcraft/p1/a1?t=t&r=/work/wt&w=/work/wt\"");
    }

    #[test]
    fn engine_url_escapes_odd_folder_names() {
        let c = ctx(Path::new("/unused"), "/w/내 폴더&x");
        assert_eq!(engine_url(&c, "deckcraft"), "http://127.0.0.1:1/engine/deckcraft/p1/a1?t=t&r=/w/%EB%82%B4%20%ED%8F%B4%EB%8D%94%26x&w=/w/%EB%82%B4%20%ED%8F%B4%EB%8D%94%26x");
    }

    #[test]
    fn deckcraft_is_not_a_safe_tool() {
        assert!(!SAFE_TOOLS.iter().any(|t| t.contains("deckcraft")));
    }

    #[test]
    fn shell_commands_are_not_preallowed_so_the_rule_gate_decides() {
        // the rule gate (team.rs is_safe_bash) passes the safe list and asks for the rest
        assert!(SAFE_TOOLS.iter().all(|t| !t.starts_with("Bash")));
        assert!(SAFE_TOOLS.contains(&"mcp__prism"));
    }
}

#[cfg(test)]
mod read_root_tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("prism-t35-launch-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn ctx<'a>(dir: &'a Path, cwd: &'a str, extra: &[&str]) -> Ctx<'a> {
        Ctx {
            kind: "claude", agent_id: "a1", project_id: "p1", base: "http://127.0.0.1:1", token: "t", dir,
            model: "", effort: "", permission_mode: "default", system: "", prompt: None, session_id: "s",
            resume: None, cwd, extra_read_roots: extra.iter().map(|s| s.to_string()).collect(), attach_dir: None, home: None, design_tools: false, advisor: "", chrome: false,
        }
    }

    /// (read roots, write roots) of an engine's args, in order
    fn roots(args: &[String]) -> (Vec<String>, Vec<String>) {
        let mut reads = vec![];
        let mut writes = vec![];
        for w in args.windows(2) {
            match w[0].as_str() {
                "--automation-read-root" => reads.push(w[1].clone()),
                "--automation-write-root" => writes.push(w[1].clone()),
                _ => {}
            }
        }
        (reads, writes)
    }

    #[test]
    fn lead_and_manager_read_all_workers_folders_and_write_only_their_own() {
        let dir = tmp("lead");
        let cwd = "/proj/.prism/worktrees/r1-t-1";
        let c = ctx(&dir, cwd, &["/proj/.prism/worktrees"]);
        let v = claude_mcp_servers(&c, &[("figcraft", PathBuf::from("/opt/figcraft-cli"))]);
        assert_eq!(v["figcraft"]["url"], format!("http://127.0.0.1:1/engine/figcraft/p1/a1?t=t&r={cwd}&r=/proj/.prism/worktrees&w={cwd}"));
        let (reads, writes) = roots(&engine_mcp_args(&c));
        assert_eq!(reads, vec![cwd.to_string(), "/proj/.prism/worktrees".to_string()]);
        assert_eq!(writes, vec![cwd.to_string()]);
    }

    #[test]
    fn worker_reads_and_writes_only_its_own_folder() {
        let dir = tmp("worker");
        let cwd = "/proj/.prism/worktrees/r1-t-2";
        let c = ctx(&dir, cwd, &[]);
        let v = claude_mcp_servers(&c, &[("figcraft", PathBuf::from("/opt/figcraft-cli"))]);
        assert_eq!(v["figcraft"]["url"], format!("http://127.0.0.1:1/engine/figcraft/p1/a1?t=t&r={cwd}&w={cwd}"));
        let (reads, writes) = roots(&engine_mcp_args(&c));
        assert_eq!(reads, vec![cwd.to_string()]);
        assert_eq!(writes, vec![cwd.to_string()]);
    }

    #[test]
    fn codex_gets_the_same_read_roots_as_claude() {
        let dir = tmp("codex");
        let c = ctx(&dir, "/work/wt", &["/work/.prism/worktrees"]);
        let out = codex_engine_config(&c, "figcraft");
        assert_eq!(out[1], "mcp_servers.figcraft.url=\"http://127.0.0.1:1/engine/figcraft/p1/a1?t=t&r=/work/wt&r=/work/.prism/worktrees&w=/work/wt\"");
    }

    #[test]
    fn build_creates_the_read_root_folder_so_the_engine_server_can_start() {
        let base = tmp("build");
        let worktrees = base.join("proj").join(".prism").join("worktrees");
        let agents = base.join("agents");
        let cwd = worktrees.join("r1-t-1").to_string_lossy().into_owned();
        assert!(!worktrees.exists());
        let c = ctx(&agents, &cwd, &[&worktrees.to_string_lossy()]);
        build(&c).unwrap();
        assert!(worktrees.is_dir());
    }

    #[test]
    fn codex_resumes_only_conversations_it_has_on_disk() {
        let home = std::env::temp_dir().join(format!("prism-t118-codex-home-{}", std::process::id()));
        let day = home.join("sessions/2026/11/25");
        std::fs::create_dir_all(&day).unwrap();
        std::fs::write(day.join("rollout-2026-11-25T14-52-33-01a21143-4c81-7633-99ad-705c573b63af.jsonl"), "{}").unwrap();
        let h = home.to_string_lossy();
        assert!(codex_thread_exists(Some(&h), "01a21143-4c81-7633-99ad-705c573b63af"));
        // an id Prism made up before the first turn, or one from another account's CODEX_HOME
        assert!(!codex_thread_exists(Some(&h), "5b0e6f0c-0000-4000-8000-000000000000"));
        assert!(!codex_thread_exists(Some(&h), ""));
        let other = home.join("other");
        assert!(!codex_thread_exists(Some(&other.to_string_lossy()), "01a21143-4c81-7633-99ad-705c573b63af"));
    }
}

/// Token budget: what Prism sends each role when it starts (system prompt, prism tool list, engine
/// tool lists, first message). `cargo test token_budget_report -- --nocapture` prints the table.
/// Tokens are estimated as characters / 4; Korean counts a little higher in practice, so it is
/// shown separately.
#[cfg(test)]
mod budget_tests {
    use super::*;
    use crate::prompts;
    use crate::team::TeamManager;
    use std::io::Write;
    use std::process::{Command, Stdio};
    use serde_json::Value;

    fn hangul(s: &str) -> usize {
        s.chars().filter(|c| ('\u{AC00}'..='\u{D7A3}').contains(c) || ('\u{3131}'..='\u{318E}').contains(c)).count()
    }

    /// Tools/list of an engine CLI as the model would see it (None when it isn't installed).
    fn engine_tools(cli: Option<PathBuf>) -> Option<String> {
        let cli = cli?;
        let dir = std::env::temp_dir().join("prism-budget");
        std::fs::create_dir_all(&dir).ok()?;
        let root = dir.to_string_lossy().into_owned();
        let mut child = Command::new(&cli)
            .args(["mcp", "--automation-read-root", &root, "--automation-write-root", &root])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let mut stdin = child.stdin.take()?;
        let msgs = [
            json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"budget","version":"0"}}}),
            json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
            json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
        ];
        for m in msgs {
            writeln!(stdin, "{m}").ok()?;
        }
        drop(stdin);
        let out = child.wait_with_output().ok()?;
        String::from_utf8_lossy(&out.stdout).lines().find_map(|line| {
            let v: Value = serde_json::from_str(line).ok()?;
            (v.get("id") == Some(&json!(2))).then(|| v["result"]["tools"].to_string())
        })
    }

    /// Which engine servers a member gets: both, for Claude members doing design work (what the
    /// launch rule gives them); Antigravity gets none either way.
    fn attached(kind: &str, design: bool) -> Vec<&'static str> {
        if kind == "claude" && design { vec!["figcraft", "deckcraft"] } else { vec![] }
    }

    #[test]
    fn token_budget_report() {
        let card = prompts::task_card(
            "T-1",
            "로그인 버튼 색 바꾸기",
            "로그인 화면의 확인 버튼을 파란색으로 바꿔 주세요. 다른 화면은 건드리지 마세요.",
            &["src/login.tsx".to_string()],
            &["npm test 통과".to_string()],
            Some("prism/c217/t-1"),
        );
        let engine_sizes: Vec<(&str, Option<String>)> = vec![
            ("figcraft", engine_tools(figcraft_cli())),
            ("deckcraft", engine_tools(deckcraft_cli())),
        ];
        let mut rows = vec![];
        for (kind, design) in [("claude", false), ("claude", true), ("antigravity", false)] {
            for role in ["lead", "mgr", "worker"] {
                let workers_dir = "/Users/me/proj/.prism/worktrees";
                let system = prompts::system(&prompts::Scope {
                    role,
                    can_use_managers: true,
                    auto_merge: false,
                    task_id: "T-1",
                    knowledge: ("", ""),
                    workspace: (role == "lead").then_some(("/Users/me/proj", "prism/c217/t-1")),
                    workers_dir: matches!(role, "lead" | "mgr").then_some(workers_dir),
                    run: "ab12",
                    slides: false,
                    advisor: false,
                });
                let prism = TeamManager::prism_tools(role, true).len();
                let prism_json = serde_json::to_string(&TeamManager::prism_tools(role, true)).unwrap();
                let engines: String = attached(kind, design)
                    .iter()
                    .filter_map(|name| engine_sizes.iter().find(|(n, _)| n == name).and_then(|(_, t)| t.clone()))
                    .collect();
                let first = if role == "lead" { String::new() } else { card.clone() };
                let mode = if design { "디자인" } else { "일반" };
                let total_text = format!("{system}{prism_json}{engines}{first}");
                rows.push((kind, role, system.clone(), prism, prism_json.clone(), engines.clone(), first.clone(), total_text.clone()));
                println!(
                    "[budget] {kind:<11} {mode:<4} {role:<6} system {:>5}자(한글 {:>5}) | prism도구 {prism}개 {:>5}자 | 엔진도구 {:>6}자 | 첫메시지 {:>4}자 | 합계 {:>6}자(한글 {:>5}) ≈ {:>5}토큰",
                    system.chars().count(),
                    hangul(&system),
                    prism_json.chars().count(),
                    engines.chars().count(),
                    first.chars().count(),
                    total_text.chars().count(),
                    hangul(&total_text),
                    total_text.chars().count() / 4,
                );
            }
        }
        // the engines' own tool lists are only measurable where the CLIs are installed
        for (name, t) in &engine_sizes {
            println!("[budget] engine {name}: {} 자", t.as_ref().map_or(0, |s| s.chars().count()));
        }
        assert!(!rows.is_empty());
    }

    #[test]
    fn only_design_work_gets_the_design_engines() {
        assert!(is_design_work("로그인 화면 시안 만들기"));
        assert!(is_design_work("발표 슬라이드 3장 (deckcraft)"));
        assert!(is_design_work("Figma 파일 정리"));
        assert!(!is_design_work("로그인 버튼 색 바꾸기 npm test 통과"));
        assert!(!is_design_work("API 응답 캐시 추가 src/api.rs"));
        let dir = std::env::temp_dir();
        let mut c = Ctx {
            kind: "claude", agent_id: "a1", project_id: "p1", base: "http://127.0.0.1:1", token: "t", dir: &dir,
            model: "", effort: "", permission_mode: "default", system: "", prompt: None, session_id: "s", resume: None,
            cwd: "/work/wt", extra_read_roots: vec![], attach_dir: None, home: None, design_tools: false, advisor: "", chrome: false,
        };
        assert!(engines_for(&c).is_empty(), "normal work gets no design engines");
        c.design_tools = true;
        assert_eq!(engines_for(&c).len(), installed_engines().len());
    }
}

#[cfg(test)]
mod chrome_tests {
    use super::*;

    fn ctx<'a>(dir: &'a Path, chrome: bool) -> Ctx<'a> {
        Ctx {
            kind: "claude", agent_id: "a1", project_id: "p1", base: "http://127.0.0.1:1", token: "t", dir,
            model: "", effort: "", permission_mode: "default", system: "", prompt: None, session_id: "s",
            resume: None, cwd: "/work/wt", extra_read_roots: vec![], attach_dir: None, home: None, design_tools: false, advisor: "", chrome,
        }
    }

    /// A fresh folder for one test's config files.
    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("prism-chrome-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn claude_gets_chrome_flag_only_when_on() {
        let dir = scratch("claude");
        let off = build(&ctx(&dir, false)).unwrap();
        assert!(!off.args.iter().any(|a| a == "--chrome" || a == "--no-chrome"), "off = the argv as before");
        let on = build(&ctx(&dir, true)).unwrap();
        assert_eq!(on.args.iter().filter(|a| *a == "--chrome").count(), 1);
        // the Claude MCP config gets no chrome server: the flag is what turns Chrome on for Claude
        let mcp = std::fs::read_to_string(dir.join("a1.mcp.json")).unwrap();
        assert!(!mcp.contains("chrome"), "{mcp}");
    }

    #[test]
    fn codex_gets_the_chrome_devtools_server_only_when_on() {
        let dir = scratch("codex");
        assert!(codex_chrome_config(&ctx(&dir, false)).is_empty(), "off adds nothing");
        let on = codex_chrome_config(&ctx(&dir, true));
        assert_eq!(on, vec![
            "-c".to_string(),
            "mcp_servers.chrome-devtools.command=\"npx\"".to_string(),
            "-c".to_string(),
            "mcp_servers.chrome-devtools.args=[\"-y\",\"chrome-devtools-mcp@1.16.0\"]".to_string(),
        ]);
    }

    #[test]
    fn chrome_helpers_name_one_server_and_claude_gets_a_flag_instead() {
        assert_eq!(chrome_mcp().0, "npx");
        assert_eq!(CHROME_MCP_NAME, "chrome-devtools");
        assert_eq!(chrome_args_claude(false), Vec::<String>::new());
        assert_eq!(chrome_args_claude(true), vec!["--chrome".to_string()]);
    }
}

#[cfg(test)]
mod model_tests {
    use super::*;

    fn arg_after<'a>(args: &'a [String], flag: &str) -> Option<&'a str> {
        args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).map(String::as_str)
    }
    fn env_of<'a>(env: &'a [(String, String)], k: &str) -> Option<&'a str> {
        env.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str())
    }

    #[test]
    fn a_card_can_lower_the_team_model_but_never_raise_it() {
        assert_eq!(capped_model(None, "sonnet"), "sonnet");
        assert_eq!(capped_model(Some(""), "sonnet"), "sonnet");
        assert_eq!(capped_model(Some("haiku"), "sonnet"), "haiku");
        assert_eq!(capped_model(Some("sonnet"), "sonnet"), "sonnet");
        assert_eq!(capped_model(Some("opus"), "sonnet"), "sonnet", "a card can't raise sonnet to opus");
        assert_eq!(capped_model(Some("opus"), "haiku"), "haiku");
        assert_eq!(capped_model(Some("claude-opus-5-5"), "claude-sonnet-5-5"), "claude-sonnet-5-5");
        assert_eq!(capped_model(Some("sonnet"), "opus"), "sonnet");
        // no team model (CLI default): only the cheaper ones
        assert_eq!(capped_model(Some("haiku"), ""), "haiku");
        assert_eq!(capped_model(Some("opus"), ""), "");
        // names we can't rank (another CLI's model) never replace the setting
        assert_eq!(capped_model(Some("gpt-5"), "sonnet"), "sonnet");
        assert_eq!(capped_model(Some("opus"), "gpt-5"), "gpt-5");
    }

    #[test]
    fn only_a_stronger_model_counts_as_above() {
        assert!(above_model("claude-opus-5-5", "sonnet"));
        assert!(above_model("claude-sonnet-5-5", "haiku"));
        assert!(!above_model("claude-haiku-5-5", "sonnet"), "Claude Code's own small helper model is fine");
        assert!(!above_model("claude-sonnet-5-5", "sonnet"));
        assert!(!above_model("claude-opus-5-5", ""), "no model set: nothing to compare");
    }

    /// A member launched with haiku/sonnet keeps it on a fresh start and on every restart (resume),
    /// and so do the sub-agents it starts itself.
    #[test]
    fn the_set_model_survives_restarts_and_pins_sub_agents() {
        let dir = std::env::temp_dir().join(format!("prism-t240-model-{}", std::process::id()));
        for model in ["haiku", "sonnet"] {
            for resume in [None, Some("s".to_string())] {
                let l = build(&Ctx {
                    kind: "claude", agent_id: "a1", project_id: "p1", base: "http://127.0.0.1:1", token: "t", dir: &dir,
                    model, effort: "", permission_mode: "default", system: "", prompt: None, session_id: "s",
                    resume: resume.clone(), cwd: "/work/wt", extra_read_roots: vec![], attach_dir: None, home: None, design_tools: false, advisor: "", chrome: false,
                })
                .unwrap();
                assert_eq!(arg_after(&l.args, "--model"), Some(model), "resume={resume:?}");
                assert_eq!(env_of(&l.env, "CLAUDE_CODE_SUBAGENT_MODEL"), Some(model));
                assert_eq!(env_of(&l.env, "CLAUDE_CODE_SUBAGENT_MODEL_FORCE"), Some("1"));
                assert_eq!(env_of(&l.env, "CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL"), Some(model));
                assert_eq!(env_of(&l.env, "CLAUDE_CODE_DISABLE_FAST_MODE"), Some("1"));
            }
        }
    }

    #[test]
    fn no_model_set_pins_nothing_but_still_keeps_fast_mode_off() {
        let env = claude_model_env("");
        assert_eq!(env_of(&env, "CLAUDE_CODE_SUBAGENT_MODEL"), None);
        assert_eq!(env_of(&env, "CLAUDE_CODE_DISABLE_FAST_MODE"), Some("1"));
    }

    #[test]
    fn advisor_option_is_passed_only_when_on_and_supported() {
        assert_eq!(advisor_args(true, "opus"), vec!["--advisor".to_string(), "opus".to_string()]);
        assert!(advisor_args(false, "opus").is_empty(), "an older CLI without the option gets none");
        assert!(advisor_args(true, "").is_empty(), "no advisor, no option");
    }

    #[test]
    fn advisor_needs_claude_code_2_1_337_or_newer() {
        assert!(version_supports_advisor("2.1.337 (Claude Code)\n"), "the installed minimum");
        assert!(version_supports_advisor("2.1.338 (Claude Code)"));
        assert!(version_supports_advisor("2.2.0 (Claude Code)"));
        assert!(version_supports_advisor("3.0.0 (Claude Code)"));
        assert!(!version_supports_advisor("2.1.336 (Claude Code)"), "one patch too old");
        assert!(!version_supports_advisor("2.0.99 (Claude Code)"));
        assert!(!version_supports_advisor(""), "version unknown: no advisor");
        assert!(!version_supports_advisor("claude: command not found"), "unreadable: no advisor");
        assert!(!version_supports_advisor("2.1 (Claude Code)"), "incomplete version: no advisor");
    }

    #[test]
    fn advisor_is_a_stronger_claude_model_for_a_claude_worker() {
        // sonnet worker, the 팀장 (or 총괄) stronger
        assert_eq!(advisor_model("claude", "worker", "sonnet", "opus").as_deref(), Some("opus"));
        assert_eq!(advisor_model("claude", "worker", "claude-sonnet-5-5", "claude-opus-5-5").as_deref(), Some("claude-opus-5-5"));
        // fable advisor is swapped for opus (fable needs a consent step)
        assert_eq!(advisor_model("claude", "worker", "sonnet", "fable").as_deref(), Some("opus"));
        assert_eq!(advisor_model("claude", "worker", "sonnet", "claude-fable-5-2").as_deref(), Some("opus"));
        // same or weaker: nothing attached
        assert_eq!(advisor_model("claude", "worker", "opus", "opus"), None);
        assert_eq!(advisor_model("claude", "worker", "opus", "sonnet"), None);
        assert_eq!(advisor_model("claude", "worker", "opus", "fable"), None, "fable becomes opus, which is not above opus");
        assert_eq!(advisor_model("claude", "worker", "sonnet", "sonnet"), None);
        // no advisor model, or nothing to compare with (CLI default worker model)
        assert_eq!(advisor_model("claude", "worker", "sonnet", ""), None);
        assert_eq!(advisor_model("claude", "worker", "", "opus"), None);
        assert_eq!(advisor_model("claude", "worker", "sonnet", "gpt-5"), None, "a model we can't rank is ignored");
    }

    #[test]
    fn advisor_only_for_sonnet_or_opus_workers_and_sonnet_or_opus_advisors() {
        // haiku worker: the CLI would refuse the advisor tool, so none
        assert_eq!(advisor_model("claude", "worker", "haiku", "opus"), None);
        assert_eq!(advisor_model("claude", "worker", "haiku", "fable"), None);
        assert_eq!(advisor_model("claude", "worker", "claude-haiku-5-5", "claude-opus-5-5"), None);
        // haiku advisor is not in the allowed list
        assert_eq!(advisor_model("claude", "worker", "sonnet", "haiku"), None);
    }

    #[test]
    fn advisor_never_goes_to_other_clis_or_to_the_leads() {
        assert_eq!(advisor_model("codex", "worker", "sonnet", "opus"), None, "a Codex worker");
        assert_eq!(advisor_model("antigravity", "worker", "sonnet", "opus"), None, "another CLI");
        assert_eq!(advisor_model("claude", "lead", "sonnet", "opus"), None, "the 총괄 itself");
        assert_eq!(advisor_model("claude", "mgr", "sonnet", "opus"), None, "a 팀장 itself");
        assert_eq!(advisor_model("claude", "deck", "sonnet", "opus"), None, "the PPTX AI");
    }
}

#[cfg(test)]
mod antigravity_tests {
    use super::*;

    fn ctx<'a>(dir: &'a Path, design: bool, effort: &'a str) -> Ctx<'a> {
        Ctx {
            kind: "antigravity", agent_id: "a1", project_id: "p1", base: "http://127.0.0.1:1", token: "t", dir,
            model: "", effort, permission_mode: "default", system: "", prompt: None, session_id: "s", resume: None,
            cwd: "/work/wt", extra_read_roots: vec![], attach_dir: None, home: None, design_tools: design, advisor: "", chrome: false,
        }
    }

    #[test]
    fn design_engines_become_stdio_bridges_to_the_same_endpoint_as_claude() {
        let dir = std::env::temp_dir();
        let c = ctx(&dir, true, "");
        let got = acp_engines(&c, &[("figcraft", PathBuf::from("/opt/figcraft-cli"))], "/bin/prism");
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].0, "figcraft");
        assert_eq!(got[0].1, "/bin/prism");
        assert_eq!(got[0].2[0], "--mcp-bridge");
        assert_eq!(got[0].2[1], "http://127.0.0.1:1/engine/figcraft/p1/a1?t=t&r=/work/wt&w=/work/wt");
        assert!(acp_engines(&c, &[], "/bin/prism").is_empty(), "no engine installed: none");
    }

    #[test]
    fn effort_and_engines_are_only_set_when_asked() {
        let dir = std::env::temp_dir();
        let off = antigravity(&ctx(&dir, false, "")).unwrap().acp.unwrap();
        assert!(off.engines.is_empty(), "not design work: no engines");
        assert!(off.effort.is_empty(), "no effort set: the session keeps its default");
        let on = antigravity(&ctx(&dir, false, "high")).unwrap().acp.unwrap();
        assert_eq!(on.effort, "high");
        assert_eq!(on.mcp_servers().as_array().map(Vec::len), Some(1), "only Prism's bridge, as before");
    }
}
