import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bluetooth,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  Folder as FolderIcon,
  KeyRound,
  Lock,
  Power,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import type { VaultFolder, VaultItem, VaultManifest } from '../../shared/types';
import type { IncomingDropOffer, MvDropSessionInfo } from '../../main/sync/mvDropServer';
import { formatBytes } from '../registries/viewerRegistry';
import { FolderBadgeIcon } from '../components/Icons';
import { retroSfx } from '../audio/retroSfx';

interface MvDropWorkspaceProps {
  folders: VaultFolder[];
  items: VaultItem[];
  preselectedItemIds?: string[];
  preselectedFolderIds?: string[];
  onManifestUpdated: (manifest: VaultManifest) => void;
  onCopySecret: (value: string, label: string) => void;
  onToast: (msg: string) => void;
}

export const MvDropWorkspace: React.FC<MvDropWorkspaceProps> = ({
  folders,
  items,
  preselectedItemIds = [],
  preselectedFolderIds = [],
  onManifestUpdated,
  onCopySecret,
  onToast,
}) => {
  const activeFolders = useMemo(() => folders.filter((f) => !f.deletedAt), [folders]);
  const activeItems = useMemo(() => items.filter((i) => !i.deletedAt), [items]);

  const [tab, setTab] = useState<'receive' | 'send'>(
    preselectedItemIds.length > 0 || preselectedFolderIds.length > 0 ? 'send' : 'receive'
  );
  const [sessionInfo, setSessionInfo] = useState<MvDropSessionInfo | null>(null);
  const [incoming, setIncoming] = useState<IncomingDropOffer[]>([]);
  const [busy, setBusy] = useState(false);

  // Send selection state
  const [pickedItemIds, setPickedItemIds] = useState<Set<string>>(
    () => new Set(preselectedItemIds)
  );
  const [pickedFolderIds, setPickedFolderIds] = useState<Set<string>>(
    () => new Set(preselectedFolderIds)
  );
  const [sendMode, setSendMode] = useState<'stage' | 'direct'>('stage');
  const [peerHost, setPeerHost] = useState('');
  const [peerPort, setPeerPort] = useState('');
  const [peerCode, setPeerCode] = useState('');
  const [sendStatus, setSendStatus] = useState<string | null>(null);
  const [acceptFolderId, setAcceptFolderId] = useState<string>('');

  const refreshState = useCallback(async () => {
    const [st, offers] = await Promise.all([
      window.mvApi.mvDropGetStatus(),
      window.mvApi.mvDropListIncoming(),
    ]);
    setSessionInfo(st);
    setIncoming(offers);
  }, []);

  useEffect(() => {
    refreshState();
    const off = window.mvApi.onMvDropEvent((evt) => {
      refreshState();
      if (evt === 'mv-drop:paired') {
        retroSfx.success();
        onToast('Phone cryptographically paired via Private Code');
      } else if (evt === 'mv-drop:incoming') {
        retroSfx.clipSnap();
        onToast('Incoming encrypted MV Drop awaiting your approval');
      } else if (evt === 'mv-drop:pulled') {
        retroSfx.success();
        onToast('Phone pulled encrypted bundle successfully');
      } else if (evt === 'mv-drop:expired') {
        onToast('MV Drop session expired and wiped from RAM');
      }
    });
    return () => off();
  }, [refreshState, onToast]);

  const handleStartSession = async () => {
    setBusy(true);
    try {
      const info = await window.mvApi.mvDropStartSession();
      setSessionInfo(info);
      retroSfx.success();
      onToast('MV Drop Radar active — Private Code generated');
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Could not start MV Drop');
    } finally {
      setBusy(false);
    }
  };

  const handleStopSession = async () => {
    await window.mvApi.mvDropStopSession();
    setSessionInfo(null);
    setIncoming([]);
    retroSfx.lock();
    onToast('MV Drop session closed and keys zeroed');
  };

  const handleAcceptOffer = async (offerId: string) => {
    setBusy(true);
    try {
      const res = await window.mvApi.mvDropAcceptOffer({
        offerId,
        targetFolderId: acceptFolderId || null,
      });
      onManifestUpdated(res.manifest);
      await refreshState();
      retroSfx.success();
      onToast(
        `Encrypted into vault: ${res.importedItems} item(s), ${res.importedFolders} folder(s)`
      );
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Could not accept drop');
    } finally {
      setBusy(false);
    }
  };

  const handleDeclineOffer = async (offerId: string) => {
    await window.mvApi.mvDropDeclineOffer(offerId);
    await refreshState();
    retroSfx.click();
    onToast('Incoming drop declined & wiped from RAM');
  };

  const toggleItemPick = (id: string) => {
    setPickedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleFolderPick = (id: string) => {
    setPickedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAllVault = () => {
    setPickedFolderIds(new Set(activeFolders.map((f) => f.id)));
    setPickedItemIds(new Set(activeItems.map((i) => i.id)));
  };

  const handleExecuteSend = async () => {
    if (pickedItemIds.size === 0 && pickedFolderIds.size === 0) {
      onToast('Pick at least one item or folder to share');
      return;
    }
    setBusy(true);
    setSendStatus(null);
    try {
      if (sendMode === 'stage') {
        let info = sessionInfo;
        if (!info) {
          info = await window.mvApi.mvDropStartSession();
          setSessionInfo(info);
        }
        const staged = await window.mvApi.mvDropStageItems({
          itemIds: Array.from(pickedItemIds),
          folderIds: Array.from(pickedFolderIds),
        });
        await refreshState();
        retroSfx.success();
        setSendStatus(
          `Ready for Phone! Open MV Mobile -> MV Drop -> Scan QR or enter ${info.hostIp}:${info.port} + Private Code ${info.pairingCode} (${staged.itemCount} items, ${formatBytes(staged.totalBytes)})`
        );
        setTab('receive');
      } else {
        if (!peerHost.trim() || !peerPort.trim() || !peerCode.trim()) {
          onToast('Enter your phone IP, Port, and Private Pairing Code');
          return;
        }
        const res = await window.mvApi.mvDropSendDirect({
          host: peerHost.trim(),
          port: Number.parseInt(peerPort.trim(), 10),
          pairingCode: peerCode.trim(),
          itemIds: Array.from(pickedItemIds),
          folderIds: Array.from(pickedFolderIds),
        });
        retroSfx.success();
        setSendStatus(
          `Encrypted & sent ${res.itemCount} item(s) to ${res.peerDeviceName} · Safety Code ${res.safetyCode}`
        );
        onToast(`Sent ${res.itemCount} encrypted item(s) to phone`);
      }
    } catch (err) {
      retroSfx.error();
      const msg = err instanceof Error ? err.message : 'Transfer failed';
      setSendStatus(msg);
      onToast(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 overflow-auto px-6 py-5 space-y-6 mv-fade-in">
      {/* HERO HEADER */}
      <section className="relative mv-glass mv-matrix-rim p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-12 h-12 rounded-2xl bg-[color-mix(in_srgb,var(--mv-primary)_16%,transparent)] border border-[var(--mv-primary)]/40 text-[var(--mv-primary)] flex items-center justify-center shrink-0">
            <Radio size={24} className={sessionInfo ? 'mv-pulse-dot' : ''} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="mv-font-display text-xl font-bold text-white m-0">
                MV Drop — Private Encrypted QuickShare
              </h1>
              <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                ECDH P-256 · AES-256-GCM
              </span>
            </div>
            <p className="text-xs text-[var(--mv-text-muted)] mt-1 max-w-2xl">
              Beam files, folders, photos, passwords, contacts, and notes directly between your PC
              and MV Mobile over local Wi-Fi, Hotspot, or Bluetooth Tether — authenticated by a
              one-time Private Pairing Code. Zero internet, zero cloud servers.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex rounded-xl border border-[var(--mv-border)] bg-black/40 p-1">
            <button
              onClick={() => setTab('receive')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                tab === 'receive' ? 'bg-white/10 text-white' : 'text-[var(--mv-text-muted)] hover:text-white'
              }`}
            >
              Pair &amp; Receive {incoming.length > 0 ? `(${incoming.length})` : ''}
            </button>
            <button
              onClick={() => setTab('send')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                tab === 'send' ? 'bg-white/10 text-white' : 'text-[var(--mv-text-muted)] hover:text-white'
              }`}
            >
              Send to Phone
            </button>
          </div>
        </div>
      </section>

      {sendStatus && (
        <div className="mv-glass border-[var(--mv-primary)]/50 px-4 py-3 text-xs text-emerald-200 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <ShieldCheck size={15} className="text-[var(--mv-primary)] shrink-0" />
            {sendStatus}
          </span>
          <button onClick={() => setSendStatus(null)} className="text-[var(--mv-text-muted)] hover:text-white">
            <X size={14} />
          </button>
        </div>
      )}

      {/* TAB 1: PAIR & RECEIVE */}
      {tab === 'receive' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* LEFT: RADAR & PRIVATE PAIRING CODE */}
          <div className="lg:col-span-7 relative mv-glass mv-matrix-rim p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Smartphone size={16} className="text-[var(--mv-primary)]" />
                Encrypted Device Bridge
              </div>
              {sessionInfo ? (
                <div className="flex items-center gap-2">
                  <button
                    className="mv-btn py-1.5 px-3 text-xs"
                    onClick={handleStartSession}
                    disabled={busy}
                    title="Rotate Private Code & ECDH Key"
                  >
                    <RefreshCw size={13} /> Rotate Code
                  </button>
                  <button
                    className="mv-btn mv-btn-danger py-1.5 px-3 text-xs"
                    onClick={handleStopSession}
                  >
                    <Power size={13} /> Stop
                  </button>
                </div>
              ) : (
                <button
                  className="mv-btn mv-btn-primary py-2 px-4 text-xs"
                  onClick={handleStartSession}
                  disabled={busy}
                >
                  <Radio size={14} /> Start MV Drop Radar
                </button>
              )}
            </div>

            {!sessionInfo ? (
              <div className="py-12 px-6 rounded-2xl border border-dashed border-[var(--mv-border)] bg-black/25 flex flex-col items-center text-center gap-3">
                <div className="w-16 h-16 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-[var(--mv-primary)]">
                  <Bluetooth size={28} />
                </div>
                <div className="mv-font-display text-base font-bold text-white">
                  Radar is Offline
                </div>
                <p className="text-xs text-[var(--mv-text-muted)] max-w-sm">
                  Start MV Drop to generate a fresh ephemeral ECDH-256 keypair, scannable QR code,
                  and one-time 8-character Private Pairing Code for your phone.
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-2 text-[11px] text-[var(--mv-text-muted)]">
                  <span className="px-2.5 py-1 rounded-full bg-white/5 border border-white/10 inline-flex items-center gap-1.5">
                    <Wifi size={12} className="text-emerald-400" /> Local Wi-Fi / Hotspot
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-white/5 border border-white/10 inline-flex items-center gap-1.5">
                    <Bluetooth size={12} className="text-sky-400" /> Bluetooth PAN / Tether
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-white/5 border border-white/10 inline-flex items-center gap-1.5">
                    <Lock size={12} className="text-amber-400" /> Zero-Knowledge E2EE
                  </span>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
                {/* QR Code Card */}
                <div className="md:col-span-5 flex flex-col items-center justify-center p-4 rounded-2xl bg-[#07110d] border border-[var(--mv-primary)]/35">
                  <img
                    src={sessionInfo.qrSvgDataUrl}
                    alt="MV Drop QR"
                    className="w-44 h-44 rounded-xl"
                  />
                  <div className="text-[11px] font-mono text-[var(--mv-text-muted)] mt-2.5 text-center">
                    {sessionInfo.hostIp}:{sessionInfo.port}
                  </div>
                  <div className="text-[10px] text-emerald-400/80 mt-0.5 text-center">
                    QR shares address only — Code required!
                  </div>
                </div>

                {/* Private Code + Paired Peer */}
                <div className="md:col-span-7 space-y-4">
                  <div className="p-4 rounded-2xl bg-black/45 border border-[var(--mv-primary)]/45 space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-[var(--mv-text-muted)]">
                      <span className="uppercase tracking-wider font-semibold">
                        One-Time Private Pairing Code
                      </span>
                      <button
                        className="text-[var(--mv-primary)] hover:underline inline-flex items-center gap-1"
                        onClick={() => onCopySecret(sessionInfo.pairingCode, 'Pairing Code')}
                      >
                        <Copy size={11} /> Copy
                      </button>
                    </div>
                    <div className="font-mono text-3xl font-bold tracking-[0.22em] text-[var(--mv-primary-bright)] mv-glow-text select-all">
                      {sessionInfo.pairingCode}
                    </div>
                    <p className="text-[11px] text-[var(--mv-text-muted)]">
                      Enter this private code on MV Mobile to mathematically derive the AES-256-GCM
                      tunnel key. Auto-expires in 10 minutes.
                    </p>
                  </div>

                  {sessionInfo.stagedItemCount > 0 && (
                    <div className="p-3 rounded-xl bg-emerald-500/12 border border-emerald-500/35 text-xs text-emerald-200 flex items-center justify-between">
                      <span>
                        <strong>{sessionInfo.stagedItemCount}</strong> encrypted item(s) staged for
                        phone pull
                      </span>
                      <CheckCircle2 size={15} className="text-emerald-400" />
                    </div>
                  )}

                  {sessionInfo.pairedPeer ? (
                    <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-400/35 flex items-center justify-between">
                      <div>
                        <div className="text-xs font-semibold text-white">
                          Paired: {sessionInfo.pairedPeer.deviceName}
                        </div>
                        <div className="text-[11px] text-[var(--mv-text-muted)]">
                          Verify matching Safety Code on phone
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] uppercase text-sky-300 font-mono">Safety Code</div>
                        <div className="font-mono text-base font-bold text-white tracking-widest">
                          {sessionInfo.pairedPeer.safetyCode}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-[var(--mv-text-muted)] flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-[var(--mv-primary)] mv-pulse-dot" />
                      Listening locally on {sessionInfo.allLocalIps.join(', ')}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* RIGHT: INCOMING APPROVAL QUEUE */}
          <div className="lg:col-span-5 mv-glass p-6 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-white">Incoming Encrypted Drops</div>
              <select
                className="mv-input py-1 px-2 text-xs max-w-[160px]"
                value={acceptFolderId}
                onChange={(e) => setAcceptFolderId(e.target.value)}
                title="Target folder for accepted items"
              >
                <option value="">Save to Root</option>
                {activeFolders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>

            {incoming.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-10 text-xs text-[var(--mv-text-muted)]">
                <ShieldCheck size={28} className="opacity-35 mb-2.5" />
                <div>No incoming drops yet.</div>
                <div className="mt-1 max-w-xs opacity-75">
                  Any files, photos, folders, or passwords sent from MV Mobile appear here for your
                  explicit approval before entering your vault.
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {incoming.map((offer) => (
                  <div
                    key={offer.offerId}
                    className="p-4 rounded-xl bg-black/45 border border-[var(--mv-primary)]/45 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-white">
                          From {offer.senderDeviceName}
                        </div>
                        <div className="text-[11px] font-mono text-[var(--mv-primary)]">
                          Safety Code: {offer.safetyCode} · {formatBytes(offer.totalBytes)}
                        </div>
                      </div>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-white">
                        {offer.itemCount} items
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-[11px] text-[var(--mv-text-muted)]">
                      {offer.folderCount > 0 && (
                        <span className="px-2 py-0.5 rounded bg-white/5">{offer.folderCount} folders</span>
                      )}
                      {offer.summary.files > 0 && (
                        <span className="px-2 py-0.5 rounded bg-white/5">{offer.summary.files} files</span>
                      )}
                      {offer.summary.passwords > 0 && (
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300">
                          {offer.summary.passwords} passwords
                        </span>
                      )}
                      {offer.summary.people > 0 && (
                        <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300">
                          {offer.summary.people} people
                        </span>
                      )}
                      {offer.summary.notes > 0 && (
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                          {offer.summary.notes} notes
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] text-[var(--mv-text-muted)] truncate">
                      {offer.titles.join(', ')}
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        className="mv-btn mv-btn-primary flex-1 py-1.5 text-xs"
                        disabled={busy}
                        onClick={() => handleAcceptOffer(offer.offerId)}
                      >
                        <Check size={13} /> Accept &amp; Encrypt
                      </button>
                      <button
                        className="mv-btn mv-btn-danger py-1.5 px-3 text-xs"
                        disabled={busy}
                        onClick={() => handleDeclineOffer(offer.offerId)}
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: SEND TO PHONE */}
      {tab === 'send' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* SELECT ITEMS & FOLDERS */}
          <div className="lg:col-span-7 mv-glass p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-white">
                  Choose What to Share with Your Phone
                </div>
                <div className="text-xs text-[var(--mv-text-muted)]">
                  Selected: {pickedFolderIds.size} folders · {pickedItemIds.size} items
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button className="mv-btn py-1 px-2.5 text-xs" onClick={handleSelectAllVault}>
                  Select Entire Vault
                </button>
                <button
                  className="mv-btn mv-btn-ghost py-1 px-2.5 text-xs"
                  onClick={() => {
                    setPickedFolderIds(new Set());
                    setPickedItemIds(new Set());
                  }}
                >
                  Clear
                </button>
              </div>
            </div>

            {/* Folders list */}
            {activeFolders.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)]">
                  Folders (includes contents)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {activeFolders.map((f) => {
                    const checked = pickedFolderIds.has(f.id);
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => toggleFolderPick(f.id)}
                        className={`p-2.5 rounded-xl border text-left flex items-center gap-2 text-xs transition-all ${
                          checked
                            ? 'bg-[color-mix(in_srgb,var(--mv-primary)_16%,transparent)] border-[var(--mv-primary)] text-white'
                            : 'bg-black/30 border-[var(--mv-border)] text-[var(--mv-text-muted)] hover:text-white'
                        }`}
                      >
                        <FolderBadgeIcon variant={f.icon} color={f.color} size={14} />
                        <span className="truncate flex-1">{f.name}</span>
                        {checked && <Check size={13} className="text-[var(--mv-primary)] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Individual items */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)]">
                Individual Files, Passwords, People &amp; Notes
              </div>
              <div className="max-h-72 overflow-auto rounded-xl border border-[var(--mv-border)] bg-black/25 divide-y divide-[var(--mv-border)]">
                {activeItems.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[var(--mv-text-muted)]">
                    Your vault has no items yet.
                  </div>
                ) : (
                  activeItems.map((it) => {
                    const checked = pickedItemIds.has(it.id);
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => toggleItemPick(it.id)}
                        className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs transition-colors ${
                          checked ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] text-white' : 'text-[var(--mv-text)] hover:bg-white/5'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          {it.kind === 'password' ? (
                            <KeyRound size={13} className="text-amber-400 shrink-0" />
                          ) : it.kind === 'person' ? (
                            <Users size={13} className="text-sky-400 shrink-0" />
                          ) : it.kind === 'file' ? (
                            <FileText size={13} className="text-emerald-400 shrink-0" />
                          ) : (
                            <FolderIcon size={13} className="text-teal-400 shrink-0" />
                          )}
                          <span className="truncate">{it.title}</span>
                        </span>
                        <span className="flex items-center gap-2 shrink-0 text-[11px] text-[var(--mv-text-muted)]">
                          <span className="capitalize">{it.kind}</span>
                          {checked && <Check size={13} className="text-[var(--mv-primary)]" />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* DELIVERY MODE */}
          <div className="lg:col-span-5 relative mv-glass mv-matrix-rim p-5 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              <div className="text-sm font-semibold text-white">Encrypted Delivery Method</div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSendMode('stage')}
                  className={`p-3 rounded-xl border text-left text-xs transition-all ${
                    sendMode === 'stage'
                      ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] border-[var(--mv-primary)] text-white'
                      : 'bg-black/30 border-[var(--mv-border)] text-[var(--mv-text-muted)]'
                  }`}
                >
                  <div className="font-semibold text-white">QR + Code Pull</div>
                  <div className="text-[11px] opacity-75 mt-0.5">
                    Phone scans PC QR &amp; enters Private Code
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setSendMode('direct')}
                  className={`p-3 rounded-xl border text-left text-xs transition-all ${
                    sendMode === 'direct'
                      ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] border-[var(--mv-primary)] text-white'
                      : 'bg-black/30 border-[var(--mv-border)] text-[var(--mv-text-muted)]'
                  }`}
                >
                  <div className="font-semibold text-white">Direct Push</div>
                  <div className="text-[11px] opacity-75 mt-0.5">
                    Enter Phone IP &amp; Phone Private Code
                  </div>
                </button>
              </div>

              {sendMode === 'direct' ? (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-3 gap-2">
                    <label className="col-span-2 space-y-1">
                      <span className="text-[var(--mv-text-muted)]">Phone Local IP</span>
                      <input
                        className="mv-input w-full font-mono"
                        placeholder="192.168.1.45"
                        value={peerHost}
                        onChange={(e) => setPeerHost(e.target.value)}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[var(--mv-text-muted)]">Port</span>
                      <input
                        className="mv-input w-full font-mono"
                        placeholder="48321"
                        value={peerPort}
                        onChange={(e) => setPeerPort(e.target.value)}
                      />
                    </label>
                  </div>
                  <label className="block space-y-1">
                    <span className="text-[var(--mv-text-muted)]">
                      Phone Private Pairing Code
                    </span>
                    <input
                      className="mv-input w-full font-mono uppercase tracking-widest"
                      placeholder="XXXX-XXXX"
                      value={peerCode}
                      onChange={(e) => setPeerCode(e.target.value)}
                    />
                  </label>
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-black/35 border border-white/10 text-xs text-[var(--mv-text-muted)] leading-relaxed">
                  Click below to lock your selected items inside a RAM-only encrypted drop envelope.
                  Then open <strong>MV Mobile</strong> on your phone, scan the PC QR code, and enter
                  the Private Pairing Code to decrypt directly into your phone vault.
                </div>
              )}
            </div>

            <button
              className="mv-btn mv-btn-primary w-full py-2.5 text-xs"
              disabled={busy || (pickedItemIds.size === 0 && pickedFolderIds.size === 0)}
              onClick={handleExecuteSend}
            >
              <Send size={14} />
              {sendMode === 'stage'
                ? 'Encrypt & Stage for Phone Pull'
                : 'Authenticate & Beam to Phone'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
