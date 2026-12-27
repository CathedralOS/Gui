#!/bin/sh
# Run from any directory. Keep all compiler output below the ignored build tree.
set -eu
cd "$(dirname "$0")"
compiler=${OMEGA:-omega}
mkdir -p build
"$compiler" build --offline --build-dir build/core tests/build.omg
build/core/omega-program
echo "Manuscript interaction, layout, virtual rows and damage tests passed"

# The negative package must fail specifically on the attempted Slot copy.
if "$compiler" build --offline --build-dir build/negative tests-negative/build.omg >build/negative.log 2>&1; then
    echo "Unexpectedly accepted duplicated Slot ownership" >&2
    exit 1
fi
grep -q 'used after its value was transferred or consumed' build/negative.log || { cat build/negative.log >&2; exit 1; }
echo "Transferring a Slot invalidates the old owner as required"
