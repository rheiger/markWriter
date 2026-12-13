import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

export type PreviewAddon = 'sushi' | 'dolphin'
export type PreviewAction = 'enableSushi' | 'installSushi' | 'installDolphin'
export type OfferChoice = 'reviewed' | 'skipVersion' | 'never'
export type PackageResult = 'cancelled' | 'permissionDenied' | 'packageManagerBusy' | 'dependencyUnavailable' | 'networkUnavailable' | 'operationFailed'
export type InstallRequest = { kind: 'install', action: PreviewAction } | { kind: 'packageResult', token: string, result: PackageResult }
export type InstallReply = {
  outcome: { kind: 'cancelled' } | { kind: 'verified' } | { kind: 'handoff', token: string }
    | { kind: 'failed', diagnostic: PreviewFailure['diagnostic'] }
  storageUnavailable: boolean
}
export type PreviewTarget = 'debian13' | 'ubuntu2604'
export type FileManager = 'nautilus' | 'dolphin' | 'thunar' | 'nemo' | 'caja' | 'pcmanfm' | 'pcmanfmQt' | 'cosmicFiles'
type PackageStatus = 'unknown' | 'missing' | 'installed' | 'incompatible'
type SushiViewer = 'unknown' | 'absent' | 'matching' | 'conflict'
type DolphinPreference = 'unknown' | 'listed' | 'notListed'

export interface PreviewSetupStatus {
  distribution: string | null
  distributionVersion: string | null
  architecture: string
  desktop: string[]
  fileManagers: FileManager[]
  target: PreviewTarget | null
  sushiRequiredVersion: string | null
  sushiPackage: PackageStatus
  sushiViewer: SushiViewer
  dolphinPackage: PackageStatus
  dolphinPreference: DolphinPreference
  actions: PreviewAction[]
}

const steps = {
  checkPrerequisites: 'Check prerequisites',
  locatePackage: 'Locate companion package',
  verifyPackage: 'Verify companion package',
  installPackage: 'Install companion package',
  enableViewer: 'Enable viewer',
  verifyPreview: 'Verify preview',
}

const reasons = {
  wrongPackage: 'The package does not match this release or system.',
  dependencyUnavailable: 'A required distribution package is unavailable.',
  verificationFailed: 'Verification failed. Check the package against the release checksum.',
  networkUnavailable: 'The download was unavailable. Retry with a connection or use the verified local package.',
  packageManagerBusy: 'The system package manager was busy. Wait for it to finish and retry.',
  permissionDenied: 'Permission was denied. Complete the system package prompt if required.',
  viewerConflict: 'A viewer already exists or has been modified. Keep it and resolve the conflict before retrying.',
  unsupportedSystem: 'This system does not match a supported companion package.',
  operationFailed: 'The operation failed. Check the prerequisites and retry.',
}

export interface PreviewFailure {
  id: string
  diagnostic: {
    step: keyof typeof steps
    reason: keyof typeof reasons
    exitStatus: number | null
  }
}

export interface PreviewDiagnostics {
  failures: Record<PreviewAddon, PreviewFailure | null>
  storageUnavailable: boolean
}

export const addonNames = {
  sushi: 'GNOME Files / Sushi',
  dolphin: 'Dolphin thumbnails',
}

export const fileManagerNames: Record<FileManager, string> = {
  nautilus: 'GNOME Files (Nautilus)',
  dolphin: 'Dolphin',
  thunar: 'Thunar',
  nemo: 'Nemo',
  caja: 'Caja',
  pcmanfm: 'PCManFM',
  pcmanfmQt: 'PCManFM-Qt',
  cosmicFiles: 'COSMIC Files',
}

export const targets = {
  debian13: { suffix: 'debian-13-x64' },
  ubuntu2604: { suffix: 'ubuntu-26.04-x64' },
}

export const previewTestFile = '# MarkWriter Preview Test\n\nThis is **bold** text.\n\n- First item\n- Second item\n'

export function describeFailure({ diagnostic }: Pick<PreviewFailure, 'diagnostic'>) {
  return {
    step: steps[diagnostic.step],
    reason: reasons[diagnostic.reason],
    exitStatus: diagnostic.exitStatus === null ? 'Unavailable' : String(diagnostic.exitStatus),
  }
}

export function diagnosticLog(addon: PreviewAddon, failure: PreviewFailure) {
  const { step, reason, exitStatus } = describeFailure(failure)
  return [
    'MarkWriter Linux preview setup',
    `Add-on: ${addonNames[addon]}`,
    `Step: ${step}`,
    `Reason: ${reason}`,
    `Exit status: ${exitStatus}`,
  ].join('\n')
}

export function canConfirmPreview(status: PreviewSetupStatus | null, addon: PreviewAddon): boolean {
  if (!status?.target) return false
  if (addon === 'sushi') {
    return status.fileManagers.includes('nautilus') && status.sushiPackage === 'installed' && status.sushiViewer === 'matching'
  }
  return status.fileManagers.includes('dolphin') && status.dolphinPackage === 'installed'
}

export const previewSetup = {
  offer: () => invoke<PreviewAddon[]>('preview_setup_offer'),
  decide: (choice: OfferChoice) => invoke<void>('preview_setup_decide', { choice }),
  install: (request: InstallRequest) => invoke<InstallReply>('preview_setup_install', { request }),
  cancelDownload: () => invoke<boolean>('preview_setup_cancel'),
  status: () => invoke<PreviewSetupStatus>('preview_setup_status'),
  diagnostics: () => invoke<PreviewDiagnostics>('preview_setup_diagnostics'),
  confirmTest: (addon: PreviewAddon, failureId: string) =>
    invoke<void>('preview_setup_confirm_test', { addon, failureId }),
  openRelease: (version: string) => invoke<void>('open_update_link', {
    version, url: `https://github.com/rheiger/markWriter/releases/tag/v${version}`,
  }),
  listen: (onChange: () => void) => listen('preview-setup-changed', onChange),
}
