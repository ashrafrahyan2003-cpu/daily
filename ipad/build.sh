#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p output
build() {
  xcodebuild -quiet -project ipad/Daily.xcodeproj -target Daily -sdk "$1" -configuration "$2" \
    SYMROOT="$PWD/output/build" OBJROOT="$PWD/output/objects" CODE_SIGNING_ALLOWED=NO build
  app="$PWD/output/build/$2-$1/Daily.app"
  test -x "$app/Daily"
  test -f "$app/Tablet.js"
  plutil -lint "$app/Info.plist"
}
case "$1" in
device)
  build iphoneos Release
  lipo "$app/Daily" -verify_arch arm64
  mkdir -p output/Payload
  ditto "$app" output/Payload/Daily.app
  (cd output && ditto -c -k --keepParent Payload Daily-iPad.ipa && shasum -a 256 Daily-iPad.ipa > SHA256.txt)
  ;;
simulator)
  build iphonesimulator Debug
  ;;
boot)
  device=$(xcrun simctl list -j devices available | python3 -c '
import json,sys
device_sets=json.load(sys.stdin)["devices"]
for runtime in sorted(device_sets, reverse=True):
    candidates=[d for d in device_sets[runtime] if d["name"].startswith("iPad")]
    if candidates:
        selected=next((d for d in candidates if "11-inch" in d["name"]),candidates[0])
        print(selected["name"],runtime,file=sys.stderr)
        print(selected["udid"])
        break')
  test -n "$device"
  echo "$device" > output/simulator.id
  xcrun simctl boot "$device"
  xcrun simctl bootstatus "$device"
  ;;
smoke)
  device=$(cat output/simulator.id)
  app="$PWD/output/build/Debug-iphonesimulator/Daily.app"
  xcrun simctl install "$device" "$app"
  bundle=com.ashra.daily.ipad
  xcrun simctl launch "$device" "$bundle" -DailySmoke
  home=$(xcrun simctl get_app_container "$device" "$bundle" data)
  for attempt in {1..60}; do
    if [[ -s "$home/Documents/LoginReady" ]]; then break; fi
    sleep 1
  done
  sleep 2
  xcrun simctl io "$device" screenshot output/iPad.png
  test -s "$home/Documents/LoginReady" || { echo "Daily sign-in did not finish loading"; exit 1; }
  echo "Daily iPad sign-in and native bridge verified"
  ;;
*) exit 2 ;;
esac
