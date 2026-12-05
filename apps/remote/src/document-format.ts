export const plainText = (raw: string) => raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

// Keep existing line endings for unchanged lines. New lines use the document's first separator.
export function fileText(original: string, draft: string) {
  const bom = original.startsWith('\uFEFF') ? '\uFEFF' : '';
  const separators = original.match(/\r\n|\r|\n/g);
  if (!separators) return bom + draft;
  const first = separators[0]!;
  if (separators.every((s) => s === first)) return bom + draft.replace(/\n/g, first);
  const before = plainText(original).split('\n'),
    after = draft.split('\n');
  let prefix = 0,
    suffix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix])
    prefix++;
  while (
    suffix < Math.min(before.length, after.length) - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  )
    suffix++;
  return (
    bom +
    after
      .map((line, i) => {
        if (i === after.length - 1) return line;
        const index = i >= after.length - 1 - suffix ? i + before.length - after.length : i;
        return (
          line +
          (i < prefix || i >= after.length - 1 - suffix || before.length === after.length
            ? (separators[index] ?? first)
            : first)
        );
      })
      .join('')
  );
}
