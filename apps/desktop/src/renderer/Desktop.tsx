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

export default function Desktop() {
  const [state, setState] = useState<DesktopState>();
  const [view, setView] = useState<'share' | 'settings'>('share');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [adapter, setAdapter] = useState('');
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
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    setMessage('');
    try {
      await action();
    } catch (e) {
      setMessage(
        (e instanceof Error ? e.message : String(e)).replace(
          /^Error invoking remote method '[^']+': Error: /,
          '',
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  function changeView(next: typeof view) {
    setMessage('');
    if (state) {
      setAdapter(state.settings.adapter ?? '');
      setPort(String(state.settings.port));
      void window.givetron.state().then(setState);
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
            disabled={busy}
            aria-current={view === 'share' ? 'page' : undefined}
            onClick={() => changeView('share')}
          >
            Share
          </button>
          <button
            disabled={busy}
            aria-current={view === 'settings' ? 'page' : undefined}
            onClick={() => changeView('settings')}
          >
            Settings
          </button>
          <a target="_blank" rel="noreferrer" href="https://givetron.netlify.app/">
            Website
          </a>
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
                      <button
                        key={kind}
                        disabled={busy}
                        onClick={() =>
                          perform(async () => {
                            await window.givetron.copy(kind);
                            setNotice('Copied to clipboard.');
                          })
                        }
                      >
                        {kind === 'short' ? 'Copy URL' : 'Copy pairing URL'}
                      </button>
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
          </footer>
        </>
      )}
      {state && view === 'settings' && (
        <>
          <div className="heading">
            <h1>Settings</h1>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void perform(async () => {
                setState(await window.givetron.save(Number(port), folder, adapter));
                if (folder !== state.settings.folder)
                  setNotice(
                    'Shared folder changed. Previously paired browsers still have access. You can reset connections in Settings.',
                  );
                setView('share');
              });
            }}
          >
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
              <select id="adapter" value={adapter} onChange={(e) => setAdapter(e.target.value)}>
                <option value="">Automatic</option>
                {adapter && !state.adapters?.some((a) => a.name === adapter) && (
                  <option value={adapter}>{adapter} (unavailable)</option>
                )}
                {state.adapters
                  ?.filter((a, i, all) => all.findIndex((b) => b.name === a.name) === i)
                  .map((a) => (
                    <option key={a.name} value={a.name}>
                      {a.name} · {a.address}
                    </option>
                  ))}
              </select>
              <button className="primary" type="submit">
                Save settings
              </button>
            </fieldset>
          </form>
        </>
      )}
      {state && view === 'settings' && (
        <section className="preferences" aria-label="Sharing preferences">
          <h2>Browser access</h2>
          {(['hideDotfiles', 'rename', 'delete'] as const).map((key) => (
            <label key={key}>
              <input
                type="checkbox"
                disabled={busy}
                checked={(state.settings.policy ?? defaultPolicy)[key]}
                onChange={(e) => {
                  const value = e.target.checked;
                  void perform(async () => setState(await window.givetron.setPolicy(key, value)));
                }}
              />
              {
                { hideDotfiles: 'Hide dotfiles', rename: 'Allow rename', delete: 'Allow delete' }[
                  key
                ]
              }
            </label>
          ))}
          <button
            disabled={busy}
            onClick={() => {
              if (window.confirm('Disconnect all paired browsers and require a new scan?'))
                void perform(async () => {
                  setState(await window.givetron.reset());
                  setNotice('Connections reset. Scan the new QR code to pair again.');
                });
            }}
          >
            Reset connections
          </button>
          <h2>Startup</h2>
          <label>
            <input
              type="checkbox"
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
      )}
      {notice && (
        <p role="status" className="toast">
          {notice}
        </p>
      )}
      {(message || state?.issue) && <p role="alert">{message || state?.issue}</p>}
    </main>
  );
}
