//! 작업 폴더 (Prism Slides 첫 화면): 최근에 연 폴더 목록과, 폴더 안의 발표 파일·참고 자료 목록.
//! 최근 목록은 `Settings.recent_folders`(settings.json)에 저장한다.

use std::path::Path;

use serde::Serialize;
use tauri::State;

use crate::projects::Projects;

/// 최근 폴더 목록에 남기는 개수
pub const RECENT_MAX: usize = 10;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecentFolder {
    pub path: String,
    pub name: String,
    /// 지금 그 폴더가 있는가 (없으면 화면에서 흐리게 보인다)
    pub exists: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FolderDoc {
    /// 폴더 안의 파일 이름 (폴더 바로 아래만 본다)
    pub name: String,
    pub path: String,
    /// "deck" (발표 파일) | "material" (사진·문서 같은 참고 자료)
    pub kind: &'static str,
    pub size: u64,
}

/// 최근 목록 맨 앞에 `path`를 넣는다. 같은 경로는 한 번만 남기고, `RECENT_MAX`개까지만 둔다.
pub fn push_recent(list: &[String], path: &str) -> Vec<String> {
    let mut out = vec![path.to_string()];
    out.extend(list.iter().filter(|p| p.as_str() != path).cloned());
    out.truncate(RECENT_MAX);
    out
}

/// 목록에서 `path`를 뺀다 (폴더는 건드리지 않는다).
pub fn remove_recent(list: &[String], path: &str) -> Vec<String> {
    list.iter().filter(|p| p.as_str() != path).cloned().collect()
}

/// 파일 이름이 발표 파일·참고 자료인지. 숨김 파일과 Office 임시 잠금 파일(`~$`)은 빼고, 그 밖의 종류는 None.
pub fn doc_kind(name: &str) -> Option<&'static str> {
    if name.starts_with('.') || name.starts_with("~$") {
        return None;
    }
    let ext = Path::new(name).extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "pptx" | "deckcraft" => Some("deck"),
        "txt" | "md" | "markdown" | "pdf" | "docx" | "doc" | "hwp" | "csv" | "xlsx" | "rtf" | "html" | "json" | "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" => Some("material"),
        _ => None,
    }
}

/// `dir` 바로 아래의 발표 파일·참고 자료. 발표 파일을 먼저, 그다음 이름 순.
pub fn list_docs(dir: &Path) -> Result<Vec<FolderDoc>, String> {
    let rd = std::fs::read_dir(dir).map_err(|_| "폴더를 열 수 없어요. 폴더가 옮겨졌거나 지워졌을 수 있어요.".to_string())?;
    let mut out: Vec<FolderDoc> = rd
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let kind = doc_kind(&name)?;
            let meta = e.metadata().ok().filter(|m| m.is_file())?;
            Some(FolderDoc { name, path: e.path().to_string_lossy().into_owned(), kind, size: meta.len() })
        })
        .collect();
    out.sort_by(|a, b| a.kind.cmp(b.kind).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok(out)
}

fn recent_entry(path: String) -> RecentFolder {
    let p = Path::new(&path);
    RecentFolder {
        name: p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.clone()),
        exists: p.is_dir(),
        path,
    }
}

#[tauri::command]
pub fn folder_recent_list(projects: State<'_, Projects>) -> Vec<RecentFolder> {
    projects.recent_folders().into_iter().map(recent_entry).collect()
}

/// 폴더를 열었을 때: 최근 목록 맨 앞으로 올린다.
#[tauri::command]
pub fn folder_recent_touch(projects: State<'_, Projects>, path: String) -> Vec<RecentFolder> {
    let path = path.trim().to_string();
    if !path.is_empty() {
        let next = push_recent(&projects.recent_folders(), &path);
        projects.set_recent_folders(next);
    }
    projects.recent_folders().into_iter().map(recent_entry).collect()
}

/// "목록에서 빼기": 폴더는 그대로 둔다.
#[tauri::command]
pub fn folder_recent_forget(projects: State<'_, Projects>, path: String) -> Vec<RecentFolder> {
    let next = remove_recent(&projects.recent_folders(), path.trim());
    projects.set_recent_folders(next);
    projects.recent_folders().into_iter().map(recent_entry).collect()
}

/// 폴더 안의 발표 파일·자료 목록 (디스크를 읽으니 백그라운드에서).
#[tauri::command]
pub async fn folder_docs_list(path: String) -> Result<Vec<FolderDoc>, String> {
    tauri::async_runtime::spawn_blocking(move || list_docs(Path::new(path.trim())))
        .await
        .map_err(|e| e.to_string())?
}

// ── 이전 버전 (Prism Slides): 저장할 때마다 작업 폴더의 `.prism-history/<파일 이름>/`에 사본을 남긴다 ──

/// 사본을 두는 숨김 폴더 (작업 폴더 바로 아래)
pub const HISTORY_DIR: &str = ".prism-history";
/// 파일 하나당 남기는 사본 수
pub const HISTORY_MAX: usize = 50;
/// 파일 하나당 사본 전체 크기 한도 (넘으면 오래된 것부터 지운다. 맨 마지막 하나는 남긴다)
pub const HISTORY_BYTES_MAX: u64 = 300 * 1024 * 1024;

/// 사본의 종류. "save" 저장 · "open" 처음 연 때 · "ai" AI(바깥)가 바꾸기 전 · "ai-after" AI가 바꾼 뒤 ·
/// "restore" 되돌리기 직전 상태 · "restored" 되돌린 버전
const TAGS: [&str; 6] = ["save", "open", "ai", "ai-after", "restore", "restored"];

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileVersion {
    /// 사본 파일 이름 (`<밀리초>-<종류>.<확장자>`): 읽기·되돌리기에 쓴다
    pub id: String,
    /// 남긴 시각 (밀리초)
    pub at: u64,
    pub tag: String,
    pub size: u64,
}

/// `name`(작업 폴더 안 파일 경로)의 사본 폴더. 폴더 밖으로 나가는 이름은 거절한다.
pub fn history_dir(folder: &Path, name: &str) -> Result<std::path::PathBuf, String> {
    let name = name.trim();
    if name.is_empty() || name.split(['/', '\\']).any(|p| p == ".." ) || name.starts_with(['/', '\\']) || name.contains(':') {
        return Err("파일 이름이 잘못됐어요".into());
    }
    Ok(folder.join(HISTORY_DIR).join(name.replace(['/', '\\'], "__")))
}

/// 사본 파일 이름을 풀어 본다. 우리 형식이 아니면 None.
fn parse_version(id: &str) -> Option<(u64, String)> {
    if id.contains(['/', '\\']) || id.starts_with('.') {
        return None;
    }
    let (at, rest) = id.split_once('-')?;
    let at: u64 = at.parse().ok()?;
    let tag = rest.split('.').next()?;
    TAGS.contains(&tag).then(|| (at, tag.to_string()))
}

/// 사본 목록, 새것부터.
pub fn list_versions(folder: &Path, name: &str) -> Result<Vec<FileVersion>, String> {
    let dir = history_dir(folder, name)?;
    let Ok(rd) = std::fs::read_dir(&dir) else { return Ok(vec![]) };
    let mut out: Vec<FileVersion> = rd
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let id = e.file_name().to_string_lossy().into_owned();
            let (at, tag) = parse_version(&id)?;
            let meta = e.metadata().ok().filter(|m| m.is_file())?;
            Some(FileVersion { id, at, tag, size: meta.len() })
        })
        .collect();
    out.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| b.id.cmp(&a.id)));
    Ok(out)
}

/// 사본 하나의 내용.
pub fn read_version(folder: &Path, name: &str, id: &str) -> Result<Vec<u8>, String> {
    parse_version(id).ok_or("버전 이름이 잘못됐어요")?;
    std::fs::read(history_dir(folder, name)?.join(id)).map_err(|_| "그 버전을 찾을 수 없어요. 지워졌을 수 있어요".to_string())
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// 사본을 하나 남긴다. 맨 마지막 사본과 내용이 같으면 새로 만들지 않는다.
/// `tag`가 "outside"(AI 등 바깥에서 바뀜)면 맨 마지막 사본을 "AI가 바꾸기 전"(ai)으로 표시하고, 새 내용은 "ai-after"로 남긴다
/// (사본이 하나도 없으면 "open").
/// 남긴 뒤 개수·크기 한도를 넘는 오래된 사본은 지운다. 새로 남긴 사본(없으면 None)을 돌려준다.
pub fn keep_version(folder: &Path, name: &str, bytes: &[u8], tag: &str, at: u64) -> Result<Option<FileVersion>, String> {
    let outside = tag == "outside";
    if !outside && !TAGS.contains(&tag) {
        return Err(format!("알 수 없는 버전 종류예요: {tag}"));
    }
    let dir = history_dir(folder, name)?;
    let list = list_versions(folder, name)?;
    // 바깥 변경인데 사본이 아직 없으면 (처음 연 파일) 그냥 '열 때' 사본이다
    let tag = if outside { if list.is_empty() { "open" } else { "ai-after" } } else { tag };
    if let Some(last) = list.first() {
        if std::fs::read(dir.join(&last.id)).map(|b| b == bytes).unwrap_or(false) {
            return Ok(None);
        }
        if outside && last.tag != "ai" {
            // 바뀌기 전 내용 = 맨 마지막 사본: 'AI가 바꾸기 전'으로 이름을 바꾼다
            let ext = last.id.split_once('.').map(|(_, e)| e).unwrap_or("bin");
            let renamed = format!("{}-ai.{ext}", last.at);
            let _ = std::fs::rename(dir.join(&last.id), dir.join(renamed));
        }
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("이전 버전 폴더를 만들 수 없어요: {e}"))?;
    // 숨김 폴더가 git에 올라가지 않게
    let ignore = folder.join(HISTORY_DIR).join(".gitignore");
    if !ignore.exists() {
        let _ = std::fs::write(&ignore, "*\n");
    }
    let ext = Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or("bin").to_ascii_lowercase();
    let mut at = at;
    let mut id = format!("{at:013}-{tag}.{ext}");
    while dir.join(&id).exists() || list.iter().any(|v| v.at == at) {
        at += 1;
        id = format!("{at:013}-{tag}.{ext}");
    }
    let tmp = dir.join(format!(".{id}.tmp"));
    std::fs::write(&tmp, bytes).and_then(|_| std::fs::rename(&tmp, dir.join(&id))).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("이전 버전을 남기지 못했어요: {e}")
    })?;
    prune_versions(folder, name)?;
    Ok(list_versions(folder, name)?.into_iter().find(|v| v.id == id))
}

/// 개수(`HISTORY_MAX`)와 크기(`HISTORY_BYTES_MAX`) 한도를 넘는 오래된 사본을 지운다 (가장 새 사본은 늘 남긴다).
fn prune_versions(folder: &Path, name: &str) -> Result<(), String> {
    let dir = history_dir(folder, name)?;
    let list = list_versions(folder, name)?;
    let mut total = 0u64;
    for (i, v) in list.iter().enumerate() {
        total += v.size;
        if i > 0 && (i >= HISTORY_MAX || total > HISTORY_BYTES_MAX) {
            let _ = std::fs::remove_file(dir.join(&v.id));
        }
    }
    Ok(())
}

fn b64(bytes: &[u8]) -> String {
    base64::Engine::encode(&base64::engine::general_purpose::STANDARD, bytes)
}

/// 사본 남기기 (`b64` = 파일 내용). `tag`: save · open · restore · restored · outside
#[tauri::command]
pub async fn slides_history_keep(folder: String, name: String, b64: String, tag: String) -> Result<Option<FileVersion>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, b64.trim()).map_err(|_| "파일 내용을 읽을 수 없어요".to_string())?;
        keep_version(Path::new(folder.trim()), &name, &bytes, &tag, now_ms())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn slides_history_list(folder: String, name: String) -> Result<Vec<FileVersion>, String> {
    tauri::async_runtime::spawn_blocking(move || list_versions(Path::new(folder.trim()), &name)).await.map_err(|e| e.to_string())?
}

/// 사본 하나의 내용 (base64)
#[tauri::command]
pub async fn slides_history_read(folder: String, name: String, id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || read_version(Path::new(folder.trim()), &name, &id).map(|b| b64(&b)))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn push_recent_puts_the_newest_first_once() {
        assert_eq!(push_recent(&s(&["/a", "/b"]), "/b"), s(&["/b", "/a"]));
        assert_eq!(push_recent(&[], "/x"), s(&["/x"]));
    }

    #[test]
    fn push_recent_keeps_at_most_ten() {
        let full: Vec<String> = (0..RECENT_MAX).map(|i| format!("/f{i}")).collect();
        let next = push_recent(&full, "/new");
        assert_eq!(next.len(), RECENT_MAX);
        assert_eq!(next[0], "/new");
        assert!(!next.contains(&format!("/f{}", RECENT_MAX - 1)), "the oldest one drops off");
    }

    #[test]
    fn remove_recent_only_drops_that_path() {
        assert_eq!(remove_recent(&s(&["/a", "/b", "/c"]), "/b"), s(&["/a", "/c"]));
        assert_eq!(remove_recent(&s(&["/a"]), "/zz"), s(&["/a"]));
    }

    #[test]
    fn doc_kind_sorts_decks_and_materials() {
        assert_eq!(doc_kind("발표자료.pptx"), Some("deck"));
        assert_eq!(doc_kind("draft.DECKCRAFT"), Some("deck"));
        assert_eq!(doc_kind("사진.JPG"), Some("material"));
        assert_eq!(doc_kind("manual.pdf"), Some("material"));
        assert_eq!(doc_kind(".hidden.pptx"), None);
        assert_eq!(doc_kind("~$발표.pptx"), None);
        assert_eq!(doc_kind("run.exe"), None);
        assert_eq!(doc_kind("README"), None);
    }

    #[test]
    fn list_docs_finds_only_files_we_show() {
        let dir = std::env::temp_dir().join(format!("prism-folders-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("sub.pptx")).unwrap(); // a folder named like a deck is not a file
        for name in ["b-photo.png", "a-deck.pptx", ".secret.pptx", "tool.exe", "notes.md"] {
            std::fs::write(dir.join(name), b"x").unwrap();
        }
        let docs = list_docs(&dir).unwrap();
        let names: Vec<&str> = docs.iter().map(|d| d.name.as_str()).collect();
        assert_eq!(names, vec!["a-deck.pptx", "b-photo.png", "notes.md"]);
        assert_eq!(docs[0].kind, "deck");
        assert_eq!(docs[1].kind, "material");
        assert_eq!(docs[0].size, 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn list_docs_reports_a_missing_folder() {
        let dir = std::env::temp_dir().join(format!("prism-folders-gone-{}", uuid::Uuid::new_v4()));
        assert!(list_docs(&dir).is_err());
    }
    fn tmp_folder() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("prism-history-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn keep_version_skips_same_content_and_lists_newest_first() {
        let dir = tmp_folder();
        assert!(keep_version(&dir, "발표.pptx", b"one", "open", 1000).unwrap().is_some());
        assert!(keep_version(&dir, "발표.pptx", b"one", "save", 2000).unwrap().is_none(), "same bytes: no new copy");
        keep_version(&dir, "발표.pptx", b"two", "save", 3000).unwrap();
        let list = list_versions(&dir, "발표.pptx").unwrap();
        assert_eq!(list.iter().map(|v| v.at).collect::<Vec<_>>(), vec![3000, 1000]);
        assert_eq!(read_version(&dir, "발표.pptx", &list[1].id).unwrap(), b"one");
        assert!(dir.join(HISTORY_DIR).join(".gitignore").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_outside_change_marks_the_copy_before_it() {
        let dir = tmp_folder();
        keep_version(&dir, "a.pptx", b"first", "outside", 500).unwrap();
        assert_eq!(list_versions(&dir, "a.pptx").unwrap()[0].tag, "open", "the first copy of a file is just its opening state");
        keep_version(&dir, "a.pptx", b"mine", "save", 1000).unwrap();
        keep_version(&dir, "a.pptx", b"ai", "outside", 2000).unwrap();
        let list = list_versions(&dir, "a.pptx").unwrap();
        assert_eq!(list.iter().map(|v| v.tag.as_str()).collect::<Vec<_>>(), vec!["ai-after", "ai", "open"]);
        assert_eq!(read_version(&dir, "a.pptx", &list[1].id).unwrap(), b"mine");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn keep_version_holds_at_most_the_limit() {
        let dir = tmp_folder();
        for i in 0..(HISTORY_MAX as u64 + 5) {
            keep_version(&dir, "a.pptx", format!("v{i}").as_bytes(), "save", 1000 + i).unwrap();
        }
        let list = list_versions(&dir, "a.pptx").unwrap();
        assert_eq!(list.len(), HISTORY_MAX);
        assert_eq!(list[0].at, 1000 + HISTORY_MAX as u64 + 4, "the newest stays");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn history_rejects_paths_leaving_the_folder() {
        let dir = Path::new("/tmp/x");
        assert!(history_dir(dir, "../evil.pptx").is_err());
        assert!(history_dir(dir, "/etc/passwd").is_err());
        assert!(history_dir(dir, "sub/a.pptx").unwrap().ends_with("sub__a.pptx"));
        assert!(read_version(dir, "a.pptx", "../../x").is_err());
        assert!(keep_version(dir, "a.pptx", b"x", "weird", 1).is_err());
    }
}
