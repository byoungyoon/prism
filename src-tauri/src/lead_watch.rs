//! 총괄 폴더 파일 감시의 순수 로직: 이벤트를 모으는 디바운스, '쓰기가 끝났는지' 판정,
//! 같은 (프로젝트, 파일)의 감시자를 참조 수로 세는 목록. 파일 시스템·Tauri에는 기대지 않아 테스트하기 쉽다.

use std::collections::HashMap;
use std::hash::Hash;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

/// 마지막 변화 뒤 이만큼 조용해지면 한 묶음으로 본다.
pub const QUIET: Duration = Duration::from_millis(300);
/// 한 묶음이 계속 이어져도 이 시간이 지나면 일단 확인한다(끝없는 쓰기 대비).
pub const MAX_BATCH: Duration = Duration::from_secs(2);
/// '쓰기가 끝남' 판정: 이 간격으로 찍은 두 표본이 같아야 한다.
pub const SETTLE_GAP: Duration = Duration::from_millis(250);
/// 이만큼 표본을 찍어도 안 같으면 이번 변화는 건너뛴다(다음 변화에서 다시 본다).
pub const MAX_SETTLE_ROUNDS: usize = 40;

/// 신호가 올 때까지 기다린 뒤, 마지막 신호에서 QUIET 동안 아무것도 없을 때 true를 돌려준다.
/// 송신 쪽이 끊기면 false(감시가 해제된 것).
pub fn drain_until_quiet(rx: &Receiver<()>) -> bool {
    if rx.recv().is_err() {
        return false;
    }
    let deadline = Instant::now() + MAX_BATCH;
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return true;
        }
        match rx.recv_timeout(QUIET.min(left)) {
            Ok(()) => continue,
            Err(RecvTimeoutError::Timeout) => return true,
            Err(RecvTimeoutError::Disconnected) => return false,
        }
    }
}

/// `sample`(크기·수정 시각 같은 표본)을 SETTLE_GAP 간격으로 찍어, 연속한 두 표본이 같아지면 true.
/// 다 찍어도 안 같으면 false. `sleep`은 테스트에서 실제로 기다리지 않게 바꿔 끼울 수 있다.
pub fn wait_settled<S: PartialEq>(mut sample: impl FnMut() -> S, mut sleep: impl FnMut(Duration), max_rounds: usize) -> bool {
    let mut prev = sample();
    for _ in 0..max_rounds {
        sleep(SETTLE_GAP);
        let cur = sample();
        if cur == prev {
            return true;
        }
        prev = cur;
    }
    false
}

/// 같은 키의 감시자를 하나만 두고 참조 수를 센다. 참조가 0이 되면 값을 떨어뜨려 감시를 끈다.
pub struct Refs<K, V> {
    map: HashMap<K, (usize, V)>,
}

impl<K: Eq + Hash, V> Refs<K, V> {
    pub fn new() -> Self {
        Self { map: HashMap::new() }
    }

    /// 처음이면 `make`로 값을 만들고, 이미 있으면 참조만 더한다. `make`가 실패하면 아무것도 두지 않는다.
    pub fn acquire(&mut self, key: K, make: impl FnOnce() -> Result<V, String>) -> Result<(), String> {
        if let Some(entry) = self.map.get_mut(&key) {
            entry.0 += 1;
            return Ok(());
        }
        let value = make()?;
        self.map.insert(key, (1, value));
        Ok(())
    }

    /// 참조를 하나 뺀다. 0이 되면 제거한다. 없는 키는 무시한다.
    pub fn release(&mut self, key: &K) {
        let gone = match self.map.get_mut(key) {
            Some(entry) => {
                entry.0 -= 1;
                entry.0 == 0
            }
            None => false,
        };
        if gone {
            self.map.remove(key);
        }
    }

    pub fn len(&self) -> usize {
        self.map.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::mpsc;

    #[test]
    fn burst_of_events_becomes_one_batch() {
        let (tx, rx) = mpsc::channel();
        for _ in 0..5 {
            tx.send(()).unwrap();
        }
        assert!(drain_until_quiet(&rx));
        assert!(rx.try_recv().is_err(), "all queued events were absorbed into the batch");
    }

    #[test]
    fn closed_channel_stops_the_watch_loop() {
        let (tx, rx) = mpsc::channel::<()>();
        drop(tx);
        assert!(!drain_until_quiet(&rx));
    }

    #[test]
    fn settles_once_two_samples_in_a_row_match() {
        let mut seq = vec!["a", "b", "c", "c"].into_iter();
        let mut sleeps = 0;
        let ok = wait_settled(|| seq.next().unwrap(), |d| {
            assert_eq!(d, SETTLE_GAP);
            sleeps += 1;
        }, MAX_SETTLE_ROUNDS);
        assert!(ok);
        assert_eq!(sleeps, 3, "a→b, b→c, c→c");
    }

    #[test]
    fn still_changing_file_is_not_reported_as_settled() {
        let mut n = 0u64;
        let mut sleeps = 0;
        let ok = wait_settled(|| { n += 1; n }, |_| sleeps += 1, 5);
        assert!(!ok);
        assert_eq!(sleeps, 5);
    }

    #[test]
    fn already_quiet_file_settles_after_one_gap() {
        let mut sleeps = 0;
        assert!(wait_settled(|| Some("1:2"), |_| sleeps += 1, MAX_SETTLE_ROUNDS));
        assert_eq!(sleeps, 1);
    }

    struct Dropper(Arc<AtomicUsize>);
    impl Drop for Dropper {
        fn drop(&mut self) {
            self.0.fetch_add(1, Ordering::SeqCst);
        }
    }

    #[test]
    fn same_key_shares_one_watcher_until_last_release() {
        let drops = Arc::new(AtomicUsize::new(0));
        let mut refs: Refs<(String, String), Dropper> = Refs::new();
        let key = ("p".to_string(), "발표자료.pptx".to_string());
        let mut made = 0;
        for _ in 0..3 {
            refs.acquire(key.clone(), || {
                made += 1;
                Ok(Dropper(drops.clone()))
            })
            .unwrap();
        }
        assert_eq!(made, 1, "the watcher is created once");
        assert_eq!(refs.len(), 1);
        refs.release(&key);
        refs.release(&key);
        assert_eq!(drops.load(Ordering::SeqCst), 0, "still one reference left");
        refs.release(&key);
        assert_eq!(drops.load(Ordering::SeqCst), 1, "last release stops the watcher");
        assert_eq!(refs.len(), 0);
        refs.release(&key);
        assert_eq!(refs.len(), 0, "releasing an unknown key is a no-op");
    }

    #[test]
    fn failed_start_leaves_nothing_behind() {
        let mut refs: Refs<&str, ()> = Refs::new();
        let err = refs.acquire("x", || Err("감시를 쓸 수 없어요".to_string()));
        assert!(err.is_err());
        assert_eq!(refs.len(), 0);
    }
}
