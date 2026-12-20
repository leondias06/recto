import { useEffect, useState, type ReactNode } from 'react';
import { onStatus, type SyncStatus } from '../sync/service';
import { canInstall, onInstallChange, promptInstall } from '../install';
import { Icon, Logo } from './icons';

export function TopBar({ active, children }: { active: 'library' | 'stats' | 'settings'; children?: ReactNode }) {
  const [sync, setSync] = useState<SyncStatus>({ kind: 'off' });
  useEffect(() => onStatus(setSync), []);
  const [installable, setInstallable] = useState(canInstall());
  useEffect(() => onInstallChange(() => setInstallable(canInstall())), []);
  const label =
    sync.kind === 'syncing' ? 'Syncing…' : sync.kind === 'ready' ? 'Synced, encrypted' : sync.kind === 'error' ? 'Sync problem' : sync.kind === 'locked' ? 'Sync locked' : 'Sync off';
  return (
    <header className="topbar">
      <a href="#/" className="wordmark">
        <Logo /> Recto
      </a>
      <nav className="nav" aria-label="Main">
        <a href="#/" aria-current={active === 'library' ? 'page' : undefined}>
          Library
        </a>
        <a href="#/stats" aria-current={active === 'stats' ? 'page' : undefined}>
          Stats
        </a>
        <a href="#/settings" aria-current={active === 'settings' ? 'page' : undefined}>
          Settings
        </a>
      </nav>
      <div className="spacer" />
      <a href="#/settings" className="btn" style={{ borderColor: 'transparent', color: sync.kind === 'error' ? 'var(--ribbon)' : 'var(--soft)' }}>
        <Icon.cloud /> {label}
      </a>
      {installable && (
        <button className="btn" onClick={() => void promptInstall()} title="Install Recto as an app on this computer">
          <Icon.install /> Install app
        </button>
      )}
      {children}
    </header>
  );
}
