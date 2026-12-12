import { useId } from 'react'
import { addonNames, fileManagerNames, previewTestFile, targets, type PreviewSetupStatus } from '../lib/previewSetup'

const sushiViewerLabels = {
  unknown: 'Viewer state could not be checked for this account.',
  absent: 'Matching user viewer is absent.',
  matching: 'Matching user viewer is present. Test it in Files.',
  conflict: 'An existing or modified viewer may conflict. Keep existing files and resolve ownership before enabling the add-on.',
}

const dolphinPreferenceLabels = {
  unknown: 'Could not check personal Dolphin preview settings.',
  listed: 'MarkWriter Markdown is listed in personal Dolphin preview settings.',
  notListed: 'MarkWriter Markdown is absent from the personal preview list. Check Dolphin’s preview settings.',
}

function SystemSummary({ status }: { status: PreviewSetupStatus }) {
  const architecture = status.architecture === 'x86_64' ? 'x86-64 (amd64)' : status.architecture
  const distribution = [status.distribution, status.distributionVersion].filter(Boolean).join(' ')
  return <dl className="preview-setup-fields">
    <dt>Distribution</dt><dd>{distribution || 'Unknown Linux distribution'}</dd>
    <dt>App architecture</dt><dd>{architecture}</dd>
    <dt>Desktop session</dt><dd>{status.desktop.join(', ') || 'Unknown'}</dd>
    <dt>Detected file managers</dt>
    <dd>{status.fileManagers.map(manager => fileManagerNames[manager]).join(', ') || 'None detected'}</dd>
  </dl>
}

function SushiInstructions({ status, version }: { status: PreviewSetupStatus; version: string }) {
  const heading = `preview-sushi-${useId().replaceAll(':', '')}`
  const target = status.target && targets[status.target]
  const showViewer = !!target || status.sushiViewer === 'matching' || status.sushiViewer === 'conflict'
  const packageLabels = {
    unknown: 'Could not check the installed Sushi package.',
    missing: 'Sushi is missing.',
    installed: 'The matching Sushi package is installed.',
    incompatible: 'The installed Sushi package differs from the required version or architecture.',
  }
  return <section className="preview-setup-section" aria-labelledby={heading}>
    <h3 id={heading}>{addonNames.sushi}</h3>
    <p>Formatted Markdown when you select a file in GNOME Files and press Space.</p>
    {!status.fileManagers.includes('nautilus') && <p>GNOME Files (Nautilus) was not detected.</p>}
    {showViewer && <p>{sushiViewerLabels[status.sushiViewer]}</p>}
    {target ? <>
      <p>{packageLabels[status.sushiPackage]} Requires GNOME Files and amd64 <code>gnome-sushi</code> <code>{status.sushiRequiredVersion}</code>.</p>
      <p>If you installed the bundled viewer above, skip the ZIP steps and sign out and back in before testing. For manual setup, follow these steps.</p>
      <ol>
        <li>Use your distribution’s package manager to install GNOME Files and Sushi if needed. If the available Sushi build differs from the required version, skip enabling this add-on.</li>
        <li>Verify <code>MarkWriter-{version}-{target.suffix}-sushi-preview.zip</code> against the release’s <code>SHA256SUMS</code>, then extract the ZIP.</li>
        <li>Open a terminal in the extracted folder as your desktop user and run <code>sh ./install.sh enable</code>. Sign out and in to restart Sushi.</li>
        <li>In GNOME Files, select the test file below and press Space. The heading should appear without its Markdown <code>#</code> marker.</li>
      </ol>
    </> : <p>Matching Sushi packages are available for Debian 13 and Ubuntu 26.04 amd64.</p>}
    {showViewer && <p>To remove an installed MarkWriter viewer, run <code>sh ./install.sh disable</code> from its original archive and sign out and in again.</p>}
  </section>
}

function DolphinInstructions({ status, version }: { status: PreviewSetupStatus; version: string }) {
  const heading = `preview-dolphin-${useId().replaceAll(':', '')}`
  const target = status.target && targets[status.target]
  const packageLabels = {
    unknown: 'Could not check the companion package.',
    missing: 'The companion package is missing.',
    installed: 'The companion package is installed.',
    incompatible: 'The installed companion package has a different version or architecture. Review any upgrade or rollback in your package manager.',
  }
  return <section className="preview-setup-section" aria-labelledby={heading}>
    <h3 id={heading}>{addonNames.dolphin}</h3>
    <p>Markdown thumbnails in Dolphin, including under GNOME.</p>
    {!status.fileManagers.includes('dolphin') && <p>Dolphin was not detected.</p>}
    {target ? <>
      <p>{packageLabels[status.dolphinPackage]} The package manager resolves dependencies including Dolphin, <code>kio-extras</code> and the distribution’s Qt and KDE libraries.</p>
      {status.dolphinPackage === 'installed' && <p>{dolphinPreferenceLabels[status.dolphinPreference]}</p>}
      <ol>
        <li>Verify <code>MarkWriter-{version}-{target.suffix}-dolphin-preview.deb</code> against the release’s <code>SHA256SUMS</code>, then open it in your system package installer.</li>
        <li>Reopen Dolphin. In its settings, find Previews, enable MarkWriter Markdown and enable previews for the folder.</li>
        <li>Open the folder containing the test file below. Increase the icon size if the Markdown thumbnail is hard to see.</li>
      </ol>
      <p>To turn off these thumbnails, uncheck MarkWriter Markdown in Dolphin. To uninstall the companion, remove only <code>markwriter-dolphin-preview</code> in the system package manager.</p>
    </> : <p>Matching Dolphin packages are available for Debian 13 and Ubuntu 26.04 amd64.</p>}
  </section>
}

export function PreviewSetupInstructions({ status, version }: { status: PreviewSetupStatus | null; version: string }) {
  const fixtureId = `preview-sample-${useId().replaceAll(':', '')}`
  return <>
    {status && <>
      <SystemSummary status={status} />
      {!status.target && <p>MarkWriter has no matching Linux preview add-on for this system.</p>}
      <SushiInstructions status={status} version={version} />
      <DolphinInstructions status={status} version={version} />
    </>}
    <section className="preview-setup-section">
      <h3>Test and troubleshoot offline</h3>
      <p>Use the matching add-on and <code>SHA256SUMS</code> from the same official MarkWriter release. From the download folder, use <code>sha256sum --ignore-missing -c SHA256SUMS</code> and check for <code>OK</code> next to the exact archive or package. Keep the downloaded files for offline setup or removal.</p>
      <p>Copy the sample into a new Markdown document and save it as <code>markwriter-preview-test.md</code> in a local folder. Use a new filename if it already exists.</p>
      <label htmlFor={fixtureId}>Sample Markdown</label>
      <textarea id={fixtureId} rows={6} readOnly value={previewTestFile} spellCheck={false} onFocus={event => event.currentTarget.select()} />
      <p>If you still see a generic icon or unformatted preview, recheck the package and settings. A freshly named file also helps rule out a cached thumbnail.</p>
    </section>
  </>
}
