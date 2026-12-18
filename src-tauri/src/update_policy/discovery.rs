//! One update discovery traversal and automatic deadline per app process.
use super::*;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tokio::sync::watch;

const DAY_MS: u64 = 24 * 60 * 60 * 1000;

#[derive(Clone, Default)]
pub struct UpdateDiscovery(Arc<Mutex<Coordinator>>);

#[derive(Default)]
struct Coordinator {
    serial: u64,
    pending: Option<Pending>,
    next_regular_check: Option<u64>,
    last_automatic_start: Option<u64>,
    last_automatic_result: Option<Completed>,
    announced: HashMap<String, u64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Completed {
    scan: u64,
    result: UpdateCheckResult,
}

struct Pending {
    scan: u64,
    automatic: bool,
    result: watch::Sender<Option<UpdateCheckResult>>,
}

struct Check {
    scan: u64,
    start: bool,
    result: watch::Receiver<Option<UpdateCheckResult>>,
}

impl Coordinator {
    fn automatic(&mut self, now: u64, reminder: Option<u64>) -> Option<Check> {
        let regular_due = self.next_regular_check.is_none_or(|next| now >= next);
        let reminder_due = reminder.is_some_and(|time| {
            time <= now && self.last_automatic_start.is_none_or(|start| time > start)
        });
        if regular_due {
            self.next_regular_check = Some(now + DAY_MS);
        }
        if regular_due || reminder_due {
            self.last_automatic_start = Some(now);
            return Some(self.join_or_start(true));
        }
        self.pending
            .as_ref()
            .filter(|pending| pending.automatic)
            .map(|pending| pending.subscribe(false))
    }

    fn join_or_start(&mut self, automatic: bool) -> Check {
        if let Some(pending) = &mut self.pending {
            pending.automatic |= automatic;
            return pending.subscribe(false);
        }
        self.serial += 1;
        let pending = Pending {
            scan: self.serial,
            automatic,
            result: watch::channel(None).0,
        };
        let check = pending.subscribe(true);
        self.pending = Some(pending);
        check
    }

    fn finish(&mut self, result: UpdateCheckResult) {
        let pending = self.pending.take().expect("A discovery is pending");
        if pending.automatic {
            self.last_automatic_result = Some(Completed {
                scan: pending.scan,
                result: result.clone(),
            });
        }
        pending.result.send_replace(Some(result));
    }

    fn claim_notice(
        &mut self,
        scan: u64,
        claimed_version: &str,
        reminder: Option<u64>,
        now: u64,
    ) -> bool {
        let Some(Completed {
            scan: latest,
            result: UpdateCheckResult::Available { version, .. },
        }) = &self.last_automatic_result
        else {
            return false;
        };
        if scan != *latest
            || version != claimed_version
            || reminder.is_some_and(|until| until > now)
        {
            return false;
        }
        if self
            .announced
            .get(version)
            .is_some_and(|seen| reminder.is_none_or(|until| *seen >= until))
        {
            return false;
        }
        self.announced.insert(version.clone(), now);
        true
    }
}

impl Pending {
    fn subscribe(&self, start: bool) -> Check {
        Check {
            scan: self.scan,
            start,
            result: self.result.subscribe(),
        }
    }
}

async fn complete_check(
    state: UpdateDiscovery,
    check: Check,
    window: &str,
    automatic: bool,
) -> UpdateCheckResult {
    let Check {
        scan,
        start,
        mut result,
    } = check;
    if start {
        // The task owns the flight even if every invoking webview closes.
        let window = window.to_owned();
        tokio::spawn(async move {
            let run = tokio::spawn(run_discovery(scan, window, automatic));
            let outcome = run.await.unwrap_or(UpdateCheckResult::ServiceUnavailable);
            state.0.lock().unwrap().finish(outcome);
        });
    } else {
        #[cfg(feature = "update-discovery-acceptance")]
        acceptance::trace(
            "join",
            window,
            automatic,
            serde_json::json!({ "scan": scan }),
        );
    }
    let _ = result.changed().await;
    let outcome = result.borrow().clone();
    outcome.unwrap_or(UpdateCheckResult::ServiceUnavailable)
}

async fn run_discovery(scan: u64, window: String, automatic: bool) -> UpdateCheckResult {
    #[cfg(feature = "update-discovery-acceptance")]
    return acceptance::run(scan, &window, automatic).await;
    #[cfg(not(feature = "update-discovery-acceptance"))]
    {
        let _ = (scan, window, automatic);
        discover_online().await
    }
}

fn now() -> u64 {
    #[cfg(feature = "update-discovery-acceptance")]
    return acceptance::now();
    #[cfg(not(feature = "update-discovery-acceptance"))]
    {
        use std::time::{SystemTime, UNIX_EPOCH};
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64
    }
}

fn trace_request(window: &WebviewWindow, automatic: bool) {
    #[cfg(feature = "update-discovery-acceptance")]
    {
        assert_eq!(
            window.app_handle().config().identifier,
            "com.markwriter.acceptance"
        );
        acceptance::trace("request", window.label(), automatic, serde_json::json!({}));
    }
    #[cfg(not(feature = "update-discovery-acceptance"))]
    let _ = (window, automatic);
}

#[tauri::command]
pub async fn check_updates(window: WebviewWindow) -> UpdateCheckResult {
    trace_request(&window, false);
    let state = window.state::<UpdateDiscovery>();
    let check = state.0.lock().unwrap().join_or_start(false);
    complete_check(state.inner().clone(), check, window.label(), false).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomaticCheck {
    next_check_at: u64,
    completed: Option<Completed>,
}

fn preferences(app: &AppHandle) -> Option<serde_json::Value> {
    let path = crate::storage_file(app, "preferences").ok()?;
    app.state::<crate::window_preferences::PreferenceState>()
        .load(&path)
        .ok()
        .flatten()
}

fn opted_out(prefs: Option<&serde_json::Value>) -> bool {
    prefs.is_some_and(|prefs| {
        prefs.get("config").unwrap_or(prefs)["automaticUpdateChecks"].as_bool() == Some(false)
    })
}

#[tauri::command]
pub async fn check_automatic_updates(
    window: WebviewWindow,
    reminder: Option<u64>,
) -> AutomaticCheck {
    #[cfg(feature = "update-discovery-acceptance")]
    acceptance::wait_for_restore(window.label()).await;
    trace_request(&window, true);
    let state = window.state::<UpdateDiscovery>();
    let now = now();
    if opted_out(preferences(window.app_handle()).as_ref()) {
        return AutomaticCheck {
            next_check_at: now + DAY_MS,
            completed: None,
        };
    }
    let check = state.0.lock().unwrap().automatic(now, reminder);
    if let Some(check) = check {
        complete_check(state.inner().clone(), check, window.label(), true).await;
    }
    let coordinator = state.0.lock().unwrap();
    AutomaticCheck {
        next_check_at: coordinator.next_regular_check.unwrap_or(now + DAY_MS),
        completed: coordinator.last_automatic_result.clone(),
    }
}

#[tauri::command]
pub fn claim_update_notice(
    window: WebviewWindow,
    state: State<'_, UpdateDiscovery>,
    scan: u64,
    version: String,
) -> bool {
    let app = window.app_handle();
    let prefs = preferences(app);
    let choice = prefs
        .as_ref()
        .and_then(|prefs| prefs["updateChoices"].get(&version));
    if opted_out(prefs.as_ref()) || choice.is_some_and(|choice| choice["kind"] == "skip") {
        return false;
    }
    let reminder = choice.and_then(|choice| {
        (choice["kind"] == "remind")
            .then(|| choice["until"].as_u64())
            .flatten()
    });
    app.get_webview_window(window.label()).is_some()
        && state
            .0
            .lock()
            .unwrap()
            .claim_notice(scan, &version, reminder, now())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn automatic_window_restores_and_the_daily_deadline_share_one_flight() {
        let mut coordinator = Coordinator::default();
        let initial = coordinator.automatic(100, None).unwrap();
        assert!(initial.start);
        for time in 101..112 {
            let joined = coordinator.automatic(time, None).unwrap();
            assert_eq!(joined.scan, initial.scan);
            assert!(!joined.start);
        }
        drop(initial);
        coordinator.finish(UpdateCheckResult::RateLimited);
        for time in 112..124 {
            assert!(coordinator.automatic(time, None).is_none());
        }
        assert!(coordinator.automatic(100 + DAY_MS - 1, None).is_none());
        let daily = coordinator.automatic(100 + DAY_MS, None).unwrap();
        assert!(daily.start);
        assert_eq!(daily.scan, 2);
    }

    #[tokio::test]
    async fn manual_checks_share_only_pending_work_and_a_due_check_can_join() {
        let mut coordinator = Coordinator::default();
        let manual = coordinator.join_or_start(false);
        let automatic = coordinator.automatic(100, None).unwrap();
        let mut joined = coordinator.join_or_start(false);
        assert_eq!(manual.scan, automatic.scan);
        assert_eq!(joined.scan, automatic.scan);
        drop(manual);
        coordinator.finish(UpdateCheckResult::RateLimited);
        joined.result.changed().await.unwrap();
        assert_eq!(
            *joined.result.borrow(),
            Some(UpdateCheckResult::RateLimited)
        );
        assert_eq!(
            coordinator.last_automatic_result.as_ref().unwrap().scan,
            automatic.scan
        );
        assert!(coordinator.join_or_start(false).start);
    }

    #[test]
    fn reminder_and_notice_are_each_claimed_once_without_resetting_the_daily_check() {
        let mut coordinator = Coordinator::default();
        let available = || UpdateCheckResult::Available {
            current_version: "2.37.1".into(),
            version: "3.14.15".into(),
            release_page_url: release_page_url("v3.14.15"),
            installer: Installer::Unavailable {
                reason: InstallerUnavailableReason::UnsupportedPlatform,
            },
        };
        let startup = coordinator.automatic(100, None).unwrap();
        coordinator.finish(available());
        assert!(!coordinator.claim_notice(startup.scan, "3.14.15", Some(200), 100));
        assert!(coordinator.claim_notice(startup.scan, "3.14.15", None, 100));
        assert!(!coordinator.claim_notice(startup.scan, "3.14.15", None, 101));
        assert!(coordinator.automatic(199, Some(200)).is_none());
        let reminder = coordinator.automatic(200, Some(200)).unwrap();
        assert!(reminder.start);
        assert!(!coordinator.automatic(201, Some(200)).unwrap().start);
        coordinator.finish(available());
        assert!(!coordinator.claim_notice(startup.scan, "3.14.15", Some(200), 201));
        assert!(coordinator.claim_notice(reminder.scan, "3.14.15", Some(200), 201));
        assert!(!coordinator.claim_notice(reminder.scan, "3.14.15", Some(200), 202));
        assert!(coordinator.automatic(203, Some(200)).is_none());
        assert_eq!(coordinator.next_regular_check, Some(100 + DAY_MS));
    }
}
