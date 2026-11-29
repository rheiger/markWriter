use super::{
    changed, file_stamp, hex_digest, parent, persist_checked, read_observation, regular_file,
    stage_write, still_current, verify_baseline, write, FileObservation, FileStamp,
    SaveDestination, SaveError,
};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

const MAX_GENERATIONS: u8 = 10;
const HISTORY: &str = "history.json";
const PENDING: &str = "pending.json";
const RECORD_LIMIT: u64 = 128 * 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveOutcome {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backup_warning: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct Identity {
    volume: u64,
    index: u64,
}

impl From<&FileStamp> for Identity {
    fn from(stamp: &FileStamp) -> Self {
        Self {
            volume: stamp.volume,
            index: stamp.index,
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct Generation {
    file: String,
    sha256: String,
    identity: Identity,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct History {
    version: u8,
    path: PathBuf,
    generations: Vec<Generation>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Phase {
    Prepared,
    Aborted,
    Committed,
}

#[derive(Deserialize, Serialize)]
struct Transaction {
    previous: History,
    retained: u8,
    phase: Phase,
    preimage: Generation,
    original: FileObservation,
    replacement: FileObservation,
    temporary: String,
    staged_preimage: String,
}

impl Transaction {
    fn successor(&self) -> History {
        let mut next = self.previous.clone();
        next.generations.insert(0, self.preimage.clone());
        next.generations.truncate(usize::from(self.retained));
        next
    }

    fn temporary_path(&self) -> PathBuf {
        parent(&self.previous.path).join(&self.temporary)
    }

    fn validate(&self, directory: &Path) -> io::Result<()> {
        self.previous.validate(directory)?;
        if !(1..=MAX_GENERATIONS).contains(&self.retained)
            || !valid_temp(&self.temporary, ".markwriter-save-")
            || !valid_temp(&self.staged_preimage, ".markwriter-preimage-")
            || !self.preimage.valid()
            || self.preimage.sha256 != self.original.sha256
            || !valid_digest(&self.replacement.sha256)
            || self.replacement.sha256 == self.original.sha256
            || self
                .previous
                .generations
                .iter()
                .any(|entry| entry.file == self.preimage.file)
        {
            return Err(invalid("The backup transaction is invalid."));
        }
        Ok(())
    }
}

impl Generation {
    fn valid(&self) -> bool {
        self.file
            .strip_suffix(".md")
            .and_then(|file| {
                Uuid::parse_str(file)
                    .ok()
                    .filter(|id| id.to_string() == file)
            })
            .is_some()
            && valid_digest(&self.sha256)
    }
}

impl History {
    fn validate(&self, directory: &Path) -> io::Result<()> {
        if self.version != 1
            || !self.path.is_absolute()
            || directory.file_name().and_then(|name| name.to_str())
                != Some(&history_key(&self.path))
            || self.generations.len() > usize::from(MAX_GENERATIONS)
            || self.generations.iter().enumerate().any(|(index, entry)| {
                !entry.valid()
                    || self.generations[..index]
                        .iter()
                        .any(|prior| prior.file == entry.file)
            })
        {
            return Err(invalid("The backup history is invalid."));
        }
        Ok(())
    }
}

fn valid_temp(name: &str, prefix: &str) -> bool {
    name.strip_prefix(prefix).is_some_and(|suffix| {
        !suffix.is_empty() && suffix.bytes().all(|c| c.is_ascii_alphanumeric())
    })
}

fn valid_digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

fn history_key(path: &Path) -> String {
    hex_digest(path.to_string_lossy().as_bytes())
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

fn backup_error(path: &Path, error: io::Error) -> SaveError {
    SaveError::Io(format!(
        "Could not secure the document backup for {}: {error}",
        path.display()
    ))
}

fn recovery_warning(path: &Path, error: io::Error) -> String {
    format!(
        "Backup recovery for {} needs attention. {error}",
        path.display()
    )
}

fn exists(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

fn check_private_dir(path: &Path) -> io::Result<()> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_dir() || super::is_reparse_point(&metadata) {
        return Err(invalid("Expected a private backup directory."));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        // SAFETY: geteuid reads the current process identity.
        if metadata.uid() != unsafe { libc::geteuid() } || metadata.mode() & 0o077 != 0 {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "Backup directory is not private to the current user.",
            ));
        }
    }
    Ok(())
}

fn create_private_dir(path: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(false).create(path)?;
    sync_directory(parent(path))
}

fn sync_directory(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    File::open(path)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

struct StoreLock(File);

impl Drop for StoreLock {
    fn drop(&mut self) {
        // A Unix subprocess can briefly inherit this open file description
        // before exec closes its copy. Unlock at the end of the transaction
        // even while an inherited descriptor still exists.
        let _ = self.0.unlock();
    }
}

fn lock_store(root: &Path, create: bool) -> io::Result<Option<StoreLock>> {
    if create && !exists(root)? {
        fs::create_dir_all(parent(root))?;
        if let Err(error) = create_private_dir(root) {
            if error.kind() != io::ErrorKind::AlreadyExists {
                return Err(error);
            }
        }
    }
    if !exists(root)? {
        return Ok(None);
    }
    check_private_dir(root)?;
    let path = root.join("store.lock");
    let mut options = super::no_follow_read();
    options.write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let lock = match options.clone().create_new(true).open(&path) {
        Ok(lock) => lock,
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
            regular_file(&path)?;
            options.open(&path)?
        }
        Err(error) => return Err(error),
    };
    let metadata = lock.metadata()?;
    if !metadata.is_file() || super::is_reparse_point(&metadata) || metadata.len() != 0 {
        return Err(invalid("The backup store lock is occupied."));
    }
    lock.try_lock().map_err(|error| match error {
        fs::TryLockError::WouldBlock => io::Error::new(
            io::ErrorKind::WouldBlock,
            "Another MarkWriter process is using the backup store.",
        ),
        fs::TryLockError::Error(error) => error,
    })?;
    Ok(Some(StoreLock(lock)))
}

/// Protect both the configured location and its filesystem spelling, including an
/// existing backup directory reached through an aliased parent.
pub fn check_destination(root: &Path, path: &Path) -> io::Result<()> {
    let configured = super::canonical_path(root, true).unwrap_or_else(|_| root.to_owned());
    let reserved_spelling = path.ancestors().any(|part| {
        part.parent() == configured.parent()
            && part
                .file_name()
                .zip(configured.file_name())
                .is_some_and(|(candidate, reserved)| candidate.eq_ignore_ascii_case(reserved))
    });
    let directories_match = configured.canonicalize().ok().is_some_and(|actual| {
        path.ancestors()
            .any(|part| part.canonicalize().ok().as_ref() == Some(&actual))
    });
    if path.starts_with(root) || reserved_spelling || directories_match {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Choose a path outside MarkWriter's managed document backups.",
        ));
    }
    Ok(())
}

fn read_record<T: DeserializeOwned>(path: &Path) -> io::Result<(T, FileStamp)> {
    let file = regular_file(path)?;
    let stamp = file_stamp(&file)?;
    let mut bytes = Vec::new();
    file.take(RECORD_LIMIT + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > RECORD_LIMIT || !still_current(path, &stamp)? {
        return Err(invalid(
            "A backup record is too large or changed during validation.",
        ));
    }
    Ok((
        serde_json::from_slice(&bytes).map_err(io::Error::other)?,
        stamp,
    ))
}

fn verify_file(path: &Path, stamp: &FileStamp) -> io::Result<()> {
    if !still_current(path, stamp)? {
        return Err(invalid(
            "A backup record changed before it could be updated.",
        ));
    }
    Ok(())
}

fn write_record<T: Serialize>(
    path: &Path,
    value: &T,
    expected: Option<&FileStamp>,
) -> io::Result<FileStamp> {
    let mut temporary = tempfile::NamedTempFile::new_in(parent(path))?;
    serde_json::to_writer(&mut temporary, value).map_err(io::Error::other)?;
    temporary.write_all(b"\n")?;
    temporary.as_file().sync_all()?;
    let installed = if let Some(stamp) = expected {
        verify_file(path, stamp)?;
        temporary.persist(path)
    } else {
        temporary.persist_noclobber(path)
    }
    .map_err(|failure| failure.error)?;
    sync_directory(parent(path))?;
    file_stamp(&installed)
}

// Publish an initialized history directory without taking over an occupied name.
#[cfg(any(target_os = "macos", target_os = "linux"))]
fn publish_directory(source: &Path, destination: &Path) -> io::Result<()> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let source = CString::new(source.as_os_str().as_bytes())?;
    let destination = CString::new(destination.as_os_str().as_bytes())?;
    // SAFETY: Both arguments are live, NUL-terminated paths. The exclusive
    // flags request a rename that fails if any file or directory occupies the destination.
    let result = unsafe {
        #[cfg(target_os = "macos")]
        {
            libc::renamex_np(source.as_ptr(), destination.as_ptr(), libc::RENAME_EXCL)
        }
        #[cfg(target_os = "linux")]
        {
            libc::renameat2(
                libc::AT_FDCWD,
                source.as_ptr(),
                libc::AT_FDCWD,
                destination.as_ptr(),
                libc::RENAME_NOREPLACE,
            )
        }
    };
    if result == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(windows)]
fn publish_directory(source: &Path, destination: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::PCWSTR,
        Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH},
    };
    let source: Vec<_> = source.as_os_str().encode_wide().chain([0]).collect();
    let destination: Vec<_> = destination.as_os_str().encode_wide().chain([0]).collect();
    // SAFETY: Both arguments are live, NUL-terminated paths. The flags do
    // not allow replacement of an existing destination.
    unsafe {
        MoveFileExW(
            PCWSTR(source.as_ptr()),
            PCWSTR(destination.as_ptr()),
            MOVEFILE_WRITE_THROUGH,
        )
    }
    .map_err(io::Error::other)
}

fn load_history(
    directory: &Path,
    path: &Path,
    fault: Fault<'_>,
) -> io::Result<(History, FileStamp)> {
    let manifest = directory.join(HISTORY);
    // The final name becomes visible only after its owner record is synced.
    // An occupied name is preserved, including a directory without a manifest.
    if !exists(directory)? {
        let mut builder = tempfile::Builder::new();
        builder.prefix(".initialize-");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            builder.permissions(fs::Permissions::from_mode(0o700));
        }
        let initial_dir = builder.tempdir_in(parent(directory))?;
        check_private_dir(initial_dir.path())?;
        let initial = History {
            version: 1,
            path: path.to_owned(),
            generations: Vec::new(),
        };
        write_record(&initial_dir.path().join(HISTORY), &initial, None)?;
        fault(Step::InitializeHistory)?;
        publish_directory(initial_dir.path(), directory)?;
        let _ = initial_dir.keep();
        sync_directory(parent(directory))?;
        let found = file_stamp(&regular_file(&manifest)?)?;
        return Ok((initial, found));
    }
    check_private_dir(directory)?;
    let (history, stamp): (History, _) = read_record(&manifest)?;
    history.validate(directory)?;
    if history.path != path {
        return Err(invalid(
            "The existing backup history belongs to another destination.",
        ));
    }
    Ok((history, stamp))
}

fn observe_existing(path: &Path) -> io::Result<Option<FileObservation>> {
    if exists(path)? {
        return read_observation(path, io::sink()).map(Some);
    }
    Ok(None)
}

fn matches_file(entry: &FileObservation, actual: &FileObservation) -> bool {
    // Rename may update timestamps, but does not change the staged file identity.
    Identity::from(&entry.stamp) == Identity::from(&actual.stamp) && entry.sha256 == actual.sha256
}

fn verify_generation(path: &Path, entry: &Generation) -> io::Result<FileStamp> {
    let file = read_observation(path, io::sink())?;
    if entry.identity != Identity::from(&file.stamp) || entry.sha256 != file.sha256 {
        return Err(invalid(
            "A backup generation is damaged or occupied by an unrelated file.",
        ));
    }
    Ok(file.stamp)
}

fn prune(directory: &Path, entry: &Generation, aborting: bool) -> io::Result<()> {
    let path = directory.join(&entry.file);
    let metadata = match fs::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    if aborting && (!metadata.is_file() || super::is_reparse_point(&metadata)) {
        return Ok(());
    }
    let actual = read_observation(&path, io::sink())?;
    if entry.identity != Identity::from(&actual.stamp) && aborting {
        // An exclusive create may have failed because this name was occupied.
        // Nothing in an aborted transaction vouches for an unrelated occupant.
        return Ok(());
    }
    if entry.identity != Identity::from(&actual.stamp) || entry.sha256 != actual.sha256 {
        return Err(invalid(
            "A backup generation is damaged or occupied by an unrelated file.",
        ));
    }
    verify_file(&path, &actual.stamp)?;
    fs::remove_file(path)?;
    sync_directory(directory)
}

fn remove_journal(directory: &Path, stamp: &FileStamp) -> io::Result<()> {
    let journal = directory.join(PENDING);
    verify_file(&journal, stamp)?;
    fs::remove_file(journal)?;
    sync_directory(directory)
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Step {
    InitializeHistory,
    StageReplacement,
    StagePreimage,
    SyncPreimage,
    PromotePreimage,
    BeforeReplace,
    AfterReplace,
    Publish,
    Prune,
    Reconcile,
}

type Fault<'a> = &'a mut dyn FnMut(Step) -> io::Result<()>;

fn finish(
    directory: &Path,
    mut transaction: Transaction,
    mut journal_stamp: FileStamp,
    mut status: Phase,
    fault: Fault<'_>,
) -> io::Result<()> {
    let journal = directory.join(PENDING);
    let manifest = directory.join(HISTORY);
    let path = &transaction.previous.path;
    check_destination(
        directory
            .parent()
            .ok_or_else(|| invalid("Invalid backup directory"))?,
        path,
    )?;
    transaction.validate(directory)?;
    let (history, history_stamp): (History, _) = read_record(&manifest)?;
    history.validate(directory)?;
    let successor = transaction.successor();
    if status == Phase::Prepared {
        fault(Step::Reconcile)?;
        status = if history == successor {
            Phase::Committed
        } else if observe_existing(&transaction.temporary_path())?
            .is_some_and(|staged| matches_file(&transaction.replacement, &staged))
        {
            Phase::Aborted
        } else {
            match observe_existing(path)? {
                Some(current) if matches_file(&transaction.replacement, &current) => Phase::Committed,
                Some(current) if current == transaction.original => Phase::Aborted,
                _ => return Err(invalid("The original changed during the interrupted save. The pending preimage and prior history are retained.")),
            }
        };
    }
    if history != transaction.previous && (status != Phase::Committed || history != successor) {
        return Err(invalid(
            "The backup history changed during the interrupted save.",
        ));
    }
    if status != transaction.phase {
        if status == Phase::Committed {
            sync_directory(parent(path))?;
        }
        transaction.phase = status;
        journal_stamp = write_record(&journal, &transaction, Some(&journal_stamp))?;
    }
    match status {
        Phase::Aborted => {
            let staged = transaction.temporary_path();
            if let Some(actual) = observe_existing(&staged)? {
                if !matches_file(&transaction.replacement, &actual) {
                    return Err(invalid(
                        "The staged pathname is occupied by an unrelated file.",
                    ));
                }
                verify_file(&staged, &actual.stamp)?;
                fs::remove_file(staged)?;
                sync_directory(parent(path))?;
            }
            let mut staged = transaction.preimage.clone();
            staged.file = transaction.staged_preimage.clone();
            prune(directory, &staged, true)?;
            prune(directory, &transaction.preimage, true)?;
        }
        Phase::Committed => {
            for entry in &successor.generations {
                verify_generation(&directory.join(&entry.file), entry)?;
            }
            if history != successor {
                fault(Step::Publish)?;
                write_record(&manifest, &successor, Some(&history_stamp))?;
            }
            for entry in transaction
                .previous
                .generations
                .iter()
                .skip(usize::from(transaction.retained) - 1)
            {
                fault(Step::Prune)?;
                prune(directory, entry, false)?;
            }
        }
        Phase::Prepared => unreachable!("recovery determines a terminal phase"),
    }
    remove_journal(directory, &journal_stamp)
}

fn reconcile_history(directory: &Path, fault: Fault<'_>) -> io::Result<()> {
    check_private_dir(directory)?;
    let journal = directory.join(PENDING);
    if !exists(&journal)? {
        return Ok(());
    }
    let (transaction, stamp): (Transaction, _) = read_record(&journal)?;
    let phase = transaction.phase;
    finish(directory, transaction, stamp, phase, fault)
}

pub fn reconcile(root: &Path) -> Option<String> {
    let recovered = (|| {
        let Some(_lock) = lock_store(root, false)? else {
            return Ok(Vec::new());
        };
        let mut warnings = Vec::new();
        for entry in fs::read_dir(root)? {
            let entry = entry?;
            let name = entry.file_name();
            if !name.to_str().is_some_and(valid_digest) {
                continue;
            }
            let path = entry.path();
            if let Err(error) = reconcile_history(&path, &mut |_| Ok(())) {
                let source = check_private_dir(&path)
                    .ok()
                    .and_then(|_| read_record::<History>(&path.join(HISTORY)).ok())
                    .filter(|(history, _)| history.validate(&path).is_ok())
                    .map_or(path, |(history, _)| history.path);
                warnings.push(recovery_warning(&source, error));
            }
        }
        Ok::<_, io::Error>(warnings)
    })();
    match recovered {
        Ok(warnings) if warnings.is_empty() => None,
        Ok(warnings) => Some(warnings.join("\n")),
        Err(error) => Some(recovery_warning(root, error)),
    }
}

fn verify_destination(
    path: &Path,
    destination: &SaveDestination<'_>,
    original: &FileObservation,
) -> Result<(), SaveError> {
    match destination {
        SaveDestination::Owned(expected) => {
            if verify_baseline(path, expected)? != original.stamp {
                return Err(changed());
            }
        }
        SaveDestination::SaveAs(_) => {
            if read_observation(path, io::sink()).ok().as_ref() != Some(original) {
                return Err(SaveError::Io("The Save As destination changed after confirmation. Choose the destination again.".into()));
            }
        }
    }
    Ok(())
}

fn backup_write(
    directory: &Path,
    path: &Path,
    content: &str,
    destination: &SaveDestination<'_>,
    count: u8,
    fault: Fault<'_>,
) -> Result<Option<String>, SaveError> {
    let prepare = |fault: Fault<'_>| -> Result<_, SaveError> {
        let (previous, _) =
            load_history(directory, path, fault).map_err(|error| backup_error(path, error))?;
        for generation in &previous.generations {
            verify_generation(&directory.join(&generation.file), generation)
                .map_err(|error| backup_error(path, error))?;
        }
        fault(Step::StageReplacement)?;
        let temporary = stage_write(path, content, true)?;
        let replacement = FileObservation {
            stamp: file_stamp(temporary.as_file())?,
            sha256: hex_digest(content.as_bytes()),
        };
        let name = temporary
            .path()
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        // The staged path itself establishes whether the replacement ran when
        // the original changed during a process interruption.
        sync_directory(parent(path))?;
        fault(Step::StagePreimage).map_err(|error| backup_error(path, error))?;
        let mut staged = tempfile::Builder::new()
            .prefix(".markwriter-preimage-")
            .tempfile_in(directory)
            .map_err(|error| backup_error(path, error))?;
        let original = read_observation(path, &mut staged).map_err(|error| {
            if let SaveDestination::Owned(expected) = destination {
                if let Err(conflict) = verify_baseline(path, expected) {
                    return conflict;
                }
            }
            backup_error(path, error)
        })?;
        if let SaveDestination::SaveAs(observed) = destination {
            if observed.file.as_ref() != Some(&original) {
                return Err(SaveError::Io("The Save As destination changed after confirmation. Choose the destination again.".into()));
            }
        }
        verify_destination(path, destination, &original)?;
        fault(Step::SyncPreimage)
            .and_then(|_| staged.as_file().sync_all())
            .map_err(|error| backup_error(path, error))?;
        let filename = format!("{}.md", Uuid::new_v4());
        let preimage_path = directory.join(&filename);
        let staged_stamp =
            file_stamp(staged.as_file()).map_err(|error| backup_error(path, error))?;
        let transaction = Transaction {
            previous,
            retained: count,
            phase: Phase::Prepared,
            preimage: Generation {
                file: filename,
                sha256: original.sha256.clone(),
                identity: Identity::from(&staged_stamp),
            },
            original,
            replacement,
            temporary: name,
            staged_preimage: staged
                .path()
                .file_name()
                .unwrap()
                .to_string_lossy()
                .into_owned(),
        };
        // Publish the journal before promoting the preimage. A crash in this
        // interval leaves the original and history intact and is an abort.
        let journal_stamp = write_record(&directory.join(PENDING), &transaction, None)
            .map_err(|error| backup_error(path, error))?;
        let staged_result = fault(Step::PromotePreimage)
            .and_then(|_| {
                staged
                    .persist_noclobber(&preimage_path)
                    .map_err(|failure| failure.error)
            })
            .and_then(|_| sync_directory(directory));
        if let Err(error) = staged_result {
            let _ = finish(
                directory,
                transaction,
                journal_stamp,
                Phase::Aborted,
                &mut |_| Ok(()),
            );
            return Err(backup_error(path, error));
        }
        Ok((temporary, transaction, journal_stamp))
    };

    let (temporary, transaction, journal_stamp) = prepare(fault)?;
    let result = persist_checked(
        temporary,
        path,
        || {
            fault(Step::BeforeReplace)?;
            verify_destination(path, destination, &transaction.original)
        },
        std::thread::sleep,
        cfg!(windows),
    );
    if let Err((error, temporary)) = result {
        // Keep the staged path available as precommit evidence if cleanup fails.
        // The journal owns this exact temporary file from this point forward.
        let _ = temporary.keep();
        if let Err(cleanup) = finish(
            directory,
            transaction,
            journal_stamp,
            Phase::Aborted,
            &mut |_| Ok(()),
        ) {
            return Err(SaveError::Io(format!(
                "{error:?}. {}",
                recovery_warning(path, cleanup)
            )));
        }
        return Err(error);
    }

    let finalized = fault(Step::AfterReplace).and_then(|_| {
        finish(
            directory,
            transaction,
            journal_stamp,
            Phase::Committed,
            fault,
        )
    });
    Ok(finalized
        .err()
        .map(|error| format!("The document was saved. {}", recovery_warning(path, error))))
}

fn run_write(
    root: &Path,
    path: &Path,
    content: &str,
    destination: SaveDestination<'_>,
    count: u8,
    fault: Fault<'_>,
) -> Result<SaveOutcome, SaveError> {
    check_destination(root, path)?;
    if count > MAX_GENERATIONS {
        return Err(SaveError::Io(
            "Choose a backup generation count between 0 and 10.".into(),
        ));
    }
    let unchanged = match &destination {
        SaveDestination::Owned(expected) => expected == &content,
        SaveDestination::SaveAs(token) => {
            if token.path != path {
                return Err(SaveError::Io("The Save As destination changed after confirmation. Choose the destination again.".into()));
            }
            token
                .file
                .as_ref()
                .is_some_and(|entry| entry.sha256 == hex_digest(content.as_bytes()))
        }
    };
    let existing = match &destination {
        SaveDestination::Owned(_) => true,
        SaveDestination::SaveAs(token) => token.exists(),
    };
    let enabled = count > 0 && existing && !unchanged;
    let directory = root.join(history_key(path));
    // Serialize with enabled saves whenever the store is reachable. An
    // unavailable store has no authority over a disabled save unless a
    // pending record for this destination is visible.
    let pending = check_private_dir(root).is_ok()
        && check_private_dir(&directory).is_ok()
        && exists(&directory.join(PENDING)).unwrap_or(false);
    let _lock = match lock_store(root, enabled) {
        Ok(lock) => lock,
        Err(error) if enabled || pending || error.kind() == io::ErrorKind::WouldBlock => {
            return Err(backup_error(path, error));
        }
        Err(_) => None,
    };
    if _lock.is_some()
        && check_private_dir(&directory).is_ok()
        && exists(&directory.join(PENDING)).map_err(|error| backup_error(path, error))?
    {
        reconcile_history(&directory, fault).map_err(|error| backup_error(path, error))?;
    }
    let warning = match &destination {
        SaveDestination::Owned(expected) if unchanged => {
            verify_baseline(path, expected)?;
            None
        }
        SaveDestination::SaveAs(token) if enabled => {
            let original = token.file.as_ref().unwrap();
            verify_destination(path, &destination, original)?;
            backup_write(&directory, path, content, &destination, count, fault)?
        }
        _ if enabled => backup_write(&directory, path, content, &destination, count, fault)?,
        SaveDestination::Owned(expected) => {
            write(path, content, Some(expected))?;
            None
        }
        SaveDestination::SaveAs(token) => {
            if let Some(original) = token.file.as_ref() {
                if unchanged {
                    verify_destination(path, &destination, original)?;
                } else {
                    let temporary = stage_write(path, content, true)?;
                    persist_checked(
                        temporary,
                        path,
                        || verify_destination(path, &destination, original),
                        std::thread::sleep,
                        cfg!(windows),
                    )
                    .map_err(|(error, _)| error)?;
                }
            } else {
                super::write_copy(path, content)?;
            }
            None
        }
    };
    Ok(SaveOutcome {
        path: path.to_string_lossy().into_owned(),
        backup_warning: warning,
    })
}

pub fn write_explicit(
    root: &Path,
    path: &Path,
    content: &str,
    destination: SaveDestination<'_>,
    count: u8,
) -> Result<SaveOutcome, SaveError> {
    run_write(root, path, content, destination, count, &mut |_| Ok(()))
}

#[cfg(test)]
mod tests;
