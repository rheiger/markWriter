import AppKit
import Carbon
import Foundation

let bundleID = "com.markwriter.app"

func refuse(_ reason: String) -> Never {
    fputs("\(reason)\n", stderr)
    exit(2)
}

func runningEditors() -> [NSRunningApplication] {
    NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
}

func verify(_ application: NSRunningApplication?, pid: pid_t, executable: URL) {
    guard let application,
          application.processIdentifier == pid,
          application.bundleIdentifier == bundleID,
          application.executableURL?.resolvingSymlinksInPath() == executable else {
        refuse("The target process is not the verified experiment app.")
    }
}

func verifySoleEditor(pid: pid_t, executable: URL) {
    let editors = runningEditors()
    guard editors.count == 1, let editor = editors.first, editor.processIdentifier == pid else {
        refuse("Warm routing requires the verified experiment process to be the only running MarkWriter instance.")
    }
    verify(editor, pid: pid, executable: executable)
}

func warmOpen(pid: pid_t, executable: URL, file: URL, profile: String) throws {
    let app = executable.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    let command = Process()
    command.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    command.arguments = ["-a", app.path, "--env", "MARKWRITER_PROFILE_DIR=" + profile, file.path]
    // Check from the same process immediately before asking Launch Services.
    verifySoleEditor(pid: pid, executable: executable)
    try command.run()
    let deadline = ProcessInfo.processInfo.systemUptime + 5
    while command.isRunning && ProcessInfo.processInfo.systemUptime < deadline {
        Thread.sleep(forTimeInterval: 0.02)
    }
    if command.isRunning {
        command.terminate()
        refuse("Timed out waiting for ordinary Launch Services Open.")
    }
    guard command.terminationStatus == 0 else {
        refuse("Ordinary Launch Services Open failed (\(command.terminationStatus)).")
    }
    verifySoleEditor(pid: pid, executable: executable)
}

func targetedOpen(pid: pid_t, executable: URL, file: URL) throws {
    verify(NSRunningApplication(processIdentifier: pid), pid: pid, executable: executable)
    let event = NSAppleEventDescriptor(
        eventClass: AEEventClass(kCoreEventClass), eventID: AEEventID(kAEOpenDocuments),
        targetDescriptor: NSAppleEventDescriptor(processIdentifier: pid),
        returnID: AEReturnID(kAutoGenerateReturnID), transactionID: AETransactionID(kAnyTransactionID)
    )
    let files = NSAppleEventDescriptor.list()
    files.insert(NSAppleEventDescriptor(fileURL: file), at: 1)
    event.setParam(files, forKeyword: AEKeyword(keyDirectObject))
    _ = try event.sendEvent(options: [.waitForReply, .neverInteract], timeout: 3)
}

let arguments = CommandLine.arguments
if arguments.dropFirst().elementsEqual(["check-clear"]) {
    guard runningEditors().isEmpty else {
        refuse("Close other running MarkWriter instances before starting the native harness.")
    }
    exit(0)
}
guard (5...6).contains(arguments.count), let pid = pid_t(arguments[2]) else {
    refuse("Usage: open-document check-clear | warm PID EXECUTABLE FILE PROFILE | targeted PID EXECUTABLE FILE")
}
let executable = URL(fileURLWithPath: arguments[3]).resolvingSymlinksInPath()
let file = URL(fileURLWithPath: arguments[4]).resolvingSymlinksInPath()
do {
    switch arguments[1] {
    case "warm" where arguments.count == 6:
        try warmOpen(pid: pid, executable: executable, file: file, profile: arguments[5])
    case "targeted" where arguments.count == 5:
        try targetedOpen(pid: pid, executable: executable, file: file)
    default:
        refuse("Unknown native Open mode.")
    }
} catch {
    fputs("Native Open failed: \(error)\n", stderr)
    exit(1)
}
