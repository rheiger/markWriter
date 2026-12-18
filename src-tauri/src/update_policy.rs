//! Stable release discovery and user-initiated browser handoff.
use reqwest::{header, Client, Response, StatusCode};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, future::Future, num::NonZeroU64, time::Duration};
use tokio::time::Instant;
#[cfg(feature = "update-discovery-acceptance")]
use tauri::Manager;

#[cfg(all(feature = "update-discovery-acceptance", not(all(debug_assertions, target_os = "linux"))))]
compile_error!("Update discovery fixtures require an isolated Linux debug build");

#[cfg(feature = "update-discovery-acceptance")]
mod acceptance;

const API_ORIGIN: &str = "https://api.github.com";
const RELEASES_PATH: &str = "/repos/rheiger/markWriter/releases";
const RELEASES_ID_PATH: &str = "/repositories/1035005194/releases";
const RELEASE_PAGES: &str = "https://github.com/rheiger/markWriter/releases";
const PAGE_SIZE: usize = 10;
const MAX_RELEASE_PAGES: usize = 20;
const MAX_RELEASES: usize = MAX_RELEASE_PAGES * PAGE_SIZE;
const MAX_PAGE_BYTES: usize = 1024 * 1024;
const MAX_TOTAL_BYTES: usize = 8 * 1024 * 1024;
const MAX_LINK_BYTES: usize = 4096;
const MAX_ERROR_BYTES: usize = 16 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const DISCOVERY_TIMEOUT: Duration = Duration::from_secs(25);

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
struct Release {
    id: NonZeroU64,
    tag_name: String,
    draft: bool,
    prerelease: bool,
    #[serde(default)]
    assets: Vec<ReleaseAsset>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
struct ReleaseAsset {
    name: String,
    state: Option<String>,
    browser_download_url: Option<String>,
}

#[derive(Clone, Copy)]
pub(crate) enum InstallerPlatform {
    MacosArm64,
    WindowsX64,
    Ubuntu2604X64,
    Unsupported,
}

impl InstallerPlatform {
    fn current() -> Self {
        match (std::env::consts::OS, std::env::consts::ARCH) {
            ("macos", "aarch64") => Self::MacosArm64,
            ("windows", "x86_64") => Self::WindowsX64,
            ("linux", "x86_64") if supported_linux_release() => Self::Ubuntu2604X64,
            _ => Self::Unsupported,
        }
    }

    pub(crate) fn asset_name(self, version: &str) -> Option<String> {
        let suffix = match self {
            Self::MacosArm64 => "macos-arm64.dmg",
            Self::WindowsX64 => "windows-x64.exe",
            Self::Ubuntu2604X64 => "ubuntu-26.04-x64.deb",
            Self::Unsupported => return None,
        };
        Some(format!("MarkWriter-{version}-{suffix}"))
    }
}

fn supported_linux_release() -> bool {
    use std::fs::File;
    use std::io::{ErrorKind, Read};

    const LIMIT: u64 = 16 * 1024;
    let file = File::open("/etc/os-release").or_else(|error| {
        if error.kind() == ErrorKind::NotFound {
            File::open("/usr/lib/os-release")
        } else {
            Err(error)
        }
    });
    let mut data = String::new();
    match file.and_then(|file| file.take(LIMIT + 1).read_to_string(&mut data)) {
        Ok(bytes) => bytes as u64 <= LIMIT && is_supported_ubuntu(&data),
        Err(_) => false,
    }
}

fn is_supported_ubuntu(data: &str) -> bool {
    let records = data.lines().rev().filter_map(|line| line.split_once('='));
    let value = |field| {
        records
            .clone()
            .find(|(key, _)| *key == field)
            .map(|(_, value)| {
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
    };
    value("ID") == Some("ubuntu") && value("VERSION_ID") == Some("26.04")
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum InstallerUnavailableReason {
    UnsupportedPlatform,
    MissingInstaller,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Installer {
    Available { url: String },
    Unavailable { reason: InstallerUnavailableReason },
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum UpdateCheckResult {
    Current {
        version: String,
    },
    Available {
        current_version: String,
        version: String,
        release_page_url: String,
        installer: Installer,
    },
    NetworkUnavailable,
    RateLimited,
    Incomplete,
    ServiceUnavailable,
}

// Deliberately accept only canonical stable numeric versions; no guessed ordering.
pub(crate) fn stable_version(value: &str) -> Option<[u64; 3]> {
    let raw = value.strip_prefix('v').unwrap_or(value);
    let mut result = [0; 3];
    let mut parts = raw.split('.');
    for n in &mut result {
        let part = parts.next()?;
        if part.is_empty()
            || !part.bytes().all(|c| c.is_ascii_digit())
            || (part.len() > 1 && part.starts_with('0'))
        {
            return None;
        }
        *n = part.parse().ok()?;
    }
    if parts.next().is_some() {
        return None;
    }
    Some(result)
}

fn release_page_url(tag: &str) -> String {
    format!("{RELEASE_PAGES}/tag/{tag}")
}

pub(crate) fn asset_url(tag: &str, name: &str) -> String {
    format!("{RELEASE_PAGES}/download/{tag}/{name}")
}

fn installer_for(platform: InstallerPlatform, release: &Release, version: &str) -> Installer {
    let Some(name) = platform.asset_name(version) else {
        return Installer::Unavailable {
            reason: InstallerUnavailableReason::UnsupportedPlatform,
        };
    };
    let expected_url = asset_url(&release.tag_name, &name);
    let mut matches = release.assets.iter().filter(|asset| asset.name == name);
    match (matches.next(), matches.next()) {
        (Some(asset), None)
            if asset.state.as_deref() == Some("uploaded")
                && asset.browser_download_url.as_deref() == Some(expected_url.as_str()) =>
        {
            Installer::Available { url: expected_url }
        }
        _ => Installer::Unavailable {
            reason: InstallerUnavailableReason::MissingInstaller,
        },
    }
}

fn decide(
    current: &str,
    platform: InstallerPlatform,
    releases: &[Release],
) -> Result<UpdateCheckResult, &'static str> {
    let current_number = stable_version(current).ok_or("Unsupported application version")?;
    let (latest_number, latest) = releases
        .iter()
        .filter(|r| !r.draft && !r.prerelease)
        .filter_map(|r| stable_version(&r.tag_name).map(|v| (v, r)))
        .max_by_key(|(v, _)| *v)
        .ok_or("No stable releases found")?;
    if latest_number > current_number {
        let version = latest.tag_name.trim_start_matches('v');
        Ok(UpdateCheckResult::Available {
            current_version: current.to_owned(),
            version: version.to_owned(),
            release_page_url: release_page_url(&latest.tag_name),
            installer: installer_for(platform, latest, version),
        })
    } else {
        Ok(UpdateCheckResult::Current {
            version: current.to_owned(),
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum DiscoveryError {
    NetworkUnavailable,
    RateLimited,
    Incomplete,
    ServiceUnavailable,
}

impl From<DiscoveryError> for UpdateCheckResult {
    fn from(error: DiscoveryError) -> Self {
        match error {
            DiscoveryError::NetworkUnavailable => Self::NetworkUnavailable,
            DiscoveryError::RateLimited => Self::RateLimited,
            DiscoveryError::Incomplete => Self::Incomplete,
            DiscoveryError::ServiceUnavailable => Self::ServiceUnavailable,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct PageLinks {
    first: Option<usize>,
    previous: Option<usize>,
    next: Option<usize>,
    last: Option<usize>,
}

impl PageLinks {
    fn parse(headers: &header::HeaderMap, requested: usize) -> Result<Self, DiscoveryError> {
        use DiscoveryError::Incomplete;

        let mut links = Self::default();
        let mut bytes_left = MAX_LINK_BYTES;
        for value in headers.get_all(header::LINK) {
            let line = value.to_str().map_err(|_| Incomplete)?;
            bytes_left = bytes_left.checked_sub(line.len()).ok_or(Incomplete)?;
            for item in line.split(',') {
                let (target, relation) = item.trim().split_once('>').ok_or(Incomplete)?;
                let page = link_page(target.strip_prefix('<').ok_or(Incomplete)?)?;
                let field = match relation.trim() {
                    "; rel=\"first\"" if page == 1 => &mut links.first,
                    "; rel=\"prev\"" if requested.checked_sub(1) == Some(page) => {
                        &mut links.previous
                    }
                    "; rel=\"next\"" if page == requested + 1 => &mut links.next,
                    "; rel=\"last\"" => &mut links.last,
                    _ => return Err(Incomplete),
                };
                if field.replace(page).is_some() {
                    return Err(Incomplete);
                }
            }
        }
        Ok(links)
    }
}

fn link_page(url: &str) -> Result<usize, DiscoveryError> {
    use DiscoveryError::Incomplete;

    let (path, query) = url
        .strip_prefix(API_ORIGIN)
        .and_then(|url| url.split_once('?'))
        .ok_or(Incomplete)?;
    if !matches!(path, RELEASES_PATH | RELEASES_ID_PATH) {
        return Err(Incomplete);
    }
    let (first, second) = query.split_once('&').ok_or(Incomplete)?;
    let (size, page) = if first.starts_with("per_page=") {
        (first, second)
    } else {
        (second, first)
    };
    let expected_size = format!("per_page={PAGE_SIZE}");
    let number = page.strip_prefix("page=").ok_or(Incomplete)?;
    let page = number.parse::<usize>().map_err(|_| Incomplete)?;
    if size != expected_size || page == 0 || page.to_string() != number {
        return Err(Incomplete);
    }
    Ok(page)
}

#[derive(Debug)]
struct ReleasePage {
    releases: Vec<Release>,
    links: PageLinks,
    bytes: usize,
}

#[derive(Debug, PartialEq, Eq)]
enum BodyError {
    DeclaredTooLarge,
    StreamTooLarge,
    ReadFailed,
}

async fn read_body(mut response: Response, limit: usize) -> Result<Vec<u8>, BodyError> {
    if response.content_length().is_some_and(|n| n > limit as u64) {
        return Err(BodyError::DeclaredTooLarge);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| BodyError::ReadFailed)? {
        if chunk.len() > limit - bytes.len() {
            return Err(BodyError::StreamTooLarge);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

async fn forbidden_error(response: Response, limit: usize) -> DiscoveryError {
    let headers = response.headers();
    if headers
        .get("x-ratelimit-remaining")
        .is_some_and(|value| value == "0")
        || headers.contains_key(header::RETRY_AFTER)
    {
        return DiscoveryError::RateLimited;
    }
    #[derive(Deserialize)]
    struct GitHubError {
        message: String,
    }
    if let Ok(bytes) = read_body(response, limit.min(MAX_ERROR_BYTES)).await {
        if let Ok(error) = serde_json::from_slice::<GitHubError>(&bytes) {
            let message = error.message.to_ascii_lowercase();
            if message.contains("secondary rate limit")
                || message.starts_with("api rate limit exceeded")
            {
                return DiscoveryError::RateLimited;
            }
        }
    }
    DiscoveryError::ServiceUnavailable
}

async fn decode_page(
    response: Response,
    requested: usize,
    byte_limit: usize,
) -> Result<ReleasePage, DiscoveryError> {
    use DiscoveryError::{Incomplete, RateLimited, ServiceUnavailable};

    match response.status() {
        StatusCode::OK if !response.headers().contains_key(header::CONTENT_RANGE) => {}
        StatusCode::OK | StatusCode::PARTIAL_CONTENT => return Err(Incomplete),
        StatusCode::TOO_MANY_REQUESTS => return Err(RateLimited),
        StatusCode::FORBIDDEN => return Err(forbidden_error(response, byte_limit).await),
        _ => return Err(ServiceUnavailable),
    }
    let links = PageLinks::parse(response.headers(), requested)?;
    let bytes = read_body(response, byte_limit)
        .await
        .map_err(|_| Incomplete)?;
    let releases = serde_json::from_slice(&bytes).map_err(|_| Incomplete)?;
    Ok(ReleasePage {
        releases,
        links,
        bytes: bytes.len(),
    })
}

fn release_request(client: &Client, page: usize) -> reqwest::RequestBuilder {
    client
        .get(format!("{API_ORIGIN}{RELEASES_PATH}"))
        .query(&[("per_page", PAGE_SIZE), ("page", page)])
        .header(header::ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .header(header::CACHE_CONTROL, "no-cache")
}

async fn fetch_release_page(
    client: &Client,
    page: usize,
    limit: usize,
) -> Result<ReleasePage, DiscoveryError> {
    let response = release_request(client, page)
        .send()
        .await
        .map_err(|error| {
            if error.is_connect() || error.is_timeout() {
                DiscoveryError::NetworkUnavailable
            } else {
                DiscoveryError::ServiceUnavailable
            }
        })?;
    decode_page(response, page, limit).await
}

async fn budgeted_page<F>(
    fetch: &mut impl FnMut(usize, usize) -> F,
    page: usize,
    bytes_left: &mut usize,
) -> Result<ReleasePage, DiscoveryError>
where
    F: Future<Output = Result<ReleasePage, DiscoveryError>> + Send,
{
    use DiscoveryError::{Incomplete, NetworkUnavailable};

    let limit = (*bytes_left).min(MAX_PAGE_BYTES);
    if limit == 0 {
        return Err(Incomplete);
    }
    let response = fetch(page, limit).await.map_err(|error| {
        if error == NetworkUnavailable && page > 1 {
            Incomplete
        } else {
            error
        }
    })?;
    if response.bytes > limit || response.releases.len() > PAGE_SIZE {
        return Err(Incomplete);
    }
    *bytes_left -= response.bytes;
    Ok(response)
}

async fn complete_release_list<F>(
    mut fetch: impl FnMut(usize, usize) -> F,
) -> Result<Vec<Release>, DiscoveryError>
where
    F: Future<Output = Result<ReleasePage, DiscoveryError>> + Send,
{
    use DiscoveryError::Incomplete;

    let mut bytes_left = MAX_TOTAL_BYTES;
    let mut releases = Vec::new();
    let mut ids = HashSet::new();
    let mut tags = HashSet::new();
    let mut first_page = None;
    let mut advertised_last = None;
    for page in 1..=MAX_RELEASE_PAGES {
        let part = budgeted_page(&mut fetch, page, &mut bytes_left).await?;
        let has_next = part.links.next.is_some();
        if let Some(last) = part.links.last {
            if last < page
                || last > MAX_RELEASE_PAGES
                || advertised_last.is_some_and(|known| known != last)
            {
                return Err(Incomplete);
            }
            advertised_last = Some(last);
        }
        if advertised_last.is_some_and(|last| has_next != (page < last))
            || (has_next && part.releases.len() != PAGE_SIZE)
            || (page > 1 && part.releases.is_empty())
            || releases.len() + part.releases.len() > MAX_RELEASES
        {
            return Err(Incomplete);
        }
        if page == 1 {
            first_page = Some((part.links, part.releases.clone()));
        }
        let needs_boundary_probe = !has_next
            && advertised_last.is_none()
            && (page > 1 || part.releases.len() == PAGE_SIZE);
        for release in part.releases {
            if !ids.insert(release.id) || !tags.insert(release.tag_name.clone()) {
                return Err(Incomplete);
            }
            releases.push(release);
        }
        if has_next {
            continue;
        }

        // Confirm an ambiguous boundary with an empty page.
        if needs_boundary_probe {
            let after = budgeted_page(&mut fetch, page + 1, &mut bytes_left).await?;
            if !after.releases.is_empty()
                || after.links.next.is_some()
                || after.links.last.is_some_and(|last| last != page)
            {
                return Err(Incomplete);
            }
        }
        // Offset pages are not a snapshot. Catch a changing head as well as
        // duplicates and inconsistent last-page links during the traversal.
        if page > 1 || needs_boundary_probe {
            let head = budgeted_page(&mut fetch, 1, &mut bytes_left)
                .await
                .map_err(|error| {
                    if error == DiscoveryError::NetworkUnavailable {
                        Incomplete
                    } else {
                        error
                    }
                })?;
            if first_page != Some((head.links, head.releases)) {
                return Err(Incomplete);
            }
        }
        return Ok(releases);
    }
    Err(Incomplete)
}

async fn discover<F>(
    current: &str,
    platform: InstallerPlatform,
    timeout: Duration,
    fetch: impl FnMut(usize, usize) -> F,
) -> UpdateCheckResult
where
    F: Future<Output = Result<ReleasePage, DiscoveryError>> + Send,
{
    let deadline = Instant::now() + timeout;
    let result = tokio::time::timeout_at(deadline, complete_release_list(fetch)).await;
    if Instant::now() >= deadline {
        return UpdateCheckResult::Incomplete;
    }
    match result {
        Ok(Ok(releases)) => {
            decide(current, platform, &releases).unwrap_or(UpdateCheckResult::Incomplete)
        }
        Ok(Err(error)) => error.into(),
        Err(_) => UpdateCheckResult::Incomplete,
    }
}

fn release_client() -> reqwest::Result<Client> {
    Client::builder()
        .user_agent(concat!("MarkWriter/", env!("CARGO_PKG_VERSION")))
        .timeout(REQUEST_TIMEOUT)
        .connect_timeout(CONNECT_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .https_only(true)
        .tls_built_in_native_certs(false)
        .build()
}

#[tauri::command]
pub async fn check_updates(window: tauri::WebviewWindow, automatic: Option<bool>) -> UpdateCheckResult {
    #[cfg(feature = "update-discovery-acceptance")]
    {
        assert_eq!(window.app_handle().config().identifier, "com.markwriter.acceptance");
        let automatic = automatic.unwrap_or(false);
        if automatic {
            acceptance::wait_for_restore(window.label()).await;
        }
        acceptance::trace("request", window.label(), automatic, serde_json::json!({}));
        return acceptance::run(acceptance::scan_id(), window.label(), automatic).await;
    }
    #[cfg(not(feature = "update-discovery-acceptance"))]
    {
        let _ = (window, automatic);
        discover_online().await
    }
}

async fn discover_online() -> UpdateCheckResult {
    let Ok(client) = release_client() else {
        return UpdateCheckResult::ServiceUnavailable;
    };
    discover(
        env!("CARGO_PKG_VERSION"),
        InstallerPlatform::current(),
        DISCOVERY_TIMEOUT,
        |page, limit| fetch_release_page(&client, page, limit),
    )
    .await
}

fn is_update_link(platform: InstallerPlatform, version: &str, url: &str) -> bool {
    if version.starts_with('v') || stable_version(version).is_none() {
        return false;
    }
    let name = platform.asset_name(version);
    [version, &format!("v{version}")].into_iter().any(|tag| {
        url == release_page_url(tag)
            || name
                .as_deref()
                .is_some_and(|name| url == asset_url(tag, name))
    })
}

#[tauri::command]
pub async fn open_update_link(version: String, url: String) -> Result<(), String> {
    if !is_update_link(InstallerPlatform::current(), &version, &url) {
        return Err("Invalid MarkWriter release link".to_owned());
    }
    hand_off_to_browser(url).await
}

async fn hand_off_to_browser(url: String) -> Result<(), String> {
    match tauri::async_runtime::spawn_blocking(move || open_in_default_browser(&url)).await {
        Ok(true) => Ok(()),
        _ => Err("Could not open the default browser".to_owned()),
    }
}

#[cfg(target_os = "macos")]
fn open_in_default_browser(url: &str) -> bool {
    use std::process::{Command, Stdio};

    Command::new("/usr/bin/open")
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}

#[cfg(target_os = "linux")]
fn open_in_default_browser(url: &str) -> bool {
    use gio::prelude::AppInfoExt;

    gio::AppInfo::default_for_uri_scheme("https").is_some_and(|browser| {
        browser
            .launch_uris(&[url], None::<&gio::AppLaunchContext>)
            .is_ok()
    })
}

#[cfg(target_os = "windows")]
fn open_in_default_browser(url: &str) -> bool {
    use windows::{
        core::{w, PCWSTR},
        Win32::{
            System::Com::{
                CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
            },
            UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        },
    };

    let uri: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: The URI is NUL-terminated and lives through the call. COM is
    // initialized and uninitialized on the same blocking worker.
    unsafe {
        if CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE).is_err() {
            return false;
        }
        let result = ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(uri.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        );
        CoUninitialize();
        result.0 as isize > 32
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
fn open_in_default_browser(_url: &str) -> bool {
    false
}

#[cfg(test)]
mod pagination_tests;

#[cfg(test)]
mod tests {
    use super::*;
    fn release(tag: &str, draft: bool, prerelease: bool) -> Release {
        Release {
            id: NonZeroU64::MIN,
            tag_name: tag.into(),
            draft,
            prerelease,
            assets: Vec::new(),
        }
    }

    fn decide_response(
        current: &str,
        platform: InstallerPlatform,
        bytes: &[u8],
    ) -> Result<UpdateCheckResult, &'static str> {
        let releases: Vec<Release> =
            serde_json::from_slice(bytes).map_err(|_| "Invalid release response")?;
        decide(current, platform, &releases)
    }

    #[test]
    fn available_response_matches_the_installer_for_each_supported_platform() {
        let releases = r#"[{
            "id":1,
            "tag_name":"v2.13.2","draft":false,"prerelease":false,
            "assets":[
                {"name":"MarkWriter-2.13.2-macos-arm64.dmg","state":"uploaded","browser_download_url":"https://github.com/rheiger/markWriter/releases/download/v2.13.2/MarkWriter-2.13.2-macos-arm64.dmg"},
                {"name":"MarkWriter-2.13.2-windows-x64.exe","state":"uploaded","browser_download_url":"https://github.com/rheiger/markWriter/releases/download/v2.13.2/MarkWriter-2.13.2-windows-x64.exe"},
                {"name":"MarkWriter-2.13.2-ubuntu-26.04-x64-dolphin-preview.deb","state":"uploaded","browser_download_url":"https://github.com/rheiger/markWriter/releases/download/v2.13.2/MarkWriter-2.13.2-ubuntu-26.04-x64-dolphin-preview.deb"},
                {"name":"MarkWriter-2.13.2-ubuntu-26.04-x64.deb","state":"uploaded","browser_download_url":"https://github.com/rheiger/markWriter/releases/download/v2.13.2/MarkWriter-2.13.2-ubuntu-26.04-x64.deb"}
            ]
        }]"#;
        for (platform, filename) in [
            (
                InstallerPlatform::MacosArm64,
                "MarkWriter-2.13.2-macos-arm64.dmg",
            ),
            (
                InstallerPlatform::WindowsX64,
                "MarkWriter-2.13.2-windows-x64.exe",
            ),
            (
                InstallerPlatform::Ubuntu2604X64,
                "MarkWriter-2.13.2-ubuntu-26.04-x64.deb",
            ),
        ] {
            let response = decide_response("2.12.2", platform, releases.as_bytes()).unwrap();
            assert_eq!(
                serde_json::to_value(response).unwrap(),
                serde_json::json!({
                    "kind": "available",
                    "currentVersion": "2.12.2",
                    "version": "2.13.2",
                    "releasePageUrl": "https://github.com/rheiger/markWriter/releases/tag/v2.13.2",
                    "installer": {
                        "kind": "available",
                        "url": format!("https://github.com/rheiger/markWriter/releases/download/v2.13.2/{filename}")
                    }
                })
            );
        }
    }

    #[test]
    fn unavailable_installers_have_distinct_reasons_and_keep_the_release_page() {
        let asset = serde_json::json!({
            "name": "MarkWriter-2.13.2-windows-x64.exe",
            "state": "uploaded",
            "browser_download_url": "https://github.com/rheiger/markWriter/releases/download/v2.13.2/MarkWriter-2.13.2-windows-x64.exe"
        });
        let mut incomplete_asset = asset.clone();
        incomplete_asset["state"] = serde_json::json!("starter");
        let candidates = [
            vec![],
            vec![
                serde_json::json!({"name":"MarkWriter-2.13.2-windows-arm64.exe","state":"uploaded"}),
            ],
            vec![
                serde_json::json!({"name":"MarkWriter-2.13.1-windows-x64.exe","state":"uploaded"}),
            ],
            vec![incomplete_asset],
            vec![
                serde_json::json!({"name":"MarkWriter-2.13.2-windows-x64.exe","state":"uploaded","browser_download_url":"https://github.com.example.test/rheiger/markWriter/releases/download/v2.13.2/MarkWriter-2.13.2-windows-x64.exe"}),
            ],
            vec![
                serde_json::json!({"name":"MarkWriter-2.13.2-windows-x64.exe","state":"uploaded","browser_download_url":"https://github.com/rheiger/markWriter/releases/download/v2.13.1/MarkWriter-2.13.2-windows-x64.exe"}),
            ],
            vec![asset.clone(), asset.clone()],
        ];
        for (platform, reason, assets) in candidates
            .into_iter()
            .map(|assets| (InstallerPlatform::WindowsX64, "missingInstaller", assets))
            .chain([(
                InstallerPlatform::Unsupported,
                "unsupportedPlatform",
                vec![asset],
            )])
        {
            let releases = serde_json::json!([{
                "id":1,
                "tag_name":"v2.13.2","draft":false,"prerelease":false,"assets":assets
            }]);
            let response =
                decide_response("2.12.2", platform, releases.to_string().as_bytes()).unwrap();
            let value = serde_json::to_value(response).unwrap();
            assert_eq!(
                value["releasePageUrl"],
                "https://github.com/rheiger/markWriter/releases/tag/v2.13.2"
            );
            assert_eq!(
                value["installer"],
                serde_json::json!({"kind":"unavailable","reason":reason})
            );
        }
    }

    #[test]
    fn malformed_release_response_is_an_error() {
        for data in [
            "[",
            "{}",
            r#"[{"id":1,"tag_name":"v2.13.2","draft":false}]"#,
        ] {
            assert_eq!(
                decide_response("2.12.2", InstallerPlatform::Unsupported, data.as_bytes()),
                Err("Invalid release response")
            );
        }
    }

    #[test]
    fn installer_open_is_constrained_to_official_links_for_the_selected_platform_and_version() {
        let version = "2.13.2";
        let platform = InstallerPlatform::WindowsX64;
        let official = "https://github.com/rheiger/markWriter/releases";
        let page = format!("{official}/tag/v{version}");
        let download =
            format!("{official}/download/v{version}/MarkWriter-{version}-windows-x64.exe");
        assert!(is_update_link(platform, version, &page));
        assert!(is_update_link(platform, version, &download));
        assert!(is_update_link(
            InstallerPlatform::Unsupported,
            version,
            &page
        ));
        assert!(!is_update_link(
            InstallerPlatform::Unsupported,
            version,
            &download
        ));
        assert!(!is_update_link(
            InstallerPlatform::MacosArm64,
            version,
            &download
        ));
        assert!(!is_update_link(platform, "2.13.1", &download));
        assert!(!is_update_link(platform, "v2.13.2", &download));
        assert!(!is_update_link(
            platform,
            version,
            &format!("{page}?redirect=other")
        ));
        assert!(!is_update_link(
            platform,
            version,
            &format!("{download}#extra")
        ));
        assert!(!is_update_link(
            platform,
            version,
            &page.replace("github.com", "github.com.example.test")
        ));
    }

    #[test]
    fn only_the_supported_ubuntu_baseline_matches_a_linux_package() {
        assert!(is_supported_ubuntu(
            r#"NAME="Ubuntu"
ID=ubuntu
VERSION_ID="26.04"
"#
        ));
        assert!(is_supported_ubuntu("ID='ubuntu'\nVERSION_ID=26.04\n"));
        assert!(!is_supported_ubuntu("ID=ubuntu\nVERSION_ID=24.04\n"));
        assert!(!is_supported_ubuntu(
            "ID=ubuntu\nVERSION_ID=26.04\nVERSION_ID=24.04\n"
        ));
        assert!(!is_supported_ubuntu(
            "ID=debian\nID_LIKE=ubuntu\nVERSION_ID=26.04\n"
        ));
        assert!(!is_supported_ubuntu("ID=ubuntu\n"));
    }

    #[test]
    fn chooses_highest_stable_not_latest_or_prerelease() {
        let releases = [
            release("v2.10.0", false, false),
            release("v2.4.9", false, false),
            release("v3.0.0", false, true),
            release("v9.0.0", true, false),
        ];
        assert_eq!(
            decide("2.5.1", InstallerPlatform::Unsupported, &releases).unwrap(),
            UpdateCheckResult::Available {
                current_version: "2.5.1".into(),
                version: "2.10.0".into(),
                release_page_url: "https://github.com/rheiger/markWriter/releases/tag/v2.10.0"
                    .into(),
                installer: Installer::Unavailable {
                    reason: InstallerUnavailableReason::UnsupportedPlatform,
                },
            }
        );
        assert_eq!(
            decide("2.11.0", InstallerPlatform::Unsupported, &releases).unwrap(),
            UpdateCheckResult::Current {
                version: "2.11.0".into()
            }
        );
    }
    #[test]
    fn invalid_versions_and_empty_results_fail_closed() {
        for v in [
            "2.6",
            "2.6.0-alpha",
            "2.06.0",
            "2.6.0+build",
            "999999999999999999999.0.0",
        ] {
            assert!(stable_version(v).is_none());
        }
        assert!(decide("2.5.1", InstallerPlatform::Unsupported, &[]).is_err());
        assert!(decide(
            "2.5.1-alpha",
            InstallerPlatform::Unsupported,
            &[release("v2.5.1", false, false)]
        )
        .is_err());
    }
}
