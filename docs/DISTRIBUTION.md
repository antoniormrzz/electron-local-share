# Building and installing Givetron

## Local development

Use Node 24.22.3 and pnpm 12.26.0. From the repository root, run `pnpm install --frozen-lockfile`, then `pnpm dev`. On macOS, run `pnpm make` and open the DMG in `apps/desktop/out/make/`. Run `pnpm smoke` for the headless viewer check (requires Chrome). To exercise the native shell explicitly, run `pnpm package` followed by `pnpm smoke:native`.

The file-editing helper is built locally with Xcode Command Line Tools on macOS, clang-cl and the Windows SDK on Windows, or a C compiler and Linux UAPI headers on Linux. Linux editing requires openat2 and Landlock ABI 2 or later. When the kernel or filesystem cannot enforce the checks, the operation fails.

On Ubuntu, Linux package builds use `build-essential` and `linux-libc-dev` for the native helper and `fakeroot`, `dpkg-dev` and `rpm` for the installers. Package verification also uses `cpio`, `rpm2cpio`, `xvfb` and `xauth`. macOS DMG generation uses the Xcode command-line tools. The pnpm patches adapt the DMG maker to image-size 2, node-gyp to tar 8, and the Linux installer to the promise-based glob API. The installer also uses the same ASAR reader as Forge.

## Distribution targets

| System                            | Architecture       | Package                   | Installation                                                             |
| --------------------------------- | ------------------ | ------------------------- | ------------------------------------------------------------------------ |
| macOS                             | ARM64 or Intel x64 | DMG for each architecture | Open the DMG, drag Givetron to Applications, then eject the image.       |
| Windows                           | x64                | ZIP                       | Extract the entire ZIP and run Givetron.exe alongside its resources.     |
| Debian / Ubuntu / Raspberry Pi OS | amd64 or arm64     | DEB                       | Run `sudo apt install ./<package>.deb` with the matching local filename. |
| Fedora / RPM-based Linux          | x86_64 or aarch64  | RPM                       | Run `sudo dnf install ./<package>.rpm` with the matching local filename. |

APT and DNF install the desktop runtime dependencies automatically. Alongside Electron’s standard GTK and graphics libraries, the DEB requires `libasound2t64` or `libasound2`, `libcups2t64` or `libcups2`, and `libudev1`. The RPM requires the 64-bit providers of `libasound.so.2`, `libcups.so.2` and `libudev.so.1`. These are shared libraries. You do not need to configure a printer or an audio service to share files.

The macOS apps use ad hoc signatures. Gatekeeper can require approval under System Settings → Privacy & Security for a trusted download. The Windows executable is unsigned and SmartScreen can prompt. Linux packages have no publisher signature. Verify downloads against the release’s SHA256SUMS. The [verification report](PARITY.md) records which packages have actually run.

## Using the share

Sharing starts off after every launch. Choose a readable folder in Settings and a free port from 1 through 65535. Stop before changing either value. Start, then scan the pairing QR or open the pairing URL. Each successful scan rotates the invitation. A paired browser can use the short URL on that host until reset or cookie expiry. Both devices need a network that permits them to reach each other. If a phone cannot connect, check the desktop firewall and guest Wi-Fi client isolation.

A fresh profile creates the dedicated home subdirectory `givetronshare`. Upgrade import checks the current user-data directory and the original `Givetron Home` and `givetron` application-data directories for `givetronhome.json`. A valid port and folder are copied into the new profile. A missing or invalid saved folder requires a selection in Settings. The original preferences remain available.

Visitors can browse subfolders. Dotfiles are hidden by default. Rename and delete each require desktop permission. A delete confirmation displays the relative path. Deleting a link removes its directory entry. Folder deletion is unavailable. Downloads use attachment disposition. Recognized audio, video, image and plain-text types can open inline. Playable formats depend on the browser. Stop or Quit interrupts active transfers.

## Verifying and releasing

Run the quality commands in the README. Run `node scripts/checksums.mjs` after local makes to write `apps/desktop/out/make/SHA256SUMS`. From that directory, `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` verifies the outputs. On macOS, `bash scripts/verify-dmg.sh <file.dmg>` checks the architecture and signature, mounts the image read-only, exercises the app and ejects it. Append `--headless` to verify the packaged viewer and edit helper without opening Electron. On Linux, `bash scripts/verify-linux.sh` checks the architecture recorded in each package and exercises the binaries extracted from both package formats. On Windows, extract the ZIP and pass its executable path to `node scripts/smoke.mjs`.

On both Linux release architectures, CI runs `bash scripts/verify-linux.sh --install`. It checks the dependency fields, saves a text file with each extracted app, and installs each package in a fresh Docker container. Ubuntu 24.04 uses APT with recommendations disabled. Fedora 44 uses DNF with weak dependencies disabled. Each container then runs the installed Electron binary in Node mode and invokes the installed editing helper. To repeat the install checks locally, run the command on a Linux build host with a running Docker engine.

The release workflow defines five native build jobs and seven artifacts. Pull requests run the desktop suite on Linux x64, Windows x64 and macOS ARM64, plus the headless viewer on Linux. Set `GIVETRON_CHROME_PATH` to select a local Chrome executable. A manual release run produces test artifacts and a verified checksum bundle only. A version tag must match all four package manifests and have a corresponding release note in `docs/releases/`. A tag run stages the exact seven versioned package filenames from their expected build jobs, generates SHA256SUMS, and prepares a draft. An annotated tag with the exact standalone line `Publish-Release: true` opts into publication. Run the tag checker locally with `node apps/desktop/scripts/verify-release-tag.mjs v2.5.0`.

## Website

The existing Netlify project can serve the contents of `website/` directly. Its pages, screenshots, logo, and social preview work without a build step. The download buttons follow GitHub’s latest stable release automatically and show each available package. Publishing a new app version requires no website edit or redeploy. The public website and GitHub release are separate publication steps.
