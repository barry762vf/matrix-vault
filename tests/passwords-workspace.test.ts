import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PasswordsWorkspace } from '../src/renderer/workspaces/PasswordsWorkspace';
import type { VaultItem } from '../src/shared/types';

function makePwdItem(
  id: string,
  title: string,
  service: string,
  password: string,
  opts?: { totpSecret?: string; url?: string; username?: string; favorite?: boolean }
): VaultItem {
  const now = '2026-12-18T00:00:00.000Z';
  return {
    id,
    kind: 'password',
    folderId: 'fld-passwords',
    title,
    tags: [],
    favorite: Boolean(opts?.favorite),
    createdAt: now,
    updatedAt: now,
    password: {
      service,
      username: opts?.username ?? 'alice',
      password,
      totpSecret: opts?.totpSecret,
      url: opts?.url,
      category: 'social',
      recoveryCodes: [],
      customFields: [],
    },
  };
}

describe('PasswordsWorkspace regression checks', () => {
  const noop = vi.fn();

  it('renders cleanly with 0, 1, and multiple password items without React hook violations', () => {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(PasswordsWorkspace, {
        items: [],
        onCopySecret: noop,
        onNewPassword: noop,
        onEditItem: noop,
        onToggleFavorite: noop,
        onTrashItem: noop,
      })
    );
    expect(emptyHtml).toContain('Passwords');

    const oneItem = [
      makePwdItem('pwd-1', 'GitHub Account', 'GitHub', 'V3ryStr0ng!Matrix#99', {
        url: 'https://github.com/login',
        favorite: true,
      }),
    ];
    const oneHtml = renderToStaticMarkup(
      React.createElement(PasswordsWorkspace, {
        items: oneItem,
        onCopySecret: noop,
        onNewPassword: noop,
        onEditItem: noop,
        onToggleFavorite: noop,
        onTrashItem: noop,
      })
    );
    expect(oneHtml).toContain('GitHub Account');
    expect(oneHtml).toContain('Copy Password');
    expect(oneHtml).toContain('https://github.com/login');

    const multiItems = [
      ...oneItem,
      makePwdItem('pwd-2', 'Instagram', 'Instagram', 'weakpass', {
        username: 'barry762',
      }),
      makePwdItem('pwd-3', 'Bank Portal', 'Bank', 'weakpass', {
        totpSecret: 'JBSWY3DPEHPK3PXP',
      }),
    ];
    const multiHtml = renderToStaticMarkup(
      React.createElement(PasswordsWorkspace, {
        items: multiItems,
        onCopySecret: noop,
        onNewPassword: noop,
        onEditItem: noop,
        onToggleFavorite: noop,
        onTrashItem: noop,
      })
    );
    expect(multiHtml).toContain('Instagram');
    expect(multiHtml).toContain('Bank Portal');
    expect(multiHtml).toContain('Weak');
    expect(multiHtml).toContain('Reused');
  });
});
