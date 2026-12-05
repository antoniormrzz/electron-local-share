// Only link to assets returned by GitHub for this published release.
const repo = 'antoniormrzz/electron-local-share';
const tag = 'v2.2.0';
const formats = {
  apple: /-arm64\.dmg$/i,
  intel: /-x64\.dmg$/i,
  windows: /win32-x64.*\.zip$/i,
  xdeb: /amd64\.deb$/i,
  adeb: /arm64\.deb$/i,
  xrpm: /x86_64\.rpm$/i,
  arpm: /(?:aarch64|arm64)\.rpm$/i,
};
async function showDownloads() {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${tag}`);
  if (!res.ok) return;
  const release = await res.json();
  if (
    release.draft ||
    release.prerelease ||
    release.tag_name !== tag ||
    !Array.isArray(release.assets)
  )
    return;
  let available = 0;
  for (const item of document.querySelectorAll('[data-package]')) {
    const match = formats[item.dataset.package];
    const asset = release.assets.find(
      (a) =>
        match.test(a.name) &&
        a.browser_download_url ===
          `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(a.name)}`,
    );
    if (!asset) continue;
    const link = document.createElement('a');
    link.href = asset.browser_download_url;
    link.textContent = item.textContent;
    item.replaceChildren(link);
    available++;
  }
  if (available)
    document.getElementById('availability').textContent =
      'Download version 2.2.0 for your computer.';
}
showDownloads().catch(() => {
  /* The release index remains available when GitHub is offline. */
});
