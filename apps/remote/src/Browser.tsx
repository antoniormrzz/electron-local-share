import { useListing } from './use-listing';
import MusicPlayer from './MusicPlayer';
import { isMusic, type Song } from './music-queue';
import Icon from './Icon';
import Player from './Player';
import EntryActions from './EntryActions';
import Uploads, { type UploadAction } from './Uploads';
import NewFolder from './NewFolder';
import ImageViewer from './ImageViewer';
import TextDocument, { type DocumentTarget } from './TextDocument';
import Thumbnail from './Thumbnail';
import { ThumbnailQueue } from './thumbnail-queue';
import { useConnection } from './use-connection';
import { useEffect, useRef, useState } from 'react';
import { isTextDocument, searchFiles } from '@givetron/protocol';
import type { SharedFile, ViewerPolicy } from '@givetron/protocol';
import './styles.css';

export default function Browser() {
  const connection = useConnection();
  const [documentTarget, openDocument] = useState<DocumentTarget | null>(null);
  if (
    documentTarget &&
    (connection.status === 'Pair again' ||
      (connection.status === 'Connected' &&
        connection.policy.hideDotfiles &&
        (documentTarget.file?.relative ?? documentTarget.dir)
          .split('/')
          .some((part) => part.startsWith('.'))))
  )
    openDocument(null);
  const readDir = () => new URLSearchParams(location.search).get('dir') ?? '';
  const [dir, setDir] = useState(readDir);
  useEffect(() => {
    const sync = () => setDir(readDir());
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  function navigate(e: React.MouseEvent<HTMLAnchorElement>, next: string) {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (dir !== next) {
      history.pushState(null, '', directoryUrl(next));
      setDir(next);
      window.scrollTo(0, 0);
    }
  }
  return (
    <main>
      <header>
        <div className="bar">
          <a href="/files" className="brand" onClick={(e) => navigate(e, '')}>
            <img src="/icon.svg" alt="" />
            Givetron
          </a>
          <span role="status" className="connection-status">
            {connection.status}
          </span>
        </div>
      </header>
      {connection.status === 'Connected' ? (
        <Workspace
          dir={dir}
          documentOpen={!!documentTarget}
          openDocument={openDocument}
          navigate={navigate}
          revision={connection.revision}
          policy={connection.policy}
        />
      ) : (
        <section className="surface">
          <p>
            {connection.status === 'Pair again'
              ? 'Scan the current QR code to pair again.'
              : 'Waiting for the desktop…'}
          </p>
        </section>
      )}
      {documentTarget && (
        <TextDocument
          key={documentTarget.file?.relative ?? 'new'}
          target={documentTarget}
          connection={connection}
          close={() => openDocument(null)}
        />
      )}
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

const directoryUrl = (dir: string) => '/files' + (dir ? '?dir=' + encodeURIComponent(dir) : '');
type ViewProps = {
  dir: string;
  revision: number;
  policy: ViewerPolicy;
  documentOpen: boolean;
  openDocument: (target: DocumentTarget) => void;
  navigate: (e: React.MouseEvent<HTMLAnchorElement>, dir: string) => void;
};
type Selection = { number: number; song: Song; tracks: Song[]; dir: string };
const probe = document.createElement('audio');
const playable = (file: SharedFile): file is Song =>
  isMusic(file) && !!probe.canPlayType(file.audioType);
function Workspace(props: ViewProps) {
  const [thumbnails] = useState(() => new ThumbnailQueue());
  useEffect(() => thumbnails.connect(), [thumbnails]);
  const uploader = useRef<UploadAction>(null);
  const [music, setMusic] = useState<Selection | null>(null);
  const hidden =
    props.policy.hideDotfiles && music?.dir.split('/').some((name) => name.startsWith('.'));
  if (hidden && music) setMusic(null);
  return (
    <section className={'surface' + (music && !hidden ? ' with-music' : '')}>
      <FileViewer
        key={props.dir + ':' + props.policy.hideDotfiles}
        {...props}
        thumbnails={thumbnails}
        busy={!!music || props.documentOpen}
        upload={(key) => uploader.current?.open(key)}
        selectSong={(song, all) =>
          setMusic((prev) => ({
            song,
            tracks: all.filter(playable),
            dir: props.dir,
            number: (prev?.number ?? 0) + 1,
          }))
        }
        stopMusic={() => setMusic(null)}
      />
      {props.policy.upload && (
        <Uploads ref={uploader} dir={props.dir} hideDotfiles={props.policy.hideDotfiles} />
      )}
      {music && !hidden && (
        <MusicPlayer
          key={music.number}
          start={music.song}
          initial={music.tracks}
          dir={music.dir}
          revision={props.revision}
          hideDotfiles={props.policy.hideDotfiles}
          playable={playable}
          close={() => setMusic(null)}
        />
      )}
    </section>
  );
}
function FileViewer({
  dir,
  revision,
  policy,
  navigate,
  selectSong,
  openDocument,
  upload,
  stopMusic,
  thumbnails,
  busy,
}: ViewProps & {
  upload: (key: string) => void;
  selectSong: (file: Song, all: SharedFile[]) => void;
  stopMusic: () => void;
  thumbnails: ThumbnailQueue;
  busy: boolean;
}) {
  const photoOpener = useRef<HTMLAnchorElement>(null);
  const [photo, setPhoto] = useState<SharedFile | null>(null);
  const [video, setVideo] = useState<SharedFile | null>(null);
  const pausePreviews = busy || !!video || !!photo;
  useEffect(() => thumbnails.setPaused(pausePreviews), [thumbnails, pausePreviews]);
  const { files, phase, retry, recheck, folderKey } = useListing(dir, revision);
  const [query, setQuery] = useState('');
  const [applied, setApplied] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setApplied(query), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const filtered = searchFiles(files, applied);
  const parts = dir.split('/');
  const parent = parts.slice(0, -1).join('/');
  return (
    <>
      <div className="heading">
        <h1>Shared files</h1>
        <div className="list-tools">
          {policy.editText && folderKey && phase === 'ready' && (
            <button
              className="icon-button"
              aria-label="New text file"
              title="New text file"
              onClick={() => openDocument({ dir, folderKey })}
            >
              <Icon name="newText" />
            </button>
          )}
          {policy.upload && folderKey && phase === 'ready' && (
            <button
              className="icon-button"
              title="Upload files"
              aria-label="Upload files"
              onClick={() => upload(folderKey)}
            >
              <Icon name="upload" />
            </button>
          )}
          {policy.createFolder && folderKey && phase === 'ready' && (
            <NewFolder dir={dir} folderKey={folderKey} />
          )}
          {phase === 'ready' && (
            <span className="count">
              {files.length} {files.length === 1 ? 'item' : 'items'}
            </span>
          )}
        </div>
      </div>
      {dir && (
        <nav className="crumbs" aria-label="Folder path">
          <a
            href={directoryUrl(parent)}
            onClick={(e) => navigate(e, parent)}
            aria-label="Parent folder"
          >
            ../
          </a>
          <span aria-current="page" title={parts.at(-1)}>
            {parts.at(-1)}
          </span>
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
      {photo && (
        <ImageViewer
          files={phase === 'error' ? [] : files}
          start={photo}
          close={() => {
            setPhoto(null);
            requestAnimationFrame(() => {
              if (photoOpener.current?.isConnected)
                photoOpener.current.focus({ preventScroll: true });
            });
          }}
        />
      )}
      {video && (
        <Player
          key={video.version}
          file={video}
          files={phase === 'error' ? [] : files}
          close={() => setVideo(null)}
        />
      )}
      {phase === 'loading' ? (
        <p role="status">Loading files…</p>
      ) : phase === 'error' ? (
        <section role="alert">
          <p>The shared folder could not be loaded.</p>
          <button onClick={retry}>Try again</button>
        </section>
      ) : filtered.length === 0 ? (
        <p role="status">
          {files.length ? 'No filenames match your search.' : 'This folder has no files to share.'}
        </p>
      ) : (
        <ul>
          {filtered.map((file) => (
            <li key={file.url}>
              <Thumbnail key={file.version} file={file} queue={thumbnails} />
              {file.kind === 'link' || file.kind === 'restricted' ? (
                <div className="file">
                  <strong>{file.name}</strong>
                  <small>{file.size}</small>
                </div>
              ) : (
                <a
                  className="file"
                  href={
                    file.kind === 'folder' ? directoryUrl(file.relative) : '/api/file/' + file.url
                  }
                  onClick={(e) => {
                    if (file.kind === 'folder') return navigate(e, file.relative);
                    if (
                      !e.metaKey &&
                      !e.ctrlKey &&
                      !e.shiftKey &&
                      !e.altKey &&
                      file.kind === 'file' &&
                      isTextDocument(file.name)
                    ) {
                      e.preventDefault();
                      openDocument({ file, dir, folderKey });
                      return;
                    }
                    if (
                      !e.metaKey &&
                      !e.ctrlKey &&
                      !e.shiftKey &&
                      !e.altKey &&
                      (file.preview === 'image' || file.media === 'video' || playable(file))
                    ) {
                      e.preventDefault();
                      if (file.preview === 'image') {
                        photoOpener.current = e.currentTarget;
                        setVideo(null);
                        setPhoto(file);
                      } else if (playable(file)) {
                        setVideo(null);
                        selectSong(file, files);
                      } else {
                        stopMusic();
                        setVideo(file);
                      }
                    }
                  }}
                >
                  <strong>{file.name}</strong>
                  <small>
                    {file.size}
                    {file.inUse ? ' · File in use' : ''}
                  </small>
                </a>
              )}
              {file.kind !== 'folder' &&
                (file.kind === 'file' || policy.rename || policy.delete) && (
                  <EntryActions
                    key={file.version + policy.rename + policy.delete}
                    file={file}
                    recheck={recheck}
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
