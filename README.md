# Givetron

Share one folder from a computer with browsers on the same Wi-Fi. Visitors can search by filename, play supported audio and video, or download a copy. The desktop app serves the browser interface and files directly over your local network.

1. **Choose a folder** in Givetron’s desktop Settings. On a fresh install the default is `~/givetronshare` on port `3000`.
2. **Start sharing.** Givetron displays the live address and a QR code. Closing the window keeps the share running in the tray.
3. **Scan and open** on another device connected to the same network. Anyone who can reach the address while sharing is on can read the files directly inside that folder. Select **Stop sharing** to disconnect visitors and end active transfers.

![Givetron’s desktop sharing window](website/assets/desktop.webp)

[Product website](https://givetron.netlify.app/) · [Published downloads](https://github.com/antoniormrzz/electron-local-share/releases) · [Distribution guide](docs/DISTRIBUTION.md) · [Verification report](docs/PARITY.md)

## Run locally

Use the Node version in `.nvmrc` and pnpm version in `package.json`. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm make` creates the installer or archive for your current operating system and architecture in `apps/desktop/out/make/`. Use `pnpm package` for an unpacked app and `pnpm smoke` to exercise it with a temporary profile. The development build and installed app both start with sharing off.

## Development

`apps/desktop` owns the Electron window, settings, tray, and HTTP file server. `apps/remote` is the browser client bundled into the desktop package. Shared contracts and filename filtering live in `libs/protocol`. The static product site lives in `website/`.

Run `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` from the root. See the distribution guide for checks against the actual installers.

Givetron is free software by Antonio Ramirez, distributed under the [MIT License](LICENSE).
