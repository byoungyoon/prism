//! The code a sign-in page shows to copy back into the app (Antigravity / Gemini: "paste this code
//! into the application"). The person pastes it into Prism's box; it goes to the sign-in program's
//! input and nowhere else. The code is remembered only in memory, so `setup.log` can hide it if the
//! program echoed it.

use std::sync::Mutex;

use tauri::State;

use crate::pty::Pty;

/// Codes sent this session (newest last), only to hide them again.
static SENT: Mutex<Vec<String>> = Mutex::new(Vec::new());
const KEPT: usize = 8;

/// What was pasted, as the program should get it: no spaces or line breaks (copying from a page
/// often adds some). None when it can't be a code.
pub fn clean(raw: &str) -> Option<String> {
    let code: String = raw.chars().filter(|c| !c.is_whitespace()).collect();
    (!code.is_empty() && code.len() <= 4096 && !code.chars().any(char::is_control)).then_some(code)
}

/// `text` with every code sent this session replaced by "[가림]".
pub fn hide(text: &str) -> String {
    let sent = SENT.lock().unwrap();
    sent.iter().fold(text.to_string(), |t, code| t.replace(code.as_str(), "[가림]"))
}

fn remember(code: &str) {
    let mut sent = SENT.lock().unwrap();
    if !sent.iter().any(|c| c == code) {
        sent.push(code.to_string());
    }
    let extra = sent.len().saturating_sub(KEPT);
    sent.drain(..extra);
}

/// Types the pasted code into sign-in program `id` and presses Enter.
#[tauri::command]
pub fn login_send_code(pty: State<'_, Pty>, id: u32, code: String) -> Result<(), String> {
    let code = clean(&code).ok_or("코드가 비어 있거나 올바르지 않아요. 브라우저의 코드를 다시 복사해 주세요.")?;
    remember(&code);
    pty.write(id, code.as_bytes()).map_err(|_| "로그인 프로그램이 이미 끝났어요. 다시 시도를 눌러 주세요.".to_string())?;
    // Enter on its own, a moment later: a TUI must not take it as part of the pasted text
    let pty = pty.inner().clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(150));
        let _ = pty.write(id, b"\r");
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_what_was_pasted() {
        assert_eq!(clean("  4/0Ab-cd_ef \n").as_deref(), Some("4/0Ab-cd_ef"));
        assert_eq!(clean(" \n "), None);
        assert_eq!(clean("ab\u{7}cd"), None);
        assert_eq!(clean(&"a".repeat(5000)), None);
    }

    #[test]
    fn sent_codes_are_hidden() {
        remember("4/0SECRETcode123");
        assert_eq!(hide("got 4/0SECRETcode123 ok"), "got [가림] ok");
        assert_eq!(hide("nothing here"), "nothing here");
    }
}
