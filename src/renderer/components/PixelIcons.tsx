import React from 'react';
import type { FolderIconId } from '../../shared/types';

interface IconProps {
  className?: string;
  size?: number;
}

export const MvLogoPixel: React.FC<IconProps> = ({ className = '', size = 44 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    className={className}
    style={{ shapeRendering: 'crispEdges' }}
  >
    {/* Outer pixel frame */}
    <rect x="1" y="1" width="22" height="2" fill="currentColor" />
    <rect x="1" y="21" width="22" height="2" fill="currentColor" />
    <rect x="1" y="3" width="2" height="18" fill="currentColor" />
    <rect x="21" y="3" width="2" height="18" fill="currentColor" />
    {/* M */}
    <rect x="4" y="6" width="2" height="12" fill="currentColor" />
    <rect x="6" y="8" width="2" height="2" fill="currentColor" />
    <rect x="8" y="10" width="2" height="2" fill="currentColor" />
    <rect x="10" y="8" width="2" height="2" fill="currentColor" />
    <rect x="11" y="6" width="2" height="12" fill="currentColor" />
    {/* V */}
    <rect x="14" y="6" width="2" height="8" fill="currentColor" />
    <rect x="16" y="14" width="2" height="4" fill="currentColor" />
    <rect x="18" y="6" width="2" height="8" fill="currentColor" />
  </svg>
);

export const PixelLockIcon: React.FC<IconProps & { unlocked?: boolean }> = ({
  className = '',
  size = 20,
  unlocked = false,
}) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} style={{ shapeRendering: 'crispEdges' }}>
    {unlocked ? (
      <>
        <rect x="5" y="1" width="6" height="2" fill="currentColor" />
        <rect x="4" y="3" width="2" height="2" fill="currentColor" />
        <rect x="10" y="3" width="2" height="4" fill="currentColor" />
      </>
    ) : (
      <>
        <rect x="5" y="1" width="6" height="2" fill="currentColor" />
        <rect x="4" y="3" width="2" height="4" fill="currentColor" />
        <rect x="10" y="3" width="2" height="4" fill="currentColor" />
      </>
    )}
    <rect x="2" y="7" width="12" height="8" fill="currentColor" opacity="0.22" />
    <rect x="2" y="7" width="12" height="2" fill="currentColor" />
    <rect x="2" y="13" width="12" height="2" fill="currentColor" />
    <rect x="2" y="7" width="2" height="8" fill="currentColor" />
    <rect x="12" y="7" width="2" height="8" fill="currentColor" />
    <rect x="7" y="10" width="2" height="2" fill="currentColor" />
  </svg>
);

export const PixelFolderIcon: React.FC<
  IconProps & { variant?: FolderIconId; color?: string }
> = ({ className = '', size = 18, variant = 'folder', color }) => {
  const badgeColor = 'var(--mv-primary-bright)';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      style={{ shapeRendering: 'crispEdges', color: color || undefined }}
    >
      <rect x="1" y="3" width="6" height="2" fill="currentColor" />
      <rect x="1" y="5" width="14" height="9" fill="currentColor" opacity="0.22" />
      <rect x="1" y="5" width="14" height="1" fill="currentColor" />
      <rect x="1" y="13" width="14" height="1" fill="currentColor" />
      <rect x="1" y="5" width="1" height="9" fill="currentColor" />
      <rect x="14" y="5" width="1" height="9" fill="currentColor" />
      {variant === 'people' && (
        <>
          <rect x="7" y="7" width="2" height="2" fill={badgeColor} />
          <rect x="5" y="10" width="6" height="2" fill={badgeColor} />
        </>
      )}
      {variant === 'keys' && (
        <>
          <rect x="5" y="8" width="3" height="3" fill={badgeColor} />
          <rect x="8" y="9" width="4" height="1" fill={badgeColor} />
          <rect x="10" y="10" width="1" height="1" fill={badgeColor} />
        </>
      )}
      {variant === 'photos' && (
        <>
          <rect x="4" y="7" width="8" height="5" fill={badgeColor} opacity="0.5" />
          <rect x="5" y="8" width="2" height="2" fill={badgeColor} />
          <rect x="8" y="10" width="3" height="2" fill={badgeColor} />
        </>
      )}
      {variant === 'video' && (
        <>
          <rect x="6" y="7" width="2" height="5" fill={badgeColor} />
          <rect x="8" y="8" width="2" height="3" fill={badgeColor} />
          <rect x="10" y="9" width="1" height="1" fill={badgeColor} />
        </>
      )}
      {variant === 'docs' && (
        <>
          <rect x="5" y="7" width="6" height="1" fill={badgeColor} />
          <rect x="5" y="9" width="6" height="1" fill={badgeColor} />
          <rect x="5" y="11" width="4" height="1" fill={badgeColor} />
        </>
      )}
      {variant === 'links' && (
        <>
          <rect x="4" y="9" width="3" height="2" fill={badgeColor} />
          <rect x="7" y="9" width="2" height="1" fill={badgeColor} />
          <rect x="9" y="8" width="3" height="2" fill={badgeColor} />
        </>
      )}
      {variant === 'shield' && (
        <>
          <rect x="6" y="7" width="4" height="3" fill={badgeColor} />
          <rect x="7" y="10" width="2" height="2" fill={badgeColor} />
        </>
      )}
    </svg>
  );
};

export const PixelWhiteRabbit: React.FC<IconProps> = ({ className = '', size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} style={{ shapeRendering: 'crispEdges' }}>
    {/* Pixel White Rabbit (Matrix Reference) */}
    <rect x="4" y="1" width="2" height="5" fill="currentColor" />
    <rect x="10" y="1" width="2" height="5" fill="currentColor" />
    <rect x="4" y="6" width="8" height="5" fill="currentColor" />
    <rect x="3" y="7" width="10" height="3" fill="currentColor" />
    <rect x="5" y="7" width="2" height="2" fill="#000" />
    <rect x="9" y="7" width="2" height="2" fill="#000" />
    <rect x="7" y="9" width="2" height="1" fill="var(--mv-danger)" />
    <rect x="5" y="11" width="6" height="3" fill="currentColor" />
    <rect x="4" y="14" width="3" height="1" fill="currentColor" />
    <rect x="9" y="14" width="3" height="1" fill="currentColor" />
  </svg>
);

export const PixelArtifactIcon: React.FC<
  IconProps & {
    type:
      | 'photo-book'
      | 'pdf-book'
      | 'pptx-book'
      | 'excel-clip'
      | 'secret-browser'
      | 'zip-archive'
      | 'notebook'
      | 'crt-video'
      | 'crt-audio'
      | 'cartridge'
      | 'person'
      | 'password'
      | 'link'
      | 'custom';
  }
> = ({ className = '', size = 28, type }) => {
  switch (type) {
    case 'zip-archive':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} style={{ shapeRendering: 'crispEdges' }}>
          <rect x="2" y="3" width="16" height="14" fill="currentColor" opacity="0.2" />
          <rect x="2" y="3" width="16" height="2" fill="currentColor" />
          <rect x="2" y="15" width="16" height="2" fill="currentColor" />
          <rect x="2" y="3" width="2" height="14" fill="currentColor" />
          <rect x="16" y="3" width="2" height="14" fill="currentColor" />
          <rect x="9" y="5" width="2" height="2" fill="var(--mv-warning)" />
          <rect x="11" y="7" width="2" height="2" fill="var(--mv-warning)" />
          <rect x="9" y="9" width="2" height="2" fill="var(--mv-warning)" />
          <rect x="11" y="11" width="2" height="2" fill="var(--mv-warning)" />
          <rect x="8" y="13" width="4" height="2" fill="var(--mv-primary-bright)" />
        </svg>
      );
    case 'secret-browser':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} style={{ shapeRendering: 'crispEdges' }}>
          <rect x="2" y="3" width="16" height="14" fill="currentColor" opacity="0.2" />
          <rect x="2" y="3" width="16" height="2" fill="currentColor" />
          <rect x="2" y="7" width="16" height="1" fill="currentColor" />
          <rect x="2" y="15" width="16" height="2" fill="currentColor" />
          <rect x="2" y="3" width="2" height="14" fill="currentColor" />
          <rect x="16" y="3" width="2" height="14" fill="currentColor" />
          <rect x="5" y="5" width="1" height="1" fill="var(--mv-danger)" />
          <rect x="7" y="5" width="1" height="1" fill="var(--mv-warning)" />
          <rect x="9" y="5" width="1" height="1" fill="var(--mv-primary-bright)" />
          <rect x="6" y="10" width="2" height="3" fill="var(--mv-accent)" />
          <rect x="12" y="10" width="2" height="3" fill="var(--mv-accent)" />
          <rect x="9" y="9" width="2" height="5" fill="var(--mv-primary-bright)" />
        </svg>
      );
    case 'photo-book':
    case 'pdf-book':
    case 'pptx-book':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} style={{ shapeRendering: 'crispEdges' }}>
          {/* Open pixel book */}
          <rect x="1" y="4" width="8" height="12" fill="currentColor" opacity="0.2" />
          <rect x="11" y="4" width="8" height="12" fill="currentColor" opacity="0.2" />
          <rect x="1" y="3" width="8" height="2" fill="currentColor" />
          <rect x="11" y="3" width="8" height="2" fill="currentColor" />
          <rect x="1" y="15" width="18" height="2" fill="currentColor" />
          <rect x="1" y="4" width="2" height="12" fill="currentColor" />
          <rect x="17" y="4" width="2" height="12" fill="currentColor" />
          <rect x="9" y="4" width="2" height="12" fill="currentColor" />
          {type === 'photo-book' && (
            <>
              <rect x="4" y="7" width="4" height="5" fill="var(--mv-accent)" />
              <rect x="12" y="7" width="4" height="5" fill="var(--mv-primary-bright)" />
            </>
          )}
          {type === 'pdf-book' && (
            <>
              <rect x="4" y="7" width="4" height="1" fill="var(--mv-danger)" />
              <rect x="4" y="9" width="4" height="1" fill="currentColor" />
              <rect x="4" y="11" width="3" height="1" fill="currentColor" />
              <rect x="12" y="7" width="4" height="1" fill="currentColor" />
              <rect x="12" y="9" width="4" height="1" fill="currentColor" />
              <rect x="12" y="11" width="4" height="1" fill="currentColor" />
            </>
          )}
          {type === 'pptx-book' && (
            <>
              <rect x="4" y="7" width="4" height="4" fill="var(--mv-warning)" opacity="0.8" />
              <rect x="12" y="7" width="4" height="2" fill="var(--mv-warning)" />
              <rect x="12" y="10" width="4" height="2" fill="currentColor" />
            </>
          )}
        </svg>
      );
    case 'excel-clip':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} style={{ shapeRendering: 'crispEdges' }}>
          {/* Metal clipboard + clipped grid sheet */}
          <rect x="6" y="1" width="8" height="3" fill="var(--mv-primary-bright)" />
          <rect x="8" y="0" width="4" height="2" fill="var(--mv-accent)" />
          <rect x="3" y="3" width="14" height="16" fill="currentColor" opacity="0.2" />
          <rect x="3" y="3" width="14" height="2" fill="currentColor" />
          <rect x="3" y="17" width="14" height="2" fill="currentColor" />
          <rect x="3" y="3" width="2" height="16" fill="currentColor" />
          <rect x="15" y="3" width="2" height="16" fill="currentColor" />
          {/* Grid cells */}
          <rect x="6" y="7" width="3" height="2" fill="var(--mv-accent)" />
          <rect x="10" y="7" width="4" height="2" fill="currentColor" />
          <rect x="6" y="10" width="3" height="2" fill="currentColor" />
          <rect x="10" y="10" width="4" height="2" fill="var(--mv-accent)" />
          <rect x="6" y="13" width="8" height="2" fill="currentColor" opacity="0.6" />
        </svg>
      );
    case 'notebook':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} style={{ shapeRendering: 'crispEdges' }}>
          <rect x="4" y="2" width="13" height="16" fill="currentColor" opacity="0.2" />
          <rect x="4" y="2" width="13" height="2" fill="currentColor" />
          <rect x="4" y="16" width="13" height="2" fill="currentColor" />
          <rect x="4" y="2" width="2" height="16" fill="currentColor" />
          <rect x="15" y="2" width="2" height="16" fill="currentColor" />
          {/* Binding rings */}
          <rect x="2" y="5" width="3" height="1" fill="var(--mv-primary-bright)" />
          <rect x="2" y="9" width="3" height="1" fill="var(--mv-primary-bright)" />
          <rect x="2" y="13" width="3" height="1" fill="var(--mv-primary-bright)" />
          <rect x="7" y="6" width="6" height="1" fill="currentColor" />
          <rect x="7" y="9" width="6" height="1" fill="currentColor" />
          <rect x="7" y="12" width="4" height="1" fill="currentColor" />
        </svg>
      );
    case 'crt-video':
    case 'crt-audio':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} style={{ shapeRendering: 'crispEdges' }}>
          <rect x="2" y="3" width="16" height="12" fill="currentColor" opacity="0.2" />
          <rect x="2" y="3" width="16" height="2" fill="currentColor" />
          <rect x="2" y="13" width="16" height="2" fill="currentColor" />
          <rect x="2" y="3" width="2" height="12" fill="currentColor" />
          <rect x="16" y="3" width="2" height="12" fill="currentColor" />
          <rect x="6" y="16" width="8" height="2" fill="currentColor" />
          {type === 'crt-video' ? (
            <>
              <rect x="8" y="6" width="2" height="6" fill="var(--mv-accent)" />
              <rect x="10" y="7" width="2" height="4" fill="var(--mv-accent)" />
              <rect x="12" y="8" width="2" height="2" fill="var(--mv-accent)" />
            </>
          ) : (
            <>
              <rect x="6" y="9" width="2" height="3" fill="var(--mv-accent)" />
              <rect x="9" y="6" width="2" height="6" fill="var(--mv-primary-bright)" />
              <rect x="12" y="8" width="2" height="4" fill="var(--mv-accent)" />
            </>
          )}
        </svg>
      );
    case 'person':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} style={{ shapeRendering: 'crispEdges' }}>
          <rect x="2" y="2" width="16" height="16" fill="currentColor" opacity="0.16" />
          <rect x="2" y="2" width="16" height="2" fill="currentColor" />
          <rect x="2" y="16" width="16" height="2" fill="currentColor" />
          <rect x="2" y="2" width="2" height="16" fill="currentColor" />
          <rect x="16" y="2" width="2" height="16" fill="currentColor" />
          <rect x="8" y="5" width="4" height="4" fill="var(--mv-primary-bright)" />
          <rect x="6" y="10" width="8" height="4" fill="var(--mv-accent)" />
        </svg>
      );
    case 'password':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} style={{ shapeRendering: 'crispEdges' }}>
          <rect x="2" y="6" width="7" height="8" fill="currentColor" opacity="0.25" />
          <rect x="2" y="6" width="7" height="2" fill="currentColor" />
          <rect x="2" y="12" width="7" height="2" fill="currentColor" />
          <rect x="2" y="6" width="2" height="8" fill="currentColor" />
          <rect x="7" y="6" width="2" height="8" fill="currentColor" />
          <rect x="9" y="9" width="9" height="2" fill="var(--mv-primary-bright)" />
          <rect x="13" y="11" width="2" height="3" fill="var(--mv-primary-bright)" />
          <rect x="16" y="11" width="2" height="2" fill="var(--mv-primary-bright)" />
        </svg>
      );
    case 'link':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} style={{ shapeRendering: 'crispEdges' }}>
          <rect x="2" y="8" width="7" height="6" fill="currentColor" opacity="0.2" />
          <rect x="2" y="8" width="7" height="2" fill="currentColor" />
          <rect x="2" y="12" width="7" height="2" fill="currentColor" />
          <rect x="2" y="8" width="2" height="6" fill="currentColor" />
          <rect x="11" y="6" width="7" height="6" fill="currentColor" opacity="0.2" />
          <rect x="11" y="6" width="7" height="2" fill="currentColor" />
          <rect x="11" y="10" width="7" height="2" fill="currentColor" />
          <rect x="16" y="6" width="2" height="6" fill="currentColor" />
          <rect x="7" y="9" width="6" height="2" fill="var(--mv-primary-bright)" />
        </svg>
      );
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} style={{ shapeRendering: 'crispEdges' }}>
          {/* Encrypted Data Cartridge */}
          <rect x="3" y="2" width="14" height="16" fill="currentColor" opacity="0.2" />
          <rect x="3" y="2" width="14" height="2" fill="currentColor" />
          <rect x="3" y="16" width="14" height="2" fill="currentColor" />
          <rect x="3" y="2" width="2" height="16" fill="currentColor" />
          <rect x="15" y="2" width="2" height="16" fill="currentColor" />
          <rect x="6" y="5" width="8" height="5" fill="var(--mv-primary-bright)" opacity="0.85" />
          <rect x="6" y="13" width="2" height="2" fill="var(--mv-accent)" />
          <rect x="9" y="13" width="2" height="2" fill="var(--mv-accent)" />
          <rect x="12" y="13" width="2" height="2" fill="var(--mv-accent)" />
        </svg>
      );
  }
};
