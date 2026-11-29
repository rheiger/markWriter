use super::*;
use crate::document_disk::{DestinationObservation, DiskState};
use std::process::Command;

const A: &str = "";
const B: &str = "# Swiss text\r\nGrüße  \r\nsecond line";
const C: &str = "# Unix text\nGrüße  \n";
const D: &str = "Unicode Δ and no final line break";
const EXTERNAL: &str = "external changes\n";

struct Fixture {
    _temp: tempfile::TempDir,
    root: PathBuf,
    path: PathBuf,
}

impl Fixture {
    fn new(start: &str) -> Self {
        Self::with_dir(start, tempfile::tempdir().unwrap())
    }

    fn with_dir(start: &str, temp: tempfile::TempDir) -> Self {
        let parent = temp.path().canonicalize().unwrap();
        let root = parent.join("document-backups");
        let path = parent.join("letter.md");
        fs::write(&path, start).unwrap();
        Self {
            _temp: temp,
            root,
            path,
        }
    }

    fn directory(&self) -> PathBuf {
        self.root.join(history_key(&self.path))
    }

    fn owned(&self, expected: &str, content: &str, count: u8) -> Result<SaveOutcome, SaveError> {
        write_explicit(
            &self.root,
            &self.path,
            content,
            SaveDestination::Owned(expected),
            count,
        )
    }

    fn assert_bytes(&self, original: &str, expected: &[&str]) {
        assert_eq!(fs::read(&self.path).unwrap(), original.as_bytes());
        if !self.directory().exists() {
            assert!(expected.is_empty());
            return;
        }
        let history = self.history();
        let ordered: Vec<_> = history
            .generations
            .iter()
            .map(|entry| {
                let file = self.directory().join(&entry.file);
                verify_generation(&file, entry).unwrap();
                fs::read(file).unwrap()
            })
            .collect();
        assert_eq!(
            ordered,
            expected.iter().map(|s| s.as_bytes()).collect::<Vec<_>>()
        );
    }

    fn history(&self) -> History {
        read_record::<History>(&self.directory().join(HISTORY))
            .unwrap()
            .0
    }

    fn seed(&self) {
        self.owned(A, B, 2).unwrap();
        self.owned(B, C, 2).unwrap();
        self.assert_bytes(C, &[B, A]);
    }

    fn assert_clean_journal(&self) {
        assert!(!self.directory().join(PENDING).exists());
        let count = fs::read_dir(self.directory()).unwrap().count();
        assert_eq!(count, 1 + self.history().generations.len());
        assert!(fs::read_dir(parent(&self.path)).unwrap().all(|entry| {
            !entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with(".markwriter-save-")
        }));
    }
}

#[test]
fn exact_preimages_rotate_then_apply_retention_changes() {
    let fixture = Fixture::new(A);
    fixture.owned(A, B, 2).unwrap();
    fixture.assert_bytes(B, &[A]);
    fixture.owned(B, C, 2).unwrap();
    fixture.assert_bytes(C, &[B, A]);
    fixture.owned(C, D, 2).unwrap();
    fixture.assert_bytes(D, &[C, B]);
    fixture.owned(D, D, 2).unwrap();
    fixture.assert_bytes(D, &[C, B]);
    fixture.owned(D, "new", 0).unwrap();
    fixture.assert_bytes("new", &[C, B]);
    fixture.owned("new", "new", 1).unwrap();
    fixture.assert_bytes("new", &[C, B]);
    fixture.owned("new", B, 1).unwrap();
    fixture.assert_bytes(B, &["new"]);
    fixture.owned(B, C, 10).unwrap();
    fixture.assert_bytes(C, &[B, "new"]);
    for index in 0..10 {
        let original = fs::read_to_string(&fixture.path).unwrap();
        fixture.owned(&original, &index.to_string(), 10).unwrap();
    }
    fixture.assert_bytes("9", &["8", "7", "6", "5", "4", "3", "2", "1", "0", C]);
    assert!(fixture.owned("9", D, 11).is_err());
    fixture.assert_bytes("9", &["8", "7", "6", "5", "4", "3", "2", "1", "0", C]);
    fixture.assert_clean_journal();
}

#[cfg(unix)]
#[test]
fn ending_a_transaction_unlocks_even_with_an_inherited_descriptor() {
    let fixture = Fixture::new(A);
    let lock = lock_store(&fixture.root, true).unwrap().unwrap();
    // A duplicate and a fork-inherited descriptor share the open file description.
    let inherited = lock.0.try_clone().unwrap();
    match lock_store(&fixture.root, false) {
        Err(error) => assert_eq!(error.kind(), io::ErrorKind::WouldBlock),
        Ok(_) => panic!("a contender must wait while the transaction holds the lock"),
    }
    drop(lock);
    let successor = lock_store(&fixture.root, false).unwrap().unwrap();
    drop(inherited);
    drop(successor);
}

#[test]
fn disabled_ordinary_write_survives_unavailable_backup_storage() {
    let fixture = Fixture::new(A);
    fs::write(&fixture.root, "occupied by another file").unwrap();
    fixture.owned(A, B, 0).unwrap();
    assert_eq!(fs::read(&fixture.path).unwrap(), B.as_bytes());
    assert!(fixture.owned(B, C, 2).is_err());
    assert_eq!(fs::read(&fixture.path).unwrap(), B.as_bytes());
    assert_eq!(
        fs::read_to_string(&fixture.root).unwrap(),
        "occupied by another file"
    );
}

#[test]
fn save_as_tokens_protect_absence_and_confirmed_contents() {
    let fixture = Fixture::new(A);
    fixture.seed();
    let other = parent(&fixture.path).join("renamed.md");
    let write_other = |content, token| {
        write_explicit(
            &fixture.root,
            &other,
            content,
            SaveDestination::SaveAs(token),
            2,
        )
    };
    let absent = DestinationObservation::capture(&other).unwrap();
    fs::write(&other, EXTERNAL).unwrap();
    assert!(write_other(D, absent).is_err());
    assert_eq!(fs::read(&other).unwrap(), EXTERNAL.as_bytes());
    let observed = DestinationObservation::capture(&other).unwrap();
    fs::write(&other, B).unwrap();
    assert!(write_other(D, observed).is_err());
    assert_eq!(fs::read(&other).unwrap(), B.as_bytes());

    fs::remove_file(&other).unwrap();
    let directory = fixture.root.join(history_key(&other));
    write_other(B, DestinationObservation::capture(&other).unwrap()).unwrap();
    assert!(!directory.exists());
    assert_eq!(fs::read(&other).unwrap(), B.as_bytes());
    write_other(D, DestinationObservation::capture(&other).unwrap()).unwrap();
    let history = read_record::<History>(&directory.join(HISTORY)).unwrap().0;
    assert_eq!(history.path, other);
    assert_eq!(history.generations.len(), 1);
    assert_eq!(
        fs::read(directory.join(&history.generations[0].file)).unwrap(),
        B.as_bytes()
    );
    fixture.assert_bytes(C, &[B, A]);
}

#[test]
fn precommit_failures_keep_the_original_and_owned_generations() {
    for failure in [
        Step::StageReplacement,
        Step::StagePreimage,
        Step::SyncPreimage,
        Step::PromotePreimage,
        Step::BeforeReplace,
    ] {
        let fixture = Fixture::new(A);
        fixture.seed();
        let sentinel = parent(&fixture.path).join("unrelated.md");
        fs::write(&sentinel, EXTERNAL).unwrap();
        let stamp = file_stamp(&regular_file(&sentinel).unwrap()).unwrap();
        let error = run_write(
            &fixture.root,
            &fixture.path,
            D,
            SaveDestination::Owned(C),
            2,
            &mut |step| {
                if failure == step {
                    return Err(io::Error::new(
                        io::ErrorKind::StorageFull,
                        "injected full storage",
                    ));
                }
                Ok(())
            },
        )
        .unwrap_err();
        assert!(
            matches!(error, SaveError::Io(message) if message.contains("injected full storage"))
        );
        assert_eq!(
            file_stamp(&regular_file(&sentinel).unwrap()).unwrap(),
            stamp
        );
        assert_eq!(fs::read(&sentinel).unwrap(), EXTERNAL.as_bytes());
        fixture.assert_bytes(C, &[B, A]);
        fixture.assert_clean_journal();
        fixture.owned(C, D, 2).unwrap();
        fixture.assert_bytes(D, &[C, B]);
        fixture.assert_clean_journal();
    }
}

#[test]
fn conflicts_preserve_external_bytes_and_prior_backup_history() {
    for external in [Some(EXTERNAL), None] {
        let fixture = Fixture::new(A);
        fixture.seed();
        let prior = fixture.history();
        let result = run_write(
            &fixture.root,
            &fixture.path,
            D,
            SaveDestination::Owned(C),
            2,
            &mut |step| {
                if step == Step::BeforeReplace {
                    if let Some(external) = external {
                        fs::write(&fixture.path, external)?;
                    } else {
                        fs::remove_file(&fixture.path)?;
                    }
                }
                Ok(())
            },
        );
        let expected_issue = if external.is_some() {
            DiskState::Changed
        } else {
            DiskState::Missing
        };
        assert!(
            matches!(&result, Err(SaveError::Conflict { disk_state }) if disk_state == &expected_issue),
            "{result:?}"
        );
        assert_eq!(fixture.history(), prior);
        fixture.assert_clean_journal();
        assert_eq!(
            fs::read(&fixture.path).ok(),
            external.map(|value| value.as_bytes().to_vec())
        );
    }
}

#[test]
fn same_bytes_with_a_replaced_identity_are_kept_as_unrelated() {
    let fixture = Fixture::new(A);
    fixture.seed();
    let old = fixture.history();
    let replaced = fixture.directory().join(&old.generations[1].file);
    let sentinel = fixture.directory().join("sentinel");
    fs::write(&sentinel, A).unwrap();
    fs::remove_file(&replaced).unwrap();
    fs::hard_link(&sentinel, &replaced).unwrap();
    let sentinel_stamp = file_stamp(&regular_file(&sentinel).unwrap()).unwrap();
    assert!(fixture.owned(C, D, 1).is_err());
    assert_eq!(fs::read(&fixture.path).unwrap(), C.as_bytes());
    assert_eq!(fixture.history(), old);
    assert_eq!(
        file_stamp(&regular_file(&replaced).unwrap()).unwrap(),
        sentinel_stamp
    );
    assert_eq!(fs::read(&sentinel).unwrap(), A.as_bytes());
}

#[test]
fn occupied_history_and_occupied_journal_are_preserved() {
    let fixture = Fixture::new(A);
    drop(lock_store(&fixture.root, true).unwrap());
    create_private_dir(&fixture.directory()).unwrap();
    let sentinel = fixture.directory().join("user.txt");
    fs::write(&sentinel, EXTERNAL).unwrap();
    assert!(fixture.owned(A, B, 2).is_err());
    assert_eq!(fs::read(&fixture.path).unwrap(), A.as_bytes());
    assert_eq!(fs::read(&sentinel).unwrap(), EXTERNAL.as_bytes());

    let fixture = Fixture::new(A);
    fixture.seed();
    let journal = fixture.directory().join(PENDING);
    fs::write(&journal, EXTERNAL).unwrap();
    assert!(fixture.owned(C, D, 2).is_err());
    assert!(reconcile(&fixture.root).is_some());
    assert_eq!(fs::read(&journal).unwrap(), EXTERNAL.as_bytes());
    fixture.assert_bytes(C, &[B, A]);
}

#[cfg(unix)]
#[test]
fn symlink_histories_and_generations_leave_unrelated_targets_intact() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new(A);
    drop(lock_store(&fixture.root, true).unwrap());
    let outside = tempfile::tempdir().unwrap();
    let sentinel = outside.path().join(HISTORY);
    fs::write(&sentinel, EXTERNAL).unwrap();
    symlink(outside.path(), fixture.directory()).unwrap();
    assert!(fixture.owned(A, B, 2).is_err());
    assert!(reconcile(&fixture.root).is_some());
    assert!(fixture.directory().is_symlink());
    assert_eq!(fs::read(&sentinel).unwrap(), EXTERNAL.as_bytes());

    let fixture = Fixture::new(A);
    fixture.seed();
    let old = fixture.history();
    let replaced = fixture.directory().join(&old.generations[1].file);
    fs::remove_file(&replaced).unwrap();
    symlink(&sentinel, &replaced).unwrap();
    assert!(fixture.owned(C, D, 1).is_err());
    assert!(replaced.is_symlink());
    assert_eq!(fs::read(&sentinel).unwrap(), EXTERNAL.as_bytes());
}

#[test]
fn committed_save_reports_failure_and_replays_publication_and_pruning() {
    for failure in [Step::AfterReplace, Step::Publish, Step::Prune] {
        let fixture = Fixture::new(A);
        fixture.seed();
        let outcome = run_write(
            &fixture.root,
            &fixture.path,
            D,
            SaveDestination::Owned(C),
            2,
            &mut |step| {
                if failure == step {
                    return Err(io::Error::other("injected backup recovery failure"));
                }
                Ok(())
            },
        )
        .unwrap();
        assert!(outcome
            .backup_warning
            .unwrap()
            .contains("The document was saved"));
        assert_eq!(fs::read(&fixture.path).unwrap(), D.as_bytes());
        assert!(fixture.directory().join(PENDING).exists());
        assert_eq!(
            reconcile(&fixture.root),
            None,
            "interruption at {failure:?}"
        );
        assert_eq!(
            reconcile(&fixture.root),
            None,
            "interruption at {failure:?}"
        );
        fixture.assert_bytes(D, &[C, B]);
        fixture.assert_clean_journal();
    }
}

fn stop_at(step: Step, target: Step) -> io::Result<()> {
    if step == target {
        #[cfg(unix)]
        unsafe {
            // Do not run RAII cleanup, including NamedTempFile destructors.
            libc::_exit(74);
        }
        #[cfg(windows)]
        std::process::exit(74);
    }
    Ok(())
}

#[test]
fn process_interruption_child() {
    let Some(path) = std::env::var_os("MARKWRITER_TEST_BACKUP_PATH") else {
        return;
    };
    let path = PathBuf::from(path);
    let root = parent(&path).join("document-backups");
    let mode = std::env::var("MARKWRITER_TEST_BACKUP_STOP").unwrap();
    let target = match mode.as_str() {
        "init" => Step::InitializeHistory,
        "unrecorded" => Step::SyncPreimage,
        "promote" => Step::PromotePreimage,
        "before" => Step::BeforeReplace,
        "after" => Step::AfterReplace,
        "publish" => Step::Publish,
        "prune" | "replay" => Step::Prune,
        _ => panic!("unknown phase: {mode}"),
    };
    let mut stop = |step| stop_at(step, target);
    let result = if mode == "replay" {
        let _lock = lock_store(&root, false).unwrap();
        reconcile_history(&root.join(history_key(&path)), &mut stop).map_err(SaveError::from)
    } else {
        let expected = if mode == "init" { A } else { C };
        run_write(
            &root,
            &path,
            D,
            SaveDestination::Owned(expected),
            2,
            &mut stop,
        )
        .map(|_| ())
    };
    panic!("child did not reach interruption step: {result:?}");
}

fn interrupt(fixture: &Fixture, phase: &str) {
    let child = Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "document_disk::backup::tests::process_interruption_child",
            "--nocapture",
        ])
        .env("MARKWRITER_TEST_BACKUP_PATH", &fixture.path)
        .env("MARKWRITER_TEST_BACKUP_STOP", phase)
        .output()
        .unwrap();
    assert_eq!(
        child.status.code(),
        Some(74),
        "{phase}: {:?}\n{}",
        child.status,
        String::from_utf8_lossy(&child.stdout)
    );
}

#[test]
fn actual_process_restart_is_idempotent_at_each_boundary() {
    for phase in ["promote", "before", "after", "publish", "prune"] {
        let fixture = Fixture::new(A);
        fixture.seed();
        interrupt(&fixture, phase);
        let before_commit = ["promote", "before"].contains(&phase);
        if phase == "after" {
            // Restart once, interrupt in reconciliation, then restart again.
            interrupt(&fixture, "replay");
        }
        assert_eq!(reconcile(&fixture.root), None, "interruption in {phase}");
        assert_eq!(reconcile(&fixture.root), None, "interruption in {phase}");
        if before_commit {
            fixture.assert_bytes(C, &[B, A]);
            fixture.assert_clean_journal();
            fixture.owned(C, D, 2).unwrap();
        }
        fixture.assert_bytes(D, &[C, B]);
        fixture.assert_clean_journal();
    }
}

#[test]
fn prejournal_exit_cannot_block_retry_or_remove_unproven_files() {
    let fixture = Fixture::new(A);
    interrupt(&fixture, "init");
    assert!(!fixture.directory().exists());
    assert!(reconcile(&fixture.root).is_none());
    fixture.owned(A, B, 2).unwrap();
    fixture.assert_bytes(B, &[A]);

    let fixture = Fixture::new(A);
    fixture.seed();
    interrupt(&fixture, "unrecorded");
    fixture.assert_bytes(C, &[B, A]);
    assert!(!fixture.directory().join(PENDING).exists());
    let orphan = fs::read_dir(fixture.directory())
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| {
            path.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with(".markwriter-preimage-")
        })
        .unwrap();
    assert_eq!(fs::read(&orphan).unwrap(), C.as_bytes());
    assert!(reconcile(&fixture.root).is_none());
    assert_eq!(fs::read(&orphan).unwrap(), C.as_bytes());
    fixture.owned(C, D, 2).unwrap();
    fixture.assert_bytes(D, &[C, B]);
}

#[test]
fn restart_keeps_external_replacement_and_parks_ambiguous_preimage() {
    let fixture = Fixture::new(A);
    fixture.seed();
    interrupt(&fixture, "before");
    super::super::write(&fixture.path, EXTERNAL, None).unwrap();
    assert!(reconcile(&fixture.root).is_none());
    fixture.assert_bytes(EXTERNAL, &[B, A]);
    fixture.assert_clean_journal();

    let fixture = Fixture::new(A);
    fixture.seed();
    interrupt(&fixture, "after");
    super::super::write(&fixture.path, EXTERNAL, None).unwrap();
    for _ in 0..2 {
        let warning = reconcile(&fixture.root).unwrap();
        assert!(warning.contains("The original changed during the interrupted save"));
        fixture.assert_bytes(EXTERNAL, &[B, A]);
        let pending = read_record::<Transaction>(&fixture.directory().join(PENDING))
            .unwrap()
            .0;
        assert_eq!(
            fs::read(fixture.directory().join(&pending.preimage.file)).unwrap(),
            C.as_bytes()
        );
    }
    assert!(fixture.owned(EXTERNAL, D, 0).is_err());
    fixture.assert_bytes(EXTERNAL, &[B, A]);
}

#[test]
fn aliases_cannot_write_managed_backup_paths() {
    let fixture = Fixture::new(A);
    assert!(check_destination(
        &fixture.root,
        &fixture.root.with_file_name("Document-Backups")
    )
    .is_err());
    fixture.seed();
    let file = fixture.directory().join(HISTORY);
    assert!(check_destination(&fixture.root, &file).is_err());
    #[cfg(unix)]
    {
        let alias = parent(&fixture.path).join("alias");
        std::os::unix::fs::symlink(&fixture.root, &alias).unwrap();
        assert!(check_destination(
            &fixture.root,
            &alias.join(history_key(&fixture.path)).join("new.md")
        )
        .is_err());
    }
}

#[test]
fn colliding_preimage_name_is_never_replaced_or_pruned() {
    let fixture = Fixture::new(A);
    fixture.seed();
    let mut sentinel = None;
    let error = run_write(
        &fixture.root,
        &fixture.path,
        D,
        SaveDestination::Owned(C),
        2,
        &mut |step| {
            if step == Step::PromotePreimage {
                let (journal, _) = read_record::<Transaction>(&fixture.directory().join(PENDING))?;
                let path = fixture.directory().join(journal.preimage.file);
                fs::write(&path, EXTERNAL)?;
                let stamp = file_stamp(&regular_file(&path)?)?;
                sentinel = Some((path, stamp));
            }
            Ok(())
        },
    )
    .unwrap_err();
    assert!(matches!(error, SaveError::Io(_)));
    let (sentinel, stamp) = sentinel.unwrap();
    assert!(reconcile(&fixture.root).is_none());
    assert_eq!(
        file_stamp(&regular_file(&sentinel).unwrap()).unwrap(),
        stamp
    );
    assert_eq!(fs::read(&sentinel).unwrap(), EXTERNAL.as_bytes());
    fixture.assert_bytes(C, &[B, A]);
    fixture.owned(C, D, 2).unwrap();
    fixture.assert_bytes(D, &[C, B]);
    assert_eq!(
        file_stamp(&regular_file(&sentinel).unwrap()).unwrap(),
        stamp
    );
    assert_eq!(fs::read(&sentinel).unwrap(), EXTERNAL.as_bytes());
}

#[cfg(unix)]
#[test]
fn loss_of_directory_permissions_leaves_original_and_history_readable() {
    use std::os::unix::fs::PermissionsExt;
    // Effective-root test accounts can bypass the intended denial.
    if unsafe { libc::geteuid() } == 0 {
        return;
    }
    let fixture = Fixture::new(A);
    fixture.seed();
    let sentinel = fixture.directory().join("unowned");
    fs::write(&sentinel, EXTERNAL).unwrap();
    let stamp = file_stamp(&regular_file(&sentinel).unwrap()).unwrap();
    fs::set_permissions(fixture.directory(), fs::Permissions::from_mode(0o500)).unwrap();
    let denied = fixture.owned(C, D, 2);
    fs::set_permissions(fixture.directory(), fs::Permissions::from_mode(0o700)).unwrap();
    assert!(matches!(denied, Err(SaveError::Io(_))));
    assert_eq!(
        file_stamp(&regular_file(&sentinel).unwrap()).unwrap(),
        stamp
    );
    assert_eq!(fs::read(&sentinel).unwrap(), EXTERNAL.as_bytes());
    fixture.assert_bytes(C, &[B, A]);
    fixture.owned(C, D, 2).unwrap();
    fixture.assert_bytes(D, &[C, B]);
}

#[cfg(windows)]
#[test]
fn windows_target_lock_preserves_the_original_and_prior_backups() {
    use std::os::windows::fs::OpenOptionsExt;
    use windows::Win32::Storage::FileSystem::{FILE_SHARE_READ, FILE_SHARE_WRITE};
    let fixture = Fixture::new(A);
    fixture.seed();
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode((FILE_SHARE_READ | FILE_SHARE_WRITE).0)
        .open(&fixture.path)
        .unwrap();
    let sentinel = fixture.directory().join("unowned");
    fs::write(&sentinel, EXTERNAL).unwrap();
    let stamp = file_stamp(&regular_file(&sentinel).unwrap()).unwrap();
    let error = fixture.owned(C, D, 2).unwrap_err();
    assert!(
        matches!(error, SaveError::Io(message) if message.contains("replacement failed on attempt 5"))
    );
    assert_eq!(
        file_stamp(&regular_file(&sentinel).unwrap()).unwrap(),
        stamp
    );
    assert_eq!(fs::read(&sentinel).unwrap(), EXTERNAL.as_bytes());
    fixture.assert_bytes(C, &[B, A]);
    drop(held);
    fixture.owned(C, D, 2).unwrap();
    fixture.assert_bytes(D, &[C, B]);
    assert_eq!(
        file_stamp(&regular_file(&sentinel).unwrap()).unwrap(),
        stamp
    );
    assert_eq!(fs::read(&sentinel).unwrap(), EXTERNAL.as_bytes());
}

#[cfg(target_os = "macos")]
#[test]
#[ignore = "requires an explicit small scratch macOS volume"]
fn real_full_volume_leaves_original_generations_and_sentinel_readable() {
    use std::os::unix::fs::MetadataExt;
    let mount = PathBuf::from(
        std::env::var_os("MARKWRITER_TEST_FULL_VOLUME")
            .expect("point this test at a disposable mounted disk image"),
    );
    let mount = mount.canonicalize().unwrap();
    assert_ne!(
        fs::metadata(&mount).unwrap().dev(),
        fs::metadata(std::env::temp_dir()).unwrap().dev()
    );
    let fixture = Fixture::with_dir(A, tempfile::tempdir_in(&mount).unwrap());
    fixture.seed();
    let sentinel = parent(&fixture.path).join("unrelated.md");
    fs::write(&sentinel, EXTERNAL).unwrap();
    let stamp = file_stamp(&regular_file(&sentinel).unwrap()).unwrap();
    let fill_path = parent(&fixture.path).join("fill");
    let mut fill = File::create(&fill_path).unwrap();
    let block = vec![0x5a; 256 * 1024];
    let failure = (0..512)
        .find_map(|_| fill.write_all(&block).and_then(|_| fill.sync_all()).err())
        .expect("scratch volume should exhaust space before the 128 MiB write limit");
    assert_eq!(failure.kind(), io::ErrorKind::StorageFull, "{failure}");
    let new = "D".repeat(2 * 1024 * 1024);
    let error = fixture.owned(C, &new, 2).unwrap_err();
    assert!(matches!(error, SaveError::Io(message) if message.contains("No space left")));
    fixture.assert_bytes(C, &[B, A]);
    assert_eq!(
        file_stamp(&regular_file(&sentinel).unwrap()).unwrap(),
        stamp
    );
    assert_eq!(fs::read(&sentinel).unwrap(), EXTERNAL.as_bytes());
    drop(fill);
    fs::remove_file(fill_path).unwrap();
    fixture.owned(C, D, 2).unwrap();
    fixture.assert_bytes(D, &[C, B]);
}
