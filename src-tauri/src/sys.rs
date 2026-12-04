//! Process environment helpers: login-shell PATH, git, Claude trust.

use std::path::{Path, PathBuf};
use std::process::Command;

// ── CPU ───────────────────────────────────────────────

/// Is this an Intel build translated by Rosetta on an Apple chip Mac?
pub fn under_rosetta() -> bool {
    #[cfg(target_os = "macos")]
    {
        unsafe extern "C" {
            fn sysctlbyname(name: *const std::ffi::c_char, old: *mut std::ffi::c_void, old_len: *mut usize, new: *mut std::ffi::c_void, new_len: usize) -> std::ffi::c_int;
        }
        let mut translated: std::ffi::c_int = 0;
        let mut len = std::mem::size_of_val(&translated);
        // fails on Macs without Rosetta (the name doesn't exist there): not translated
        let ok = unsafe { sysctlbyname(c"sysctl.proc_translated".as_ptr(), (&raw mut translated).cast(), &mut len, std::ptr::null_mut(), 0) } == 0;
        return ok && translated == 1;
    }
    #[allow(unreachable_code)]
    false
}

// ── PATH ──────────────────────────────────────────────
//
// GUI apps start with a minimal PATH, and tools installed while Prism runs (Git, Claude Code, …)
// aren't on the PATH it started with. So Prism keeps its own search path: the login shell's PATH
// plus the usual install folders, re-read after every install. Every spawned process gets it.

static SEARCH_PATH: std::sync::RwLock<Option<std::ffi::OsString>> = std::sync::RwLock::new(None);

pub fn search_path() -> std::ffi::OsString {
    SEARCH_PATH.read().unwrap().clone().or_else(|| std::env::var_os("PATH")).unwrap_or_default()
}

fn login_shell_path() -> Option<String> {
    #[cfg(unix)]
    {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        let mut child = Command::new(&shell)
            .args(["-ilc", "printf '__PRISM__%s__PRISM__' \"$PATH\""])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
            .ok()?;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(4);
        loop {
            match child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if std::time::Instant::now() < deadline => std::thread::sleep(std::time::Duration::from_millis(50)),
                _ => {
                    let _ = child.kill();
                    return None;
                }
            }
        }
        let out = child.wait_with_output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        return text.split("__PRISM__").nth(1).filter(|p| !p.is_empty()).map(String::from);
    }
    #[allow(unreachable_code)]
    None
}

/// Where installers put things, in case the shell profile doesn't list them (yet).
fn extra_dirs() -> Vec<PathBuf> {
    let home = std::env::home_dir().unwrap_or_default();
    let mut v = vec![home.join(".local").join("bin")];
    #[cfg(unix)]
    v.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"].map(PathBuf::from));
    #[cfg(windows)]
    {
        let env = |k: &str| std::env::var_os(k).map(PathBuf::from).unwrap_or_default();
        v.extend([
            env("ProgramFiles").join("Git").join("cmd"),
            env("ProgramFiles").join("nodejs"),
            env("APPDATA").join("npm"),
            // Antigravity (Gemini) puts agy.exe here
            env("LOCALAPPDATA").join("agy").join("bin"),
            env("LOCALAPPDATA").join("Microsoft").join("WinGet").join("Links"),
            // winget itself, Git installed for this user only, and PowerShell
            env("LOCALAPPDATA").join("Microsoft").join("WindowsApps"),
            env("LOCALAPPDATA").join("Programs").join("Git").join("cmd"),
            env("SystemRoot").join("System32").join("WindowsPowerShell").join("v1.0"),
        ]);
    }
    v
}

/// Rebuild the search path (startup, and after installing a tool).
pub fn refresh_path() {
    let base = login_shell_path().map(std::ffi::OsString::from).or_else(|| std::env::var_os("PATH")).unwrap_or_default();
    let mut dirs: Vec<PathBuf> = std::env::split_paths(&base).collect();
    // Windows: installers write the new PATH to the registry, which a running app doesn't see
    #[cfg(windows)]
    if let Some(saved) = portable_pty::CommandBuilder::new_default_prog().get_env("PATH") {
        for d in std::env::split_paths(saved) {
            if !d.as_os_str().is_empty() && !dirs.contains(&d) {
                dirs.push(d);
            }
        }
    }
    for d in extra_dirs() {
        if d.is_dir() && !dirs.contains(&d) {
            dirs.push(d);
        }
    }
    if let Ok(joined) = std::env::join_paths(dirs) {
        *SEARCH_PATH.write().unwrap() = Some(joined);
    }
}

/// Startup: build the search path and adopt it for the whole process.
pub fn adopt_login_path() {
    refresh_path();
    // SAFETY: called once at startup before any other thread reads the environment.
    unsafe { std::env::set_var("PATH", search_path()) };
}

/// How to run a `.cmd`/`.bat` file. With spaces or `&()^@` in its path, plain `cmd /c "<path>" …`
/// can lose the quotes around it (cmd strips them when there is more than one pair or a special
/// character), so `call` goes in front.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn cmd_shim(path: String) -> (String, Vec<String>) {
    let lead: &[&str] = if path.contains([' ', '\t', '&', '(', ')', '^', '@']) { &["/d", "/c", "call"] } else { &["/c"] };
    let mut args: Vec<String> = lead.iter().map(|a| a.to_string()).collect();
    args.push(path);
    ("cmd".into(), args)
}

/// Windows lookup: per folder, the `.exe` first, then the `.cmd`/`.bat` npm leaves.
#[cfg_attr(not(windows), allow(dead_code))]
fn find_windows(dirs: impl Iterator<Item = PathBuf>, program: &str, present: impl Fn(&Path) -> bool) -> Option<(String, Vec<String>)> {
    for dir in dirs {
        let exe = dir.join(format!("{program}.exe"));
        if present(&exe) {
            return Some((exe.to_string_lossy().into_owned(), vec![]));
        }
        for ext in ["cmd", "bat"] {
            let shim = dir.join(format!("{program}.{ext}"));
            if present(&shim) {
                return Some(cmd_shim(shim.to_string_lossy().into_owned()));
            }
        }
    }
    None
}

/// Find `program` on Prism's search path. On Windows, npm-installed CLIs are `.cmd` shims that
/// CreateProcess can't start directly, so those run through `cmd`.
/// Returns (program, leading args).
pub fn resolve(program: &str) -> (String, Vec<String>) {
    if std::path::Path::new(program).is_absolute() {
        return (program.into(), vec![]);
    }
    let path = search_path();
    #[cfg(windows)]
    {
        // `winget` is a Store "app execution alias": `is_file` can't follow it, but it runs
        let present = |p: &Path| p.is_file() || p.symlink_metadata().is_ok_and(|m| !m.is_dir());
        if let Some(found) = find_windows(std::env::split_paths(&path), program, present) {
            return found;
        }
    }
    #[cfg(unix)]
    if let Some(found) = find_unix(std::env::split_paths(&path), program) {
        return (found, vec![]);
    }
    (program.into(), vec![])
}

/// Unix lookup: the first executable `program` in `dirs`, as the path it was found at. A symlink
/// (`~/.local/bin/claude` → `…/versions/<ver>`) is checked through to its target but kept as the
/// link — never resolved — so the next lookup follows the link to whatever version it names now.
/// A link whose target is gone (mid-update) is skipped.
#[cfg(unix)]
fn find_unix(dirs: impl Iterator<Item = PathBuf>, program: &str) -> Option<String> {
    use std::os::unix::fs::PermissionsExt;
    dirs.map(|d| d.join(program))
        .find(|c| c.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0))
        .map(|c| c.to_string_lossy().into_owned())
}

pub fn which(program: &str) -> Option<String> {
    let (p, lead) = resolve(program);
    (std::path::Path::new(&p).is_absolute() || !lead.is_empty()).then_some(p)
}

pub fn command(program: &str) -> Command {
    let (exe, lead) = resolve(program);
    #[allow(unused_mut)]
    let mut c = Command::new(exe);
    c.args(lead).env("PATH", search_path());
    hide_console(&mut c);
    c
}

/// Windows: a console program started from the app would otherwise open its own black window.
pub fn hide_console(c: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    #[cfg(not(windows))]
    let _ = c;
}

/// Windows: ends process `pid` and everything it started. Ending only the process leaves its
/// children running, and for an npm CLI (`cmd /c codex.cmd` → node → codex) the one process is
/// just the `cmd` in front.
#[cfg(windows)]
pub fn kill_pid_tree(pid: u32) {
    let _ = command("taskkill").args(["/T", "/F", "/PID", &pid.to_string()]).output();
}

/// `Child::kill`, taking the whole process tree with it on Windows (see `kill_pid_tree`).
pub fn kill_tree(child: &mut std::process::Child) -> std::io::Result<()> {
    // only while it runs: the tree is found through the live parent
    #[cfg(windows)]
    if matches!(child.try_wait(), Ok(None)) {
        kill_pid_tree(child.id());
        // taskkill ended it already: `kill` would only report that it's gone
        if matches!(child.try_wait(), Ok(Some(_))) {
            return Ok(());
        }
    }
    child.kill()
}

// ── folders ───────────────────────────────────────────

/// `\\?\C:\x` → `C:\x`, `\\?\UNC\server\share` → `\\server\share`; anything else as it is.
#[cfg_attr(not(windows), allow(dead_code))]
fn without_verbatim(path: &str) -> String {
    let Some(rest) = path.strip_prefix(r"\\?\") else { return path.to_string() };
    if let Some(share) = rest.strip_prefix(r"UNC\") {
        return format!(r"\\{share}");
    }
    if rest.as_bytes().get(1) == Some(&b':') { rest.to_string() } else { path.to_string() }
}

/// Windows: the ordinary spelling of a folder. `git worktree add` fails under a `\\?\` one.
pub fn plain_path(path: &str) -> String {
    #[cfg(windows)]
    return without_verbatim(path);
    #[cfg(not(windows))]
    path.to_string()
}

/// `canonicalize` in the ordinary spelling (on Windows it answers with `\\?\`); `dir` if it fails.
pub fn real_dir(dir: PathBuf) -> PathBuf {
    let Ok(real) = std::fs::canonicalize(&dir) else { return dir };
    #[cfg(windows)]
    return PathBuf::from(plain_path(&real.to_string_lossy()));
    #[cfg(not(windows))]
    real
}

/// Whether two spellings name one folder. Windows: git answers `C:/a/b` for the app's `C:\a\b`
/// (and long names for short `NAME~1` ones).
pub fn same_dir(a: &str, b: &str) -> bool {
    #[cfg(windows)]
    return Path::new(a) == Path::new(b) || matches!((std::fs::canonicalize(a), std::fs::canonicalize(b)), (Ok(x), Ok(y)) if x == y);
    #[cfg(not(windows))]
    {
        a == b
    }
}

/// Whether `path` is inside a project's `.prism/worktrees` (either slash on Windows).
pub fn is_work_copy(path: &str) -> bool {
    #[cfg(windows)]
    let path = path.replace('\\', "/");
    path.contains("/.prism/worktrees/")
}

// ── git ───────────────────────────────────────────────

pub fn git(cwd: &str, args: &[&str]) -> Result<String, String> {
    let out = command("git").arg("-C").arg(cwd).args(args).output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn current_branch(path: &str) -> Option<String> {
    git(path, &["rev-parse", "--abbrev-ref", "HEAD"]).ok()
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub path: String,
    pub branch: Option<String>,
    pub is_main: bool,
}

/// Every worktree of `repo` in git's order (the main one first): (path, branch).
fn all_worktrees(repo: &str) -> Vec<(String, Option<String>)> {
    let Ok(out) = git(repo, &["worktree", "list", "--porcelain"]) else { return vec![] };
    let mut list = vec![];
    for block in out.split("\n\n") {
        let mut path = None;
        let mut branch = None;
        for line in block.lines() {
            if let Some(p) = line.strip_prefix("worktree ") {
                path = Some(p.to_string());
            } else if let Some(b) = line.strip_prefix("branch ") {
                branch = Some(b.trim_start_matches("refs/heads/").to_string());
            }
        }
        if let Some(path) = path {
            list.push((path, branch));
        }
    }
    list
}

pub fn worktrees(repo: &str) -> Vec<WorktreeInfo> {
    let mut list: Vec<WorktreeInfo> = vec![];
    for (path, branch) in all_worktrees(repo) {
        // agent worktrees live under .prism/ — not something to open a team on
        if path.contains("/.prism/worktrees/") {
            continue;
        }
        list.push(WorktreeInfo { is_main: list.is_empty(), path, branch });
    }
    list
}

/// The work copies members run in (`<project>/.prism/worktrees/…`), not the project's own folders.
pub fn work_copies(repo: &str) -> Vec<WorktreeInfo> {
    all_worktrees(repo)
        .into_iter()
        .filter(|(path, _)| path.contains("/.prism/worktrees/"))
        .map(|(path, branch)| WorktreeInfo { path, branch, is_main: false })
        .collect()
}

/// Whether `branch`'s commits are all in `into` (the work has landed there).
pub fn is_merged(repo: &str, branch: &str, into: &str) -> bool {
    git(repo, &["merge-base", "--is-ancestor", branch, into]).is_ok()
}

/// Creates `branch` from `base_cwd`'s HEAD, checked out at `path`.
pub fn add_worktree(base_cwd: &str, path: &Path, branch: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    git(base_cwd, &["worktree", "add", "-b", branch, &path.to_string_lossy(), "HEAD"]).map(|_| ())
}

/// Lets a new work copy use the project's installed packages instead of installing its own: a link
/// to `<repo>/node_modules`. Only when git ignores `node_modules` there, so the link never gets
/// committed. Best effort: without it the copy simply has no packages.
pub fn share_node_modules(repo: &str, work: &Path) {
    let src = Path::new(repo).join("node_modules");
    let dst = work.join("node_modules");
    if !src.is_dir() || dst.exists() || dst.is_symlink() {
        return;
    }
    if git(&work.to_string_lossy(), &["check-ignore", "-q", "node_modules"]).is_err() {
        return;
    }
    #[cfg(unix)]
    let _ = std::os::unix::fs::symlink(&src, &dst);
}

/// The sizes of the files under `dir` added up, without following links.
#[cfg_attr(not(windows), allow(dead_code))]
fn file_bytes(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => file_bytes(&e.path()),
            // on Windows the size comes with the listing: no extra open per file
            Ok(t) if t.is_file() => e.metadata().map(|m| m.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

/// Disk space used by `path` in bytes (`du`; Windows has none, so the files are added up there);
/// 0 when it is missing.
pub fn disk_bytes(path: &str) -> u64 {
    if !Path::new(path).exists() {
        return 0;
    }
    #[cfg(windows)]
    return file_bytes(Path::new(path));
    #[cfg(not(windows))]
    {
        let Ok(out) = command("du").args(["-sk", path]).output() else { return 0 };
        String::from_utf8_lossy(&out.stdout).split_whitespace().next().and_then(|kb| kb.parse::<u64>().ok()).unwrap_or(0) * 1024
    }
}

/// Makes `path` a git repo with at least one commit (agents branch their worktrees from HEAD).
/// Existing files go into that first commit so every agent sees them.
pub fn ensure_repo(path: &str) -> Result<(), String> {
    if !std::path::Path::new(path).join(".git").exists() {
        git(path, &["init", "-b", "main"])?;
    }
    if git(path, &["rev-parse", "--verify", "HEAD"]).is_ok() {
        return Ok(());
    }
    exclude_prism_dir(path);
    git(path, &["add", "-A"])?;
    let has_identity = git(path, &["config", "user.email"]).map(|e| !e.is_empty()).unwrap_or(false);
    let mut args = vec![];
    if !has_identity {
        args.extend(["-c", "user.name=Prism", "-c", "user.email=prism@localhost"]);
    }
    args.extend(["commit", "--allow-empty", "-m", "Prism: 첫 커밋"]);
    git(path, &args).map(|_| ())
}

/// A brand-new, empty project folder → git repo with one (empty) first commit. Same result as
/// `ensure_repo` but with 3 git programs instead of 6: nothing to look up or add in a new folder.
pub fn init_new_repo(path: &str) -> Result<(), String> {
    git(path, &["init", "-b", "main"])?;
    let exclude = std::path::Path::new(path).join(".git").join("info").join("exclude");
    let current = std::fs::read_to_string(&exclude).unwrap_or_default();
    let _ = std::fs::create_dir_all(exclude.parent().unwrap());
    let _ = std::fs::write(&exclude, format!("{current}{}.prism/\n", if current.ends_with('\n') || current.is_empty() { "" } else { "\n" }));
    let has_identity = git(path, &["config", "user.email"]).map(|e| !e.is_empty()).unwrap_or(false);
    let mut args = vec![];
    if !has_identity {
        args.extend(["-c", "user.name=Prism", "-c", "user.email=prism@localhost"]);
    }
    args.extend(["commit", "--allow-empty", "-m", "Prism: 첫 커밋"]);
    git(path, &args).map(|_| ())
}

/// Keeps `.prism/` out of `git status` without touching the tracked .gitignore.
pub fn exclude_prism_dir(repo: &str) {
    let Ok(common) = git(repo, &["rev-parse", "--path-format=absolute", "--git-common-dir"]) else { return };
    let file = PathBuf::from(common).join("info").join("exclude");
    let current = std::fs::read_to_string(&file).unwrap_or_default();
    if !current.lines().any(|l| l.trim() == ".prism/") {
        let _ = std::fs::create_dir_all(file.parent().unwrap());
        let _ = std::fs::write(&file, format!("{current}{}.prism/\n", if current.ends_with('\n') || current.is_empty() { "" } else { "\n" }));
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub path: String,
    pub code: String,
}

pub fn changes(cwd: &str) -> Vec<Change> {
    let Ok(out) = git(cwd, &["status", "--porcelain=v1", "-uall"]) else { return vec![] };
    out.lines()
        .filter(|l| l.len() > 3)
        .map(|l| Change { code: l[..2].trim().to_string(), path: l[3..].to_string() })
        .filter(|c| !c.path.starts_with(".prism/"))
        .collect()
}

/// What in `cwd` isn't committed, as paths from the repo's top (`.prism/` left out). Read with `-z`,
/// so Korean names and spaces come through as they are.
pub struct Unsaved {
    /// Tracked files whose edits aren't staged.
    pub edited: Vec<String>,
    /// Files with staged changes.
    pub staged: Vec<String>,
    /// New files git doesn't track yet.
    pub untracked: Vec<String>,
}

pub fn unsaved(cwd: &str) -> Unsaved {
    Unsaved {
        edited: paths(cwd, &["diff", "--name-only", "--no-renames", "-z"]),
        staged: paths(cwd, &["diff", "--cached", "--name-only", "--no-renames", "-z"]),
        untracked: paths(cwd, &["ls-files", "--others", "--exclude-standard", "-z"]),
    }
}

/// The paths a `-z` git listing names (`.prism/` left out).
pub fn paths(cwd: &str, args: &[&str]) -> Vec<String> {
    let Ok(out) = git(cwd, args) else { return vec![] };
    out.split('\0').filter(|p| !p.is_empty() && !p.starts_with(".prism/")).map(String::from).collect()
}

pub fn diff(cwd: &str, path: &str) -> String {
    let tracked = git(cwd, &["diff", "HEAD", "--", path]).unwrap_or_default();
    if !tracked.is_empty() {
        return tracked;
    }
    // untracked: show as a full addition
    let out = command("git")
        .arg("-C")
        .arg(cwd)
        .args(["diff", "--no-index", "--", "/dev/null", path])
        .output();
    out.map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default()
}

// ── Claude trust ──────────────────────────────────────

fn claude_json(config_dir: Option<&str>) -> Option<PathBuf> {
    match config_dir.map(PathBuf::from).or_else(|| std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from)) {
        Some(dir) => Some(dir.join(".claude.json")),
        None => std::env::home_dir().map(|h| h.join(".claude.json")),
    }
}

/// How Claude Code names a folder under `projects` in `.claude.json`. On Windows that is with `/`
/// ("D:/work/My Proj").
fn trust_key(dir: &str) -> String {
    let key = real_dir(PathBuf::from(dir)).to_string_lossy().into_owned();
    #[cfg(windows)]
    let key = key.replace('\\', "/");
    key
}

/// Marks `dir` as trusted for Claude Code so agents don't stall on the folder-trust prompt.
/// Agent worktrees live under the project dir, so trusting the project root covers them.
/// Only touches the one project entry; everything else in the file is preserved.
pub fn ensure_claude_trust(dir: &str, config_dir: Option<&str>) {
    let Some(file) = claude_json(config_dir) else { return };
    let Ok(text) = std::fs::read_to_string(&file) else { return };
    let Ok(mut root) = serde_json::from_str::<serde_json::Value>(&text) else { return };
    let key = trust_key(dir);
    let Some(projects) = root.get_mut("projects").and_then(|p| p.as_object_mut()) else { return };
    let entry = projects.entry(key).or_insert_with(|| serde_json::json!({}));
    if entry.get("hasTrustDialogAccepted").and_then(|v| v.as_bool()) == Some(true) {
        return;
    }
    if let Some(obj) = entry.as_object_mut() {
        obj.insert("hasTrustDialogAccepted".into(), true.into());
    }
    let Ok(out) = serde_json::to_string_pretty(&root) else { return };
    let tmp = file.with_extension("json.prism-tmp");
    if std::fs::write(&tmp, out).is_ok() {
        let _ = std::fs::rename(&tmp, &file);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Claude Code's self-update moves `bin/claude` (a link) to a new version and deletes the old one.
    #[cfg(unix)]
    #[test]
    fn unix_lookup_keeps_the_link_and_follows_an_update() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let root = std::env::temp_dir().join(format!("prism-which-{}", uuid::Uuid::new_v4()));
        let (bin, versions) = (root.join("bin"), root.join("versions"));
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::create_dir_all(&versions).unwrap();
        let make = |v: &str| {
            let f = versions.join(v);
            std::fs::write(&f, "#!/bin/sh\n").unwrap();
            std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
            f
        };
        let link = bin.join("claude");
        let v1 = make("1.0.0");
        symlink(&v1, &link).unwrap();
        let find = || find_unix([bin.clone()].into_iter(), "claude");
        // the link itself, not the version it points at
        assert_eq!(find().as_deref(), Some(link.to_str().unwrap()));
        // mid-update: link points at a deleted version → not found (not a stale path)
        std::fs::remove_file(&v1).unwrap();
        assert_eq!(find(), None);
        let v2 = make("2.0.0");
        std::fs::remove_file(&link).unwrap();
        symlink(&v2, &link).unwrap();
        assert_eq!(find().as_deref(), Some(link.to_str().unwrap()));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn windows_lookup_prefers_exe_then_cmd_in_folder_order() {
        let dirs = || ["a", "b"].map(PathBuf::from).into_iter();
        let has = |files: &'static [&str]| move |p: &Path| files.iter().any(|f| p == Path::new(f.split('/').next().unwrap()).join(f.split('/').nth(1).unwrap()));
        let found = find_windows(dirs(), "codex", has(&["b/codex.exe", "a/codex.cmd"])).unwrap();
        assert_eq!(found.0, "cmd");
        assert_eq!(found.1[0], "/c");
        let found = find_windows(dirs(), "codex", has(&["a/codex.exe", "a/codex.cmd"])).unwrap();
        assert!(found.0.ends_with("codex.exe") && found.1.is_empty());
        assert!(find_windows(dirs(), "codex", has(&["a/claude.exe"])).is_none());
    }

    /// The grandchild holds the output pipe, so the pipe only ends once it is gone too.
    #[cfg(windows)]
    #[test]
    fn stopping_a_cmd_program_stops_what_it_started() {
        use std::io::Read;
        let mut child = command("cmd").args(["/d", "/c", "ping -n 60 127.0.0.1"]).stdout(std::process::Stdio::piped()).spawn().unwrap();
        let mut out = child.stdout.take().unwrap();
        let mut first = [0u8; 1];
        out.read_exact(&mut first).unwrap(); // ping is up
        let began = std::time::Instant::now();
        kill_tree(&mut child).unwrap();
        out.read_to_end(&mut vec![]).unwrap();
        child.wait().unwrap();
        assert!(began.elapsed() < std::time::Duration::from_secs(15), "ping kept running: {:?}", began.elapsed());
    }

    /// Windows has no `du`, and a stock Git install doesn't put its copy on PATH.
    #[cfg(windows)]
    #[test]
    fn folder_size_counts_the_files() {
        let dir = std::env::temp_dir().join(format!("prism-size-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("a.bin"), vec![0u8; 100_000]).unwrap();
        std::fs::write(dir.join("sub").join("b.bin"), vec![0u8; 50_000]).unwrap();
        let size = disk_bytes(&dir.to_string_lossy());
        let _ = std::fs::remove_dir_all(&dir);
        assert!(size >= 150_000, "size was {size}");
    }

    #[test]
    fn only_the_verbatim_prefix_of_drives_and_shares_is_dropped() {
        assert_eq!(without_verbatim(r"\\?\C:\work\a"), r"C:\work\a");
        assert_eq!(without_verbatim(r"\\?\UNC\nas\share\a"), r"\\nas\share\a");
        assert_eq!(without_verbatim(r"\\?\Volume{1234}\a"), r"\\?\Volume{1234}\a");
        assert_eq!(without_verbatim(r"C:\work\a"), r"C:\work\a");
    }

    #[test]
    fn files_in_subfolders_are_added_up() {
        let dir = std::env::temp_dir().join(format!("prism-bytes-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("a.bin"), vec![0u8; 1000]).unwrap();
        std::fs::write(dir.join("sub").join("b.bin"), vec![0u8; 500]).unwrap();
        let size = file_bytes(&dir);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(size, 1500);
    }

    /// An imported folder, as the app keeps it, must take work copies and match Claude's spelling.
    #[cfg(windows)]
    #[test]
    fn a_resolved_folder_takes_work_copies_and_is_named_like_claude_names_it() {
        let dir = std::env::temp_dir().join(format!("prism real {}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let real = real_dir(dir.clone()).to_string_lossy().into_owned();
        assert!(!real.starts_with(r"\\?\"), "{real}");
        git(&real, &["init", "-b", "main"]).unwrap();
        git(&real, &["-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "--allow-empty", "-m", "a"]).unwrap();
        let copy = Path::new(&real).join(".prism").join("worktrees").join("x");
        add_worktree(&real, &copy, "prism/x").unwrap();
        let listed = work_copies(&real);
        assert!(same_dir(&listed[0].path, &copy.to_string_lossy()), "{}", listed[0].path);
        assert!(is_work_copy(&copy.to_string_lossy()));
        // `git rev-parse` spells it the way Claude Code does
        assert_eq!(trust_key(&real), git(&real, &["rev-parse", "--show-toplevel"]).unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cmd_files_with_awkward_paths_are_called() {
        assert_eq!(cmd_shim(r"C:\npm\codex.cmd".into()).1, ["/c", r"C:\npm\codex.cmd"]);
        for path in [r"C:\Users\Kim Min\npm\codex.cmd", r"C:\Tools(x86)\codex.cmd", r"C:\a&b\codex.cmd"] {
            assert_eq!(cmd_shim(path.into()).1, ["/d", "/c", "call", path]);
        }
    }
}
