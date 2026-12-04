//! The AI's deck, live: after each deckcraft call that changes something, Prism asks that member's
//! own engine for a copy of its open presentation and tells the editing screen
//! (`deck-live://update`), so slides and shapes show up one by one while the AI works, not only
//! when it finally saves.
//!
//! Why: an AI edits the deck inside its deckcraft engine (in memory) and the file on disk only
//! changes on `save_presentation`. The editing screen reads the file, so until that save nothing
//! of the AI's work was on screen (and an AI that saved late, or to another name, showed nothing).
//!
//! - the copy is written with `export` (not `save_presentation`): the engine keeps its own file
//!   path and unsaved mark, so the AI's later save still goes where it meant;
//! - it lands in `<member folder>/.prism/live/<member>.pptx` (`.prism/` is git-excluded), the only
//!   place the engine may write;
//! - calls that come in a burst make one copy: a copy runs at most every `GAP`, the newest wins;
//! - `inspect_document` tells which file the engine has open and which slide/shapes it is on, so the
//!   screen can follow that slide and outline what changed.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::engines::Key;

/// Shortest time between two copies of one member's deck.
const GAP: Duration = Duration::from_millis(250);
/// The engine answers in well under this; a slow one just skips a frame.
pub const CALL_TIMEOUT: Duration = Duration::from_secs(30);

static APP: OnceLock<AppHandle> = OnceLock::new();

/// Copies running or asked for, by member (project, agent).
#[derive(Default)]
struct Slot {
    running: bool,
    again: bool,
}
static SLOTS: std::sync::LazyLock<Mutex<HashMap<(String, String), Slot>>> = std::sync::LazyLock::new(Default::default);
/// The last copy of each member's deck (for `deck_live_read`).
static LAST: std::sync::LazyLock<Mutex<HashMap<(String, String), PathBuf>>> = std::sync::LazyLock::new(Default::default);

pub fn init(app: AppHandle) {
    let _ = APP.set(app);
}

/// deckcraft tools that only look or write elsewhere: they change nothing on the slides.
const READ_ONLY: [&str; 8] = ["inspect_document", "inspect_slide", "render_slide", "screenshot", "list_commands", "export", "save_presentation", "call_app"];

/// Whether a `tools/call` may have changed the open deck.
pub fn changes_deck(engine: &str, params: &Value) -> bool {
    if engine != "deckcraft" {
        return false;
    }
    let tool = params.get("name").and_then(Value::as_str).unwrap_or("");
    !tool.is_empty() && !READ_ONLY.contains(&tool)
}

/// After a deckcraft call that changed the deck: make a copy for the screen (in the background).
/// `ask` sends one request to that member's engine (method, params) and returns its answer.
pub fn after_call<F>(key: &Key, ask: F)
where
    F: Fn(&str, Value) -> Result<Value, String> + Send + 'static,
{
    let Some(app) = APP.get().cloned() else { return };
    let Some(root) = key.writes.first().map(PathBuf::from) else { return };
    let member = (key.project.clone(), key.agent.clone());
    {
        let mut slots = SLOTS.lock().unwrap_or_else(|e| e.into_inner());
        let slot = slots.entry(member.clone()).or_default();
        if slot.running {
            slot.again = true;
            return;
        }
        slot.running = true;
    }
    std::thread::spawn(move || loop {
        // a short wait gathers a burst of calls into one copy
        std::thread::sleep(GAP);
        if let Some(s) = SLOTS.lock().unwrap_or_else(|e| e.into_inner()).get_mut(&member) {
            s.again = false;
        }
        if let Some(ev) = copy_now(&app, &root, &member, &ask) {
            let _ = app.emit("deck-live://update", ev);
        }
        let mut slots = SLOTS.lock().unwrap_or_else(|e| e.into_inner());
        let s = slots.entry(member.clone()).or_default();
        if !s.again {
            s.running = false;
            break;
        }
    });
}

/// One copy: what the engine has open, written to the member's live file. None when nothing is open.
fn copy_now<F>(app: &AppHandle, root: &Path, member: &(String, String), ask: &F) -> Option<Value>
where
    F: Fn(&str, Value) -> Result<Value, String>,
{
    let doc = tool_json(ask("tools/call", json!({ "name": "inspect_document", "arguments": {} })).ok()?)?;
    let file = live_file(root, &member.1);
    std::fs::create_dir_all(file.parent()?).ok()?;
    let out = ask("tools/call", json!({ "name": "export", "arguments": { "path": file.to_string_lossy(), "format": "pptx" } })).ok()?;
    if out.pointer("/result/isError").and_then(Value::as_bool) == Some(true) || out.get("error").is_some() {
        return None;
    }
    LAST.lock().unwrap_or_else(|e| e.into_inner()).insert(member.clone(), file);
    let lead = lead_folder(app, &member.0);
    Some(event(member, &doc, root, lead.as_deref()))
}

/// The `deck-live://update` payload. `doc` is the open file relative to the 총괄's folder (None:
/// not saved yet, or outside it); `lead` says the member works in the 총괄's own folder.
fn event(member: &(String, String), doc: &Value, root: &Path, lead: Option<&Path>) -> Value {
    let in_lead = lead.is_some_and(|l| same_dir(l, root));
    let path = doc.get("path").and_then(Value::as_str).map(PathBuf::from);
    let rel = match (lead, path) {
        (Some(l), Some(p)) => rel_in(l, &p),
        _ => None,
    };
    let sel = doc.get("selection").cloned().unwrap_or(Value::Null);
    json!({
        "projectId": member.0,
        "agentId": member.1,
        "lead": in_lead,
        "doc": rel,
        "slide": sel.get("slide").and_then(Value::as_u64),
        "shapes": sel.get("shapes").cloned().filter(Value::is_array).unwrap_or(json!([])),
        "slides": doc.get("slides").and_then(Value::as_array).map(|a| a.len()),
        "at": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0),
    })
}

/// The JSON an MCP tool answered with (its first text block).
fn tool_json(v: Value) -> Option<Value> {
    let r = v.get("result")?;
    if r.get("isError").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    if let Some(s) = r.get("structuredContent").filter(|s| s.is_object()) {
        return Some(s.clone());
    }
    let text = r.get("content")?.as_array()?.iter().find_map(|c| c.get("text").and_then(Value::as_str))?;
    serde_json::from_str(text).ok()
}

fn live_file(root: &Path, agent: &str) -> PathBuf {
    let safe: String = agent.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    root.join(".prism").join("live").join(format!("{safe}.pptx"))
}

fn canon(p: &Path) -> PathBuf {
    std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

fn same_dir(a: &Path, b: &Path) -> bool {
    canon(a) == canon(b)
}

/// `p` relative to `dir` with "/" separators, when it is inside.
fn rel_in(dir: &Path, p: &Path) -> Option<String> {
    let full = if p.is_absolute() { p.to_path_buf() } else { dir.join(p) };
    let full = full.parent().map(|d| canon(d).join(full.file_name().unwrap_or_default())).unwrap_or(full);
    let rel = full.strip_prefix(canon(dir)).ok()?;
    let parts: Vec<String> = rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
    (!parts.is_empty()).then(|| parts.join("/"))
}

fn lead_folder(app: &AppHandle, pid: &str) -> Option<PathBuf> {
    app.try_state::<std::sync::Arc<crate::team::TeamManager>>()?.lead_folder(pid)
}

/// The last live copy of a member's deck, as base64.
#[tauri::command]
pub fn deck_live_read(project_id: String, agent_id: String) -> Result<String, String> {
    let file = LAST.lock().unwrap_or_else(|e| e.into_inner()).get(&(project_id, agent_id)).cloned().ok_or("아직 AI가 만든 내용이 없어요")?;
    let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
    Ok(base64::Engine::encode(&base64::engine::general_purpose::STANDARD, bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_changing_deckcraft_calls_make_a_copy() {
        assert!(changes_deck("deckcraft", &json!({ "name": "add_slide" })));
        assert!(changes_deck("deckcraft", &json!({ "name": "run_command" })));
        assert!(!changes_deck("deckcraft", &json!({ "name": "inspect_slide" })));
        assert!(!changes_deck("deckcraft", &json!({ "name": "export" })));
        assert!(!changes_deck("deckcraft", &json!({ "name": "save_presentation" })));
        assert!(!changes_deck("figcraft", &json!({ "name": "create_node" })));
        assert!(!changes_deck("deckcraft", &json!({})));
    }

    #[test]
    fn reads_the_tools_text_answer() {
        let v = json!({ "result": { "content": [{ "type": "text", "text": "{\"path\":\"/w/a.pptx\",\"selection\":{\"slide\":2}}" }] } });
        assert_eq!(tool_json(v).unwrap()["selection"]["slide"], 2);
        assert!(tool_json(json!({ "result": { "isError": true, "content": [{ "type": "text", "text": "{}" }] } })).is_none());
    }

    #[test]
    fn the_event_names_the_file_inside_the_lead_folder() {
        let dir = std::env::temp_dir().join(format!("prism-live-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        let member = ("p".to_string(), "lead".to_string());
        let doc = json!({ "path": dir.join("발표자료.pptx").to_string_lossy(), "selection": { "slide": 1, "shapes": [262] }, "slides": [{}, {}] });
        let ev = event(&member, &doc, &dir, Some(&dir));
        assert_eq!(ev["doc"], "발표자료.pptx");
        assert_eq!(ev["lead"], true);
        assert_eq!(ev["slide"], 1);
        assert_eq!(ev["shapes"], json!([262]));
        assert_eq!(ev["slides"], 2);
        // a worker in its own folder: not the 총괄's file
        let ev = event(&member, &json!({ "path": "/elsewhere/x.pptx" }), &dir.join("sub"), Some(&dir));
        assert_eq!(ev["lead"], false);
        assert!(ev["doc"].is_null());
        // a new deck not saved yet
        assert!(event(&member, &json!({ "path": null }), &dir, Some(&dir))["doc"].is_null());
        assert_eq!(live_file(&dir, "a/b").file_name().unwrap(), "a_b.pptx");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
