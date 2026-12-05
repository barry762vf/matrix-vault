import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Bluetooth,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Folder as FolderIcon,
  Globe,
  KeyRound,
  Lock,
  Power,
  QrCode,
  Radio,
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

  const [tab, setTab] = useState<'sync' | 'send'>(
    preselectedItemIds.length > 0 || preselectedFolderIds.length > 0 ? 'send' : 'sync'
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
  const [dropFileCode, setDropFileCode] = useState('');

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
    const off = window.mvApi.onMvDropEvent((evt, payload) => {
      refreshState();
      if (evt === 'mv-drop:paired') {
        retroSfx.success();
        onToast('Phone cryptographically paired via QR + ECDH P-256');
      } else if (evt === 'mv-drop:synced') {
        retroSfx.success();
        const data = payload as {
          peerName?: string;
          receivedItems?: number;
          sentItems?: number;
          manifest?: VaultManifest;
        };
        if (data?.manifest) {
          onManifestUpdated(data.manifest);
        }
        onToast(
          `Auto-Synced with ${data?.peerName || 'Phone'}: received ${data?.receivedItems || 0}, sent ${data?.sentItems || 0}`
        );
      } else if (evt === 'mv-drop:incoming') {
        retroSfx.clipSnap();
        onToast('Incoming encrypted MV Drop awaiting your approval');
      } else if (evt === 'mv-drop:pulled') {
        retroSfx.success();
        onToast('Phone pulled encrypted bundle successfully');
      } else if (evt === 'mv-drop:expired') {
        onToast('MV Drop session expired and keys zeroed');
      }
    });
    return () => off();
  }, [refreshState, onManifestUpdated, onToast]);

  const handleStartSession = async () => {
    setBusy(true);
    try {
      const info = await window.mvApi.mvDropStartSession({
        includeCodeInQr: sessionInfo?.includeCodeInQr ?? true,
        autoApproveSync: true,
        relayEnabled: sessionInfo?.relayEnabled ?? true,
      });
      setSessionInfo(info);
      retroSfx.success();
      onToast('MV Drop QR Sync active — scan with MV Mobile');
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
    onToast('MV Drop stopped and RAM keys zeroed');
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
          ? 'Zero-Knowledge Encrypted Blind Relay enabled (works through Firewalls & 4G/5G)'
          : 'Blind Relay disabled — local LAN / USB / Bluetooth only'
      );
    }
  };

  const handleSelectIp = async (ip: string) => {
    const updated = await window.mvApi.mvDropSetOptions({ preferredIp: ip });
    if (updated) setSessionInfo(updated);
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
      onToast('Enter a Private Transfer Code (at least 4 characters) first');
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
        setSendStatus(
          `Saved encrypted .mvdrop file (${res.itemCount} items, ${formatBytes(res.bytes)}) — share via Windows Quick Share or USB, then import on phone with code ${code}!`
        );
        onToast(`Exported ${res.itemCount} encrypted item(s) to .mvdrop`);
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
      onToast('Enter the Private Transfer Code used to encrypt the .mvdrop file');
      return;
    }
    setBusy(true);
    try {
      const res = await window.mvApi.mvDropImportFile({ pairingCode: code });
      if (res) {
        onManifestUpdated(res.manifest);
        retroSfx.success();
        setSendStatus(`Decrypted & merged ${res.importedItems} item(s) from .mvdrop transfer file!`);
        onToast(`Imported ${res.importedItems} encrypted item(s)`);
      }
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Wrong Private Code or invalid .mvdrop file');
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
          info = await window.mvApi.mvDropStartSession({ includeCodeInQr: true });
          setSessionInfo(info);
        }
        const staged = await window.mvApi.mvDropStageItems({
          itemIds: Array.from(pickedItemIds),
          folderIds: Array.from(pickedFolderIds),
        });
        await refreshState();
        retroSfx.success();
        setSendStatus(
          `Staged ${staged.itemCount} encrypted item(s) (${formatBytes(staged.totalBytes)}) — scan this QR in MV Mobile!`
        );
        setTab('sync');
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
            <QrCode size={24} className={sessionInfo ? 'mv-pulse-dot' : ''} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="mv-font-display text-xl font-bold text-white m-0">
                MV Drop — 1-Scan QR Auto-Sync
              </h1>
              <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                ECDH P-256 · AES-256-GCM · Bidirectional
              </span>
            </div>
            <p className="text-xs text-[var(--mv-text-muted)] mt-1 max-w-2xl">
              QuickShare-style 4-layer zero-knowledge sync: tries{' '}
              <strong className="text-emerald-300">Wi-Fi / USB LAN</strong> first, automatically
              bridges through{' '}
              <strong className="text-emerald-200">Encrypted Blind Relay (HTTPS 443)</strong> if
              blocked by Kaspersky/Firewalls/4G, or falls back to{' '}
              <strong className="text-sky-300">Native Bluetooth RFCOMM</strong> &amp; air-gapped{' '}
              <strong className="text-white">.mvdrop</strong> files.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex rounded-xl border border-[var(--mv-border)] bg-black/40 p-1">
            <button
              onClick={() => setTab('sync')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                tab === 'sync' ? 'bg-white/10 text-white' : 'text-[var(--mv-text-muted)] hover:text-white'
              }`}
            >
              QR Auto-Sync {incoming.length > 0 ? `(${incoming.length})` : ''}
            </button>
            <button
              onClick={() => setTab('send')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                tab === 'send' ? 'bg-white/10 text-white' : 'text-[var(--mv-text-muted)] hover:text-white'
              }`}
            >
              Selective Send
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

      {/* TAB 1: 1-SCAN QR BIDIRECTIONAL AUTO-SYNC */}
      {tab === 'sync' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* LEFT: QR CODE & AUTO-SYNC BRIDGE */}
          <div className="lg:col-span-7 relative mv-glass mv-matrix-rim p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Smartphone size={16} className="text-[var(--mv-primary)]" />
                Live QR Auto-Sync Bridge
              </div>
              {sessionInfo ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    className="mv-btn py-1.5 px-3 text-xs"
                    onClick={handleUsbBridge}
                    disabled={busy}
                    title="Forward sync port over USB cable via ADB so plugged-in Android syncs at 100+ MB/s with zero Wi-Fi"
                  >
                    <Usb size={13} className="text-amber-400" />{' '}
                    {sessionInfo.usbBridgeActive ? 'USB Active' : 'USB Bridge'}
                  </button>
                  <button
                    className="mv-btn py-1.5 px-3 text-xs"
                    onClick={handleAllowFirewall}
                    disabled={busy}
                    title="Allow MV Drop app & TCP port through Windows Defender Firewall"
                  >
                    <Shield size={13} className="text-sky-400" /> Allow Firewall
                  </button>
                  <button
                    className="mv-btn py-1.5 px-3 text-xs"
                    onClick={handleStartSession}
                    disabled={busy}
                    title="Generate fresh QR + ECDH key"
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
                  <QrCode size={14} /> Start QR Auto-Sync
                </button>
              )}
            </div>

            {!sessionInfo ? (
              <div className="py-12 px-6 rounded-2xl border border-dashed border-[var(--mv-border)] bg-black/25 flex flex-col items-center text-center gap-3">
                <div className="w-16 h-16 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-[var(--mv-primary)]">
                  <QrCode size={28} />
                </div>
                <div className="mv-font-display text-base font-bold text-white">
                  Instant 1-Scan Phone Sync
                </div>
                <p className="text-xs text-[var(--mv-text-muted)] max-w-md">
                  Click <strong>Start QR Auto-Sync</strong>, then open <strong>MV Mobile → MV Drop → Scan PC QR</strong>.
                  Your phone will automatically discover your Wi-Fi IP, authenticate via ECDH P-256,
                  and sync both devices in one tap.
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-2 text-[11px] text-[var(--mv-text-muted)]">
                  <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 inline-flex items-center gap-1.5">
                    <Globe size={12} className="text-emerald-400" /> Zero-Knowledge Blind Relay (Bypass Firewalls &amp; 4G)
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-white/5 border border-white/10 inline-flex items-center gap-1.5">
                    <Wifi size={12} className="text-emerald-400" /> Wi-Fi / Hotspot LAN
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-sky-500/10 border border-sky-400/30 text-sky-200 inline-flex items-center gap-1.5">
                    <Bluetooth size={12} className="text-sky-400" /> Native Bluetooth RFCOMM
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-white/5 border border-white/10 inline-flex items-center gap-1.5">
                    <Usb size={12} className="text-amber-400" /> USB Direct Cable
                  </span>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
                {/* QR Code Card */}
                <div className="md:col-span-5 flex flex-col items-center justify-center p-4 rounded-2xl bg-[#07110d] border border-[var(--mv-primary)]/45 shadow-[0_0_30px_rgba(16,232,122,0.12)]">
                  <img
                    src={sessionInfo.qrSvgDataUrl}
                    alt="MV Drop QR"
                    className="w-48 h-48 rounded-xl"
                  />
                  <div className="text-[11px] font-mono text-white mt-2.5 text-center">
                    {sessionInfo.hostIp}:{sessionInfo.port}
                  </div>
                  <div className="text-[10px] text-emerald-400 mt-0.5 text-center">
                    {sessionInfo.includeCodeInQr
                      ? '1-Scan Auto-Sync QR (Code embedded)'
                      : '2-Factor QR (Manual Private Code required)'}
                  </div>
                </div>

                {/* Private Code + Adapter Selector + Last Sync */}
                <div className="md:col-span-7 space-y-3.5">
                  <div className="p-4 rounded-2xl bg-black/45 border border-[var(--mv-primary)]/45 space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-[var(--mv-text-muted)]">
                      <span className="uppercase tracking-wider font-semibold">
                        Private Pairing Code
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
                    <label className="flex items-center justify-between gap-2 pt-1 text-[11px] text-[var(--mv-text-muted)] cursor-pointer">
                      <span>Embed code in QR for instant 1-scan sync</span>
                      <button
                        type="button"
                        className="mv-switch"
                        data-checked={sessionInfo.includeCodeInQr}
                        onClick={handleToggleCodeInQr}
                      >
                        <span className="mv-switch-thumb" />
                      </button>
                    </label>
                    <label className="flex items-center justify-between gap-2 pt-1 text-[11px] text-[var(--mv-text-muted)] cursor-pointer border-t border-white/10">
                      <span>Zero-Knowledge Blind Relay (works through Kaspersky / 4G)</span>
                      <button
                        type="button"
                        className="mv-switch"
                        data-checked={sessionInfo.relayEnabled}
                        onClick={handleToggleRelay}
                      >
                        <span className="mv-switch-thumb" />
                      </button>
                    </label>
                  </div>

                  {/* Active Transports Strip (Encrypted Blind Relay + Wi-Fi/USB + Bluetooth) */}
                  <div className="space-y-2 text-[11px]">
                    <div
                      className={`px-3 py-2 rounded-xl border flex items-center gap-2 ${
                        sessionInfo.relayEnabled && sessionInfo.relayActive && !sessionInfo.relayError
                          ? 'bg-emerald-500/14 border-emerald-400/50 text-emerald-100'
                          : sessionInfo.relayEnabled
                            ? 'bg-amber-500/12 border-amber-400/40 text-amber-200'
                            : 'bg-black/35 border-white/10 text-[var(--mv-text-muted)]'
                      }`}
                    >
                      <Globe
                        size={14}
                        className={
                          sessionInfo.relayEnabled && sessionInfo.relayActive && !sessionInfo.relayError
                            ? 'text-emerald-400 shrink-0'
                            : sessionInfo.relayEnabled
                              ? 'text-amber-400 shrink-0'
                              : 'opacity-60 shrink-0'
                        }
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-white truncate">
                          {sessionInfo.relayEnabled
                            ? sessionInfo.relayError
                              ? 'Encrypted Blind Relay: Reconnecting...'
                              : 'Encrypted Blind Relay: READY (Firewall & 4G Safe)'
                            : 'Encrypted Blind Relay: Off (Local Only)'}
                        </div>
                        <div className="font-mono text-[10px] opacity-85 truncate">
                          {sessionInfo.relayEnabled
                            ? sessionInfo.relayError
                              ? sessionInfo.relayError
                              : `HTTPS 443 Zero-Storage Pipe (${sessionInfo.relayUrl.replace(/^https?:\/\//, '')}) · E2EE Only`
                            : 'Toggle ON above to sync through Kaspersky Firewall or different networks'}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div
                        className={`px-3 py-2 rounded-xl border flex items-center gap-2 ${
                          sessionInfo.btActive
                            ? 'bg-sky-500/12 border-sky-400/40 text-sky-200'
                            : 'bg-black/35 border-white/10 text-[var(--mv-text-muted)]'
                        }`}
                      >
                        <Bluetooth size={14} className={sessionInfo.btActive ? 'text-sky-400 shrink-0' : 'opacity-60 shrink-0'} />
                        <div className="min-w-0">
                          <div className="font-semibold text-white truncate">
                            {sessionInfo.btActive ? 'Bluetooth RFCOMM: ON' : 'Bluetooth: Off'}
                          </div>
                          <div className="font-mono text-[10px] opacity-80 truncate">
                            {sessionInfo.btActive
                              ? `${sessionInfo.btMac || 'Active'} · Ch ${sessionInfo.btChannel}`
                              : sessionInfo.btError || 'Turn on Windows Bluetooth'}
                          </div>
                        </div>
                      </div>

                      <div className="px-3 py-2 rounded-xl border bg-emerald-500/10 border-emerald-400/35 text-emerald-200 flex items-center gap-2">
                        <Wifi size={14} className="text-emerald-400 shrink-0" />
                        <div className="min-w-0">
                          <div className="font-semibold text-white truncate">
                            Wi-Fi + Discovery + {sessionInfo.usbBridgeActive ? 'USB ON' : 'USB Ready'}
                          </div>
                          <div className="font-mono text-[10px] opacity-80 truncate">
                            {sessionInfo.hostIp}:{sessionInfo.port} · LAN Radar :45822
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Smart IP Selector (if PC has multiple adapters) */}
                  {sessionInfo.allLocalIps.length > 1 && (
                    <div className="flex items-center justify-between gap-2 text-xs px-3 py-2 rounded-xl bg-black/35 border border-white/10">
                      <span className="text-[var(--mv-text-muted)]">Active Wi-Fi IP:</span>
                      <select
                        className="mv-input py-1 px-2 text-xs font-mono"
                        value={sessionInfo.hostIp}
                        onChange={(e) => handleSelectIp(e.target.value)}
                      >
                        {sessionInfo.allLocalIps.map((ip, i) => (
                          <option key={ip} value={ip}>
                            {ip} {i === 0 ? '(Recommended Wi-Fi)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {sessionInfo.lastSyncSummary ? (
                    <div className="p-3.5 rounded-xl bg-emerald-500/12 border border-emerald-400/40 space-y-1">
                      <div className="flex items-center justify-between text-xs font-semibold text-emerald-200">
                        <span className="flex items-center gap-1.5">
                          <CheckCircle2 size={14} className="text-emerald-400" />
                          Synced with {sessionInfo.lastSyncSummary.peerName}
                        </span>
                        <span className="font-mono text-[11px]">
                          Safety {sessionInfo.lastSyncSummary.safetyCode}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--mv-text-muted)]">
                        Received <strong>{sessionInfo.lastSyncSummary.receivedItems}</strong> new
                        from phone · Sent <strong>{sessionInfo.lastSyncSummary.sentItems}</strong>{' '}
                        to phone
                      </div>
                    </div>
                  ) : sessionInfo.pairedPeer ? (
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
                    <div className="text-[11px] text-[var(--mv-text-muted)] flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-[var(--mv-primary)] mv-pulse-dot" />
                        {sessionInfo.relayEnabled
                          ? 'Ready on Local Wi-Fi + Encrypted Blind Relay'
                          : `Ready on Wi-Fi (${sessionInfo.hostIp}:${sessionInfo.port})`}
                      </span>
                      <span className="opacity-75">Scan QR from MV Mobile</span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* RIGHT: INCOMING SELECTIVE DROPS + CONNECTION GUIDE */}
          <div className="lg:col-span-5 mv-glass p-6 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-white">Incoming Selective Drops</div>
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
              <div className="flex-1 flex flex-col justify-between gap-3 py-2 text-xs text-[var(--mv-text-muted)]">
                <div className="p-3.5 rounded-xl bg-black/35 border border-white/10 space-y-2">
                  <div className="font-semibold text-white flex items-center gap-1.5">
                    <Radio size={14} className="text-[var(--mv-primary)]" /> 4-Layer Zero-Knowledge Sync Waterfall
                  </div>
                  <ol className="list-decimal pl-4 space-y-1 text-[11px] leading-relaxed">
                    <li>
                      <strong className="text-emerald-300">Wi-Fi / USB LAN (0–1.3s):</strong>{' '}
                      Tries instant direct local connection first with zero internet traffic.
                    </li>
                    <li>
                      <strong className="text-emerald-200">Encrypted Blind Relay (Automatic):</strong>{' '}
                      If Kaspersky, Windows Firewall, mesh Wi-Fi, or 4G blocks LAN, syncs over HTTPS 443 with end-to-end AES-256-GCM + ECDH P-256.
                    </li>
                    <li>
                      <strong className="text-sky-300">Bluetooth RFCOMM (Offline):</strong>{' '}
                      Zero-internet direct Bluetooth fallback for paired Android phones.
                    </li>
                    <li>
                      <strong className="text-white">Air-Gapped .mvdrop File:</strong>{' '}
                      Export below &amp; share via Windows Quick Share or USB drive.
                    </li>
                  </ol>
                </div>

                {/* Air-Gapped Encrypted .mvdrop File Transfer */}
                <div className="p-3.5 rounded-xl bg-black/40 border border-[var(--mv-border)] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white text-xs flex items-center gap-1.5">
                      <Lock size={13} className="text-[var(--mv-primary)]" /> Offline .mvdrop Encrypted File
                    </span>
                    <span className="text-[10px] font-mono text-[var(--mv-primary)]">PBKDF2 + AES-256-GCM</span>
                  </div>
                  <input
                    className="mv-input w-full font-mono uppercase tracking-widest text-xs"
                    placeholder={sessionInfo?.pairingCode ? `Code (default ${sessionInfo.pairingCode})` : 'Private Transfer Code (e.g. ABCD-1234)'}
                    value={dropFileCode}
                    onChange={(e) => setDropFileCode(e.target.value.toUpperCase())}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      className="mv-btn py-1.5 text-xs justify-center"
                      disabled={busy}
                      onClick={handleExportMvDropFile}
                    >
                      <Upload size={13} className="text-emerald-400" /> Export .mvdrop
                    </button>
                    <button
                      type="button"
                      className="mv-btn py-1.5 text-xs justify-center"
                      disabled={busy}
                      onClick={handleImportMvDropFile}
                    >
                      <Download size={13} className="text-sky-400" /> Import .mvdrop
                    </button>
                  </div>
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

      {/* TAB 2: SELECTIVE SEND */}
      {tab === 'send' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 mv-glass p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-white">
                  Choose Items or Folders to Beam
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

          <div className="lg:col-span-5 relative mv-glass mv-matrix-rim p-5 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              <div className="text-sm font-semibold text-white">Delivery Mode</div>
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
                  <div className="font-semibold text-white">Stage for QR</div>
                  <div className="text-[11px] opacity-75 mt-0.5">
                    Phone scans QR to pull selected items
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
                    Beam straight to Phone Radar IP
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
                        placeholder="192.168.4.45"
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
                    <span className="text-[var(--mv-text-muted)]">Phone Private Pairing Code</span>
                    <input
                      className="mv-input w-full font-mono uppercase tracking-widest"
                      placeholder="XXXX-XXXX"
                      value={peerCode}
                      onChange={(e) => setPeerCode(e.target.value)}
                    />
                  </label>
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-black/35 border border-white/10 text-xs text-[var(--mv-text-muted)] leading-relaxed flex items-start gap-2.5">
                  <Bluetooth size={15} className="text-sky-400 shrink-0 mt-0.5" />
                  <span>
                    Need full two-way sync instead? Just switch to <strong>QR Auto-Sync</strong> and
                    scan the QR code from MV Mobile — both devices stay completely in sync!
                  </span>
                </div>
              )}
            </div>

            <button
              className="mv-btn mv-btn-primary w-full py-2.5 text-xs"
              disabled={busy || (pickedItemIds.size === 0 && pickedFolderIds.size === 0)}
              onClick={handleExecuteSend}
            >
              <Send size={14} />
              {sendMode === 'stage' ? 'Stage Selected for Phone QR' : 'Beam Directly to Phone'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
