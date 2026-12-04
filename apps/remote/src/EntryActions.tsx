import { useEffect, useRef, useState } from 'react';
import { portableName, type SharedFile } from '@givetron/protocol';

export default function EntryActions({ file }: { file: SharedFile }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(file.name);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    return () => element?.close();
  }, []);
  async function submit() {
    if (!portableName(name)) {
      setError('Use a filename valid on macOS, Windows and Linux, up to 255 bytes.');
      return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ relative: file.relative, version: file.version, name }),
      });
      if (!response.ok)
        throw new Error(
          (await response.json().catch(() => ({}))).error ?? 'Rename is unavailable.',
        );
      dialog.current?.close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not rename the file.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="entry-action"
        aria-label={'Rename ' + file.name}
        onClick={() => {
          setError('');
          setName(file.name);
          dialog.current?.showModal();
        }}
      >
        Rename
      </button>
      <dialog ref={dialog} aria-label="Rename file">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <h2>Rename file</h2>
          <p>{file.relative}</p>
          <label>
            New filename
            <input required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {error && <p role="alert">{error}</p>}
          <div>
            <button type="button" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button disabled={busy || name === file.name}>Rename</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
