//! 슬라이드에 끌어다 놓은 것 읽기 (T-220).
//!
//! 데스크톱 앱(WKWebView)에서는 Tauri의 끌어놓기 처리가 창 밖에서 들어오는 모든 끌기를 받아 버려서
//! 웹 쪽 `drop` 이벤트가 오지 않는다. 대신 Tauri 이벤트가 놓은 자리와 파일 경로를 알려 준다.
//! - 파일이면: 경로로 사진(바이트)·글(.txt/.md 내용)을 읽는다.
//! - 파일이 아니면(다른 앱에서 고른 글, 브라우저 사진): 맥의 끌기 대지(drag pasteboard)에 남은
//!   글·HTML·사진·주소를 읽는다. 사진 주소만 있으면 받아 온다.

use base64::Engine;
use serde::Serialize;
use std::path::Path;

const MAX_IMAGE: u64 = 40 * 1024 * 1024;
const MAX_TEXT: u64 = 512 * 1024;

#[derive(Serialize, Default, Debug, PartialEq)]
pub struct DropItem {
    /// "image" | "text" | "skip"
    pub kind: &'static str,
    pub name: String,
    /// 사진의 MIME (image/png …)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
    /// 사진 바이트 (base64)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub b64: Option<String>,
    /// 글 파일 내용
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

#[derive(Serialize, Default, Debug)]
pub struct DropPayload {
    pub items: Vec<DropItem>,
    /// 다른 앱에서 끌어온 글 (text/plain)
    pub text: Option<String>,
    /// 다른 앱에서 끌어온 HTML (글만 뽑아 쓴다)
    pub html: Option<String>,
}

/// 확장자로 본 파일 종류: 사진이면 MIME, 글이면 "text", 그 밖은 None
pub fn kind_of(path: &str) -> Option<&'static str> {
    let ext = Path::new(path).extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "tif" | "tiff" => "image/tiff",
        "heic" => "image/heic",
        "txt" | "md" | "markdown" | "text" => "text",
        _ => return None,
    })
}

fn read_path(path: &str) -> DropItem {
    let name = Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.to_string());
    let skip = |name: String| DropItem { kind: "skip", name, ..Default::default() };
    let Some(kind) = kind_of(path) else { return skip(name) };
    let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(u64::MAX);
    if kind == "text" {
        if size > MAX_TEXT {
            return skip(name);
        }
        return match std::fs::read(path) {
            Ok(b) => DropItem { kind: "text", name, text: Some(String::from_utf8_lossy(&b).into_owned()), ..Default::default() },
            Err(_) => skip(name),
        };
    }
    if size > MAX_IMAGE {
        return skip(name);
    }
    match std::fs::read(path) {
        Ok(b) => DropItem {
            kind: "image",
            name,
            mime: Some(kind.to_string()),
            b64: Some(base64::engine::general_purpose::STANDARD.encode(b)),
            ..Default::default()
        },
        Err(_) => skip(name),
    }
}

/// 주소가 가리키는 사진을 받아 온다 (사진이 아니면 None)
fn fetch_image(url: &str) -> Option<DropItem> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return None;
    }
    let client = reqwest::blocking::Client::builder().timeout(std::time::Duration::from_secs(15)).build().ok()?;
    let res = client.get(url).send().ok()?;
    if !res.status().is_success() {
        return None;
    }
    let mime = res.headers().get("content-type")?.to_str().ok()?.split(';').next()?.trim().to_string();
    if !mime.starts_with("image/") || res.content_length().is_some_and(|n| n > MAX_IMAGE) {
        return None;
    }
    let bytes = res.bytes().ok()?;
    if bytes.len() as u64 > MAX_IMAGE {
        return None;
    }
    let name = url.rsplit('/').next().unwrap_or("사진").split('?').next().unwrap_or("사진").to_string();
    Some(DropItem { kind: "image", name, mime: Some(mime), b64: Some(base64::engine::general_purpose::STANDARD.encode(&bytes)), ..Default::default() })
}

/// 맥의 끌기 대지에 남은 것: (사진 png/jpeg 바이트와 MIME, 글, HTML, 주소)
#[cfg(target_os = "macos")]
#[allow(clippy::type_complexity)]
fn drag_pasteboard() -> (Option<(Vec<u8>, &'static str)>, Option<String>, Option<String>, Option<String>) {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use std::ffi::{CStr, CString, c_char};

    unsafe fn ns(s: &str) -> *mut AnyObject {
        let c = CString::new(s).unwrap_or_default();
        unsafe { msg_send![class!(NSString), stringWithUTF8String: c.as_ptr()] }
    }
    unsafe fn rs(o: *mut AnyObject) -> Option<String> {
        if o.is_null() {
            return None;
        }
        let p: *const c_char = unsafe { msg_send![o, UTF8String] };
        if p.is_null() { None } else { Some(unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned()) }
    }
    unsafe fn bytes(d: *mut AnyObject) -> Option<Vec<u8>> {
        if d.is_null() {
            return None;
        }
        let len: usize = unsafe { msg_send![d, length] };
        let ptr: *const u8 = unsafe { msg_send![d, bytes] };
        if len == 0 || ptr.is_null() || len as u64 > MAX_IMAGE {
            return None;
        }
        Some(unsafe { std::slice::from_raw_parts(ptr, len) }.to_vec())
    }

    objc2::rc::autoreleasepool(|_| unsafe {
        let pb: *mut AnyObject = msg_send![class!(NSPasteboard), pasteboardWithName: ns("Apple CFPasteboard drag")];
        if pb.is_null() {
            return (None, None, None, None);
        }
        let data = |t: &str| -> *mut AnyObject { msg_send![pb, dataForType: ns(t)] };
        let string = |t: &str| -> Option<String> { rs(msg_send![pb, stringForType: ns(t)]) };
        let mut image = bytes(data("public.png")).map(|b| (b, "image/png"));
        if image.is_none() {
            image = bytes(data("public.jpeg")).map(|b| (b, "image/jpeg"));
        }
        if image.is_none() {
            // 사파리 등은 TIFF로 준다: PNG로 바꿔 둔다
            let tiff = data("public.tiff");
            if !tiff.is_null() {
                let rep: *mut AnyObject = msg_send![class!(NSBitmapImageRep), imageRepWithData: tiff];
                if !rep.is_null() {
                    let props: *mut AnyObject = msg_send![class!(NSDictionary), dictionary];
                    // NSBitmapImageFileTypePNG = 4
                    let png: *mut AnyObject = msg_send![rep, representationUsingType: 4usize, properties: props];
                    image = bytes(png).map(|b| (b, "image/png"));
                }
            }
        }
        (image, string("public.utf8-plain-text"), string("public.html"), string("public.url"))
    })
}

#[cfg(not(target_os = "macos"))]
#[allow(clippy::type_complexity)]
fn drag_pasteboard() -> (Option<(Vec<u8>, &'static str)>, Option<String>, Option<String>, Option<String>) {
    (None, None, None, None)
}

fn read_drop(paths: Vec<String>) -> DropPayload {
    if !paths.is_empty() {
        return DropPayload { items: paths.iter().map(|p| read_path(p)).collect(), ..Default::default() };
    }
    let (image, text, html, url) = drag_pasteboard();
    let mut out = DropPayload { text, html, ..Default::default() };
    if let Some((b, mime)) = image {
        out.items.push(DropItem { kind: "image", name: "사진".into(), mime: Some(mime.into()), b64: Some(base64::engine::general_purpose::STANDARD.encode(b)), ..Default::default() });
    } else if let Some(img) = url.as_deref().and_then(fetch_image) {
        out.items.push(img);
    }
    if !out.items.is_empty() {
        // 사진을 끌면 그 주소·제목도 글로 같이 온다: 사진만 넣는다
        out.text = None;
        out.html = None;
    }
    out
}

/// 끌어다 놓은 것을 읽는다: 경로가 있으면 그 파일들, 없으면 끌기 대지(글·HTML·사진)
#[tauri::command]
pub async fn drop_read(paths: Vec<String>) -> Result<DropPayload, String> {
    tauri::async_runtime::spawn_blocking(move || read_drop(paths)).await.map_err(|e| format!("끌어놓은 것을 읽지 못했어요: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kinds_by_extension() {
        assert_eq!(kind_of("/a/b.PNG"), Some("image/png"));
        assert_eq!(kind_of("x.jpeg"), Some("image/jpeg"));
        assert_eq!(kind_of("노트.md"), Some("text"));
        assert_eq!(kind_of("a.pdf"), None);
        assert_eq!(kind_of("noext"), None);
    }

    #[test]
    fn reads_text_and_skips_others() {
        let dir = std::env::temp_dir().join(format!("prism-drop-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let t = dir.join("메모.txt");
        std::fs::write(&t, "안녕\n두 줄").unwrap();
        let z = dir.join("a.zip");
        std::fs::write(&z, "zz").unwrap();
        let p = read_drop(vec![t.to_string_lossy().into(), z.to_string_lossy().into()]);
        assert_eq!(p.items[0].kind, "text");
        assert_eq!(p.items[0].text.as_deref(), Some("안녕\n두 줄"));
        assert_eq!(p.items[1].kind, "skip");
        assert_eq!(p.items[1].name, "a.zip");
        std::fs::remove_dir_all(&dir).ok();
    }

    /// 맥 끌기 대지 읽기: 먼저 대지에 글·HTML을 넣고 `cargo test drag_pasteboard_live -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn drag_pasteboard_live() {
        let p = read_drop(vec![]);
        println!("text={:?} html={:?} images={}", p.text, p.html, p.items.len());
        assert!(p.text.is_some() || !p.items.is_empty());
    }
}
