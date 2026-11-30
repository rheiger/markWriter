import AppKit
import Carbon
import Foundation

// Deliver the native open-documents event to an exact, already-running PID.
let arguments = CommandLine.arguments
guard arguments.count == 4, let pid = pid_t(arguments[1]),
      let actual = NSRunningApplication(processIdentifier: pid),
      actual.bundleIdentifier == "com.markwriter.app",
      let executable = actual.executableURL?.resolvingSymlinksInPath(),
      executable == URL(fileURLWithPath: arguments[2]).resolvingSymlinksInPath() else {
    fputs("The target process is not the verified experiment app.\n", stderr)
    exit(2)
}
let file = URL(fileURLWithPath: arguments[3]).resolvingSymlinksInPath()
let event = NSAppleEventDescriptor(
    eventClass: AEEventClass(kCoreEventClass), eventID: AEEventID(kAEOpenDocuments),
    targetDescriptor: NSAppleEventDescriptor(processIdentifier: pid),
    returnID: AEReturnID(kAutoGenerateReturnID), transactionID: AETransactionID(kAnyTransactionID)
)
let files = NSAppleEventDescriptor.list()
files.insert(NSAppleEventDescriptor(fileURL: file), at: 1)
event.setParam(files, forKeyword: AEKeyword(keyDirectObject))
do {
    _ = try event.sendEvent(options: [.waitForReply, .neverInteract], timeout: 3)
} catch {
    fputs("PID-targeted native Open failed: \(error)\n", stderr)
    exit(1)
}
