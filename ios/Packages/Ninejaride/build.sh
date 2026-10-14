#!/bin/sh
# Builds every part that does not need Apple's frameworks, inside Docker, and prints only the errors. Usage: ./build.sh [swift args]
W=$(pwd -W 2>/dev/null || pwd)
MSYS_NO_PATHCONV=1 docker run --rm -v "$W:/pkg" -w /pkg swift:5.10 sh -c "swift build --build-tests $* 2>&1" | grep -E "error:|Compiling|Build complete" | grep -vE "^\[" | sort -u | head -${LINES_MAX:-60}
