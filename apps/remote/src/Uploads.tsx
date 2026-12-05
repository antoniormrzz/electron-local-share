import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { portableName, privateUploadName, selectionError } from '@givetron/protocol';
import Icon from './Icon';
import { sendFile, TransferError, waitForSlot } from './upload-transfer';

type Row = {
  file: File;
  state: 'queued' | 'sending' | 'saving' | 'saved' | 'failed' | 'cancelled';
  bytes: number;
  saved?: string;
  error?: string | undefined;
};
type Selection = { dir: string; folderKey: string; rows: Row[]; id?: string };
export type UploadAction = { open: (key: string) => void };

function size(bytes: number) {
  if (bytes < 1000) return bytes + ' B';
  const unit = bytes < 1e6 ? 1 : bytes < 1e9 ? 2 : 3;
  return Number((bytes / 1000 ** unit).toFixed(1)) + ' ' + ['B', 'KB', 'MB', 'GB'][unit];
}

export default function Uploads({
  dir,
  ref,
  hideDotfiles,
}: {
  dir: string;
  ref: Ref<UploadAction>;
  hideDotfiles: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const destination = useRef({ dir: '', folderKey: '' });
  const controller = useRef<AbortController | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [started, setStarted] = useState(false);
  const [opened, setOpened] = useState(false);
  function show() {
    dialog.current?.showModal();
    setOpened(true);
  }
  useImperativeHandle(
    ref,
    () => ({
      open(folderKey: string) {
        if (selection || error) show();
        else {
          destination.current = { dir, folderKey };
          picker.current?.click();
        }
      },
    }),
    [selection, dir, error],
  );
  useEffect(() => () => controller.current?.abort(), []);
  function choose(files: File[]) {
    if (!files.length) return;
    const validation = selectionError(files);
    setError(validation);
    setStarted(false);
    setSelection(
      validation
        ? null
        : {
            ...destination.current,
            rows: files.map((file) => ({ file, bytes: 0, state: 'queued' })),
          },
    );
    show();
  }
  function update(i: number, patch: Partial<Row>) {
    setSelection(
      (prev) =>
        prev && { ...prev, rows: prev.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) },
    );
  }
  async function run() {
    if (!selection || controller.current) return;
    const operation = new AbortController();
    controller.current = operation;
    const { signal } = operation;
    setBusy(true);
    setStarted(true);
    setError('');
    let id = selection.id;
    try {
      if (!id) {
        const res = await fetch('/api/uploads', {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dir: selection.dir,
            folderKey: selection.folderKey,
            files: selection.rows.map(({ file }) => ({ name: file.name, size: file.size })),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.id) throw new Error(data.error ?? 'Could not start this upload.');
        const batchId = String(data.id);
        id = batchId;
        setSelection((prev) => prev && { ...prev, id: batchId });
      }
      for (const [i, row] of selection.rows.entries()) {
        signal.throwIfAborted();
        if (row.state === 'saved') continue;
        if (
          !portableName(row.file.name) ||
          privateUploadName(row.file.name) ||
          (hideDotfiles && row.file.name.startsWith('.'))
        ) {
          update(i, {
            state: 'failed',
            error: 'Choose a visible, portable filename of up to 255 bytes.',
          });
          continue;
        }
        for (;;) {
          update(i, { state: 'sending', bytes: 0, error: undefined });
          try {
            const saved = await sendFile(id, i, row.file, signal, (bytes) =>
              update(i, { bytes, state: bytes === row.file.size ? 'saving' : 'sending' }),
            );
            update(i, { state: 'saved', bytes: row.file.size, saved });
            break;
          } catch (err) {
            signal.throwIfAborted();
            if (err instanceof TransferError && err.status === 429) {
              update(i, { state: 'queued', bytes: 0 });
              await waitForSlot(signal);
              continue;
            }
            update(i, {
              state: 'failed',
              error: err instanceof Error ? err.message : 'Upload failed.',
            });
            break;
          }
        }
      }
    } catch (err) {
      if (!signal.aborted)
        setError(err instanceof Error ? err.message : 'The upload could not finish.');
      setSelection(
        (prev) =>
          prev && {
            ...prev,
            rows: prev.rows.map((row) =>
              row.state === 'saved' || row.state === 'failed'
                ? row
                : { ...row, state: signal.aborted ? 'cancelled' : 'failed' },
            ),
          },
      );
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }
  function dismiss() {
    if (selection?.id)
      void fetch('/api/uploads/' + selection.id, { method: 'DELETE' }).catch(() => {});
    dialog.current?.close();
    setSelection(null);
    setStarted(false);
    setError('');
  }
  const rows = selection?.rows ?? [];
  const total = rows.reduce((n, r) => n + r.file.size, 0);
  const sent = rows.reduce((n, r) => n + r.bytes, 0);
  const saved = rows.filter((r) => r.state === 'saved').length;
  const failed = rows.filter((r) => r.state === 'failed').length;
  const cancelled = rows.filter((r) => r.state === 'cancelled').length;
  const percent = total ? Math.round((100 * sent) / total) : saved === rows.length ? 100 : 0;
  return (
    <>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        aria-label="Choose upload files"
        onChange={(e) => {
          choose(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      {!opened && selection && (
        <button className="upload-summary" onClick={show}>
          <Icon name="upload" />
          {busy
            ? 'Uploading · ' + percent + '%'
            : started
              ? saved + ' of ' + rows.length + ' saved'
              : 'Review upload'}
        </button>
      )}
      <dialog
        ref={dialog}
        className="upload-sheet"
        aria-label="Upload files"
        onClose={() => setOpened(false)}
      >
        <div className="sheet-heading">
          <h2>Upload files</h2>
          <button
            aria-label="Close upload sheet"
            className="icon-button"
            onClick={() => dialog.current?.close()}
          >
            <Icon name="close" />
          </button>
        </div>
        {selection && (
          <>
            <p className="upload-destination">
              <Icon name="folder" /> <span>{selection.dir || 'Shared folder'}</span>
            </p>
            <p>
              {rows.length} {rows.length === 1 ? 'file' : 'files'} · {size(total)}
            </p>
            {started && (
              <>
                <progress aria-label="Overall upload progress" value={sent} max={total || 1} />
                <p role="status">
                  {busy
                    ? size(sent) + ' of ' + size(total) + ' sent'
                    : [
                        saved + ' saved',
                        failed && failed + ' failed',
                        cancelled && cancelled + ' cancelled',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                </p>
              </>
            )}
            <ul className="upload-list">
              {rows.map((r, i) => (
                <li key={i}>
                  <div>
                    <strong>{r.saved || r.file.name}</strong>
                    <small>
                      {r.state === 'saved' && r.saved !== r.file.name
                        ? 'Saved from ' + r.file.name
                        : size(r.file.size)}
                    </small>
                    {r.error && <small className="upload-error">{r.error}</small>}
                    {r.state === 'sending' && (
                      <progress
                        aria-label={'Progress for ' + r.file.name}
                        value={r.bytes}
                        max={r.file.size || 1}
                      />
                    )}
                  </div>
                  <span>
                    {
                      {
                        queued: 'Queued',
                        sending: 'Sending',
                        saving: 'Saving…',
                        saved: 'Saved',
                        failed: 'Failed',
                        cancelled: 'Cancelled',
                      }[r.state]
                    }
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="sheet-actions">
          {busy ? (
            <>
              <button onClick={() => controller.current?.abort()}>Cancel remaining</button>
              <button onClick={() => dialog.current?.close()}>Keep browsing</button>
            </>
          ) : (
            <>
              <button onClick={dismiss}>{started || !selection ? 'Done' : 'Cancel'}</button>
              {selection && saved < rows.length && (
                <button className="primary-action" onClick={() => void run()}>
                  {started ? 'Retry unsaved files' : 'Upload'}
                </button>
              )}
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
