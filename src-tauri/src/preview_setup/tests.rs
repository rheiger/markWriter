use super::*;
use std::os::unix::fs::symlink;

const DEBIAN: &str = "ID=debian\nVERSION_ID=\"13\"\n";
const UBUNTU: &str = "ID=ubuntu\nVERSION_ID=\"26.04\"\n";

#[test]
fn binds_native_commands_to_the_tauri_handler() {
    let _handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
        crate::preview_setup::preview_setup_status,
        crate::preview_setup::preview_setup_diagnostics,
        crate::preview_setup::preview_setup_confirm_test,
        crate::preview_setup::installer::preview_setup_offer,
        crate::preview_setup::installer::preview_setup_decide,
        crate::preview_setup::installer::preview_setup_install,
        crate::preview_setup::installer::preview_setup_cancel,
    ];
}

fn package(name: &str, architecture: &str, version: &str) -> String {
    format!(
        "Package: {name}\nStatus: hold ok installed\nArchitecture: {architecture}\nVersion: {version}\n\n"
    )
}

struct System {
    sandbox: tempfile::TempDir,
    bin: PathBuf,
    database: PathBuf,
    config: PathBuf,
    data: PathBuf,
}

impl System {
    fn new() -> Self {
        let sandbox = tempfile::tempdir().unwrap();
        let bin = sandbox.path().join("bin");
        let database = sandbox.path().join("dpkg-status");
        let config = sandbox.path().join("xdg-config");
        let data = sandbox.path().join("xdg-data");
        fs::create_dir(&bin).unwrap();
        fs::create_dir(&config).unwrap();
        fs::create_dir(&data).unwrap();
        Self {
            sandbox,
            bin,
            database,
            config,
            data,
        }
    }

    fn install_manager(&self, manager: &str) {
        let executable = self.bin.join(manager);
        fs::write(&executable, "this file must never be executed").unwrap();
        fs::set_permissions(executable, fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn install_packages(&self, packages: &str) {
        let dpkg = package("dpkg", "amd64", "1.22.0");
        fs::write(&self.database, dpkg + packages).unwrap();
    }

    fn probe(
        &self,
        distro: Option<&str>,
        arch: &'static str,
        desktop: Option<&str>,
    ) -> SetupStatus {
        detect(&SystemProbe {
            os_release: distro,
            architecture: arch,
            current_desktop: desktop.map(OsStr::new),
            executable_path: Some(self.bin.as_os_str()),
            system_dirs: &[],
            dpkg_status: &self.database,
            xdg_data: Some(&self.data),
            xdg_config: Some(&self.config),
        })
    }
}

#[test]
fn discovers_both_managers_in_gnome_and_neither_in_kde() {
    let system = System::new();
    let status = system.probe(Some(DEBIAN), "x86_64", Some("KDE"));
    assert_eq!(status.desktop, ["KDE Plasma"]);
    assert!(status.file_managers.is_empty());
    assert_eq!(status.target, Some(Target::Debian13));
    assert_eq!(status.sushi_package, PackageStatus::Unknown);
    fs::write(system.bin.join("nautilus"), "non-executable").unwrap();
    fs::create_dir(system.bin.join("dolphin")).unwrap();
    assert!(system
        .probe(Some(DEBIAN), "x86_64", None)
        .file_managers
        .is_empty());
    fs::remove_dir(system.bin.join("dolphin")).unwrap();
    system.install_manager("dolphin");
    let status = system.probe(Some(DEBIAN), "x86_64", Some("KDE"));
    assert_eq!(status.file_managers, [FileManager::Dolphin]);
    system.install_manager("nautilus");
    system.install_manager("thunar");
    let status = system.probe(Some(DEBIAN), "x86_64", Some("ubuntu:GNOME:GNOME-Classic"));
    assert_eq!(status.desktop, ["GNOME"]);
    assert_eq!(
        status.file_managers,
        [
            FileManager::Nautilus,
            FileManager::Dolphin,
            FileManager::Thunar
        ]
    );

    let just_files = System::new();
    just_files.install_manager("nautilus");
    let status = just_files.probe(Some(DEBIAN), "x86_64", Some("GNOME"));
    assert_eq!(status.file_managers, [FileManager::Nautilus]);
}

#[test]
fn qualifies_only_exact_distribution_architecture_and_sushi_build() {
    let system = System::new();
    system.install_packages(
        &[
            package("gnome-sushi", "amd64", "46.0-2"),
            package(DOLPHIN_PACKAGE, "amd64", env!("CARGO_PKG_VERSION")),
        ]
        .concat(),
    );
    let status = system.probe(Some(DEBIAN), "x86_64", None);
    assert_eq!(status.sushi_package, PackageStatus::Installed);
    assert_eq!(status.sushi_required_version, Some("46.0-2"));
    assert_eq!(status.dolphin_package, PackageStatus::Installed);
    assert_eq!(status.distribution, Some("Debian"));
    assert_eq!(status.distribution_version.as_deref(), Some("13"));
    assert_eq!(status.sushi_viewer, SushiViewer::Absent);
    assert!(!status.ready_to_test(Addon::Sushi));
    assert!(!status.ready_to_test(Addon::Dolphin));

    let ubuntu = system.probe(Some(UBUNTU), "x86_64", None);
    assert_eq!(ubuntu.target, Some(Target::Ubuntu2604));
    assert_eq!(ubuntu.sushi_required_version, Some("50.0-0ubuntu0.1"));
    assert_eq!(ubuntu.sushi_package, PackageStatus::Incompatible);
    system.install_packages(&package("gnome-sushi", "amd64", "50.0-0ubuntu0.1"));
    assert_eq!(
        system.probe(Some(UBUNTU), "x86_64", None).sushi_package,
        PackageStatus::Installed
    );
    system.install_packages(&package("gnome-sushi", "amd64", "46.0-2+deb13u1"));
    assert_eq!(
        system.probe(Some(DEBIAN), "x86_64", None).sushi_package,
        PackageStatus::Incompatible
    );
    system.install_packages(&package("gnome-sushi", "arm64", "46.0-2"));
    assert_eq!(
        system.probe(Some(DEBIAN), "x86_64", None).sushi_package,
        PackageStatus::Incompatible
    );
    let removed = package("gnome-sushi", "amd64", "46.0-2")
        .replace("hold ok installed", "deinstall ok config-files");
    system.install_packages(&removed);
    assert_eq!(
        system.probe(Some(DEBIAN), "x86_64", None).sushi_package,
        PackageStatus::Missing
    );

    system.install_manager("dolphin");
    for (distro, arch) in [
        (Some(DEBIAN), "aarch64"),
        (Some("ID=debian\nVERSION_ID=14"), "x86_64"),
        (Some("ID=rhel\nVERSION_ID=10"), "x86_64"),
        (
            Some("ID=linuxmint\nID_LIKE=ubuntu\nVERSION_ID=26.04"),
            "x86_64",
        ),
        (None, "x86_64"),
    ] {
        let status = system.probe(distro, arch, Some("Private account path"));
        assert_eq!(status.target, None);
        assert!(status.desktop.is_empty());
        assert_eq!(status.file_managers, [FileManager::Dolphin]);
    }
}

#[test]
fn reads_system_release_without_evaluation_and_does_not_echo_arbitrary_values() {
    let system = System::new();
    let vendor = system.sandbox.path().join("vendor-release");
    let etc = system.sandbox.path().join("etc-release");
    fs::write(&vendor, DEBIAN).unwrap();
    assert_eq!(os_release(&etc, &vendor).as_deref(), Some(DEBIAN));
    symlink(&vendor, &etc).unwrap();
    assert_eq!(os_release(&etc, &vendor).as_deref(), Some(DEBIAN));
    let source = "ID=$(touch /private/account/path)\nVERSION_ID='13 /private/account/token'\nPRETTY_NAME=Private Document";
    fs::write(&vendor, source).unwrap();
    let status = system.probe(os_release(&etc, &vendor).as_deref(), "x86_64", None);
    let json = serde_json::to_string(&status).unwrap();
    assert!(!json.contains("private") && !json.contains("Private"));
    assert_eq!(status.distribution, Some("Other Linux distribution"));
    assert_eq!(status.distribution_version, None);
}

#[test]
fn existing_xdg_files_are_observed_without_replacing_changed_or_competing_viewers() {
    let system = System::new();
    system.install_manager("nautilus");
    system.install_manager("dolphin");
    system.install_packages(
        &[
            package("gnome-sushi", "amd64", "46.0-2"),
            package(DOLPHIN_PACKAGE, "amd64", env!("CARGO_PKG_VERSION")),
        ]
        .concat(),
    );
    let viewers = system.data.join("sushi/viewers");
    fs::create_dir_all(&viewers).unwrap();
    let viewer = viewers.join(SUSHI_VIEWER_NAME);
    fs::write(&viewer, SUSHI_VIEWER).unwrap();
    fs::write(system.config.join("dolphinrc"), "[Other]\nPlugins=imagethumbnail\n[PreviewSettings]\nPlugins=imagethumbnail,markwriterthumbnail\n").unwrap();
    let status = system.probe(Some(DEBIAN), "x86_64", Some("GNOME"));
    assert_eq!(status.sushi_viewer, SushiViewer::Matching);
    assert_eq!(status.dolphin_preference, DolphinPreference::Listed);
    assert!(status.ready_to_test(Addon::Sushi));
    assert!(status.ready_to_test(Addon::Dolphin));

    let other = viewers.join("existing-viewer.js");
    fs::write(&other, "user viewer").unwrap();
    let status = system.probe(Some(DEBIAN), "x86_64", Some("GNOME"));
    assert_eq!(status.sushi_viewer, SushiViewer::Conflict);
    assert!(!status.ready_to_test(Addon::Sushi));
    assert_eq!(fs::read_to_string(other).unwrap(), "user viewer");
    assert_eq!(fs::read(&viewer).unwrap(), SUSHI_VIEWER);
    fs::remove_file(viewers.join("existing-viewer.js")).unwrap();
    fs::write(&viewer, "modified MarkWriter viewer").unwrap();
    assert_eq!(sushi_viewer(Some(&system.data)), SushiViewer::Conflict);
    assert_eq!(
        fs::read_to_string(&viewer).unwrap(),
        "modified MarkWriter viewer"
    );
    fs::remove_file(&viewer).unwrap();
    symlink(&system.database, &viewer).unwrap();
    assert_eq!(sushi_viewer(Some(&system.data)), SushiViewer::Conflict);
    assert!(fs::symlink_metadata(&viewer).unwrap().is_symlink());
}

#[test]
fn resolves_xdg_directory_defaults_and_refuses_relative_sushi_path() {
    let home = Path::new("/synthetic-home");
    assert_eq!(
        xdg_dir(None, Some(home), ".local/share"),
        Some(home.join(".local/share"))
    );
    assert_eq!(
        xdg_dir(Some(OsString::new()), Some(home), ".config"),
        Some(home.join(".config"))
    );
    assert_eq!(
        xdg_dir(Some(OsString::from("relative")), Some(home), ".config"),
        None
    );
    assert_eq!(
        xdg_dir(
            Some(OsString::from("/custom/config")),
            Some(home),
            ".config"
        ),
        Some(PathBuf::from("/custom/config"))
    );
}

const FAILURE: Diagnostic = Diagnostic {
    step: FailureStep::EnableViewer,
    reason: FailureReason::ViewerConflict,
    exit_status: Some(1),
};

#[test]
fn failures_survive_new_reads_until_the_matching_addon_passes() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("preview-setup.json");
    assert!(!update_failure(&path, Addon::Sushi, AttemptResult::Cancelled, None).unwrap());
    assert!(!path.exists());
    assert!(update_failure(&path, Addon::Sushi, AttemptResult::Failed(FAILURE), None).unwrap());
    let failure = read_failures(&path).unwrap().sushi.unwrap();
    assert_eq!(failure.diagnostic, FAILURE);
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert!(!update_failure(&path, Addon::Sushi, AttemptResult::Cancelled, None).unwrap());
    assert_eq!(read_failures(&path).unwrap().sushi, Some(failure));

    assert!(update_failure(&path, Addon::Dolphin, AttemptResult::Failed(FAILURE), None).unwrap());
    assert!(update_failure(&path, Addon::Sushi, AttemptResult::Failed(FAILURE), None).unwrap());
    assert!(update_failure(
        &path,
        Addon::Sushi,
        AttemptResult::VerifiedSuccess,
        Some(failure.id)
    )
    .is_err());
    let replacement = read_failures(&path).unwrap().sushi.unwrap();
    assert_ne!(replacement.id, failure.id);
    assert_eq!(replacement.diagnostic, FAILURE);
    assert!(update_failure(
        &path,
        Addon::Sushi,
        AttemptResult::VerifiedSuccess,
        Some(replacement.id)
    )
    .unwrap());
    let after = read_failures(&path).unwrap();
    assert_eq!(after.sushi, None);
    assert!(after.dolphin.is_some());
    assert!(update_failure(&path, Addon::Dolphin, AttemptResult::VerifiedSuccess, None).unwrap());
    assert_eq!(read_failures(&path).unwrap().dolphin, None);
}

#[test]
fn invalid_or_over_budget_records_never_return_or_overwrite_arbitrary_values() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("preview-setup.json");
    let private = b"private document content and /home/synthetic-user/API-secret";
    let over_budget = vec![b'x'; DIAGNOSTICS_LIMIT + 1];
    for invalid in [private.as_slice(), over_budget.as_slice()] {
        fs::write(&path, invalid).unwrap();
        let error = read_failures(&path).err().unwrap();
        assert_eq!(error, "Saved preview setup diagnostic could not be read.");
        assert!(
            update_failure(&path, Addon::Dolphin, AttemptResult::Failed(FAILURE), None).is_err()
        );
        assert_eq!(fs::read(&path).unwrap(), invalid);
    }
    let arbitrary_reason = br#"{"version":1,"failures":{"sushi":{"id":"00000000-0000-0000-0000-000000000000","diagnostic":{"step":"enableViewer","reason":"/home/synthetic-user/secret","exitStatus":1}},"dolphin":null}}"#;
    fs::write(&path, arbitrary_reason).unwrap();
    assert_eq!(
        read_failures(&path).err().unwrap(),
        "Saved preview setup diagnostic could not be read."
    );
}

#[test]
fn offers_are_per_manager_and_revalidated_against_installed_packages_and_existing_viewers() {
    use installer::{available_actions, Action::*};
    let system = System::new();
    let actions = || available_actions(&system.probe(Some(DEBIAN), "x86_64", Some("GNOME")));
    system.install_packages("");
    assert!(actions().is_empty());
    system.install_manager("dolphin");
    assert_eq!(actions(), [InstallDolphin]);
    system.install_manager("nautilus");
    assert_eq!(actions(), [InstallSushi, InstallDolphin]);
    system.install_packages(&package("gnome-sushi", "amd64", "46.0-2"));
    assert_eq!(actions(), [EnableSushi, InstallDolphin]);
    let viewer = system.data.join("sushi/viewers").join(SUSHI_VIEWER_NAME);
    fs::create_dir_all(viewer.parent().unwrap()).unwrap();
    fs::write(&viewer, SUSHI_VIEWER).unwrap();
    assert_eq!(actions(), [InstallDolphin]);
    fs::write(&viewer, "changed").unwrap();
    assert_eq!(actions(), [InstallDolphin]);
    assert_eq!(
        EnableSushi
            .validate(&system.probe(Some(DEBIAN), "x86_64", None))
            .unwrap_err()
            .reason,
        FailureReason::ViewerConflict
    );
    fs::remove_file(viewer).unwrap();
    system.install_packages(
        &(package("gnome-sushi", "amd64", "46.0-3") + &package(DOLPHIN_PACKAGE, "amd64", "0.1.0")),
    );
    assert!(actions().is_empty());
    assert_eq!(
        EnableSushi
            .validate(&system.probe(Some(DEBIAN), "x86_64", None))
            .unwrap_err()
            .reason,
        FailureReason::WrongPackage
    );
    system.install_packages("");
    assert_eq!(
        EnableSushi
            .validate(&system.probe(Some(DEBIAN), "x86_64", None))
            .unwrap_err()
            .reason,
        FailureReason::DependencyUnavailable
    );
    assert_eq!(
        InstallDolphin
            .validate(&system.probe(Some(DEBIAN), "aarch64", None))
            .unwrap_err()
            .reason,
        FailureReason::UnsupportedSystem
    );
    fs::remove_file(&system.database).unwrap();
    assert!(actions().is_empty());
}
