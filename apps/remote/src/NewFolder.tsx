import { useRef, useState } from 'react';
import { portableName } from '@givetron/protocol';
import Icon from './Icon';

export default function NewFolder({ dir, folderKey }: { dir: string; folderKey: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const openedKey = useRef(folderKey);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function create() {
    if (busy) return;
    if (!portableName(name)) {
      setError('Choose a name valid on macOS, Windows and Linux, up to 255 bytes.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dir, name, folderKey: openedKey.current }),
      });
      if (!res.ok)
        throw new Error(
          (await res.json().catch(() => ({}))).error ?? 'Folder creation is unavailable.',
        );
      dialog.current?.close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create folder.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="icon-button"
        aria-label="New folder"
        title="New folder"
        onClick={() => {
          openedKey.current = folderKey;
          setName('');
          setError('');
          dialog.current?.showModal();
        }}
      >
        <Icon name="folderPlus" />
      </button>
      <dialog aria-label="New folder" ref={dialog}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <h2>New folder</h2>
          <label>
            Folder name
            <input required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {error && <p role="alert">{error}</p>}
          <div>
            <button type="button" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button disabled={busy || !name}>Create folder</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
