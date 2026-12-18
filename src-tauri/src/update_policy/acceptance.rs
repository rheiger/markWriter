//! Counted synthetic transport for the isolated Linux acceptance package.
use super::*;
use serde_json::{json, Value};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};

static NEXT_SCAN: AtomicU64 = AtomicU64::new(1);
static TRACE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Mode {
    Healthy,
    Later,
    RateLimited,
    NetworkUnavailable,
    ServiceUnavailable,
    Incomplete,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Control {
    mode: Mode,
    hold: bool,
    now: u64,
    allowed_windows: Option<Vec<String>>,
}

fn root() -> PathBuf {
    let path = PathBuf::from(
        std::env::var_os("MARKWRITER_UPDATE_TEST_DIR")
            .expect("Set the isolated update fixture directory"),
    );
    assert!(
        path.is_absolute() && path.is_dir(),
        "Invalid update fixture directory"
    );
    path
}

fn control() -> Control {
    serde_json::from_slice(&fs::read(root().join("control.json")).expect("Read update fixture"))
        .expect("Decode update fixture")
}

// Let the driver stagger discovery entry after real windows have been restored.
pub(super) async fn wait_for_restore(window: &str) {
    while control()
        .allowed_windows
        .is_some_and(|allowed| !allowed.iter().any(|label| label == window))
    {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

pub(super) fn now() -> u64 {
    control().now
}

pub(super) fn trace(event: &str, window: &str, automatic: bool, fields: Value) {
    let mut record = json!({
        "event": event, "window": window, "trigger": if automatic { "automatic" } else { "manual" },
    });
    record
        .as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    let _lock = TRACE_LOCK.lock().unwrap();
    let mut file = OpenOptions::new()
        .append(true)
        .create(true)
        .open(root().join("trace.jsonl"))
        .expect("Open update trace");
    writeln!(file, "{record}").expect("Write update trace");
}

pub(super) fn scan_id() -> u64 {
    NEXT_SCAN.fetch_add(1, Ordering::Relaxed)
}

pub(super) async fn run(scan: u64, window: &str, automatic: bool) -> UpdateCheckResult {
    let mode = control().mode;
    trace("scan", window, automatic, json!({ "scan": scan }));
    let mut first_fetch = true;
    let result = discover(
        env!("CARGO_PKG_VERSION"),
        InstallerPlatform::current(),
        DISCOVERY_TIMEOUT,
        move |page, _| {
            let first = std::mem::take(&mut first_fetch);
            async move {
                trace(
                    "page",
                    window,
                    automatic,
                    json!({ "scan": scan, "page": page }),
                );
                if first {
                    while control().hold {
                        tokio::time::sleep(Duration::from_millis(20)).await;
                    }
                }
                match mode {
                    Mode::RateLimited => Err(DiscoveryError::RateLimited),
                    Mode::NetworkUnavailable => Err(DiscoveryError::NetworkUnavailable),
                    Mode::ServiceUnavailable => Err(DiscoveryError::ServiceUnavailable),
                    Mode::Incomplete => Err(DiscoveryError::Incomplete),
                    Mode::Healthy | Mode::Later => Ok(fixture(page, mode)),
                }
            }
        },
    )
    .await;
    trace(
        "result",
        window,
        automatic,
        json!({ "scan": scan, "result": result }),
    );
    result
}

fn fixture(page: usize, mode: Mode) -> ReleasePage {
    const COUNT: usize = 46;
    const LAST: usize = COUNT.div_ceil(PAGE_SIZE);
    let start = (page - 1) * PAGE_SIZE;
    let entries: Vec<_> = (start..(start + PAGE_SIZE).min(COUNT))
        .map(|index| {
            let mut entry = json!({
                "id": index + 1, "tag_name": format!("v2.0.{}", COUNT - index),
                "draft": index == 1, "prerelease": index == 2,
            });
            let mut tag = |value: &str| { entry["tag_name"] = json!(value); };
            match index {
                0 => tag("v999.0.0-beta"),
                1 => tag("v998.0.0"),
                2 => tag("v997.0.0"),
                45 => {
                    let version = if matches!(mode, Mode::Later) { "3.14.16" } else { "3.14.15" };
                    let release_tag = format!("v{version}");
                    tag(&release_tag);
                    let name = InstallerPlatform::Ubuntu2604X64.asset_name(version).unwrap();
                    entry["assets"] = json!([{
                        "name": name, "state": "uploaded", "browser_download_url": asset_url(&release_tag, &name),
                    }]);
                }
                _ => {}
            }
            entry
        })
        .collect();
    let mut headers = header::HeaderMap::new();
    if page < LAST {
        let next = page + 1;
        headers.insert(header::LINK, format!(
            "<{API_ORIGIN}{RELEASES_ID_PATH}?per_page={PAGE_SIZE}&page={next}>; rel=\"next\", <{API_ORIGIN}{RELEASES_ID_PATH}?per_page={PAGE_SIZE}&page={LAST}>; rel=\"last\"",
        ).parse().unwrap());
    }
    let bytes = serde_json::to_vec(&entries).unwrap();
    ReleasePage {
        releases: serde_json::from_slice(&bytes).unwrap(),
        links: PageLinks::parse(&headers, page).unwrap(),
        bytes: bytes.len(),
    }
}
