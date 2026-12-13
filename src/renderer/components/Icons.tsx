import React from 'react';
import {
  Archive,
  BookOpen,
  Coins,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  Globe,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Link2,
  Music,
  Presentation,
  Shield,
  Sparkles,
  Star,
  User,
  Users,
  Wifi,
} from 'lucide-react';
import type { FolderIconId, VaultItemKind } from '../../shared/types';
import type { ViewerKind } from '../registries/viewerRegistry';
import mvLogoSrc from '../assets/mv-logo.png';

export const BrandLogo: React.FC<{ size?: number; className?: string }> = ({
  size = 32,
  className = '',
}) => (
  <img
    src={mvLogoSrc}
    alt="MV"
    width={size}
    height={size}
    draggable={false}
    className={`rounded-lg object-cover shrink-0 shadow-md ring-1 ring-white/10 ${className}`}
    style={{ width: size, height: size }}
  />
);

export const FolderBadgeIcon: React.FC<{
  variant?: FolderIconId;
  color?: string;
  size?: number;
  className?: string;
}> = ({ variant = 'folder', color, size = 18, className = '' }) => {
  const style = color ? { color } : undefined;
  const props = { size, strokeWidth: 1.8, style, className };

  switch (variant) {
    case 'people':
      return <Users {...props} />;
    case 'keys':
      return <KeyRound {...props} />;
    case 'docs':
      return <FileText {...props} />;
    case 'photos':
      return <ImageIcon {...props} />;
    case 'video':
      return <Film {...props} />;
    case 'links':
      return <Link2 {...props} />;
    case 'code':
      return <FileCode2 {...props} />;
    case 'shield':
      return <Shield {...props} />;
    case 'archive':
      return <Archive {...props} />;
    case 'star':
      return <Star {...props} />;
    default:
      return <Folder {...props} />;
  }
};

export interface ItemVisualStyle {
  icon: React.ReactNode;
  color: string;
  bgTint: string;
  label: string;
}

export function getItemVisual(
  kind: VaultItemKind,
  viewerKind?: ViewerKind,
  size = 18
): ItemVisualStyle {
  if (kind === 'wifi') {
    return {
      icon: <Wifi size={size} strokeWidth={1.8} />,
      color: '#38bdf8',
      bgTint: 'rgba(56, 189, 248, 0.12)',
      label: 'Wi-Fi QR',
    };
  }
  if (kind === 'seed') {
    return {
      icon: <Shield size={size} strokeWidth={1.8} />,
      color: '#f59e0b',
      bgTint: 'rgba(245, 158, 11, 0.12)',
      label: 'Crypto Seed',
    };
  }
  if (kind === 'finance') {
    return {
      icon: <Coins size={size} strokeWidth={1.8} />,
      color: '#10e87a',
      bgTint: 'rgba(16, 232, 122, 0.12)',
      label: 'Money',
    };
  }
  if (kind === 'person') {
    return {
      icon: <User size={size} strokeWidth={1.8} />,
      color: '#38bdf8',
      bgTint: 'rgba(56, 189, 248, 0.12)',
      label: 'Person',
    };
  }
  if (kind === 'password') {
    return {
      icon: <KeyRound size={size} strokeWidth={1.8} />,
      color: '#f59e0b',
      bgTint: 'rgba(245, 158, 11, 0.12)',
      label: 'Password',
    };
  }
  if (kind === 'note') {
    return {
      icon: <FileText size={size} strokeWidth={1.8} />,
      color: '#10e87a',
      bgTint: 'rgba(16, 232, 122, 0.12)',
      label: 'Note',
    };
  }
  if (kind === 'link') {
    return {
      icon: <Link2 size={size} strokeWidth={1.8} />,
      color: '#60a5fa',
      bgTint: 'rgba(96, 165, 250, 0.12)',
      label: 'Link',
    };
  }
  if (kind === 'custom') {
    return {
      icon: <Sparkles size={size} strokeWidth={1.8} />,
      color: '#c084fc',
      bgTint: 'rgba(192, 132, 252, 0.12)',
      label: 'Record',
    };
  }

  switch (viewerKind) {
    case 'photo-book':
      return {
        icon: <ImageIcon size={size} strokeWidth={1.8} />,
        color: '#2dd4bf',
        bgTint: 'rgba(45, 212, 191, 0.12)',
        label: 'Photo Book',
      };
    case 'pdf-book':
      return {
        icon: <BookOpen size={size} strokeWidth={1.8} />,
        color: '#fb7185',
        bgTint: 'rgba(251, 113, 133, 0.12)',
        label: 'PDF Book',
      };
    case 'pptx-book':
      return {
        icon: <Presentation size={size} strokeWidth={1.8} />,
        color: '#fb923c',
        bgTint: 'rgba(251, 146, 60, 0.12)',
        label: 'Slide Book',
      };
    case 'excel-clip':
      return {
        icon: <FileSpreadsheet size={size} strokeWidth={1.8} />,
        color: '#34d399',
        bgTint: 'rgba(52, 211, 153, 0.12)',
        label: 'Sheet',
      };
    case 'secret-browser':
      return {
        icon: <Globe size={size} strokeWidth={1.8} />,
        color: '#38bdf8',
        bgTint: 'rgba(56, 189, 248, 0.12)',
        label: 'Web Page',
      };
    case 'zip-archive':
      return {
        icon: <Archive size={size} strokeWidth={1.8} />,
        color: '#fbbf24',
        bgTint: 'rgba(251, 191, 36, 0.12)',
        label: 'Archive',
      };
    case 'crt-video':
      return {
        icon: <Film size={size} strokeWidth={1.8} />,
        color: '#a78bfa',
        bgTint: 'rgba(167, 139, 250, 0.12)',
        label: 'Video',
      };
    case 'crt-audio':
      return {
        icon: <Music size={size} strokeWidth={1.8} />,
        color: '#f472b6',
        bgTint: 'rgba(244, 114, 182, 0.12)',
        label: 'Audio',
      };
    case 'notebook':
      return {
        icon: <FileCode2 size={size} strokeWidth={1.8} />,
        color: '#86efac',
        bgTint: 'rgba(134, 239, 172, 0.12)',
        label: 'Document',
      };
    default:
      return {
        icon: <HardDrive size={size} strokeWidth={1.8} />,
        color: '#94a3b8',
        bgTint: 'rgba(148, 163, 184, 0.12)',
        label: 'File',
      };
  }
}
