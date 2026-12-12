//! Download the running release's sample archive and place it only after verification.
use crate::document_disk::DestinationObservation;
use reqwest::{redirect, Client, StatusCode, Url};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicU8, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant};
use tauri::{ipc::Channel, Manager, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tokio::sync::{oneshot, Notify};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const CHECKSUM_LIMIT: usize = 16 * 1024;
const ARCHIVE_LIMIT: usize = 16 * 1024 * 1024;
const TRANSFER_LIMIT: Duration = Duration::from_secs(45);
const CANCELLED: &str = "Sample download cancelled.";
const CHECKSUM_ERROR: &str = "The release did not provide exactly one valid checksum for this sample ZIP.";
const IO_ERROR: &str = "Could not save the sample ZIP. Check that the selected folder is writable.";
const DESTINATION_CHANGED: &str = "The selected ZIP changed. Choose its destination again.";
const ACTIVE: u8 = 0;
const CANCELLING: u8 = 1;
const PLACING: u8 = 2;

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Progress {
    Checking,
    Downloading { received: usize, total: Option<u64> },
    Finishing,
}

#[derive(Default)]
struct Cancellation {
    state: AtomicU8,
    ready: Notify,
}

impl Cancellation {
    fn request(&self) -> bool {
        let accepted = self
            .state
            .compare_exchange(ACTIVE, CANCELLING, Ordering::AcqRel, Ordering::Acquire)
            .is_ok();
        if accepted {
            self.ready.notify_one();
        }
        accepted
    }

    fn check(&self) -> Result<(), String> {
        if self.state.load(Ordering::Acquire) == CANCELLING {
            Err(CANCELLED.into())
        } else {
            Ok(())
        }
    }

    fn begin_placement(&self) -> Result<(), String> {
        self.state
            .compare_exchange(ACTIVE, PLACING, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| CANCELLED.to_owned())?;
        Ok(())
    }
}

struct Job {
    window: String,
    id: uuid::Uuid,
    cancellation: Arc<Cancellation>,
}

#[derive(Default, Clone)]
pub struct DownloadState(Arc<Mutex<Option<Job>>>);

struct Transfer {
    active: DownloadState,
    cancellation: Arc<Cancellation>,
}

impl DownloadState {
    fn acquire(&self, window: &str, id: uuid::Uuid) -> Result<Transfer, String> {
        let mut active = self.0.lock().map_err(|_| "Could not start the sample download.")?;
        if active.is_some() {
            return Err("A sample download is already in progress in MarkWriter.".into());
        }
        let cancellation = Arc::new(Cancellation::default());
        *active = Some(Job {
            window: window.into(),
            id,
            cancellation: cancellation.clone(),
        });
        Ok(Transfer {
            active: self.clone(),
            cancellation,
        })
    }

    fn cancel(&self, window: &str, id: uuid::Uuid) -> bool {
        self.0.lock().ok().is_some_and(|active| {
            active.as_ref().is_some_and(|job| {
                job.window == window && job.id == id && job.cancellation.request()
            })
        })
    }
}

impl Drop for Transfer {
    fn drop(&mut self) {
        if let Ok(mut active) = self.active.0.lock() {
            *active = None;
        }
    }
}

fn sample_filename(version: &str) -> String {
    format!("MarkWriter-{version}-samples.zip")
}

fn allowed_redirect(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            url.host_str(),
            Some("release-assets.githubusercontent.com" | "objects.githubusercontent.com")
        )
}

pub(crate) fn client() -> Result<Client, String> {
    Client::builder()
        .https_only(true)
        .referer(false)
        .user_agent(concat!("MarkWriter/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(30))
        .redirect(redirect::Policy::custom(|attempt| {
            if attempt.previous().len() <= 3 && allowed_redirect(attempt.url()) {
                attempt.follow()
            } else {
                attempt.error("Unexpected MarkWriter release redirect")
            }
        }))
        .build()
        .map_err(|_| "Could not initialize the sample download.".into())
}

fn network_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "The sample download timed out. Try again.".into()
    } else if error.is_body() || error.is_decode() {
        "The sample download ended before all bytes were received. Try again.".into()
    } else if error.is_redirect() {
        "GitHub returned an unexpected redirect for the sample download.".into()
    } else {
        "Could not reach GitHub for the sample download. Check your internet connection and try again.".into()
    }
}

async fn receive(
    client: &Client,
    url: &str,
    limit: usize,
    mut progress: impl FnMut(usize, Option<u64>),
) -> Result<Vec<u8>, String> {
    let mut response = client.get(url).send().await.map_err(network_error)?;
    match response.status() {
        StatusCode::OK => {}
        StatusCode::NOT_FOUND | StatusCode::GONE => {
            return Err(format!("Sample files for MarkWriter {VERSION} are unavailable on GitHub."));
        }
        status => return Err(format!("GitHub could not deliver the sample files ({status}).")),
    }
    let total = response.content_length();
    if total.is_some_and(|size| size > limit as u64) {
        return Err("The release data exceeds the sample download size limit.".into());
    }
    let mut data = Vec::with_capacity(total.unwrap_or_default() as usize);
    progress(0, total);
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if chunk.len() > limit - data.len() {
            return Err("The release data exceeds the sample download size limit.".into());
        }
        data.extend_from_slice(&chunk);
        progress(data.len(), total);
    }
    if data.is_empty() || total.is_some_and(|size| size != data.len() as u64) {
        return Err("The sample download ended before all bytes were received. Try again.".into());
    }
    Ok(data)
}

pub(crate) fn expected_digest(checksums: &[u8], filename: &str) -> Result<String, String> {
    let checksums = std::str::from_utf8(checksums).map_err(|_| CHECKSUM_ERROR)?;
    let mut entries = checksums.lines().filter_map(|line| {
        let (digest, name) = line.split_at_checked(64)?;
        let name = name.strip_prefix("  ").or_else(|| name.strip_prefix(" *"))?;
        (name == filename).then_some(digest)
    });
    let digest = entries
        .next()
        .filter(|digest| digest.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .ok_or(CHECKSUM_ERROR)?;
    if entries.next().is_some() {
        return Err(CHECKSUM_ERROR.into());
    }
    Ok(digest.to_ascii_lowercase())
}

fn u16_at(bytes: &[u8], offset: usize) -> Option<usize> {
    let value = u16::from_le_bytes(bytes.get(offset..offset + 2)?.try_into().ok()?);
    Some(usize::from(value))
}

fn u32_at(bytes: &[u8], offset: usize) -> Option<usize> {
    let value = u32::from_le_bytes(bytes.get(offset..offset + 4)?.try_into().ok()?);
    Some(value as usize)
}

// Match the small stored ZIP format produced by tools/build-samples.mjs.
// Check the complete record layout without extracting anything to the filesystem.
fn stored_zip_layout(data: &[u8]) -> Option<()> {
    const LOCAL: usize = 30;
    const CENTRAL: usize = 46;
    let end_offset = data.len().checked_sub(22)?;
    let end = data.get(end_offset..)?;
    let count = u16_at(end, 10)?;
    let start = u32_at(end, 16)?;
    if !end.starts_with(b"PK\x05\x06")
        || end.get(4..8)? != [0; 4]
        || count == 0
        || u16_at(end, 8)? != count
        || u16_at(end, 20)? != 0
        || start.checked_add(u32_at(end, 12)?)? != end_offset
    {
        return None;
    }
    let (directory, locals) = data.get(start..end_offset).zip(data.get(..start))?;
    let mut names = HashSet::new();
    let (mut next_entry, mut next_local) = (0usize, 0usize);
    for _ in 0..count {
        let central = directory.get(next_entry..next_entry + CENTRAL)?;
        let local = locals.get(next_local..next_local + LOCAL)?;
        let name_len = u16_at(central, 28)?;
        let file_len = u32_at(central, 24)?;
        if !central.starts_with(b"PK\x01\x02")
            || !local.starts_with(b"PK\x03\x04")
            || central.get(8..12)? != [0; 4] // no unsupported flags or compression
            || local.get(6..10)? != [0; 4]
            || central.get(16..28)? != local.get(14..26)?
            || central.get(30..36)? != [0; 6] // no extra, comment, or disk number
            || u16_at(local, 28)? != 0
            || u32_at(central, 20)? != file_len
            || u32_at(central, 42)? != next_local
            || u16_at(local, 26)? != name_len
            || file_len == 0
        {
            return None;
        }
        let name = directory.get(next_entry + CENTRAL..next_entry + CENTRAL + name_len)?;
        if name.is_empty()
            || name == b"."
            || name == b".."
            || !name.iter().all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(byte))
            || !names.insert(name.to_ascii_lowercase())
            || locals.get(next_local + LOCAL..next_local + LOCAL + name_len)? != name
        {
            return None;
        }
        let payload_start = next_local + LOCAL + name_len;
        next_local = payload_start.checked_add(file_len)?;
        let payload = locals.get(payload_start..next_local)?;
        if crc32fast::hash(payload) as usize != u32_at(local, 14)? {
            return None;
        }
        next_entry += CENTRAL + name_len;
    }
    (next_entry == directory.len()
        && next_local == locals.len()
        && names.contains(b"license".as_slice())
        && names.contains(b"readme.md".as_slice()))
    .then_some(())
}

async fn verified_archive(
    client: &Client,
    archive_url: &str,
    checksum_url: &str,
    filename: &str,
    progress: impl FnMut(usize, Option<u64>),
) -> Result<Vec<u8>, String> {
    let checksums = receive(client, checksum_url, CHECKSUM_LIMIT, |_, _| {}).await?;
    let expected = expected_digest(&checksums, filename)?;
    let bytes = receive(client, archive_url, ARCHIVE_LIMIT, progress).await?;
    if format!("{:x}", Sha256::digest(&bytes)) != expected {
        return Err("The sample ZIP did not match its published SHA-256 checksum.".into());
    }
    if stored_zip_layout(&bytes).is_none() {
        return Err("The verified data is not a valid MarkWriter sample ZIP.".into());
    }
    Ok(bytes)
}

fn observe(path: &Path) -> Result<DestinationObservation, String> {
    DestinationObservation::capture_bounded(path, ARCHIVE_LIMIT as u64)
        .map_err(|_| "The sample destination is not an accessible, regular ZIP within the download size limit. Choose a different folder.".into())
}

fn place_archive(
    path: &Path,
    prior: &DestinationObservation,
    bytes: &[u8],
    cancellation: &Cancellation,
) -> Result<(), String> {
    let folder = path.parent().ok_or(IO_ERROR)?;
    let mut staged = tempfile::Builder::new()
        .prefix(".markwriter-samples-")
        .tempfile_in(folder)
        .map_err(|_| IO_ERROR)?;
    staged.write_all(bytes).map_err(|_| IO_ERROR)?;
    staged.as_file().sync_all().map_err(|_| IO_ERROR)?;

    if prior.exists() && observe(path).as_ref() != Ok(prior) {
        return Err(DESTINATION_CHANGED.into());
    }
    cancellation.begin_placement()?;
    if prior.exists() {
        // A portable rename cannot compare-and-replace atomically against an
        // external writer. The exact consented path is rechecked immediately above.
        staged.persist(path).map_err(|_| IO_ERROR)?;
    } else {
        staged.persist_noclobber(path).map_err(|failure| {
            if failure.error.kind() == std::io::ErrorKind::AlreadyExists {
                DESTINATION_CHANGED
            } else {
                IO_ERROR
            }
        })?;
    }
    Ok(())
}

fn suggested_folder(downloads: PathBuf) -> PathBuf {
    let preferred = downloads.join("MarkWriter Samples");
    match std::fs::create_dir(&preferred) {
        Ok(()) => preferred,
        Err(error)
            if error.kind() == std::io::ErrorKind::AlreadyExists
                && std::fs::symlink_metadata(&preferred).is_ok_and(|metadata| metadata.is_dir()) =>
        {
            preferred
        }
        Err(_) => downloads,
    }
}

async fn choose_folder(window: &WebviewWindow) -> Result<Option<PathBuf>, String> {
    let mut picker = window
        .dialog()
        .file()
        .set_parent(window)
        .set_title("Choose Folder for MarkWriter Samples");
    if let Ok(downloads) = window.path().download_dir() {
        let folder = tokio::task::spawn_blocking(move || suggested_folder(downloads))
            .await
            .map_err(|_| "Could not look up the system Downloads folder.")?;
        picker = picker.set_directory(folder);
    }
    let (send, receive) = oneshot::channel();
    picker.pick_folder(move |selection| { let _ = send.send(selection); });
    let Some(folder) = receive.await.map_err(|_| "Could not open the sample destination chooser.")? else {
        return Ok(None);
    };
    let folder = folder.into_path().map_err(|_| "Choose a local folder for the samples.")?;
    if !folder.is_absolute() {
        return Err("Choose a local folder for the samples.".into());
    }
    tokio::fs::canonicalize(folder)
        .await
        .map(Some)
        .map_err(|_| "The selected sample folder is no longer available.".into())
}

async fn confirm_replacement(window: &WebviewWindow, filename: &str) -> Result<bool, String> {
    let (send, receive) = oneshot::channel();
    window.dialog()
        .message(format!(
            "{filename} already exists in this folder. Replace it after the new download has been verified?"
        ))
        .title("Replace Existing Sample ZIP?")
        .parent(window)
        .buttons(MessageDialogButtons::OkCancelCustom("Replace".into(), "Cancel".into()))
        .show(move |accepted| { let _ = send.send(accepted); });
    receive.await.map_err(|_| "Could not ask for permission to replace the sample ZIP.".into())
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Outcome {
    Saved { destination: String },
    Cancelled,
}

#[tauri::command]
pub async fn download_sample_files(
    window: WebviewWindow,
    state: State<'_, DownloadState>,
    id: uuid::Uuid,
    progress: Channel<Progress>,
) -> Result<Outcome, String> {
    let transfer = state.acquire(window.label(), id)?;
    let cancellation = transfer.cancellation.clone();
    let work = async {
        let Some(folder) = choose_folder(&window).await? else {
            return Ok(Outcome::Cancelled);
        };
        cancellation.check()?;
        let filename = sample_filename(VERSION);
        let path = folder.join(&filename);
        let prior = tokio::task::spawn_blocking({
            let path = path.clone();
            move || observe(&path)
        })
        .await
        .map_err(|_| IO_ERROR)??;
        if prior.exists() && !confirm_replacement(&window, &filename).await? {
            return Ok(Outcome::Cancelled);
        }
        cancellation.check()?;
        // Losing the caller's window must not change the approved destination.
        let _ = progress.send(Progress::Checking);
        let client = client()?;
        let tag = format!("v{VERSION}");
        let archive_url = crate::update_policy::asset_url(&tag, &filename);
        let checksum_url = crate::update_policy::asset_url(&tag, "SHA256SUMS");
        let mut last_update = None::<Instant>;
        let report = |received, total| {
            let now = Instant::now();
            if last_update.is_none_or(|last| now.duration_since(last) >= Duration::from_millis(80)) {
                last_update = Some(now);
                let _ = progress.send(Progress::Downloading { received, total });
            }
        };
        let bytes = tokio::select! {
            biased;
            _ = cancellation.ready.notified() => return Err(CANCELLED.into()),
            result = tokio::time::timeout(
                TRANSFER_LIMIT,
                verified_archive(&client, &archive_url, &checksum_url, &filename, report),
            ) => result.map_err(|_| "The sample download timed out. Try again.")??,
        };
        cancellation.check()?;
        let _ = progress.send(Progress::Finishing);
        let destination = path.to_string_lossy().into_owned();
        tokio::task::spawn_blocking(move || {
            // Keep the permit with placement even if the caller goes away.
            let _transfer = transfer;
            place_archive(&path, &prior, &bytes, &cancellation)
        })
        .await
        .map_err(|_| IO_ERROR)??;
        Ok(Outcome::Saved { destination })
    };
    match work.await {
        Err(error) if error == CANCELLED => Ok(Outcome::Cancelled),
        outcome => outcome,
    }
}

#[tauri::command]
pub fn cancel_sample_download(
    window: WebviewWindow,
    state: State<'_, DownloadState>,
    id: uuid::Uuid,
) -> bool {
    state.cancel(window.label(), id)
}

#[cfg(test)]
mod tests;
