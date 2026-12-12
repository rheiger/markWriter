//! Linux companion detection and a local, structured setup failure journal.
#![cfg_attr(all(test, not(target_os = "linux")), allow(dead_code))]
use crate::document_disk::regular_file;
use serde::{Deserialize, Serialize};
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::{self, Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Emitter;

pub(crate) mod installer;

const DIAGNOSTICS_LIMIT: usize = 1024;
const OS_RELEASE_LIMIT: usize = 16 * 1024;
const DPKG_STATUS_LIMIT: usize = 32 * 1024 * 1024;
const DOLPHIN_CONFIG_LIMIT: usize = 256 * 1024;
const SUSHI_VIEWER: &[u8] =
    include_bytes!("../../native/linux-preview/sushi-46/markwriterMarkdown.js");
const SUSHI_VIEWER_NAME: &str = "markwriterMarkdown.js";
const DOLPHIN_PACKAGE: &str = "markwriter-dolphin-preview";
const DOLPHIN_PLUGIN: &str = "markwriterthumbnail";

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Addon {
    Sushi,
    Dolphin,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum FailureStep {
    CheckPrerequisites,
    LocatePackage,
    VerifyPackage,
    InstallPackage,
    EnableViewer,
    VerifyPreview,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum FailureReason {
    WrongPackage,
    DependencyUnavailable,
    VerificationFailed,
    NetworkUnavailable,
    PackageManagerBusy,
    PermissionDenied,
    ViewerConflict,
    UnsupportedSystem,
    OperationFailed,
}

// Keep these fields closed to paths, usernames, document content and subprocess output.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Diagnostic {
    pub step: FailureStep,
    pub reason: FailureReason,
    pub exit_status: Option<u8>,
}

pub(crate) enum AttemptResult {
    Failed(Diagnostic),
    Cancelled,
    VerifiedSuccess,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RetainedFailure {
    id: uuid::Uuid,
    diagnostic: Diagnostic,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Failures {
    sushi: Option<RetainedFailure>,
    dolphin: Option<RetainedFailure>,
}

impl Failures {
    fn for_addon(&mut self, addon: Addon) -> &mut Option<RetainedFailure> {
        match addon {
            Addon::Sushi => &mut self.sushi,
            Addon::Dolphin => &mut self.dolphin,
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct StoredFailures {
    version: u8,
    failures: Failures,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Diagnostics {
    failures: Failures,
    storage_unavailable: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Target {
    Debian13,
    Ubuntu2604,
}

impl Target {
    fn sushi_version(self) -> &'static str {
        // Keep in sync with the exact installed package match in sushi-46/install.sh.
        match self {
            Self::Debian13 => "46.0-2",
            Self::Ubuntu2604 => "50.0-0ubuntu0.1",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum FileManager {
    Nautilus,
    Dolphin,
    Thunar,
    Nemo,
    Caja,
    Pcmanfm,
    PcmanfmQt,
    CosmicFiles,
}

const MANAGERS: [(FileManager, &str); 8] = [
    (FileManager::Nautilus, "nautilus"),
    (FileManager::Dolphin, "dolphin"),
    (FileManager::Thunar, "thunar"),
    (FileManager::Nemo, "nemo"),
    (FileManager::Caja, "caja"),
    (FileManager::Pcmanfm, "pcmanfm"),
    (FileManager::PcmanfmQt, "pcmanfm-qt"),
    (FileManager::CosmicFiles, "cosmic-files"),
];

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum PackageStatus {
    Unknown,
    Missing,
    Installed,
    Incompatible,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum SushiViewer {
    Unknown,
    Absent,
    Matching,
    Conflict,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum DolphinPreference {
    Unknown,
    Listed,
    NotListed,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SetupStatus {
    distribution: Option<&'static str>,
    distribution_version: Option<String>,
    architecture: &'static str,
    desktop: Vec<&'static str>,
    file_managers: Vec<FileManager>,
    target: Option<Target>,
    sushi_required_version: Option<&'static str>,
    sushi_package: PackageStatus,
    sushi_viewer: SushiViewer,
    dolphin_package: PackageStatus,
    dolphin_preference: DolphinPreference,
    actions: Vec<installer::Action>,
}

impl SetupStatus {
    fn ready_to_test(&self, addon: Addon) -> bool {
        self.target.is_some()
            && match addon {
                Addon::Sushi => {
                    self.file_managers.contains(&FileManager::Nautilus)
                        && self.sushi_package == PackageStatus::Installed
                        && self.sushi_viewer == SushiViewer::Matching
                }
                Addon::Dolphin => {
                    self.file_managers.contains(&FileManager::Dolphin)
                        && self.dolphin_package == PackageStatus::Installed
                }
            }
    }
}

fn read_bounded(path: &Path, limit: usize) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    regular_file(path)?
        .take((limit + 1) as u64)
        .read_to_end(&mut bytes)?;
    if bytes.len() > limit {
        return Err(io::Error::other(
            "Input exceeds the preview setup read limit",
        ));
    }
    Ok(bytes)
}

fn read_text(path: &Path, limit: usize) -> io::Result<String> {
    String::from_utf8(read_bounded(path, limit)?).map_err(io::Error::other)
}

fn os_release(etc: &Path, vendor: &Path) -> Option<String> {
    // /etc/os-release is commonly a symlink. Use the system fallback only when absent.
    let resolved = fs::canonicalize(etc).or_else(|error| match error.kind() {
        io::ErrorKind::NotFound => fs::canonicalize(vendor),
        _ => Err(error),
    });
    read_text(&resolved.ok()?, OS_RELEASE_LIMIT).ok()
}

fn os_field<'a>(source: &'a str, key: &str) -> Option<&'a str> {
    source.lines().rev().find_map(|line| {
        let (name, value) = line.split_once('=')?;
        (name == key).then(|| {
            let value = value.trim();
            value
                .strip_prefix('"')
                .and_then(|value| value.strip_suffix('"'))
                .or_else(|| {
                    value
                        .strip_prefix('\'')
                        .and_then(|value| value.strip_suffix('\''))
                })
                .unwrap_or(value)
        })
    })
}

fn distribution_name(id: Option<&str>) -> Option<&'static str> {
    Some(match id? {
        "almalinux" => "AlmaLinux",
        "arch" => "Arch Linux",
        "centos" => "CentOS",
        "debian" => "Debian",
        "elementary" => "elementary OS",
        "fedora" => "Fedora",
        "linuxmint" => "Linux Mint",
        "manjaro" => "Manjaro",
        "nixos" => "NixOS",
        "opensuse-leap" => "openSUSE Leap",
        "opensuse-tumbleweed" => "openSUSE Tumbleweed",
        "pop" => "Pop!_OS",
        "rhel" => "Red Hat Enterprise Linux",
        "rocky" => "Rocky Linux",
        "ubuntu" => "Ubuntu",
        _ => "Other Linux distribution",
    })
}

fn distribution_version(version: Option<&str>) -> Option<String> {
    let version = version?;
    (version.len() <= 20
        && version
            .split('.')
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit())))
    .then(|| version.to_owned())
}

fn desktop_names(current_desktop: Option<&OsStr>) -> Vec<&'static str> {
    let mut detected = Vec::new();
    for name in current_desktop
        .and_then(OsStr::to_str)
        .unwrap_or_default()
        .split(':')
        .take(16)
    {
        let name = match name.to_ascii_lowercase().as_str() {
            "budgie" => "Budgie",
            "cinnamon" | "x-cinnamon" => "Cinnamon",
            "cosmic" => "COSMIC",
            "gnome" | "gnome-classic" | "gnome-flashback" => "GNOME",
            "kde" | "plasma" => "KDE Plasma",
            "lxde" => "LXDE",
            "lxqt" => "LXQt",
            "mate" => "MATE",
            "pantheon" => "Pantheon",
            "sway" => "Sway",
            "xfce" => "Xfce",
            _ => continue,
        };
        if !detected.contains(&name) {
            detected.push(name);
        }
    }
    detected
}

fn file_managers(path: Option<&OsStr>, system_dirs: &[&Path]) -> Vec<FileManager> {
    let directories = system_dirs
        .iter()
        .map(|directory| directory.to_path_buf())
        .chain(path.into_iter().flat_map(std::env::split_paths).take(128))
        .filter(|directory| directory.is_absolute())
        .collect::<Vec<_>>();
    MANAGERS
        .into_iter()
        .filter_map(|(manager, executable)| {
            directories
                .iter()
                .any(|dir| {
                    fs::metadata(dir.join(executable)).is_ok_and(|metadata| {
                        metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
                    })
                })
                .then_some(manager)
        })
        .collect()
}

struct DebPackage<'a> {
    name: &'a str,
    architecture: &'a str,
    version: &'a str,
}

fn installed_packages(database: &str) -> impl Iterator<Item = DebPackage<'_>> {
    database.split("\n\n").filter_map(|record| {
        let (mut name, mut architecture, mut version, mut installed) = (None, None, None, false);
        for line in record.lines() {
            if let Some(value) = line.strip_prefix("Package: ") {
                name = Some(value);
            } else if let Some(value) = line.strip_prefix("Architecture: ") {
                architecture = Some(value);
            } else if let Some(value) = line.strip_prefix("Version: ") {
                version = Some(value);
            } else if let Some(value) = line.strip_prefix("Status: ") {
                installed = matches!(value, "hold ok installed" | "install ok installed");
            }
        }
        installed.then_some(())?;
        Some(DebPackage {
            name: name?,
            architecture: architecture?,
            version: version?,
        })
    })
}

fn package_statuses(
    database: Option<&str>,
    target: Option<Target>,
) -> (PackageStatus, PackageStatus) {
    let (Some(database), Some(target)) = (database, target) else {
        return (PackageStatus::Unknown, PackageStatus::Unknown);
    };
    let (mut native_dpkg, mut sushi, mut dolphin) =
        (false, PackageStatus::Missing, PackageStatus::Missing);
    for package in installed_packages(database) {
        match package.name {
            "dpkg" if package.architecture == "amd64" => native_dpkg = true,
            "gnome-sushi" if sushi != PackageStatus::Installed => {
                sushi = if package.architecture == "amd64"
                    && package.version == target.sushi_version()
                {
                    PackageStatus::Installed
                } else {
                    PackageStatus::Incompatible
                };
            }
            DOLPHIN_PACKAGE
                if package.architecture == "amd64"
                    && package.version == env!("CARGO_PKG_VERSION") =>
            {
                dolphin = PackageStatus::Installed
            }
            DOLPHIN_PACKAGE if dolphin != PackageStatus::Installed => {
                dolphin = PackageStatus::Incompatible
            }
            _ => {}
        }
    }
    if native_dpkg {
        (sushi, dolphin)
    } else {
        (PackageStatus::Unknown, PackageStatus::Unknown)
    }
}

fn sushi_viewer(data: Option<&Path>) -> SushiViewer {
    let Some(data) = data else {
        return SushiViewer::Unknown;
    };
    let sushi = data.join("sushi");
    let viewers = sushi.join("viewers");
    for dir in [&sushi, &viewers] {
        match fs::symlink_metadata(dir) {
            Ok(meta) if meta.is_dir() => {}
            Ok(_) => return SushiViewer::Conflict,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return SushiViewer::Absent,
            Err(_) => return SushiViewer::Unknown,
        }
    }
    let Ok(entries) = fs::read_dir(&viewers) else {
        return SushiViewer::Unknown;
    };
    // Only one entry can be our viewer. A second entry means a possible collision.
    for entry in entries {
        match entry {
            Ok(entry) if entry.file_name() == SUSHI_VIEWER_NAME => {}
            Ok(_) => return SushiViewer::Conflict,
            Err(_) => return SushiViewer::Unknown,
        }
    }
    let viewer = viewers.join(SUSHI_VIEWER_NAME);
    match read_bounded(&viewer, SUSHI_VIEWER.len()) {
        Ok(contents) if contents == SUSHI_VIEWER => SushiViewer::Matching,
        Err(error) if error.kind() == io::ErrorKind::NotFound => SushiViewer::Absent,
        _ => SushiViewer::Conflict,
    }
}

fn dolphin_preference(config: Option<&Path>) -> DolphinPreference {
    let Some(config) = config else {
        return DolphinPreference::Unknown;
    };
    let content = match read_text(&config.join("dolphinrc"), DOLPHIN_CONFIG_LIMIT) {
        Ok(content) => content,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return DolphinPreference::NotListed
        }
        Err(_) => return DolphinPreference::Unknown,
    };
    let mut preview_settings = false;
    let mut listed = false;
    for line in content.lines().map(str::trim) {
        if line.starts_with('[') {
            preview_settings = line == "[PreviewSettings]";
        } else if preview_settings {
            if let Some(plugins) = line.strip_prefix("Plugins=") {
                listed = plugins
                    .split(',')
                    .any(|plugin| plugin.trim() == DOLPHIN_PLUGIN);
            }
        }
    }
    if listed {
        DolphinPreference::Listed
    } else {
        DolphinPreference::NotListed
    }
}

fn xdg_dir(value: Option<OsString>, home: Option<&Path>, default: &str) -> Option<PathBuf> {
    match value.filter(|value| !value.is_empty()) {
        Some(value) => Some(PathBuf::from(value)).filter(|path| path.is_absolute()),
        None => home.map(|home| home.join(default)),
    }
}

struct SystemProbe<'a> {
    os_release: Option<&'a str>,
    architecture: &'static str,
    current_desktop: Option<&'a OsStr>,
    executable_path: Option<&'a OsStr>,
    system_dirs: &'a [&'a Path],
    dpkg_status: &'a Path,
    xdg_data: Option<&'a Path>,
    xdg_config: Option<&'a Path>,
}

fn detect(system: &SystemProbe<'_>) -> SetupStatus {
    let os = system.os_release.unwrap_or_default();
    let id = os_field(os, "ID");
    let version = os_field(os, "VERSION_ID");
    let target = match (id, version, system.architecture) {
        (Some("debian"), Some("13"), "x86_64") => Some(Target::Debian13),
        (Some("ubuntu"), Some("26.04"), "x86_64") => Some(Target::Ubuntu2604),
        _ => None,
    };
    let database = target.and_then(|_| read_text(system.dpkg_status, DPKG_STATUS_LIMIT).ok());
    let (sushi_package, dolphin_package) = package_statuses(database.as_deref(), target);
    let mut status = SetupStatus {
        distribution: distribution_name(id),
        distribution_version: distribution_version(version),
        architecture: system.architecture,
        desktop: desktop_names(system.current_desktop),
        file_managers: file_managers(system.executable_path, system.system_dirs),
        target,
        sushi_required_version: target.map(Target::sushi_version),
        sushi_package,
        sushi_viewer: sushi_viewer(system.xdg_data),
        dolphin_package,
        dolphin_preference: dolphin_preference(system.xdg_config),
        actions: Vec::new(),
    };
    if installer::desktop_user() {
        status.actions = installer::available_actions(&status);
    }
    status
}

fn live_data_dir() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute());
    xdg_dir(
        std::env::var_os("XDG_DATA_HOME"),
        home.as_deref(),
        ".local/share",
    )
}

fn live_status() -> SetupStatus {
    let os = os_release(
        Path::new("/etc/os-release"),
        Path::new("/usr/lib/os-release"),
    );
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute());
    let data = live_data_dir();
    let config = xdg_dir(
        std::env::var_os("XDG_CONFIG_HOME"),
        home.as_deref(),
        ".config",
    )
    .or_else(|| home.as_ref().map(|home| home.join(".config")));
    detect(&SystemProbe {
        os_release: os.as_deref(),
        architecture: std::env::consts::ARCH,
        current_desktop: std::env::var_os("XDG_CURRENT_DESKTOP").as_deref(),
        executable_path: std::env::var_os("PATH").as_deref(),
        system_dirs: &[Path::new("/usr/bin"), Path::new("/usr/local/bin")],
        dpkg_status: Path::new("/var/lib/dpkg/status"),
        xdg_data: data.as_deref(),
        xdg_config: config.as_deref(),
    })
}

fn read_failures(path: &Path) -> Result<Failures, String> {
    let invalid = || "Saved preview setup diagnostic could not be read.".to_owned();
    match read_bounded(path, DIAGNOSTICS_LIMIT) {
        Ok(bytes) => {
            let stored: StoredFailures = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
            if stored.version != 1 {
                return Err(invalid());
            }
            Ok(stored.failures)
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Failures::default()),
        Err(_) => Err(invalid()),
    }
}

fn write_record(path: &Path, record: &impl Serialize) -> Result<(), String> {
    let write = || -> Result<(), Box<dyn std::error::Error>> {
        let parent = path.parent().ok_or("Missing configuration directory")?;
        let bytes = serde_json::to_vec(record)?;
        if bytes.len() > DIAGNOSTICS_LIMIT {
            return Err("Diagnostic record exceeds limit".into());
        }
        fs::create_dir_all(parent)?;
        let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
        temporary
            .as_file()
            .set_permissions(fs::Permissions::from_mode(0o600))?;
        temporary.write_all(&bytes)?;
        temporary.as_file().sync_all()?;
        temporary.persist(path)?;
        Ok(())
    };
    write().map_err(|_| "Could not save preview setup diagnostic.".into())
}

static FAILURE_WRITE: Mutex<()> = Mutex::new(());

fn update_failure(
    path: &Path,
    addon: Addon,
    result: AttemptResult,
    expected: Option<uuid::Uuid>,
) -> Result<bool, String> {
    if matches!(result, AttemptResult::Cancelled) {
        return Ok(false);
    }
    let _guard = FAILURE_WRITE
        .lock()
        .map_err(|_| "Could not lock preview setup diagnostics.")?;
    let mut failures = read_failures(path)?;
    let slot = failures.for_addon(addon);
    if let Some(expected) = expected {
        if slot.map(|failure| failure.id) != Some(expected) {
            return Err(
                "The preview setup diagnostic changed. Recheck setup and try again.".into(),
            );
        }
    }
    *slot = match result {
        AttemptResult::Failed(diagnostic) => Some(RetainedFailure {
            id: uuid::Uuid::new_v4(),
            diagnostic,
        }),
        AttemptResult::VerifiedSuccess if slot.is_none() => return Ok(false),
        AttemptResult::VerifiedSuccess => None,
        AttemptResult::Cancelled => unreachable!(),
    };
    write_record(
        path,
        &StoredFailures {
            version: 1,
            failures,
        },
    )?;
    Ok(true)
}

fn diagnostics_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    crate::storage_file(app, "preferences")
        .map(|path| path.with_file_name("preview-setup.json"))
        .map_err(|_| "Preview setup diagnostics storage is unavailable.".into())
}

fn persist_attempt(
    app: &tauri::AppHandle,
    addon: Addon,
    result: AttemptResult,
    expected: Option<uuid::Uuid>,
) -> Result<(), String> {
    if update_failure(&diagnostics_path(app)?, addon, result, expected)? {
        let _ = app.emit("preview-setup-changed", ());
    }
    Ok(())
}

// Native workflow entry point. Call VerifiedSuccess only after verifying the requested add-on.
pub(crate) fn record_attempt(
    app: &tauri::AppHandle,
    addon: Addon,
    result: AttemptResult,
) -> Result<(), String> {
    persist_attempt(app, addon, result, None)
}

#[tauri::command]
pub(crate) async fn preview_setup_status() -> Result<SetupStatus, String> {
    tauri::async_runtime::spawn_blocking(live_status)
        .await
        .map_err(|_| "Could not check this system for preview setup.".into())
}

#[tauri::command]
pub(crate) async fn preview_setup_diagnostics(app: tauri::AppHandle) -> Diagnostics {
    let path = diagnostics_path(&app);
    let result =
        tauri::async_runtime::spawn_blocking(move || path.and_then(|path| read_failures(&path)))
            .await;
    match result {
        Ok(Ok(failures)) => Diagnostics {
            failures,
            storage_unavailable: false,
        },
        _ => Diagnostics {
            failures: Failures::default(),
            storage_unavailable: true,
        },
    }
}

#[tauri::command]
pub(crate) async fn preview_setup_confirm_test(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    addon: Addon,
    failure_id: uuid::Uuid,
) -> Result<(), String> {
    let _active = installer::ACTIVE
        .try_lock()
        .map_err(|_| "Preview setup is already active.")?;
    tauri::async_runtime::spawn_blocking(move || {
        if !live_status().ready_to_test(addon) {
            return Err("The matching preview add-on could not be verified on this system.".into());
        }
        persist_attempt(
            &app,
            addon,
            AttemptResult::VerifiedSuccess,
            Some(failure_id),
        )?;
        installer::discard_handoff(window.label(), addon);
        Ok(())
    })
    .await
    .map_err(|_| "Could not verify preview setup.".to_owned())?
}

#[cfg(test)]
mod tests;
