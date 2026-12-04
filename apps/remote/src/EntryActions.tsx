import { useEffect, useRef, useState } from 'react';
import { portableName, type SharedFile } from '@givetron/protocol';

export default function EntryActions({
  file,
  action,
}: {
  file: SharedFile;
  action: 'rename' | 'delete';
}) {
  const renaming = action === 'rename';
  const label = renaming ? 'Rename' : 'Delete';
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(file.name);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    return () => element?.close();
  }, []);
  async function submit() {
    if (renaming && !portableName(name)) {
      setError('Use a filename valid on macOS, Windows and Linux, up to 255 bytes.');
      return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          relative: file.relative,
          version: file.version,
          ...(renaming ? { name } : {}),
        }),
      });
      if (!response.ok)
        throw new Error(
          (await response.json().catch(() => ({}))).error ?? label + ' is unavailable.',
        );
      dialog.current?.close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'File operation failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="entry-action"
        aria-label={label + ' ' + file.name}
        onClick={() => {
          setError('');
          setName(file.name);
          dialog.current?.showModal();
        }}
      >
        {label}
      </button>
      <dialog ref={dialog} aria-label={label + ' file'}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <h2>
            {label} {file.kind === 'link' ? 'shortcut' : 'file'}
            {renaming ? '' : ' permanently?'}
          </h2>
          <p>{file.relative}</p>
          {renaming && (
            <label>
              New filename
              <input required value={name} onChange={(e) => setName(e.target.value)} />
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          <div>
            <button type="button" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button disabled={busy || (renaming && name === file.name)}>{label}</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
