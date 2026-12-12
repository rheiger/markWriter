use super::*;
use serde_json::{json, Value};
use std::{future::ready, sync::Mutex};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

fn release(index: usize) -> Value {
    json!({"id": index + 1, "tag_name": format!("v2.0.{index}"), "draft": false, "prerelease": false})
}

fn link_headers(page: usize, last: usize) -> header::HeaderMap {
    let link = |number, relation| {
        format!("<{API_ORIGIN}{RELEASES_ID_PATH}?per_page={PAGE_SIZE}&page={number}>; rel=\"{relation}\"")
    };
    let mut parts = Vec::new();
    if page > 1 {
        parts.push(link(page - 1, "prev"));
        parts.push(link(1, "first"));
    }
    if page < last {
        parts.push(link(page + 1, "next"));
        parts.push(link(last, "last"));
    }
    let mut headers = header::HeaderMap::new();
    if !parts.is_empty() {
        headers.insert(header::LINK, parts.join(", ").parse().unwrap());
    }
    headers
}

fn json_page(entries: &[Value], page: usize, last: usize) -> ReleasePage {
    ReleasePage {
        releases: serde_json::from_value(json!(entries)).unwrap(),
        links: PageLinks::parse(&link_headers(page, last), page).unwrap(),
        bytes: serde_json::to_vec(entries).unwrap().len(),
    }
}

fn entries_on_page(entries: &[Value], page: usize) -> &[Value] {
    let start = (page - 1) * PAGE_SIZE;
    let end = (start + PAGE_SIZE).min(entries.len());
    entries.get(start..end).unwrap_or_default()
}

#[tokio::test]
async fn traverses_empty_and_full_boundaries_and_more_than_100_releases() {
    for (count, expected_requests) in [
        (0, vec![1]),
        (1, vec![1]),
        (9, vec![1]),
        (10, vec![1, 2, 1]),
        (11, vec![1, 2, 1]),
        (20, vec![1, 2, 1]),
        (46, (1..=5).chain([1]).collect()),
        (99, (1..=10).chain([1]).collect()),
        (100, (1..=10).chain([1]).collect()),
        (101, (1..=11).chain([1]).collect()),
        (199, (1..=20).chain([1]).collect()),
        (200, (1..=20).chain([1]).collect()),
        (201, vec![1]),
    ] {
        let entries: Vec<_> = (0..count).map(release).collect();
        let mut requested = Vec::new();
        let outcome = discover(
            "1.0.0",
            InstallerPlatform::Unsupported,
            DISCOVERY_TIMEOUT,
            |page, _| {
                requested.push(page);
                ready(Ok(json_page(
                    entries_on_page(&entries, page),
                    page,
                    count.div_ceil(PAGE_SIZE),
                )))
            },
        )
        .await;
        assert_eq!(requested, expected_requests, "count={count}");
        match count {
            0 | 201 => assert_eq!(outcome, UpdateCheckResult::Incomplete),
            _ => assert!(
                matches!(outcome, UpdateCheckResult::Available { version, .. }
                if version == format!("2.0.{}", count - 1))
            ),
        }
    }
}

fn wire_headers(headers: &header::HeaderMap) -> String {
    headers
        .iter()
        .map(|(name, value)| format!("{name}: {}\r\n", value.to_str().unwrap()))
        .collect()
}

// One isolated loopback request exercises reqwest's actual body framing and
// status handling. Production requests always use the fixed HTTPS endpoint.
async fn http_response(status: &str, headers: &str, wire_body: Vec<u8>) -> Response {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let head = format!("HTTP/1.1 {status}\r\n{headers}Connection: close\r\n\r\n");
    tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut received = Vec::new();
        let mut buf = [0; 512];
        while !received.ends_with(b"\r\n\r\n") {
            let read = socket.read(&mut buf).await.unwrap();
            assert!(read > 0 && received.len() < 8192);
            received.extend_from_slice(&buf[..read]);
        }
        socket.write_all(head.as_bytes()).await.unwrap();
        // Size checks may close the client before the fixture finishes sending.
        if socket.write_all(&wire_body).await.is_ok() {
            let _ = socket.shutdown().await;
        }
    });
    Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(2))
        .build()
        .unwrap()
        .get(format!("http://{addr}/test"))
        .send()
        .await
        .unwrap()
}

async fn length_response(status: &str, headers: &str, body: Vec<u8>) -> Response {
    let headers = format!("{headers}Content-Length: {}\r\n", body.len());
    http_response(status, &headers, body).await
}

fn chunked(body: &[u8]) -> Vec<u8> {
    let mut wire = Vec::new();
    for part in body.chunks(32 * 1024) {
        wire.extend_from_slice(format!("{:x}\r\n", part.len()).as_bytes());
        wire.extend_from_slice(part);
        wire.extend_from_slice(b"\r\n");
    }
    wire.extend_from_slice(b"0\r\n\r\n");
    wire
}

#[tokio::test]
async fn both_body_framings_accept_exactly_the_byte_limit() {
    // Trailing JSON whitespace fills the page to the exact response budget.
    let mut body = b"[]".to_vec();
    body.resize(MAX_PAGE_BYTES, b' ');
    let declared = length_response("200 OK", "", body.clone()).await;
    let streamed = http_response("200 OK", "Transfer-Encoding: chunked\r\n", chunked(&body)).await;
    for framed in [declared, streamed] {
        let page = decode_page(framed, 1, MAX_PAGE_BYTES).await.unwrap();
        assert_eq!(page.bytes, MAX_PAGE_BYTES);
        assert!(page.releases.is_empty());
    }
}

#[tokio::test]
async fn old_length_guards_reject_the_same_history_that_pagination_accepts() {
    let padding = "x".repeat(24_000);
    let mut entries: Vec<_> = (0..46)
        .rev()
        .map(|index| {
            let mut item = release(index);
            item["body"] = json!(padding);
            item
        })
        .collect();
    // The highest stable version appears on the last page. Higher invalid,
    // draft and prerelease versions must not displace it.
    entries[0]["tag_name"] = json!("v999.0.0-beta");
    entries[1]["tag_name"] = json!("v998.0.0");
    entries[1]["draft"] = json!(true);
    entries[2]["tag_name"] = json!("v997.0.0");
    entries[2]["prerelease"] = json!(true);
    entries[45]["tag_name"] = json!("v3.14.15");
    let asset_name = "MarkWriter-3.14.15-macos-arm64.dmg";
    let expected_url = asset_url("v3.14.15", asset_name);
    entries[45]["assets"] =
        json!([{"name": asset_name, "state": "uploaded", "browser_download_url": expected_url}]);

    let old_body = serde_json::to_vec(&entries).unwrap();
    assert!(old_body.len() > MAX_PAGE_BYTES);
    let declared = length_response("200 OK", "", old_body.clone()).await;
    assert_eq!(declared.content_length(), Some(old_body.len() as u64));
    assert_eq!(
        read_body(declared, MAX_PAGE_BYTES).await,
        Err(BodyError::DeclaredTooLarge)
    );
    let streamed = http_response(
        "200 OK",
        "Transfer-Encoding: chunked\r\n",
        chunked(&old_body),
    )
    .await;
    assert_eq!(streamed.content_length(), None);
    assert_eq!(
        read_body(streamed, MAX_PAGE_BYTES).await,
        Err(BodyError::StreamTooLarge)
    );

    let mut pages = Vec::new();
    let releases = complete_release_list(|page, limit| {
        pages.push(page);
        let data = serde_json::to_vec(entries_on_page(&entries, page)).unwrap();
        let headers = wire_headers(&link_headers(page, entries.len().div_ceil(PAGE_SIZE)));
        async move {
            let response = length_response("200 OK", &headers, data).await;
            decode_page(response, page, limit).await
        }
    })
    .await
    .unwrap();
    assert_eq!(pages, [1, 2, 3, 4, 5, 1]);
    assert_eq!(releases.len(), 46);
    assert_eq!(
        decide("2.35.10", InstallerPlatform::MacosArm64, &releases),
        Ok(UpdateCheckResult::Available {
            current_version: "2.35.10".into(),
            version: "3.14.15".into(),
            release_page_url: release_page_url("v3.14.15"),
            installer: Installer::Available { url: expected_url },
        })
    );
    for version in ["3.14.15", "3.14.16"] {
        assert_eq!(
            decide(version, InstallerPlatform::MacosArm64, &releases),
            Ok(UpdateCheckResult::Current {
                version: version.into()
            })
        );
    }
}

#[test]
fn only_local_page_numbers_can_construct_requests() {
    let client = release_client().unwrap();
    let request = release_request(&client, 7).build().unwrap();
    assert_eq!(
        request.url().as_str(),
        "https://api.github.com/repos/rheiger/markWriter/releases?per_page=10&page=7"
    );
    assert_eq!(
        request.headers()[header::ACCEPT],
        "application/vnd.github+json"
    );
    assert!(!request.headers().contains_key(header::AUTHORIZATION));

    for target in [
        "http://api.github.com/repos/rheiger/markWriter/releases?per_page=10&page=2",
        "https://api.github.com.example.invalid/repos/rheiger/markWriter/releases?per_page=10&page=2",
        "https://api.github.com@other.invalid/repos/rheiger/markWriter/releases?per_page=10&page=2",
        "https://api.github.com:443/repos/rheiger/markWriter/releases?per_page=10&page=2",
        "https://api.github.com/repos/rheiger/other/releases?per_page=10&page=2",
        "https://api.github.com/repositories/123/releases?per_page=10&page=2",
        "https://api.github.com/repos/rheiger/markWriter/releases?per_page=10&page=1",
        "https://api.github.com/repos/rheiger/markWriter/releases?per_page=10&page=3",
        "https://api.github.com/repos/rheiger/markWriter/releases?per_page=11&page=2",
        "https://api.github.com/repos/rheiger/markWriter/releases?per_page=10&page=2&page=3",
        "https://api.github.com/repos/rheiger/markWriter/releases?per_page=10&page=02",
        "https://api.github.com/repos/rheiger/markWriter/releases?per_page=10&page=2#elsewhere",
    ] {
        let mut headers = header::HeaderMap::new();
        headers.insert(header::LINK, format!("<{target}>; rel=\"next\"").parse().unwrap());
        assert_eq!(PageLinks::parse(&headers, 1), Err(DiscoveryError::Incomplete), "target={target}");
    }
    let mut headers = header::HeaderMap::new();
    headers.insert(
        header::LINK,
        format!("<{API_ORIGIN}{RELEASES_PATH}?page=2&per_page=10>; rel=\"next\"")
            .parse()
            .unwrap(),
    );
    assert_eq!(PageLinks::parse(&headers, 1).unwrap().next, Some(2));
    headers.append(header::LINK, headers[header::LINK].clone());
    assert_eq!(
        PageLinks::parse(&headers, 1),
        Err(DiscoveryError::Incomplete)
    );
    headers.insert(
        header::LINK,
        "x".repeat(MAX_LINK_BYTES + 1).parse().unwrap(),
    );
    assert_eq!(
        PageLinks::parse(&headers, 1),
        Err(DiscoveryError::Incomplete)
    );
    headers.insert(
        header::LINK,
        format!(
            "<{API_ORIGIN}{RELEASES_ID_PATH}?per_page=10&page={}>; rel=\"prev\"",
            usize::MAX
        )
        .parse()
        .unwrap(),
    );
    assert_eq!(
        PageLinks::parse(&headers, 1),
        Err(DiscoveryError::Incomplete)
    );
}

#[tokio::test]
async fn repeated_or_changed_pages_cannot_produce_an_update_result() {
    let entries: Vec<_> = (0..21).map(release).collect();
    for (label, altered_page, change) in [
        ("same page", 2, 0),
        ("previous release with renamed tag", 2, 1),
        ("previous tag with another id", 2, 2),
        ("short page with next link", 2, 3),
        ("omitted next link", 2, 4),
        ("changed advertised last page", 2, 5),
        ("missing advertised final page body", 3, 6),
        ("changed head", 1, 7),
        ("extra item", 2, 8),
    ] {
        let mut requested = Vec::new();
        let outcome = discover(
            "99.0.0",
            InstallerPlatform::WindowsX64,
            DISCOVERY_TIMEOUT,
            |page, _| {
                requested.push(page);
                let mut part = json_page(entries_on_page(&entries, page), page, 3);
                if page == altered_page && requested.len() > 1 {
                    match change {
                        0 => part.releases = json_page(&entries[..PAGE_SIZE], 1, 3).releases,
                        1 => part.releases[0].id = NonZeroU64::MIN,
                        2 => part.releases[0].tag_name = "v2.0.0".into(),
                        3 => {
                            part.releases.pop();
                        }
                        4 => part.links.next = None,
                        5 => part.links.last = Some(4),
                        6 => part.releases.clear(),
                        7 => part.releases[0].prerelease = true,
                        8 => part
                            .releases
                            .extend(json_page(&[release(100)], 1, 1).releases),
                        _ => unreachable!(),
                    }
                }
                ready(Ok(part))
            },
        )
        .await;
        assert_eq!(
            outcome,
            UpdateCheckResult::Incomplete,
            "{label}: {requested:?}"
        );
    }

    let outcome = discover(
        "99.0.0",
        InstallerPlatform::Unsupported,
        DISCOVERY_TIMEOUT,
        |page, _| {
            // The first page omits Link despite a second page existing.
            let mut part = json_page(entries_on_page(&entries, page), page, 3);
            part.links = PageLinks::default();
            ready(Ok(part))
        },
    )
    .await;
    assert_eq!(outcome, UpdateCheckResult::Incomplete);
}

#[tokio::test]
async fn interrupting_a_list_never_reports_a_partial_result() {
    let entries: Vec<_> = (0..21).map(release).collect();
    let valid_partial_json = serde_json::to_vec(&entries[10..]).unwrap();
    let huge = vec![b'x'; MAX_PAGE_BYTES + 1];
    for (status, headers, body, expected) in [
        (
            "403 Forbidden",
            "",
            b"{}".to_vec(),
            UpdateCheckResult::ServiceUnavailable,
        ),
        (
            "403 Forbidden",
            "X-RateLimit-Remaining: 0\r\n",
            b"{}".to_vec(),
            UpdateCheckResult::RateLimited,
        ),
        (
            "403 Forbidden",
            "Retry-After: 42\r\n",
            b"{}".to_vec(),
            UpdateCheckResult::RateLimited,
        ),
        (
            "403 Forbidden",
            "",
            br#"{"message":"You have exceeded a secondary rate limit"}"#.to_vec(),
            UpdateCheckResult::RateLimited,
        ),
        (
            "429 Too Many Requests",
            "",
            b"{}".to_vec(),
            UpdateCheckResult::RateLimited,
        ),
        (
            "503 Service Unavailable",
            "",
            b"{}".to_vec(),
            UpdateCheckResult::ServiceUnavailable,
        ),
        (
            "302 Found",
            "Location: https://elsewhere.invalid/\r\n",
            Vec::new(),
            UpdateCheckResult::ServiceUnavailable,
        ),
        (
            "206 Partial Content",
            "",
            valid_partial_json.clone(),
            UpdateCheckResult::Incomplete,
        ),
        (
            "200 OK",
            "Content-Range: bytes 0-49/100\r\n",
            valid_partial_json,
            UpdateCheckResult::Incomplete,
        ),
        ("200 OK", "", b"[".to_vec(), UpdateCheckResult::Incomplete),
        (
            "200 OK",
            "",
            b"[{}]".to_vec(),
            UpdateCheckResult::Incomplete,
        ),
        ("200 OK", "", huge, UpdateCheckResult::Incomplete),
    ] {
        let mut attempted = Vec::new();
        let outcome = discover(
            "99.0.0",
            InstallerPlatform::WindowsX64,
            DISCOVERY_TIMEOUT,
            |page, limit| {
                attempted.push(page);
                let entries = &entries;
                let body = &body;
                async move {
                    if page == 1 {
                        return Ok(json_page(&entries[..PAGE_SIZE], 1, 3));
                    }
                    decode_page(
                        length_response(status, headers, body.clone()).await,
                        page,
                        limit,
                    )
                    .await
                }
            },
        )
        .await;
        assert_eq!(outcome, expected, "{status}, {headers}");
        assert_eq!(attempted, [1, 2]);
    }

    let truncated = http_response("200 OK", "Content-Length: 100\r\n", b"[]".to_vec()).await;
    assert_eq!(
        decode_page(truncated, 2, MAX_PAGE_BYTES).await.unwrap_err(),
        DiscoveryError::Incomplete
    );
    let truncated = http_response(
        "200 OK",
        "Transfer-Encoding: chunked\r\n",
        b"2\r\n[]\r\n".to_vec(),
    )
    .await;
    assert_eq!(
        decode_page(truncated, 2, MAX_PAGE_BYTES).await.unwrap_err(),
        DiscoveryError::Incomplete
    );
}

#[tokio::test]
async fn bounds_total_bytes_requests_and_elapsed_time() {
    let entries: Vec<_> = (0..=MAX_RELEASES).map(release).collect();
    let mut requests = Vec::new();
    let outcome = discover(
        "99.0.0",
        InstallerPlatform::Unsupported,
        DISCOVERY_TIMEOUT,
        |page, limit| {
            requests.push((page, limit));
            let mut part = json_page(entries_on_page(&entries, page), page, 20);
            part.bytes = MAX_PAGE_BYTES - 20;
            ready(Ok(part))
        },
    )
    .await;
    assert_eq!(outcome, UpdateCheckResult::Incomplete);
    assert_eq!(requests.last(), Some(&(9, 160)));

    let mut requests = Vec::new();
    let outcome = discover(
        "99.0.0",
        InstallerPlatform::Unsupported,
        DISCOVERY_TIMEOUT,
        |page, _| {
            requests.push(page);
            let mut part = json_page(entries_on_page(&entries, page), page, MAX_RELEASE_PAGES + 1);
            part.links.last = None;
            ready(Ok(part))
        },
    )
    .await;
    assert_eq!(outcome, UpdateCheckResult::Incomplete);
    assert_eq!(requests, (1..=MAX_RELEASE_PAGES).collect::<Vec<_>>());

    let mut requests = Vec::new();
    let outcome = discover(
        "99.0.0",
        InstallerPlatform::Unsupported,
        Duration::from_millis(50),
        |page, _| {
            requests.push(page);
            let entries = &entries;
            async move {
                if page > 1 {
                    std::future::pending::<()>().await;
                }
                Ok(json_page(entries_on_page(entries, page), page, 3))
            }
        },
    )
    .await;
    assert_eq!(outcome, UpdateCheckResult::Incomplete);
    assert_eq!(requests, [1, 2]);

    for (connected, expected) in [
        (false, UpdateCheckResult::NetworkUnavailable),
        (true, UpdateCheckResult::Incomplete),
    ] {
        let outcome = discover(
            "99.0.0",
            InstallerPlatform::Unsupported,
            DISCOVERY_TIMEOUT,
            |page, _| {
                ready(if connected && page == 1 {
                    Ok(json_page(entries_on_page(&entries, page), page, 3))
                } else {
                    Err(DiscoveryError::NetworkUnavailable)
                })
            },
        )
        .await;
        assert_eq!(outcome, expected);
    }
}

#[test]
fn ipc_failures_are_bounded_and_typed() {
    for (result, kind) in [
        (UpdateCheckResult::NetworkUnavailable, "networkUnavailable"),
        (UpdateCheckResult::RateLimited, "rateLimited"),
        (UpdateCheckResult::Incomplete, "incomplete"),
        (UpdateCheckResult::ServiceUnavailable, "serviceUnavailable"),
    ] {
        assert_eq!(serde_json::to_value(result).unwrap(), json!({"kind": kind}));
    }
}

#[tokio::test]
#[ignore = "live anonymous GitHub check; run explicitly with network access"]
async fn anonymous_live_release_discovery() {
    let client = release_client().unwrap();
    let start = Instant::now();
    let receipts = Mutex::new(Vec::new());
    let outcome = discover(
        env!("CARGO_PKG_VERSION"),
        InstallerPlatform::current(),
        DISCOVERY_TIMEOUT,
        |page, limit| {
            let client = &client;
            let receipts = &receipts;
            async move {
                let requested = Instant::now();
                let response = fetch_release_page(client, page, limit).await;
                if let Ok(response) = &response {
                    receipts.lock().unwrap().push((
                        page,
                        response.releases.len(),
                        response.bytes,
                        requested.elapsed().as_millis(),
                    ));
                }
                response
            }
        },
    )
    .await;
    eprintln!(
        "anonymous discovery pages (page, releases, bytes, ms) = {:?}",
        receipts.into_inner().unwrap()
    );
    eprintln!(
        "total_ms={} result={}",
        start.elapsed().as_millis(),
        serde_json::to_string(&outcome).unwrap()
    );
    assert!(matches!(
        outcome,
        UpdateCheckResult::Current { .. } | UpdateCheckResult::Available { .. }
    ));
}
