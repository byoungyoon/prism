//! Reports on their way to the 총괄. Ones that arrive close together (or while it is busy) are held
//! and sent as a single message, so it answers once instead of once per card. Only reports pass through
//! here: permission requests and other notices are sent right away.

use std::collections::HashMap;

/// How long the first report waits for others to join it.
pub const WINDOW_MS: u64 = 5_000;
/// A 총괄 busy longer than this gets the held reports anyway, so a very long (or stuck) turn can't sit on them.
pub const MAX_HOLD_MS: u64 = 10 * 60 * 1000;

#[derive(Clone, Debug)]
pub struct Report {
    pub task_id: String,
    /// the '[Prism 보고] …' message without its closing instruction (see `hint`)
    pub message: String,
    /// the instruction that ends the message ("— 확인 후 …"). Reports that carry the same one share it once in a bundle
    pub hint: String,
    /// sent on its own, the 총괄's answer shows as that card's report (not for a card already closed)
    pub tag: bool,
}

/// What goes to the 총괄, and the cards its answer reports on (none: a plain line).
#[derive(Debug, PartialEq)]
pub struct Outgoing {
    pub message: String,
    pub cards: Vec<String>,
}

#[derive(Default)]
pub struct ReportQueue {
    /// by project: when the first held report came, and the held reports in order
    held: HashMap<String, (u64, Vec<Report>)>,
}

impl ReportQueue {
    /// True when it starts a new group: the caller then has to keep asking `take_due`.
    pub fn push(&mut self, pid: &str, report: Report, now: u64) -> bool {
        let started = !self.held.contains_key(pid);
        self.held.entry(pid.to_string()).or_insert_with(|| (now, vec![])).1.push(report);
        started
    }

    pub fn waiting(&self, pid: &str) -> bool {
        self.held.contains_key(pid)
    }

    pub fn clear(&mut self, pid: &str) {
        self.held.remove(pid);
    }

    /// Every report held for the team right now, as one message, whatever the time: the 총괄's queue takes
    /// them ahead of a person's message that came after them.
    pub fn take_all(&mut self, pid: &str) -> Option<Outgoing> {
        self.held.remove(pid).map(|(_, reports)| bundle(reports))
    }

    /// The held reports as one message, once it's time. `busy`: the 총괄 is in the middle of a turn.
    /// `renewing`: it is writing its hand-over memo, and anything sent now would be lost with it.
    pub fn take_due(&mut self, pid: &str, now: u64, busy: bool, renewing: bool) -> Option<Outgoing> {
        let waited = now.saturating_sub(self.held.get(pid)?.0);
        if renewing || waited < WINDOW_MS || (busy && waited < MAX_HOLD_MS) {
            return None;
        }
        self.held.remove(pid).map(|(_, reports)| bundle(reports))
    }
}

/// One report goes out exactly as it is; several are listed under one header. When they all end with the
/// same instruction, it is said once at the end instead of after every report.
fn bundle(mut reports: Vec<Report>) -> Outgoing {
    if reports.len() == 1 {
        let r = reports.remove(0);
        return Outgoing { cards: if r.tag { vec![r.task_id] } else { vec![] }, message: format!("{}{}", r.message, r.hint) };
    }
    let mut cards: Vec<String> = vec![];
    for r in &reports {
        if !cards.contains(&r.task_id) {
            cards.push(r.task_id.clone());
        }
    }
    let shared = reports.iter().all(|r| r.hint == reports[0].hint).then(|| reports[0].hint.clone());
    let bodies: Vec<String> = reports.iter().map(|r| if shared.is_some() { r.message.clone() } else { format!("{}{}", r.message, r.hint) }).collect();
    let mut message = format!(
        "[Prism 보고 묶음] {}\n보고 {}건이 한꺼번에 왔어요. 카드마다 따로 답하지 말고 전체를 한 번에 2~4줄로 요약하세요. 확인·적용·완료 처리는 각 보고의 안내대로 카드별로 하되, 답하는 방식(줄 수, 적용을 묻는지)은 네 규칙의 '[Prism 보고 묶음]' 항목을 따르세요.\n\n{}",
        cards.join(", "),
        reports.len(),
        bodies.join("\n\n")
    );
    if let Some(h) = shared {
        message += &h;
    }
    Outgoing { message, cards }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HINT: &str = " — 확인 후 알려주세요.";

    fn report(id: &str) -> Report {
        Report { task_id: id.into(), message: format!("[Prism 보고] {id} (W1) 완료: 했어요"), hint: HINT.into(), tag: true }
    }

    #[test]
    fn a_shared_instruction_is_said_once_in_a_bundle() {
        let mut q = ReportQueue::default();
        q.push("p", report("T-1"), 0);
        q.push("p", report("T-2"), 0);
        let out = q.take_due("p", WINDOW_MS, false, false).expect("due");
        assert_eq!(out.message.matches(HINT).count(), 1, "{}", out.message);
        assert!(out.message.ends_with(HINT), "{}", out.message);
        // different instructions stay with their own report
        let mut q = ReportQueue::default();
        q.push("p", report("T-1"), 0);
        q.push("p", Report { hint: " — 적용할까요?".into(), ..report("T-2") }, 0);
        let out = q.take_due("p", WINDOW_MS, false, false).expect("due");
        assert!(out.message.contains(&format!("[Prism 보고] T-1 (W1) 완료: 했어요{HINT}")), "{}", out.message);
        assert!(out.message.contains("[Prism 보고] T-2 (W1) 완료: 했어요 — 적용할까요?"), "{}", out.message);
    }

    #[test]
    fn three_reports_at_nearly_the_same_time_become_one_message() {
        let mut q = ReportQueue::default();
        assert!(q.push("p", report("T-1"), 1_000));
        assert!(!q.push("p", report("T-2"), 1_200));
        assert!(!q.push("p", report("T-3"), 3_000));
        assert_eq!(q.take_due("p", 1_000 + WINDOW_MS - 1, false, false), None);
        let out = q.take_due("p", 1_000 + WINDOW_MS, false, false).expect("due");
        assert!(out.message.starts_with("[Prism 보고 묶음] T-1, T-2, T-3\n"), "{}", out.message);
        for id in ["T-1", "T-2", "T-3"] {
            assert!(out.message.contains(&format!("\n\n[Prism 보고] {id} (W1) 완료: 했어요")), "{}", out.message);
        }
        assert_eq!(out.cards, ["T-1", "T-2", "T-3"]);
        // nothing left: exactly one message went out
        assert!(!q.waiting("p"));
        assert_eq!(q.take_due("p", 100_000, false, false), None);
    }

    #[test]
    fn a_single_report_goes_out_unchanged() {
        let mut q = ReportQueue::default();
        q.push("p", report("T-1"), 0);
        let out = q.take_due("p", WINDOW_MS, false, false).expect("due");
        assert_eq!(out, Outgoing { message: format!("{}{HINT}", report("T-1").message), cards: vec!["T-1".into()] });
        // a card already closed (nothing changed): the answer is a plain line
        q.push("p", Report { tag: false, ..report("T-2") }, 0);
        assert!(q.take_due("p", WINDOW_MS, false, false).expect("due").cards.is_empty());
    }

    #[test]
    fn a_busy_총괄_collects_reports_until_its_turn_ends() {
        let mut q = ReportQueue::default();
        q.push("p", report("T-1"), 0);
        assert_eq!(q.take_due("p", 60_000, true, false), None);
        q.push("p", report("T-2"), 60_000);
        assert_eq!(q.take_due("p", 61_000, false, false).expect("due").cards, ["T-1", "T-2"]);
    }

    #[test]
    fn a_very_long_turn_does_not_hold_reports_forever_but_a_hand_over_always_does() {
        let mut q = ReportQueue::default();
        q.push("p", report("T-1"), 0);
        assert_eq!(q.take_due("p", MAX_HOLD_MS, false, true), None);
        assert!(q.take_due("p", MAX_HOLD_MS, true, false).is_some());
    }

    #[test]
    fn take_all_releases_what_is_held_without_waiting() {
        let mut q = ReportQueue::default();
        q.push("p", report("T-1"), 0);
        q.push("p", report("T-2"), 100);
        let out = q.take_all("p").expect("held");
        assert_eq!(out.cards, ["T-1", "T-2"]);
        assert!(!q.waiting("p"));
        assert_eq!(q.take_all("p"), None);
    }

    #[test]
    fn teams_are_held_apart() {
        let mut q = ReportQueue::default();
        assert!(q.push("a", report("T-1"), 0));
        assert!(q.push("b", report("T-2"), 0));
        assert_eq!(q.take_due("a", WINDOW_MS, false, false).expect("due").cards, ["T-1"]);
        assert!(q.waiting("b"));
        q.clear("b");
        assert!(!q.waiting("b"));
    }
}
