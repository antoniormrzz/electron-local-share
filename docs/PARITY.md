# Givetron verification

## 2.5.0 pre-GitHub review · December 5, 2026

**Ready to open a PR. Public release verification remains open.** The tested commit was `d539a696fc5fd715257e41b7f2a68febdd600e2a` on `givetron-rewrite`. The review used a clean local clone on macOS 27.2.1 ARM64, Node 24.22.3 and pnpm 12.26.0. Tests used disposable shares, generated files and the checked-in WebM. No personal media was needed.

| Area                         | Result                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Branch contents              | Reviewed the cumulative rewrite against local `master` at `829a05e`, including legacy removals, workspace manifests and tracked assets. A credential-pattern and media scan of the 35 incoming commits before the review found no matching credentials or personal media. The tracked playback fixture is a generated WebM.                                                                  |
| Dependency and build checks  | Frozen install, full dependency audit, formatting, lint, TypeScript checks, production build and all **51 tests** passed, with zero skips. The audit returned zero known vulnerabilities after updating the Linux packaging dependency chain. A fixture exercised the patched installer's ASAR reader and package move.                                                                      |
| Access and data integrity    | Reviewed the pairing middleware, WebSocket authorization, IPC sender checks, permissions and native file helpers. Tests exercised direct file access before pairing, reset, active transfers on Stop, outside-folder sentinels, staged uploads, guarded document saves, expiry, conflicts and two viewers competing for a lease.                                                             |
| Browser and desktop renderer | Headless Chrome passed the phone-width sharing, watcher, media, subtitles, resume, slideshow, upload, document and settings flows. A new packaged-shell assertion checks that saving connection settings preserves the editing switch through relaunch. The native-shell assertion awaits the packaged runner jobs.                                                                          |
| Website                      | The actual static pages loaded their images and fit widths of 320, 390, 768 and 1280 pixels. Simulated GitHub responses confirmed the offline and draft fallbacks, one link for a partial release and seven links for a complete release.                                                                                                                                                    |
| Release workflows            | Both workflows passed actionlint 1.7.12. The version verifier accepted v2.5.0 and rejected v2.4.0. Fixture tests rejected missing, duplicated, wrong-version and misplaced package assets. Four isolated shell fixtures checked the draft and explicit annotated-tag publication branches with stubbed commands. No GitHub workflow or release was created during this review.               |
| Apple silicon package        | Built a fresh DMG, verified its SHA-256, read-only mount, ad hoc signature, bundle version and CPU architecture of the app and editing helper. Inspected the ASAR for the main, preload and renderer entries. Headless Chrome passed with the mounted viewer assets and native editing helper served by the source test server. The image ejected and the disposable shares were cleaned up. |

The local DMG is `apps/desktop/out/candidates/v2.5.0/Givetron-2.5.0-arm64.dmg`. Its SHA-256 is `72d84be085ec7ad75053576b7ea17b94a972e527fb58d733c68cf507d22f362e`. Its sibling `SHA256SUMS` covers that build alone.

### Findings addressed

- **Moderate dependency advisory.** The DEB and RPM builders pulled in glob 7.2.3 through two paths. The lockfile now uses glob 14.0.7 and ASAR 4.3.4 for the affected installer. The audit includes development dependencies.
- **Release correctness.** Counting seven files allowed an incorrect package set. Staging now requires the expected version, name and originating build for each package. The website also matches exact filenames. All workspace versions, the website target and release notes are checked before packaging.
- **CI coverage.** Pull requests now run native file tests on Windows x64 and macOS ARM64 alongside Linux x64 and a headless browser run. Manual release builds validate the entire package set with read-only repository permissions. Only the tagged release job receives write access.

### Remaining release checks

Run the hosted PR jobs and the artifact-only packaging matrix before a public release. The current candidate still needs native Windows ZIP, Intel Mac DMG, and Linux x64 and ARM64 DEB/RPM execution. The local Docker daemon was unavailable. The 2.5.0 Apple silicon check did not launch the Electron window or exercise the real tray, picker or OS login item. The macOS compiler warns that the helper's `sandbox_init` API is deprecated. Folder-isolation tests passed on this host. Repeat the write checks on each supported macOS runner.

Use physical iOS Safari and Android Chrome for QR pairing, file and subtitle selection, fullscreen captions, background audio and the editing keyboard. Check packaged Start, Stop, tray, login and relaunch on each desktop OS. The macOS build is ad hoc signed, Windows is unsigned and the Linux packages have no publisher signature.

## Plain-text documents

All 48 automated desktop tests passed on macOS. Fixture tests covered UTF-8 validation, exact byte limits, BOM and line endings, permission preservation, stale revisions, duplicate filenames, links and hard links, swapped folders, simultaneous edit requests, and permission changes or Stop during a staged save.

Headless Chrome checked two paired browsers and a second tab in the same browser. A live 30-second expiry allowed a second editor to take over while the first was disconnected. On return, the first tab kept its draft, waited for the other editor to release the file, and resumed editing. The suite also checked dirty Back navigation, a lost success response, saving an external-change conflict as a copy, creating an empty file, phone-width light and dark views, and music continuing under the reader.

Physical iPhone and Android keyboard layout and native Windows and Linux document saves still need device checks.

## Video resume and subtitle timing

All 40 automated desktop tests passed on macOS. Headless Chrome resumed a generated video after closing the player, reloading the viewer, and restarting sharing at the same address. The checks covered a second browser with storage disabled, the unlocked resume prompt, starting over, completion, and replacement of the video under its original name.

At a 320-pixel viewport the device picker appeared above a scrolling language list. The browser checks inspected native caption cues during playback and while paused, including earlier/later adjustments, reset, cues crossing time zero, language switches, replacement subtitles, private file reselection, and cancelling the picker. The device file stayed in the browser.

Physical iPhone Safari and Android Chrome verification is still pending for the system file chooser, playback after choosing Resume, and adjusted subtitles after entering native fullscreen.

## 2.4 local subtitle checks

Generated SRT and WebVTT fixtures cover folder matching, preference fallback, multiline cues, encoding, timing, cancellation, and the 4 MiB limit. The two-browser check inspects the native text track and its active cue during playback and after seeking. It also exercises independent language choices, private device files, watcher updates, malformed subtitles, delayed reads, and teardown on reconnect, Reset, and Stop.

Physical iOS Safari and Android Chrome fullscreen captions and native file pickers remain unverified.

## 2.3 images, uploads and new folders

All 36 automated tests passed on macOS. The native writer and folder helper used disposable shares. Cases included concurrent name collisions, independent permissions, interrupted uploads, private staging recovery, a replaced destination, and exact count and byte boundaries. The 5 GB limit was checked arithmetically and with reduced limits on real streams.

The headless mobile-width viewer exercised private slideshows in two paired browsers, music continuing under photos, the multi-file review sheet, browsing during upload, retry after a lost response, and live removal of write controls. The Apple silicon disk image was mounted read-only for checksum, architecture, signature, and packaged viewer checks.

Linux and Windows native writes and physical phone file pickers, camera rolls, and touch gestures remain unverified for 2.3. The Linux container engine was unavailable on this Mac.

## 2.2 music and edit-lock checks

The macOS run passed 24 automated tests. Headless Chromium exercised the bundled viewer using generated MP3 and WAV files and a second independently paired browser. It checked unfiltered queue order after a search, folder navigation and Back, watcher-driven renames, next-track metadata loading, natural advancement, repeat-one playback, rapid skipping, video takeover, an unreadable recording, and teardown on Stop and Reset.

The slow-transfer test waited for the listing to report that the file was editable, then renamed it on the first request. A two-viewer browser test kept a typed name in an open dialog while a second listener paused the song, then saved the name after that player closed.

Physical iOS and Android checks remain open for hardware media keys, screen-lock and background continuation, and the audible quality of transitions. The fade uses approximately 100 milliseconds at each end on browsers that support programmatic media volume. Background suspension, autoplay restrictions, and hardware volume control are device-dependent.

## 2.1 checkpoint results

The December 5, 2026 run passed all 17 integration tests on Apple silicon and in an emulated Debian ARM64 guest with Landlock enabled. The tests used generated fixtures and a small checked-in WebM. Headless Chrome exercised the built viewer at phone and desktop widths.

| Area                    | Checks performed                                                                                                                                                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pairing and connections | Unpaired viewer, asset, direct file, download, HEAD and range requests were denied. A one-use scan issued a remembered cookie. Changing roots preserved the pairing. Reset revoked it and disconnected live viewers. Stop interrupted an active transfer.                                                               |
| Viewer and settings     | Two WebSocket clients received policy snapshots and updates. The headless viewer closed open edit dialogs when permission was revoked. Search applied 250 ms after the final keystroke. The file area stayed on a solid background in both color schemes.                                                               |
| Browsing and previews   | Nested folders, browser Back, literal encoded names, hidden entries and directory links were exercised. The browser drew image and video frames into canvases. The fixture tree was unchanged after previewing.                                                                                                         |
| Rename and delete       | Tested portable names, byte limits, collision refusal, concurrent requests, stale entries, permission and origin checks, and directory refusal. Removing regular and broken symlinks or a shortcut preserved the sentinel outside the shared folder. Replacing a parent directory with a link did not redirect an edit. |
| Local package           | Built the 2.1 Apple silicon DMG, verified its checksum, executable architecture and ad hoc signature, then mounted it read-only. Headless Chrome exercised its bundled viewer and the signed app’s bundled edit helper with a test server.                                                                              |
| Dependencies and assets | Format, lint, typecheck, build and npm audit passed. The registry check found Express 5.3.0 current. TypeScript remains at 6.0.3. Website captures use the built renderers with synthetic owner state and a disposable share.                                                                                           |

The Windows helper cross-compiled to x64. Its native file and junction behavior, the Windows and Intel macOS desktop apps, physical phone scanning and playback, and OS login/tray integration for 2.1 still need device checks. A LinuxKit kernel with Landlock disabled refused edits. A Debian kernel with Landlock enabled passed the same fixture suite.

## Historical 2.0 verification

The behavioral reference is Givetron commit `829a05e`. The local verification run on December 5, 2026 used Node 24.22.3, pnpm 12.26.0, Electron 45.6.1, Forge 8.0.1, and Vite 8.4.1. The first packaged checkpoint downloaded a file through the bundled browser interface and compared its SHA-256 with the source, before the design and distribution pass.

## Original flows exercised

| Flow                                                    | Evidence                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start off, share one folder, show the actual URL and QR | Started the regular Forge development app and the packaged app from disposable profiles. Started sharing through the UI, decoded the rendered QR and matched it to the displayed address. Downloaded a file through that address.                                                                                    |
| Folder selection and persistence                        | On macOS, selected a different folder in the actual native picker, saved it, and fetched its file. Packaged smoke tests exercised save, quit and relaunch. Settings were locked while sharing. Quitting with the macOS picker open also completed.                                                                   |
| Minimize to tray by closing the window                  | Closed the window during a share and fetched its list. On macOS, activated **Open Givetron** and **Quit** from the real menu-bar menu. The window reopened and quitting disconnected the share.                                                                                                                      |
| Errors, retry, and Stop                                 | Occupied the actual LAN port, observed the desktop error with no QR or URL, released it, and retried. Loopback tests covered unavailable folders, client cancellation, interruption of a large transfer on Stop, and restart on the same port.                                                                       |
| Flat list and search                                    | Verified newest-first ordering, readable sizes, subdirectory and symlink exclusion, empty lists, case-insensitive filtering, and a no-match browser state. A disappeared file returned 404. Replacing the selected directory invalidated access.                                                                     |
| Open, play, and download                                | Chromium downloaded a filename containing Unicode, spaces and a literal percent sign and produced the source SHA-256. WAV and WebM played inline and resumed after a seek. HTTP tests covered whole files, HEAD, valid and unsatisfiable ranges, empty media, literal encoded names, and active-content attachments. |
| Settings migration and attribution                      | Fresh installs created the dedicated home subdirectory. Fixtures covered the original store name and both legacy profile names, missing and invalid settings, and persistence. The browser About route rendered. Both apps retain Antonio Ramirez’s attribution and the original MIT license.                        |
| Public site                                             | Captured the running packaged owner and browser interfaces. Chrome loaded the static page and assets at widths of 320, 390, 768 and 1280 pixels. Unpublished and published-release fixtures exercised the fallback and all seven download links.                                                                     |

The frozen install, dependency audit, format check, lint, type checks, six integration tests, and production build passed. Use the [distribution guide](DISTRIBUTION.md) to repeat the checks.

## Distribution results

| Package                 | Build and verification                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS ARM64 DMG         | Built on Apple silicon, verified the disk image and ad hoc app signature, mounted read-only, and exercised the app from the image.                                            |
| macOS Intel DMG         | Cross-built on Apple silicon. Verified the x86_64 binary, disk image and ad hoc signature. Ran the full sharing smoke test from the mounted image under Rosetta.              |
| Linux ARM64 DEB and RPM | Built in a local ARM64 Linux container. Checked Debian and RPM architectures and launched the app extracted from each package under Xvfb. Both passed the sharing smoke test. |
| Linux x64 DEB and RPM   | Built in an x64 Linux container under emulation. Checked package architectures and exercised each extracted app under Xvfb.                                                   |
| Windows x64 ZIP         | Cross-built the ZIP. Verified archive integrity, the x86-64 PE header, desktop archive, tray icon and browser assets. A native Windows launch remains open.                   |

Seven packages and their SHA256SUMS are in the ignored `apps/desktop/out/make/` directory. The macOS bundle ID is `com.electron.givetronhome`. The local release workflows and website are ready for separate publication.

## Deliberate behavior changes and remaining checks

- The display name is **Givetron**. Stop sharing before editing the folder or port. An invalid saved folder requires an explicit correction.
- The browser’s placeholder Settings route redirects to Files. Active content downloads as an attachment. Missing folders show an error, and symlinks are excluded.
- Verify a physical QR scan, playback, seeking, and the device’s saved download in mobile Safari and Android Chrome. The narrow browser screenshots and Chromium tests used a desktop machine.
- A native Windows run, physical Intel Mac and Raspberry Pi checks, and signed public distribution remain outside the locally exercised environments. The Linux tests used extracted package contents in containers. The GitHub-hosted matrix has not run.
