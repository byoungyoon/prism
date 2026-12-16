//! The 총괄's (and a 팀장's) inbox. Whatever is said to one of them while it is in the middle of a turn
//! — a person's chat message, a card report, a fault notice — waits here in arrival order, and goes in
//! one at a time when its turn ends. It is saved with the team, so an app restart keeps it.
//! Permission requests and answers never wait here: they are sent at once.

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Queued {
    /// the chat message a person's message came with (0 for reports and notices)
    #[serde(default)]
    pub msg_id: u64,
    /// who it is for: "lead" (총괄) or a 팀장's id
    pub to: String,
    /// "user" | "report" | "notice"
    pub kind: String,
    /// the text as it will be sent (a report's whole '[Prism 보고 …]' message)
    pub text: String,
    /// the cards a report answers: its answer is shown on them
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cards: Vec<String>,
    pub at: u64,
}

/// One item still waiting, for the chat's "대기 중" marks and the live screen's line.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Waiting {
    /// the chat message of a person's message (0 otherwise)
    pub msg_id: u64,
    pub to: String,
    pub kind: String,
    /// the first line of it, short
    pub summary: String,
    pub at: u64,
    /// 1 = next in line (among everything waiting for the same agent)
    pub position: usize,
}

/// The first line of an item's text, cut short, with a person's attachment list left out.
pub fn summary(text: &str) -> String {
    let first = text.split("\n첨부 파일: ").next().unwrap_or("").lines().next().unwrap_or("").trim();
    let mut out: String = first.chars().take(60).collect();
    if first.chars().count() > 60 {
        out.push('…');
    }
    out
}

/// Whether something said to an agent must wait: it is mid-turn, it is switching conversations, or
/// earlier items are still queued for it (even a free agent must not jump the line).
pub fn holds(busy: bool, switching: bool, queued: bool) -> bool {
    busy || switching || queued
}

pub fn has_for(items: &[Queued], to: &str) -> bool {
    items.iter().any(|q| q.to == to)
}

/// The agents that have something waiting, in the order they first came up.
pub fn targets(items: &[Queued]) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for q in items {
        if !out.contains(&q.to) {
            out.push(q.to.clone());
        }
    }
    out
}

/// The oldest item for `to`, taken out — only when `free` (the agent can take it now).
pub fn take_next(items: &mut Vec<Queued>, to: &str, free: bool) -> Option<Queued> {
    if !free {
        return None;
    }
    let i = items.iter().position(|q| q.to == to)?;
    Some(items.remove(i))
}

/// Takes back a person's message that is still waiting. None when it isn't waiting any more.
pub fn cancel(items: &mut Vec<Queued>, msg_id: u64) -> Option<Queued> {
    let i = items.iter().position(|q| q.kind == "user" && q.msg_id == msg_id)?;
    Some(items.remove(i))
}

/// Everything waiting, in line order for each agent, with each one's place in its own line.
pub fn waiting(items: &[Queued]) -> Vec<Waiting> {
    items
        .iter()
        .enumerate()
        .map(|(i, q)| {
            let position = items[..i].iter().filter(|x| x.to == q.to).count() + 1;
            Waiting { msg_id: q.msg_id, to: q.to.clone(), kind: q.kind.clone(), summary: summary(&q.text), at: q.at, position }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(to: &str, kind: &str, msg_id: u64, text: &str) -> Queued {
        Queued { msg_id, to: to.into(), kind: kind.into(), text: text.into(), cards: vec![], at: 0 }
    }

    #[test]
    fn items_go_out_in_arrival_order_one_at_a_time() {
        let mut q = vec![item("lead", "user", 1, "첫째"), item("lead", "report", 0, "보고"), item("lead", "user", 2, "둘째")];
        // busy: nothing goes out
        assert_eq!(take_next(&mut q, "lead", false), None);
        assert_eq!(q.len(), 3);
        assert_eq!(take_next(&mut q, "lead", true).unwrap().text, "첫째");
        assert_eq!(take_next(&mut q, "lead", true).unwrap().text, "보고");
        assert_eq!(take_next(&mut q, "lead", true).unwrap().text, "둘째");
        assert_eq!(take_next(&mut q, "lead", true), None);
    }

    #[test]
    fn each_agent_has_its_own_line() {
        let mut q = vec![item("mgr-1", "notice", 0, "고장"), item("lead", "user", 5, "안녕")];
        assert_eq!(targets(&q), ["mgr-1", "lead"]);
        assert_eq!(take_next(&mut q, "lead", true).unwrap().text, "안녕");
        assert!(has_for(&q, "mgr-1") && !has_for(&q, "lead"));
    }

    #[test]
    fn a_free_agent_still_waits_behind_what_is_queued() {
        assert!(holds(false, false, true));
        assert!(holds(true, false, false));
        assert!(holds(false, true, false));
        assert!(!holds(false, false, false));
    }

    #[test]
    fn waiting_lists_every_item_with_its_place_in_its_own_line() {
        let mut q = vec![item("lead", "report", 0, "보고"), item("mgr-1", "notice", 0, "고장"), item("lead", "user", 7, "가\n둘째 줄")];
        let w = waiting(&q);
        assert_eq!(w.len(), 3);
        assert_eq!((w[0].kind.as_str(), w[0].position), ("report", 1));
        assert_eq!((w[1].to.as_str(), w[1].position), ("mgr-1", 1), "a 팀장's line counts apart");
        assert_eq!((w[2].msg_id, w[2].position, w[2].summary.as_str()), (7, 2, "가"));
        assert_eq!(cancel(&mut q, 7).unwrap().text, "가\n둘째 줄");
        assert_eq!(cancel(&mut q, 7), None, "already taken back");
        assert_eq!(cancel(&mut q, 0), None, "a report is not a person's message");
    }

    #[test]
    fn a_long_line_is_cut_short_and_attachments_are_left_out() {
        let long = "가".repeat(70);
        assert_eq!(summary(&long).chars().count(), 61);
        assert!(summary(&long).ends_with('…'));
        assert_eq!(summary("사진 보내요\n첨부 파일: /a/b.png"), "사진 보내요");
    }

    #[test]
    fn a_saved_item_without_a_message_id_still_loads() {
        let q: Queued = serde_json::from_str(r#"{"to":"lead","kind":"notice","text":"x","at":3}"#).unwrap();
        assert_eq!(q.msg_id, 0);
        assert!(q.cards.is_empty());
    }
}
