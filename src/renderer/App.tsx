import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  Clock,
  Coins,
  Download,
  Eye,
  FileText,
  Folder as FolderIcon,
  FolderPlus,
  Home,
  KeyRound,
  LayoutGrid,
  List,
  Lock,
  MessageSquare,
  MoreHorizontal,
  Network,
  Plus,
  Radio,
  RotateCcw,
  Settings,
  Shield,
  ShieldOff,
  Star,
  StickyNote,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  CustomTemplate,
  FolderIconId,
  ImportTransferMode,
  ThemeConfig,
  UnlockResult,
  VaultFolder,
  VaultItem,
  VaultItemKind,
  VaultManifest,
  VaultSettings,
} from '../shared/types';
import { DEFAULT_VAULT_SETTINGS } from '../shared/schema/migrations';
import { applyThemeToDocument, resolveTheme } from './registries/themeRegistry';
import { buildStreamUrl, classifyFileViewer, formatBytes } from './registries/viewerRegistry';
import { retroSfx } from './audio/retroSfx';
import { MatrixRainCanvas } from './components/MatrixRainCanvas';
import { BrandLogo, FolderBadgeIcon, getItemVisual } from './components/Icons';
import { WindowControls } from './components/WindowControls';
import { LockScreen } from './components/LockScreen';
import { ContextMenu, type ContextMenuItem } from './components/ContextMenu';
import { CommandPalette } from './components/CommandPalette';
import { VaultIntakeModal } from './components/VaultIntakeModal';
import { SpotlightSearchBar } from './components/SpotlightSearchBar';
import { CreationStudioModal, type StudioCreationKind } from './components/CreationStudioModal';
import { QuickLookModal } from './components/QuickLookModal';
import { FolderPinModal } from './components/FolderPinModal';
import { PatchNotesModal } from './components/PatchNotesModal';
import { WorkspaceErrorBoundary } from './components/WorkspaceErrorBoundary';
import { MV_CURRENT_VERSION } from '../shared/updater';
import type { SettingsTabId } from './components/SettingsModal';

// Lazy-load heavy offline viewers, workspaces & settings so MV boots instantaneously!
const PasswordsWorkspace = lazy(() =>
  import('./workspaces/PasswordsWorkspace').then((m) => ({ default: m.PasswordsWorkspace }))
);
const PeopleWorkspace = lazy(() =>
  import('./workspaces/PeopleWorkspace').then((m) => ({ default: m.PeopleWorkspace }))
);
const StarredWorkspace = lazy(() =>
  import('./workspaces/StarredWorkspace').then((m) => ({ default: m.StarredWorkspace }))
);
const NotesWorkspace = lazy(() =>
  import('./workspaces/NotesWorkspace').then((m) => ({ default: m.NotesWorkspace }))
);
const MvDropWorkspace = lazy(() =>
  import('./workspaces/MvDropWorkspace').then((m) => ({ default: m.MvDropWorkspace }))
);
const UpdatesWorkspace = lazy(() =>
  import('./workspaces/UpdatesWorkspace').then((m) => ({ default: m.UpdatesWorkspace }))
);
const FinanceWorkspace = lazy(() =>
  import('./workspaces/FinanceWorkspace').then((m) => ({ default: m.FinanceWorkspace }))
);
const SecretChatWorkspace = lazy(() =>
  import('./workspaces/SecretChatWorkspace').then((m) => ({ default: m.SecretChatWorkspace }))
);
const PhotoBookViewer = lazy(() =>
  import('./viewers/PhotoBookViewer').then((m) => ({ default: m.PhotoBookViewer }))
);
const PdfBookViewer = lazy(() =>
  import('./viewers/PdfBookViewer').then((m) => ({ default: m.PdfBookViewer }))
);
const PptxBookViewer = lazy(() =>
  import('./viewers/PptxBookViewer').then((m) => ({ default: m.PptxBookViewer }))
);
const ExcelClippedViewer = lazy(() =>
  import('./viewers/ExcelClippedViewer').then((m) => ({ default: m.ExcelClippedViewer }))
);
const SecretBrowserViewer = lazy(() =>
  import('./viewers/SecretBrowserViewer').then((m) => ({ default: m.SecretBrowserViewer }))
);
const ZipArchiveViewer = lazy(() =>
  import('./viewers/ZipArchiveViewer').then((m) => ({ default: m.ZipArchiveViewer }))
);
const NotebookViewer = lazy(() =>
  import('./viewers/NotebookViewer').then((m) => ({ default: m.NotebookViewer }))
);
const CrtMediaViewer = lazy(() =>
  import('./viewers/CrtMediaViewer').then((m) => ({ default: m.CrtMediaViewer }))
);
const CartridgeViewer = lazy(() =>
  import('./viewers/CartridgeAndLinkViewer').then((m) => ({ default: m.CartridgeViewer }))
);
const LinkDossierViewer = lazy(() =>
  import('./viewers/CartridgeAndLinkViewer').then((m) => ({ default: m.LinkDossierViewer }))
);
const StructuredCardViewer = lazy(() =>
  import('./components/StructuredCardViewer').then((m) => ({ default: m.StructuredCardViewer }))
);
const NeuralGraphView = lazy(() =>
  import('./components/NeuralGraphView').then((m) => ({ default: m.NeuralGraphView }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);

type NavFilter =
  | { type: 'home' }
  | { type: 'favorites' }
  | { type: 'passwords' }
  | { type: 'finance' }
  | { type: 'people' }
  | { type: 'notes' }
  | { type: 'graph' }
  | { type: 'chat' }
  | { type: 'drop' }
  | { type: 'updates' }
  | { type: 'trash' }
  | { type: 'folder'; folderId: string };

type SortMode = 'newest' | 'name' | 'size';

interface ActiveSessionState extends UnlockResult {
  streamToken: string;
}

const FOLDER_COLORS = [
  { label: 'Emerald', value: '#10e87a' },
  { label: 'Cyan', value: '#22d3ee' },
  { label: 'Sky', value: '#38bdf8' },
  { label: 'Amber', value: '#f59e0b' },
  { label: 'Violet', value: '#a855f7' },
  { label: 'Rose', value: '#f43f5e' },
  { label: 'Slate', value: '#94a3b8' },
];

const ViewerLoadingFallback: React.FC = () => (
  <div className="h-full flex items-center justify-center text-xs text-[var(--mv-text-muted)]">
    Loading viewer...
  </div>
);

export const App: React.FC = () => {
  const [session, setSession] = useState<ActiveSessionState | null>(null);
  const [lockReason, setLockReason] = useState<string | null>(null);
  const [previewThemeId, setPreviewThemeId] = useState('phosphor-green');

  const [nav, setNav] = useState<NavFilter>({ type: 'home' });
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [kindFilter, setKindFilter] = useState<'all' | VaultItemKind>('all');
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [viewLayout, setViewLayout] = useState<'grid' | 'list'>('grid');
  const [searchText, setSearchText] = useState('');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [hoveredItemId, setHoveredItemId] = useState<string | null>(null);
  const [quickLookItem, setQuickLookItem] = useState<VaultItem | null>(null);
  const [multiSelectedIds, setMultiSelectedIds] = useState<string[]>([]);
  const [focusMode, setFocusMode] = useState(false);

  const [unlockedFolderIds, setUnlockedFolderIds] = useState<Set<string>>(() => new Set());
  const [folderPinModal, setFolderPinModal] = useState<{
    mode: 'unlock' | 'set' | 'remove';
    folder: VaultFolder;
  } | null>(null);

  const [studioModal, setStudioModal] = useState<{
    mode: 'create' | 'edit';
    kind: StudioCreationKind;
    item?: VaultItem | null;
  } | null>(null);

  const [settingsModal, setSettingsModal] = useState<{ open: boolean; tab: SettingsTabId }>({
    open: false,
    tab: 'appearance',
  });
  const [showPalette, setShowPalette] = useState(false);
  const [patchNotesModal, setPatchNotesModal] = useState<{ open: boolean; auto: boolean }>({
    open: false,
    auto: false,
  });
  const [showIntakeModal, setShowIntakeModal] = useState(false);
  const [intakeTargetFolderId, setIntakeTargetFolderId] = useState<string | null>(null);

  const [folderModal, setFolderModal] = useState<{
    mode: 'create' | 'rename';
    folderId?: string;
    parentId: string | null;
    name: string;
    icon: FolderIconId;
    color: string;
  } | null>(null);

  const [renameItemModal, setRenameItemModal] = useState<{
    itemId: string;
    title: string;
  } | null>(null);

  const [moveItemsModal, setMoveItemsModal] = useState<{
    itemIds: string[];
    currentFolderId: string | null;
  } | null>(null);

  const [bulkTagModal, setBulkTagModal] = useState<{ itemIds: string[]; tag: string } | null>(null);
  const [chatUnreadCount, setChatUnreadCount] = useState(0);

  useEffect(() => {
    const unsub = window.mvApi.onMvChatUpdate((st) => {
      setChatUnreadCount(st.totalUnread || 0);
    });
    return unsub;
  }, []);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    title?: string;
    items: ContextMenuItem[];
  } | null>(null);

  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [clipSecondsLeft, setClipSecondsLeft] = useState<number>(0);
  const [availableUpdateVersion, setAvailableUpdateVersion] = useState<string | null>(null);
  const [dropPreselect, setDropPreselect] = useState<{ itemIds: string[]; folderIds: string[] }>({
    itemIds: [],
    folderIds: [],
  });

  const lastActivityRef = useRef<number>(Date.now());
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const manifest = session?.manifest ?? null;
  const settings: VaultSettings = manifest?.settings ?? DEFAULT_VAULT_SETTINGS;

  const activeTheme = useMemo(() => {
    const id = manifest ? settings.activeThemeId : previewThemeId;
    return resolveTheme(id, manifest?.customThemes || []);
  }, [manifest, settings.activeThemeId, previewThemeId]);

  useEffect(() => {
    applyThemeToDocument(activeTheme, {
      readableBodyFont: settings.readableBodyFont,
      fxIntensity: settings.fxIntensity,
      scanlinesEnabled: settings.scanlinesEnabled,
    });
    retroSfx.enabled = settings.soundEnabled;
  }, [
    activeTheme,
    settings.readableBodyFont,
    settings.fxIntensity,
    settings.scanlinesEnabled,
    settings.soundEnabled,
  ]);

  const clearExternalDrag = useCallback(() => {
    dragDepthRef.current = 0;
    setDragActive(false);
  }, []);

  useEffect(() => {
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearExternalDrag();
        setContextMenu(null);
        setStudioModal(null);
        setQuickLookItem(null);
        setFolderPinModal(null);
        setMultiSelectedIds([]);
        if (focusMode) setFocusMode(false);
      }
    };
    window.addEventListener('blur', clearExternalDrag);
    window.addEventListener('dragend', clearExternalDrag);
    window.addEventListener('keydown', onEscape);
    return () => {
      window.removeEventListener('blur', clearExternalDrag);
      window.removeEventListener('dragend', clearExternalDrag);
      window.removeEventListener('keydown', onEscape);
    };
  }, [clearExternalDrag, focusMode]);

  const handleLock = useCallback(
    async (reason = 'manual') => {
      retroSfx.lock();
      window.setTimeout(() => retroSfx.release(), 220);
      await window.mvApi.lockVault();
      setSession(null);
      setSelectedItemId(null);
      setQuickLookItem(null);
      setMultiSelectedIds([]);
      setUnlockedFolderIds(new Set());
      setFolderPinModal(null);
      setFocusMode(false);
      setStudioModal(null);
      setShowPalette(false);
      setSettingsModal({ open: false, tab: 'appearance' });
      setShowIntakeModal(false);
      setContextMenu(null);
      clearExternalDrag();
      setLockReason(reason);
    },
    [clearExternalDrag]
  );

  useEffect(() => {
    const offLock = window.mvApi.onVaultLocked((reason) => {
      setSession(null);
      setSelectedItemId(null);
      setQuickLookItem(null);
      setMultiSelectedIds([]);
      setUnlockedFolderIds(new Set());
      setFolderPinModal(null);
      setFocusMode(false);
      setStudioModal(null);
      setShowPalette(false);
      setSettingsModal({ open: false, tab: 'appearance' });
      setShowIntakeModal(false);
      setContextMenu(null);
      clearExternalDrag();
      setLockReason(reason);
    });
    const offClip = window.mvApi.onClipboardCleared(() => {
      setClipSecondsLeft(0);
      showToast('Clipboard cleared');
    });
    const offQuickSearch = window.mvApi.onQuickSearch(() => {
      setShowPalette(true);
    });
    const offOpenUpdates = window.mvApi.onOpenUpdates(() => {
      setNav({ type: 'updates' });
      setSelectedItemId(null);
    });
    return () => {
      offLock();
      offClip();
      offQuickSearch();
      offOpenUpdates();
    };
  }, [showToast, clearExternalDrag]);

  // Auto-show Windows Patch Notes once immediately after installing a new version + Due-Date Debt Alert
  useEffect(() => {
    if (!session) return;
    try {
      const seen = window.localStorage.getItem('mv_last_seen_patch_notes_win');
      if (seen !== MV_CURRENT_VERSION) {
        setPatchNotesModal({ open: true, auto: true });
      }
    } catch {
      // Ignore storage failures
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    const dueCount = session.manifest.items.filter(
      (i) =>
        !i.deletedAt &&
        i.kind === 'finance' &&
        i.finance &&
        !i.finance.settled &&
        i.finance.dueDate &&
        i.finance.dueDate <= todayIso
    ).length;
    if (dueCount > 0) {
      showToast(`${dueCount} debt entr${dueCount === 1 ? 'y is' : 'ies are'} due today or overdue in Money & Debt`);
    }
  }, [session?.vaultPath]);

  useEffect(() => {
    if (!session || settings.autoLockMinutes <= 0) return;
    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener('mousemove', markActive);
    window.addEventListener('keydown', markActive);
    window.addEventListener('mousedown', markActive);

    const timer = window.setInterval(() => {
      const limitMs = settings.autoLockMinutes * 60 * 1000;
      if (Date.now() - lastActivityRef.current >= limitMs) {
        handleLock('idle');
      }
    }, 2000);

    return () => {
      window.removeEventListener('mousemove', markActive);
      window.removeEventListener('keydown', markActive);
      window.removeEventListener('mousedown', markActive);
      window.clearInterval(timer);
    };
  }, [session, settings.autoLockMinutes, handleLock]);

  const defaultStudioKindForNav = useCallback((): StudioCreationKind => {
    if (nav.type === 'passwords') return 'password';
    if (nav.type === 'people') return 'person';
    if (nav.type === 'notes') return 'note';
    return 'password';
  }, [nav.type]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!session) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        retroSfx.click();
        setShowPalette((v) => !v);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        retroSfx.click();
        setStudioModal({ mode: 'create', kind: defaultStudioKindForNav() });
        return;
      }
      if (
        e.key === ' ' &&
        !selectedItemId &&
        !studioModal &&
        !showPalette &&
        !quickLookItem &&
        !folderPinModal &&
        !settingsModal.open &&
        hoveredItemId &&
        !(
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement ||
          e.target instanceof HTMLSelectElement
        )
      ) {
        const hit = manifest?.items.find((i) => i.id === hoveredItemId);
        if (hit) {
          e.preventDefault();
          retroSfx.click();
          setQuickLookItem(hit);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    session,
    defaultStudioKindForNav,
    selectedItemId,
    studioModal,
    showPalette,
    quickLookItem,
    folderPinModal,
    settingsModal.open,
    hoveredItemId,
    manifest,
  ]);

  const persistManifest = useCallback(async (next: VaultManifest) => {
    setSession((prev) => (prev ? { ...prev, manifest: next } : prev));
    const saved = await window.mvApi.saveManifest(next);
    setSession((prev) => (prev ? { ...prev, manifest: saved } : prev));
  }, []);

  const updateSettings = useCallback(
    async (partial: Partial<VaultSettings>) => {
      if (!manifest) return;
      const next: VaultManifest = {
        ...manifest,
        settings: { ...manifest.settings, ...partial },
      };
      await persistManifest(next);
    },
    [manifest, persistManifest]
  );

  const openItemById = useCallback(
    (itemId: string) => {
      setSelectedItemId(itemId);
      setMultiSelectedIds([]);
      if (manifest) {
        const nextRecents = [itemId, ...manifest.recentItemIds.filter((id) => id !== itemId)].slice(
          0,
          5
        );
        if (JSON.stringify(nextRecents) !== JSON.stringify(manifest.recentItemIds)) {
          persistManifest({ ...manifest, recentItemIds: nextRecents });
        }
      }
    },
    [manifest, persistManifest]
  );

  const handleUnlocked = (res: ActiveSessionState) => {
    setSession(res);
    setLockReason(null);
    setNav({ type: 'home' });
    setSelectedItemId(null);
    setMultiSelectedIds([]);
    setFocusMode(false);
    lastActivityRef.current = Date.now();
    window.mvApi.setScreenShield(res.manifest.settings.screenShieldEnabled).catch(() => {});
    window.mvApi.setSleepAutoLock(res.manifest.settings.lockOnSleepEnabled).catch(() => {});
    if (res.manifest.settings.autoCheckUpdates !== false) {
      window.mvApi
        .checkForUpdates()
        .then((u) => {
          if (u.updateAvailable) {
            setAvailableUpdateVersion(u.latestVersion);
            showToast(`MV v${u.latestVersion} is ready — open Updates to install`);
            if (res.manifest.settings.updateNotificationsEnabled !== false) {
              const deltaSummary =
                u.windowsDeltaSize && u.windowsDeltaMode !== 'full'
                  ? `Smart Delta (${formatBytes(u.windowsDeltaSize)}) ready`
                  : undefined;
              window.mvApi
                .showUpdateNotification({
                  latestVersion: u.latestVersion,
                  deltaSummary,
                })
                .catch(() => {});
            }
          }
        })
        .catch(() => {});
    }
  };

  useEffect(() => {
    if (clipSecondsLeft <= 0) return;
    const t = window.setInterval(() => {
      setClipSecondsLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [clipSecondsLeft]);

  const handleCopySecret = useCallback(
    async (value: string, label: string) => {
      const sec = Math.max(5, Math.min(300, settings.clipboardClearSeconds || 20));
      await window.mvApi.copySecret(value, sec);
      setClipSecondsLeft(sec);
      retroSfx.clipSnap();
      showToast(`Copied ${label} (auto-wipes in ${sec}s)`);
    },
    [settings.clipboardClearSeconds, showToast]
  );

  const activeFolderId = nav.type === 'folder' ? nav.folderId : null;

  const handleImportPaths = useCallback(
    async (paths: string[], targetFolderId: string | null, mode: ImportTransferMode) => {
      if (!session || paths.length === 0) return;
      try {
        const { result, manifest: updated } = await window.mvApi.importPaths({
          paths,
          folderId: targetFolderId,
          mode,
        });
        setSession((prev) => (prev ? { ...prev, manifest: updated } : prev));
        retroSfx.success();
        if (result.errors.length > 0) {
          showToast(result.errors[0]);
        } else {
          showToast(
            mode === 'copy'
              ? `Added ${result.importedItems.length} file(s)`
              : `Moved ${result.importedItems.length} file(s) safely into vault`
          );
        }
        if (result.importedItems.length === 1 && result.errors.length === 0) {
          setSelectedItemId(result.importedItems[0].id);
        }
      } catch (err) {
        retroSfx.error();
        showToast(err instanceof Error ? err.message : 'Import failed');
      }
    },
    [session, showToast]
  );

  const handleCreateSpreadsheet = async (
    baseName: string,
    targetFolderId: string | null,
    rows: string[][],
    sheetName: string
  ) => {
    if (!manifest) return;
    const now = new Date().toISOString();
    try {
      const XLSX = await import('xlsx');
      const finalName = baseName.toLowerCase().endsWith('.xlsx') ? baseName : `${baseName}.xlsx`;
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, ws, sheetName || 'Sheet1');
      const bytes = new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer);
      const stored = await window.mvApi.storeBufferBlob(bytes);
      const item: VaultItem = {
        id: `itm-${crypto.randomUUID().slice(0, 12)}`,
        kind: 'file',
        folderId: targetFolderId,
        title: finalName,
        tags: ['xlsx'],
        favorite: false,
        createdAt: now,
        updatedAt: now,
        file: {
          blobId: stored.blobId,
          originalName: finalName,
          extension: 'xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          size: stored.size,
          sha256: stored.sha256,
        },
      };
      await persistManifest({ ...manifest, items: [item, ...manifest.items] });
      openItemById(item.id);
      retroSfx.success();
      showToast(`Created ${finalName}`);
    } catch (err) {
      retroSfx.error();
      showToast(err instanceof Error ? err.message : 'Could not create spreadsheet');
    }
  };

  const handleCreateHtmlPage = async (
    baseName: string,
    targetFolderId: string | null,
    html: string
  ) => {
    if (!manifest) return;
    const now = new Date().toISOString();
    try {
      const finalName = baseName.toLowerCase().endsWith('.html') ? baseName : `${baseName}.html`;
      const bytes = new TextEncoder().encode(html);
      const stored = await window.mvApi.storeBufferBlob(bytes);
      const item: VaultItem = {
        id: `itm-${crypto.randomUUID().slice(0, 12)}`,
        kind: 'file',
        folderId: targetFolderId,
        title: finalName,
        tags: ['html'],
        favorite: false,
        createdAt: now,
        updatedAt: now,
        file: {
          blobId: stored.blobId,
          originalName: finalName,
          extension: 'html',
          mimeType: 'text/html',
          size: stored.size,
          sha256: stored.sha256,
        },
      };
      await persistManifest({ ...manifest, items: [item, ...manifest.items] });
      openItemById(item.id);
      retroSfx.success();
      showToast(`Created ${finalName}`);
    } catch (err) {
      retroSfx.error();
      showToast(err instanceof Error ? err.message : 'Could not create HTML page');
    }
  };

  const handleCreateFolderFromStudio = async (cfg: {
    id: string;
    name: string;
    parentId: string | null;
    icon: FolderIconId;
    color: string;
    pinHash?: string;
  }) => {
    if (!manifest) return;
    const now = new Date().toISOString();
    const folder: VaultFolder = {
      id: cfg.id,
      name: cfg.name,
      parentId: cfg.parentId,
      icon: cfg.icon,
      color: cfg.color,
      pinHash: cfg.pinHash,
      createdAt: now,
      updatedAt: now,
    };
    await persistManifest({ ...manifest, folders: [...manifest.folders, folder] });
    if (cfg.pinHash) {
      setUnlockedFolderIds((prev) => new Set(prev).add(folder.id));
    }
    retroSfx.success();
    showToast(`Created folder "${folder.name}"`);
  };

  const handleSaveFolderPinHash = async (folderId: string, pinHash: string | undefined) => {
    if (!manifest) return;
    const folders = manifest.folders.map((f) =>
      f.id === folderId ? { ...f, pinHash, updatedAt: new Date().toISOString() } : f
    );
    await persistManifest({ ...manifest, folders });
    showToast(pinHash ? 'Folder PIN sealed' : 'Folder PIN removed');
  };

  const openFolderWithPinCheck = useCallback(
    (folder: VaultFolder) => {
      retroSfx.click();
      if (folder.pinHash && !unlockedFolderIds.has(folder.id)) {
        setFolderPinModal({ mode: 'unlock', folder });
        return;
      }
      setNav({ type: 'folder', folderId: folder.id });
      setSelectedItemId(null);
      setMultiSelectedIds([]);
      setFocusMode(false);
    },
    [unlockedFolderIds]
  );

  const handleReturnItemToPc = async (itemId: string, removeFromVault: boolean) => {
    try {
      const { result, manifest: updated } = await window.mvApi.returnItemToOriginalPath({
        itemId,
        removeFromVault,
      });
      setSession((prev) => (prev ? { ...prev, manifest: updated } : prev));
      if (removeFromVault && selectedItemId === itemId) setSelectedItemId(null);
      retroSfx.success();
      showToast(`Restored to ${result.restoredPaths[0] || 'PC'}`);
    } catch (err) {
      retroSfx.error();
      showToast(err instanceof Error ? err.message : 'Restore failed');
    }
  };

  const handleReturnTransaction = async (transactionId: string, removeFromVault: boolean) => {
    try {
      const { result, manifest: updated } = await window.mvApi.returnTransactionToOriginalPath({
        transactionId,
        removeFromVault,
      });
      setSession((prev) => (prev ? { ...prev, manifest: updated } : prev));
      retroSfx.success();
      showToast(`Returned ${result.restoredCount} file(s) to PC`);
    } catch (err) {
      retroSfx.error();
      showToast(err instanceof Error ? err.message : 'Restore failed');
    }
  };

  const handleDropExternal = async (e: React.DragEvent) => {
    e.preventDefault();
    clearExternalDrag();
    if (!session) return;
    if (e.dataTransfer.getData('application/x-mv-item-id')) return;
    const files = Array.from(e.dataTransfer.files || []);
    const paths = files.map((f) => window.mvApi.getPathForFile(f)).filter(Boolean);
    if (paths.length > 0) {
      await handleImportPaths(paths, activeFolderId, 'copy');
    }
  };

  const handleSaveItem = async (item: VaultItem) => {
    if (!manifest) return;
    const exists = manifest.items.some((i) => i.id === item.id);
    const items = exists
      ? manifest.items.map((i) => (i.id === item.id ? item : i))
      : [item, ...manifest.items];
    await persistManifest({ ...manifest, items });
    setSelectedItemId(item.id);
    showToast(`Saved "${item.title}"`);
  };

  const handleMoveItemsToFolder = async (itemIds: string[], targetFolderId: string | null) => {
    if (!manifest || itemIds.length === 0) return;
    const idSet = new Set(itemIds);
    const now = new Date().toISOString();
    const items = manifest.items.map((i) =>
      idSet.has(i.id) ? { ...i, folderId: targetFolderId, updatedAt: now } : i
    );
    await persistManifest({ ...manifest, items });
    setMultiSelectedIds([]);
    retroSfx.clipSnap();
    const targetName = manifest.folders.find((f) => f.id === targetFolderId)?.name || 'Home';
    showToast(`Moved ${itemIds.length} item(s) to ${targetName}`);
  };

  const handleBulkStar = async (itemIds: string[]) => {
    if (!manifest || itemIds.length === 0) return;
    const idSet = new Set(itemIds);
    const items = manifest.items.map((i) =>
      idSet.has(i.id) ? { ...i, favorite: true, updatedAt: new Date().toISOString() } : i
    );
    await persistManifest({ ...manifest, items });
    setMultiSelectedIds([]);
    retroSfx.success();
    showToast(`Starred ${itemIds.length} item(s)`);
  };

  const handleBulkTrash = async (itemIds: string[]) => {
    if (!manifest || itemIds.length === 0) return;
    const idSet = new Set(itemIds);
    const now = new Date().toISOString();
    const items = manifest.items.map((i) => (idSet.has(i.id) ? { ...i, deletedAt: now } : i));
    await persistManifest({ ...manifest, items });
    setMultiSelectedIds([]);
    retroSfx.click();
    showToast(`Moved ${itemIds.length} item(s) to Trash`);
  };

  const handleBulkAddTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manifest || !bulkTagModal || !bulkTagModal.tag.trim()) return;
    const cleanTag = bulkTagModal.tag.trim().replace(/^#/, '');
    const idSet = new Set(bulkTagModal.itemIds);
    const items = manifest.items.map((i) =>
      idSet.has(i.id)
        ? {
            ...i,
            tags: Array.from(new Set([...i.tags, cleanTag])),
            updatedAt: new Date().toISOString(),
          }
        : i
    );
    await persistManifest({ ...manifest, items });
    setBulkTagModal(null);
    setMultiSelectedIds([]);
    retroSfx.success();
    showToast(`Added #${cleanTag}`);
  };

  const handleLinkItems = async (sourceId: string, targetId: string, label?: string) => {
    if (!manifest || sourceId === targetId) return;
    const items = manifest.items.map((i) => {
      if (i.id !== sourceId) return i;
      const existingLinks = (i.links || []).filter((e) => e.targetId !== targetId);
      const nextLinks = [...existingLinks, { targetId, label: label?.trim() || undefined }];
      if (i.kind === 'person' && i.person) {
        return {
          ...i,
          links: nextLinks,
          person: {
            ...i.person,
            linkedItemIds: Array.from(new Set([...i.person.linkedItemIds, targetId])),
          },
        };
      }
      return {
        ...i,
        links: nextLinks,
        linkedItemIds: Array.from(new Set([...(i.linkedItemIds || []), targetId])),
      };
    });
    await persistManifest({ ...manifest, items });
    showToast(label ? `Linked (${label})` : 'Linked items');
  };

  const handleUnlinkItems = async (aId: string, bId: string) => {
    if (!manifest) return;
    const items = manifest.items.map((i) => {
      if (i.id !== aId && i.id !== bId) return i;
      const other = i.id === aId ? bId : aId;
      return {
        ...i,
        links: (i.links || []).filter((e) => e.targetId !== other),
        linkedItemIds: (i.linkedItemIds || []).filter((x) => x !== other),
        person: i.person
          ? { ...i.person, linkedItemIds: i.person.linkedItemIds.filter((x) => x !== other) }
          : undefined,
      };
    });
    await persistManifest({ ...manifest, items });
  };

  const handleRenameItemSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manifest || !renameItemModal || !renameItemModal.title.trim()) return;
    const items = manifest.items.map((i) =>
      i.id === renameItemModal.itemId
        ? { ...i, title: renameItemModal.title.trim(), updatedAt: new Date().toISOString() }
        : i
    );
    await persistManifest({ ...manifest, items });
    setRenameItemModal(null);
    retroSfx.success();
  };

  const handleToggleFavorite = async (itemId: string) => {
    if (!manifest) return;
    retroSfx.click();
    const items = manifest.items.map((i) =>
      i.id === itemId ? { ...i, favorite: !i.favorite, updatedAt: new Date().toISOString() } : i
    );
    await persistManifest({ ...manifest, items });
  };

  const handleMoveToTrash = async (itemId: string) => {
    if (!manifest) return;
    retroSfx.click();
    const items = manifest.items.map((i) =>
      i.id === itemId ? { ...i, deletedAt: new Date().toISOString() } : i
    );
    await persistManifest({ ...manifest, items });
    if (selectedItemId === itemId) {
      setSelectedItemId(null);
      setFocusMode(false);
    }
    showToast('Moved to Trash');
  };

  const handleRestoreFromTrash = async (itemId: string) => {
    if (!manifest) return;
    retroSfx.success();
    const items = manifest.items.map((i) => (i.id === itemId ? { ...i, deletedAt: null } : i));
    await persistManifest({ ...manifest, items });
    showToast('Restored');
  };

  const handlePermanentDelete = async (itemId: string) => {
    const updated = await window.mvApi.permanentlyDeleteItem(itemId);
    setSession((prev) => (prev ? { ...prev, manifest: updated } : prev));
    if (selectedItemId === itemId) {
      setSelectedItemId(null);
      setFocusMode(false);
    }
    retroSfx.lock();
    showToast('Deleted permanently');
  };

  const handleFolderModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manifest || !folderModal || !folderModal.name.trim()) return;
    const now = new Date().toISOString();

    if (folderModal.mode === 'rename' && folderModal.folderId) {
      const folders = manifest.folders.map((f) =>
        f.id === folderModal.folderId
          ? {
              ...f,
              name: folderModal.name.trim(),
              icon: folderModal.icon,
              color: folderModal.color || undefined,
              updatedAt: now,
            }
          : f
      );
      await persistManifest({ ...manifest, folders });
      setFolderModal(null);
      retroSfx.success();
      return;
    }

    const folder: VaultFolder = {
      id: `fld-${crypto.randomUUID().slice(0, 10)}`,
      name: folderModal.name.trim(),
      parentId: folderModal.parentId,
      icon: folderModal.icon,
      color: folderModal.color || undefined,
      createdAt: now,
      updatedAt: now,
    };
    await persistManifest({ ...manifest, folders: [...manifest.folders, folder] });
    setFolderModal(null);
    retroSfx.success();
    showToast(`Created folder "${folder.name}"`);
  };

  const handleDeleteFolder = async (folderId: string) => {
    if (!manifest) return;
    const now = new Date().toISOString();
    const folders = manifest.folders.map((f) =>
      f.id === folderId ? { ...f, deletedAt: now } : f
    );
    const items = manifest.items.map((i) =>
      i.folderId === folderId ? { ...i, folderId: null } : i
    );
    await persistManifest({ ...manifest, folders, items });
    if (nav.type === 'folder' && nav.folderId === folderId) {
      setNav({ type: 'home' });
    }
    showToast('Folder removed (items kept in Home)');
  };

  const handleSaveTextFile = async (itemId: string, newText: string) => {
    const { manifest: updated } = await window.mvApi.updateFileBlobText(itemId, newText);
    setSession((prev) => (prev ? { ...prev, manifest: updated } : prev));
    showToast('Saved & encrypted');
  };

  const handleSaveFileBytes = async (itemId: string, bytes: Uint8Array) => {
    const { manifest: updated } = await window.mvApi.updateFileBlobBytes(itemId, bytes);
    setSession((prev) => (prev ? { ...prev, manifest: updated } : prev));
    showToast('Spreadsheet saved & encrypted');
  };

  const handleUpdateCaption = async (itemId: string, caption: string) => {
    if (!manifest) return;
    const items = manifest.items.map((i) =>
      i.id === itemId && i.file
        ? { ...i, file: { ...i.file, caption }, updatedAt: new Date().toISOString() }
        : i
    );
    await persistManifest({ ...manifest, items });
    showToast('Caption saved');
  };

  const handleTogglePdfBookmark = async (itemId: string, page: number) => {
    if (!manifest) return;
    const existing = manifest.pdfBookmarks[itemId] || [];
    const nextPages = existing.includes(page)
      ? existing.filter((p) => p !== page)
      : [...existing, page].sort((a, b) => a - b);
    await persistManifest({
      ...manifest,
      pdfBookmarks: { ...manifest.pdfBookmarks, [itemId]: nextPages },
    });
  };

  const handleExportDecrypted = async (itemId: string) => {
    const res = await window.mvApi.exportItemDecrypted(itemId);
    if (res) {
      retroSfx.success();
      showToast('Exported copy to PC');
    }
  };

  const toggleMultiSelect = (id: string) => {
    setMultiSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const openItemContextMenu = (e: React.MouseEvent, item: VaultItem) => {
    e.preventDefault();
    e.stopPropagation();
    const menuItems: ContextMenuItem[] = [
      { id: 'open', label: 'Open', onClick: () => openItemById(item.id) },
      {
        id: 'rename',
        label: 'Rename',
        onClick: () => setRenameItemModal({ itemId: item.id, title: item.title }),
      },
      {
        id: 'move',
        label: 'Move to Folder...',
        onClick: () =>
          setMoveItemsModal({ itemIds: [item.id], currentFolderId: item.folderId }),
      },
      {
        id: 'fav',
        label: item.favorite ? 'Remove Star' : 'Add Star',
        onClick: () => handleToggleFavorite(item.id),
      },
      {
        id: 'drop-send',
        label: 'Send to Phone (MV Drop)',
        onClick: () => {
          setDropPreselect({ itemIds: [item.id], folderIds: [] });
          setNav({ type: 'drop' });
          setSelectedItemId(null);
        },
      },
    ];

    if (item.kind !== 'file') {
      menuItems.push({
        id: 'edit',
        label: 'Edit Details',
        onClick: () =>
          setStudioModal({
            mode: 'edit',
            kind: item.kind as StudioCreationKind,
            item,
          }),
      });
    }

    if (item.kind === 'file' && item.file) {
      menuItems.push({
        id: 'export',
        label: 'Export Copy to PC...',
        dividerBefore: true,
        onClick: () => handleExportDecrypted(item.id),
      });
      if (item.file.originalSourcePath) {
        menuItems.push(
          {
            id: 'return-keep',
            label: 'Return to Original PC Path',
            onClick: () => handleReturnItemToPc(item.id, false),
          },
          {
            id: 'return-remove',
            label: 'Return & Remove from Vault',
            onClick: () => handleReturnItemToPc(item.id, true),
          }
        );
      }
    }

    if (item.deletedAt) {
      menuItems.push(
        {
          id: 'restore',
          label: 'Restore',
          dividerBefore: true,
          onClick: () => handleRestoreFromTrash(item.id),
        },
        {
          id: 'shred',
          label: 'Delete Forever',
          danger: true,
          onClick: () => handlePermanentDelete(item.id),
        }
      );
    } else {
      menuItems.push({
        id: 'trash',
        label: 'Move to Trash',
        danger: true,
        dividerBefore: true,
        onClick: () => handleMoveToTrash(item.id),
      });
    }

    setContextMenu({ x: e.clientX, y: e.clientY, title: item.title, items: menuItems });
  };

  const openFolderContextMenu = (e: React.MouseEvent, folder: VaultFolder) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      title: folder.name,
      items: [
        {
          id: 'open',
          label: 'Open Folder',
          onClick: () => openFolderWithPinCheck(folder),
        },
        {
          id: 'pin-lock',
          label: folder.pinHash ? 'Remove PIN Lock' : 'Set PIN Lock',
          onClick: () =>
            setFolderPinModal({
              mode: folder.pinHash ? 'remove' : 'set',
              folder,
            }),
        },
        {
          id: 'drop-folder',
          label: 'Send Folder to Phone (MV Drop)',
          onClick: () => {
            setDropPreselect({ itemIds: [], folderIds: [folder.id] });
            setNav({ type: 'drop' });
            setSelectedItemId(null);
          },
        },
        {
          id: 'intake',
          label: 'Import / Move PC Files Here',
          onClick: () => {
            setIntakeTargetFolderId(folder.id);
            setShowIntakeModal(true);
          },
        },
        {
          id: 'sub',
          label: 'New Subfolder',
          onClick: () =>
            setFolderModal({
              mode: 'create',
              parentId: folder.id,
              name: '',
              icon: 'folder',
              color: folder.color || '#10e87a',
            }),
        },
        {
          id: 'rename',
          label: 'Rename & Customize',
          onClick: () =>
            setFolderModal({
              mode: 'rename',
              folderId: folder.id,
              parentId: folder.parentId,
              name: folder.name,
              icon: folder.icon,
              color: folder.color || '#10e87a',
            }),
        },
        {
          id: 'del',
          label: 'Remove Folder',
          danger: true,
          dividerBefore: true,
          onClick: () => handleDeleteFolder(folder.id),
        },
      ],
    });
  };

  const openWorkspaceContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          id: 'intake',
          label: 'Import / Move from PC...',
          onClick: () => {
            setIntakeTargetFolderId(activeFolderId);
            setShowIntakeModal(true);
          },
        },
        {
          id: 'folder',
          label: 'New Folder',
          onClick: () =>
            setFolderModal({
              mode: 'create',
              parentId: activeFolderId,
              name: '',
              icon: 'folder',
              color: '#10e87a',
            }),
        },
        {
          id: 'add-more',
          label: 'Create Note, Sheet, Person, Password...',
          dividerBefore: true,
          onClick: () => setStudioModal({ mode: 'create', kind: defaultStudioKindForNav() }),
        },
        {
          id: 'settings',
          label: 'Settings',
          dividerBefore: true,
          onClick: () => setSettingsModal({ open: true, tab: 'appearance' }),
        },
      ],
    });
  };

  const countItemsRecursive = useCallback(
    (folderId: string): number => {
      if (!manifest) return 0;
      const direct = manifest.items.filter((i) => !i.deletedAt && i.folderId === folderId).length;
      const childFolders = manifest.folders.filter((f) => !f.deletedAt && f.parentId === folderId);
      return direct + childFolders.reduce((sum, cf) => sum + countItemsRecursive(cf.id), 0);
    },
    [manifest]
  );

  const folderBreadcrumb = useMemo(() => {
    if (!manifest || nav.type !== 'folder') return [] as VaultFolder[];
    const trail: VaultFolder[] = [];
    let curId: string | null = nav.folderId;
    const guard = new Set<string>();
    while (curId && !guard.has(curId)) {
      guard.add(curId);
      const fld = manifest.folders.find((f) => f.id === curId);
      if (!fld) break;
      trail.unshift(fld);
      curId = fld.parentId;
    }
    return trail;
  }, [manifest, nav]);

  const canvasFolders = useMemo(() => {
    if (!manifest || searchText.trim() || kindFilter !== 'all') return [] as VaultFolder[];
    if (nav.type === 'home') {
      return manifest.folders.filter((f) => !f.deletedAt && f.parentId === null);
    }
    if (nav.type === 'folder') {
      return manifest.folders.filter((f) => !f.deletedAt && f.parentId === nav.folderId);
    }
    return [] as VaultFolder[];
  }, [manifest, nav, searchText, kindFilter]);

  const visibleItems = useMemo(() => {
    if (!manifest) return [];
    const q = searchText.trim().toLowerCase();
    const filtered = manifest.items.filter((it) => {
      if (nav.type === 'trash') {
        if (!it.deletedAt) return false;
      } else {
        if (it.deletedAt) return false;
        if (nav.type === 'favorites' && !it.favorite) return false;
        if (nav.type === 'passwords' && it.kind !== 'password') return false;
        if (nav.type === 'people' && it.kind !== 'person') return false;
        if (nav.type === 'folder' && it.folderId !== nav.folderId) return false;
      }
      if (kindFilter !== 'all' && it.kind !== kindFilter) return false;
      if (!q) return true;
      const corpus = [
        it.title,
        ...it.tags,
        it.notes || '',
        it.file?.originalName || '',
        it.file?.caption || '',
        it.person?.fullName || '',
        ...(it.person?.phones || []),
        ...(it.person?.emails || []),
        it.person?.organization || '',
        it.password?.service || '',
        it.password?.username || '',
        it.password?.email || '',
        it.note?.content || '',
        it.link?.url || '',
        it.link?.description || '',
        ...Object.values(it.custom?.values || {}),
      ]
        .join(' ')
        .toLowerCase();
      return corpus.includes(q);
    });

    return [...filtered].sort((a, b) => {
      if (sortMode === 'name') return a.title.localeCompare(b.title);
      if (sortMode === 'size') return (b.file?.size || 0) - (a.file?.size || 0);
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [manifest, nav, kindFilter, searchText, sortMode]);

  const selectedItem = useMemo(
    () => manifest?.items.find((i) => i.id === selectedItemId) || null,
    [manifest, selectedItemId]
  );

  const albumPhotosForSelected = useMemo(() => {
    if (!manifest || !selectedItem || selectedItem.kind !== 'file') return [];
    return manifest.items.filter(
      (i) =>
        !i.deletedAt &&
        i.kind === 'file' &&
        i.folderId === selectedItem.folderId &&
        classifyFileViewer(i) === 'photo-book'
    );
  }, [manifest, selectedItem]);

  const stats = useMemo(() => {
    if (!manifest) return { files: 0, passwords: 0, finance: 0, people: 0, notes: 0, folders: 0 };
    const active = manifest.items.filter((i) => !i.deletedAt);
    return {
      files: active.filter((i) => i.kind === 'file').length,
      passwords: active.filter((i) => i.kind === 'password').length,
      finance: active.filter((i) => i.kind === 'finance' && !i.finance?.settled).length,
      people: active.filter((i) => i.kind === 'person').length,
      notes: active.filter((i) => i.kind === 'note').length,
      folders: manifest.folders.filter((f) => !f.deletedAt).length,
    };
  }, [manifest]);

  const renderSidebarTree = (parentId: string | null, depth = 0): React.ReactNode => {
    if (!manifest) return null;
    const children = manifest.folders.filter((f) => !f.deletedAt && f.parentId === parentId);
    return children.map((folder) => {
      const hasSub = manifest.folders.some((f) => !f.deletedAt && f.parentId === folder.id);
      const isCollapsed = Boolean(collapsedFolders[folder.id]);
      const active = nav.type === 'folder' && nav.folderId === folder.id;
      const count = countItemsRecursive(folder.id);
      const isDropTarget = dragOverFolderId === folder.id;

      return (
        <div key={folder.id}>
          <div
            onClick={() => openFolderWithPinCheck(folder)}
            onContextMenu={(e) => openFolderContextMenu(e, folder)}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('application/x-mv-item-id')) {
                e.preventDefault();
                e.stopPropagation();
                setDragOverFolderId(folder.id);
              }
            }}
            onDragLeave={() => {
              if (dragOverFolderId === folder.id) setDragOverFolderId(null);
            }}
            onDrop={(e) => {
              const draggedId = e.dataTransfer.getData('application/x-mv-item-id');
              if (draggedId) {
                e.preventDefault();
                e.stopPropagation();
                setDragOverFolderId(null);
                const ids = multiSelectedIds.includes(draggedId) ? multiSelectedIds : [draggedId];
                handleMoveItemsToFolder(ids, folder.id);
              }
            }}
            style={{ paddingLeft: `${10 + depth * 14}px` }}
            className={`group mx-2 px-2 py-1.5 rounded-lg cursor-pointer text-[13px] flex items-center justify-between transition-colors ${
              isDropTarget
                ? 'bg-[color-mix(in_srgb,var(--mv-primary)_22%,transparent)] text-white ring-1 ring-[var(--mv-primary)]'
                : active
                  ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] text-white font-medium'
                  : 'text-[var(--mv-text-muted)] hover:bg-white/5 hover:text-white'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {hasSub ? (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setCollapsedFolders((prev) => ({ ...prev, [folder.id]: !prev[folder.id] }));
                  }}
                  className="text-[var(--mv-text-muted)] hover:text-white shrink-0"
                >
                  {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </button>
              ) : (
                <span className="w-[13px] shrink-0" />
              )}
              <FolderBadgeIcon
                variant={folder.icon}
                color={folder.color || activeTheme.primary}
                size={15}
                className="shrink-0"
              />
              <span className="truncate">{folder.name}</span>
              {folder.pinHash && (
                <Lock
                  size={11}
                  className={
                    unlockedFolderIds.has(folder.id)
                      ? 'text-[var(--mv-primary)] shrink-0'
                      : 'text-amber-400 shrink-0'
                  }
                />
              )}
            </div>
            {count > 0 && (
              <span className="text-[11px] opacity-60 shrink-0 ml-1">{count}</span>
            )}
          </div>
          {!isCollapsed && renderSidebarTree(folder.id, depth + 1)}
        </div>
      );
    });
  };

  const renderItemViewer = (item: VaultItem) => {
    if (!session) return null;
    if (item.kind === 'file' && item.file) {
      const vKind = classifyFileViewer(item);
      switch (vKind) {
        case 'photo-book':
          return (
            <PhotoBookViewer
              item={item}
              albumPhotos={albumPhotosForSelected}
              streamToken={session.streamToken}
              focusMode={focusMode}
              onToggleFocusMode={() => setFocusMode((v) => !v)}
              onSelectPhoto={(p) => openItemById(p.id)}
              onUpdateCaption={handleUpdateCaption}
            />
          );
        case 'pdf-book':
          return (
            <PdfBookViewer
              item={item}
              bookmarks={manifest?.pdfBookmarks[item.id] || []}
              focusMode={focusMode}
              onToggleFocusMode={() => setFocusMode((v) => !v)}
              onToggleBookmark={(page) => handleTogglePdfBookmark(item.id, page)}
            />
          );
        case 'pptx-book':
          return (
            <PptxBookViewer
              item={item}
              focusMode={focusMode}
              onToggleFocusMode={() => setFocusMode((v) => !v)}
            />
          );
        case 'excel-clip':
          return (
            <ExcelClippedViewer
              item={item}
              focusMode={focusMode}
              onToggleFocusMode={() => setFocusMode((v) => !v)}
              onCopyCell={(val) => handleCopySecret(val, 'Cell')}
              onSaveWorkbookBytes={handleSaveFileBytes}
            />
          );
        case 'secret-browser':
          return (
            <SecretBrowserViewer
              item={item}
              focusMode={focusMode}
              onToggleFocusMode={() => setFocusMode((v) => !v)}
              onSaveTextFile={handleSaveTextFile}
            />
          );
        case 'zip-archive':
          return (
            <ZipArchiveViewer
              item={item}
              focusMode={focusMode}
              onToggleFocusMode={() => setFocusMode((v) => !v)}
            />
          );
        case 'notebook':
          return <NotebookViewer item={item} onSaveTextFile={handleSaveTextFile} />;
        case 'crt-video':
          return (
            <CrtMediaViewer
              item={item}
              mode="video"
              streamToken={session.streamToken}
              focusMode={focusMode}
              onToggleFocusMode={() => setFocusMode((v) => !v)}
            />
          );
        case 'crt-audio':
          return (
            <CrtMediaViewer
              item={item}
              mode="audio"
              streamToken={session.streamToken}
              focusMode={focusMode}
              onToggleFocusMode={() => setFocusMode((v) => !v)}
            />
          );
        default:
          return (
            <CartridgeViewer
              item={item}
              onExportDecrypted={handleExportDecrypted}
              onCopyText={handleCopySecret}
            />
          );
      }
    }

    if (item.kind === 'link') {
      return (
        <LinkDossierViewer
          item={item}
          onCopyText={handleCopySecret}
          onEdit={() => setStudioModal({ mode: 'edit', kind: 'link', item })}
        />
      );
    }

    return (
      <StructuredCardViewer
        item={item}
        allItems={manifest?.items || []}
        customTemplates={manifest?.customTemplates || []}
        onCopySecret={handleCopySecret}
        onEdit={() => {
          if (item.kind !== 'file') {
            setStudioModal({ mode: 'edit', kind: item.kind as StudioCreationKind, item });
          }
        }}
        onSelectItem={(it) => openItemById(it.id)}
        onUpdateItem={handleSaveItem}
      />
    );
  };

  const subtleMetaForItem = (item: VaultItem) => {
    if (item.kind === 'file' && item.file) {
      return `${formatBytes(item.file.size)} · ${(item.file.extension || 'file').toUpperCase()}`;
    }
    if (item.kind === 'password' && item.password) {
      return item.password.username || item.password.email || item.password.service || 'Account';
    }
    if (item.kind === 'person' && item.person) {
      return item.person.organization || item.person.relationship || 'Person';
    }
    if (item.kind === 'finance' && item.finance) {
      const sign = item.finance.entryType === 'i-owe' ? '-' : item.finance.entryType === 'owed-to-me' ? '+' : '';
      return `${sign}${item.finance.amount} ${item.finance.currency}${item.finance.settled ? ' · Settled' : ''}`;
    }
    if (item.kind === 'link' && item.link) return item.link.url;
    if (item.kind === 'wifi' && item.wifi) return `Wi-Fi · ${item.wifi.ssid || item.wifi.security}`;
    if (item.kind === 'seed' && item.seed) return `Seed · ${item.seed.words.length} words`;
    if (item.kind === 'custom' && item.custom) return 'Custom Card';
    if (item.kind === 'note') return 'Encrypted Note';
    return 'Record';
  };

  const trashCount = manifest?.items.filter((i) => Boolean(i.deletedAt)).length || 0;
  const favCount = manifest?.items.filter((i) => !i.deletedAt && i.favorite).length || 0;
  const currentParentId =
    nav.type === 'folder'
      ? manifest?.folders.find((f) => f.id === nav.folderId)?.parentId ?? null
      : null;

  return (
    <div className="mv-scanlines mv-dot-bg relative h-screen w-screen overflow-hidden flex flex-col bg-[var(--mv-bg)] text-[var(--mv-text)]">
      <MatrixRainCanvas
        theme={activeTheme}
        speed={settings.rainSpeed}
        density={settings.rainDensity}
        intensity={settings.fxIntensity}
        opacity={session ? 0.15 : 0.34}
      />

      {!session ? (
        <LockScreen
          theme={activeTheme}
          lockReason={lockReason}
          onPreviewTheme={(id) => setPreviewThemeId(id)}
          onUnlocked={handleUnlocked}
        />
      ) : (
        <div
          className="relative z-10 flex flex-col h-full w-full"
          onDragEnter={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              dragDepthRef.current += 1;
              setDragActive(true);
            }
          }}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) e.preventDefault();
          }}
          onDragLeave={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
              if (dragDepthRef.current === 0) setDragActive(false);
            }
          }}
          onDrop={handleDropExternal}
        >
          {/* INTEGRATED FRAMELESS DESKTOP TITLE BAR */}
          {!focusMode && (
            <header className="mv-drag mv-matrix-rim relative z-30 h-14 flex items-center justify-between gap-4 pl-4 border-b border-[var(--mv-border)] bg-[color-mix(in_srgb,var(--mv-bg-panel)_90%,transparent)] backdrop-blur-xl shrink-0">
              {/* Brand & Vault Indicator */}
              <div className="mv-no-drag flex items-center gap-3 min-w-0 shrink-0">
                <BrandLogo size={32} />
                <div className="min-w-0">
                  <div className="mv-font-display text-sm font-bold text-white truncate max-w-[180px] leading-tight">
                    {manifest!.name}
                  </div>
                  <button
                    onClick={() => {
                      const next = !settings.screenShieldEnabled;
                      window.mvApi.setScreenShield(next);
                      updateSettings({ screenShieldEnabled: next });
                      retroSfx.click();
                      showToast(next ? 'Screen Shield enabled' : 'Screen Shield paused');
                    }}
                    className="flex items-center gap-1 text-[11px] text-[var(--mv-text-muted)] hover:text-white transition-colors"
                    title="Click to toggle Anti-Screenshot & Anti-AI Screen Shield"
                  >
                    {settings.screenShieldEnabled ? (
                      <>
                        <Shield size={11} className="text-[var(--mv-primary)]" />
                        <span>Protected</span>
                      </>
                    ) : (
                      <>
                        <ShieldOff size={11} className="text-amber-400" />
                        <span>Shield off</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Apple Spotlight Live Search Bar */}
              <SpotlightSearchBar
                query={searchText}
                onQueryChange={(q) => {
                  setSearchText(q);
                  if (selectedItemId && q.trim()) setSelectedItemId(null);
                }}
                items={manifest!.items}
                folders={manifest!.folders}
                onSelectItem={(it) => openItemById(it.id)}
                onSelectFolder={(folder) => openFolderWithPinCheck(folder)}
                onCopySecret={handleCopySecret}
                onOpenCommandPalette={() => setShowPalette(true)}
              />

              {/* Right Controls + Native Window Buttons */}
              <div className="flex items-center h-full shrink-0">
                <div className="mv-no-drag flex items-center gap-2 pr-2">
                  {availableUpdateVersion && nav.type !== 'updates' && (
                    <button
                      type="button"
                      onClick={() => {
                        retroSfx.click();
                        setNav({ type: 'updates' });
                        setSelectedItemId(null);
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-[11px] font-mono hover:bg-emerald-500/25 transition-colors"
                      title="New update ready — click to open Updates"
                    >
                      <Download size={12} className="text-emerald-400" />
                      <span>v{availableUpdateVersion}</span>
                    </button>
                  )}
                  {clipSecondsLeft > 0 && (
                    <button
                      onClick={() => window.mvApi.clearClipboardNow()}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/40 text-amber-200 text-[11px] font-mono hover:bg-amber-500/25 transition-colors"
                      title="Click to wipe clipboard immediately"
                    >
                      <Clock size={12} className="text-amber-400" />
                      <span>Clip {clipSecondsLeft}s</span>
                      <X size={11} />
                    </button>
                  )}
                  <button
                    className="mv-btn mv-btn-primary py-1.5 px-3.5"
                    onClick={() => {
                      retroSfx.click();
                      setStudioModal({ mode: 'create', kind: defaultStudioKindForNav() });
                    }}
                    title="Create new item or folder (Ctrl+N)"
                  >
                    <Plus size={15} strokeWidth={2.4} />
                    <span>New</span>
                  </button>
                  <button
                    className="mv-btn mv-btn-ghost p-2"
                    onClick={() => {
                      retroSfx.click();
                      setSettingsModal({ open: true, tab: 'appearance' });
                    }}
                    title="Settings"
                  >
                    <Settings size={17} />
                  </button>
                  <button
                    className="mv-btn mv-btn-ghost p-2 hover:!text-rose-400"
                    onClick={() => handleLock('manual')}
                    title="Lock Vault (Ctrl+Shift+L)"
                  >
                    <Lock size={16} />
                  </button>
                </div>
                <WindowControls />
              </div>
            </header>
          )}

          {/* WORKSPACE BODY */}
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {/* MODERN TRANSLUCENT LEFT SIDEBAR */}
            {!focusMode && (
              <aside className="w-60 shrink-0 border-r border-[var(--mv-border)] bg-[color-mix(in_srgb,var(--mv-bg-panel)_76%,transparent)] backdrop-blur-xl flex flex-col overflow-hidden">
                <div className="p-2.5 space-y-0.5">
                  <div className="px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)]/75">
                    Vault
                  </div>
                  {[
                    { id: 'home' as const, label: 'Overview', icon: <Home size={15} /> },
                    { id: 'favorites' as const, label: 'Starred', icon: <Star size={15} />, count: favCount },
                    { id: 'passwords' as const, label: 'Passwords', icon: <KeyRound size={15} />, count: stats.passwords },
                    { id: 'finance' as const, label: 'Money & Debt', icon: <Coins size={15} />, count: stats.finance },
                    { id: 'people' as const, label: 'People', icon: <Users size={15} />, count: stats.people },
                    { id: 'notes' as const, label: 'Notes', icon: <StickyNote size={15} />, count: stats.notes },
                    { id: 'chat' as const, label: 'Secret Chat', icon: <MessageSquare size={15} />, count: chatUnreadCount },
                    { id: 'graph' as const, label: 'Intel Map', icon: <Network size={15} /> },
                  ].map((item) => {
                    const active = nav.type === item.id;
                    return (
                      <button
                        key={item.id}
                        onClick={() => {
                          retroSfx.click();
                          setNav({ type: item.id });
                          setSelectedItemId(null);
                          setMultiSelectedIds([]);
                        }}
                        onDragOver={
                          item.id === 'home'
                            ? (e) => {
                                if (e.dataTransfer.types.includes('application/x-mv-item-id')) {
                                  e.preventDefault();
                                  setDragOverFolderId('__ROOT__');
                                }
                              }
                            : undefined
                        }
                        onDragLeave={
                          item.id === 'home'
                            ? () => {
                                if (dragOverFolderId === '__ROOT__') setDragOverFolderId(null);
                              }
                            : undefined
                        }
                        onDrop={
                          item.id === 'home'
                            ? (e) => {
                                const draggedId = e.dataTransfer.getData('application/x-mv-item-id');
                                if (draggedId) {
                                  e.preventDefault();
                                  setDragOverFolderId(null);
                                  const ids = multiSelectedIds.includes(draggedId)
                                    ? multiSelectedIds
                                    : [draggedId];
                                  handleMoveItemsToFolder(ids, null);
                                }
                              }
                            : undefined
                        }
                        className={`w-full text-left px-3 py-2 rounded-lg text-[13px] flex items-center justify-between transition-all ${
                          item.id === 'home' && dragOverFolderId === '__ROOT__'
                            ? 'bg-[color-mix(in_srgb,var(--mv-primary)_22%,transparent)] ring-1 ring-[var(--mv-primary)] text-white'
                            : active
                              ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] text-white font-medium'
                              : 'text-[var(--mv-text-muted)] hover:bg-white/5 hover:text-white'
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <span className={active ? 'text-[var(--mv-primary)]' : ''}>
                            {item.icon}
                          </span>
                          {item.label}
                        </span>
                        {typeof item.count === 'number' && item.count > 0 && (
                          <span className="text-[11px] opacity-60">{item.count}</span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Folders Tree */}
                <div className="px-4 pt-4 pb-2 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)]">
                    Folders
                  </span>
                  <button
                    className="p-1 rounded-md text-[var(--mv-text-muted)] hover:text-white hover:bg-white/10 transition-colors"
                    title="New Folder"
                    onClick={() =>
                      setFolderModal({
                        mode: 'create',
                        parentId: null,
                        name: '',
                        icon: 'folder',
                        color: '#10e87a',
                      })
                    }
                  >
                    <Plus size={14} />
                  </button>
                </div>

                <div className="flex-1 overflow-auto pb-2 space-y-0.5">
                  {renderSidebarTree(null)}
                </div>

                {/* Bottom Utility Links (Sync, Updates, Transfers, Trash) */}
                <div className="p-2.5 border-t border-[var(--mv-border)] space-y-0.5">
                  <button
                    onClick={() => {
                      retroSfx.click();
                      setNav({ type: 'drop' });
                      setSelectedItemId(null);
                      setMultiSelectedIds([]);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg text-[13px] flex items-center justify-between transition-colors ${
                      nav.type === 'drop'
                        ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] text-white font-medium'
                        : 'text-[var(--mv-text-muted)] hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Radio size={15} className={nav.type === 'drop' ? 'text-[var(--mv-primary)]' : ''} />
                      Device Sync
                    </span>
                  </button>
                  <button
                    onClick={() => {
                      retroSfx.click();
                      setNav({ type: 'updates' });
                      setSelectedItemId(null);
                      setMultiSelectedIds([]);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg text-[13px] flex items-center justify-between transition-colors ${
                      nav.type === 'updates'
                        ? 'bg-[color-mix(in_srgb,var(--mv-primary)_14%,transparent)] text-white font-medium'
                        : 'text-[var(--mv-text-muted)] hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Download size={15} className={nav.type === 'updates' ? 'text-[var(--mv-primary)]' : ''} />
                      Updates
                    </span>
                    {availableUpdateVersion && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-emerald-300">
                        v{availableUpdateVersion}
                      </span>
                    )}
                  </button>
                  <button
                    onClick={() => {
                      retroSfx.click();
                      setSettingsModal({ open: true, tab: 'transfers' });
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg text-[13px] text-[var(--mv-text-muted)] hover:text-white hover:bg-white/5 flex items-center justify-between transition-colors"
                  >
                    <span className="flex items-center gap-2.5">
                      <ArrowLeftRight size={15} />
                      Transfers
                    </span>
                    {manifest!.transactions.length > 0 && (
                      <span className="text-[11px] opacity-60">
                        {manifest!.transactions.length}
                      </span>
                    )}
                  </button>
                  <button
                    onClick={() => {
                      retroSfx.click();
                      setNav({ type: 'trash' });
                      setSelectedItemId(null);
                      setMultiSelectedIds([]);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg text-[13px] flex items-center justify-between transition-colors ${
                      nav.type === 'trash'
                        ? 'bg-rose-500/15 text-rose-300 font-medium'
                        : 'text-[var(--mv-text-muted)] hover:text-rose-300 hover:bg-rose-500/10'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Trash2 size={15} />
                      Trash
                    </span>
                    {trashCount > 0 && <span className="text-[11px] opacity-70">{trashCount}</span>}
                  </button>
                </div>
              </aside>
            )}

            {/* MAIN CONTENT STAGE */}
            <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
              <WorkspaceErrorBoundary
                resetKey={`${nav.type}:${nav.type === 'folder' ? nav.folderId : ''}:${selectedItemId || ''}`}
                onReset={() => {
                  setSelectedItemId(null);
                  setNav({ type: 'home' });
                }}
              >
              {selectedItem ? (
                <div className="flex-1 min-h-0 flex flex-col p-3 gap-2.5 overflow-hidden">
                  {/* Sleek Viewer Header Bar */}
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2 mv-glass shrink-0">
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        className="mv-btn mv-btn-ghost py-1.5 px-2.5"
                        onClick={() => {
                          retroSfx.click();
                          setSelectedItemId(null);
                          setFocusMode(false);
                        }}
                      >
                        <ArrowLeft size={15} /> Back
                      </button>
                      <div className="h-5 w-px bg-[var(--mv-border)]" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">
                          {selectedItem.title}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        className={`mv-btn mv-btn-ghost p-2 ${
                          selectedItem.favorite ? '!text-amber-400' : ''
                        }`}
                        onClick={() => handleToggleFavorite(selectedItem.id)}
                        title="Star"
                      >
                        <Star
                          size={15}
                          fill={selectedItem.favorite ? 'currentColor' : 'none'}
                        />
                      </button>
                      {selectedItem.kind === 'file' && selectedItem.file?.originalSourcePath && (
                        <button
                          className="mv-btn py-1.5 px-2.5 text-xs"
                          onClick={() => handleReturnItemToPc(selectedItem.id, false)}
                        >
                          <RotateCcw size={13} /> Return to PC
                        </button>
                      )}
                      {selectedItem.kind === 'file' && (
                        <button
                          className="mv-btn py-1.5 px-2.5 text-xs"
                          onClick={() => handleExportDecrypted(selectedItem.id)}
                        >
                          <Download size={13} /> Export
                        </button>
                      )}
                      <button
                        className="mv-btn mv-btn-ghost p-2"
                        onClick={(e) => openItemContextMenu(e, selectedItem)}
                        title="More options"
                      >
                        <MoreHorizontal size={16} />
                      </button>
                    </div>
                  </div>

                  <div className="flex-1 min-h-0 overflow-hidden">
                    <Suspense fallback={<ViewerLoadingFallback />}>
                      {renderItemViewer(selectedItem)}
                    </Suspense>
                  </div>
                </div>
              ) : nav.type === 'graph' && manifest ? (
                <Suspense fallback={<ViewerLoadingFallback />}>
                  <NeuralGraphView
                    folders={manifest.folders}
                    items={manifest.items}
                    onOpenItem={(it) => openItemById(it.id)}
                    onLinkItems={handleLinkItems}
                    onUnlinkItems={handleUnlinkItems}
                  />
                </Suspense>
              ) : nav.type === 'passwords' && manifest ? (
                <div key="ws-passwords" className="flex-1 min-h-0 flex flex-col overflow-hidden mv-section-enter">
                  <Suspense fallback={<ViewerLoadingFallback />}>
                    <PasswordsWorkspace
                      items={manifest.items}
                      onCopySecret={handleCopySecret}
                      onNewPassword={() => setStudioModal({ mode: 'create', kind: 'password' })}
                      onImportPasswords={async (imported, skipped) => {
                        if (imported.length === 0) {
                          showToast(
                            skipped > 0
                              ? `All ${skipped} CSV logins already exist in vault`
                              : 'No valid login rows found in CSV'
                          );
                          return;
                        }
                        await persistManifest({
                          ...manifest,
                          items: [...imported, ...manifest.items],
                        });
                        showToast(
                          `Encrypted ${imported.length} login${imported.length === 1 ? '' : 's'} from CSV${skipped > 0 ? ` (${skipped} duplicate skipped)` : ''}`
                        );
                      }}
                      onEditItem={(it) =>
                        setStudioModal({ mode: 'edit', kind: 'password', item: it })
                      }
                      onToggleFavorite={handleToggleFavorite}
                      onTrashItem={handleMoveToTrash}
                    />
                  </Suspense>
                </div>
              ) : nav.type === 'finance' && manifest ? (
                <div key="ws-finance" className="flex-1 min-h-0 flex flex-col overflow-hidden mv-section-enter">
                  <Suspense fallback={<ViewerLoadingFallback />}>
                    <FinanceWorkspace
                      items={manifest.items}
                      onCreateItem={handleSaveItem}
                      onUpdateItem={handleSaveItem}
                      onTrashItem={handleMoveToTrash}
                    />
                  </Suspense>
                </div>
              ) : nav.type === 'people' && manifest ? (
                <div key="ws-people" className="flex-1 min-h-0 flex flex-col overflow-hidden mv-section-enter">
                  <Suspense fallback={<ViewerLoadingFallback />}>
                    <PeopleWorkspace
                      items={manifest.items}
                      streamToken={session.streamToken}
                      onCopySecret={handleCopySecret}
                      onNewPerson={() => setStudioModal({ mode: 'create', kind: 'person' })}
                      onEditItem={(it) =>
                        setStudioModal({ mode: 'edit', kind: 'person', item: it })
                      }
                      onUpdateItem={handleSaveItem}
                      onOpenItem={(it) => openItemById(it.id)}
                      onToggleFavorite={handleToggleFavorite}
                      onTrashItem={handleMoveToTrash}
                    />
                  </Suspense>
                </div>
              ) : nav.type === 'favorites' && manifest ? (
                <div key="ws-starred" className="flex-1 min-h-0 flex flex-col overflow-hidden mv-section-enter">
                  <Suspense fallback={<ViewerLoadingFallback />}>
                    <StarredWorkspace
                      items={manifest.items}
                      streamToken={session.streamToken}
                      onOpenItem={(it) => openItemById(it.id)}
                      onCopySecret={handleCopySecret}
                      onToggleFavorite={handleToggleFavorite}
                    />
                  </Suspense>
                </div>
              ) : nav.type === 'notes' && manifest ? (
                <div key="ws-notes" className="flex-1 min-h-0 flex flex-col overflow-hidden mv-section-enter">
                  <Suspense fallback={<ViewerLoadingFallback />}>
                    <NotesWorkspace
                      items={manifest.items}
                      onNewNote={() => setStudioModal({ mode: 'create', kind: 'note' })}
                      onUpdateItem={handleSaveItem}
                      onToggleFavorite={handleToggleFavorite}
                      onTrashItem={handleMoveToTrash}
                    />
                  </Suspense>
                </div>
              ) : nav.type === 'chat' && manifest ? (
                <div key="ws-chat" className="flex-1 min-h-0 flex flex-col overflow-hidden mv-section-enter">
                  <Suspense fallback={<ViewerLoadingFallback />}>
                    <SecretChatWorkspace
                      items={manifest.items}
                      onManifestUpdated={(updated) =>
                        setSession((prev) => (prev ? { ...prev, manifest: updated } : prev))
                      }
                      onToast={showToast}
                    />
                  </Suspense>
                </div>
              ) : nav.type === 'drop' && manifest ? (
                <div key="ws-drop" className="flex-1 min-h-0 flex flex-col overflow-hidden mv-section-enter">
                  <Suspense fallback={<ViewerLoadingFallback />}>
                    <MvDropWorkspace
                      folders={manifest.folders}
                      items={manifest.items}
                      trustedPeers={settings.trustedPeers || []}
                      preselectedItemIds={dropPreselect.itemIds}
                      preselectedFolderIds={dropPreselect.folderIds}
                      onManifestUpdated={(updated) =>
                        setSession((prev) => (prev ? { ...prev, manifest: updated } : prev))
                      }
                      onCopySecret={handleCopySecret}
                      onToast={showToast}
                    />
                  </Suspense>
                </div>
              ) : nav.type === 'updates' && manifest ? (
                <div key="ws-updates" className="flex-1 min-h-0 flex flex-col overflow-hidden mv-section-enter">
                  <Suspense fallback={<ViewerLoadingFallback />}>
                    <UpdatesWorkspace
                      settings={settings}
                      onUpdateSettings={updateSettings}
                      onUpdateFound={(ver) => setAvailableUpdateVersion(ver)}
                      onOpenPatchNotes={() => setPatchNotesModal({ open: true, auto: false })}
                      onToast={showToast}
                    />
                  </Suspense>
                </div>
              ) : (
                <div
                  key={`ws-${nav.type}-${nav.type === 'folder' ? nav.folderId : 'root'}`}
                  className="flex-1 min-h-0 flex flex-col overflow-hidden mv-section-enter"
                  onContextMenu={openWorkspaceContextMenu}
                >
                  {/* Bulk Selection Bar */}
                  {multiSelectedIds.length > 0 && (
                    <div className="flex items-center justify-between gap-2 px-6 py-2.5 border-b border-[var(--mv-primary)] bg-[color-mix(in_srgb,var(--mv-primary)_12%,black)] shrink-0">
                      <span className="text-xs font-semibold text-white">
                        {multiSelectedIds.length} selected
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          className="mv-btn py-1 px-2.5 text-xs"
                          onClick={() =>
                            setMoveItemsModal({
                              itemIds: multiSelectedIds,
                              currentFolderId: activeFolderId,
                            })
                          }
                        >
                          <FolderIcon size={13} /> Move
                        </button>
                        <button
                          className="mv-btn py-1 px-2.5 text-xs"
                          onClick={() => handleBulkStar(multiSelectedIds)}
                        >
                          <Star size={13} /> Star
                        </button>
                        <button
                          className="mv-btn py-1 px-2.5 text-xs"
                          onClick={() => setBulkTagModal({ itemIds: multiSelectedIds, tag: '' })}
                        >
                          <Tag size={13} /> Tag
                        </button>
                        <button
                          className="mv-btn mv-btn-danger py-1 px-2.5 text-xs"
                          onClick={() => handleBulkTrash(multiSelectedIds)}
                        >
                          <Trash2 size={13} /> Trash
                        </button>
                        <button
                          className="mv-btn mv-btn-ghost py-1 px-2 text-xs"
                          onClick={() => setMultiSelectedIds([])}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Clean Breadcrumb + View Controls */}
                  <div className="flex items-center justify-between gap-3 px-6 py-3.5 border-b border-[var(--mv-border)] shrink-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {nav.type === 'folder' && (
                        <button
                          className="mv-btn mv-btn-ghost p-1.5 mr-1"
                          onClick={() => {
                            retroSfx.click();
                            setNav(
                              currentParentId
                                ? { type: 'folder', folderId: currentParentId }
                                : { type: 'home' }
                            );
                          }}
                          title="Go up"
                        >
                          <ArrowLeft size={15} />
                        </button>
                      )}
                      <button
                        className={`mv-font-display text-base transition-colors ${
                          nav.type !== 'folder'
                            ? 'font-bold text-white'
                            : 'font-medium text-[var(--mv-text-muted)] hover:text-white'
                        }`}
                        onClick={() => setNav({ type: 'home' })}
                      >
                        {nav.type === 'favorites'
                          ? 'Starred'
                          : nav.type === 'passwords'
                            ? 'Passwords'
                            : nav.type === 'people'
                              ? 'People'
                              : nav.type === 'trash'
                                ? 'Trash'
                                : 'Overview'}
                      </button>
                      {nav.type === 'folder' &&
                        folderBreadcrumb.map((f, idx) => (
                          <React.Fragment key={f.id}>
                            <ChevronRight size={15} className="text-[var(--mv-text-muted)] shrink-0" />
                            <button
                              onClick={() => setNav({ type: 'folder', folderId: f.id })}
                              className={`mv-font-display text-base truncate max-w-[200px] transition-colors ${
                                idx === folderBreadcrumb.length - 1
                                  ? 'font-bold text-white'
                                  : 'font-medium text-[var(--mv-text-muted)] hover:text-white'
                              }`}
                            >
                              {f.name}
                            </button>
                          </React.Fragment>
                        ))}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {nav.type !== 'passwords' && nav.type !== 'people' && (
                        <select
                          className="mv-input py-1.5 px-2.5 text-xs"
                          value={kindFilter}
                          onChange={(e) => setKindFilter(e.target.value as 'all' | VaultItemKind)}
                        >
                          <option value="all">All types</option>
                          <option value="file">Files</option>
                          <option value="person">People</option>
                          <option value="password">Passwords</option>
                          <option value="note">Notes</option>
                          <option value="link">Links</option>
                          <option value="custom">Custom</option>
                        </select>
                      )}

                      <select
                        className="mv-input py-1.5 px-2.5 text-xs"
                        value={sortMode}
                        onChange={(e) => setSortMode(e.target.value as SortMode)}
                      >
                        <option value="newest">Newest</option>
                        <option value="name">Name A–Z</option>
                        <option value="size">Largest</option>
                      </select>

                      <div className="flex rounded-lg border border-[var(--mv-border)] overflow-hidden bg-black/30">
                        <button
                          className={`p-1.5 transition-colors ${
                            viewLayout === 'grid'
                              ? 'bg-white/10 text-white'
                              : 'text-[var(--mv-text-muted)] hover:text-white'
                          }`}
                          onClick={() => setViewLayout('grid')}
                          title="Grid view"
                        >
                          <LayoutGrid size={15} />
                        </button>
                        <button
                          className={`p-1.5 border-l border-[var(--mv-border)] transition-colors ${
                            viewLayout === 'list'
                              ? 'bg-white/10 text-white'
                              : 'text-[var(--mv-text-muted)] hover:text-white'
                          }`}
                          onClick={() => setViewLayout('list')}
                          title="List view"
                        >
                          <List size={15} />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* MAIN EXPLORER CANVAS */}
                  <div className="flex-1 overflow-auto px-6 py-5 space-y-7">
                    {/* QUIET INLINE VAULT STRIP (Zero dashboard slop — folders & items own the viewport) */}
                    {nav.type === 'home' && !searchText.trim() && kindFilter === 'all' && (
                      <section className="space-y-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-white/[0.07]">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            {[
                              { label: 'Files', value: stats.files, onClick: () => setKindFilter('file') },
                              { label: 'Passwords', value: stats.passwords, onClick: () => setNav({ type: 'passwords' }) },
                              { label: 'People', value: stats.people, onClick: () => setNav({ type: 'people' }) },
                              { label: 'Notes', value: stats.notes, onClick: () => setNav({ type: 'notes' }) },
                            ].map((stat) => (
                              <button
                                key={stat.label}
                                onClick={() => {
                                  retroSfx.click();
                                  stat.onClick();
                                }}
                                className="px-3 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.07] hover:border-white/20 hover:bg-white/[0.06] transition-colors flex items-center gap-2"
                              >
                                <span className="font-mono font-semibold text-white tabular-nums">
                                  {stat.value}
                                </span>
                                <span className="text-[var(--mv-text-muted)]">{stat.label}</span>
                              </button>
                            ))}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              className="mv-btn py-1.5 px-3 text-xs"
                              onClick={() => {
                                retroSfx.click();
                                setIntakeTargetFolderId(null);
                                setShowIntakeModal(true);
                              }}
                            >
                              <ArrowDownToLine size={13} /> Import
                            </button>
                            <button
                              className="mv-btn py-1.5 px-3 text-xs"
                              onClick={() => {
                                retroSfx.click();
                                setDropPreselect({ itemIds: [], folderIds: [] });
                                setNav({ type: 'drop' });
                              }}
                            >
                              <Radio size={13} className="text-[var(--mv-primary)]" /> Sync
                            </button>
                          </div>
                        </div>

                        {/* Recently Opened Quick-Resume Strip */}
                        {manifest!.recentItemIds.length > 0 && (() => {
                          const recentItems = manifest!.recentItemIds
                            .map((rid) => manifest!.items.find((i) => !i.deletedAt && i.id === rid))
                            .filter((x): x is VaultItem => Boolean(x))
                            .slice(0, 5);
                          if (recentItems.length === 0) return null;
                          return (
                            <div className="flex items-center gap-2 overflow-x-auto mv-no-scrollbar">
                              <span className="text-[11px] font-medium text-[var(--mv-text-muted)] shrink-0 mr-0.5">
                                Recent
                              </span>
                              {recentItems.map((ri) => {
                                const vis = getItemVisual(
                                  ri.kind,
                                  ri.kind === 'file' ? classifyFileViewer(ri) : undefined,
                                  13
                                );
                                return (
                                  <button
                                    key={ri.id}
                                    onClick={() => openItemById(ri.id)}
                                    className="px-2.5 py-1 rounded-lg bg-white/[0.03] border border-white/[0.07] hover:border-white/20 flex items-center gap-1.5 text-xs text-white shrink-0 transition-colors"
                                  >
                                    <span style={{ color: vis.color }}>{vis.icon}</span>
                                    <span className="max-w-[160px] truncate">{ri.title}</span>
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })()}
                      </section>
                    )}

                    {/* VISUAL GUI FOLDER CARDS */}
                    {canvasFolders.length > 0 && (
                      <section className="space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--mv-text-muted)]">
                            Folders
                          </span>
                          <button
                            className="text-xs font-medium text-[var(--mv-primary)] hover:underline inline-flex items-center gap-1"
                            onClick={() =>
                              setFolderModal({
                                mode: 'create',
                                parentId: activeFolderId,
                                name: '',
                                icon: 'folder',
                                color: '#10e87a',
                              })
                            }
                          >
                            <FolderPlus size={13} /> New Folder
                          </button>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
                          {canvasFolders.map((folder) => {
                            const count = countItemsRecursive(folder.id);
                            const isDrop = dragOverFolderId === folder.id;
                            const accent = folder.color || activeTheme.primary;
                            return (
                              <div
                                key={folder.id}
                                onClick={() => openFolderWithPinCheck(folder)}
                                onContextMenu={(e) => openFolderContextMenu(e, folder)}
                                onDragOver={(e) => {
                                  if (e.dataTransfer.types.includes('application/x-mv-item-id')) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setDragOverFolderId(folder.id);
                                  }
                                }}
                                onDragLeave={() => {
                                  if (dragOverFolderId === folder.id) setDragOverFolderId(null);
                                }}
                                onDrop={(e) => {
                                  const draggedId = e.dataTransfer.getData(
                                    'application/x-mv-item-id'
                                  );
                                  if (draggedId) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setDragOverFolderId(null);
                                    const ids = multiSelectedIds.includes(draggedId)
                                      ? multiSelectedIds
                                      : [draggedId];
                                    handleMoveItemsToFolder(ids, folder.id);
                                  }
                                }}
                                className={`group mv-folder-tile p-3.5 cursor-pointer flex items-center justify-between gap-3 ${
                                  isDrop ? 'ring-2 ring-[var(--mv-primary)]' : ''
                                }`}
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <div
                                    className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                                    style={{
                                      backgroundColor: `color-mix(in srgb, ${accent} 16%, transparent)`,
                                      color: accent,
                                    }}
                                  >
                                    <FolderBadgeIcon
                                      variant={folder.icon}
                                      color={accent}
                                      size={20}
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-[13px] font-semibold text-white truncate flex items-center gap-1.5">
                                      <span className="truncate">{folder.name}</span>
                                      {folder.pinHash && (
                                        <Lock
                                          size={12}
                                          className={
                                            unlockedFolderIds.has(folder.id)
                                              ? 'text-[var(--mv-primary)] shrink-0'
                                              : 'text-amber-400 shrink-0'
                                          }
                                        />
                                      )}
                                    </div>
                                    <div className="text-[11px] text-[var(--mv-text-muted)]">
                                      {count} {count === 1 ? 'item' : 'items'}
                                    </div>
                                  </div>
                                </div>
                                <button
                                  onClick={(e) => openFolderContextMenu(e, folder)}
                                  className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-[var(--mv-text-muted)] hover:text-white hover:bg-white/10 transition-all"
                                  title="Options"
                                >
                                  <MoreHorizontal size={15} />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    )}

                    {/* FILES & ITEMS */}
                    <section className="space-y-3">
                      {canvasFolders.length > 0 && visibleItems.length > 0 && (
                        <div className="text-xs font-semibold uppercase tracking-wider text-[var(--mv-text-muted)]">
                          Items
                        </div>
                      )}

                      {visibleItems.length === 0 ? (
                        canvasFolders.length === 0 ? (
                          <div className="py-16 px-6 rounded-2xl flex flex-col items-center justify-center text-center border border-dashed border-[var(--mv-border)] bg-black/20">
                            <BrandLogo size={54} className="mb-4 opacity-90" />
                            <div className="mv-font-display text-base font-bold text-white mb-1">
                              {nav.type === 'trash'
                                ? 'Trash is empty'
                                : searchText
                                  ? 'No matching items'
                                  : 'Nothing here yet'}
                            </div>
                            <div className="text-xs text-[var(--mv-text-muted)] mb-5 max-w-sm">
                              {nav.type === 'trash'
                                ? 'Deleted items stay here until you permanently remove them.'
                                : 'Drop any file or folder right onto this window, or click New to create notes, sheets, contacts, or passwords.'}
                            </div>
                            {nav.type !== 'trash' && (
                              <button
                                className="mv-btn mv-btn-primary"
                                onClick={() =>
                                  setStudioModal({
                                    mode: 'create',
                                    kind: defaultStudioKindForNav(),
                                  })
                                }
                              >
                                <Plus size={15} /> Add to Vault
                              </button>
                            )}
                          </div>
                        ) : null
                      ) : viewLayout === 'list' ? (
                        <div className="rounded-xl border border-[var(--mv-border)] bg-black/25 divide-y divide-[var(--mv-border)] overflow-hidden">
                          {visibleItems.map((it) => {
                            const visual = getItemVisual(
                              it.kind,
                              it.kind === 'file' ? classifyFileViewer(it) : undefined,
                              16
                            );
                            const isMulti = multiSelectedIds.includes(it.id);
                            return (
                              <div
                                key={it.id}
                                draggable
                                onMouseEnter={() => setHoveredItemId(it.id)}
                                onMouseLeave={() =>
                                  setHoveredItemId((cur) => (cur === it.id ? null : cur))
                                }
                                onDragStart={(e) => {
                                  e.dataTransfer.setData('application/x-mv-item-id', it.id);
                                }}
                                onClick={(e) => {
                                  if (e.ctrlKey || e.metaKey) {
                                    e.preventDefault();
                                    toggleMultiSelect(it.id);
                                    return;
                                  }
                                  retroSfx.click();
                                  openItemById(it.id);
                                }}
                                onContextMenu={(e) => openItemContextMenu(e, it)}
                                className={`group px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                                  isMulti
                                    ? 'bg-[color-mix(in_srgb,var(--mv-primary)_16%,transparent)]'
                                    : 'hover:bg-white/5'
                                }`}
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <div
                                    className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                                    style={{ backgroundColor: visual.bgTint, color: visual.color }}
                                  >
                                    {visual.icon}
                                  </div>
                                  <span className="text-[13px] font-medium text-white truncate">
                                    {it.title}
                                  </span>
                                </div>
                                <div className="flex items-center gap-3 text-xs text-[var(--mv-text-muted)] shrink-0">
                                  <span>{subtleMetaForItem(it)}</span>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleToggleFavorite(it.id);
                                    }}
                                    className={it.favorite ? 'text-amber-400' : 'opacity-0 group-hover:opacity-100'}
                                  >
                                    <Star size={14} fill={it.favorite ? 'currentColor' : 'none'} />
                                  </button>
                                  <button
                                    onClick={(e) => openItemContextMenu(e, it)}
                                    className="p-1 rounded hover:bg-white/10 hover:text-white"
                                  >
                                    <MoreHorizontal size={15} />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                          {visibleItems.map((it) => {
                            const vKind = it.kind === 'file' ? classifyFileViewer(it) : undefined;
                            const isPhoto = vKind === 'photo-book' && Boolean(it.file);
                            const visual = getItemVisual(it.kind, vKind, 18);
                            const isMulti = multiSelectedIds.includes(it.id);

                            return (
                              <div
                                key={it.id}
                                draggable
                                onMouseEnter={() => setHoveredItemId(it.id)}
                                onMouseLeave={() =>
                                  setHoveredItemId((cur) => (cur === it.id ? null : cur))
                                }
                                onDragStart={(e) => {
                                  e.dataTransfer.setData('application/x-mv-item-id', it.id);
                                }}
                                onClick={(e) => {
                                  if (e.ctrlKey || e.metaKey) {
                                    e.preventDefault();
                                    toggleMultiSelect(it.id);
                                    return;
                                  }
                                  retroSfx.click();
                                  openItemById(it.id);
                                }}
                                onContextMenu={(e) => openItemContextMenu(e, it)}
                                className={`group mv-pixel-card overflow-hidden cursor-pointer flex flex-col justify-between ${
                                  isMulti ? 'ring-2 ring-[var(--mv-primary)]' : ''
                                }`}
                              >
                                {/* UNIFORM 124px VISUAL PREVIEW HEADER FOR SYMMETRICAL APPLE GRID */}
                                {isPhoto && it.file ? (
                                  <div className="w-full h-32 bg-black/70 overflow-hidden relative border-b border-white/5">
                                    <img
                                      src={buildStreamUrl(
                                        it.file.blobId,
                                        session.streamToken,
                                        it.file.mimeType
                                      )}
                                      alt={it.title}
                                      loading="lazy"
                                      draggable={false}
                                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                                    />
                                    <span className="absolute top-2 left-2 text-[10px] font-mono px-2 py-0.5 rounded-md bg-black/70 backdrop-blur-md text-white/90 border border-white/10">
                                      {visual.label}
                                    </span>
                                  </div>
                                ) : (
                                  <div
                                    className="w-full h-32 relative flex items-center justify-center border-b border-white/5 overflow-hidden"
                                    style={{
                                      background: `radial-gradient(circle at 50% 40%, ${visual.bgTint} 0%, rgba(5, 10, 8, 0.85) 75%)`,
                                    }}
                                  >
                                    <div
                                      className="w-12 h-12 rounded-2xl flex items-center justify-center border border-white/10 shadow-lg transition-transform duration-200 group-hover:scale-105"
                                      style={{
                                        backgroundColor: visual.bgTint,
                                        color: visual.color,
                                      }}
                                    >
                                      {visual.icon}
                                    </div>
                                    <span className="absolute top-2 left-2 text-[10px] font-mono px-2 py-0.5 rounded-md bg-black/55 text-[var(--mv-text-muted)] border border-white/10">
                                      {visual.label}
                                    </span>
                                  </div>
                                )}

                                <div className="p-3.5 flex items-center justify-between gap-2.5">
                                  <div className="min-w-0">
                                    <div className="text-[13px] font-semibold text-white truncate">
                                      {it.title}
                                    </div>
                                    <div className="text-[11px] text-[var(--mv-text-muted)] truncate mt-0.5">
                                      {subtleMetaForItem(it)}
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-0.5 shrink-0">
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        retroSfx.click();
                                        setQuickLookItem(it);
                                      }}
                                      className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-[var(--mv-text-muted)] hover:text-[var(--mv-primary)] hover:bg-white/10 transition-all"
                                      title="Quick Look (Space)"
                                    >
                                      <Eye size={14} />
                                    </button>
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleToggleFavorite(it.id);
                                      }}
                                      className={`p-1 rounded-md transition-all ${
                                        it.favorite
                                          ? 'text-amber-400'
                                          : 'opacity-0 group-hover:opacity-100 text-[var(--mv-text-muted)] hover:text-white'
                                      }`}
                                    >
                                      <Star
                                        size={14}
                                        fill={it.favorite ? 'currentColor' : 'none'}
                                      />
                                    </button>
                                    <button
                                      onClick={(e) => openItemContextMenu(e, it)}
                                      className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-[var(--mv-text-muted)] hover:text-white hover:bg-white/10 transition-all"
                                      title="Options"
                                    >
                                      <MoreHorizontal size={15} />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              )}
              </WorkspaceErrorBoundary>
            </main>
          </div>

          {/* CANCELLABLE DRAG & DROP OVERLAY */}
          {dragActive && (
            <div
              onClick={clearExternalDrag}
              className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex flex-col items-center justify-center p-6"
            >
              <div className="mv-glass p-10 flex flex-col items-center text-center max-w-md border-dashed border-2 border-[var(--mv-primary)]">
                <BrandLogo size={60} className="mb-4" />
                <div className="mv-font-display text-lg font-bold text-white">
                  Drop files or folders to encrypt
                </div>
                <div className="text-xs text-[var(--mv-text-muted)] mt-1.5">
                  Your original files stay untouched on your PC.
                </div>
                <button
                  type="button"
                  className="mv-btn mt-6"
                  onClick={(e) => {
                    e.stopPropagation();
                    clearExternalDrag();
                  }}
                >
                  Cancel (Esc)
                </button>
              </div>
            </div>
          )}

          {/* CONTEXT MENU */}
          {contextMenu && (
            <ContextMenu
              x={contextMenu.x}
              y={contextMenu.y}
              title={contextMenu.title}
              items={contextMenu.items}
              onClose={() => setContextMenu(null)}
            />
          )}

          {/* SYSTEMATIC CREATION & EDIT STUDIO (Ctrl+N) */}
          {studioModal && manifest && (
            <CreationStudioModal
              mode={studioModal.mode}
              initialKind={studioModal.kind}
              existingItem={studioModal.item}
              activeFolderId={activeFolderId}
              folders={manifest.folders}
              customTemplates={manifest.customTemplates}
              onSaveItem={handleSaveItem}
              onCreateSpreadsheet={handleCreateSpreadsheet}
              onCreateHtmlPage={handleCreateHtmlPage}
              onCreateFolder={handleCreateFolderFromStudio}
              onLaunchIntake={(targetId) => {
                setIntakeTargetFolderId(targetId);
                setShowIntakeModal(true);
              }}
              onCreateTemplate={async (tpl: CustomTemplate) => {
                await persistManifest({
                  ...manifest,
                  customTemplates: [...manifest.customTemplates, tpl],
                });
                showToast(`Created template "${tpl.name}"`);
              }}
              onClose={() => setStudioModal(null)}
            />
          )}

          {/* SPACEBAR QUICK LOOK */}
          {quickLookItem && session && (
            <QuickLookModal
              item={quickLookItem}
              streamToken={session.streamToken}
              onOpenFull={(it) => openItemById(it.id)}
              onCopySecret={handleCopySecret}
              onToggleFavorite={handleToggleFavorite}
              onClose={() => setQuickLookItem(null)}
            />
          )}

          {/* FOLDER PIN LOCK MODAL */}
          {folderPinModal && (
            <FolderPinModal
              mode={folderPinModal.mode}
              folder={folderPinModal.folder}
              onUnlocked={(fid) => {
                setUnlockedFolderIds((prev) => new Set(prev).add(fid));
                setNav({ type: 'folder', folderId: fid });
                setSelectedItemId(null);
                setMultiSelectedIds([]);
                setFocusMode(false);
              }}
              onSavePinHash={handleSaveFolderPinHash}
              onClose={() => setFolderPinModal(null)}
            />
          )}

          {/* CREATE / EDIT FOLDER MODAL */}
          {folderModal && (
            <div
              className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
              onClick={() => setFolderModal(null)}
            >
              <form
                onSubmit={handleFolderModalSubmit}
                onClick={(e) => e.stopPropagation()}
                className="mv-glass w-full max-w-md p-6 space-y-4 mv-fade-in"
              >
                <div className="mv-font-display text-base font-bold text-white">
                  {folderModal.mode === 'rename' ? 'Customize Folder' : 'New Folder'}
                </div>

                <input
                  className="mv-input w-full"
                  placeholder="Folder name..."
                  value={folderModal.name}
                  onChange={(e) => setFolderModal({ ...folderModal, name: e.target.value })}
                  autoFocus
                  required
                />

                <div className="space-y-2">
                  <div className="text-xs text-[var(--mv-text-muted)]">Color</div>
                  <div className="flex items-center gap-2">
                    {FOLDER_COLORS.map((c) => (
                      <button
                        type="button"
                        key={c.label}
                        onClick={() => setFolderModal({ ...folderModal, color: c.value })}
                        title={c.label}
                        className={`w-6 h-6 rounded-full transition-transform ${
                          folderModal.color === c.value
                            ? 'scale-125 ring-2 ring-white ring-offset-2 ring-offset-black'
                            : 'opacity-75 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: c.value }}
                      />
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs text-[var(--mv-text-muted)]">Icon</div>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        'folder',
                        'people',
                        'keys',
                        'docs',
                        'photos',
                        'video',
                        'links',
                        'shield',
                      ] as FolderIconId[]
                    ).map((ic) => (
                      <button
                        type="button"
                        key={ic}
                        onClick={() => setFolderModal({ ...folderModal, icon: ic })}
                        className={`mv-btn py-1.5 px-2.5 text-xs capitalize ${
                          folderModal.icon === ic ? 'mv-btn-primary' : ''
                        }`}
                      >
                        <FolderBadgeIcon variant={ic} size={14} />
                        {ic}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    className="mv-btn mv-btn-ghost"
                    onClick={() => setFolderModal(null)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="mv-btn mv-btn-primary">
                    {folderModal.mode === 'rename' ? 'Save' : 'Create'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* RENAME ITEM */}
          {renameItemModal && (
            <div
              className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
              onClick={() => setRenameItemModal(null)}
            >
              <form
                onSubmit={handleRenameItemSubmit}
                onClick={(e) => e.stopPropagation()}
                className="mv-glass w-full max-w-md p-6 space-y-4 mv-fade-in"
              >
                <div className="mv-font-display text-base font-bold text-white">Rename</div>
                <input
                  className="mv-input w-full"
                  value={renameItemModal.title}
                  onChange={(e) =>
                    setRenameItemModal({ ...renameItemModal, title: e.target.value })
                  }
                  autoFocus
                  required
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    className="mv-btn mv-btn-ghost"
                    onClick={() => setRenameItemModal(null)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="mv-btn mv-btn-primary">
                    Save
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* BULK ADD TAG */}
          {bulkTagModal && (
            <div
              className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
              onClick={() => setBulkTagModal(null)}
            >
              <form
                onSubmit={handleBulkAddTag}
                onClick={(e) => e.stopPropagation()}
                className="mv-glass w-full max-w-md p-6 space-y-4 mv-fade-in"
              >
                <div className="mv-font-display text-base font-bold text-white">
                  Add Tag ({bulkTagModal.itemIds.length} items)
                </div>
                <input
                  className="mv-input w-full"
                  placeholder="Tag name..."
                  value={bulkTagModal.tag}
                  onChange={(e) => setBulkTagModal({ ...bulkTagModal, tag: e.target.value })}
                  autoFocus
                  required
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    className="mv-btn mv-btn-ghost"
                    onClick={() => setBulkTagModal(null)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="mv-btn mv-btn-primary">
                    Apply
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* MOVE ITEM(S) */}
          {moveItemsModal && manifest && (
            <div
              className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
              onClick={() => setMoveItemsModal(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="mv-glass w-full max-w-md p-6 space-y-4 mv-fade-in"
              >
                <div className="mv-font-display text-base font-bold text-white">Move to Folder</div>
                <div className="max-h-64 overflow-auto space-y-1.5">
                  <button
                    className={`w-full text-left mv-btn justify-start ${
                      moveItemsModal.currentFolderId === null ? 'mv-btn-primary' : ''
                    }`}
                    onClick={() => {
                      handleMoveItemsToFolder(moveItemsModal.itemIds, null);
                      setMoveItemsModal(null);
                    }}
                  >
                    <Home size={14} /> Overview (Root)
                  </button>
                  {manifest.folders
                    .filter((f) => !f.deletedAt)
                    .map((f) => (
                      <button
                        key={f.id}
                        className={`w-full text-left mv-btn justify-start ${
                          moveItemsModal.currentFolderId === f.id ? 'mv-btn-primary' : ''
                        }`}
                        onClick={() => {
                          handleMoveItemsToFolder(moveItemsModal.itemIds, f.id);
                          setMoveItemsModal(null);
                        }}
                      >
                        <FolderBadgeIcon variant={f.icon} color={f.color} size={14} /> {f.name}
                      </button>
                    ))}
                </div>
                <div className="flex justify-end">
                  <button
                    className="mv-btn mv-btn-ghost"
                    onClick={() => setMoveItemsModal(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* PC VAULT INTAKE */}
          {showIntakeModal && manifest && (
            <VaultIntakeModal
              folders={manifest.folders}
              defaultFolderId={intakeTargetFolderId}
              onExecute={handleImportPaths}
              onClose={() => setShowIntakeModal(false)}
            />
          )}

          {/* WINDOWS VISUAL PATCH NOTES (Auto-shown once after update + anytime via Updates > What's New) */}
          {patchNotesModal.open && manifest && (
            <PatchNotesModal
              autoOpened={patchNotesModal.auto}
              onClose={() => {
                try {
                  window.localStorage.setItem('mv_last_seen_patch_notes_win', MV_CURRENT_VERSION);
                } catch {
                  // Ignore
                }
                setPatchNotesModal({ open: false, auto: false });
              }}
            />
          )}

          {/* COMMAND PALETTE */}
          {showPalette && manifest && (
            <CommandPalette
              items={manifest.items}
              folders={manifest.folders}
              onSelectItem={(it) => openItemById(it.id)}
              onSelectFolder={(fid) => {
                if (!fid) {
                  setNav({ type: 'home' });
                  setSelectedItemId(null);
                  return;
                }
                const folder = manifest.folders.find((f) => f.id === fid);
                if (folder) openFolderWithPinCheck(folder);
              }}
              onAction={(act) => {
                if (act === 'import') {
                  setIntakeTargetFolderId(activeFolderId);
                  setShowIntakeModal(true);
                } else if (act === 'graph') {
                  setNav({ type: 'graph' });
                  setSelectedItemId(null);
                } else if (act === 'logs') setSettingsModal({ open: true, tab: 'transfers' });
                else if (act === 'theme') setSettingsModal({ open: true, tab: 'appearance' });
                else if (act === 'security') setSettingsModal({ open: true, tab: 'privacy' });
                else if (act === 'stealth') window.mvApi.hideToTray();
                else if (act === 'lock') handleLock('manual');
                else if (act === 'new-password')
                  setStudioModal({ mode: 'create', kind: 'password' });
                else if (act === 'new-person') setStudioModal({ mode: 'create', kind: 'person' });
                else if (act === 'new-note') setStudioModal({ mode: 'create', kind: 'note' });
              }}
              onClose={() => setShowPalette(false)}
            />
          )}

          {/* LAZY-LOADED UNIFIED SETTINGS */}
          {settingsModal.open && manifest && (
            <Suspense fallback={null}>
              <SettingsModal
                initialTab={settingsModal.tab}
                vaultPath={session.vaultPath}
                role={session.role}
                hasDuressSlot={session.hasDuressSlot}
                settings={settings}
                customThemes={manifest.customThemes}
                transactions={manifest.transactions}
                items={manifest.items}
                onUpdateSettings={updateSettings}
                onSaveCustomTheme={async (theme: ThemeConfig) => {
                  await persistManifest({
                    ...manifest,
                    customThemes: [...manifest.customThemes, theme],
                  });
                }}
                onDeleteCustomTheme={async (themeId: string) => {
                  await persistManifest({
                    ...manifest,
                    customThemes: manifest.customThemes.filter((t) => t.id !== themeId),
                    settings:
                      manifest.settings.activeThemeId === themeId
                        ? { ...manifest.settings, activeThemeId: 'phosphor-green' }
                        : manifest.settings,
                  });
                }}
                onDuressConfigured={() =>
                  setSession((prev) => (prev ? { ...prev, hasDuressSlot: true } : prev))
                }
                onReturnTransaction={handleReturnTransaction}
                onClose={() => setSettingsModal((s) => ({ ...s, open: false }))}
              />
            </Suspense>
          )}

          {/* CLEAN TOAST */}
          {toast && (
            <div className="fixed bottom-5 right-5 z-50 mv-glass border-[var(--mv-primary)] px-4 py-2.5 text-xs font-medium text-white mv-fade-in">
              {toast}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
