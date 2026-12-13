import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Coins,
  ExternalLink,
  FileText,
  Folder as FolderIcon,
  GitBranch,
  KeyRound,
  Link2,
  Maximize2,
  RotateCcw,
  Search,
  StickyNote,
  Unlink,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { VaultFolder, VaultItem, VaultItemKind } from '../../shared/types';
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
  nodeType: 'folder' | VaultItemKind;
  label: string;
  sublabel: string;
  x: number;
  y: number;
  width: number;
  height: number;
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
  finance: '#34d399',
  wifi: '#38bdf8',
  seed: '#f59e0b',
  note: '#22d3ee',
  link: '#60a5fa',
  custom: '#c084fc',
  file: '#2dd4bf',
};

const FILTER_TABS: Array<{ id: 'all' | VaultItemKind; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'password', label: 'Passwords' },
  { id: 'finance', label: 'Money' },
  { id: 'person', label: 'People' },
  { id: 'note', label: 'Notes' },
  { id: 'file', label: 'Files' },
];

function truncateText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export const NeuralGraphView: React.FC<NeuralGraphViewProps> = ({
  folders,
  items,
  onOpenItem,
  onLinkItems,
  onUnlinkItems,
}) => {
  const activeFolders = useMemo(() => folders.filter((f) => !f.deletedAt), [folders]);
  const activeItems = useMemo(() => items.filter((i) => !i.deletedAt), [items]);

  const [kindFilter, setKindFilter] = useState<'all' | VaultItemKind>('all');
  const [groupMode, setGroupMode] = useState<'type' | 'folder'>('folder');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [connectMode, setConnectMode] = useState(false);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [connectTargetId, setConnectTargetId] = useState('');
  const [connectTargetLabel, setConnectTargetLabel] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [overrides, setOverrides] = useState<Record<string, { x: number; y: number }>>({});

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 1000, h: 640 });
  const [isPanning, setIsPanning] = useState(false);

  const dragRef = useRef<
    | { type: 'pan'; sx: number; sy: number; ox: number; oy: number }
    | { type: 'node'; id: string; sx: number; sy: number; ox: number; oy: number }
    | null
  >(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setCanvasSize({ w: el.clientWidth || 1000, h: el.clientHeight || 640 });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeItems.filter((it) => {
      if (kindFilter !== 'all' && it.kind !== kindFilter) return false;
      if (!q) return true;
      return `${it.title} ${it.kind} ${it.tags.join(' ')} ${it.password?.service || ''} ${it.person?.fullName || ''} ${it.finance?.counterparty || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [activeItems, kindFilter, searchQuery]);

  // Guaranteed non-overlapping structured column layout (readable at 100% zoom!)
  const { nodes, edges } = useMemo(() => {
    const outNodes: GraphNode[] = [];
    const outEdges: GraphEdge[] = [];

    const groups: Array<{
      id: string;
      title: string;
      color: string;
      folder?: VaultFolder;
      items: VaultItem[];
    }> = [];

    if (groupMode === 'folder') {
      const folderMap = new Map(activeFolders.map((f) => [f.id, f]));
      const buckets = new Map<string, VaultItem[]>();
      const unfoldered: VaultItem[] = [];
      for (const it of filteredItems) {
        if (it.folderId && folderMap.has(it.folderId)) {
          const arr = buckets.get(it.folderId) || [];
          arr.push(it);
          buckets.set(it.folderId, arr);
        } else {
          unfoldered.push(it);
        }
      }
      for (const f of activeFolders) {
        const list = buckets.get(f.id) || [];
        if (list.length > 0 || (kindFilter === 'all' && !searchQuery.trim())) {
          groups.push({
            id: `fld:${f.id}`,
            title: f.name,
            color: f.color || NODE_COLORS.folder,
            folder: f,
            items: list,
          });
        }
      }
      if (unfoldered.length > 0) {
        groups.push({
          id: 'fld:root',
          title: 'Vault Root',
          color: '#7d9489',
          items: unfoldered,
        });
      }
    } else {
      const typeOrder: Array<{ kind: VaultItemKind; title: string }> = [
        { kind: 'password', title: 'Passwords' },
        { kind: 'finance', title: 'Money & Debt' },
        { kind: 'person', title: 'People' },
        { kind: 'note', title: 'Notes' },
        { kind: 'file', title: 'Files' },
        { kind: 'link', title: 'Links' },
        { kind: 'custom', title: 'Cards' },
      ];
      for (const t of typeOrder) {
        const list = filteredItems.filter((i) => i.kind === t.kind);
        if (list.length > 0) {
          groups.push({
            id: `grp:${t.kind}`,
            title: t.title,
            color: NODE_COLORS[t.kind],
            items: list,
          });
        }
      }
    }

    const colSpacing = 228;
    const rowSpacing = 64;
    const totalW = Math.max(1, groups.length - 1) * colSpacing;
    const startX = -totalW / 2;

    groups.forEach((grp, colIdx) => {
      const baseX = startX + colIdx * colSpacing;
      const headY = -210;
      const headOv = overrides[grp.id];
      const hx = headOv ? headOv.x : baseX;
      const hy = headOv ? headOv.y : headY;

      outNodes.push({
        id: grp.id,
        nodeType: 'folder',
        label: grp.title,
        sublabel: `${grp.items.length} item${grp.items.length === 1 ? '' : 's'}`,
        x: hx,
        y: hy,
        width: 176,
        height: 42,
        color: grp.color,
        folder: grp.folder,
      });

      grp.items.forEach((it, rowIdx) => {
        const iy = headY + 76 + rowIdx * rowSpacing;
        const ov = overrides[it.id];
        const sub =
          it.kind === 'finance' && it.finance
            ? `${it.finance.entryType === 'i-owe' ? '-' : '+'}${it.finance.amount} ${it.finance.currency}`
            : it.password?.username ||
              it.person?.relationship ||
              it.file?.extension?.toUpperCase() ||
              it.kind.toUpperCase();

        outNodes.push({
          id: it.id,
          nodeType: it.kind,
          label: it.title,
          sublabel: sub,
          x: ov ? ov.x : baseX,
          y: ov ? ov.y : iy,
          width: 176,
          height: 46,
          color: NODE_COLORS[it.kind],
          item: it,
        });

        outEdges.push({
          id: `grp-e-${grp.id}-${it.id}`,
          from: grp.id,
          to: it.id,
          kind: 'folder',
        });
      });
    });

    // Direct user-created relationship links between items
    const visibleIds = new Set(outNodes.map((n) => n.id));
    const seenPairs = new Set<string>();
    for (const it of filteredItems) {
      const targets: Array<{ id: string; label?: string }> = [];
      for (const e of it.links || []) targets.push({ id: e.targetId, label: e.label });
      for (const tid of it.linkedItemIds || []) {
        if (!targets.some((t) => t.id === tid)) targets.push({ id: tid });
      }
      for (const t of targets) {
        if (!visibleIds.has(t.id) || t.id === it.id) continue;
        const key = [it.id, t.id].sort().join('::');
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
        outEdges.push({
          id: `lnk-${key}`,
          from: it.id,
          to: t.id,
          kind: 'link',
          label: t.label,
        });
      }
    }

    return { nodes: outNodes, edges: outEdges };
  }, [activeFolders, filteredItems, groupMode, kindFilter, overrides, searchQuery]);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = selectedId ? nodeMap.get(selectedId) || null : null;

  const connectedToSelected = useMemo(() => {
    if (!selectedId) return null;
    const set = new Set<string>([selectedId]);
    for (const e of edges) {
      if (e.from === selectedId) set.add(e.to);
      if (e.to === selectedId) set.add(e.from);
    }
    return set;
  }, [edges, selectedId]);

  const directLinksOfSelected = useMemo(() => {
    if (!selectedNode?.item) return [];
    const id = selectedNode.item.id;
    return edges
      .filter((e) => e.kind === 'link' && (e.from === id || e.to === id))
      .map((e) => {
        const otherId = e.from === id ? e.to : e.from;
        return { edge: e, peer: nodeMap.get(otherId) };
      })
      .filter((x) => Boolean(x.peer?.item));
  }, [edges, nodeMap, selectedNode]);

  const fitView = useCallback(() => {
    if (nodes.length === 0) {
      setPan({ x: 0, y: 0 });
      setZoom(1);
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x - n.width / 2);
      maxX = Math.max(maxX, n.x + n.width / 2);
      minY = Math.min(minY, n.y - n.height / 2);
      maxY = Math.max(maxY, n.y + n.height / 2);
    }
    const spanX = Math.max(240, maxX - minX + 120);
    const spanY = Math.max(220, maxY - minY + 120);
    const nextZoom = Math.max(0.55, Math.min(1.15, Math.min(canvasSize.w / spanX, canvasSize.h / spanY)));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setZoom(nextZoom);
    setPan({ x: -cx * nextZoom, y: -cy * nextZoom });
  }, [canvasSize.h, canvasSize.w, nodes]);

  useEffect(() => {
    fitView();
  }, [groupMode, kindFilter]);

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    setZoom((z) => Math.max(0.45, Math.min(1.85, z * factor)));
  };

  const handleCanvasPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    setIsPanning(true);
    dragRef.current = { type: 'pan', sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    if (d.type === 'pan') {
      setPan({ x: d.ox + (e.clientX - d.sx), y: d.oy + (e.clientY - d.sy) });
    } else if (d.type === 'node') {
      const dx = (e.clientX - d.sx) / zoom;
      const dy = (e.clientY - d.sy) / zoom;
      setOverrides((prev) => ({ ...prev, [d.id]: { x: d.ox + dx, y: d.oy + dy } }));
    }
  };

  const handlePointerUp = () => {
    dragRef.current = null;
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
      if (connectSourceId !== node.id) {
        onLinkItems(connectSourceId, node.id, 'related');
        retroSfx.success();
      }
      setConnectSourceId(null);
      setConnectMode(false);
      setSelectedId(node.id);
      return;
    }
    setSelectedId((cur) => (cur === node.id ? null : node.id));
  };

  const renderNodeTypeIcon = (t: GraphNode['nodeType']) => {
    switch (t) {
      case 'folder':
        return <FolderIcon size={13} />;
      case 'password':
        return <KeyRound size={13} />;
      case 'finance':
        return <Coins size={13} />;
      case 'person':
        return <Users size={13} />;
      case 'note':
        return <StickyNote size={13} />;
      default:
        return <FileText size={13} />;
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden mv-section-enter">
      {/* Clean Top Filter & Control Toolbar */}
      <div className="px-5 py-3 border-b border-white/[0.08] bg-black/30 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--mv-text-muted)] pointer-events-none"
            />
            <input
              className="mv-input py-1 pl-8 pr-3 text-xs w-48"
              placeholder="Filter map..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-black/40 p-0.5">
            {FILTER_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  retroSfx.click();
                  setKindFilter(t.id);
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                  kindFilter === t.id
                    ? 'bg-white/[0.12] text-white'
                    : 'text-[var(--mv-text-muted)] hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex rounded-lg border border-white/[0.08] bg-black/40 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => {
                setGroupMode('folder');
                setOverrides({});
              }}
              className={`px-2.5 py-1 rounded-md font-medium ${
                groupMode === 'folder' ? 'bg-white/[0.12] text-white' : 'text-[var(--mv-text-muted)]'
              }`}
            >
              By Folder
            </button>
            <button
              type="button"
              onClick={() => {
                setGroupMode('type');
                setOverrides({});
              }}
              className={`px-2.5 py-1 rounded-md font-medium ${
                groupMode === 'type' ? 'bg-white/[0.12] text-white' : 'text-[var(--mv-text-muted)]'
              }`}
            >
              By Type
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              retroSfx.click();
              setConnectMode((v) => !v);
              setConnectSourceId(null);
            }}
            className={`mv-btn py-1 px-2.5 text-xs ${connectMode ? 'mv-btn-primary' : ''}`}
          >
            <GitBranch size={13} />
            {connectMode ? (connectSourceId ? 'Click Target' : 'Click Source') : 'Connect'}
          </button>

          <button type="button" className="mv-btn p-1.5" onClick={() => setZoom((z) => Math.min(1.85, z * 1.15))} title="Zoom In">
            <ZoomIn size={13} />
          </button>
          <button type="button" className="mv-btn p-1.5" onClick={() => setZoom((z) => Math.max(0.45, z * 0.85))} title="Zoom Out">
            <ZoomOut size={13} />
          </button>
          <button type="button" className="mv-btn p-1.5" onClick={fitView} title="Fit Map">
            <Maximize2 size={13} />
          </button>
          {Object.keys(overrides).length > 0 && (
            <button type="button" className="mv-btn p-1.5" onClick={() => setOverrides({})} title="Reset Layout">
              <RotateCcw size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Main Readable Interactive Graph Canvas + Right Inspector */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <div
          ref={containerRef}
          onWheel={handleWheel}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          className={`flex-1 relative overflow-hidden select-none ${
            isPanning ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          {nodes.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6">
              <div className="text-sm font-semibold text-white">No items match this view</div>
              <div className="text-xs text-[var(--mv-text-muted)] mt-1">
                Switch filter to All or add items to map how your vault connects.
              </div>
            </div>
          ) : (
            <svg width="100%" height="100%" className="block">
              <g transform={`translate(${canvasSize.w / 2 + pan.x}, ${canvasSize.h / 2 + pan.y}) scale(${zoom})`}>
                {/* Crisp Connection Lines */}
                {edges.map((edge) => {
                  const a = nodeMap.get(edge.from);
                  const b = nodeMap.get(edge.to);
                  if (!a || !b) return null;
                  const isLink = edge.kind === 'link';
                  const isHighlighted =
                    !connectedToSelected ||
                    (connectedToSelected.has(edge.from) && connectedToSelected.has(edge.to));

                  const mx = (a.x + b.x) / 2;
                  const my = (a.y + b.y) / 2 - (isLink ? 26 : 0);

                  return (
                    <g key={edge.id} opacity={isHighlighted ? (isLink ? 0.95 : 0.35) : 0.08}>
                      <path
                        d={
                          isLink
                            ? `M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`
                            : `M ${a.x} ${a.y + a.height / 2} L ${b.x} ${b.y - b.height / 2}`
                        }
                        fill="none"
                        stroke={isLink ? '#10e87a' : '#7d9489'}
                        strokeWidth={isLink ? 2 : 1.15}
                        strokeDasharray={isLink ? undefined : '3 4'}
                      />
                      {isLink && edge.label && isHighlighted && (
                        <text
                          x={mx}
                          y={my - 4}
                          textAnchor="middle"
                          fill="#a7f3d0"
                          fontSize="10"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {edge.label}
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* High-Contrast Readable Pill Cards */}
                {nodes.map((node) => {
                  const isSel = selectedId === node.id;
                  const isConnSrc = connectSourceId === node.id;
                  const dimmed = connectedToSelected && !connectedToSelected.has(node.id);
                  const x0 = node.x - node.width / 2;
                  const y0 = node.y - node.height / 2;

                  return (
                    <g
                      key={node.id}
                      transform={`translate(${x0}, ${y0})`}
                      opacity={dimmed ? 0.24 : 1}
                      style={{ cursor: 'pointer', transition: 'opacity 140ms ease' }}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        dragRef.current = {
                          type: 'node',
                          id: node.id,
                          sx: e.clientX,
                          sy: e.clientY,
                          ox: node.x,
                          oy: node.y,
                        };
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleNodeClick(node);
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (node.item) onOpenItem(node.item);
                      }}
                    >
                      <rect
                        width={node.width}
                        height={node.height}
                        rx={10}
                        fill={node.nodeType === 'folder' ? '#0d1914' : '#0a100e'}
                        stroke={isSel || isConnSrc ? node.color : 'rgba(255,255,255,0.12)'}
                        strokeWidth={isSel || isConnSrc ? 1.8 : 1}
                      />
                      {/* Colored left intent bar */}
                      <rect
                        x={0}
                        y={6}
                        width={3.5}
                        height={node.height - 12}
                        rx={2}
                        fill={node.color}
                      />
                      <text
                        x={14}
                        y={node.nodeType === 'folder' ? 18 : 19}
                        fill="#ffffff"
                        fontSize="12"
                        fontWeight="600"
                        fontFamily="Inter, system-ui, sans-serif"
                      >
                        {truncateText(node.label, 20)}
                      </text>
                      <text
                        x={14}
                        y={node.nodeType === 'folder' ? 33 : 35}
                        fill="#8ea59b"
                        fontSize="10"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {truncateText(node.sublabel, 22)}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>
          )}

          {/* Subtle Bottom Legend */}
          <div className="absolute bottom-3 left-4 pointer-events-none flex items-center gap-3 px-3 py-1.5 rounded-lg bg-black/70 border border-white/[0.08] text-[10.5px] text-[var(--mv-text-muted)]">
            <span>Drag cards to arrange</span>
            <span>·</span>
            <span>Click to focus links</span>
            <span>·</span>
            <span>Double-click to open</span>
          </div>
        </div>

        {/* Clean Right Inspector Drawer (only when a card is selected!) */}
        {selectedNode && (
          <aside className="w-72 shrink-0 border-l border-white/[0.08] bg-[color-mix(in_srgb,var(--mv-bg-panel)_96%,black)] p-4 flex flex-col gap-4 overflow-auto mv-fade-in">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border border-white/10"
                  style={{ color: selectedNode.color, backgroundColor: `${selectedNode.color}1a` }}
                >
                  {renderNodeTypeIcon(selectedNode.nodeType)}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">
                    {selectedNode.label}
                  </div>
                  <div className="text-[11px] font-mono text-[var(--mv-text-muted)] truncate">
                    {selectedNode.sublabel}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="p-1 rounded text-[var(--mv-text-muted)] hover:text-white"
              >
                <X size={14} />
              </button>
            </div>

            {selectedNode.item && (
              <>
                <button
                  type="button"
                  className="mv-btn mv-btn-primary w-full py-2 text-xs"
                  onClick={() => onOpenItem(selectedNode.item!)}
                >
                  <ExternalLink size={13} /> Open Item
                </button>

                <div className="space-y-2 pt-2 border-t border-white/[0.07]">
                  <div className="text-[11px] font-semibold text-white flex items-center gap-1.5">
                    <Link2 size={12} className="text-[var(--mv-primary)]" />
                    Direct Links ({directLinksOfSelected.length})
                  </div>

                  {directLinksOfSelected.map(({ edge, peer }) => (
                    <div
                      key={edge.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-black/40 px-2.5 py-2 text-xs"
                    >
                      <button
                        type="button"
                        className="text-left min-w-0 flex-1 text-white hover:text-[var(--mv-primary-bright)] truncate"
                        onClick={() => setSelectedId(peer!.id)}
                      >
                        {peer!.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => onUnlinkItems(selectedNode.item!.id, peer!.item!.id)}
                        className="p-1 text-[var(--mv-text-muted)] hover:text-rose-400"
                        title="Remove link"
                      >
                        <Unlink size={12} />
                      </button>
                    </div>
                  ))}

                  <div className="space-y-1.5 pt-1">
                    <select
                      className="mv-input w-full text-xs"
                      value={connectTargetId}
                      onChange={(e) => setConnectTargetId(e.target.value)}
                    >
                      <option value="">Link to another item...</option>
                      {activeItems
                        .filter((i) => i.id !== selectedNode.item!.id)
                        .map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.title} ({i.kind})
                          </option>
                        ))}
                    </select>
                    {connectTargetId && (
                      <div className="flex gap-1.5">
                        <input
                          className="mv-input flex-1 text-xs"
                          placeholder="Label (optional)"
                          value={connectTargetLabel}
                          onChange={(e) => setConnectTargetLabel(e.target.value)}
                        />
                        <button
                          type="button"
                          className="mv-btn mv-btn-primary py-1 px-2.5 text-xs"
                          onClick={() => {
                            onLinkItems(
                              selectedNode.item!.id,
                              connectTargetId,
                              connectTargetLabel.trim() || undefined
                            );
                            retroSfx.success();
                            setConnectTargetId('');
                            setConnectTargetLabel('');
                          }}
                        >
                          Link
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  );
};
