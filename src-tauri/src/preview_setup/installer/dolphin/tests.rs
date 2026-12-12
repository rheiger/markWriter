use super::*;
use serde_json::{json, Value};
use std::future::ready;

const DEB: &[u8] = b"fixture bytes, never executed";

fn record(target: Target) -> Value {
    json!({
        "schemaVersion": 1, "version": VERSION, "component": target.component(),
        "asset": { "name": target.dolphin_name(), "size": DEB.len(), "sha256": digest(DEB) },
        "acceptance": { "passed": true, "assetSha256": digest(DEB) },
    })
}

fn sums(target: Target, record: &[u8]) -> Vec<u8> {
    format!(
        "{}  {}\n{}  {}.preview.json\n",
        digest(DEB),
        target.dolphin_name(),
        digest(record),
        target.component()
    )
    .into_bytes()
}

#[tokio::test]
async fn downloads_only_expected_assets_for_the_exact_running_release_and_architecture() {
    for (target, distro, component) in [
        (Target::Debian13, "debian-13", "dolphin-debian"),
        (Target::Ubuntu2604, "ubuntu-26.04", "dolphin"),
    ] {
        let name = format!("MarkWriter-{VERSION}-{distro}-x64-dolphin-preview.deb");
        let json = serde_json::to_vec(&record(target)).unwrap();
        let mut requests = vec![];
        let package = fetch(target, |asset, limit| {
            let bytes = match requests.len() {
                0 => sums(target, &json),
                1 => json.clone(),
                2 => DEB.to_vec(),
                _ => unreachable!(),
            };
            assert!(bytes.len() <= limit);
            requests.push(asset);
            ready(Ok(bytes))
        })
        .await
        .unwrap();
        assert_eq!(
            requests,
            ["SHA256SUMS", &format!("{component}.preview.json"), &name]
        );
        assert_eq!(package.name, name);
        assert_eq!(package.bytes, DEB);
    }
}

#[tokio::test]
async fn wrong_distribution_version_checksum_or_test_receipt_cannot_reach_the_handler() {
    let target = Target::Debian13;
    let original = record(target);
    for (key, value) in [
        ("component", json!("dolphin")),
        ("version", json!("0.1.0")),
        ("schemaVersion", json!(2)),
    ] {
        let mut modified = original.clone();
        modified[key] = value;
        let data = serde_json::to_vec(&modified).unwrap();
        assert_eq!(manifest(target, &sums(target, &data), &data), Err(wrong()));
    }
    for (key, value) in [
        ("/asset/size", json!(DEB_LIMIT + 1)),
        ("/acceptance/passed", json!(false)),
        ("/asset/sha256", json!("changed")),
    ] {
        let mut modified = original.clone();
        *modified.pointer_mut(key).unwrap() = value;
        let data = serde_json::to_vec(&modified).unwrap();
        assert_eq!(
            manifest(target, &sums(target, &data), &data),
            Err(invalid())
        );
    }
    let data = serde_json::to_vec(&original).unwrap();
    let checksums = sums(target, &data);
    assert_eq!(manifest(target, &checksums, b"modified"), Err(invalid()));
    assert_eq!(
        manifest(target, &checksums.repeat(2), &data),
        Err(invalid())
    );
    let mut responses = [checksums, data, vec![0; DEB.len()]].into_iter();
    assert_eq!(
        fetch(target, |_, _| ready(Ok(responses.next().unwrap())))
            .await
            .err(),
        Some(invalid())
    );
    assert_eq!(
        fetch(target, |_, _| ready(Err(unavailable()))).await.err(),
        Some(unavailable())
    );
    check_fields(format!("{DOLPHIN_PACKAGE}\tamd64\t{VERSION}").as_bytes()).unwrap();
    for fields in [
        format!("another-package\tamd64\t{VERSION}"),
        format!("{DOLPHIN_PACKAGE}\tarm64\t{VERSION}"),
        format!("{DOLPHIN_PACKAGE}\tamd64\t0.1.0"),
    ] {
        assert_eq!(check_fields(fields.as_bytes()), Err(wrong()));
    }
}

#[test]
fn repeated_download_is_safe_and_a_changed_cache_or_link_blocks_handoff() {
    let root = tempfile::tempdir().unwrap();
    let folder = root.path().canonicalize().unwrap().join("cache");
    let package = Verified {
        name: Target::Debian13.dolphin_name(),
        bytes: DEB.to_vec(),
    };
    let path = cache(&folder, &package).unwrap();
    let staged = || Staged {
        path: path.clone(),
        digest: digest(DEB),
    };
    assert_eq!(cache(&folder, &package).unwrap(), path);
    assert_eq!(checked_path(staged()).unwrap(), path);
    fs::write(&path, "modified").unwrap();
    assert_eq!(checked_path(staged()).unwrap_err(), invalid());
    assert_eq!(cache(&folder, &package).unwrap_err(), invalid());
    assert_eq!(fs::read(&path).unwrap(), b"modified");
    fs::remove_file(&path).unwrap();
    let external = folder.join("external");
    fs::write(&external, DEB).unwrap();
    std::os::unix::fs::symlink(&external, &path).unwrap();
    assert!(checked_path(staged()).is_err());
    assert!(cache(&folder, &package).is_err());
    assert_eq!(fs::read(&external).unwrap(), DEB);
}

#[tokio::test]
async fn maps_only_real_exit_codes_and_bounds_local_metadata() {
    let failure = run(
        &mut Command::new("/usr/bin/false"),
        FailureStep::InstallPackage,
    )
    .await
    .unwrap_err();
    assert_eq!(failure.reason, FailureReason::OperationFailed);
    assert_eq!(failure.exit_status, Some(1));
    let missing = tempfile::tempdir().unwrap();
    let failure = run(
        &mut Command::new(missing.path().join("absent")),
        FailureStep::InstallPackage,
    )
    .await
    .unwrap_err();
    assert_eq!(failure.reason, FailureReason::DependencyUnavailable);
    assert_eq!(failure.exit_status, None);
    let long = "X".repeat(1025);
    assert!(run(
        Command::new("/usr/bin/printf").arg(long),
        FailureStep::VerifyPackage
    )
    .await
    .is_err());
}
