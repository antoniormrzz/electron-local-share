// The package labels stay readable when the release is unavailable.
const repo = 'antoniormrzz/electron-local-share';
async function showDownloads() {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`);
  if (!res.ok) return;
  const release = await res.json();
  if (
    release?.draft !== false ||
    release.prerelease !== false ||
    typeof release.tag_name !== 'string' ||
    !/^v\d+\.\d+\.\d+$/.test(release.tag_name) ||
    !Array.isArray(release.assets)
  )
    return;
  const tag = release.tag_name;
  const version = tag.slice(1);
  const filenames = {
    apple: `Givetron-${version}-arm64.dmg`,
    intel: `Givetron-${version}-x64.dmg`,
    windows: `Givetron-win32-x64-${version}.zip`,
    xdeb: `givetron_${version}_amd64.deb`,
    adeb: `givetron_${version}_arm64.deb`,
    xrpm: `givetron-${version}-1.x86_64.rpm`,
    arpm: `givetron-${version}-1.arm64.rpm`,
  };
  let available = 0;
  for (const item of document.querySelectorAll('[data-package]')) {
    const name = filenames[item.dataset.package];
    const url = `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(name)}`;
    if (!release.assets.some((asset) => asset?.name === name && asset.browser_download_url === url))
      continue;
    const link = document.createElement('a');
    link.href = url;
    link.textContent = item.textContent;
    item.replaceChildren(link);
    available++;
  }
  if (available)
    document.getElementById('availability').textContent =
      `Download version ${version} for your computer.`;
}
showDownloads().catch(() => {
  /* Keep the offline fallback. */
});
