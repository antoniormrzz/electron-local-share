import Icon from './Icon';
import Player from './Player';
import EntryActions from './EntryActions';
import Thumbnail from './Thumbnail';
import { useConnection } from './use-connection';
import { useEffect, useRef, useState } from 'react';
import { searchFiles } from '@givetron/protocol';
import type { SharedFile, ViewerPolicy } from '@givetron/protocol';
import './styles.css';

export default function Browser() {
  const connection = useConnection();
  return (
    <main>
      <header>
        <div className="bar">
          <a href="/files" className="brand">
            <img src="/icon.svg" alt="" />
            Givetron
          </a>
          <span role="status" className="connection-status">
            {connection.status}
          </span>
        </div>
      </header>
      <section className="surface">
        {connection.status === 'Connected' ? (
          <FileViewer
            key={String(connection.policy.hideDotfiles)}
            revision={connection.revision}
            policy={connection.policy}
          />
        ) : (
          <p>
            {connection.status === 'Pair again'
              ? 'Scan the current QR code to pair again.'
              : 'Waiting for the desktop…'}
          </p>
        )}
      </section>
      <footer>
        <a
          href="https://givetron.netlify.app/"
          rel="noreferrer"
          target="_blank"
          aria-label="Givetron website"
        >
          Givetron <Icon name="external" />
        </a>
      </footer>
    </main>
  );
}

function FileViewer({ revision, policy }: { revision: number; policy: ViewerPolicy }) {
  const dir = new URLSearchParams(location.search).get('dir') ?? '';
  const directoryUrl = (value: string) =>
    '/files' + (value ? '?dir=' + encodeURIComponent(value) : '');
  const [files, setFiles] = useState<SharedFile[]>([]);
  const [query, setQuery] = useState('');
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [playing, setPlaying] = useState<SharedFile | null>(null);
  const reload = useRef<() => void>(() => {});
  useEffect(() => {
    const controller = new AbortController();
    let reading = false;
    let dirty = false;
    // Coalesce events during a slow listing and fetch once more afterwards.
    async function load() {
      dirty = true;
      if (reading) return;
      reading = true;
      while (dirty && !controller.signal.aborted) {
        dirty = false;
        try {
          const response = await fetch('/api/filelist?dir=' + encodeURIComponent(dir), {
            signal: controller.signal,
          });
          if (!response.ok) throw new Error();
          const entries: SharedFile[] = await response.json();
          if (!controller.signal.aborted) {
            setFiles(entries);
            setPhase('ready');
          }
        } catch {
          if (!controller.signal.aborted) setPhase('error');
        }
      }
      reading = false;
    }
    reload.current = load;
    return () => controller.abort();
  }, [dir]);
  useEffect(() => {
    reload.current();
  }, [dir, revision, attempt]);
  const [applied, setApplied] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setApplied(query), 250);
    return () => clearTimeout(timer);
  }, [query]);
  function refresh() {
    setPhase('loading');
    setAttempt((n) => n + 1);
  }
  const filtered = searchFiles(files, applied);
  return (
    <>
      <div className="heading">
        <h1>Shared files</h1>
        <div className="list-tools">
          {phase === 'ready' && (
            <span className="count">
              {files.length} {files.length === 1 ? 'item' : 'items'}
            </span>
          )}
        </div>
      </div>
      {dir && (
        <nav className="crumbs" aria-label="Folder path">
          <a href="/files">Shared folder</a>
          {dir.split('/').map((part, i, parts) => (
            <span key={i}>
              {' '}
              / <a href={directoryUrl(parts.slice(0, i + 1).join('/'))}>{part}</a>
            </span>
          ))}
        </nav>
      )}
      <label className="search">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="10" cy="10" r="6" />
          <path d="m15 15 5 5" />
        </svg>
        <input
          type="search"
          aria-label="Search files"
          placeholder="Search files"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      {playing && <Player key={playing.version} file={playing} close={() => setPlaying(null)} />}
      {phase === 'loading' ? (
        <p role="status">Loading files…</p>
      ) : phase === 'error' ? (
        <section role="alert">
          <p>The shared folder could not be loaded.</p>
          <button onClick={refresh}>Try again</button>
        </section>
      ) : filtered.length === 0 ? (
        <p role="status">
          {files.length ? 'No filenames match your search.' : 'This folder has no files to share.'}
        </p>
      ) : (
        <ul>
          {filtered.map((file) => (
            <li key={file.url}>
              <Thumbnail key={file.version} file={file} />
              {file.kind === 'link' ? (
                <div className="file">
                  <strong>{file.name}</strong>
                  <small>Shortcut</small>
                </div>
              ) : (
                <a
                  className="file"
                  href={
                    file.kind === 'folder' ? directoryUrl(file.relative) : '/api/file/' + file.url
                  }
                  onClick={(e) => {
                    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && file.media) {
                      e.preventDefault();
                      setPlaying(file);
                    }
                  }}
                >
                  <strong>{file.name}</strong>
                  <small>
                    {file.size}
                    {file.inPlayer ? ' · In player' : ''}
                  </small>
                </a>
              )}
              {file.kind !== 'folder' &&
                (file.kind === 'file' || policy.rename || policy.delete) && (
                  <EntryActions
                    key={file.version + policy.rename + policy.delete + Boolean(file.inPlayer)}
                    file={file}
                    policy={policy}
                  />
                )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
