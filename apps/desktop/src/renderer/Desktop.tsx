import { useEffect, useState } from 'react';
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
  const [view, setView] = useState<'share' | 'settings' | 'about'>('share');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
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
          <button
            disabled={busy}
            aria-current={view === 'about' ? 'page' : undefined}
            onClick={() => changeView('about')}
          >
            About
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
                  : 'Start sharing to give devices on your network read-only access to this folder.'}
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
            Read-only access <span>•</span> Local network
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
                setState(await window.givetron.save(Number(port), folder));
                setView('share');
              });
            }}
          >
            {url && <p role="status">Stop sharing before editing Settings.</p>}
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
              <button className="primary" type="submit">
                Save settings
              </button>
            </fieldset>
          </form>
        </>
      )}
      {view === 'about' && (
        <>
          <div className="heading">
            <h1>About Givetron</h1>
          </div>
          <section className="about">
            <p>Givetron shares one folder with browsers on your local network.</p>
            <p>
              Free and open-source software by{' '}
              <a target="_blank" href="https://github.com/antoniormrzz">
                Antonio Ramirez
              </a>
              . MIT License.
            </p>
            <a target="_blank" href="mailto:sepehralizade@live.com">
              Contact Antonio
            </a>
          </section>
        </>
      )}
      {(message || state?.issue) && <p role="alert">{message || state?.issue}</p>}
    </main>
  );
}
