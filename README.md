# Givetron

Share one folder from a computer with browsers on the same Wi-Fi. Visitors can search by filename, play supported audio and video, or download a copy. The desktop app serves the browser interface and files directly over your local network.

1. **Choose a folder** in Givetron’s desktop Settings. On a fresh install the default is `~/givetronshare` on port `3000`.
2. **Start sharing.** Givetron displays the live address and a QR code. Closing the window keeps the share running in the tray.
3. **Scan and open** on another device connected to the same network. Scan the one-use pairing QR or open the pairing URL once. A remembered browser can use the short URL or direct file links. Reset connections to require everyone to pair again. Changing the shared folder preserves pairings. Select **Stop sharing** to disconnect visitors and end active transfers.

Browse subfolders, search the current folder, and preview supported images and videos. The viewer follows the device theme. Dotfiles are hidden by default. Rename and delete are independent desktop permissions, both off initially. Changing either permission updates connected browsers immediately. Folder changes appear automatically, including edits made directly on the computer. While a file is open in a Givetron player or being transferred, paired browsers cannot rename or delete it.

Tap a song to start the folder music player. The queue follows the full source folder in its displayed order and updates as files change. You can search or browse elsewhere while listening. Expand the bottom player for seeking, previous, shuffle and repeat. Starting a video closes the music queue.

Use **CC** in the video player to select subtitles. Place `Movie.srt`, `Movie.en.srt`, or `Movie.tr.vtt` beside `Movie.mp4`, or choose **Open subtitle file…** to use a private file from your device. Each browser remembers the language you choose or an explicit Off. Subtitle files can be up to 4 MiB.

Tap a photo to open the folder slideshow. Swipe or use the arrows to move between images. Play advances every five seconds and loops through the folder while your music continues.

Enable **Allow uploads** or **Allow new folders** in desktop Settings to give paired browsers those actions. Select up to 100 files and 5 GB per upload batch. The review sheet keeps its original destination while you browse. Saved files appear automatically. Matching filenames receive a numbered suffix.

![Givetron’s desktop sharing window](website/assets/desktop.webp)

[Product website](https://givetron.netlify.app/) · [Published downloads](https://github.com/antoniormrzz/electron-local-share/releases) · [Distribution guide](docs/DISTRIBUTION.md) · [Verification report](docs/PARITY.md)

## Run locally

Use the Node version in `.nvmrc` and pnpm version in `package.json`. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm make` creates the installer or archive for your current operating system and architecture in `apps/desktop/out/make/`. Use `pnpm package` for an unpacked app. `pnpm smoke` exercises the viewer in headless Chrome with repository-local fixtures. The development build and installed app both start with sharing off.

## Development

`apps/desktop` owns the Electron window, settings, tray, and HTTP file server. `apps/remote` is the browser client bundled into the desktop package. Shared contracts and filename filtering live in `libs/protocol`. The static product site lives in `website/`.

Run `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` from the root. See the distribution guide for checks against the actual installers.

Givetron is free software by Antonio Ramirez, distributed under the [MIT License](LICENSE).
