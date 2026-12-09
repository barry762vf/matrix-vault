import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Bluetooth,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileText,
  Folder as FolderIcon,
  Globe,
  KeyRound,
  Laptop,
  Link2,
  Lock,
  Power,
  QrCode,
  RefreshCw,
  Send,
  Shield,
  ShieldCheck,
  Smartphone,
  Upload,
  Usb,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import type { TrustedSyncPeer, VaultFolder, VaultItem, VaultManifest } from '../../shared/types';
import type { IncomingDropOffer, MvDropSessionInfo } from '../../main/sync/mvDropServer';
import type { MvDropSyncDirection } from '../../shared/mvDropCrypto';
import { formatBytes } from '../registries/viewerRegistry';
import { FolderBadgeIcon } from '../components/Icons';
import { retroSfx } from '../audio/retroSfx';

interface MvDropWorkspaceProps {
  folders: VaultFolder[];
  items: VaultItem[];
  trustedPeers?: TrustedSyncPeer[];
  preselectedItemIds?: string[];
  preselectedFolderIds?: string[];
  onManifestUpdated: (manifest: VaultManifest) => void;
  onCopySecret: (value: string, label: string) => void;
  onToast: (msg: string) => void;
}

interface TransferVisualState {
  phase: 'idle' | 'handshaking' | 'sending' | 'receiving' | 'done';
  peerName: string;
  sentItems: number;
  receivedItems: number;
  pendingApproval?: number;
}

const DIRECTION_OPTIONS: Array<{
  id: MvDropSyncDirection;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'both',
    title: 'Two-Way',
    subtitle: 'Give & Get',
    icon: <ArrowLeftRight size={15} />,
  },
  {
    id: 'send-only',
    title: 'Send Only',
    subtitle: 'Give only',
    icon: <ArrowUp size={15} />,
  },
  {
    id: 'receive-only',
    title: 'Receive Only',
    subtitle: 'Get only',
    icon: <ArrowDown size={15} />,
  },
];

export const MvDropWorkspace: React.FC<MvDropWorkspaceProps> = ({
  folders,
  items,
  trustedPeers = [],
  preselectedItemIds = [],
  preselectedFolderIds = [],
  onManifestUpdated,
  onCopySecret,
  onToast,
}) => {
  const activeFolders = useMemo(() => folders.filter((f) => !f.deletedAt), [folders]);
  const activeItems = useMemo(() => items.filter((i) => !i.deletedAt), [items]);

  const [tab, setTab] = useState<'host' | 'connect' | 'send'>(
    preselectedItemIds.length > 0 || preselectedFolderIds.length > 0 ? 'send' : 'host'
  );
  const [sessionInfo, setSessionInfo] = useState<MvDropSessionInfo | null>(null);
  const [incoming, setIncoming] = useState<IncomingDropOffer[]>([]);
  const [busy, setBusy] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [transferState, setTransferState] = useState<TransferVisualState>({
    phase: 'idle',
    peerName: '',
    sentItems: 0,
    receivedItems: 0,
  });

  // Host defaults before starting
  const [hostDirection, setHostDirection] = useState<MvDropSyncDirection>('both');
  const [askBeforeReceiving, setAskBeforeReceiving] = useState(false);

  // Connect to another PC or Phone (Client mode)
  const [peerSyncToken, setPeerSyncToken] = useState('');
  const [peerOverrideCode, setPeerOverrideCode] = useState('');
  const [clientDirection, setClientDirection] = useState<MvDropSyncDirection>('both');
  const [connectBusy, setConnectBusy] = useState(false);

  // Send selection state
  const [pickedItemIds, setPickedItemIds] = useState<Set<string>>(
    () => new Set(preselectedItemIds)
  );
  const [pickedFolderIds, setPickedFolderIds] = useState<Set<string>>(
    () => new Set(preselectedFolderIds)
  );
  const [sendStatus, setSendStatus] = useState<string | null>(null);
  const [acceptFolderId, setAcceptFolderId] = useState<string>('');
  const [dropFileCode, setDropFileCode] = useState('');

  const refreshState = useCallback(async () => {
    const [st, offers] = await Promise.all([
      window.mvApi.mvDropGetStatus(),
      window.mvApi.mvDropListIncoming(),
    ]);
    setSessionInfo(st);
    if (st) {
      setHostDirection(st.syncDirection || 'both');
      setAskBeforeReceiving(Boolean(st.askBeforeReceiving));
    }
    setIncoming(offers);
  }, []);

  useEffect(() => {
    refreshState();
    const off = window.mvApi.onMvDropEvent((evt, payload) => {
      refreshState();
      if (evt === 'mv-drop:transfer-state') {
        const p = payload as Partial<TransferVisualState>;
        setTransferState({
          phase: p.phase || 'idle',
          peerName: p.peerName || 'Device',
          sentItems: p.sentItems || 0,
          receivedItems: p.receivedItems || 0,
          pendingApproval: p.pendingApproval,
        });
      } else if (evt === 'mv-drop:paired') {
        retroSfx.success();
      } else if (evt === 'mv-drop:synced') {
        retroSfx.success();
        const data = payload as {
          peerName?: string;
          receivedItems?: number;
          sentItems?: number;
          pendingApproval?: number;
          manifest?: VaultManifest;
        };
        if (data?.manifest) {
          onManifestUpdated(data.manifest);
        }
        onToast(
          data?.pendingApproval
            ? `Waiting for approval: ${data.pendingApproval} incoming item(s) from ${data?.peerName || 'Device'}`
            : `Synced with ${data?.peerName || 'Device'}: ${data?.sentItems || 0} sent · ${data?.receivedItems || 0} received`
        );
      } else if (evt === 'mv-drop:incoming') {
        retroSfx.clipSnap();
        onToast('New encrypted items waiting for your approval');
      } else if (evt === 'mv-drop:expired') {
        setTransferState({ phase: 'idle', peerName: '', sentItems: 0, receivedItems: 0 });
        onToast('Sync session closed automatically');
      }
    });
    return () => off();
  }, [refreshState, onManifestUpdated, onToast]);

  const handleStartSession = async () => {
    setBusy(true);
    try {
      const info = await window.mvApi.mvDropStartSession({
        includeCodeInQr: sessionInfo?.includeCodeInQr ?? true,
        autoApproveSync: !askBeforeReceiving,
        syncDirection: hostDirection,
        askBeforeReceiving,
        relayEnabled: sessionInfo?.relayEnabled ?? true,
      });
      setSessionInfo(info);
      setTransferState({ phase: 'idle', peerName: '', sentItems: 0, receivedItems: 0 });
      retroSfx.success();
      onToast('Ready! Scan this QR on your phone or copy the Sync Code for another PC.');
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Could not start sync');
    } finally {
      setBusy(false);
    }
  };

  const handleStopSession = async () => {
    await window.mvApi.mvDropStopSession();
    setSessionInfo(null);
    setIncoming([]);
    setTransferState({ phase: 'idle', peerName: '', sentItems: 0, receivedItems: 0 });
    retroSfx.lock();
    onToast('Sync stopped and session keys cleared');
  };

  const handleChangeHostDirection = async (dir: MvDropSyncDirection) => {
    setHostDirection(dir);
    retroSfx.click();
    if (sessionInfo) {
      const updated = await window.mvApi.mvDropSetOptions({ syncDirection: dir });
      if (updated) setSessionInfo(updated);
    }
  };

  const handleToggleAskBeforeReceiving = async () => {
    const next = !askBeforeReceiving;
    setAskBeforeReceiving(next);
    retroSfx.click();
    if (sessionInfo) {
      const updated = await window.mvApi.mvDropSetOptions({ askBeforeReceiving: next });
      if (updated) setSessionInfo(updated);
    }
  };

  const handleToggleCodeInQr = async () => {
    if (!sessionInfo) return;
    const updated = await window.mvApi.mvDropSetOptions({
      includeCodeInQr: !sessionInfo.includeCodeInQr,
    });
    if (updated) setSessionInfo(updated);
  };

  const handleToggleRelay = async () => {
    if (!sessionInfo) return;
    const updated = await window.mvApi.mvDropSetOptions({
      relayEnabled: !sessionInfo.relayEnabled,
    });
    if (updated) {
      setSessionInfo(updated);
      onToast(
        updated.relayEnabled
          ? 'Encrypted Relay enabled (works through Firewalls & different networks)'
          : 'Encrypted Relay paused (local Wi-Fi / USB / Bluetooth only)'
      );
    }
  };

  const handleSelectIp = async (ip: string) => {
    const updated = await window.mvApi.mvDropSetOptions({ preferredIp: ip });
    if (updated) setSessionInfo(updated);
  };

  const handleSyncTrustedPeer = async (peer: TrustedSyncPeer) => {
    setConnectBusy(true);
    setSendStatus(null);
    setTransferState({ phase: 'handshaking', peerName: peer.deviceName, sentItems: 0, receivedItems: 0 });
    try {
      const res = await window.mvApi.mvDropSyncTrustedPeer({
        peerId: peer.peerId,
        direction: clientDirection,
      });
      onManifestUpdated(res.manifest);
      retroSfx.success();
      setTransferState({
        phase: 'done',
        peerName: res.peerDeviceName,
        sentItems: res.sentItems,
        receivedItems: res.receivedItems,
      });
      setSendStatus(
        `1-Tap synced with ${res.peerDeviceName} (${res.connectedVia}) · ↑ ${res.sentItems}, ↓ ${res.receivedItems}`
      );
      onToast(`1-Tap synced with ${res.peerDeviceName}`);
    } catch (err) {
      retroSfx.error();
      setTransferState({ phase: 'idle', peerName: '', sentItems: 0, receivedItems: 0 });
      const msg = err instanceof Error ? err.message : 'Trusted sync failed';
      setSendStatus(msg);
      onToast(msg);
    } finally {
      setConnectBusy(false);
    }
  };

  const handleForgetTrustedPeer = async (peer: TrustedSyncPeer) => {
    try {
      const updated = await window.mvApi.mvDropForgetTrustedPeer(peer.peerId);
      onManifestUpdated(updated);
      retroSfx.click();
      onToast(`Removed ${peer.deviceName} from Trusted Devices`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not remove trusted device');
    }
  };

  const handleConnectToPeer = async () => {
    if (!peerSyncToken.trim()) {
      onToast('Paste the Sync Code from the other PC or Phone first');
      return;
    }
    setConnectBusy(true);
    setSendStatus(null);
    setTransferState({ phase: 'handshaking', peerName: 'Peer Device', sentItems: 0, receivedItems: 0 });
    try {
      const res = await window.mvApi.mvDropSyncWithPeer({
        tokenOrQr: peerSyncToken.trim(),
        pairingCodeOverride: peerOverrideCode.trim() || undefined,
        direction: clientDirection,
      });
      onManifestUpdated(res.manifest);
      retroSfx.success();
      setTransferState({
        phase: 'done',
        peerName: res.peerDeviceName,
        sentItems: res.sentItems,
        receivedItems: res.receivedItems,
      });
      setSendStatus(
        `Synced with ${res.peerDeviceName} (${res.connectedVia}) · Sent ${res.sentItems}, Received ${res.receivedItems}`
      );
      setPeerSyncToken('');
    } catch (err) {
      retroSfx.error();
      setTransferState({ phase: 'idle', peerName: '', sentItems: 0, receivedItems: 0 });
      const msg = err instanceof Error ? err.message : 'Sync failed';
      setSendStatus(msg);
      onToast(msg);
    } finally {
      setConnectBusy(false);
    }
  };

  const handlePasteFromClipboard = async () => {
    try {
      const txt = await navigator.clipboard.readText();
      if (txt?.trim()) {
        setPeerSyncToken(txt.trim());
        onToast('Pasted Sync Code');
      } else {
        onToast('Clipboard is empty');
      }
    } catch {
      onToast('Press Ctrl+V inside the Sync Code box');
    }
  };

  const handleAllowFirewall = async () => {
    setBusy(true);
    try {
      const res = await window.mvApi.mvDropEnsureFirewall();
      setSendStatus(res.message);
      onToast(res.message);
    } finally {
      setBusy(false);
    }
  };

  const handleUsbBridge = async () => {
    setBusy(true);
    try {
      const res = await window.mvApi.mvDropStartUsbBridge();
      setSendStatus(res.message);
      if (res.ok) retroSfx.success();
      onToast(res.message);
      await refreshState();
    } finally {
      setBusy(false);
    }
  };

  const handleExportMvDropFile = async () => {
    const code = (dropFileCode || sessionInfo?.pairingCode || '').trim();
    if (code.replace(/[^A-Za-z0-9]/g, '').length < 4) {
      onToast('Enter a Private Code (at least 4 characters) first');
      return;
    }
    setBusy(true);
    try {
      const res = await window.mvApi.mvDropExportFile({
        pairingCode: code,
        itemIds: Array.from(pickedItemIds),
        folderIds: Array.from(pickedFolderIds),
      });
      if (res) {
        retroSfx.success();
        setSendStatus(`Saved encrypted .mvdrop file (${res.itemCount} items, ${formatBytes(res.bytes)})`);
        onToast(`Exported ${res.itemCount} encrypted item(s)`);
      }
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setBusy(false);
    }
  };

  const handleImportMvDropFile = async () => {
    const code = (dropFileCode || sessionInfo?.pairingCode || '').trim();
    if (code.replace(/[^A-Za-z0-9]/g, '').length < 4) {
      onToast('Enter the Private Code used for that .mvdrop file');
      return;
    }
    setBusy(true);
    try {
      const res = await window.mvApi.mvDropImportFile({ pairingCode: code });
      if (res) {
        onManifestUpdated(res.manifest);
        retroSfx.success();
        setSendStatus(`Imported ${res.importedItems} encrypted item(s) from .mvdrop file`);
        onToast(`Imported ${res.importedItems} item(s)`);
      }
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Wrong code or invalid file');
    } finally {
      setBusy(false);
    }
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
      onToast(`Saved ${res.importedItems} encrypted item(s) into your vault`);
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Could not save items');
    } finally {
      setBusy(false);
    }
  };

  const handleDeclineOffer = async (offerId: string) => {
    await window.mvApi.mvDropDeclineOffer(offerId);
    await refreshState();
    retroSfx.click();
    onToast('Incoming items declined & wiped');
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

  const handleStageSelected = async () => {
    if (pickedItemIds.size === 0 && pickedFolderIds.size === 0) {
      onToast('Pick at least one item or folder first');
      return;
    }
    setBusy(true);
    try {
      if (!sessionInfo) {
        const info = await window.mvApi.mvDropStartSession({
          includeCodeInQr: true,
          syncDirection: 'send-only',
        });
        setSessionInfo(info);
      }
      const staged = await window.mvApi.mvDropStageItems({
        itemIds: Array.from(pickedItemIds),
        folderIds: Array.from(pickedFolderIds),
      });
      await refreshState();
      retroSfx.success();
      setSendStatus(`Ready to send ${staged.itemCount} item(s) (${formatBytes(staged.totalBytes)}) — scan QR or share Sync Code!`);
      setTab('host');
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Could not prepare items');
    } finally {
      setBusy(false);
    }
  };

  const isTransferring =
    transferState.phase === 'handshaking' ||
    transferState.phase === 'sending' ||
    transferState.phase === 'receiving';

  return (
    <div className="flex-1 overflow-auto px-7 py-6 mv-fade-in">
      <div className="max-w-4xl mx-auto space-y-6">
      {/* CLEAN EDITORIAL HEADER (Zero box-in-box hero slop) */}
      <header className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
        <div>
          <h1 className="mv-font-display text-xl font-bold text-white m-0 tracking-tight">
            Sync
          </h1>
          <p className="text-xs text-[var(--mv-text-muted)] mt-1 mb-0">
            PC ↔ Phone and PC ↔ PC · End-to-end encrypted
          </p>
        </div>

        <div className="flex rounded-lg border border-white/[0.09] bg-black/40 p-0.5 shrink-0">
          <button
            onClick={() => setTab('host')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 ${
              tab === 'host'
                ? 'bg-white/[0.1] text-white'
                : 'text-[var(--mv-text-muted)] hover:text-white'
            }`}
          >
            <QrCode size={13} /> Share QR {incoming.length > 0 ? `(${incoming.length})` : ''}
          </button>
          <button
            onClick={() => setTab('connect')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 ${
              tab === 'connect'
                ? 'bg-white/[0.1] text-white'
                : 'text-[var(--mv-text-muted)] hover:text-white'
            }`}
          >
            <Laptop size={13} /> Connect
          </button>
          <button
            onClick={() => setTab('send')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 ${
              tab === 'send'
                ? 'bg-white/[0.1] text-white'
                : 'text-[var(--mv-text-muted)] hover:text-white'
            }`}
          >
            <Send size={13} /> Pick Items
          </button>
        </div>
      </header>

      {/* TRUSTED DEVICES — 1-TAP RE-SYNC STRIP (Zero QR Scan!) */}
      {trustedPeers.length > 0 && (
        <section className="rounded-xl border border-white/[0.08] bg-black/30 px-4 py-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <ShieldCheck size={14} className="text-[var(--mv-primary)]" />
              Trusted Devices
              <span className="text-[11px] font-normal text-[var(--mv-text-muted)]">
                1-tap re-sync without scanning QR
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {trustedPeers.map((peer) => (
              <div
                key={peer.peerId}
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-black/45 pl-2.5 pr-1 py-1"
              >
                <button
                  type="button"
                  disabled={connectBusy}
                  onClick={() => handleSyncTrustedPeer(peer)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-white hover:text-[var(--mv-primary-bright)] transition-colors"
                  title="1-Tap Encrypted Re-Sync"
                >
                  <Smartphone size={12} className="text-[var(--mv-primary)]" />
                  <span>{peer.deviceName}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleForgetTrustedPeer(peer)}
                  className="p-1 rounded text-[var(--mv-text-muted)] hover:text-rose-400 transition-colors"
                  title={`Forget ${peer.deviceName}`}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* LIVE ANIMATED TRANSFER BEAM BANNER (Shows when Giving / Getting / Done!) */}
      {(isTransferring || transferState.phase === 'done') && (
        <div className="mv-glass border-[var(--mv-primary)]/55 bg-[color-mix(in_srgb,var(--mv-primary)_8%,#07110d)] p-4 mv-sync-pop">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-black/50 border border-[var(--mv-primary)]/40 flex items-center justify-center text-[var(--mv-primary)]">
                <Laptop size={19} />
              </div>
              <div>
                <div className="text-xs font-semibold text-white">This PC</div>
                <div className="text-[11px] font-mono text-emerald-300">
                  ↑ {transferState.sentItems} sent
                </div>
              </div>
            </div>

            {/* Animated Beam Track */}
            <div className="flex-1 min-w-[160px] max-w-[320px] flex flex-col items-center gap-1.5">
              <div className="relative w-full h-7 flex items-center justify-center overflow-hidden rounded-full bg-black/45 border border-white/10 px-3">
                {transferState.phase === 'done' ? (
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                    <CheckCircle2 size={14} /> Encrypted Sync Complete
                  </span>
                ) : (
                  <>
                    <div className="w-full h-px bg-gradient-to-r from-emerald-500/20 via-emerald-400/70 to-sky-400/20" />
                    {(transferState.phase === 'sending' || transferState.phase === 'handshaking') && (
                      <>
                        <span className="absolute left-3 w-3 h-3 rounded-full bg-emerald-400 shadow-[0_0_12px_#10e87a] mv-beam-packet-out" />
                        <span
                          className="absolute left-3 w-2 h-2 rounded-full bg-amber-300 shadow-[0_0_10px_#f59e0b] mv-beam-packet-out"
                          style={{ animationDelay: '0.45s' }}
                        />
                      </>
                    )}
                    {(transferState.phase === 'receiving' || transferState.phase === 'handshaking') && (
                      <>
                        <span className="absolute left-3 w-3 h-3 rounded-full bg-sky-400 shadow-[0_0_12px_#38bdf8] mv-beam-packet-in" />
                        <span
                          className="absolute left-3 w-2 h-2 rounded-full bg-emerald-300 shadow-[0_0_10px_#10e87a] mv-beam-packet-in"
                          style={{ animationDelay: '0.55s' }}
                        />
                      </>
                    )}
                  </>
                )}
              </div>
              <div className="text-[11px] text-[var(--mv-text-muted)]">
                {transferState.phase === 'handshaking'
                  ? `Securing connection with ${transferState.peerName}...`
                  : transferState.phase === 'sending'
                    ? `Sending encrypted changes to ${transferState.peerName}...`
                    : transferState.phase === 'receiving'
                      ? `Receiving encrypted items from ${transferState.peerName}...`
                      : transferState.pendingApproval
                        ? `${transferState.pendingApproval} incoming item(s) waiting for your approval below`
                        : `Synced securely with ${transferState.peerName}`}
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="text-right">
                <div className="text-xs font-semibold text-white">
                  {transferState.peerName || 'Device'}
                </div>
                <div className="text-[11px] font-mono text-sky-300">
                  ↓ {transferState.receivedItems} received
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-black/50 border border-sky-400/40 flex items-center justify-center text-sky-300">
                <Smartphone size={19} />
              </div>
            </div>
          </div>
        </div>
      )}

      {sendStatus && (
        <div className="mv-glass border-[var(--mv-primary)]/45 px-4 py-2.5 text-xs text-emerald-200 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <ShieldCheck size={15} className="text-[var(--mv-primary)] shrink-0" />
            {sendStatus}
          </span>
          <button onClick={() => setSendStatus(null)} className="text-[var(--mv-text-muted)] hover:text-white">
            <X size={14} />
          </button>
        </div>
      )}

      {/* TAB 1: SHOW MY QR (HOST FOR PHONE OR ANOTHER PC) */}
      {tab === 'host' && (
        <div className="space-y-5">
          <div className="relative mv-glass mv-matrix-rim p-6 space-y-5">
            {/* Direction & Primary Action */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-black/35 p-0.5">
                {DIRECTION_OPTIONS.map((opt) => {
                  const active = hostDirection === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleChangeHostDirection(opt.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 ${
                        active
                          ? 'bg-[color-mix(in_srgb,var(--mv-primary)_18%,transparent)] text-white border border-[var(--mv-primary)]/40'
                          : 'text-[var(--mv-text-muted)] hover:text-white border border-transparent'
                      }`}
                    >
                      <span className={active ? 'text-[var(--mv-primary)]' : ''}>{opt.icon}</span>
                      <span>{opt.title}</span>
                    </button>
                  );
                })}
              </div>
              {sessionInfo ? (
                <div className="flex items-center gap-2">
                  <button
                    className="mv-btn py-1.5 px-3 text-xs"
                    onClick={handleStartSession}
                    disabled={busy}
                    title="Generate a fresh QR code"
                  >
                    <RefreshCw size={13} /> Rotate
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
                  <QrCode size={14} /> Show Sync QR
                </button>
              )}
            </div>

            {!sessionInfo ? (
              <div className="py-10 flex flex-col items-center text-center gap-3">
                <p className="text-xs text-[var(--mv-text-muted)] max-w-sm m-0 leading-relaxed">
                  Generate a one-time QR code to scan with MV Mobile, or copy a Sync Code to pair with another PC.
                </p>
                <button
                  className="mv-btn mv-btn-primary py-2.5 px-6 text-xs"
                  onClick={handleStartSession}
                  disabled={busy}
                >
                  <QrCode size={14} /> Show Sync QR
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
                {/* Focal QR Surface */}
                <div className="md:col-span-5 flex flex-col items-center justify-center p-5 rounded-xl bg-[#07110d] border border-[var(--mv-primary)]/40">
                  <img
                    src={sessionInfo.qrSvgDataUrl}
                    alt="MV Sync QR"
                    className="w-48 h-48 rounded-lg"
                  />
                  <div className="mt-3 flex items-center gap-1.5 text-[11px] text-[var(--mv-text-muted)]">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 mv-pulse-dot" />
                    Ready to scan
                  </div>
                </div>

                {/* Pairing Code & Controls */}
                <div className="md:col-span-7 space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-[var(--mv-text-muted)]">
                      <span className="uppercase tracking-wider font-medium">Pairing Code</span>
                      <button
                        className="text-[var(--mv-primary)] hover:underline inline-flex items-center gap-1"
                        onClick={() => onCopySecret(sessionInfo.pairingCode, 'Pairing Code')}
                      >
                        <Copy size={11} /> Copy
                      </button>
                    </div>
                    <div className="font-mono text-3xl font-bold tracking-[0.2em] text-white tabular-nums select-all">
                      {sessionInfo.pairingCode}
                    </div>
                    <button
                      type="button"
                      className="mv-btn w-full justify-center py-2 text-xs"
                      onClick={() => {
                        onCopySecret(sessionInfo.syncToken, 'Sync Code');
                        onToast('Copied Sync Code — paste on another PC or Phone');
                      }}
                    >
                      <Link2 size={13} className="text-[var(--mv-primary)]" />
                      Copy Sync Code (PC ↔ PC)
                    </button>
                  </div>

                  <div className="divide-y divide-white/[0.07] border-t border-white/[0.07] text-xs">
                    <label className="flex items-center justify-between gap-2 py-2.5 cursor-pointer">
                      <span className="text-[var(--mv-text-muted)]">Ask before saving incoming items</span>
                      <button
                        type="button"
                        className="mv-switch"
                        data-checked={askBeforeReceiving}
                        onClick={handleToggleAskBeforeReceiving}
                      >
                        <span className="mv-switch-thumb" />
                      </button>
                    </label>
                    <label className="flex items-center justify-between gap-2 pt-2.5 cursor-pointer">
                      <span className="text-[var(--mv-text-muted)]">Embed pairing code inside QR</span>
                      <button
                        type="button"
                        className="mv-switch"
                        data-checked={sessionInfo.includeCodeInQr}
                        onClick={handleToggleCodeInQr}
                      >
                        <span className="mv-switch-thumb" />
                      </button>
                    </label>
                  </div>

                  {sessionInfo.lastSyncSummary && (
                    <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 text-emerald-300 font-medium">
                        <CheckCircle2 size={14} />
                        {sessionInfo.lastSyncSummary.peerName}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--mv-text-muted)] tabular-nums">
                        ↑ {sessionInfo.lastSyncSummary.sentItems} · ↓ {sessionInfo.lastSyncSummary.receivedItems} · {sessionInfo.lastSyncSummary.safetyCode}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* COLLAPSIBLE ADVANCED / TECHNICAL OPTIONS (Hidden by default for simplicity!) */}
            <div className="border-t border-white/10 pt-3">
              <button
                type="button"
                className="w-full flex items-center justify-between text-xs text-[var(--mv-text-muted)] hover:text-white py-1"
                onClick={() => setShowAdvanced((v) => !v)}
              >
                <span className="font-medium">Advanced &amp; Offline Options</span>
                {showAdvanced ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>

              {showAdvanced && (
                <div className="mt-3 space-y-3 pt-3 border-t border-white/10 mv-fade-in">
                  {sessionInfo && (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                        <div className="px-3 py-2 rounded-xl border bg-black/35 border-white/10 flex items-center gap-2">
                          <Globe
                            size={14}
                            className={sessionInfo.relayEnabled ? 'text-emerald-400 shrink-0' : 'opacity-50 shrink-0'}
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-white truncate">
                              Relay: {sessionInfo.relayEnabled ? 'On' : 'Off'}
                            </div>
                            <div className="font-mono text-[10px] opacity-75 truncate">
                              {sessionInfo.relayEnabled ? 'Firewall & 4G Safe' : 'Local Only'}
                            </div>
                          </div>
                        </div>
                        <div className="px-3 py-2 rounded-xl border bg-black/35 border-white/10 flex items-center gap-2">
                          <Wifi size={14} className="text-emerald-400 shrink-0" />
                          <div className="min-w-0">
                            <div className="font-semibold text-white truncate">Local Wi-Fi</div>
                            <div className="font-mono text-[10px] opacity-75 truncate">
                              {sessionInfo.hostIp}:{sessionInfo.port}
                            </div>
                          </div>
                        </div>
                        <div className="px-3 py-2 rounded-xl border bg-black/35 border-white/10 flex items-center gap-2">
                          <Bluetooth
                            size={14}
                            className={sessionInfo.btActive ? 'text-sky-400 shrink-0' : 'opacity-50 shrink-0'}
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-white truncate">
                              Bluetooth: {sessionInfo.btActive ? 'On' : 'Off'}
                            </div>
                            <div className="font-mono text-[10px] opacity-75 truncate">
                              {sessionInfo.btActive ? `Ch ${sessionInfo.btChannel}` : 'Unavailable'}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className="mv-btn py-1.5 px-3 text-xs"
                          onClick={handleToggleRelay}
                        >
                          <Globe size={13} className="text-emerald-400" />
                          {sessionInfo.relayEnabled ? 'Disable Blind Relay' : 'Enable Blind Relay'}
                        </button>
                        <button
                          type="button"
                          className="mv-btn py-1.5 px-3 text-xs"
                          onClick={handleUsbBridge}
                          disabled={busy}
                        >
                          <Usb size={13} className="text-amber-400" />
                          {sessionInfo.usbBridgeActive ? 'USB Bridge Active' : 'USB Cable Bridge'}
                        </button>
                        <button
                          type="button"
                          className="mv-btn py-1.5 px-3 text-xs"
                          onClick={handleAllowFirewall}
                          disabled={busy}
                        >
                          <Shield size={13} className="text-sky-400" /> Allow Windows Firewall
                        </button>
                        {sessionInfo.allLocalIps.length > 1 && (
                          <select
                            className="mv-input py-1 px-2 text-xs font-mono"
                            value={sessionInfo.hostIp}
                            onChange={(e) => handleSelectIp(e.target.value)}
                          >
                            {sessionInfo.allLocalIps.map((ip, i) => (
                              <option key={ip} value={ip}>
                                {ip} {i === 0 ? '(Wi-Fi)' : ''}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </>
                  )}

                  {/* Offline Encrypted .mvdrop File Transfer */}
                  <div className="p-3.5 rounded-xl bg-black/35 border border-[var(--mv-border)] space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white flex items-center gap-1.5">
                        <Lock size={13} className="text-[var(--mv-primary)]" /> Offline .mvdrop File
                      </span>
                      <span className="text-[10px] text-[var(--mv-text-muted)]">No Wi-Fi / No Internet</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <input
                        className="mv-input flex-1 min-w-[160px] font-mono uppercase tracking-widest text-xs"
                        placeholder={sessionInfo?.pairingCode ? `Code (${sessionInfo.pairingCode})` : 'Private Code (e.g. ABCD-1234)'}
                        value={dropFileCode}
                        onChange={(e) => setDropFileCode(e.target.value.toUpperCase())}
                      />
                      <button
                        type="button"
                        className="mv-btn py-1.5 px-3 text-xs"
                        disabled={busy}
                        onClick={handleExportMvDropFile}
                      >
                        <Upload size={13} className="text-emerald-400" /> Export
                      </button>
                      <button
                        type="button"
                        className="mv-btn py-1.5 px-3 text-xs"
                        disabled={busy}
                        onClick={handleImportMvDropFile}
                      >
                        <Download size={13} className="text-sky-400" /> Import
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* INCOMING APPROVALS (Shown ONLY when items actually await approval — zero filler!) */}
          {incoming.length > 0 && (
            <div className="mv-glass p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="text-sm font-semibold text-white">
                  Incoming Approval ({incoming.length})
                </div>
                <select
                  className="mv-input py-1 px-2 text-xs max-w-[160px]"
                  value={acceptFolderId}
                  onChange={(e) => setAcceptFolderId(e.target.value)}
                >
                  <option value="">Save to Root</option>
                  {activeFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {incoming.map((offer) => (
                  <div
                    key={offer.offerId}
                    className="p-4 rounded-xl bg-black/40 border border-[var(--mv-primary)]/40 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-white">
                          From {offer.senderDeviceName}
                        </div>
                        <div className="text-[11px] font-mono text-[var(--mv-text-muted)]">
                          {offer.itemCount} items · {formatBytes(offer.totalBytes)} · Safety {offer.safetyCode}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        className="mv-btn mv-btn-primary flex-1 py-1.5 text-xs"
                        disabled={busy}
                        onClick={() => handleAcceptOffer(offer.offerId)}
                      >
                        <Check size={13} /> Accept &amp; Save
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
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CONNECT TO ANOTHER PC OR PHONE (UNIVERSAL CLIENT MODE!) */}
      {tab === 'connect' && (
        <div className="max-w-2xl mx-auto mv-glass mv-matrix-rim p-6 space-y-5 mv-fade-in">
          <div>
            <h2 className="mv-font-display text-lg font-bold text-white m-0">
              Connect to Another PC or Phone
            </h2>
            <p className="text-xs text-[var(--mv-text-muted)] mt-1">
              On the other device, open <strong>Device Sync → Show My QR</strong> and click <strong>Copy Sync Code</strong>, then paste it below.
            </p>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-white">Sync Direction</div>
            <div className="grid grid-cols-3 gap-2.5">
              {DIRECTION_OPTIONS.map((opt) => {
                const active = clientDirection === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setClientDirection(opt.id)}
                    className={`p-3 rounded-xl border text-left transition-all flex items-center gap-2.5 ${
                      active
                        ? 'bg-[color-mix(in_srgb,var(--mv-primary)_16%,transparent)] border-[var(--mv-primary)] text-white'
                        : 'bg-black/30 border-[var(--mv-border)] text-[var(--mv-text-muted)] hover:text-white'
                    }`}
                  >
                    <span className={active ? 'text-[var(--mv-primary)]' : ''}>{opt.icon}</span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{opt.title}</div>
                      <div className="text-[10.5px] opacity-75 truncate">{opt.subtitle}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-white">Sync Code (MV1:...)</label>
              <button
                type="button"
                className="text-xs text-[var(--mv-primary)] hover:underline"
                onClick={handlePasteFromClipboard}
              >
                Paste from Clipboard
              </button>
            </div>
            <textarea
              rows={3}
              className="mv-input w-full font-mono text-xs"
              placeholder="Paste the MV1:... Sync Code copied from the other PC or Phone..."
              value={peerSyncToken}
              onChange={(e) => setPeerSyncToken(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs text-[var(--mv-text-muted)]">
              Private Code (only needed if the other device hid it from QR)
            </label>
            <input
              className="mv-input w-full font-mono uppercase tracking-widest text-xs"
              placeholder="Optional (e.g. ABCD-1234)"
              value={peerOverrideCode}
              onChange={(e) => setPeerOverrideCode(e.target.value.toUpperCase())}
            />
          </div>

          <button
            type="button"
            className="mv-btn mv-btn-primary w-full justify-center py-3 text-sm font-bold"
            disabled={connectBusy || !peerSyncToken.trim()}
            onClick={handleConnectToPeer}
          >
            <ArrowLeftRight size={16} className={connectBusy ? 'animate-spin' : ''} />
            {connectBusy ? 'Encrypting & Syncing...' : 'Connect & Sync Now'}
          </button>
        </div>
      )}

      {/* TAB 3: PICK SPECIFIC ITEMS */}
      {tab === 'send' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 mv-glass p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-white">Pick Items or Folders to Send</div>
                <div className="text-xs text-[var(--mv-text-muted)]">
                  Selected: {pickedFolderIds.size} folders · {pickedItemIds.size} items
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  className="mv-btn py-1 px-2.5 text-xs"
                  onClick={() => {
                    setPickedFolderIds(new Set(activeFolders.map((f) => f.id)));
                    setPickedItemIds(new Set(activeItems.map((i) => i.id)));
                  }}
                >
                  Select All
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

            {activeFolders.length > 0 && (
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
            )}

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
                        checked
                          ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] text-white'
                          : 'text-[var(--mv-text)] hover:bg-white/5'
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
                      {checked && <Check size={13} className="text-[var(--mv-primary)] shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="lg:col-span-4 mv-glass p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="text-sm font-semibold text-white">Send Selected Only</div>
              <p className="text-xs text-[var(--mv-text-muted)]">
                Prepare only the checked folders and items, then scan the QR code or export them as an encrypted `.mvdrop` file.
              </p>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                className="mv-btn mv-btn-primary w-full justify-center py-2.5 text-xs font-bold"
                disabled={busy || (pickedItemIds.size === 0 && pickedFolderIds.size === 0)}
                onClick={handleStageSelected}
              >
                <QrCode size={14} /> Prepare QR for Selected
              </button>
              <button
                type="button"
                className="mv-btn w-full justify-center py-2 text-xs"
                disabled={busy || (pickedItemIds.size === 0 && pickedFolderIds.size === 0)}
                onClick={() => {
                  setTab('host');
                  setShowAdvanced(true);
                }}
              >
                <Upload size={13} /> Export Selected as .mvdrop File
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
};
