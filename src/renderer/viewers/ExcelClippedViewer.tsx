import React, { useEffect, useMemo, useState } from 'react';
import { Edit3, Maximize2, Minimize2 } from 'lucide-react';
import * as XLSX from 'xlsx';
import type { VaultItem } from '../../shared/types';
import { retroSfx } from '../audio/retroSfx';

interface ExcelClippedViewerProps {
  item: VaultItem;
  focusMode: boolean;
  onToggleFocusMode: () => void;
  onCopyCell: (value: string) => void;
  onSaveWorkbookBytes: (itemId: string, bytes: Uint8Array) => Promise<void>;
}

interface ParsedSheet {
  name: string;
  rows: string[][];
}

export const ExcelClippedViewer: React.FC<ExcelClippedViewerProps> = ({
  item,
  focusMode,
  onToggleFocusMode,
  onCopyCell,
  onSaveWorkbookBytes,
}) => {
  const [sheets, setSheets] = useState<ParsedSheet[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [query, setQuery] = useState('');
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [wrapCells, setWrapCells] = useState(true);
  const [editMode, setEditMode] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedCell, setSelectedCell] = useState<{
    rawRowIdx: number;
    colIdx: number;
    ref: string;
    colLabel: string;
    value: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActiveSheetIdx(0);
    setQuery('');
    setSortCol(null);
    setSelectedCell(null);
    setEditMode(false);
    setDirty(false);

    (async () => {
      try {
        if (!item.file) throw new Error('Missing encrypted spreadsheet blob');
        const bytes = await window.mvApi.readBlobBytes(item.file.blobId);
        if (cancelled) return;
        const wb = XLSX.read(bytes, { type: 'array' });
        const parsed: ParsedSheet[] = wb.SheetNames.map((name) => {
          const ws = wb.Sheets[name];
          const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
          const rows = aoa.map((r) => (Array.isArray(r) ? r.map((cell) => String(cell ?? '')) : []));
          return { name, rows };
        });
        setSheets(parsed);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to parse spreadsheet');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [item.id, item.file?.blobId]);

  const sheet = sheets[activeSheetIdx];

  const { headerRow, indexedBodyRows, colCount } = useMemo(() => {
    if (!sheet || sheet.rows.length === 0) {
      return {
        headerRow: [] as string[],
        indexedBodyRows: [] as Array<{ rawRowIdx: number; cells: string[] }>,
        colCount: 0,
      };
    }
    const maxCols = Math.max(1, sheet.rows.reduce((m, r) => Math.max(m, r.length), 0));
    const pad = (r: string[]) => Array.from({ length: maxCols }, (_, i) => r[i] ?? '');
    const header = pad(sheet.rows[0]);
    let body = sheet.rows.slice(1).map((r, idx) => ({ rawRowIdx: idx + 1, cells: pad(r) }));

    if (query.trim()) {
      const q = query.trim().toLowerCase();
      body = body.filter((r) => r.cells.some((cell) => cell.toLowerCase().includes(q)));
    }
    if (sortCol !== null) {
      body = [...body].sort((a, b) => {
        const av = a.cells[sortCol] || '';
        const bv = b.cells[sortCol] || '';
        const an = Number(av);
        const bn = Number(bv);
        const cmp =
          !Number.isNaN(an) && !Number.isNaN(bn) && av !== '' && bv !== ''
            ? an - bn
            : av.localeCompare(bv);
        return sortAsc ? cmp : -cmp;
      });
    }
    return { headerRow: header, indexedBodyRows: body, colCount: maxCols };
  }, [sheet, query, sortCol, sortAsc]);

  const updateCell = (rawRowIdx: number, colIdx: number, value: string) => {
    setSheets((prev) =>
      prev.map((s, si) => {
        if (si !== activeSheetIdx) return s;
        const nextRows = s.rows.map((r) => [...r]);
        while (nextRows.length <= rawRowIdx) nextRows.push([]);
        while (nextRows[rawRowIdx].length <= colIdx) nextRows[rawRowIdx].push('');
        nextRows[rawRowIdx][colIdx] = value;
        return { ...s, rows: nextRows };
      })
    );
    setSelectedCell((prev) =>
      prev && prev.rawRowIdx === rawRowIdx && prev.colIdx === colIdx ? { ...prev, value } : prev
    );
    setDirty(true);
  };

  const addRow = () => {
    retroSfx.clipSnap();
    setSheets((prev) =>
      prev.map((s, si) => {
        if (si !== activeSheetIdx) return s;
        const cols = Math.max(1, colCount);
        return { ...s, rows: [...s.rows, Array(cols).fill('')] };
      })
    );
    setEditMode(true);
    setDirty(true);
  };

  const addColumn = () => {
    retroSfx.clipSnap();
    setSheets((prev) =>
      prev.map((s, si) => {
        if (si !== activeSheetIdx) return s;
        const nextColNum = colCount + 1;
        const nextRows = s.rows.map((r, ri) => {
          const padded = Array.from({ length: colCount }, (_, i) => r[i] ?? '');
          padded.push(ri === 0 ? `Column ${nextColNum}` : '');
          return padded;
        });
        if (nextRows.length === 0) nextRows.push([`Column 1`]);
        return { ...s, rows: nextRows };
      })
    );
    setEditMode(true);
    setDirty(true);
  };

  const handleSaveWorkbook = async () => {
    if (!item.file) return;
    setSaving(true);
    try {
      const wb = XLSX.utils.book_new();
      for (const s of sheets) {
        const ws = XLSX.utils.aoa_to_sheet(s.rows);
        XLSX.utils.book_append_sheet(wb, ws, s.name);
      }
      const ext = item.file.extension.toLowerCase();
      let outBytes: Uint8Array;
      if (ext === 'csv') {
        const csvStr = XLSX.utils.sheet_to_csv(wb.Sheets[wb.SheetNames[0]]);
        outBytes = new TextEncoder().encode(csvStr);
      } else {
        const arr = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
        outBytes = new Uint8Array(arr);
      }
      await onSaveWorkbookBytes(item.id, outBytes);
      setDirty(false);
      retroSfx.success();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col h-full gap-2">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 mv-pixel-box shrink-0">
        <div className="flex items-center gap-2">
          <span className="mv-font-pixel text-[10px] text-[var(--mv-accent)]">
            CLIPPED EXCEL SHEET
          </span>
          {sheet && (
            <span className="text-xs text-[var(--mv-text-muted)] font-mono">
              {indexedBodyRows.length} ROWS × {colCount} COLS {dirty ? '• UNSAVED' : ''}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            className="mv-input py-1 text-xs w-44"
            placeholder="Search cells..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${editMode ? 'mv-btn-primary' : ''}`}
            onClick={() => {
              retroSfx.click();
              setEditMode((v) => !v);
            }}
          >
            <Edit3 size={12} /> {editMode ? 'EDITING ON' : 'EDIT CELLS'}
          </button>
          {editMode && (
            <>
              <button className="mv-btn py-1 px-2 text-[10px]" onClick={addRow}>
                + ROW
              </button>
              <button className="mv-btn py-1 px-2 text-[10px]" onClick={addColumn}>
                + COL
              </button>
            </>
          )}
          {dirty && (
            <button
              className="mv-btn mv-btn-primary py-1 px-2.5 text-[10px]"
              onClick={handleSaveWorkbook}
              disabled={saving}
            >
              {saving ? 'ENCRYPTING...' : 'SAVE & ENCRYPT'}
            </button>
          )}
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${wrapCells ? 'mv-btn-primary' : ''}`}
            onClick={() => setWrapCells((v) => !v)}
          >
            {wrapCells ? 'WRAP: FULL' : 'WRAP: COMPACT'}
          </button>
          <button
            className={`mv-btn py-1 px-2 text-[10px] ${focusMode ? 'mv-btn-primary' : ''}`}
            onClick={() => {
              retroSfx.click();
              onToggleFocusMode();
            }}
          >
            {focusMode ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            {focusMode ? 'EXIT FULL' : 'FULL VIEW'}
          </button>
        </div>
      </div>

      {/* Physical Clipped Clipboard Container */}
      <div className="flex-1 min-h-0 flex flex-col items-center relative pt-3">
        <div className="mv-metal-clip w-44 h-6 flex items-center justify-center gap-2 z-10 -mb-3">
          <div className="w-2 h-2 bg-black" />
          <span className="mv-font-pixel text-[8px] text-black tracking-wider">MV-CLIP</span>
          <div className="w-2 h-2 bg-black" />
        </div>

        <div className="w-full flex-1 min-h-0 mv-clipboard-frame flex flex-col overflow-hidden pt-4 px-3 pb-3 gap-2">
          {/* Sheet Tabs + Active Cell Inspector / Editor Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[var(--mv-border)] pb-2 shrink-0">
            <div className="flex items-center gap-1.5 overflow-x-auto">
              {sheets.map((s, idx) => (
                <button
                  key={s.name}
                  onClick={() => {
                    retroSfx.clipSnap();
                    setActiveSheetIdx(idx);
                    setSortCol(null);
                    setSelectedCell(null);
                  }}
                  className={`mv-btn py-1 px-2.5 text-[10px] ${
                    idx === activeSheetIdx ? 'mv-btn-primary' : 'opacity-70'
                  }`}
                >
                  [{idx + 1}] {s.name}
                </button>
              ))}
            </div>

            {selectedCell && (
              <div className="flex items-center gap-2 bg-black/75 border border-[var(--mv-primary)] px-2.5 py-1 flex-1 min-w-[260px] max-w-2xl">
                <span className="mv-font-pixel text-[8px] text-[var(--mv-accent)] shrink-0">
                  {selectedCell.ref}
                </span>
                {editMode ? (
                  <input
                    className="bg-transparent flex-1 outline-none font-mono text-xs text-[var(--mv-primary-bright)]"
                    value={selectedCell.value}
                    onChange={(e) =>
                      updateCell(selectedCell.rawRowIdx, selectedCell.colIdx, e.target.value)
                    }
                    placeholder="Edit cell value..."
                  />
                ) : (
                  <span className="mv-readable text-xs text-[var(--mv-primary-bright)] select-text flex-1 truncate">
                    {selectedCell.value}
                  </span>
                )}
                <button
                  className="mv-btn py-0.5 px-2 text-[9px] shrink-0"
                  onClick={() => onCopyCell(selectedCell.value)}
                >
                  COPY
                </button>
              </div>
            )}
          </div>

          {loading && (
            <div className="m-auto mv-font-pixel text-xs animate-pulse">
              DECRYPTING CLIPPED SHEET IN RAM...
            </div>
          )}
          {error && <div className="m-auto text-[var(--mv-danger)] mv-readable">{error}</div>}

          {!loading && !error && sheet && (
            <div className="flex-1 min-h-0 overflow-auto border-2 border-[var(--mv-border)] bg-black/55">
              <table className="w-full border-collapse text-left mv-readable text-xs">
                <thead className="sticky top-0 z-10 bg-[var(--mv-bg-elevated)] border-b-2 border-[var(--mv-primary)]">
                  <tr>
                    <th className="p-2.5 border-r border-[var(--mv-border)] text-[var(--mv-text-muted)] w-11 text-center">
                      #
                    </th>
                    {headerRow.map((h, ci) => (
                      <th
                        key={ci}
                        onClick={() => {
                          if (editMode) {
                            setSelectedCell({
                              rawRowIdx: 0,
                              colIdx: ci,
                              ref: `${String.fromCharCode(65 + (ci % 26))}1`,
                              colLabel: 'HEADER',
                              value: h,
                            });
                            return;
                          }
                          retroSfx.click();
                          if (sortCol === ci) setSortAsc((v) => !v);
                          else {
                            setSortCol(ci);
                            setSortAsc(true);
                          }
                        }}
                        className="p-2.5 border-r border-[var(--mv-border)] cursor-pointer hover:text-[var(--mv-primary-bright)] font-bold text-[var(--mv-primary-bright)] select-none"
                        title={editMode ? 'Click to edit column header' : 'Click to sort column'}
                      >
                        {h || `COL ${ci + 1}`}
                        {!editMode && sortCol === ci ? (sortAsc ? ' ▲' : ' ▼') : ''}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {indexedBodyRows.slice(0, 2000).map((rowObj, ri) => (
                    <tr
                      key={rowObj.rawRowIdx}
                      className={`border-b border-[color-mix(in_srgb,var(--mv-border)_45%,transparent)] hover:bg-[color-mix(in_srgb,var(--mv-primary)_12%,transparent)] ${
                        ri % 2 === 1 ? 'bg-black/30' : ''
                      }`}
                    >
                      <td className="p-2 border-r border-[var(--mv-border)] text-center text-[var(--mv-text-muted)] font-mono align-top">
                        {ri + 1}
                      </td>
                      {rowObj.cells.map((cell, ci) => {
                        const colLetter = String.fromCharCode(65 + (ci % 26));
                        const cellRef = `${colLetter}${rowObj.rawRowIdx + 1}`;
                        const isSelected =
                          selectedCell?.rawRowIdx === rowObj.rawRowIdx &&
                          selectedCell?.colIdx === ci;
                        return (
                          <td
                            key={ci}
                            onClick={() => {
                              setSelectedCell({
                                rawRowIdx: rowObj.rawRowIdx,
                                colIdx: ci,
                                ref: cellRef,
                                colLabel: headerRow[ci] || `COL ${ci + 1}`,
                                value: cell,
                              });
                              retroSfx.click();
                            }}
                            onDoubleClick={() => {
                              if (!editMode && cell) {
                                retroSfx.clipSnap();
                                onCopyCell(cell);
                              }
                            }}
                            className={`p-2 border-r border-[color-mix(in_srgb,var(--mv-border)_45%,transparent)] align-top cursor-pointer select-text ${
                              wrapCells
                                ? 'whitespace-normal break-words min-w-[120px]'
                                : 'whitespace-nowrap max-w-[360px] truncate'
                            } ${
                              isSelected
                                ? 'bg-[color-mix(in_srgb,var(--mv-primary)_22%,black)] text-[var(--mv-primary-bright)]'
                                : ''
                            }`}
                          >
                            {editMode && isSelected ? (
                              <input
                                className="w-full bg-black/85 border border-[var(--mv-primary)] px-1.5 py-0.5 font-mono text-xs text-[var(--mv-primary-bright)] outline-none"
                                value={cell}
                                autoFocus
                                onChange={(e) =>
                                  updateCell(rowObj.rawRowIdx, ci, e.target.value)
                                }
                              />
                            ) : (
                              cell
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  {indexedBodyRows.length === 0 && (
                    <tr>
                      <td
                        colSpan={colCount + 1}
                        className="p-6 text-center text-[var(--mv-text-muted)]"
                      >
                        No matching rows found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
