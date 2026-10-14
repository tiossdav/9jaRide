#!/bin/sh
# Runs the tests of everything that does not need Apple's frameworks, inside a Linux Swift container (needs Docker). Prints only real failures and the totals.
# Usage: ./test.sh [swift test args, e.g. --filter NinejaCoreTests]
W=$(pwd -W 2>/dev/null || pwd)
MSYS_NO_PATHCONV=1 docker run --rm -v "$W:/pkg" -w /pkg swift:5.10 sh -c "swift test $* 2>&1" | grep -E "error: |: error|failed \(|Executed [0-9]+ tests" | grep -v "is an error in Swift 6" | sort -u
