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

/// A person's message still waiting, for the chat: "대기 중 (position번째)".
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Waiting {
    pub msg_id: u64,
    /// 1 = next in line (among everything waiting for the same agent)
    pub position: usize,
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

/// The person's messages waiting for `to`, with their place in line.
pub fn waiting(items: &[Queued], to: &str) -> Vec<Waiting> {
    items
        .iter()
        .enumerate()
        .filter(|(_, q)| q.to == to && q.kind == "user" && q.msg_id != 0)
        .map(|(i, q)| Waiting { msg_id: q.msg_id, position: i + 1 })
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
    fn waiting_messages_show_their_place_and_cancel_removes_only_that_one() {
        let mut q = vec![item("lead", "report", 0, "보고"), item("lead", "user", 7, "가"), item("lead", "user", 8, "나")];
        assert_eq!(waiting(&q, "lead"), vec![Waiting { msg_id: 7, position: 2 }, Waiting { msg_id: 8, position: 3 }]);
        assert_eq!(cancel(&mut q, 7).unwrap().text, "가");
        assert_eq!(cancel(&mut q, 7), None, "already taken back");
        assert_eq!(cancel(&mut q, 0), None, "a report is not a person's message");
        assert_eq!(waiting(&q, "lead"), vec![Waiting { msg_id: 8, position: 2 }]);
    }

    #[test]
    fn a_saved_item_without_a_message_id_still_loads() {
        let q: Queued = serde_json::from_str(r#"{"to":"lead","kind":"notice","text":"x","at":3}"#).unwrap();
        assert_eq!(q.msg_id, 0);
        assert!(q.cards.is_empty());
    }
}
