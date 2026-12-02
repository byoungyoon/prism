//! 시스템 한글 글꼴을 읽어 DeckCraft 웹판(발표 자료 미리보기·편집)에 넘긴다.
//!
//! 웹판 DeckCraft는 브라우저 글꼴을 쓰지 않고 자기 글꼴 목록만으로 글자를 그린다. 릴리스 빌드에
//! 들어 있는 글꼴(Inter, BIZ UDPGothic)에는 한글이 없어서 한글이 네모(□)로 깨진다. 그래서 이 컴퓨터의
//! 한글 글꼴(macOS: Apple SD Gothic Neo, Windows: 맑은 고딕, 리눅스: 나눔고딕 등)을 찾아 보통·굵게 두
//! 벌을 돌려준다. 화면은 이것을 엔진의 `font.add`로 넣는다.
//!
//! 글꼴 묶음(.ttc)은 통째로 보내면 너무 커서(Apple SD Gothic Neo는 55MB) 필요한 한 벌만 떼어 낸
//! 단일 글꼴(.ttf/.otf)로 만들어 보낸다.

use base64::Engine as _;
use serde::Serialize;

#[derive(Serialize, Clone)]
pub struct FontFile {
    /// 글꼴 이름 (안내·로그용): "Apple SD Gothic Neo Bold"
    pub name: String,
    /// 단일 글꼴 파일(TTF/OTF)의 base64
    pub b64: String,
}

/// 찾을 자리: (파일 경로, 묶음이면 고를 한 벌의 전체 이름들; 단일 파일이면 빈 목록)
fn candidates() -> Vec<(&'static str, &'static [&'static str])> {
    const REG_BOLD_SD: &[&str] = &["Apple SD Gothic Neo Regular", "Apple SD Gothic Neo Bold", "AppleSDGothicNeo-Regular", "AppleSDGothicNeo-Bold"];
    if cfg!(target_os = "macos") {
        vec![
            ("/System/Library/Fonts/AppleSDGothicNeo.ttc", REG_BOLD_SD),
            ("/Library/Fonts/NanumGothic.ttf", &[]),
            ("/Library/Fonts/NanumGothicBold.ttf", &[]),
            ("/System/Library/Fonts/Supplemental/AppleGothic.ttf", &[]),
        ]
    } else if cfg!(target_os = "windows") {
        vec![
            ("C:\\Windows\\Fonts\\malgun.ttf", &[]),
            ("C:\\Windows\\Fonts\\malgunbd.ttf", &[]),
            ("C:\\Windows\\Fonts\\gulim.ttc", &["Gulim", "굴림"]),
        ]
    } else {
        vec![
            ("/usr/share/fonts/truetype/nanum/NanumGothic.ttf", &[]),
            ("/usr/share/fonts/truetype/nanum/NanumGothicBold.ttf", &[]),
            ("/usr/share/fonts/nanum/NanumGothic.ttf", &[]),
            ("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", &["Noto Sans CJK KR Regular", "Noto Sans CJK KR"]),
            ("/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc", &["Noto Sans CJK KR Regular", "Noto Sans CJK KR"]),
        ]
    }
}

/// 이 컴퓨터의 한글 글꼴 (처음 찾은 글꼴 집안 하나의 보통·굵게). 없으면 빈 목록.
/// 한 번 읽은 결과는 앱이 켜져 있는 동안 기억한다.
#[tauri::command]
pub fn korean_fonts() -> Vec<FontFile> {
    static CACHE: std::sync::OnceLock<Vec<FontFile>> = std::sync::OnceLock::new();
    CACHE.get_or_init(find_korean_fonts).clone()
}

fn find_korean_fonts() -> Vec<FontFile> {
    let mut out: Vec<FontFile> = Vec::new();
    for (path, wanted) in candidates() {
        let Ok(bytes) = std::fs::read(path) else { continue };
        let faces: Vec<(String, Vec<u8>)> = if is_collection(&bytes) {
            collection_faces(&bytes)
                .into_iter()
                .filter(|(name, _)| wanted.iter().any(|w| name.eq_ignore_ascii_case(w)))
                .collect()
        } else {
            let name = full_name(&bytes, 0).unwrap_or_else(|| path.rsplit(['/', '\\']).next().unwrap_or(path).to_string());
            vec![(name, bytes)]
        };
        for (name, data) in faces {
            if out.iter().any(|f| f.name == name) {
                continue;
            }
            out.push(FontFile { name, b64: base64::engine::general_purpose::STANDARD.encode(&data) });
        }
        // 한 집안의 보통·굵게가 모이면 충분하다 (다른 글꼴까지 넣으면 미리보기가 무거워진다)
        if out.len() >= 2 {
            break;
        }
    }
    out
}

fn be16(b: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes(b.get(at..at + 2)?.try_into().ok()?))
}
fn be32(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

fn is_collection(b: &[u8]) -> bool {
    b.starts_with(b"ttcf")
}

/// 묶음 안의 각 글꼴: (전체 이름, 떼어 낸 단일 글꼴 바이트)
fn collection_faces(b: &[u8]) -> Vec<(String, Vec<u8>)> {
    let Some(n) = be32(b, 8) else { return vec![] };
    (0..n.min(64) as usize)
        .filter_map(|i| {
            let off = be32(b, 12 + i * 4)? as usize;
            let name = full_name(b, off)?;
            Some((name, extract_face(b, off)?))
        })
        .collect()
}

/// `off`에서 시작하는 글꼴(테이블 목록)을 단일 sfnt 파일로 옮겨 적는다. 테이블은 4바이트에 맞춰
/// 차례로 붙이고, 목록의 위치만 새로 적는다 (체크섬은 그대로 둔다).
fn extract_face(b: &[u8], off: usize) -> Option<Vec<u8>> {
    let num = be16(b, off + 4)? as usize;
    let dir_len = 12 + num * 16;
    let mut out = Vec::with_capacity(dir_len);
    out.extend_from_slice(b.get(off..off + dir_len)?);
    let mut data: Vec<u8> = Vec::new();
    for i in 0..num {
        let rec = off + 12 + i * 16;
        let t_off = be32(b, rec + 8)? as usize;
        let t_len = be32(b, rec + 12)? as usize;
        let table = b.get(t_off..t_off + t_len)?;
        let new_off = (dir_len + data.len()) as u32;
        out[12 + i * 16 + 8..12 + i * 16 + 12].copy_from_slice(&new_off.to_be_bytes());
        data.extend_from_slice(table);
        while data.len() % 4 != 0 {
            data.push(0);
        }
    }
    out.extend_from_slice(&data);
    Some(out)
}

/// 글꼴의 전체 이름 (name 테이블 4번, 없으면 집안 이름 1번). `off`는 테이블 목록의 시작.
fn full_name(b: &[u8], off: usize) -> Option<String> {
    let num = be16(b, off + 4)? as usize;
    let name_off = (0..num).find_map(|i| {
        let rec = off + 12 + i * 16;
        (b.get(rec..rec + 4)? == b"name").then(|| be32(b, rec + 8)).flatten()
    })? as usize;
    let count = be16(b, name_off + 2)? as usize;
    let strings = name_off + be16(b, name_off + 4)? as usize;
    let read = |want: u16| -> Option<String> {
        let mut fallback = None;
        for i in 0..count {
            let r = name_off + 6 + i * 12;
            let (platform, _enc, lang, id) = (be16(b, r)?, be16(b, r + 2)?, be16(b, r + 4)?, be16(b, r + 6)?);
            if id != want {
                continue;
            }
            let (len, at) = (be16(b, r + 8)? as usize, be16(b, r + 10)? as usize);
            let raw = b.get(strings + at..strings + at + len)?;
            let text = if platform == 3 || platform == 0 {
                let units: Vec<u16> = raw.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
                String::from_utf16_lossy(&units)
            } else {
                raw.iter().map(|&c| c as char).collect()
            };
            // 영어(0x409) 이름을 먼저, 없으면 처음 본 이름
            if platform == 3 && lang == 0x409 {
                return Some(text);
            }
            fallback.get_or_insert(text);
        }
        fallback
    };
    read(4).or_else(|| read(1))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// macOS에서는 Apple SD Gothic Neo 묶음에서 보통·굵게 두 벌을 떼어 낸다.
    #[test]
    #[cfg(target_os = "macos")]
    fn finds_apple_sd_gothic_neo_on_macos() {
        let fonts = find_korean_fonts();
        let names: Vec<&str> = fonts.iter().map(|f| f.name.as_str()).collect();
        assert!(!fonts.is_empty(), "no Korean font found");
        assert!(names.iter().any(|n| n.contains("Gothic")), "{names:?}");
        for f in &fonts {
            let bytes = base64::engine::general_purpose::STANDARD.decode(&f.b64).unwrap();
            // 단일 sfnt: TrueType(0x00010000) 또는 OpenType('OTTO')
            assert!(bytes.starts_with(&[0, 1, 0, 0]) || bytes.starts_with(b"OTTO") || bytes.starts_with(b"true"), "{}", f.name);
            assert_eq!(full_name(&bytes, 0).as_deref(), Some(f.name.as_str()));
            assert!(bytes.len() < 30 << 20, "{} is {} bytes", f.name, bytes.len());
        }
    }
}
