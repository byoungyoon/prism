//! When the 총괄 has been quiet for a long time, its next input starts a new session instead of carrying
//! the old, long conversation along. Only the decision lives here (pure, tested); the team does the switch.

/// How long the 총괄 must be quiet (no turn, no message from the person) before its next input starts a new session.
pub const QUIET_RENEW_MS: u64 = 2 * 60 * 60 * 1000;

/// The 총괄's last activity: the later of its last turn's end and the person's last message to it.
pub fn last_activity(turn_end: u64, person_at: Option<u64>) -> u64 {
    person_at.map_or(turn_end, |p| p.max(turn_end))
}

/// Whether the next input should start a new session: the 총괄 has been quiet for `QUIET_RENEW_MS` or more,
/// and it is not in the middle of a turn, nor asking the person or waiting for a permission answer
/// (`busy_or_waiting`) — those are never cut off.
pub fn new_session_due(last_activity: u64, now: u64, busy_or_waiting: bool) -> bool {
    !busy_or_waiting && now.saturating_sub(last_activity) >= QUIET_RENEW_MS
}

#[cfg(test)]
mod tests {
    use super::*;

    const H: u64 = 60 * 60 * 1000;

    #[test]
    fn two_hours_of_quiet_starts_a_new_session() {
        let last = 10 * H;
        assert!(!new_session_due(last, last + 2 * H - 1, false), "2시간이 안 됐으면 그대로");
        assert!(new_session_due(last, last + 2 * H, false), "정확히 2시간이면 새로");
        assert!(new_session_due(last, last + 5 * H, false));
    }

    #[test]
    fn the_later_of_turn_end_and_person_message_counts() {
        assert_eq!(last_activity(100, Some(50)), 100, "턴이 나중이면 턴 끝");
        assert_eq!(last_activity(100, Some(300)), 300, "사용자 메시지가 나중이면 그 시각");
        assert_eq!(last_activity(100, None), 100, "메시지가 없으면 턴 끝");
        let turn_end = 0;
        let person = Some(H);
        assert!(!new_session_due(last_activity(turn_end, person), 2 * H, false), "1시간 전 메시지 → 아직 1시간");
    }

    #[test]
    fn a_turn_in_progress_or_a_waiting_answer_is_never_cut() {
        let last = 0;
        assert!(!new_session_due(last, 10 * H, true), "일하는 중·허락·질문 기다림은 끊지 않음");
    }

    #[test]
    fn a_clock_that_went_back_is_not_quiet() {
        assert!(!new_session_due(10 * H, 5 * H, false));
    }
}
