import { useEffect, useRef, useState } from 'react';
import type { SharedFile } from '@givetron/protocol';
import type { useConnection } from './use-connection';
import Icon from './Icon';

export type DocumentTarget = { file?: SharedFile; dir: string; folderKey: string };
type DocumentData = { text: string; version: string; editable: boolean };
type Props = {
  target: DocumentTarget;
  connection: ReturnType<typeof useConnection>;
  close: () => void;
};

export default function TextDocument({ target, connection, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<DocumentData | null>(null);
  const [error, setError] = useState('');
  const file = target.file;
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (!file || connection.status !== 'Connected') return;
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch('/api/document/' + file!.url, { signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? 'Document unavailable.');
        if (!controller.signal.aborted) {
          setData(result);
          setError('');
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Document unavailable.');
          setData(null);
        }
      }
    }
    void read();
    return () => controller.abort();
  }, [file, connection.status, connection.revision]);
  return (
    <dialog
      ref={dialog}
      className="document-sheet"
      aria-label="Text document"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="document-bar">
        <h2>{file?.name}</h2>
        <button aria-label="Close document" className="icon-button" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      {error ? (
        <p role="alert">
          {error}{' '}
          {file && (
            <a download href={'/api/file/' + file.url + '?download=1'}>
              Download
            </a>
          )}
        </p>
      ) : data ? (
        <pre className="document-page">{data.text.replace(/^\uFEFF/, '')}</pre>
      ) : (
        <p role="status">Opening…</p>
      )}
    </dialog>
  );
}
