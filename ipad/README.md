# Daily for iPad

Daily runs on iPadOS 16 or newer. SwiftUI provides the navigation, quick actions and local Focus reminders. WebKit opens the [live Daily workspace](https://ashrafrahyan2003-cpu.github.io/daily/) and keeps its login on this iPad. Use the same Daily credentials as on your other devices. Launch with an internet connection and let sync finish before switching devices.

## Install from Windows

The device build is unsigned. Opening the IPA directly on the iPad won't install it. Personal signing requires your Apple Account. Handle credentials yourself in the signing tool. Never add them to the repository.

1. Download the Daily-iPad artifact from a successful [iPad workflow](https://github.com/ashrafrahyan2003-cpu/daily/actions/workflows/ipad.yml) and extract it. The file to sign is Daily-iPad.ipa. SHA256.txt lists the package checksum.
2. On Windows, use a signing tool you trust. [Sideloadly](https://sideloadly.io/) is a third-party option. Check its current Windows prerequisites. Connect the unlocked iPad using USB and trust your own computer when prompted.
3. Select the iPad, drag the IPA into the signing tool, use your own Apple Account for personal signing and start the installation.
4. Follow the prompts on your iPad. If required for development builds, see [Apple's Developer Mode instructions](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device).
5. Open Daily and sign in. With a free account, [Apple's personal provisioning profiles last seven days](https://developer.apple.com/help/account/basics/about-your-developer-account). Refresh the signature before it expires. Use the same signing account and application ID when updating. Keep the existing app installed to preserve local drafts and pending changes.

## Use

- The sidebar becomes a bottom bar in portrait or narrow windows. Quick actions open a food log, note or calendar entry. Appearance switches between light and dark.
- Use Command with 1 through 8 in the sidebar for Today, Calendar, Focus, Body, Memories, Later, Insights and Settings.
- Allow notifications for background Focus reminders. If a timer changes on another device while iPadOS suspends Daily, open Daily to update the reminder.
- Use Copy for AI and Paste from AI in the same Daily installation. Plan references are local to the exporting app.
- Memories shows synced previews. New photo uploads and Drive authorization open the Daily site in the system browser. Sign into the same account there. Return to the app to sync. Android home screen widgets are platform-specific.

## Build

Open Daily.xcodeproj in Xcode and choose your development team for local installation. For CI, from the repository root run `bash ipad/build.sh device` followed by `bash ipad/build.sh simulator`, `bash ipad/build.sh boot` and `bash ipad/build.sh smoke`. The last step runs on a clean simulator and checks that the live sign-in form reached the native bridge. The simulator marker is limited to debug builds. The workflow never needs a Daily login or Apple signing credentials.
