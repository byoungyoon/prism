//! macOS 권한(개인정보 보호) 준비: 첫 실행 '권한 준비' 화면과 설정에서 쓴다.
//!
//! macOS는 Prism이 실행한 하위 프로세스(팀원 claude·codex·node, git 등)가 한 일도 Prism이 한
//! 것으로 보고 묻는다. 그래서 팀원이 문서·데스크탑·다운로드 폴더의 프로젝트를 읽으면 'Prism이
//! … 폴더에 접근하려고 합니다', 팀원이 화면을 찍으면 '화면 기록' 창이 뜬다. 여기서는 그 창들을
//! 일하는 도중이 아니라 준비 화면에서 한 번에 띄우게 한다.

use serde::Serialize;

/// 화면이 고를 수 있는 시스템 설정 화면. 주소는 여기서만 만든다(아무 주소나 열지 않게).
fn settings_url(pane: &str) -> Option<&'static str> {
    Some(match pane {
        "full_disk" => "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles",
        "files" => "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders",
        "screen" => "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
        "notifications" => "x-apple.systempreferences:com.apple.preference.notifications",
        _ => return None,
    })
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct FolderAccess {
    /// "desktop" | "documents" | "downloads"
    pub id: &'static str,
    pub ok: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PermStatus {
    /// macOS에서만 이 화면이 의미 있다
    pub mac: bool,
    /// 화면 기록이 허락됐는가 (묻지 않고 확인)
    pub screen: bool,
    /// 전체 디스크 접근 권한이 있는가 (묻지 않고 확인). 모르면 None
    pub full_disk: Option<bool>,
}

#[cfg(target_os = "macos")]
mod mac {
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGPreflightScreenCaptureAccess() -> bool;
        fn CGRequestScreenCaptureAccess() -> bool;
    }

    pub fn screen_allowed() -> bool {
        unsafe { CGPreflightScreenCaptureAccess() }
    }

    /// 처음이면 macOS의 '화면 기록' 창을 띄운다. 이미 거절했으면 창 없이 false.
    pub fn screen_request() -> bool {
        unsafe { CGRequestScreenCaptureAccess() }
    }
}

/// 전체 디스크 접근 권한이 있어야만 읽히는 파일을 읽어 본다. 이 파일은 읽어도 묻는 창이 뜨지 않는다.
#[cfg(target_os = "macos")]
fn full_disk_allowed() -> Option<bool> {
    let home = std::env::home_dir()?;
    let probe = home.join("Library/Application Support/com.apple.TCC/TCC.db");
    if !probe.exists() {
        return None;
    }
    Some(std::fs::File::open(&probe).is_ok())
}

#[tauri::command]
pub fn perm_status() -> PermStatus {
    #[cfg(target_os = "macos")]
    {
        PermStatus { mac: true, screen: mac::screen_allowed(), full_disk: full_disk_allowed() }
    }
    #[cfg(not(target_os = "macos"))]
    {
        PermStatus { mac: false, screen: true, full_disk: None }
    }
}

/// 세 폴더를 한 번씩 열어 본다. 아직 정하지 않은 폴더면 macOS가 지금 허락 창을 띄운다
/// (사용자가 답할 때까지 기다리므로 뒤쪽 스레드에서 부른다).
#[tauri::command]
pub async fn perm_ask_folders() -> Result<Vec<FolderAccess>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let home = std::env::home_dir().ok_or("홈 폴더를 찾지 못했어요")?;
        Ok(folder_probe(&home))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn folder_probe(home: &std::path::Path) -> Vec<FolderAccess> {
    [("desktop", "Desktop"), ("documents", "Documents"), ("downloads", "Downloads")]
        .into_iter()
        .map(|(id, dir)| {
            let path = home.join(dir);
            // 폴더가 없으면 막힐 일도 없다
            let ok = !path.exists() || std::fs::read_dir(&path).is_ok();
            FolderAccess { id, ok }
        })
        .collect()
}

/// 화면 기록 허락을 묻는다. 결과: 지금 허락돼 있는가.
#[tauri::command]
pub async fn perm_ask_screen() -> bool {
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(|| mac::screen_allowed() || mac::screen_request()).await.unwrap_or(false)
    }
    #[cfg(not(target_os = "macos"))]
    {
        true
    }
}

/// 시험 알림을 하나 보낸다. 처음이면 macOS가 이걸 보고 '알림 허용' 창을 띄운다.
#[tauri::command]
pub fn perm_ask_notify(app: tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_notification::NotificationExt;
    app.notification()
        .builder()
        .title("Prism 알림")
        .body("팀원이 허락을 기다리거나 일이 끝나면 이렇게 알려드릴게요")
        .show()
        .map_err(|e| e.to_string())
}

/// 시스템 설정의 해당 화면을 연다.
#[tauri::command]
pub fn perm_open_settings(pane: String) -> Result<(), String> {
    let url = settings_url(&pane).ok_or("알 수 없는 설정 화면이에요")?;
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/open").arg(url).spawn().map_err(|_| "설정을 열지 못했어요".to_string())?;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = url;
        Err("macOS에서만 쓸 수 있어요".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_settings_panes_open() {
        assert!(settings_url("full_disk").unwrap().starts_with("x-apple.systempreferences:"));
        assert!(settings_url("screen").unwrap().ends_with("Privacy_ScreenCapture"));
        assert_eq!(settings_url("https://example.com"), None);
        assert_eq!(settings_url(""), None);
    }

    #[test]
    fn a_missing_folder_counts_as_fine() {
        let dir = std::env::temp_dir().join(format!("prism-perm-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("Documents")).unwrap();
        let got = folder_probe(&dir);
        assert_eq!(got.len(), 3);
        assert!(got.iter().all(|f| f.ok));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
