//! User-initiated Linux preview setup. No package hooks, shell or elevation.
use super::*;
use std::os::unix::fs::{DirBuilderExt, MetadataExt};
use tauri::{Manager, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tokio::sync::oneshot;
use uuid::Uuid;

mod dolphin;
#[cfg(test)]
mod tests;

const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Action {
    EnableSushi,
    InstallSushi,
    InstallDolphin,
}

impl Action {
    fn addon(self) -> Addon {
        match self {
            Self::EnableSushi | Self::InstallSushi => Addon::Sushi,
            Self::InstallDolphin => Addon::Dolphin,
        }
    }

    // Repeat this check natively immediately before committing a change or opening
    // the package UI. Neither webview state nor a previous probe authorizes it.
    pub(super) fn validate(self, status: &SetupStatus) -> Result<Target, Diagnostic> {
        use FailureReason::*;
        let fail = |reason| failure(FailureStep::CheckPrerequisites, reason);
        let target = status.target.ok_or_else(|| fail(UnsupportedSystem))?;
        let (manager, package) = match self.addon() {
            Addon::Sushi => (FileManager::Nautilus, &status.sushi_package),
            Addon::Dolphin => (FileManager::Dolphin, &status.dolphin_package),
        };
        if !status.file_managers.contains(&manager) || *package == PackageStatus::Unknown {
            return Err(fail(DependencyUnavailable));
        }
        if *package == PackageStatus::Incompatible {
            return Err(fail(WrongPackage));
        }
        if self.addon() == Addon::Sushi {
            match status.sushi_viewer {
                SushiViewer::Unknown => return Err(fail(PermissionDenied)),
                SushiViewer::Conflict => return Err(fail(ViewerConflict)),
                _ => {}
            }
        }
        match (self, package) {
            (Self::EnableSushi, PackageStatus::Installed)
            | (Self::InstallSushi | Self::InstallDolphin, PackageStatus::Missing) => Ok(target),
            _ => Err(fail(DependencyUnavailable)),
        }
    }
}

pub(super) fn available_actions(status: &SetupStatus) -> Vec<Action> {
    [
        Action::EnableSushi,
        Action::InstallSushi,
        Action::InstallDolphin,
    ]
    .into_iter()
    .filter(|action| {
        action.validate(status).is_ok()
            && !(*action == Action::EnableSushi && status.sushi_viewer == SushiViewer::Matching)
    })
    .collect()
}

pub(super) fn desktop_user() -> bool {
    // SAFETY: these libc queries take no arguments and do not change process credentials.
    unsafe {
        libc::getuid() != 0
            && libc::getuid() == libc::geteuid()
            && libc::getgid() == libc::getegid()
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Choice {
    Reviewed,
    SkipVersion,
    Never,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Decision {
    version: String,
    choice: Choice,
}

fn read_choice(path: &Path) -> Result<Option<Decision>, String> {
    let error = || "Could not read preview offer preferences.".to_string();
    match read_bounded(path, DIAGNOSTICS_LIMIT) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|_| error()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(error()),
    }
}

fn should_offer(path: &Path) -> bool {
    match read_choice(path) {
        Ok(None) => true,
        Ok(Some(saved)) => saved.choice != Choice::Never && saved.version != VERSION,
        Err(_) => false, // A corrupt preference must not accidentally re-enable prompts.
    }
}

fn remember(path: &Path, choice: Choice) -> Result<(), String> {
    static WRITE: Mutex<()> = Mutex::new(());
    let _guard = WRITE
        .lock()
        .map_err(|_| "Could not lock preview offer preferences.")?;
    if read_choice(path)?.is_some_and(|saved| saved.choice == Choice::Never) {
        return Ok(());
    }
    write_record(
        path,
        &Decision {
            version: VERSION.into(),
            choice,
        },
    )
}

fn choice_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(diagnostics_path(app)?.with_file_name("preview-offer.json"))
}

#[tauri::command]
pub(crate) async fn preview_setup_offer(window: WebviewWindow) -> Vec<Addon> {
    if window.label() != "main" || !desktop_user() {
        return vec![];
    }
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(path) = choice_path(window.app_handle()) else {
            return vec![];
        };
        if !should_offer(&path) {
            return vec![];
        }
        live_status()
            .actions
            .into_iter()
            .map(Action::addon)
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub(crate) async fn preview_setup_decide(
    app: tauri::AppHandle,
    choice: Choice,
) -> Result<(), String> {
    if !desktop_user() {
        return Err("Use the desktop account.".into());
    }
    tauri::async_runtime::spawn_blocking(move || remember(&choice_path(&app)?, choice))
        .await
        .map_err(|_| "Could not save preview offer preferences.".to_string())?
}

fn failure(step: FailureStep, reason: FailureReason) -> Diagnostic {
    Diagnostic {
        step,
        reason,
        exit_status: None,
    }
}

fn io_failure(step: FailureStep, error: io::Error) -> Diagnostic {
    let reason = match error.kind() {
        io::ErrorKind::PermissionDenied => FailureReason::PermissionDenied,
        io::ErrorKind::AlreadyExists => FailureReason::ViewerConflict,
        io::ErrorKind::NotFound => FailureReason::DependencyUnavailable,
        _ => FailureReason::OperationFailed,
    };
    failure(step, reason)
}

// Check every existing ancestor before creating anything. Refuse shared writable
// directories and links. Only the requesting user may own the destination.
fn user_directory(path: &Path) -> io::Result<()> {
    // SAFETY: getuid is a read-only, argument-free libc query.
    let uid = unsafe { libc::getuid() };
    if !path.is_absolute()
        || path
            .components()
            .any(|c| c == std::path::Component::ParentDir)
    {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    for dir in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
        let meta = match fs::symlink_metadata(dir) {
            Ok(meta) => meta,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                fs::DirBuilder::new().mode(0o700).create(dir)?;
                fs::symlink_metadata(dir)?
            }
            Err(error) => return Err(error),
        };
        // A root-owned sticky directory such as /tmp is OK above a private directory.
        let sticky_root = meta.uid() == 0 && meta.mode() & 0o1000 != 0;
        if !meta.is_dir()
            || (meta.uid() != uid && (meta.uid() != 0 || dir == path))
            || (meta.mode() & 0o022 != 0 && !(sticky_root && dir != path))
        {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    Ok(())
}

fn place_once(directory: &Path, name: &str, bytes: &[u8]) -> io::Result<()> {
    let mut file = tempfile::NamedTempFile::new_in(directory)?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist_noclobber(directory.join(name))
        .map_err(|e| e.error)?;
    Ok(())
}

fn enable_viewer(data: &Path) -> Result<(), Diagnostic> {
    use FailureReason::*;
    use FailureStep::*;
    let dir = data.join("sushi/viewers");
    for path in [data, &data.join("sushi"), &dir] {
        user_directory(path).map_err(|e| io_failure(EnableViewer, e))?;
    }
    match sushi_viewer(Some(data)) {
        SushiViewer::Matching => return Ok(()),
        SushiViewer::Absent => {}
        _ => return Err(failure(EnableViewer, ViewerConflict)),
    }
    place_once(&dir, SUSHI_VIEWER_NAME, SUSHI_VIEWER).map_err(|e| io_failure(EnableViewer, e))?;
    if sushi_viewer(Some(data)) != SushiViewer::Matching {
        return Err(failure(VerifyPreview, VerificationFailed));
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Request {
    Install { action: Action },
    PackageResult { token: Uuid, result: PackageResult },
}

// GIO only reports dispatch. Do not invent an installer exit code or assume
// success. Accept feedback only for a handoff made by this window.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum PackageResult {
    Cancelled,
    PermissionDenied,
    PackageManagerBusy,
    DependencyUnavailable,
    NetworkUnavailable,
    OperationFailed,
}

impl PackageResult {
    fn outcome(self) -> Outcome {
        let reason = match self {
            Self::Cancelled => return Outcome::Cancelled,
            Self::PermissionDenied => FailureReason::PermissionDenied,
            Self::PackageManagerBusy => FailureReason::PackageManagerBusy,
            Self::DependencyUnavailable => FailureReason::DependencyUnavailable,
            Self::NetworkUnavailable => FailureReason::NetworkUnavailable,
            Self::OperationFailed => FailureReason::OperationFailed,
        };
        Outcome::Failed {
            diagnostic: failure(FailureStep::InstallPackage, reason),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum Outcome {
    Cancelled,
    Verified,
    Handoff { token: Uuid },
    Failed { diagnostic: Diagnostic },
}

impl Outcome {
    fn journal(&self) -> Option<AttemptResult> {
        match self {
            Self::Cancelled => Some(AttemptResult::Cancelled),
            Self::Verified => Some(AttemptResult::VerifiedSuccess),
            Self::Handoff { .. } => None,
            Self::Failed { diagnostic } => Some(AttemptResult::Failed(*diagnostic)),
        }
    }
}

struct Handoff {
    window: String,
    addon: Addon,
    token: Uuid,
}

// Each window can have a separate external prompt for each add-on. Only
// a new dispatch in the same slot supersedes its previous one-use token.
#[derive(Default)]
struct Handoffs(Vec<Handoff>);

impl Handoffs {
    fn discard(&mut self, window: &str, addon: Addon) {
        self.0.retain(|h| h.window != window || h.addon != addon);
    }

    fn remember(&mut self, window: &str, addon: Addon, token: Uuid) {
        self.discard(window, addon);
        self.0.push(Handoff {
            window: window.into(),
            addon,
            token,
        });
    }

    fn take(&mut self, window: &str, token: Uuid) -> Result<Addon, String> {
        let index = self
            .0
            .iter()
            .position(|h| h.window == window && h.token == token)
            .ok_or("Recheck this package handoff.")?;
        Ok(self.0.swap_remove(index).addon)
    }
}

static HANDOFFS: Mutex<Handoffs> = Mutex::new(Handoffs(Vec::new()));

pub(super) static ACTIVE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static DOWNLOAD: Mutex<Option<(String, oneshot::Sender<()>)>> = Mutex::new(None);

pub(super) fn discard_handoff(window: &str, addon: Addon) {
    if let Ok(mut handoffs) = HANDOFFS.lock() {
        handoffs.discard(window, addon);
    }
}

#[tauri::command]
pub(crate) fn preview_setup_cancel(window: WebviewWindow) -> bool {
    cancel_download(window.label())
}

fn cancel_download(window_label: &str) -> bool {
    let Ok(mut slot) = DOWNLOAD.lock() else {
        return false;
    };
    if slot
        .as_ref()
        .is_some_and(|(label, _)| label == window_label)
    {
        return slot
            .take()
            .is_some_and(|(_, cancel)| cancel.send(()).is_ok());
    }
    false
}

async fn cancellable<T>(
    window: &str,
    transfer: impl std::future::Future<Output = Result<T, Diagnostic>>,
) -> Result<Option<T>, Diagnostic> {
    let (send, cancel) = oneshot::channel();
    let busy = || failure(FailureStep::LocatePackage, FailureReason::OperationFailed);
    *DOWNLOAD.lock().map_err(|_| busy())? = Some((window.into(), send));
    let download = tokio::select! {
        biased;
        _ = cancel => None,
        result = transfer => Some(result),
    };
    // Cancel may have won immediately after the transfer completed. Taking
    // the sender under the same lock closes the cancellation window.
    if DOWNLOAD.lock().map_err(|_| busy())?.take().is_none() {
        return Ok(None);
    }
    download.transpose()
}

async fn confirm(
    window: &WebviewWindow,
    action: Action,
    target: Target,
) -> Result<bool, Diagnostic> {
    let (message, button) = match action {
        Action::EnableSushi => (
            "Install the bundled Markdown viewer for this desktop account? This adds markwriterMarkdown.js in your XDG data directory under sushi/viewers. No file associations or system packages will change.".to_owned(),
            "Install viewer",
        ),
        Action::InstallSushi => (
            format!("Open the system package handler for gnome-sushi? Check for amd64 version {} and review system-wide changes there. Return to Preview Setup and recheck before installing the user viewer.", target.sushi_version()),
            "Open package handler",
        ),
        Action::InstallDolphin => (
            format!("Download {} and its verification records from GitHub? MarkWriter will save the verified DEB in your profile and open it in the system handler. Review system-wide installation and dependencies there.", target.dolphin_name()),
            "Download and open",
        ),
    };
    let (send, receive) = oneshot::channel();
    window
        .dialog()
        .message(message)
        .title("Optional preview setup")
        .parent(window)
        .buttons(MessageDialogButtons::OkCancelCustom(
            button.into(),
            "Cancel".into(),
        ))
        .show(move |yes| {
            let _ = send.send(yes);
        });
    receive.await.map_err(|_| {
        failure(
            FailureStep::CheckPrerequisites,
            FailureReason::OperationFailed,
        )
    })
}

async fn probe(action: Action) -> Result<Target, Diagnostic> {
    tauri::async_runtime::spawn_blocking(move || action.validate(&live_status()))
        .await
        .map_err(|_| {
            failure(
                FailureStep::CheckPrerequisites,
                FailureReason::OperationFailed,
            )
        })?
}

async fn install(window: &WebviewWindow, action: Action) -> Result<Outcome, Diagnostic> {
    use FailureReason::*;
    use FailureStep::*;
    let target = probe(action).await?;
    if !confirm(window, action, target).await? {
        return Ok(Outcome::Cancelled);
    }
    match action {
        Action::EnableSushi => tauri::async_runtime::spawn_blocking(move || {
            let data = live_data_dir().ok_or_else(|| failure(EnableViewer, PermissionDenied))?;
            if action.validate(&live_status())? != target {
                return Err(failure(CheckPrerequisites, WrongPackage));
            }
            enable_viewer(&data)?;
            if !live_status().ready_to_test(Addon::Sushi) {
                return Err(failure(VerifyPreview, VerificationFailed));
            }
            Ok(Outcome::Verified)
        })
        .await
        .map_err(|_| failure(EnableViewer, OperationFailed))?,
        Action::InstallSushi | Action::InstallDolphin => {
            let package = if action == Action::InstallDolphin {
                let Some(package) = cancellable(window.label(), dolphin::download(target)).await?
                else {
                    return Ok(Outcome::Cancelled);
                };
                let folder = diagnostics_path(window.app_handle())
                    .map_err(|_| failure(LocatePackage, OperationFailed))?
                    .with_file_name("preview-packages");
                Some(dolphin::stage(folder, package).await?)
            } else {
                None
            };
            if probe(action).await? != target {
                return Err(failure(CheckPrerequisites, WrongPackage));
            }
            dolphin::launch(package).await?;
            Ok(Outcome::Handoff {
                token: Uuid::new_v4(),
            })
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Reply {
    outcome: Outcome,
    storage_unavailable: bool,
}

#[tauri::command]
pub(crate) async fn preview_setup_install(
    window: WebviewWindow,
    request: Request,
) -> Result<Reply, String> {
    let _active = ACTIVE
        .try_lock()
        .map_err(|_| "Preview setup is already active.")?;
    if !desktop_user() {
        return Err("Use the desktop account.".into());
    }
    let handoffs = || HANDOFFS.lock().map_err(|_| "Package status unavailable.");
    let (addon, outcome) = match request {
        Request::Install { action } => {
            let outcome = install(&window, action)
                .await
                .unwrap_or_else(|diagnostic| Outcome::Failed { diagnostic });
            if let Outcome::Handoff { token } = outcome {
                let windows = window.app_handle().webview_windows();
                let mut pending = handoffs()?;
                pending.0.retain(|h| windows.contains_key(&h.window));
                pending.remember(window.label(), action.addon(), token);
            } else if matches!(outcome, Outcome::Verified) {
                discard_handoff(window.label(), action.addon());
            }
            (action.addon(), outcome)
        }
        Request::PackageResult { token, result } => {
            let addon = handoffs()?.take(window.label(), token)?;
            (addon, result.outcome())
        }
    };
    let app = window.app_handle().clone();
    let storage_unavailable = if let Some(attempt) = outcome.journal() {
        tauri::async_runtime::spawn_blocking(move || record_attempt(&app, addon, attempt))
            .await
            .map_or(true, |result| result.is_err())
    } else {
        false
    };
    Ok(Reply {
        outcome,
        storage_unavailable,
    })
}
