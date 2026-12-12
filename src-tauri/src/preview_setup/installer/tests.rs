use super::*;
use std::os::unix::fs::symlink;

#[test]
fn choices_are_private_per_profile_and_survive_restart_and_upgrade() {
    let root = tempfile::tempdir().unwrap();
    let first = root.path().join("one/preview-offer.json");
    let second = root.path().join("two/preview-offer.json");
    assert!(should_offer(&first));
    for choice in [Choice::SkipVersion, Choice::Reviewed] {
        remember(&first, choice).unwrap();
        assert_eq!(read_choice(&first).unwrap().unwrap().choice, choice);
        assert!(!should_offer(&first));
        assert!(should_offer(&second));
        assert_eq!(fs::metadata(&first).unwrap().mode() & 0o777, 0o600);
        write_record(
            &first,
            &Decision {
                version: "0.1.0".into(),
                choice,
            },
        )
        .unwrap();
        assert!(should_offer(&first));
    }
    remember(&first, Choice::Never).unwrap();
    remember(&first, Choice::Reviewed).unwrap();
    assert_eq!(read_choice(&first).unwrap().unwrap().choice, Choice::Never);
    write_record(
        &first,
        &Decision {
            version: "0.1.0".into(),
            choice: Choice::Never,
        },
    )
    .unwrap();
    assert!(!should_offer(&first));
    fs::write(&first, "corrupt").unwrap();
    assert!(!should_offer(&first));
    assert!(remember(&first, Choice::SkipVersion).is_err());
    assert_eq!(fs::read(&first).unwrap(), b"corrupt");
}

#[test]
fn bundled_viewer_is_idempotent_preserves_other_accounts_and_refuses_old_or_changed_bytes() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let data = root.join("profile one/custom XDG");
    let other = root.join("profile two/custom XDG");
    let viewers = data.join("sushi/viewers");
    let viewer = viewers.join(SUSHI_VIEWER_NAME);
    enable_viewer(&data).unwrap();
    assert_eq!(fs::read(&viewer).unwrap(), SUSHI_VIEWER);
    assert_eq!(fs::metadata(&viewer).unwrap().mode() & 0o777, 0o600);
    assert!(!other.exists());
    let inode = fs::metadata(&viewer).unwrap().ino();
    enable_viewer(&data).unwrap();
    assert_eq!(fs::metadata(&viewer).unwrap().ino(), inode);
    enable_viewer(&other).unwrap();
    fs::write(&viewer, "modified or previous version").unwrap();
    assert_eq!(
        enable_viewer(&data).unwrap_err().reason,
        FailureReason::ViewerConflict
    );
    assert_eq!(
        fs::read_to_string(&viewer).unwrap(),
        "modified or previous version"
    );
    fs::remove_file(&viewer).unwrap();
    let competing = viewers.join("private.js");
    fs::write(&competing, "another app").unwrap();
    assert_eq!(
        enable_viewer(&data).unwrap_err().reason,
        FailureReason::ViewerConflict
    );
    assert!(!viewer.exists());
    assert_eq!(fs::read_to_string(&competing).unwrap(), "another app");
    fs::remove_file(&competing).unwrap();
    enable_viewer(&data).unwrap();
    assert_eq!(sushi_viewer(Some(&data)), SushiViewer::Matching);
    assert_eq!(sushi_viewer(Some(&other)), SushiViewer::Matching);
    assert!(place_once(&viewers, SUSHI_VIEWER_NAME, b"replacement").is_err());
    assert_eq!(fs::read(&viewer).unwrap(), SUSHI_VIEWER);
}

#[test]
fn no_writes_through_links_shared_directories_or_parent_traversal() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let private = root.join("private");
    fs::create_dir(&private).unwrap();
    for segment in ["data", "data/sushi", "data/sushi/viewers"] {
        let link = root.join(segment);
        fs::create_dir_all(link.parent().unwrap()).unwrap();
        symlink(&private, &link).unwrap();
        assert!(enable_viewer(&root.join("data")).is_err());
        assert_eq!(fs::read_dir(&private).unwrap().count(), 0);
        fs::remove_file(link).unwrap();
    }
    assert!(enable_viewer(Path::new("relative")).is_err());
    assert!(enable_viewer(&root.join("data/../private")).is_err());
    fs::set_permissions(&private, fs::Permissions::from_mode(0o777)).unwrap();
    assert!(enable_viewer(&private).is_err());
    assert!(!private.join("sushi").exists());
}

#[test]
fn external_results_never_invent_success_and_persist_only_fixed_labels() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("preview-setup.json");
    let handoff = Outcome::Handoff {
        token: Uuid::new_v4(),
    };
    assert!(handoff.journal().is_none());
    for (result, reason) in [
        (
            PackageResult::PermissionDenied,
            FailureReason::PermissionDenied,
        ),
        (
            PackageResult::PackageManagerBusy,
            FailureReason::PackageManagerBusy,
        ),
        (
            PackageResult::DependencyUnavailable,
            FailureReason::DependencyUnavailable,
        ),
        (
            PackageResult::NetworkUnavailable,
            FailureReason::NetworkUnavailable,
        ),
        (
            PackageResult::OperationFailed,
            FailureReason::OperationFailed,
        ),
    ] {
        let outcome = result.outcome();
        update_failure(&path, Addon::Dolphin, outcome.journal().unwrap(), None).unwrap();
        let saved = read_failures(&path).unwrap().dolphin.unwrap();
        assert_eq!(
            saved.diagnostic,
            failure(FailureStep::InstallPackage, reason)
        );
        let cancelled = PackageResult::Cancelled.outcome();
        assert!(
            !update_failure(&path, Addon::Dolphin, cancelled.journal().unwrap(), None).unwrap()
        );
        assert_eq!(read_failures(&path).unwrap().dolphin, Some(saved));
    }
    let failed = Outcome::Failed {
        diagnostic: failure(FailureStep::EnableViewer, FailureReason::ViewerConflict),
    };
    update_failure(&path, Addon::Sushi, failed.journal().unwrap(), None).unwrap();
    update_failure(
        &path,
        Addon::Sushi,
        Outcome::Verified.journal().unwrap(),
        None,
    )
    .unwrap();
    let after = read_failures(&path).unwrap();
    assert!(after.sushi.is_none());
    assert!(after.dolphin.is_some());
    assert!(serde_json::from_str::<Request>(r#"{"kind":"install","action":"shell"}"#).is_err());
    assert!(serde_json::from_str::<PackageResult>(r#""success""#).is_err());
}

#[tokio::test]
async fn download_cancellation_is_window_bound_and_stops_before_placement() {
    let run = cancellable(
        "requesting-window",
        std::future::pending::<Result<(), Diagnostic>>(),
    );
    let stop = async {
        tokio::task::yield_now().await;
        assert!(!cancel_download("unrelated-window"));
        assert!(cancel_download("requesting-window"));
    };
    let (result, ()) = tokio::join!(run, stop);
    assert_eq!(result.unwrap(), None);
    assert!(!cancel_download("requesting-window"));
    assert_eq!(
        cancellable("next", async { Ok(42) }).await.unwrap(),
        Some(42)
    );
    assert!(!cancel_download("next"));
}

#[test]
fn external_results_are_single_use_bound_to_window_and_cannot_supply_paths_or_urls() {
    let token = Uuid::new_v4();
    let mut pending = Handoffs::default();
    pending.remember("requesting-window", Addon::Sushi, token);
    assert!(pending.take("requesting-window", Uuid::new_v4()).is_err());
    assert!(pending.take("unrelated-window", token).is_err());
    assert_eq!(pending.take("requesting-window", token), Ok(Addon::Sushi));
    assert!(pending.take("requesting-window", token).is_err());
    for input in [
        r#"{"kind":"install","action":"installDolphin","url":"https://example.invalid"}"#,
        r#"{"kind":"install","action":"enableSushi","path":"private"}"#,
    ] {
        assert!(serde_json::from_str::<Request>(input).is_err());
    }
}

#[test]
fn original_manual_disable_removes_only_the_identical_bundled_viewer() {
    if !desktop_user() {
        return; // The packaged uninstaller intentionally refuses privileged accounts.
    }
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let data = root.join("custom-data");
    let viewer = data.join("sushi/viewers").join(SUSHI_VIEWER_NAME);
    let script =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../native/linux-preview/sushi-46/install.sh");
    let disable = || {
        std::process::Command::new("/bin/sh")
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("HOME", &root)
            .env("XDG_DATA_HOME", &data)
            .arg(&script)
            .arg("disable")
            .output()
            .unwrap()
            .status
            .success()
    };
    enable_viewer(&data).unwrap();
    assert!(disable());
    assert!(!viewer.exists());
    enable_viewer(&data).unwrap();
    fs::write(&viewer, "user edit").unwrap();
    assert!(!disable());
    assert_eq!(fs::read(&viewer).unwrap(), b"user edit");
}

#[test]
fn handoffs_survive_unrelated_actions_and_only_replace_the_same_window_and_addon() {
    let mut pending = Handoffs::default();
    let [old, other_app, other_window, new] = std::array::from_fn(|_| Uuid::new_v4());
    pending.remember("first", Addon::Sushi, old);
    pending.remember("first", Addon::Dolphin, other_app);
    pending.remember("second", Addon::Sushi, other_window);
    pending.remember("first", Addon::Sushi, new);
    assert!(pending.take("first", old).is_err());
    assert!(pending.take("second", new).is_err());
    assert_eq!(pending.take("first", new), Ok(Addon::Sushi));
    assert!(pending.take("first", new).is_err());
    pending.discard("first", Addon::Sushi);
    assert_eq!(pending.take("first", other_app), Ok(Addon::Dolphin));
    assert_eq!(pending.take("second", other_window), Ok(Addon::Sushi));
    assert!(pending.0.is_empty());
}
