#!/bin/sh
# Native demo and headless replay share the same Omega scene.
set -eu
base=$(dirname "$0")
mode=${1:-desktop}
case "$mode" in
    desktop|headless) ;;
    *) echo "Usage: $0 [desktop|headless] [path/to/font.ttf]" >&2; exit 2 ;;
esac
font=${2:-/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf}
case "$font" in /*) ;; *) font="$(pwd)/$font" ;; esac
cd "$base"
if [ ! -r "$font" ]; then
    echo "Provide a readable TrueType font as the second argument." >&2
    exit 2
fi
if [ ! -f ../Illumination/build.omg ] || [ ! -f ../Scribe/illumination/build.omg ]; then
    echo "Place Illumination and Scribe next to the Manuscript checkout." >&2
    exit 2
fi
mkdir -p build
out="build/$mode"
"${OMEGA:-omega}" build --offline --build-dir "$out" "examples/specimen/$mode/build.omg"
if [ "$mode" = desktop ]; then
    exec "$out/omega-program" < "$font"
fi

raw="$out/frames.rgba"
"$out/omega-program" < "$font" > "$raw"
# Two complete, opaque RGBA frames. Check stable points on the generated sun
# and the activated guide toggle, independently of the supplied font.
[ "$(wc -c < "$raw")" -eq 4792320 ]
check_pixel() {
    at=$(( ($1 * 599040 + $3 * 960 + $2) * 4 ))
    actual=$(od -An -j "$at" -N4 -tx1 "$raw" | tr -d '[:space:]')
    if [ "$actual" != "$4" ]; then
        echo "Unexpected pixel at ($2, $3) in frame $1. Got $actual, expected $4." >&2
        exit 1
    fi
}
check_pixel 0 442 367 f55832ff
check_pixel 1 442 367 6385ffff
check_pixel 1 887 504 ffbe68ff
if "$out/omega-program" </dev/null >/dev/null; then
    echo "Empty font input was accepted" >&2
    exit 1
fi
echo "Verified the two 960x624 frames in $raw"
