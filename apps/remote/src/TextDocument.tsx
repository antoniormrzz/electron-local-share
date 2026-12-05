import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';
import { documentLimit, portableName, type SharedFile } from '@givetron/protocol';
import type { useConnection } from './use-connection';
import Icon from './Icon';
import {
  documentPost,
  DocumentRequestError,
  randomId,
  useDocumentSession,
} from './document-session';
import { fileText, plainText } from './document-format';

const MarkdownPage = lazy(() => import('./MarkdownPage'));

// Keep the source readable if a parser or lazy chunk fails.
class DocumentPreview extends Component<{ text: string }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    const source = <pre className="document-page">{this.props.text}</pre>;
    if (this.state.failed) return source;
    return (
      <Suspense fallback={source}>
        <MarkdownPage text={this.props.text} />
      </Suspense>
    );
  }
}

export type DocumentTarget = { file?: SharedFile; dir: string; folderKey: string };
type DocumentData = { text: string; version: string; editable: boolean; editing: boolean };
type Props = {
  target: DocumentTarget;
  connection: ReturnType<typeof useConnection>;
  close: () => void;
};
const urlPath = (relative: string) => relative.split('/').map(encodeURIComponent).join('/');
const blank = { text: '', version: '', editing: false, editable: true };

export default function TextDocument({ target, connection, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(target.file?.name ?? '');
  const [base, setBase] = useState<DocumentData | null>(target.file ? null : blank);
  const [data, setData] = useState<DocumentData | null>(null);
  const [session, setSession] = useState<{ relative: string; version: string; tab: string } | null>(
    null,
  );
  const [draft, setDraft] = useState('');
  const [stem, setStem] = useState('');
  const [extension, setExtension] = useState('.txt');
  const [notice, setNotice] = useState('');
  const [readError, setReadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [uncertain, setUncertain] = useState<{ operation: string; name: string } | null>(null);
  const [openedEditor, setOpenedEditor] = useState(false);
  const [historyId] = useState(randomId);
  const [copyStatus, setCopyStatus] = useState('');
  useEffect(() => {
    if (!copyStatus) return;
    const timer = setTimeout(() => setCopyStatus(''), 2500);
    return () => clearTimeout(timer);
  }, [copyStatus]);
  const [copying, setCopying] = useState(false);
  const creating = (!name || copying) && !!base;
  const dirty = !!base && (draft !== plainText(base.text) || (creating && !!(stem || draft)));
  const connected = connection.status === 'Connected';
  const allowed = connected && connection.policy.editText;
  const relative = target.dir ? target.dir + '/' + name : name;
  const { token, failure, retry } = useDocumentSession(session, connection);
  if (token && !openedEditor) setOpenedEditor(true);
  const mismatch = !!session && (!!readError || (!!data && data.version !== session.version));
  const raw = useMemo(
    () => (creating ? draft : fileText(base?.text ?? '', draft)),
    [creating, base, draft],
  );
  const size = useMemo(() => new TextEncoder().encode(raw).length, [raw]);
  const writing = creating || openedEditor;
  const canSave =
    allowed &&
    !busy &&
    !uncertain &&
    size <= documentLimit &&
    (creating ? !!stem && portableName(stem + extension) : !!token && dirty && !mismatch);
  const canLeave = () => !busy && (!dirty || window.confirm('Discard unsaved changes?'));
  const requestClose = () => {
    if (canLeave()) close();
  };
  const pop = useEffectEvent(() => {
    if (canLeave()) close();
    else history.pushState({ document: historyId }, '');
  });
  useEffect(() => {
    dialog.current?.showModal();
    history.pushState({ document: historyId }, '');
    const onPop = () => pop();
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (history.state?.document === historyId) history.back();
    };
  }, [historyId]);
  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy]);
  useEffect(() => {
    if (!name || !connected) return;
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch('/api/document/' + urlPath(relative), {
          signal: controller.signal,
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error ?? 'This document is unavailable.');
        if (!controller.signal.aborted) {
          setData(result);
          setReadError('');
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setReadError(err instanceof Error ? err.message : 'Document unavailable.');
          setData(null);
        }
      }
    }
    void read();
    return () => controller.abort();
  }, [relative, name, connected, connection.revision, attempt]);
  function leaveEdit() {
    setSession(null);
    setBase(null);
    setOpenedEditor(false);
    setCopying(false);
    setDraft('');
    setStem('');
  }
  function saved(savedName: string) {
    leaveEdit();
    setData(null);
    setName(savedName);
    setUncertain(null);
    setNotice('Saved');
    setAttempt((n) => n + 1);
  }
  const acknowledge = useEffectEvent(saved);
  useEffect(() => {
    if (!uncertain || !connected) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const result = await documentPost('receipt', { operation: uncertain!.operation });
        if (disposed) return;
        if (result.pending && !result.saved) {
          timer = setTimeout(check, 1000);
          return;
        }
        if (result.saved) acknowledge(uncertain!.name);
        else {
          setUncertain(null);
          setNotice('Save could not be confirmed. Check the file before trying again.');
        }
      } catch {
        if (!disposed) timer = setTimeout(check, 2000);
      }
    }
    void check();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [uncertain, connected]);
  async function save() {
    if (!canSave || !base) return;
    const destName = creating ? stem + extension : name;
    const operation = randomId();
    setBusy(true);
    setNotice('');
    try {
      await documentPost('save', {
        operation,
        relative: target.dir ? target.dir + '/' + destName : destName,
        folderKey: target.folderKey,
        text: raw,
        ...(creating ? {} : { token, version: base.version }),
      });
      saved(destName);
    } catch (err) {
      if (!(err instanceof DocumentRequestError)) setUncertain({ operation, name: destName });
      setNotice(
        err instanceof DocumentRequestError
          ? err.message
          : 'Checking whether the desktop saved your file…',
      );
    } finally {
      setBusy(false);
    }
  }
  function begin() {
    if (!data) return;
    setBase(data);
    setDraft(plainText(data.text));
    setNotice('');
    setSession({ relative, version: data.version, tab: randomId() });
  }
  function asCopy() {
    setSession(null);
    setCopying(true);
    setStem(name.replace(/\.(txt|md)$/i, '') + ' copy');
    setExtension(name.toLowerCase().endsWith('.md') ? '.md' : '.txt');
    setNotice('');
  }
  function discard() {
    if (!canLeave()) return;
    if (!name) {
      close();
      return;
    }
    leaveEdit();
    setNotice('');
    setAttempt((n) => n + 1);
  }
  const message = !connected
    ? writing
      ? 'Reconnecting · Draft kept in this tab'
      : 'Reconnecting to the desktop…'
    : !allowed && writing
      ? 'Editing was turned off. You can copy or discard your draft.'
      : mismatch
        ? 'This document changed. Your draft is still here.'
        : session && !token
          ? failure || 'Connecting to the editor…'
          : notice;
  return (
    <dialog
      ref={dialog}
      className="document-sheet"
      aria-label="Text document"
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void save();
        }
      }}
    >
      <div className="document-bar">
        <h2>{creating ? 'New text file' : name}</h2>
        {!base && allowed && data?.editable && !data.editing && (
          <button onClick={begin}>Edit</button>
        )}
        <button aria-label="Close document" className="icon-button" onClick={requestClose}>
          <Icon name="close" />
        </button>
      </div>
      {creating && (
        <div className="document-name">
          <label>
            Filename
            <input
              autoFocus
              value={stem}
              disabled={busy}
              onChange={(e) => setStem(e.target.value)}
            />
          </label>
          <label>
            Format
            <select
              value={extension}
              disabled={busy}
              onChange={(e) => setExtension(e.target.value)}
            >
              <option>.txt</option>
              <option>.md</option>
            </select>
          </label>
          <small>
            {stem && !portableName(stem + extension)
              ? 'Choose a portable filename of up to 255 bytes.'
              : 'Save in ' + (target.dir || 'Shared folder')}
          </small>
        </div>
      )}
      {writing ? (
        <textarea
          autoFocus={!creating}
          aria-label="Document text"
          value={draft}
          spellCheck
          readOnly={busy || !!uncertain || !allowed || (!creating && (!token || mismatch))}
          onChange={(e) => {
            setDraft(e.target.value);
            setNotice('');
          }}
        />
      ) : readError ? (
        <p role="alert">
          {readError}{' '}
          <a download href={'/api/file/' + urlPath(relative) + '?download=1'}>
            Download
          </a>
        </p>
      ) : data ? (
        name.toLowerCase().endsWith('.md') ? (
          <DocumentPreview key={data.version} text={plainText(data.text)} />
        ) : (
          <pre className="document-page">{plainText(data.text)}</pre>
        )
      ) : (
        <p role="status">Opening…</p>
      )}
      {writing && (
        <div className="document-tools">
          <small>
            {dirty ? 'Unsaved changes' : ''}{' '}
            {size > documentLimit
              ? 'Exceeds 1 MiB'
              : size > documentLimit * 0.85
                ? Math.ceil(size / 1024) + ' / 1024 KiB'
                : ''}
          </small>
          {(!allowed || mismatch || (openedEditor && !token)) && (
            <button
              onClick={async () => {
                const field = dialog.current?.querySelector('textarea');
                field?.focus();
                field?.select();
                try {
                  if (!document.execCommand('copy')) throw new Error();
                  setCopyStatus('Copied');
                } catch {
                  setCopyStatus('Choose Copy on your device');
                }
              }}
            >
              {copyStatus || 'Copy draft'}
            </button>
          )}
          {mismatch && allowed && <button onClick={asCopy}>Save as a copy</button>}
          {session && !token && allowed && !mismatch && failure && (
            <button onClick={retry}>Try editing again</button>
          )}
          <button disabled={busy || !!uncertain} onClick={discard}>
            {mismatch ? 'Reload latest' : 'Discard'}
          </button>
          <button className="primary-action" disabled={!canSave} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      )}
      {!writing && session && failure && <button onClick={discard}>Return to reading</button>}
      <p className="document-status" role="status">
        {message || (!base && data?.editing ? 'Someone is editing this file.' : '')}
      </p>
    </dialog>
  );
}
