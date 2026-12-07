use super::*;
use std::fs;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

fn put16(buffer: &mut [u8], offset: usize, value: u16) {
    buffer[offset..offset + 2].copy_from_slice(&value.to_le_bytes());
}

fn put32(buffer: &mut [u8], offset: usize, value: u32) {
    buffer[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
}

fn fixture_zip(names: &[&str]) -> Vec<u8> {
    let mut zip = Vec::new();
    let mut directory = Vec::new();
    for name in names {
        let payload = b"synthetic sample";
        let crc = crc32fast::hash(payload);
        let len = payload.len() as u32;
        let mut local = [0; 30];
        local[..4].copy_from_slice(b"PK\x03\x04");
        put32(&mut local, 14, crc);
        put32(&mut local, 18, len);
        put32(&mut local, 22, len);
        put16(&mut local, 26, name.len() as u16);
        let mut entry = [0; 46];
        entry[..4].copy_from_slice(b"PK\x01\x02");
        put32(&mut entry, 16, crc);
        put32(&mut entry, 20, len);
        put32(&mut entry, 24, len);
        put16(&mut entry, 28, name.len() as u16);
        put32(&mut entry, 42, zip.len() as u32);
        zip.extend(local);
        zip.extend_from_slice(name.as_bytes());
        zip.extend(payload);
        directory.extend(entry);
        directory.extend_from_slice(name.as_bytes());
    }
    let mut end = [0; 22];
    end[..4].copy_from_slice(b"PK\x05\x06");
    put16(&mut end, 8, names.len() as u16);
    put16(&mut end, 10, names.len() as u16);
    put32(&mut end, 12, directory.len() as u32);
    put32(&mut end, 16, zip.len() as u32);
    zip.extend(directory);
    zip.extend(end);
    zip
}

#[test]
fn official_release_and_redirect_policy() {
    assert_eq!(
        crate::update_policy::asset_url("v2.32.3", &sample_filename("2.32.3")),
        "https://github.com/rheiger/markWriter/releases/download/v2.32.3/MarkWriter-2.32.3-samples.zip",
    );
    for url in [
        "https://release-assets.githubusercontent.com/path?signature=example",
        "https://objects.githubusercontent.com/path",
    ] {
        assert!(allowed_redirect(&Url::parse(url).unwrap()), "{url}");
    }
    for url in [
        "https://github.com/another/repo",
        "http://release-assets.githubusercontent.com/path",
        "https://release-assets.githubusercontent.com:444/path",
        "https://release-assets.githubusercontent.com.example.org/path",
        "https://user@release-assets.githubusercontent.com/path",
        "https://127.0.0.1/archive.zip",
    ] {
        assert!(!allowed_redirect(&Url::parse(url).unwrap()), "{url}");
    }
}

#[test]
fn checksum_requires_one_exact_well_formed_row() {
    let name = sample_filename(VERSION);
    let value = "AB".repeat(32);
    let checksums = format!(
        "{value}  a-{name}\r\n{value} *{name}\r\n{value}  {name}.part\r\n",
    );
    assert_eq!(expected_digest(checksums.as_bytes(), &name).unwrap(), value.to_ascii_lowercase());
    for checksums in [
        format!("{}  {name}\n", "zz".repeat(32)),
        format!("{value}  wrong-{name}\n"),
        format!("{value}  {name}\n{value} *{name}\n"),
        format!("{value}  {name}/extra\n"),
    ] {
        assert_eq!(expected_digest(checksums.as_bytes(), &name).unwrap_err(), CHECKSUM_ERROR);
    }
}

#[test]
fn checks_layout_crc_and_case_folded_safe_entry_names() {
    let mut zip = fixture_zip(&["LICENSE", "README.md", ".dockerignore", "Dockerfile"]);
    assert!(stored_zip_layout(&zip).is_some());
    assert!(stored_zip_layout(&zip[..zip.len() - 1]).is_none());
    zip[30 + "LICENSE".len()] ^= 1;
    assert!(stored_zip_layout(&zip).is_none());
    for name in ["../unwanted", "/absolute", "..", "readme.MD", "a\\b"] {
        assert!(stored_zip_layout(&fixture_zip(&["LICENSE", "README.md", name])).is_none());
    }
}

#[test]
fn jobs_are_app_wide_and_cancellation_is_scoped_and_linearized() {
    let state = DownloadState::default();
    let first_id = uuid::Uuid::new_v4();
    let next_id = uuid::Uuid::new_v4();
    let first = state.acquire("main", first_id).unwrap();
    assert!(state.acquire("editor-1", next_id).is_err());
    assert!(!state.cancel("editor-1", first_id));
    assert!(!state.cancel("main", next_id));
    assert!(state.cancel("main", first_id));
    assert!(!state.cancel("main", first_id));
    assert_eq!(first.cancellation.begin_placement().unwrap_err(), CANCELLED);
    drop(first);
    let next = state.acquire("editor-1", next_id).unwrap();
    assert!(next.cancellation.begin_placement().is_ok());
    assert!(!state.cancel("editor-1", next_id));
}

#[test]
fn placement_preserves_prior_files_and_discards_staging_on_failure() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("samples.zip");
    let bytes = fixture_zip(&["LICENSE", "README.md", "example.md"]);
    let absent = observe(&path).unwrap();
    fs::write(&path, b"outside writer created a file").unwrap();
    assert_eq!(place_archive(&path, &absent, &bytes, &Cancellation::default()).unwrap_err(), DESTINATION_CHANGED);
    let prior = observe(&path).unwrap();
    let cancel = Cancellation::default();
    cancel.request();
    assert_eq!(place_archive(&path, &prior, &bytes, &cancel).unwrap_err(), CANCELLED);
    assert_eq!(fs::read(&path).unwrap(), b"outside writer created a file");

    fs::write(&path, b"outside writer replaced the file").unwrap();
    assert_eq!(place_archive(&path, &prior, &bytes, &Cancellation::default()).unwrap_err(), DESTINATION_CHANGED);
    assert_eq!(fs::read(&path).unwrap(), b"outside writer replaced the file");
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);

    place_archive(&path, &observe(&path).unwrap(), &bytes, &Cancellation::default()).unwrap();
    assert_eq!(fs::read(&path).unwrap(), bytes);
    let missing_folder = dir.path().join("missing").join("sample.zip");
    let prior = observe(&missing_folder).unwrap();
    assert_eq!(place_archive(&missing_folder, &prior, &bytes, &Cancellation::default()).unwrap_err(), IO_ERROR);
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
}

async fn scripted_http(responses: Vec<(String, Vec<u8>)>) -> (String, tokio::task::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let task = tokio::spawn(async move {
        for (header, body) in responses {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            let mut buffer = [0u8; 512];
            while !request.ends_with(b"\r\n\r\n") {
                let got = stream.read(&mut buffer).await.unwrap();
                assert!(got > 0 && request.len() < 4096);
                request.extend_from_slice(&buffer[..got]);
            }
            stream.write_all(header.as_bytes()).await.unwrap();
            stream.write_all(&body).await.unwrap();
        }
    });
    (origin, task)
}

fn response(body: Vec<u8>) -> (String, Vec<u8>) {
    (format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()), body)
}

fn test_client() -> Client {
    Client::builder().no_proxy().timeout(Duration::from_secs(4)).build().unwrap()
}

#[tokio::test]
async fn downloads_exact_checksum_and_archive_bytes_and_rejects_integrity_failures() {
    let filename = sample_filename(VERSION);
    let input = fixture_zip(&["LICENSE", "README.md", "example.md"]);
    for (archive, expected, error) in [
        (input.clone(), input.clone(), None),
        (input.clone(), vec![0], Some("published SHA-256")),
        (vec![0], vec![0], Some("not a valid MarkWriter sample ZIP")),
    ] {
        let sums = format!("{:x}  {filename}\n", Sha256::digest(&expected));
        let (origin, server) = scripted_http(vec![response(sums.into_bytes()), response(archive.clone())]).await;
        let mut counters = Vec::new();
        let result = verified_archive(
            &test_client(),
            &format!("{origin}/{filename}"),
            &format!("{origin}/SHA256SUMS"),
            &filename,
            |received, total| counters.push((received, total)),
        ).await;
        if let Some(error) = error {
            assert!(result.unwrap_err().contains(error));
        } else {
            assert_eq!(result.unwrap(), archive);
            assert_eq!(counters.first(), Some(&(0, Some(archive.len() as u64))));
            assert_eq!(counters.last(), Some(&(archive.len(), Some(archive.len() as u64))));
        }
        server.await.unwrap();
    }
}

#[tokio::test]
async fn transfer_reports_missing_truncated_over_limit_and_timeout_responses() {
    for (header, body, expected) in [
        ("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", b"".as_slice(), "unavailable"),
        ("HTTP/1.1 200 OK\r\nContent-Length: 99\r\nConnection: close\r\n\r\n", b"short".as_slice(), "size limit"),
        ("HTTP/1.1 200 OK\r\nContent-Length: 16\r\nConnection: close\r\n\r\n", b"short".as_slice(), "before all bytes"),
        ("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n", b"payload with no length header".as_slice(), "size limit"),
    ] {
        let (origin, server) = scripted_http(vec![(header.to_owned(), body.to_vec())]).await;
        assert!(receive(&test_client(), &origin, 16, |_, _| {}).await.unwrap_err().contains(expected));
        server.await.unwrap();
    }
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let client = Client::builder().no_proxy().timeout(Duration::from_millis(75)).build().unwrap();
    let (result, stream) = tokio::join!(receive(&client, &url, 16, |_, _| {}), listener.accept());
    assert!(stream.is_ok());
    assert!(result.unwrap_err().contains("timed out"));
}
