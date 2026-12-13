import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  Bluetooth,
  BluetoothOff,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Flame,
  Image as ImageIcon,
  Laptop,
  Lock,
  MessageSquare,
  Mic,
  Package,
  Paperclip,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Square,
  Timer,
  UserPlus,
  Wifi,
  X,
} from 'lucide-react';
import type { MvChatState } from '../../shared/ipc';
import type { VaultItem, VaultManifest } from '../../shared/types';
import { retroSfx } from '../audio/retroSfx';

interface SecretChatWorkspaceProps {
  items: VaultItem[];
  onManifestUpdated: (manifest: VaultManifest) => void;
  onToast: (msg: string) => void;
}

const AVATAR_PALETTE = ['#10e87a', '#22d3ee', '#38bdf8', '#a855f7', '#f59e0b', '#f43f5e'];

const TTL_OPTIONS = [
  { label: 'Keep in RAM', sec: 0 },
  { label: '15s', sec: 15 },
  { label: '1m', sec: 60 },
  { label: '5m', sec: 300 },
  { label: '1h', sec: 3600 },
];

/** Deterministic 4x4 Telegram-style cryptographic identicon from identiconHex */
const SafetyIdenticon: React.FC<{ hex: string; size?: number }> = ({ hex, size = 24 }) => {
  const cells = useMemo(() => {
    const clean = (hex || '0000000000000000').padEnd(16, '0');
    const out: string[] = [];
    const palette = ['#0b1612', '#0f3d28', '#10e87a', '#22d3ee'];
    for (let i = 0; i < 16; i++) {
      const nib = parseInt(clean[i] || '0', 16) || 0;
      out.push(palette[nib % 4]);
    }
    return out;
  }, [hex]);

  return (
    <div
      style={{ width: size, height: size }}
      className="grid grid-cols-4 grid-rows-4 rounded overflow-hidden border border-[var(--mv-primary)]/40 shrink-0"
      title={`Cryptographic Identicon (${hex})`}
    >
      {cells.map((bg, idx) => (
        <span key={idx} style={{ backgroundColor: bg }} />
      ))}
    </div>
  );
};

function formatCountdown(expiresAtMs: number | null | undefined, nowMs: number): string | null {
  if (!expiresAtMs) return null;
  const rem = Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000));
  if (rem >= 60) return `${Math.floor(rem / 60)}m ${rem % 60}s`;
  return `${rem}s`;
}

export const SecretChatWorkspace: React.FC<SecretChatWorkspaceProps> = ({
  items,
  onManifestUpdated,
  onToast,
}) => {
  const [state, setState] = useState<MvChatState | null>(null);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState('');
  const [sending, setSending] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Profile editor state
  const [editingProfile, setEditingProfile] = useState(false);
  const [pName, setPName] = useState('');
  const [pHandle, setPHandle] = useState('');
  const [pBio, setPBio] = useState('');
  const [pColor, setPColor] = useState('#10e87a');

  // QR & Manual IP connect fallback
  const [showQrBox, setShowQrBox] = useState(false);
  const [showManualIp, setShowManualIp] = useState(false);
  const [manualAddr, setManualAddr] = useState('');

  // Vault QuickShare drawer inside chat
  const [showSharePicker, setShowSharePicker] = useState(false);
  const [shareQuery, setShareQuery] = useState('');
  const [selectedShareIds, setSelectedShareIds] = useState<string[]>([]);

  // Chat 2.0: Encrypted Voice Note recorder + View-Once Photo modal
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [viewOnceNextPhoto, setViewOnceNextPhoto] = useState(true);
  const [revealedPhotoUrl, setRevealedPhotoUrl] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceStartRef = useRef<number>(0);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const lastNoticeIdRef = useRef<number>(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let mounted = true;
    const unsub = window.mvApi.onMvChatUpdate((next) => {
      if (!mounted) return;
      setState(next);
      if (next.lastNotice && next.lastNotice.id > lastNoticeIdRef.current) {
        lastNoticeIdRef.current = next.lastNotice.id;
        onToast(next.lastNotice.text);
      }
    });
    window.mvApi
      .mvChatStart()
      .then((initial) => {
        if (!mounted) return;
        setState(initial);
        if (initial.lastNotice) lastNoticeIdRef.current = initial.lastNotice.id;
        if (initial.profile) {
          setPName(initial.profile.displayName);
          setPHandle(initial.profile.handle);
          setPBio(initial.profile.bio || '');
          setPColor(initial.profile.avatarColor || '#10e87a');
        }
      })
      .catch((err) => {
        if (mounted) onToast(err instanceof Error ? err.message : 'Could not start Secret Chat');
      });

    const tick = setInterval(() => setNowMs(Date.now()), 1000);

    return () => {
      mounted = false;
      clearInterval(tick);
      unsub();
      // Pause radar broadcast on tab leave; keeps any active chat alive, shuts down completely if idle!
      void window.mvApi.mvChatSetRadarVisible(false);
    };
  }, [onToast]);

  const activeSessions = useMemo(
    () => (state?.sessions || []).filter((s) => s.status === 'active' || s.status === 'pending-outgoing'),
    [state]
  );
  const incomingRequests = useMemo(
    () => (state?.sessions || []).filter((s) => s.status === 'pending-incoming'),
    [state]
  );

  const selectedSession = useMemo(
    () => (state?.sessions || []).find((s) => s.chatId === selectedChatId) || activeSessions[0] || null,
    [state, selectedChatId, activeSessions]
  );

  useEffect(() => {
    if (selectedSession && selectedSession.chatId !== selectedChatId) {
      setSelectedChatId(selectedSession.chatId);
    }
  }, [selectedSession, selectedChatId]);

  useEffect(() => {
    if (selectedSession && selectedSession.unreadCount > 0) {
      void window.mvApi.mvChatMarkRead(selectedSession.chatId);
    }
  }, [selectedSession]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [selectedSession?.messages.length]);

  const shareableItems = useMemo(() => {
    const q = shareQuery.trim().toLowerCase();
    return items
      .filter((i) => !i.deletedAt)
      .filter((i) => !q || i.title.toLowerCase().includes(q) || i.kind.includes(q))
      .slice(0, 60);
  }, [items, shareQuery]);

  const handleToggleRadar = async () => {
    try {
      if (state?.active) {
        await window.mvApi.mvChatStop();
        const s = await window.mvApi.mvChatGetState();
        setState(s);
        setSelectedChatId(null);
        retroSfx.click();
        onToast('Secret Chat offline — keys wiped & 0 background usage');
      } else {
        const s = await window.mvApi.mvChatStart();
        setState(s);
        retroSfx.success();
        onToast('Local radar online');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Radar toggle failed');
    }
  };

  const handleCopyAddress = async () => {
    if (!state?.active) return;
    const addr = state.btMac || `${state.localIp}:${state.port}`;
    try {
      await navigator.clipboard.writeText(addr);
      retroSfx.click();
      onToast(`Copied ${addr}`);
    } catch {
      onToast(addr);
    }
  };

  const handleScanBluetooth = async (deepInquiry: boolean) => {
    setBusyAction('bt-scan');
    try {
      const res = await window.mvApi.mvChatScanBluetooth(deepInquiry);
      retroSfx.success();
      if (res.foundPeers > 0) {
        onToast(`Found ${res.foundPeers} MV Secret Chat peer(s) over Bluetooth`);
      } else {
        onToast(
          `Scanned ${res.devices.length} Bluetooth device(s) — tap any phone/PC below to connect`
        );
      }
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Bluetooth scan failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleProbeBtDevice = async (mac: string, name: string) => {
    setBusyAction(`bt-${mac}`);
    try {
      const peer = await window.mvApi.mvChatProbeBluetoothMac(mac);
      retroSfx.success();
      onToast(`Connected to ${peer.displayName} over Bluetooth`);
      const sess = await window.mvApi.mvChatStartWithPeer(peer.profileId);
      setSelectedChatId(sess.chatId);
    } catch (err) {
      retroSfx.error();
      onToast(
        err instanceof Error
          ? `${name}: ${err.message}`
          : `Open Secret Chat on ${name} and try again`
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const updated = await window.mvApi.mvChatUpdateProfile({
        displayName: pName,
        handle: pHandle,
        bio: pBio,
        avatarColor: pColor,
      });
      setPName(updated.displayName);
      setPHandle(updated.handle);
      setPBio(updated.bio || '');
      setPColor(updated.avatarColor);
      setEditingProfile(false);
      retroSfx.success();
      onToast('Operator profile updated');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update profile');
    }
  };

  const handleManualConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = manualAddr.trim();
    if (!raw) return;
    setBusyAction('manual');
    try {
      const peer = await window.mvApi.mvChatDiscoverIp({ ip: raw });
      setManualAddr('');
      setShowManualIp(false);
      retroSfx.success();
      onToast(`Found ${peer.displayName} (${peer.handle})`);
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Could not reach peer');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartWithPeer = async (peerId: string) => {
    setBusyAction(`peer-${peerId}`);
    try {
      const sess = await window.mvApi.mvChatStartWithPeer(peerId);
      setSelectedChatId(sess.chatId);
      retroSfx.success();
      onToast(
        sess.status === 'active'
          ? `Opened Secret Chat with ${sess.peer.displayName}`
          : `Sent encrypted invite to ${sess.peer.displayName}`
      );
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Could not start Secret Chat');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAccept = async (chatId: string) => {
    setBusyAction(`acc-${chatId}`);
    try {
      const sess = await window.mvApi.mvChatAccept(chatId);
      setSelectedChatId(sess.chatId);
      retroSfx.success();
      onToast(`Secret Chat verified (${sess.safetyCode})`);
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Accept failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDecline = async (chatId: string) => {
    await window.mvApi.mvChatDecline(chatId);
    retroSfx.click();
  };

  const handleSendText = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedSession || selectedSession.status !== 'active' || !draftText.trim() || sending) return;
    const textToSend = draftText.trim();
    setSending(true);
    try {
      await window.mvApi.mvChatSendText({
        chatId: selectedSession.chatId,
        text: textToSend,
      });
      setDraftText('');
      retroSfx.click();
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Message failed');
    } finally {
      setSending(false);
    }
  };

  const handleSendVaultShare = async () => {
    if (!selectedSession || selectedShareIds.length === 0 || sending) return;
    setSending(true);
    try {
      await window.mvApi.mvChatSendVaultItems({
        chatId: selectedSession.chatId,
        itemIds: selectedShareIds,
      });
      setSelectedShareIds([]);
      setShowSharePicker(false);
      retroSfx.success();
      onToast('Encrypted vault items delivered');
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Vault share failed');
    } finally {
      setSending(false);
    }
  };

  const handleSaveShared = async (chatId: string, msgId: string) => {
    setBusyAction(`save-${msgId}`);
    try {
      const res = await window.mvApi.mvChatSaveSharedItems({ chatId, msgId });
      onManifestUpdated(res.manifest);
      retroSfx.success();
      onToast(`Saved ${res.savedCount} item${res.savedCount === 1 ? '' : 's'} into your encrypted vault`);
    } catch (err) {
      retroSfx.error();
      onToast(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleBurn = async (chatId: string) => {
    await window.mvApi.mvChatBurn(chatId);
    if (selectedChatId === chatId) setSelectedChatId(null);
    retroSfx.click();
    onToast('Secret Chat burned & keys wiped from RAM');
  };

  useEffect(() => {
    if (!recordingVoice) return;
    const t = setInterval(() => {
      setRecordingSec(Math.max(1, Math.round((Date.now() - voiceStartRef.current) / 1000)));
    }, 500);
    return () => clearInterval(t);
  }, [recordingVoice]);

  const handleToggleVoiceRecord = async () => {
    if (!selectedSession || selectedSession.status !== 'active') return;
    if (recordingVoice && mediaRecorderRef.current) {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
      setRecordingVoice(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const rec = new MediaRecorder(stream, { mimeType });
      voiceChunksRef.current = [];
      voiceStartRef.current = Date.now();
      setRecordingSec(1);
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) voiceChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const durationSec = Math.max(1, Math.round((Date.now() - voiceStartRef.current) / 1000));
        const blob = new Blob(voiceChunksRef.current, { type: mimeType });
        voiceChunksRef.current = [];
        if (blob.size < 200) return;
        const reader = new FileReader();
        reader.onloadend = async () => {
          const dataUrl = String(reader.result || '');
          const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
          if (!b64) return;
          setSending(true);
          try {
            await window.mvApi.mvChatSendVoiceNote({
              chatId: selectedSession.chatId,
              audioBase64: b64,
              mimeType: mimeType.split(';')[0] || 'audio/webm',
              durationSec,
            });
            retroSfx.success();
          } catch (err) {
            retroSfx.error();
            onToast(err instanceof Error ? err.message : 'Voice note send failed');
          } finally {
            setSending(false);
          }
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = rec;
      rec.start();
      setRecordingVoice(true);
      retroSfx.click();
    } catch {
      onToast('Microphone permission required to send encrypted voice notes');
    }
  };

  const handlePhotoPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedSession || selectedSession.status !== 'active') return;
    if (file.size > 14 * 1024 * 1024) {
      onToast('Photo must be under 14 MB for Bluetooth transfer');
      return;
    }
    const reader = new FileReader();
    reader.onloadend = async () => {
      const dataUrl = String(reader.result || '');
      const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      if (!b64) return;
      setSending(true);
      try {
        await window.mvApi.mvChatSendPhoto({
          chatId: selectedSession.chatId,
          photoBase64: b64,
          mimeType: file.type || 'image/jpeg',
          caption: file.name,
          viewOnce: viewOnceNextPhoto,
        });
        retroSfx.success();
        onToast(viewOnceNextPhoto ? 'View-Once encrypted photo sent' : 'Encrypted photo sent');
      } catch (err) {
        retroSfx.error();
        onToast(err instanceof Error ? err.message : 'Photo send failed');
      } finally {
        setSending(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRevealViewOnce = async (chatId: string, msgId: string) => {
    const res = await window.mvApi.mvChatRevealViewOncePhoto({ chatId, msgId });
    if (res?.dataUrl) {
      setRevealedPhotoUrl(res.dataUrl);
      retroSfx.click();
    } else {
      onToast('Photo already viewed & destroyed from RAM');
    }
  };

  const handleToggleVerifyContact = async () => {
    if (!selectedSession || selectedSession.status !== 'active') return;
    await window.mvApi.mvChatSetVerifiedContact({
      peerId: selectedSession.peer.profileId,
      displayName: selectedSession.peer.displayName,
      safetyCode: selectedSession.safetyCode,
      verified: !selectedSession.verifiedContact,
    });
    retroSfx.success();
  };

  const profile = state?.profile;

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* LEFT PANE: PROFILE + RADAR + NEARBY PEOPLE + CHATS */}
      <div className="w-80 shrink-0 border-r border-[var(--mv-border)] bg-[color-mix(in_srgb,var(--mv-bg-panel)_72%,transparent)] flex flex-col overflow-hidden">
        {/* Operator Profile Header */}
        <div className="p-3.5 border-b border-[var(--mv-border)] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center font-bold text-sm text-black shrink-0"
                style={{ backgroundColor: profile?.avatarColor || '#10e87a' }}
              >
                {(profile?.displayName || 'O').slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-white truncate">
                  {profile?.displayName || 'Operator'}
                </div>
                <div className="text-[11px] font-mono text-[var(--mv-primary)] truncate">
                  {profile?.handle || '@operator'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => setShowQrBox((v) => !v)}
                className={`p-1.5 rounded-lg transition-colors ${
                  showQrBox
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-[var(--mv-text-muted)] hover:text-white hover:bg-white/10'
                }`}
                title="Show Quick Connect QR for Phone"
              >
                <QrCode size={14} />
              </button>
              <button
                onClick={() => setEditingProfile((v) => !v)}
                className="p-1.5 rounded-lg text-[var(--mv-text-muted)] hover:text-white hover:bg-white/10 transition-colors"
                title="Edit Operator Profile"
              >
                <Edit3 size={14} />
              </button>
              <button
                onClick={handleToggleRadar}
                className={`p-1.5 rounded-lg border transition-colors ${
                  state?.active
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-white/5 border-white/10 text-[var(--mv-text-muted)] hover:text-white'
                }`}
                title={state?.active ? 'Go Offline & wipe chat keys' : 'Turn Bluetooth Radar ON'}
              >
                {state?.active ? <Bluetooth size={14} /> : <BluetoothOff size={14} />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono text-[var(--mv-text-muted)] bg-black/35 px-2.5 py-1.5 rounded-lg border border-white/5">
            <span className="flex items-center gap-1.5">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  state?.btActive
                    ? 'bg-cyan-400 animate-pulse'
                    : state?.active
                      ? 'bg-emerald-400 animate-pulse'
                      : 'bg-zinc-500'
                }`}
              />
              {state?.btActive
                ? 'Bluetooth ON'
                : state?.active
                  ? 'Wi-Fi Fallback'
                  : 'Offline'}
            </span>
            <button
              type="button"
              onClick={handleCopyAddress}
              disabled={!state?.active}
              className="tabular-nums text-white/85 hover:text-[var(--mv-primary)] inline-flex items-center gap-1 transition-colors"
              title="Click to copy your Bluetooth MAC / local address"
            >
              <span>
                {state?.btMac
                  ? state.btMac
                  : state?.active && state.port
                    ? `${state.localIp}:${state.port}`
                    : 'Paused'}
              </span>
              {state?.active && <Copy size={11} />}
            </button>
          </div>

          {state?.btError && (
            <div className="text-[10.5px] text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-1.5 leading-snug">
              {state.btError}
            </div>
          )}

          {/* Primary 1-Click Bluetooth Scan Button */}
          <button
            type="button"
            disabled={!state?.active || state.btScanning || busyAction === 'bt-scan'}
            onClick={() => handleScanBluetooth(true)}
            className="w-full mv-btn mv-btn-primary py-1.5 text-xs justify-center"
          >
            <RefreshCw size={13} className={state?.btScanning ? 'animate-spin' : ''} />
            {state?.btScanning ? 'Scanning Bluetooth Nearby...' : 'Search Nearby via Bluetooth'}
          </button>

          {showQrBox && state?.active && state.qrDataUrl && (
            <div className="p-3 rounded-xl bg-black/50 border border-[var(--mv-primary)]/30 flex flex-col items-center gap-2 text-center">
              <img
                src={state.qrDataUrl}
                alt="Secret Chat QR"
                className="w-36 h-36 rounded-lg border border-white/10"
              />
              <div className="text-[11px] text-[var(--mv-text-muted)] leading-snug">
                Scan from <span className="text-white">MV Mobile</span> (top-bar QR scanner) to connect instantly even if your router blocks broadcasts.
              </div>
            </div>
          )}

          {editingProfile && (
            <form onSubmit={handleSaveProfile} className="space-y-2 pt-2 border-t border-white/10">
              <input
                value={pName}
                onChange={(e) => setPName(e.target.value)}
                placeholder="Display Name"
                className="mv-input text-xs py-1.5"
                maxLength={28}
              />
              <input
                value={pHandle}
                onChange={(e) => setPHandle(e.target.value)}
                placeholder="@handle"
                className="mv-input text-xs py-1.5 font-mono"
                maxLength={20}
              />
              <input
                value={pBio}
                onChange={(e) => setPBio(e.target.value)}
                placeholder="Short local status (optional)"
                className="mv-input text-xs py-1.5"
                maxLength={60}
              />
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  {AVATAR_PALETTE.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setPColor(c)}
                      style={{ backgroundColor: c }}
                      className={`w-4 h-4 rounded-full transition-transform ${
                        pColor === c ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setEditingProfile(false)}
                    className="mv-btn mv-btn-ghost py-1 px-2 text-[11px]"
                  >
                    Cancel
                  </button>
                  <button type="submit" className="mv-btn mv-btn-primary py-1 px-2.5 text-[11px]">
                    Save
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>

        {/* Scrollable Directory */}
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {incomingRequests.length > 0 && (
            <div className="space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400 px-1">
                Incoming Secret Chat ({incomingRequests.length})
              </div>
              {incomingRequests.map((req) => (
                <div
                  key={req.chatId}
                  className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/35 space-y-2"
                >
                  <div className="flex items-center gap-2">
                    <div
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold text-black shrink-0"
                      style={{ backgroundColor: req.peer.avatarColor }}
                    >
                      {req.peer.displayName.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-white truncate">
                        {req.peer.displayName}
                      </div>
                      <div className="text-[11px] font-mono text-emerald-300 truncate">
                        {req.peer.handle} · {req.peer.deviceType === 'android' ? 'Phone' : 'PC'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleAccept(req.chatId)}
                      disabled={busyAction === `acc-${req.chatId}`}
                      className="flex-1 mv-btn mv-btn-primary py-1 text-xs justify-center"
                    >
                      <Check size={13} /> Accept
                    </button>
                    <button
                      onClick={() => handleDecline(req.chatId)}
                      className="mv-btn mv-btn-ghost py-1 px-2.5 text-xs text-rose-300"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeSessions.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)] px-1">
                Secret Chats ({activeSessions.length})
              </div>
              {activeSessions.map((sess) => {
                const selected = selectedSession?.chatId === sess.chatId;
                const last = sess.messages[sess.messages.length - 1];
                return (
                  <button
                    key={sess.chatId}
                    onClick={() => setSelectedChatId(sess.chatId)}
                    className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-center gap-2.5 ${
                      selected
                        ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] border-[var(--mv-primary)]/45'
                        : 'bg-white/[0.02] border-white/5 hover:bg-white/[0.05]'
                    }`}
                  >
                    <div
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold text-black shrink-0"
                      style={{ backgroundColor: sess.peer.avatarColor }}
                    >
                      {sess.peer.displayName.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-white truncate flex items-center gap-1">
                          <span className="truncate">{sess.peer.displayName}</span>
                          {sess.verifiedContact && (
                            <BadgeCheck size={12} className="text-emerald-400 shrink-0" />
                          )}
                        </span>
                        <span className="text-[10px] font-mono text-emerald-300 tabular-nums shrink-0">
                          {sess.status === 'active' ? sess.safetyCode : 'Waiting...'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--mv-text-muted)] truncate">
                        {sess.peerTyping
                          ? 'Typing...'
                          : last
                            ? last.kind === 'vault-share'
                              ? `[Vault Share] ${last.vaultShareMeta?.itemCount || 1} item(s)`
                              : last.kind === 'voice'
                                ? `[Voice Note] ${last.voiceMeta?.durationSec || 1}s`
                                : last.kind === 'photo'
                                  ? last.photoMeta?.viewOnce
                                    ? '[View-Once Photo]'
                                    : '[Encrypted Photo]'
                                  : last.text
                            : sess.status === 'pending-outgoing'
                              ? 'Waiting for peer to accept...'
                              : 'End-to-end encrypted'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Nearby MV Secret Chat People */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)]">
                Nearby MV People ({state?.nearbyPeers.length || 0})
              </span>
              <button
                onClick={() => setShowManualIp((v) => !v)}
                className="text-[11px] text-[var(--mv-primary)] hover:underline flex items-center gap-1"
              >
                <Plus size={11} /> MAC / IP
              </button>
            </div>

            {showManualIp && (
              <form onSubmit={handleManualConnect} className="p-2 rounded-xl bg-black/40 border border-white/10 space-y-1.5">
                <input
                  value={manualAddr}
                  onChange={(e) => setManualAddr(e.target.value)}
                  placeholder="AA:BB:CC:DD:EE:FF or IP:port"
                  className="mv-input text-xs py-1.5 font-mono"
                />
                <button
                  type="submit"
                  disabled={busyAction === 'manual'}
                  className="w-full mv-btn mv-btn-primary py-1 text-xs justify-center"
                >
                  Connect Directly
                </button>
              </form>
            )}

            {(!state?.nearbyPeers || state.nearbyPeers.length === 0) ? (
              <div className="p-3 rounded-xl bg-black/25 border border-white/5 text-center space-y-1.5">
                <Bluetooth size={18} className="mx-auto text-cyan-400/80" />
                <div className="text-xs font-medium text-white/85">Bluetooth Ready (Zero Wi-Fi)</div>
                <div className="text-[11px] text-[var(--mv-text-muted)] leading-relaxed">
                  Open <span className="text-white/85">Secret Chat</span> on a nearby phone or PC, then click <span className="text-white/85">Search Nearby via Bluetooth</span> or pick a device below.
                </div>
              </div>
            ) : (
              state.nearbyPeers.map((peer) => (
                <div
                  key={peer.profileId}
                  className="p-2.5 rounded-xl bg-white/[0.025] border border-white/5 hover:border-[var(--mv-primary)]/35 transition-colors flex items-center gap-2.5"
                >
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold text-black shrink-0"
                    style={{ backgroundColor: peer.avatarColor }}
                  >
                    {peer.displayName.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-white truncate flex items-center gap-1.5">
                      <span className="truncate">{peer.displayName}</span>
                      {peer.deviceType === 'android' ? (
                        <Smartphone size={11} className="text-cyan-300 shrink-0" />
                      ) : (
                        <Laptop size={11} className="text-emerald-300 shrink-0" />
                      )}
                    </div>
                    <div className="text-[10.5px] font-mono text-[var(--mv-text-muted)] truncate flex items-center gap-1">
                      {peer.transport === 'bluetooth' ? (
                        <Bluetooth size={10} className="text-cyan-400 shrink-0" />
                      ) : (
                        <Wifi size={10} className="text-emerald-400 shrink-0" />
                      )}
                      <span className="truncate">{peer.handle}</span>
                    </div>
                  </div>
                  <button
                    onClick={() => handleStartWithPeer(peer.profileId)}
                    disabled={busyAction === `peer-${peer.profileId}`}
                    className="mv-btn mv-btn-primary py-1 px-2.5 text-[11px] shrink-0"
                  >
                    <UserPlus size={12} /> Chat
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Nearby Bluetooth Devices (1-Click Direct Bluetooth Probe) */}
          {state?.btDevices && state.btDevices.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300/80 px-1 flex items-center gap-1">
                <Bluetooth size={11} /> Bluetooth Devices ({state.btDevices.length})
              </div>
              {state.btDevices.map((dev) => (
                <div
                  key={dev.mac}
                  className="p-2 rounded-xl bg-black/25 border border-white/5 hover:border-cyan-400/30 transition-colors flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-white truncate">{dev.name}</div>
                    <div className="text-[10px] font-mono text-[var(--mv-text-muted)] truncate">
                      {dev.mac} {dev.paired ? '· Paired' : '· Nearby'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction === `bt-${dev.mac}`}
                    onClick={() => handleProbeBtDevice(dev.mac, dev.name)}
                    className="mv-btn py-1 px-2 text-[10.5px] shrink-0 border-cyan-500/35 text-cyan-300 hover:bg-cyan-500/15"
                  >
                    {busyAction === `bt-${dev.mac}` ? '...' : 'Connect'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* RIGHT PANE: ENCRYPTED CHAT THREAD */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-black/20">
        {!selectedSession ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center max-w-md mx-auto space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-[var(--mv-primary)]">
              <MessageSquare size={26} />
            </div>
            <div className="space-y-1.5">
              <h2 className="mv-font-display text-lg font-bold text-white">
                Offline Secret Chat
              </h2>
              <p className="text-xs text-[var(--mv-text-muted)] leading-relaxed">
                Telegram-grade end-to-end encrypted local messaging &amp; Vault QuickShare between nearby PCs and phones. Zero servers, per-message forward secrecy, firewall-resilient delivery, and RAM-only ephemeral keys.
              </p>
            </div>
            <div className="grid grid-cols-3 gap-2 w-full pt-2 text-[11px] text-[var(--mv-text-muted)]">
              <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/5">
                <Lock size={14} className="mx-auto mb-1 text-[var(--mv-primary)]" />
                ECDH + Ratchet
              </div>
              <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/5">
                <Package size={14} className="mx-auto mb-1 text-cyan-300" />
                Vault QuickShare
              </div>
              <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/5">
                <Timer size={14} className="mx-auto mb-1 text-amber-300" />
                Self-Destruct
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Thread Security Header */}
            <div className="px-4 py-3 border-b border-[var(--mv-border)] bg-[color-mix(in_srgb,var(--mv-bg-panel)_82%,transparent)] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center text-sm font-bold text-black shrink-0"
                  style={{ backgroundColor: selectedSession.peer.avatarColor }}
                >
                  {selectedSession.peer.displayName.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate flex items-center gap-2">
                    <span>{selectedSession.peer.displayName}</span>
                    {selectedSession.verifiedContact && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/40 text-emerald-300">
                        <BadgeCheck size={11} /> Verified
                      </span>
                    )}
                    <span className="text-[11px] font-mono text-[var(--mv-text-muted)]">
                      {selectedSession.peer.handle}
                    </span>
                  </div>
                  <div className="text-[11px] text-emerald-300/90 flex items-center gap-1.5">
                    {selectedSession.peer.transport === 'bluetooth' ? (
                      <Bluetooth size={12} className="text-cyan-400" />
                    ) : (
                      <ShieldCheck size={12} />
                    )}
                    {selectedSession.peerTyping
                      ? `${selectedSession.peer.displayName} is typing...`
                      : selectedSession.status === 'active'
                        ? `${selectedSession.peer.transport === 'bluetooth' ? 'Bluetooth RFCOMM' : 'Local Wi-Fi'} · ECDH P-256 Ratchet · RAM-Only`
                        : 'Waiting for peer to accept invite...'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {selectedSession.status === 'active' && (
                  <>
                    <button
                      type="button"
                      onClick={handleToggleVerifyContact}
                      className={`flex items-center gap-2 px-2.5 py-1 rounded-lg border transition-colors ${
                        selectedSession.verifiedContact
                          ? 'bg-emerald-500/20 border-emerald-400/55'
                          : 'bg-emerald-500/10 border-emerald-500/30 hover:border-emerald-400/60'
                      }`}
                      title="Compare this 6-digit code with your peer, then click to mark Verified"
                    >
                      <SafetyIdenticon hex={selectedSession.identiconHex} size={20} />
                      <div className="leading-tight text-left">
                        <div className="text-[9px] uppercase tracking-wider text-emerald-300/80 flex items-center gap-1">
                          {selectedSession.verifiedContact ? 'Verified' : 'Verify Code'}
                        </div>
                        <div className="text-xs font-mono font-bold text-white tabular-nums">
                          {selectedSession.safetyCode}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 bg-black/40 border border-white/10 rounded-lg px-2 py-1">
                      <Timer size={13} className="text-amber-300" />
                      <select
                        value={selectedSession.defaultTtlSec}
                        onChange={(e) =>
                          window.mvApi.mvChatSetTtl({
                            chatId: selectedSession.chatId,
                            ttlSec: Number(e.target.value),
                          })
                        }
                        className="bg-transparent text-xs text-white outline-none cursor-pointer"
                        title="Disappearing message timer"
                      >
                        {TTL_OPTIONS.map((opt) => (
                          <option key={opt.sec} value={opt.sec} className="bg-[#08100d] text-white">
                            {opt.sec === 0 ? 'Keep in RAM' : `Auto-burn ${opt.label}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                <button
                  onClick={() => handleBurn(selectedSession.chatId)}
                  className="mv-btn py-1.5 px-2.5 text-xs bg-rose-500/15 border-rose-500/40 text-rose-300 hover:bg-rose-500/25"
                  title={
                    selectedSession.status === 'pending-outgoing'
                      ? 'Cancel outgoing invite'
                      : 'Burn this Secret Chat on both devices & wipe keys from RAM'
                  }
                >
                  <Flame size={13} />
                  {selectedSession.status === 'pending-outgoing' ? 'Cancel' : 'Burn'}
                </button>
              </div>
            </div>

            {/* Messages Timeline */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
              {selectedSession.messages.length === 0 && (
                <div className="text-center py-10 space-y-1.5 text-xs text-[var(--mv-text-muted)]">
                  <Lock size={16} className="mx-auto text-[var(--mv-primary)]/70" />
                  <div>
                    {selectedSession.status === 'active'
                      ? 'Every message uses a fresh one-time key that is zeroed immediately after use.'
                      : 'Invite sent. Chat unlocks automatically once the other device taps Accept.'}
                  </div>
                </div>
              )}

              {selectedSession.messages.map((msg) => {
                const rem = formatCountdown(msg.expiresAtMs, nowMs);
                return (
                  <div
                    key={msg.msgId}
                    className={`flex ${msg.fromMe ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[75%] rounded-2xl px-3.5 py-2.5 border space-y-1.5 ${
                        msg.fromMe
                          ? 'bg-[color-mix(in_srgb,var(--mv-primary)_16%,#07150f)] border-[var(--mv-primary)]/35 text-white'
                          : 'bg-[#0c1411] border-white/10 text-white'
                      }`}
                    >
                      {msg.kind === 'vault-share' && msg.vaultShareMeta ? (
                        <div className="space-y-2">
                          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--mv-primary)]">
                            <Package size={14} />
                            <span>
                              Encrypted Vault Share ({msg.vaultShareMeta.itemCount} item
                              {msg.vaultShareMeta.itemCount === 1 ? '' : 's'})
                            </span>
                          </div>
                          <div className="space-y-1">
                            {msg.vaultShareMeta.titles.map((t, idx) => (
                              <div
                                key={idx}
                                className="text-xs px-2 py-1 rounded bg-black/35 border border-white/5 truncate"
                              >
                                {t}
                              </div>
                            ))}
                          </div>
                          {!msg.fromMe && (
                            <button
                              disabled={Boolean(msg.vaultShareMeta.saved) || busyAction === `save-${msg.msgId}`}
                              onClick={() => handleSaveShared(selectedSession.chatId, msg.msgId)}
                              className={`w-full mv-btn py-1.5 text-xs justify-center ${
                                msg.vaultShareMeta.saved ? 'opacity-60' : 'mv-btn-primary'
                              }`}
                            >
                              <Check size={13} />
                              {msg.vaultShareMeta.saved ? 'Saved to Your Vault' : 'Save to My Vault'}
                            </button>
                          )}
                        </div>
                      ) : msg.kind === 'voice' && msg.voiceMeta ? (
                        <div className="space-y-1.5 min-w-[210px]">
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                            <Mic size={13} />
                            <span>Encrypted Voice Note · {msg.voiceMeta.durationSec}s</span>
                          </div>
                          <audio
                            controls
                            src={msg.voiceMeta.dataUrl}
                            className="h-8 w-56 max-w-full"
                          />
                        </div>
                      ) : msg.kind === 'photo' && msg.photoMeta ? (
                        <div className="space-y-1.5">
                          {msg.photoMeta.viewOnce ? (
                            msg.fromMe ? (
                              <div className="flex items-center gap-2 text-xs text-amber-200 px-2 py-1 rounded-lg bg-amber-500/10 border border-amber-400/30">
                                <EyeOff size={14} />
                                <span>View-Once Encrypted Photo sent</span>
                              </div>
                            ) : msg.photoMeta.consumed ? (
                              <div className="flex items-center gap-2 text-xs text-[var(--mv-text-muted)] italic px-2 py-1">
                                <EyeOff size={14} />
                                <span>View-Once photo opened &amp; destroyed</span>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleRevealViewOnce(selectedSession.chatId, msg.msgId)}
                                className="mv-btn mv-btn-primary py-1.5 px-3 text-xs"
                              >
                                <Eye size={14} /> Open View-Once Photo
                              </button>
                            )
                          ) : msg.photoMeta.dataUrl ? (
                            <img
                              src={msg.photoMeta.dataUrl}
                              alt={msg.photoMeta.caption || 'Encrypted photo'}
                              className="max-h-64 rounded-xl border border-white/10 object-contain"
                            />
                          ) : (
                            <div className="text-xs text-[var(--mv-text-muted)]">Photo unavailable</div>
                          )}
                        </div>
                      ) : (
                        <div className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                          {msg.text}
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-1.5 text-[10px] font-mono text-[var(--mv-text-muted)] tabular-nums">
                        {rem && (
                          <span className="text-amber-300 flex items-center gap-0.5">
                            <Clock size={10} /> {rem}
                          </span>
                        )}
                        <span>
                          {new Date(msg.sentAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        {msg.fromMe && (
                          <span
                            title={
                              msg.deliveryStatus === 'read'
                                ? 'Read'
                                : msg.deliveryStatus === 'delivered'
                                  ? 'Delivered'
                                  : 'Queued'
                            }
                            className={
                              msg.deliveryStatus === 'read'
                                ? 'text-emerald-400'
                                : 'text-[var(--mv-text-muted)]'
                            }
                          >
                            {msg.deliveryStatus === 'sent' ? (
                              <Check size={12} />
                            ) : (
                              <CheckCheck size={12} />
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            {/* Inline Vault QuickShare Picker Drawer */}
            {showSharePicker && selectedSession.status === 'active' && (
              <div className="border-t border-[var(--mv-primary)]/35 bg-[#08120e] p-3 space-y-2.5 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <Package size={14} className="text-[var(--mv-primary)]" />
                    QuickShare Encrypted Vault Items ({selectedShareIds.length} selected)
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="relative">
                      <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-[var(--mv-text-muted)]" />
                      <input
                        value={shareQuery}
                        onChange={(e) => setShareQuery(e.target.value)}
                        placeholder="Filter vault..."
                        className="mv-input text-xs py-1 pl-7 pr-2 w-44"
                      />
                    </div>
                    <button
                      onClick={() => setShowSharePicker(false)}
                      className="p-1 rounded text-[var(--mv-text-muted)] hover:text-white"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
                <div className="max-h-36 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {shareableItems.map((it) => {
                    const checked = selectedShareIds.includes(it.id);
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() =>
                          setSelectedShareIds((prev) =>
                            prev.includes(it.id) ? prev.filter((x) => x !== it.id) : [...prev, it.id]
                          )
                        }
                        className={`text-left px-2.5 py-1.5 rounded-lg border text-xs flex items-center justify-between gap-1.5 transition-colors ${
                          checked
                            ? 'bg-emerald-500/15 border-emerald-400/60 text-white'
                            : 'bg-black/30 border-white/5 text-[var(--mv-text-muted)] hover:text-white'
                        }`}
                      >
                        <span className="truncate">{it.title}</span>
                        <span className="text-[10px] uppercase opacity-60 shrink-0">{it.kind}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex justify-end">
                  <button
                    disabled={selectedShareIds.length === 0 || sending}
                    onClick={handleSendVaultShare}
                    className="mv-btn mv-btn-primary py-1.5 px-3 text-xs"
                  >
                    <Send size={13} /> Send Encrypted ({selectedShareIds.length})
                  </button>
                </div>
              </div>
            )}

            {/* Live Peer Typing Banner */}
            {selectedSession.peerTyping && (
              <div className="px-5 py-1.5 text-[11px] font-mono text-emerald-300 bg-emerald-500/5 border-t border-white/5 flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                {selectedSession.peer.displayName} is typing...
              </div>
            )}

            {/* Message Composer */}
            <form
              onSubmit={handleSendText}
              className="p-3 border-t border-[var(--mv-border)] bg-[color-mix(in_srgb,var(--mv-bg-panel)_86%,transparent)] flex items-center gap-2 shrink-0"
            >
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handlePhotoPicked}
              />
              <button
                type="button"
                disabled={selectedSession.status !== 'active'}
                onClick={() => setShowSharePicker((v) => !v)}
                className={`p-2.5 rounded-xl border transition-colors ${
                  showSharePicker
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                    : 'bg-white/5 border-white/10 text-[var(--mv-text-muted)] hover:text-white'
                }`}
                title="QuickShare encrypted files, passwords, notes, or money records"
              >
                <Paperclip size={16} />
              </button>
              <button
                type="button"
                disabled={selectedSession.status !== 'active' || sending}
                onClick={() => photoInputRef.current?.click()}
                className="p-2.5 rounded-xl border bg-white/5 border-white/10 text-[var(--mv-text-muted)] hover:text-white transition-colors"
                title={viewOnceNextPhoto ? 'Send View-Once Encrypted Photo' : 'Send Encrypted Photo'}
              >
                <ImageIcon size={16} />
              </button>
              <button
                type="button"
                disabled={selectedSession.status !== 'active'}
                onClick={() => setViewOnceNextPhoto((v) => !v)}
                className={`px-2 py-2 rounded-xl border text-[10.5px] font-mono transition-colors ${
                  viewOnceNextPhoto
                    ? 'bg-amber-500/15 border-amber-400/45 text-amber-200'
                    : 'bg-white/5 border-white/10 text-[var(--mv-text-muted)]'
                }`}
                title="Toggle View-Once mode for sent photos"
              >
                1x
              </button>
              <button
                type="button"
                disabled={selectedSession.status !== 'active' || sending}
                onClick={handleToggleVoiceRecord}
                className={`p-2.5 rounded-xl border transition-colors flex items-center gap-1.5 ${
                  recordingVoice
                    ? 'bg-rose-500/25 border-rose-400 text-rose-200 animate-pulse'
                    : 'bg-white/5 border-white/10 text-[var(--mv-text-muted)] hover:text-white'
                }`}
                title={recordingVoice ? 'Stop & send encrypted voice note' : 'Record encrypted voice note'}
              >
                {recordingVoice ? <Square size={14} /> : <Mic size={16} />}
                {recordingVoice && <span className="text-[11px] font-mono tabular-nums">{recordingSec}s</span>}
              </button>
              <input
                value={draftText}
                onChange={(e) => {
                  setDraftText(e.target.value);
                  if (e.target.value.trim() && selectedSession.status === 'active') {
                    void window.mvApi.mvChatSendTyping(selectedSession.chatId);
                  }
                }}
                disabled={selectedSession.status !== 'active' || sending}
                placeholder={
                  selectedSession.status === 'active'
                    ? 'Type an end-to-end encrypted message...'
                    : 'Waiting for peer to accept Secret Chat...'
                }
                className="flex-1 mv-input py-2.5 text-[13px]"
              />
              <button
                type="submit"
                disabled={selectedSession.status !== 'active' || !draftText.trim() || sending}
                className="mv-btn mv-btn-primary py-2.5 px-4 text-xs"
              >
                <Send size={14} /> Send
              </button>
            </form>

            {/* View-Once Photo Ephemeral Modal (Destroyed from RAM on Close) */}
            {revealedPhotoUrl && (
              <div
                className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex flex-col items-center justify-center p-6 gap-4"
                onClick={() => setRevealedPhotoUrl(null)}
              >
                <div className="text-xs font-mono text-amber-300 flex items-center gap-2">
                  <EyeOff size={14} /> View-Once Photo — already wiped from session RAM (click anywhere to close)
                </div>
                <img
                  src={revealedPhotoUrl}
                  alt="View-Once Encrypted Photo"
                  className="max-h-[78vh] max-w-[88vw] rounded-2xl border border-amber-400/40 object-contain"
                />
                <button
                  type="button"
                  onClick={() => setRevealedPhotoUrl(null)}
                  className="mv-btn mv-btn-primary px-4 py-1.5 text-xs"
                >
                  Close &amp; Destroy
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
