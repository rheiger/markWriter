//! Resolve one release asset from a fixed origin and verify it before handing it
//! to the desktop. Checksums protect delivery integrity, not publisher identity.
use super::*;
use crate::sample_download::{client, expected_digest};
use sha2::{Digest, Sha256};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio::time::timeout;

const RECORD_LIMIT: usize = 32 * 1024;
const DEB_LIMIT: usize = 8 * 1024 * 1024;

impl Target {
    pub(super) fn dolphin_name(self) -> String {
        let distro = match self {
            Self::Debian13 => "debian-13",
            Self::Ubuntu2604 => "ubuntu-26.04",
        };
        format!("MarkWriter-{VERSION}-{distro}-x64-dolphin-preview.deb")
    }

    fn component(self) -> &'static str {
        match self {
            Self::Debian13 => "dolphin-debian",
            Self::Ubuntu2604 => "dolphin",
        }
    }
}

pub(super) struct Verified {
    name: String,
    bytes: Vec<u8>,
}

fn invalid() -> Diagnostic {
    failure(
        FailureStep::VerifyPackage,
        FailureReason::VerificationFailed,
    )
}

fn unavailable() -> Diagnostic {
    failure(
        FailureStep::LocatePackage,
        FailureReason::NetworkUnavailable,
    )
}

fn wrong() -> Diagnostic {
    failure(FailureStep::VerifyPackage, FailureReason::WrongPackage)
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

async fn receive(
    client: &reqwest::Client,
    name: &str,
    limit: usize,
) -> Result<Vec<u8>, Diagnostic> {
    let url = format!("https://github.com/rheiger/markWriter/releases/download/v{VERSION}/{name}");
    let mut response = client.get(url).send().await.map_err(|error| {
        if error.is_redirect() {
            invalid()
        } else {
            unavailable()
        }
    })?;
    match response.status() {
        reqwest::StatusCode::OK => {}
        reqwest::StatusCode::NOT_FOUND | reqwest::StatusCode::GONE => {
            return Err(failure(
                FailureStep::LocatePackage,
                FailureReason::DependencyUnavailable,
            ));
        }
        _ => return Err(unavailable()),
    }
    let size = response.content_length();
    if size.is_some_and(|size| size > limit as u64) {
        return Err(invalid());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| unavailable())? {
        if chunk.len() > limit - bytes.len() {
            return Err(invalid());
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.is_empty() || size.is_some_and(|size| size != bytes.len() as u64) {
        return Err(invalid());
    }
    Ok(bytes)
}

fn manifest(target: Target, sums: &[u8], record: &[u8]) -> Result<(String, usize), Diagnostic> {
    let manifest_name = format!("{}.preview.json", target.component());
    let name = target.dolphin_name();
    let checksum = |name| expected_digest(sums, name).map_err(|_| invalid());
    let expected = checksum(&name)?;
    if digest(record) != checksum(&manifest_name)? {
        return Err(invalid());
    }
    let json: serde_json::Value = serde_json::from_slice(record).map_err(|_| invalid())?;
    let asset = &json["asset"];
    let acceptance = &json["acceptance"];
    if json["schemaVersion"] != 1
        || json["version"] != VERSION
        || json["component"] != target.component()
        || asset["name"] != name
    {
        return Err(wrong());
    }
    if asset["sha256"] != expected
        || acceptance["passed"] != true
        || acceptance["assetSha256"] != expected
    {
        return Err(invalid());
    }
    let size = asset["size"]
        .as_u64()
        .filter(|&size| (1..=DEB_LIMIT as u64).contains(&size))
        .ok_or_else(invalid)?;
    Ok((expected, size as usize))
}

async fn fetch<F, Fut>(target: Target, mut get: F) -> Result<Verified, Diagnostic>
where
    F: FnMut(String, usize) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<u8>, Diagnostic>>,
{
    let sums = get("SHA256SUMS".into(), RECORD_LIMIT).await?;
    let record = get(format!("{}.preview.json", target.component()), RECORD_LIMIT).await?;
    let (expected, size) = manifest(target, &sums, &record)?;
    let name = target.dolphin_name();
    let bytes = get(name.clone(), size).await?;
    if bytes.len() != size || digest(&bytes) != expected {
        return Err(invalid());
    }
    Ok(Verified { name, bytes })
}

pub(super) async fn download(target: Target) -> Result<Verified, Diagnostic> {
    let client = &client().map_err(|_| unavailable())?;
    timeout(
        Duration::from_secs(45),
        fetch(target, |name, limit| async move {
            receive(client, &name, limit).await
        }),
    )
    .await
    .map_err(|_| unavailable())?
}

async fn run(command: &mut Command, step: FailureStep) -> Result<Vec<u8>, Diagnostic> {
    // Keep GIO detached from stdout/stderr so the launched GUI cannot hold our
    // pipes open. Only dpkg-deb returns data, limited to the three short fields.
    let (status, fields) = timeout(Duration::from_secs(15), async {
        let stdout = if step == FailureStep::VerifyPackage {
            Stdio::piped()
        } else {
            Stdio::null()
        };
        let mut child = command
            .kill_on_drop(true)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .stdout(stdout)
            .spawn()?;
        let mut fields = Vec::new();
        if let Some(stdout) = child.stdout.take() {
            stdout.take(1025).read_to_end(&mut fields).await?;
            if fields.len() > 1024 {
                return Err(io::Error::other("Package metadata too long"));
            }
        }
        Ok::<_, io::Error>((child.wait().await?, fields))
    })
    .await
    .map_err(|_| failure(step, FailureReason::OperationFailed))?
    .map_err(|e| io_failure(step, e))?;
    if !status.success() {
        return Err(Diagnostic {
            step,
            reason: if step == FailureStep::VerifyPackage {
                FailureReason::WrongPackage
            } else {
                FailureReason::OperationFailed
            },
            exit_status: status.code().and_then(|code| u8::try_from(code).ok()),
        });
    }
    Ok(fields)
}

fn check_fields(fields: &[u8]) -> Result<(), Diagnostic> {
    if fields == format!("{DOLPHIN_PACKAGE}\tamd64\t{VERSION}").as_bytes() {
        Ok(())
    } else {
        Err(wrong())
    }
}

fn cache(folder: &Path, package: &Verified) -> Result<PathBuf, Diagnostic> {
    let error = |e| io_failure(FailureStep::VerifyPackage, e);
    user_directory(folder).map_err(error)?;
    let path = folder.join(&package.name);
    if let Err(e) = place_once(folder, &package.name, &package.bytes) {
        if e.kind() != io::ErrorKind::AlreadyExists {
            return Err(error(e));
        }
    }
    // Never overwrite another file, even when re-downloading the same release.
    if read_bounded(&path, DEB_LIMIT).map_err(|_| invalid())? != package.bytes {
        return Err(invalid());
    }
    Ok(path)
}

pub(super) struct Staged {
    path: PathBuf,
    digest: String,
}

pub(super) async fn stage(folder: PathBuf, package: Verified) -> Result<Staged, Diagnostic> {
    let expected = digest(&package.bytes);
    let path = tauri::async_runtime::spawn_blocking(move || cache(&folder, &package))
        .await
        .map_err(|_| invalid())??;
    let fields = run(
        Command::new("/usr/bin/dpkg-deb")
            .args([
                "--show",
                "--showformat=${Package}\\t${Architecture}\\t${Version}",
            ])
            .arg(&path),
        FailureStep::VerifyPackage,
    )
    .await?;
    check_fields(&fields)?;
    Ok(Staged {
        path,
        digest: expected,
    })
}

fn checked_path(package: Staged) -> Result<PathBuf, Diagnostic> {
    let meta = fs::symlink_metadata(&package.path).map_err(|_| invalid())?;
    // SAFETY: getuid takes no arguments and returns the process's real user ID.
    if meta.uid() != unsafe { libc::getuid() }
        || meta.mode() & 0o022 != 0
        || digest(&read_bounded(&package.path, DEB_LIMIT).map_err(|_| invalid())?) != package.digest
    {
        return Err(invalid());
    }
    Ok(package.path)
}

pub(super) async fn launch(package: Option<Staged>) -> Result<(), Diagnostic> {
    // GIO resolves the desktop's configured apt: / DEB handler. Never pass a
    // webview-supplied path, shell string or user document.
    let package = match package {
        Some(package) => tauri::async_runtime::spawn_blocking(move || checked_path(package))
            .await
            .map_err(|_| invalid())??,
        None => PathBuf::from("apt:gnome-sushi"),
    };
    run(
        Command::new("/usr/bin/gio").arg("open").arg(package),
        FailureStep::InstallPackage,
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests;
