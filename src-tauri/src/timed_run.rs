//! Running a short command with a time limit. A program that never answers (`agy --version` on a
//! first run, a tool waiting on something) must not freeze the tool check, and with it the
//! "설치하는 중…" screen, forever.

use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

/// Runs `cmd` (no input) and returns its output, or None when it can't start or takes longer than
/// `limit` (then it is stopped).
pub fn output_within(cmd: &mut Command, limit: Duration) -> Option<Output> {
    let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().ok()?;
    // read while waiting, so a chatty program can't fill the pipe and stall
    let mut out = child.stdout.take()?;
    let mut err = child.stderr.take()?;
    let read_out = std::thread::spawn(move || {
        let mut v = Vec::new();
        let _ = std::io::Read::read_to_end(&mut out, &mut v);
        v
    });
    let read_err = std::thread::spawn(move || {
        let mut v = Vec::new();
        let _ = std::io::Read::read_to_end(&mut err, &mut v);
        v
    });
    let deadline = Instant::now() + limit;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    let stdout = read_out.join().unwrap_or_default();
    let stderr = read_err.join().unwrap_or_default();
    Some(Output { status, stdout, stderr })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn answers_in_time_or_gives_up() {
        let out = output_within(Command::new("/bin/echo").arg("1.2.3"), Duration::from_secs(5)).unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "1.2.3");
        let began = Instant::now();
        assert!(output_within(Command::new("/bin/sleep").arg("30"), Duration::from_millis(300)).is_none());
        assert!(began.elapsed() < Duration::from_secs(5));
    }
}
