// Lightweight offline SHA-256 PIN hashing helper for per-folder PIN locks

export async function hashFolderPin(folderId: string, pin: string): Promise<string> {
  const input = new TextEncoder().encode(`MV-FOLDER-PIN:v1:${folderId}:${pin.trim()}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function verifyFolderPin(
  folderId: string,
  pin: string,
  expectedHash: string
): Promise<boolean> {
  const actual = await hashFolderPin(folderId, pin);
  return actual === expectedHash;
}
