on run argv
  set operation to item 1 of argv
  with timeout of 10 seconds
    tell application id "com.utmapp.UTM"
      set targetVM to virtual machine id (item 2 of argv)
      if name of targetVM is not (item 3 of argv) then error "Unexpected VM name"
      if backend of targetVM is not apple then error "Unexpected VM backend"
      set stateName to status of targetVM
      if operation is "inspect" then
        set vmConfig to configuration of targetVM
        if (count of network interfaces of vmConfig) is not 0 then error "Qualification VM has a network adapter"
        set shareFiles to registry of targetVM
        if (count of shareFiles) is not 1 then error "Qualification VM registry needs exactly one directory share"
        return POSIX path of item 1 of shareFiles
      else if operation is "status" then
        return stateName as text
      else if operation is "power" then
        if stateName is not started then error "VM is not running for a power request"
        stop targetVM by request
      else if operation is "capture" then
        if stateName is not started then error "VM is not running for display capture"
        capture screen targetVM to (POSIX file (item 4 of argv))
      else if operation is "confirm-power" then
        if stateName is not started then error "VM is not running for shutdown confirmation"
        input mouse click targetVM at {(item 4 of argv as integer), (item 5 of argv as integer)}
      else
        error "Unknown host operation"
      end if
    end tell
  end timeout
end run
