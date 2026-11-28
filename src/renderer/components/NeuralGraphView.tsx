import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  ExternalLink,
  Folder as FolderIcon,
  GitBranch,
  Hash,
  KeyRound,
  Link2,
  Maximize2,
  Network,
  RotateCcw,
  Search,
  Sparkles,
  Unlink,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { VaultFolder, VaultItem } from '../../shared/types';
import { retroSfx } from '../audio/retroSfx';

interface NeuralGraphViewProps {
  folders: VaultFolder[];
  items: VaultItem[];
  onOpenItem: (item: VaultItem) => void;
  onLinkItems: (sourceId: string, targetId: string, label?: string) => void;
  onUnlinkItems: (sourceId: string, targetId: string) => void;
}

interface GraphNode {
  id: string;
  nodeType: 'folder' | VaultItem['kind'];
  label: string;
  sublabel?: string;
  x: number;
  y: number;
  color: string;
  item?: VaultItem;
  folder?: VaultFolder;
}

interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind: 'link' | 'folder' | 'tag';
  label?: string;
}

const NODE_COLORS: Record<GraphNode['nodeType'], string> = {
  folder: '#10e87a',
  person: '#38bdf8',
  password: '#f59e0b',
  note: '#34d399',
  link: '#60a5fa',
  custom: '#c084fc',
  file: '#2dd4bf',
};

export const NeuralGraphView: React.FC<NeuralGraphViewProps> = ({
  folders,
  items,
  onOpenItem,
  onLinkItems,
  onUnlinkItems,
}) => {
  const activeFolders = useMemo(() => folders.filter((f) => !f.deletedAt), [folders]);
  const activeItems = useMemo(() => items.filter((i) => !i.deletedAt), [items]);

  const [showFolders, setShowFolders] = useState(true);
  const [showTagLinks, setShowTagLinks] = useState(true);
  const [showPulses, setShowPulses] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Connect Mode state
  const [connectMode, setConnectMode] = useState(false);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [pendingConnect, setPendingConnect] = useState<{
    sourceId: string;
    targetId: string;
    label: string;
  } | null>(null);

  // Inspector direct connect dropdown
  const [connectTargetId, setConnectTargetId] = useState('');
  const [connectTargetLabel, setConnectTargetLabel] = useState('');

  // Search fly-to
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);

  // Pan & Zoom camera (world coords centered around 0,0)
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [overrides, setOverrides] = useState<Record<string, { x: number; y: number }>>({});

  // Pointer interaction refs + accurate responsive canvas dimensions
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 1000, h: 640 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setCanvasSize({ w: el.clientWidth || 1000, h: el.clientHeight || 640 });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const dragStateRef = useRef<
    | { type: 'pan'; startX: number; startY: number; origPanX: number; origPanY: number }
    | { type: 'node'; nodeId: string; startX: number; startY: number; origX: number; origY: number }
    | null
  >(null);
  const [isPanning, setIsPanning] = useState(false);

  // Spatial cluster layout: Folders arranged in a spacious outer ring,
  // items orbiting their parent folder cluster (or central core if unfoldered)
  const { nodes, edges } = useMemo(() => {
    const outNodes: GraphNode[] = [];
    const outEdges: GraphEdge[] = [];

    const folderMap = new Map(activeFolders.map((f) => [f.id, f]));
    const itemsByFolder = new Map<string, VaultItem[]>();
    const rootItems: VaultItem[] = [];

    for (const it of activeItems) {
      if (it.folderId && folderMap.has(it.folderId)) {
        const arr = itemsByFolder.get(it.folderId) || [];
        arr.push(it);
        itemsByFolder.set(it.folderId, arr);
      } else {
        rootItems.push(it);
      }
    }

    const folderCenters = new Map<string, { x: number; y: number }>();
    const fCount = Math.max(1, activeFolders.length);
    const ringRadius = Math.max(270, fCount * 48);

    activeFolders.forEach((f, idx) => {
      const angle = (idx / fCount) * Math.PI * 2 - Math.PI / 2;
      const fx = Math.cos(angle) * ringRadius;
      const fy = Math.sin(angle) * ringRadius;
      const fid = `fld:${f.id}`;
      const ov = overrides[fid];
      const finalPos = ov ? { x: ov.x, y: ov.y } : { x: fx, y: fy };
      folderCenters.set(f.id, finalPos);

      if (showFolders) {
        outNodes.push({
          id: fid,
          nodeType: 'folder',
          label: f.name,
          sublabel: `${(itemsByFolder.get(f.id) || []).length} items`,
          x: finalPos.x,
          y: finalPos.y,
          color: f.color || NODE_COLORS.folder,
          folder: f,
        });
      }
    });

    // Place items orbiting their folder with generous non-overlapping spacing
    activeFolders.forEach((f, fIdx) => {
      const cluster = itemsByFolder.get(f.id) || [];
      const center = folderCenters.get(f.id) || { x: 0, y: 0 };
      const baseAngle = (fIdx / fCount) * Math.PI * 2 - Math.PI / 2;
      cluster.forEach((it, i) => {
        const orbitR = cluster.length <= 4 ? 120 : 138 + Math.floor(i / 6) * 64;
        const spread = (i / Math.max(1, cluster.length)) * Math.PI * 2 + baseAngle;
        const defX = center.x + Math.cos(spread) * orbitR;
        const defY = center.y + Math.sin(spread) * orbitR;
        const ov = overrides[it.id];
        outNodes.push({
          id: it.id,
          nodeType: it.kind,
          label: it.title,
          sublabel:
            it.person?.organization ||
            it.password?.service ||
            it.file?.extension?.toUpperCase() ||
            it.kind,
          x: ov ? ov.x : defX,
          y: ov ? ov.y : defY,
          color: NODE_COLORS[it.kind],
          item: it,
        });

        if (showFolders) {
          outEdges.push({
            id: `fld-edge-${f.id}-${it.id}`,
            from: `fld:${f.id}`,
            to: it.id,
            kind: 'folder',
          });
        }
      });
    });

    // Root items in clean spacious non-overlapping inner ring
    rootItems.forEach((it, idx) => {
      const r = rootItems.length === 1 ? 0 : Math.max(120, rootItems.length * 22) + Math.floor(idx / 8) * 72;
      const angle = (idx / Math.max(1, rootItems.length)) * Math.PI * 2 - Math.PI / 2;
      const defX = Math.cos(angle) * r;
      const defY = Math.sin(angle) * r;
      const ov = overrides[it.id];
      outNodes.push({
        id: it.id,
        nodeType: it.kind,
        label: it.title,
        sublabel:
          it.person?.organization ||
          it.password?.service ||
          it.file?.extension?.toUpperCase() ||
          it.kind,
        x: ov ? ov.x : defX,
        y: ov ? ov.y : defY,
        color: NODE_COLORS[it.kind],
        item: it,
      });
    });

    // Explicit direct intel links (preserving edge labels!)
    const validItemSet = new Set(activeItems.map((i) => i.id));
    const linkEdgeMap = new Map<string, GraphEdge>();

    const upsertDirectLink = (a: string, b: string, label?: string) => {
      if (a === b || !validItemSet.has(a) || !validItemSet.has(b)) return;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      const existing = linkEdgeMap.get(key);
      if (existing) {
        if (!existing.label && label) existing.label = label;
        return;
      }
      linkEdgeMap.set(key, {
        id: `link-${key}`,
        from: a,
        to: b,
        kind: 'link',
        label: label?.trim() || undefined,
      });
    };

    for (const it of activeItems) {
      for (const edge of it.links || []) {
        upsertDirectLink(it.id, edge.targetId, edge.label);
      }
      for (const lid of it.person?.linkedItemIds || []) {
        upsertDirectLink(it.id, lid);
      }
      for (const lid of it.linkedItemIds || []) {
        upsertDirectLink(it.id, lid);
      }
    }
    outEdges.push(...linkEdgeMap.values());

    // Shared tag bridges
    if (showTagLinks) {
      const tagMap = new Map<string, string[]>();
      for (const it of activeItems) {
        for (const t of it.tags) {
          const clean = t.trim().toLowerCase();
          if (!clean) continue;
          const arr = tagMap.get(clean) || [];
          arr.push(it.id);
          tagMap.set(clean, arr);
        }
      }
      for (const [tag, ids] of tagMap.entries()) {
        if (ids.length < 2 || ids.length > 12) continue;
        for (let i = 0; i < ids.length - 1; i++) {
          const pairKey = ids[i] < ids[i + 1] ? `${ids[i]}|${ids[i + 1]}` : `${ids[i + 1]}|${ids[i]}`;
          if (linkEdgeMap.has(pairKey)) continue;
          outEdges.push({
            id: `tag-${tag}-${ids[i]}-${ids[i + 1]}`,
            from: ids[i],
            to: ids[i + 1],
            kind: 'tag',
            label: `#${tag}`,
          });
        }
      }
    }

    return { nodes: outNodes, edges: outEdges };
  }, [activeFolders, activeItems, showFolders, showTagLinks, overrides]);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = selectedId ? nodeMap.get(selectedId) || null : null;

  const connectedIds = useMemo(() => {
    if (!selectedId) return new Set<string>();
    const set = new Set<string>([selectedId]);
    for (const e of edges) {
      if (e.from === selectedId) set.add(e.to);
      if (e.to === selectedId) set.add(e.from);
    }
    return set;
  }, [selectedId, edges]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return nodes
      .filter((n) => `${n.label} ${n.sublabel || ''}`.toLowerCase().includes(q))
      .slice(0, 8);
  }, [nodes, searchQuery]);

  const flyToNode = useCallback((node: GraphNode) => {
    retroSfx.click();
    setSelectedId(node.id);
    setZoom(1.25);
    setPan({ x: -node.x * 1.25, y: -node.y * 1.25 });
    setSearchOpen(false);
    setSearchQuery('');
  }, []);

  const fitToScreen = useCallback(() => {
    retroSfx.click();
    if (nodes.length === 0 || !containerRef.current) {
      setPan({ x: 0, y: 0 });
      setZoom(1);
      return;
    }
    const rect = containerRef.current.getBoundingClientRect();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    const spanX = Math.max(240, maxX - minX + 180);
    const spanY = Math.max(240, maxY - minY + 180);
    const nextZoom = Math.max(0.35, Math.min(1.35, Math.min(rect.width / spanX, rect.height / spanY)));
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    setZoom(nextZoom);
    setPan({ x: -midX * nextZoom, y: -midY * nextZoom });
  }, [nodes]);

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Math.max(0.25, Math.min(2.5, Number((z * factor).toFixed(3)))));
  };

  const handleCanvasPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    dragStateRef.current = {
      type: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
    };
    setIsPanning(true);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const d = dragStateRef.current;
    if (!d) return;
    if (d.type === 'pan') {
      setPan({
        x: d.origPanX + (e.clientX - d.startX),
        y: d.origPanY + (e.clientY - d.startY),
      });
    } else if (d.type === 'node') {
      const dx = (e.clientX - d.startX) / zoom;
      const dy = (e.clientY - d.startY) / zoom;
      setOverrides((prev) => ({
        ...prev,
        [d.nodeId]: { x: d.origX + dx, y: d.origY + dy },
      }));
    }
  };

  const handlePointerUp = () => {
    dragStateRef.current = null;
    setIsPanning(false);
  };

  const handleNodeClick = (node: GraphNode) => {
    retroSfx.click();
    if (connectMode && node.item) {
      if (!connectSourceId) {
        setConnectSourceId(node.id);
        setSelectedId(node.id);
        return;
      }
      if (connectSourceId === node.id) {
        setConnectSourceId(null);
        return;
      }
      setPendingConnect({ sourceId: connectSourceId, targetId: node.id, label: '' });
      return;
    }
    setSelectedId(node.id);
  };

  const confirmPendingConnect = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingConnect) return;
    retroSfx.clipSnap();
    onLinkItems(
      pendingConnect.sourceId,
      pendingConnect.targetId,
      pendingConnect.label.trim() || undefined
    );
    setPendingConnect(null);
    setConnectSourceId(null);
  };

  const explicitLinksForSelected = useMemo(() => {
    if (!selectedNode?.item) return [] as Array<{ item: VaultItem; label?: string }>;
    const map = new Map<string, string | undefined>();
    const sel = selectedNode.item;
    for (const edge of sel.links || []) map.set(edge.targetId, edge.label);
    for (const id of sel.linkedItemIds || []) if (!map.has(id)) map.set(id, undefined);
    for (const id of sel.person?.linkedItemIds || []) if (!map.has(id)) map.set(id, undefined);
    for (const other of activeItems) {
      const revEdge = other.links?.find((e) => e.targetId === sel.id);
      if (revEdge && !map.has(other.id)) map.set(other.id, revEdge.label);
      if (
        (other.linkedItemIds?.includes(sel.id) || other.person?.linkedItemIds?.includes(sel.id)) &&
        !map.has(other.id)
      ) {
        map.set(other.id, undefined);
      }
    }
    return activeItems
      .filter((i) => map.has(i.id))
      .map((item) => ({ item, label: map.get(item.id) }));
  }, [selectedNode, activeItems]);

  // Curved path calculation for smooth Matrix bezier links
  const buildCurve = (ax: number, ay: number, bx: number, by: number, bend = 0.14) => {
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    const dx = bx - ax;
    const dy = by - ay;
    const cx = mx - dy * bend;
    const cy = my + dx * bend;
    const labelX = 0.25 * ax + 0.5 * cx + 0.25 * bx;
    const labelY = 0.25 * ay + 0.5 * cy + 0.25 * by;
    return { path: `M ${ax} ${ay} Q ${cx} ${cy} ${bx} ${by}`, labelX, labelY };
  };

  const directLinkCount = edges.filter((e) => e.kind === 'link').length;

  return (
    <div className="flex flex-col h-full w-full relative overflow-hidden bg-[#040907]">
      {/* TOP FLOATING GLASS COMMAND BAR */}
      <div className="absolute top-3.5 left-4 right-4 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        {/* Left: Title + Search Fly-To */}
        <div className="flex items-center gap-2 pointer-events-auto">
          <div className="mv-glass mv-matrix-rim px-3.5 py-2 flex items-center gap-2.5">
            <Network size={16} className="text-[var(--mv-primary)]" />
            <div>
              <div className="mv-font-display text-xs font-bold text-white leading-tight">
                Intel Map
              </div>
              <div className="text-[10px] font-mono text-[var(--mv-text-muted)]">
                {activeItems.length} nodes · {directLinkCount} links
              </div>
            </div>
          </div>

          <div className="relative">
            <div className="mv-glass px-2.5 py-1.5 flex items-center gap-2 w-56">
              <Search size={13} className="text-[var(--mv-text-muted)] shrink-0" />
              <input
                className="bg-transparent text-xs text-white outline-none w-full placeholder:text-[var(--mv-text-muted)]"
                placeholder="Fly to node..."
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 160)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchMatches[0]) {
                    flyToNode(searchMatches[0]);
                  }
                }}
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="text-[var(--mv-text-muted)] hover:text-white"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {searchOpen && searchMatches.length > 0 && (
              <div className="absolute left-0 top-full mt-1.5 w-64 mv-glass p-1.5 space-y-0.5 z-30 shadow-2xl">
                {searchMatches.map((n) => (
                  <button
                    key={n.id}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      flyToNode(n);
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: n.color }}
                      />
                      <span className="text-white truncate">{n.label}</span>
                    </span>
                    <span className="text-[10px] text-[var(--mv-text-muted)] capitalize shrink-0">
                      {n.nodeType}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Mode Toggles */}
        <div className="flex items-center gap-1.5 pointer-events-auto mv-glass p-1.5">
          <button
            className={`mv-btn py-1 px-2.5 text-xs ${
              connectMode ? 'mv-btn-primary' : 'mv-btn-ghost'
            }`}
            onClick={() => {
              retroSfx.click();
              setConnectMode((v) => !v);
              setConnectSourceId(null);
              setPendingConnect(null);
            }}
          >
            <GitBranch size={13} />
            {connectMode ? 'Connect: Active' : 'Connect Mode'}
          </button>
          <div className="w-px h-4 bg-white/10" />
          <button
            className={`mv-btn py-1 px-2.5 text-xs ${showFolders ? 'bg-white/10 text-white' : 'mv-btn-ghost'}`}
            onClick={() => setShowFolders((v) => !v)}
          >
            <FolderIcon size={13} /> Folders
          </button>
          <button
            className={`mv-btn py-1 px-2.5 text-xs ${showTagLinks ? 'bg-white/10 text-white' : 'mv-btn-ghost'}`}
            onClick={() => setShowTagLinks((v) => !v)}
          >
            <Hash size={13} /> Tags
          </button>
          <button
            className={`mv-btn py-1 px-2.5 text-xs ${showPulses ? 'bg-white/10 text-[var(--mv-primary)]' : 'mv-btn-ghost'}`}
            onClick={() => setShowPulses((v) => !v)}
            title="Toggle Matrix data stream pulses"
          >
            <Sparkles size={13} /> Pulses
          </button>
        </div>
      </div>

      {/* CONNECT MODE INSTRUCTION BANNER */}
      {connectMode && !pendingConnect && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20 mv-glass border-[var(--mv-primary)] px-4 py-2 text-xs text-white flex items-center gap-2.5 mv-fade-in">
          <span className="w-2 h-2 rounded-full bg-[var(--mv-primary)] mv-pulse-dot" />
          {connectSourceId ? (
            <span>
              Source locked:{' '}
              <strong className="text-[var(--mv-primary)]">
                {nodeMap.get(connectSourceId)?.label}
              </strong>{' '}
              — click any target node to link
            </span>
          ) : (
            <span>Click the first item node you want to connect</span>
          )}
          <button
            className="text-[var(--mv-text-muted)] hover:text-white ml-1"
            onClick={() => {
              setConnectMode(false);
              setConnectSourceId(null);
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* INLINE LABEL PROMPT WHEN TWO NODES ARE CONNECTED */}
      {pendingConnect && (
        <form
          onSubmit={confirmPendingConnect}
          className="absolute top-16 left-1/2 -translate-x-1/2 z-30 mv-glass mv-matrix-rim p-3 flex items-center gap-2 shadow-2xl mv-fade-in"
        >
          <Link2 size={14} className="text-[var(--mv-primary)] shrink-0" />
          <span className="text-xs text-[var(--mv-text-muted)] whitespace-nowrap">
            {nodeMap.get(pendingConnect.sourceId)?.label} →{' '}
            {nodeMap.get(pendingConnect.targetId)?.label}
          </span>
          <input
            className="mv-input py-1 px-2.5 text-xs w-44"
            placeholder="Label (optional, e.g. Owner)"
            value={pendingConnect.label}
            onChange={(e) => setPendingConnect({ ...pendingConnect, label: e.target.value })}
            autoFocus
          />
          <button type="submit" className="mv-btn mv-btn-primary py-1 px-3 text-xs">
            Link
          </button>
          <button
            type="button"
            className="mv-btn mv-btn-ghost py-1 px-2 text-xs"
            onClick={() => {
              setPendingConnect(null);
              setConnectSourceId(null);
            }}
          >
            <X size={13} />
          </button>
        </form>
      )}

      {/* INFINITE INTERACTIVE CYBER CANVAS */}
      <div
        ref={containerRef}
        className={`flex-1 w-full h-full relative select-none ${
          isPanning ? 'cursor-grabbing' : 'cursor-grab'
        }`}
        onWheel={handleWheel}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        {activeItems.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-8">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/12 text-[var(--mv-primary)] flex items-center justify-center mb-4">
              <Network size={26} />
            </div>
            <div className="mv-font-display text-base font-bold text-white">
              Your Intel Map is Ready
            </div>
            <p className="text-xs text-[var(--mv-text-muted)] max-w-sm mt-1">
              Add People, Passwords, Notes, or Files to watch your encrypted knowledge network map
              itself with live Matrix data streams.
            </p>
          </div>
        ) : (
          <svg
            className="w-full h-full block"
            onClick={() => {
              if (!connectMode) setSelectedId(null);
            }}
          >
            <defs>
              <pattern
                id="mvIntelDots"
                width={32 * zoom}
                height={32 * zoom}
                patternUnits="userSpaceOnUse"
                patternTransform={`translate(${pan.x}, ${pan.y})`}
              >
                <circle cx="1.5" cy="1.5" r="1" fill="rgba(16, 232, 122, 0.16)" />
              </pattern>
              <filter id="mvNodeGlow" x="-40%" y="-40%" width="180%" height="180%">
                <feGaussianBlur stdDeviation="4" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Infinite Matrix Dot Grid */}
            <rect width="100%" height="100%" fill="url(#mvIntelDots)" />

            {/* World-space Camera Group */}
            <g transform={`translate(${canvasSize.w / 2 + pan.x}, ${canvasSize.h / 2 + pan.y}) scale(${zoom})`}>
              {/* Subtle Radar Concentric Rings */}
              <circle cx="0" cy="0" r="140" fill="none" stroke="rgba(16,232,122,0.06)" strokeDasharray="4 6" />
              <circle cx="0" cy="0" r="290" fill="none" stroke="rgba(16,232,122,0.05)" strokeDasharray="4 8" />
              <circle cx="0" cy="0" r="460" fill="none" stroke="rgba(16,232,122,0.04)" />

              {/* Curved Edges + Animated Matrix Data Pulses */}
              {edges.map((e) => {
                const a = nodeMap.get(e.from);
                const b = nodeMap.get(e.to);
                if (!a || !b) return null;
                const hi = !selectedId || (connectedIds.has(e.from) && connectedIds.has(e.to));
                const bend = e.kind === 'link' ? 0.16 : e.kind === 'tag' ? -0.14 : 0.06;
                const { path, labelX, labelY } = buildCurve(a.x, a.y, b.x, b.y, bend);
                const strokeColor =
                  e.kind === 'link'
                    ? '#10e87a'
                    : e.kind === 'tag'
                      ? '#38bdf8'
                      : 'rgba(148, 163, 184, 0.35)';

                return (
                  <g key={e.id} opacity={hi ? (e.kind === 'link' ? 0.95 : 0.5) : 0.08}>
                    <path
                      id={`path-${e.id}`}
                      d={path}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth={e.kind === 'link' ? 2.2 : 1.15}
                      strokeDasharray={e.kind === 'tag' ? '5 5' : undefined}
                    />
                    {showPulses && e.kind === 'link' && hi && (
                      <circle r="3.2" fill="#86efac" filter="url(#mvNodeGlow)">
                        <animateMotion dur="3.2s" repeatCount="indefinite" path={path} />
                      </circle>
                    )}
                    {e.label && e.kind === 'link' && hi && (
                      <g transform={`translate(${labelX}, ${labelY})`}>
                        <rect
                          x={-Math.min(72, e.label.length * 3.8 + 10)}
                          y={-9}
                          width={Math.min(144, e.label.length * 7.6 + 20)}
                          height={18}
                          rx={9}
                          fill="#08130e"
                          stroke="rgba(16,232,122,0.4)"
                          strokeWidth="1"
                        />
                        <text
                          y="3.5"
                          textAnchor="middle"
                          fill="#a7f3d0"
                          fontSize="9.5"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {e.label.length > 18 ? `${e.label.slice(0, 17)}…` : e.label}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Nodes */}
              {nodes.map((n) => {
                const isSelected = n.id === selectedId || n.id === connectSourceId;
                const isNeighbor = !selectedId || connectedIds.has(n.id);
                const radius = n.nodeType === 'folder' ? 20 : n.nodeType === 'person' ? 16 : 13;

                return (
                  <g
                    key={n.id}
                    transform={`translate(${n.x}, ${n.y})`}
                    opacity={isNeighbor ? 1 : 0.18}
                    className="cursor-pointer"
                    onPointerDown={(ev) => {
                      ev.stopPropagation();
                      dragStateRef.current = {
                        type: 'node',
                        nodeId: n.id,
                        startX: ev.clientX,
                        startY: ev.clientY,
                        origX: n.x,
                        origY: n.y,
                      };
                    }}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      handleNodeClick(n);
                    }}
                    onDoubleClick={(ev) => {
                      ev.stopPropagation();
                      if (n.item) onOpenItem(n.item);
                    }}
                  >
                    {/* Halo Ring */}
                    {isSelected && (
                      <circle
                        r={radius + 8}
                        fill="none"
                        stroke={n.color}
                        strokeWidth="1.5"
                        opacity="0.7"
                        filter="url(#mvNodeGlow)"
                      />
                    )}

                    {/* Node Body */}
                    {n.nodeType === 'folder' ? (
                      <rect
                        x={-radius}
                        y={-radius}
                        width={radius * 2}
                        height={radius * 2}
                        rx={11}
                        fill="#0a1611"
                        stroke={isSelected ? '#ffffff' : n.color}
                        strokeWidth={isSelected ? 2.5 : 1.75}
                      />
                    ) : (
                      <circle
                        r={radius}
                        fill="#09130f"
                        stroke={isSelected ? '#ffffff' : n.color}
                        strokeWidth={isSelected ? 2.5 : 1.75}
                      />
                    )}

                    {/* Inner Matrix Core */}
                    <circle r={radius * 0.44} fill={n.color} opacity={0.9} />

                    {/* Label Pill Backdrop so text never collides */}
                    {(() => {
                      const text = n.label.length > 18 ? `${n.label.slice(0, 17)}…` : n.label;
                      const pillW = Math.max(54, text.length * 6.8 + 16);
                      return (
                        <g transform={`translate(0, ${radius + 17})`}>
                          <rect
                            x={-pillW / 2}
                            y={-10}
                            width={pillW}
                            height={18}
                            rx={9}
                            fill="rgba(6, 12, 9, 0.88)"
                            stroke={isSelected ? n.color : 'rgba(255,255,255,0.09)'}
                            strokeWidth="1"
                          />
                          <text
                            y="2.5"
                            textAnchor="middle"
                            fill={isSelected ? '#ffffff' : '#d1e5db'}
                            fontSize="10.5"
                            fontWeight={isSelected ? 600 : 500}
                            fontFamily="Inter, system-ui, sans-serif"
                          >
                            {text}
                          </text>
                        </g>
                      );
                    })()}
                  </g>
                );
              })}
            </g>
          </svg>
        )}
      </div>

      {/* BOTTOM-LEFT CAMERA CONTROLS & LEGEND */}
      <div className="absolute bottom-4 left-4 z-20 flex items-center gap-2">
        <div className="mv-glass p-1 flex items-center gap-0.5">
          <button
            className="mv-btn mv-btn-ghost p-1.5"
            onClick={() => setZoom((z) => Math.max(0.25, Number((z * 0.85).toFixed(2))))}
            title="Zoom out"
          >
            <ZoomOut size={14} />
          </button>
          <span className="text-[11px] font-mono text-[var(--mv-text-muted)] w-11 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            className="mv-btn mv-btn-ghost p-1.5"
            onClick={() => setZoom((z) => Math.min(2.5, Number((z * 1.18).toFixed(2))))}
            title="Zoom in"
          >
            <ZoomIn size={14} />
          </button>
          <div className="w-px h-4 bg-white/10 mx-0.5" />
          <button className="mv-btn mv-btn-ghost p-1.5" onClick={fitToScreen} title="Fit to screen">
            <Maximize2 size={14} />
          </button>
          <button
            className="mv-btn mv-btn-ghost p-1.5"
            onClick={() => {
              retroSfx.click();
              setOverrides({});
              setPan({ x: 0, y: 0 });
              setZoom(1);
            }}
            title="Reset layout"
          >
            <RotateCcw size={14} />
          </button>
        </div>

        <div className="hidden md:flex mv-glass px-3 py-1.5 items-center gap-3 text-[11px] text-[var(--mv-text-muted)]">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#10e87a]" /> Folders
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#38bdf8]" /> People
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#f59e0b]" /> Passwords
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#2dd4bf]" /> Files &amp; Notes
          </span>
        </div>
      </div>

      {/* FLOATING GLASS NODE INSPECTOR */}
      {selectedNode && (
        <aside className="absolute top-16 right-4 bottom-4 w-[300px] z-20 mv-glass mv-matrix-rim p-4 flex flex-col gap-3.5 overflow-auto mv-fade-in">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: `color-mix(in srgb, ${selectedNode.color} 18%, transparent)`,
                  color: selectedNode.color,
                }}
              >
                {selectedNode.nodeType === 'folder' ? (
                  <FolderIcon size={17} />
                ) : selectedNode.nodeType === 'person' ? (
                  <Users size={17} />
                ) : selectedNode.nodeType === 'password' ? (
                  <KeyRound size={17} />
                ) : (
                  <Crosshair size={17} />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-wider font-mono text-[var(--mv-text-muted)]">
                  {selectedNode.nodeType}
                </div>
                <div className="text-sm font-semibold text-white truncate">{selectedNode.label}</div>
              </div>
            </div>
            <button
              className="p-1 rounded-lg text-[var(--mv-text-muted)] hover:text-white hover:bg-white/10"
              onClick={() => setSelectedId(null)}
            >
              <X size={14} />
            </button>
          </div>

          {selectedNode.sublabel && (
            <div className="text-xs text-[var(--mv-text-muted)]">{selectedNode.sublabel}</div>
          )}

          {selectedNode.item && (
            <>
              <button
                className="mv-btn mv-btn-primary w-full py-2 text-xs"
                onClick={() => onOpenItem(selectedNode.item!)}
              >
                <ExternalLink size={14} /> Open in Viewer
              </button>

              {selectedNode.item.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {selectedNode.item.tags.map((t) => (
                    <span
                      key={t}
                      className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[var(--mv-text-muted)]"
                    >
                      #{t}
                    </span>
                  ))}
                </div>
              )}

              {/* Direct Links Section */}
              <div className="border-t border-[var(--mv-border)] pt-3 space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--mv-text-muted)] flex items-center justify-between">
                  <span>Direct Links</span>
                  <span className="font-mono text-[var(--mv-primary)]">
                    {explicitLinksForSelected.length}
                  </span>
                </div>

                <div className="space-y-1.5">
                  <select
                    className="mv-input w-full py-1.5 text-xs"
                    value={connectTargetId}
                    onChange={(e) => setConnectTargetId(e.target.value)}
                  >
                    <option value="">Link to another item...</option>
                    {activeItems
                      .filter(
                        (c) =>
                          c.id !== selectedNode.item!.id &&
                          !explicitLinksForSelected.some((e) => e.item.id === c.id)
                      )
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title} ({c.kind})
                        </option>
                      ))}
                  </select>
                  {connectTargetId && (
                    <div className="flex gap-1.5">
                      <input
                        className="mv-input flex-1 py-1.5 text-xs"
                        placeholder="Relation label (optional)"
                        value={connectTargetLabel}
                        onChange={(e) => setConnectTargetLabel(e.target.value)}
                      />
                      <button
                        className="mv-btn mv-btn-primary py-1.5 px-3 text-xs"
                        onClick={() => {
                          retroSfx.clipSnap();
                          onLinkItems(
                            selectedNode.item!.id,
                            connectTargetId,
                            connectTargetLabel.trim() || undefined
                          );
                          setConnectTargetId('');
                          setConnectTargetLabel('');
                        }}
                      >
                        Link
                      </button>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  {explicitLinksForSelected.length === 0 ? (
                    <div className="text-xs text-[var(--mv-text-muted)] py-2">
                      No direct links yet. Use Connect Mode or pick an item above.
                    </div>
                  ) : (
                    explicitLinksForSelected.map(({ item: li, label }) => (
                      <div
                        key={li.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-black/35 border border-white/10"
                      >
                        <button
                          className="min-w-0 text-left flex-1 group"
                          onClick={() => {
                            const targetNode = nodeMap.get(li.id);
                            if (targetNode) flyToNode(targetNode);
                          }}
                        >
                          <div className="text-xs font-medium text-white truncate group-hover:text-[var(--mv-primary)]">
                            {li.title}
                          </div>
                          {label && (
                            <div className="text-[10px] font-mono text-[var(--mv-primary)] truncate">
                              {label}
                            </div>
                          )}
                        </button>
                        <button
                          className="p-1 rounded-md text-[var(--mv-text-muted)] hover:text-rose-400 hover:bg-rose-500/10 shrink-0"
                          onClick={() => onUnlinkItems(selectedNode.item!.id, li.id)}
                          title="Remove link"
                        >
                          <Unlink size={13} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </aside>
      )}
    </div>
  );
};
