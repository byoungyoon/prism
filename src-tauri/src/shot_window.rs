//! 바뀐 화면 캡처를 크게 보는 별도 창. 카드마다 창 하나, 라벨은 `shots-…`.
//! 화면은 같은 앱(index.html)이고, 주소의 `?shots=1&…`를 보고 캡처 보기만 그린다.

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub const PREFIX: &str = "shots-";
const OPEN_ERR: &str = "새 창을 열지 못했어요";

/// 창 라벨에는 영숫자와 `-`, `_`만 남긴다.
fn label_for(project_id: &str, task_id: &str) -> String {
    let safe: String = format!("{project_id}-{task_id}")
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' })
        .collect();
    format!("{PREFIX}{safe}")
}

/// 화면이 만든 주소 뒷부분(URLSearchParams)만 받는다: 다른 페이지로 새는 글자는 거절한다.
fn page_for(query: &str) -> Result<String, String> {
    let ok = query.starts_with("shots=") && query.chars().all(|c| c.is_ascii_alphanumeric() || "=&%+*-._".contains(c));
    if ok { Ok(format!("index.html?{query}")) } else { Err(OPEN_ERR.into()) }
}

/// 창을 연다. 이 카드의 창이 이미 있으면 고른 장으로 다시 띄우고 앞으로 가져온다.
/// (async: Windows에서는 동기 명령 안에서 창을 만들면 멈춘다)
#[tauri::command]
pub async fn shots_open(app: AppHandle, project_id: String, task_id: String, query: String, title: String) -> Result<(), String> {
    let label = label_for(&project_id, &task_id);
    let page = page_for(&query)?;
    if let Some(window) = app.get_webview_window(&label) {
        let mut url = window.url().map_err(|_| OPEN_ERR.to_string())?;
        url.set_query(Some(&query));
        window.navigate(url).map_err(|_| OPEN_ERR.to_string())?;
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(page.into()))
        .title(title)
        .inner_size(1100.0, 780.0)
        .min_inner_size(420.0, 320.0)
        .resizable(true)
        .center()
        .build()
        .map_err(|_| OPEN_ERR.to_string())?;
    Ok(())
}

/// 메인 창이 닫히면 캡처 창도 닫는다 (캡처 창만 남아 앱이 켜져 있지 않게).
pub fn close_all(app: &AppHandle) {
    for (label, window) in app.webview_windows() {
        if label.starts_with(PREFIX) {
            let _ = window.close();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_keep_only_safe_characters() {
        assert_eq!(label_for("abc-1", "T-148"), "shots-abc-1-T-148");
        assert_eq!(label_for("팀 a/b", "T.1"), "shots-__a_b-T_1");
    }

    #[test]
    fn only_a_viewer_query_makes_a_page() {
        assert_eq!(page_for("shots=1&p=shots%2Fa.png").unwrap(), "index.html?shots=1&p=shots%2Fa.png");
        assert!(page_for("k=1").is_err());
        assert!(page_for("shots=1#x").is_err());
        assert!(page_for("shots=1/../x").is_err());
    }
}
