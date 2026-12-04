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
}
