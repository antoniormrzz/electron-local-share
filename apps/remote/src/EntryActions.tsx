import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { portableName, type SharedFile, type ViewerPolicy } from '@givetron/protocol';

type Action = 'rename' | 'delete';

export default function EntryActions({
  file,
  policy,
  recheck,
}: {
  file: SharedFile;
  policy: ViewerPolicy;
  recheck: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    wrapper.current
      ?.querySelector<HTMLElement>('[role="menuitem"]')
      ?.focus({ preventScroll: true });
    function outside(event: Event) {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  return (
    <div className="file-actions" ref={wrapper}>
      <button
        ref={trigger}
        className="icon-button"
        aria-label={'Actions for ' + file.name}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setAbove((trigger.current?.getBoundingClientRect().bottom ?? 0) + 160 > innerHeight);
          setOpen(!open);
        }}
      >
        <Icon name="more" />
      </button>
      {open && (
        <div
          className={'action-menu' + (above ? ' above' : '')}
          role="menu"
          aria-label={'Actions for ' + file.name}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              close();
            }
            if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
              e.preventDefault();
              const items = Array.from(
                e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'),
              );
              const i = items.indexOf(document.activeElement as HTMLElement);
              const next =
                e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? items.length - 1
                    : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
              items[next]?.focus();
            }
          }}
        >
          {file.kind === 'file' && (
            <a
              role="menuitem"
              href={'/api/file/' + file.url + '?download=1'}
              download
              onClick={close}
            >
              <Icon name="download" />
              Download
            </a>
          )}
          {(['rename', 'delete'] as const).map(
            (kind) =>
              !file.inUse &&
              policy[kind] && (
                <button
                  role="menuitem"
                  key={kind}
                  className={kind}
                  onClick={() => {
                    close();
                    setAction(kind);
                  }}
                >
                  <Icon name={kind} />
                  {kind === 'rename' ? 'Rename file' : 'Delete file'}
                </button>
              ),
          )}
        </div>
      )}
      {action && policy[action] && (
        <EditDialog
          recheck={recheck}
          file={file}
          action={action}
          done={() => {
            setAction(null);
            trigger.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </div>
  );
}

function EditDialog({
  recheck,
  file,
  action,
  done,
}: {
  file: SharedFile;
  action: Action;
  done: () => void;
  recheck: () => Promise<void>;
}) {
  const renaming = action === 'rename';
  const label = renaming ? 'Rename' : 'Delete';
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(file.name);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
  }, []);
  async function submit() {
    if (busy || file.inUse) return;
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
      if (response.status === 423) {
        setError('');
        await recheck();
        return;
      }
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
    <dialog onClose={done} ref={dialog} aria-label={label + ' file'}>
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
        {file.inUse ? <p role="status">File in use</p> : error && <p role="alert">{error}</p>}
        <div>
          <button type="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button
            className={action}
            disabled={file.inUse || busy || (renaming && name === file.name)}
          >
            {label}
          </button>
        </div>
      </form>
    </dialog>
  );
}
