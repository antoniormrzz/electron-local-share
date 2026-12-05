# Givetron

Share a folder from a Mac, Windows PC, or Linux computer with people on the same local network. Scan a QR code to watch a video with subtitles, listen to a folder of music, browse photos, or exchange files. Visitors use their own browser. The desktop app serves the files directly.

[Product website](https://givetron.netlify.app/) · [Published downloads](https://github.com/antoniormrzz/electron-local-share/releases) · [Distribution guide](docs/DISTRIBUTION.md) · [Verification report](docs/PARITY.md)

![Givetron’s desktop sharing window](website/assets/desktop.webp)

## Share a folder and pair a browser

1. Open Givetron on the computer that holds the files. In the **Settings** cog, select **Choose folder** under **Connection settings**, then **Save connection settings**. A fresh install starts with the `givetronshare` folder in your home directory and port `3000`.
2. Return to the main screen with the back arrow and select **Start sharing**. Connect the phone or second computer to the same local network. It can use Wi-Fi even if the host uses Ethernet.
3. Scan the QR code and open it in the browser you’ll use for Givetron. Alternatively, use **Copy pairing URL** on the desktop and open the entire link in that browser. Each successful pairing uses up the invitation. Use the current QR code or pairing URL for the next browser.
4. Once the viewer says **Connected**, bookmark the short address. **Copy URL** copies it on the desktop. That browser can now open the short address and direct file links. A new browser, private window, or browser whose cookies were cleared needs its own scan.

If the camera preview opens an empty page, use **Copy pairing URL** and open the current, complete link directly in your usual browser. If the desktop address itself is unreachable, check that sharing is on, both devices can reach each other on the network, and the selected network connection belongs to that network.

## Manage connections and desktop startup

- **Network connection and port.** Stop sharing before changing the folder, port, or adapter. Leave **Network connection** on **Automatic**, or select the interface with the Wi-Fi or Ethernet address your visitors can reach. Select **Save connection settings**, return to the main screen, and start sharing again. Use the displayed address if it changed.
- **Remember or revoke access.** Changing the shared folder keeps your paired browsers. To choose who can see the next folder, use **Reset connections** in Settings. Confirm to disconnect everyone and invalidate their remembered access, then share the fresh QR code. Givetron remembers up to 32 browser sessions, each for up to a year.
- **Tray and login.** Closing the desktop window keeps sharing running. Use the Givetron tray or menu bar icon to see the sharing status, reopen the window, start or stop sharing, or quit. Turn on **Start at login** in the installed app to launch it when you sign in. Sharing starts off each time the app launches.
- **End a session.** Select **Stop sharing** to disconnect viewers and cut off active streams and transfers. Browsers you’ve paired can reconnect when you share again. The connection uses local HTTP, so choose a network you trust. If the selected connection disappears, Givetron switches to **Automatic**. If the active sharing address disappears, sharing stops. Start again to get the new URL and QR code.

## Browse, search and download

Open a folder by tapping its name. Folders appear first in alphabetical order, followed by files ordered by most recently modified. Tap `../` to go up one level or **Givetron** at the top to return to the shared folder. The shared folder is the top of the browser view.

Type part of a filename in the search box. Results update after you pause typing and cover the current folder only. Clear the search to see everything again. Changes made on the desktop or by another visitor appear automatically. The header shows the connection status, and the viewer follows your device’s light or dark appearance.

Open a file’s three-dot menu and choose **Download** to save a copy. Image and video thumbnails are generated in the viewer’s memory. Showing a thumbnail creates no preview file on the host and leaves the original available for edits.

## Watch a video with subtitles

Tap the video’s filename to open the player. Use its playback controls to pause or seek, **Subtitles** below the video to choose captions, and **×** to close the player. If the browser can’t play that video format, use **Download** in the file’s menu to open a copy in another player.

After at least five seconds, closing an unfinished video saves your place in this browser. Reopen it at the same Givetron address and choose **Resume at** the displayed time or **Start over**. Closing that choice keeps your place and leaves the file free for others to edit. Finishing the video clears its bookmark. You can resume after the host restarts sharing. A replacement file starts fresh.

### Make subtitles available to everyone

1. Put each subtitle file in the **same folder** as the video. Copy the video filename exactly, including spaces, punctuation and capitalization, up to its last extension. Add a language tag if you have one, then `.srt` or `.vtt`. For example, the following five files can sit together.

   ```text
   Night Train.mp4
   Night Train.srt
   Night Train.en.srt
   Night Train.es.srt
   Night Train.pt-BR.vtt
   ```

2. Open **Night Train.mp4**, tap **Subtitles**, and select a track. The untagged file appears as **Default**. The other three are labeled by language. When two tracks have the same language label, the menu adds their file formats. You can add tracks while the video is open. Place them on the desktop or use the viewer’s **Upload files** action if the host has enabled it.
3. Switch tracks at any time or choose **Off**. Captions start off on a fresh browser. The viewer remembers a selected language and looks for it on the next video, trying another variant of the same language if necessary. If no match exists, captions stay off for that video. Choosing **Off** is also remembered. An untagged **Default** track applies to the current video.

### Use a subtitle file from your own device

Open the video and tap **Subtitles → Open from this device…**. This is the first action above the language list, even when there are no shared subtitles. On a phone in native fullscreen, return to the inline player to see it. Choose an SRT or WebVTT file from your device. Its name can differ from the video’s. Only your browser uses it, and desktop uploads can stay off. Select the file again when you reopen the video.

### Adjust subtitle timing

Choose a subtitle track, then reopen **Subtitles** below the video. If the words appear after the speaker says them, tap **Earlier 0.5s**. If they appear too soon, tap **Later 0.5s**. Each tap takes effect immediately. Keep tapping while you listen, or pause on a line to fine-tune it. **Reset** returns to **Original timing**.

This browser remembers each adjustment for that video and track, including a private subtitle you select again. A different language has its own timing. You can return to fullscreen after adjusting. The original subtitle file stays unchanged.

### Write or troubleshoot a subtitle

Save a plain-text file as UTF-8 with a real `.srt` extension. Here is a complete first cue for `Night Train.en.srt`. It appears from one to four seconds into the video.

```text
1
00:00:01,000 --> 00:00:04,000
The train leaves at dawn.
```

Leave a blank line between cues and number the next one `2`. For a translation, copy the file, keep the numbers and times, and translate the caption lines. For example, the same cue in `Night Train.es.srt` could read “El tren sale al amanecer.”

If a language is missing from **Subtitles**, check the folder, spelling, and true extension, especially `.srt.txt`. If a listed track shows no text, select it and seek to a cue’s time. Each file can be up to **4 MiB**. Use UTF-8 for either format, or UTF-16 with a byte-order mark for SRT. A WebVTT file starts with `WEBVTT` and a blank line.

## Listen to a folder of music

Tap a playable song to open the bottom player. Its queue contains the playable songs directly in that song’s folder, in the same newest-first order as the full file list. Searching for one song still lets you hear the next song in the folder. Browsing elsewhere keeps the original queue playing. Songs in nested folders have their own queues.

Expand the player to seek, go back or forward, toggle shuffle, or cycle repeat through off, all songs, and one song. Only one song plays at a time in your browser. Where supported, the player prepares the next track, softens transitions, and responds to your device’s media controls. MP3, M4A, AAC, WAV, Ogg, Opus, FLAC and WebM audio playback depend on the browser’s format support. Opening a video closes the music player. Opening a photo lets the music continue.

## View photos or play a slideshow

Tap a photo to view it on its own. Swipe, use the on-screen arrows, or press the left and right arrow keys to move through pictures in that folder. **Play slideshow** advances every five seconds and wraps to the first photo. The slideshow uses the full folder’s images even if you started from search results. Each viewer controls their own slideshow.

Use the download icon to save the displayed image, **Pause slideshow** to stay on it, or **×** or Escape to close. Supported image types include JPEG, PNG, GIF, WebP, AVIF and BMP when your browser can display them.

## Read and edit text documents

Tap a **.txt** or **.md** file to read it. Markdown opens with formatted headings, lists, tables, and code. Tap **Edit** to work with its plain-text source. Images show their descriptions, and web links open only when tapped. You can select and copy text, or keep music playing while you read. The viewer opens UTF-8 documents up to **1 MiB (1,048,576 bytes)**. For a larger file or an unsupported encoding, choose **Download**.

Turn on **Settings → Allow text editing** on the desktop to let paired visitors edit and create documents. This switch starts off. In the viewer, tap **Edit** on a document, or tap **New text file** in the destination folder, enter a filename, and choose **.txt** or **.md**.

Tap **Save**, or press **Ctrl+S** or **Command+S**, to write the file and return to reading. A new file first appears in the folder when saved. Choose an unused name. Only one tab can edit a file at a time. Other visitors can read or download the last saved version.

If Wi-Fi drops, keep the tab open. Your unsaved draft stays in its memory. The host releases an abandoned lock after 30 seconds. When the connection returns, editing resumes if the file is unchanged and available. If another visitor is editing, use **Try editing again** after they finish. If the file changed, choose **Save as a copy** or **Reload latest**. You can also copy your draft if editing becomes unavailable. Reloading or closing the tab loses unsaved text.

A file marked **Restricted file** has an unverified identity or multiple hard links. Givetron withholds its contents and previews. See the [desktop security review](docs/SECURITY-REVIEW.md) for the tested boundaries and platform limits.

## Choose what visitors can change

The desktop **Settings** switches apply to all paired browsers. **Allow uploads**, **Allow new folders**, **Allow text editing**, **Allow rename**, and **Allow delete** each start off. Switch one on or off while sharing and the corresponding controls appear or disappear on connected devices. **Hide dotfiles** starts on and hides files and folders whose names begin with a dot, including `.DS_Store`.

- **Rename a file.** Open its three-dot menu, choose **Rename file**, enter the new filename including its extension, and confirm. Choose an unused name.
- **Delete a file.** Open its menu, choose **Delete file**, check the name, and confirm. This removes the file from the shared disk. Removing a shortcut removes the link itself.
- **File in use.** Close the player or image viewer on every device that has the file open, and let active transfers finish or cancel them. Pausing playback keeps the file open. Once released, the rename and delete actions return.
- **Create a folder.** Browse to the intended parent, tap **New folder** (the folder-plus icon), enter a name, and choose **Create folder**. If that name exists, choose another. To rename or delete a folder, use the host computer.

Use a single filename or folder name that works on macOS, Windows and Linux. Names may contain spaces and Unicode letters and must fit within 255 UTF-8 bytes and 255 UTF-16 code units, including the extension. Avoid control characters, trailing spaces or periods, Windows device names such as `CON` or `NUL`, and characters such as `< > : " / \ | ? *`.

## Upload files to the current folder

1. Have the host enable **Allow uploads**. In the paired browser, navigate to the destination folder, tap **Upload files** (the up arrow), and select one or more files.
2. Check the destination, names, count and total size, then tap **Upload**. Each selection can contain up to **100 files** and **5 GB total** (5,000,000,000 bytes). The same 5 GB limit applies to an individual file.
3. Follow each file through **Sending**, **Saving…**, and **Saved**. **Keep browsing** lets you leave the progress sheet without changing the destination. Return to the progress indicator to see the result. **Cancel remaining** stops the unfinished work and keeps files already saved. **Retry unsaved files** retries the rest.

Completed uploads appear automatically. If a name already exists, Givetron tries available names such as `Photo (1).jpg`, preserving the extension and shortening the stem if needed. It tries up to 20 names including the original. If none is free, give the file a different name on your device and select it again. Existing files are preserved.

## Run locally

Use the Node version in `.nvmrc` and pnpm version in `package.json`. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm make` creates the installer or archive for your current operating system and architecture in `apps/desktop/out/make/`. Use `pnpm package` for an unpacked app. `pnpm smoke` exercises the viewer in headless Chrome with repository-local fixtures. The development build and installed app both start with sharing off.

## Development

`apps/desktop` owns the Electron window, settings, tray, and HTTP file server. `apps/remote` is the browser client bundled into the desktop package. Shared contracts and filename filtering live in `libs/protocol`. The static product site lives in `website/`.

Run `pnpm audit`, `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm smoke` from the root. The smoke check uses headless Chrome and disposable files. See the distribution guide for checks against the actual installers.

Givetron is free software by Antonio Ramirez, distributed under the [MIT License](LICENSE).
