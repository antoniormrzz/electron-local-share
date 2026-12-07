// The parent sends bytes from its already-validated file descriptor. This process
// receives neither a filesystem path nor a pairing credential.
const sharp = require('sharp');
const { once } = require('node:events');
const { setPriority, constants } = require('node:os');
try {
  setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  // Some hosts manage scheduling priority themselves.
}
sharp.cache(false);
sharp.concurrency(1);
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({
  operation: [
    'VipsForeignLoadJpegBuffer',
    'VipsForeignLoadPngBuffer',
    'VipsForeignLoadWebpBuffer',
    'VipsForeignLoadNsgifBuffer',
    'VipsForeignLoadHeifBuffer',
  ],
});

process.on('disconnect', () => process.exit());
process.on('message', async (size) => {
  if (!Number.isSafeInteger(size) || size <= 0 || size > 32 * 1024 * 1024) process.exit(1);
  const input = Buffer.allocUnsafe(size);
  for (let offset = 0; offset < size;) {
    const chunk = process.stdin.read(Math.min(size - offset, 65536));
    if (!chunk) {
      await once(process.stdin, 'readable');
      continue;
    }
    chunk.copy(input, offset);
    offset += chunk.length;
  }
  try {
    const tile = await sharp(input, { limitInputPixels: 50_000_000, ignoreIcc: true })
      .autoOrient()
      .resize(80, 80)
      .webp({ quality: 72 })
      .timeout({ seconds: 4 })
      .toBuffer();
    process.send(tile);
  } catch {
    process.send(null);
  }
});
