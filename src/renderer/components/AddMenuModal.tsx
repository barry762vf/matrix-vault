import React from 'react';
import {
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Globe,
  KeyRound,
  Link2,
  Sparkles,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { retroSfx } from '../audio/retroSfx';

export type AddActionType =
  | 'intake'
  | 'folder'
  | 'person'
  | 'password'
  | 'note'
  | 'link'
  | 'custom'
  | 'new-excel'
  | 'new-html';

interface AddMenuModalProps {
  onSelect: (action: AddActionType) => void;
  onClose: () => void;
}

export const AddMenuModal: React.FC<AddMenuModalProps> = ({ onSelect, onClose }) => {
  const choose = (action: AddActionType) => {
    retroSfx.click();
    onSelect(action);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="mv-glass w-full max-w-xl p-6 space-y-5 mv-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="mv-font-display text-base font-bold text-white m-0">Create or Import</h2>
            <p className="text-xs text-[var(--mv-text-muted)] m-0 mt-0.5">
              Everything added here is encrypted automatically.
            </p>
          </div>
          <button className="mv-btn mv-btn-ghost p-1.5" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {/* Primary Actions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            onClick={() => choose('intake')}
            className="mv-pixel-card p-4 text-left flex items-center gap-3.5"
          >
            <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-emerald-500/15 text-emerald-400 shrink-0">
              <Upload size={20} />
            </div>
            <div>
              <div className="font-semibold text-sm text-white">Import / Move from PC</div>
              <div className="text-xs text-[var(--mv-text-muted)] mt-0.5">
                Any file or entire folder
              </div>
            </div>
          </button>

          <button
            onClick={() => choose('folder')}
            className="mv-pixel-card p-4 text-left flex items-center gap-3.5"
          >
            <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-sky-500/15 text-sky-400 shrink-0">
              <FolderPlus size={20} />
            </div>
            <div>
              <div className="font-semibold text-sm text-white">New Folder</div>
              <div className="text-xs text-[var(--mv-text-muted)] mt-0.5">
                Custom color &amp; icon
              </div>
            </div>
          </button>
        </div>

        {/* Knowledge & Records */}
        <div className="space-y-2.5">
          <div className="text-[11px] font-medium text-[var(--mv-text-muted)] uppercase tracking-wider">
            Records
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {[
              { act: 'person' as const, title: 'Person', sub: 'Contact dossier', icon: <UserPlus size={17} />, tint: 'bg-sky-500/15 text-sky-400' },
              { act: 'password' as const, title: 'Password', sub: 'Login & 2FA', icon: <KeyRound size={17} />, tint: 'bg-amber-500/15 text-amber-400' },
              { act: 'note' as const, title: 'Note', sub: 'Text & checklist', icon: <FileText size={17} />, tint: 'bg-emerald-500/15 text-emerald-400' },
              { act: 'link' as const, title: 'Web Link', sub: 'Bookmark card', icon: <Link2 size={17} />, tint: 'bg-blue-500/15 text-blue-400' },
              { act: 'custom' as const, title: 'Custom Card', sub: 'Wallets, IDs...', icon: <Sparkles size={17} />, tint: 'bg-purple-500/15 text-purple-400' },
            ].map((item) => (
              <button
                key={item.act}
                onClick={() => choose(item.act)}
                className="mv-pixel-card p-3 text-left flex items-center gap-3"
              >
                <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${item.tint}`}>
                  {item.icon}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-xs text-white truncate">{item.title}</div>
                  <div className="text-[11px] text-[var(--mv-text-muted)] truncate">{item.sub}</div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Create Blank Files */}
        <div className="space-y-2.5">
          <div className="text-[11px] font-medium text-[var(--mv-text-muted)] uppercase tracking-wider">
            Blank Files
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              onClick={() => choose('new-excel')}
              className="mv-pixel-card p-3 text-left flex items-center gap-3"
            >
              <div className="w-9 h-9 rounded-lg flex items-center justify-center bg-emerald-500/15 text-emerald-400 shrink-0">
                <FileSpreadsheet size={17} />
              </div>
              <div>
                <div className="font-semibold text-xs text-white">Spreadsheet (.xlsx)</div>
                <div className="text-[11px] text-[var(--mv-text-muted)]">Editable table</div>
              </div>
            </button>

            <button
              onClick={() => choose('new-html')}
              className="mv-pixel-card p-3 text-left flex items-center gap-3"
            >
              <div className="w-9 h-9 rounded-lg flex items-center justify-center bg-cyan-500/15 text-cyan-400 shrink-0">
                <Globe size={17} />
              </div>
              <div>
                <div className="font-semibold text-xs text-white">HTML Page (.html)</div>
                <div className="text-[11px] text-[var(--mv-text-muted)]">Offline browser page</div>
              </div>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
