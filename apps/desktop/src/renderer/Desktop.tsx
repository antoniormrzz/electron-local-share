import { useEffect, useState } from 'react';
import { defaultPolicy } from '@givetron/protocol';
import { QRCodeSVG } from 'qrcode.react';
import type { DesktopApi, DesktopState } from '@givetron/protocol';
import mark from '../../assets/icon.svg';
import './styles.css';
declare global {
  interface Window {
    givetron: DesktopApi;
  }
}

function CopyButton({
  label,
  busy,
  copy,
}: {
  label: string;
  busy: boolean;
  copy: () => Promise<boolean>;
}) {
  const [copied, setCopied] = useState(0);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(0), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      disabled={busy}
      aria-label={copied ? label + ' · Copied' : label}
      onClick={async () => {
        if (await copy()) setCopied((n) => n + 1);
      }}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className={copied ? 'copied' : undefined}>
        {copied ? (
          <path d="m4 12 5 5L20 6" />
        ) : (
          <>
            <rect x="8" y="8" width="12" height="13" rx="2" />
            <path d="M15 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
          </>
        )}
      </svg>
      {label}
    </button>
  );
}

export default function Desktop() {
  const [state, setState] = useState<DesktopState>();
  const [view, setView] = useState<'share' | 'settings'>('share');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState<{ text: string } | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4200);
    return () => clearTimeout(timer);
  }, [notice]);
  const [adapterDraft, setAdapterDraft] = useState<string | null>(null);
  const preferred = adapterDraft ?? state?.settings.adapter;
  const adapter = state?.adapters?.some((a) => a.name === preferred) ? (preferred ?? '') : '';
  const [port, setPort] = useState('');
  const [folder, setFolder] = useState('');
  useEffect(() => {
    const off = window.givetron.onState(setState);
    window.givetron
      .state()
      .then(setState)
      .catch((e) => setMessage(String(e)));
    return off;
  }, []);
  useEffect(() => {
    if (view !== 'settings') return;
    let active = true;
    const refresh = () => {
      void window.givetron
        .state()
        .then((next) => {
          if (!active) return;
          setState(next);
          setAdapterDraft((previous) =>
            previous && !next.adapters?.some((a) => a.name === previous) ? '' : previous,
          );
        })
        .catch((error) => {
          if (active) setMessage(String(error));
        });
    };
    refresh();
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 2000);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [view]);
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await action();
      return true;
    } catch (e) {
      setMessage(
        (e instanceof Error ? e.message : String(e)).replace(
          /^Error invoking remote method '[^']+': Error: /,
          '',
        ),
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  function changeView(next: typeof view) {
    setMessage('');
    if (state) {
      setAdapterDraft(null);
      setPort(String(state.settings.port));
      setFolder(state.settings.folder);
    }
    setView(next);
  }
  const url = state?.url;
  return (
    <main>
      <header>
        <div className="brand">
          <img src={mark} alt="" />
          Givetron
        </div>
        <nav aria-label="Desktop">
          <button
            className="navigation-icon"
            disabled={busy}
            aria-label={view === 'share' ? 'Settings' : 'Back'}
            title={view === 'share' ? 'Settings' : 'Back'}
            onClick={() => changeView(view === 'share' ? 'settings' : 'share')}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24">
              {view === 'share' ? (
                <>
                  <path d="M10 3h4l.6 2.2 1.6.9 2.2-.6 2 3.5-1.6 1.6v2.8l1.6 1.6-2 3.5-2.2-.6-1.6.9L14 21h-4l-.6-2.2-1.6-.9-2.2.6-2-3.5 1.6-1.6v-2.8L3.6 9l2-3.5 2.2.6 1.6-.9z" />
                  <circle cx="12" cy="12" r="3" />
                </>
              ) : (
                <path d="m10 5-7 7 7 7M3 12h18" />
              )}
            </svg>
          </button>
        </nav>
      </header>
      {state && view === 'share' && (
        <>
          <div className="heading">
            <h1>Folder sharing</h1>
            <span className={'status ' + (url ? 'on' : '')}>
              {url ? 'Sharing on' : 'Sharing off'}
            </span>
          </div>
          <section className="share">
            <div className="details">
              <p className="label">Shared folder</p>
              <h2>
                {state.settings.folder.split(/[\\/]/).filter(Boolean).pop() || 'Choose a folder'}
              </h2>
              <p className="path" title={state.settings.folder}>
                {state.settings.folder}
              </p>
              <p className="hint">
                {url
                  ? 'Paired browsers on this network can open and download files.'
                  : 'Start sharing to pair a browser on your local network.'}
              </p>
              <button
                className="primary"
                disabled={busy || !!state.issue}
                onClick={() =>
                  perform(async () =>
                    setState(await (url ? window.givetron.stop() : window.givetron.start())),
                  )
                }
              >
                {url ? 'Stop sharing' : 'Start sharing'}
              </button>
            </div>
            <div className="connection">
              {url ? (
                <>
                  <div className="qr" aria-label="Sharing QR code">
                    <QRCodeSVG value={state.pairingUrl ?? ''} size={148} marginSize={4} />
                  </div>
                  <strong>Scan to open</strong>
                  <output>{url}</output>
                  <div className="copy-links">
                    {(['short', 'pairing'] as const).map((kind) => (
                      <CopyButton
                        key={kind}
                        busy={busy}
                        label={kind === 'short' ? 'Copy URL' : 'Copy pairing URL'}
                        copy={() => perform(() => window.givetron.copy(kind))}
                      />
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div className="qr-placeholder" aria-hidden="true">
                    ▦
                  </div>
                  <strong>Scan to open</strong>
                  <p>Your QR code and link appear here when sharing starts.</p>
                </>
              )}
            </div>
          </section>
          <footer>
            Paired browsers <span>•</span> Local network
            <a href="https://givetron.netlify.app/" target="_blank" rel="noreferrer">
              Givetron <span aria-hidden="true">↗</span>
            </a>
          </footer>
        </>
      )}
      {state && view === 'settings' && (
        <>
          <div className="heading">
            <h1>Settings</h1>
          </div>
          <section className="preferences" aria-label="Sharing preferences">
            <h2>Browser access</h2>
            {(
              ['hideDotfiles', 'rename', 'delete', 'upload', 'createFolder', 'editText'] as const
            ).map((key) => (
              <label key={key}>
                <input
                  type="checkbox"
                  role="switch"
                  disabled={busy}
                  checked={(state.settings.policy ?? defaultPolicy)[key]}
                  onChange={(e) => {
                    const value = e.target.checked;
                    void perform(async () => setState(await window.givetron.setPolicy(key, value)));
                  }}
                />
                {
                  {
                    editText: 'Allow text editing',
                    upload: 'Allow uploads',
                    createFolder: 'Allow new folders',
                    hideDotfiles: 'Hide dotfiles',
                    rename: 'Allow rename',
                    delete: 'Allow delete',
                  }[key]
                }
              </label>
            ))}

            <h2>Startup</h2>
            <label>
              <input
                type="checkbox"
                role="switch"
                checked={state.login === 'enabled' || state.login === 'requires-approval'}
                disabled={busy || state.login === 'unavailable'}
                onChange={(e) => {
                  const value = e.target.checked;
                  void perform(async () => setState(await window.givetron.setLogin(value)));
                }}
              />
              Start at login
            </label>
            {state.login === 'unavailable' && <small>Available in the installed app.</small>}
            {state.login === 'requires-approval' && (
              <small>Approve Givetron in your system login settings.</small>
            )}
          </section>
          <form
            aria-label="Connection settings"
            onSubmit={(e) => {
              e.preventDefault();
              void perform(async () => {
                setState(await window.givetron.save(Number(port), folder, adapter));
                setAdapterDraft(null);
                setNotice({
                  text:
                    folder !== state.settings.folder
                      ? 'Folder saved. Paired browsers retain access until you reset connections.'
                      : 'Connection settings saved.',
                });
              });
            }}
          >
            <h2>Connection settings</h2>
            {url && (
              <p role="status" className="lock-note">
                Stop sharing to change the folder, port, or network connection.{' '}
                <button
                  type="button"
                  onClick={() => perform(async () => setState(await window.givetron.stop()))}
                >
                  Stop sharing
                </button>
              </p>
            )}
            <fieldset disabled={busy || !!url}>
              <label>Shared folder</label>
              <div className="folder-line">
                <output>{folder || 'Choose a folder'}</output>
                <button
                  type="button"
                  onClick={() =>
                    perform(async () => {
                      const chosen = await window.givetron.chooseFolder();
                      if (chosen) setFolder(chosen);
                    })
                  }
                >
                  Choose folder
                </button>
              </div>
              <label htmlFor="port">Sharing port</label>
              <input
                id="port"
                type="number"
                min="1"
                max="65535"
                required
                value={port}
                onChange={(e) => setPort(e.target.value)}
              />
              <label htmlFor="adapter">Network connection</label>
              <select
                id="adapter"
                value={adapter}
                onChange={(e) => setAdapterDraft(e.target.value)}
              >
                <option value="">Automatic</option>
                {state.adapters
                  ?.filter((a, i, all) => all.findIndex((b) => b.name === a.name) === i)
                  .map((a) => (
                    <option key={a.name} value={a.name}>
                      {a.name} · {a.address}
                    </option>
                  ))}
              </select>
            </fieldset>
            <div className="connection-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (window.confirm('Disconnect all paired browsers and require a new scan?'))
                    void perform(async () => {
                      setState(await window.givetron.reset());
                      setNotice({ text: 'Connections reset. Scan again to pair.' });
                    });
                }}
              >
                Reset connections
              </button>
              <button className="primary" type="submit" disabled={busy || !!url}>
                Save connection settings
              </button>
            </div>
          </form>
        </>
      )}
      {state?.networkMessage && <p role="status">{state.networkMessage}</p>}
      {notice && (
        <p role="status" className="toast">
          {notice.text}
        </p>
      )}
      {(message || state?.issue) && <p role="alert">{message || state?.issue}</p>}
    </main>
  );
}
