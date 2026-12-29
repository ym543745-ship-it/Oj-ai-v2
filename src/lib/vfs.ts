import { VfsMap } from '../types';

export function normalizePath(input: string, cwd = '/workspace'): string {
  const raw = (input || '').trim();
  const combined = raw.startsWith('/') ? raw : `${cwd}/${raw}`;
  const parts = combined.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return '/' + resolved.join('/');
}

export function parentDir(p: string): string {
  const norm = normalizePath(p, '/');
  if (norm === '/') return '/';
  const idx = norm.lastIndexOf('/');
  return idx <= 0 ? '/' : norm.slice(0, idx);
}

export function baseName(p: string): string {
  const norm = normalizePath(p, '/');
  if (norm === '/') return '/';
  const idx = norm.lastIndexOf('/');
  return norm.slice(idx + 1);
}

export function listChildren(vfs: VfsMap, dirPath: string): { name: string; path: string; type: 'file' | 'dir'; size: number; updatedAt: number }[] {
  const norm = normalizePath(dirPath, '/');
  const prefix = norm === '/' ? '/' : norm + '/';
  const map = new Map<string, { name: string; path: string; type: 'file' | 'dir'; size: number; updatedAt: number }>();

  for (const [key, node] of Object.entries(vfs)) {
    if (!key.startsWith(prefix) || key === norm) continue;
    const rest = key.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash === -1) {
      map.set(rest, {
        name: rest,
        path: key,
        type: node.type,
        size: node.type === 'file' ? (node.content?.length ?? 0) : 0,
        updatedAt: node.updatedAt,
      });
    } else {
      const childName = rest.slice(0, slash);
      if (!map.has(childName)) {
        map.set(childName, {
          name: childName,
          path: prefix + childName,
          type: 'dir',
          size: 0,
          updatedAt: node.updatedAt,
        });
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export function ensureParents(vfs: VfsMap, path: string): VfsMap {
  const next = { ...vfs };
  const norm = normalizePath(path, '/');
  const parts = norm.split('/').filter(Boolean);
  let cur = '';
  for (let i = 0; i < parts.length - 1; i++) {
    cur += '/' + parts[i];
    if (!next[cur]) {
      next[cur] = { type: 'dir', updatedAt: Date.now() };
    }
  }
  if (!next['/']) next['/'] = { type: 'dir', updatedAt: Date.now() };
  return next;
}

export function writeFile(vfs: VfsMap, path: string, content: string): VfsMap {
  const norm = normalizePath(path, '/');
  const next = ensureParents(vfs, norm);
  next[norm] = { type: 'file', content, updatedAt: Date.now() };
  return next;
}

export function makeDir(vfs: VfsMap, path: string): VfsMap {
  const norm = normalizePath(path, '/');
  const next = ensureParents(vfs, norm);
  next[norm] = { type: 'dir', updatedAt: Date.now() };
  return next;
}

export function removeNode(vfs: VfsMap, path: string, recursive = false): { vfs: VfsMap; error?: string } {
  const norm = normalizePath(path, '/');
  if (norm === '/') return { vfs, error: 'Cannot remove root directory /.' };
  const target = vfs[norm];
  if (!target) return { vfs, error: `No such file or directory: ${norm}` };

  const prefix = norm + '/';
  const descendants = Object.keys(vfs).filter((k) => k.startsWith(prefix));
  if (target.type === 'dir' && descendants.length > 0 && !recursive) {
    return { vfs, error: `Directory not empty: ${norm} (use -r to remove recursively)` };
  }

  const next = { ...vfs };
  delete next[norm];
  for (const d of descendants) delete next[d];
  return { vfs: next };
}

export function copyNode(vfs: VfsMap, srcPath: string, destPath: string): { vfs: VfsMap; error?: string } {
  const src = normalizePath(srcPath, '/');
  const dest = normalizePath(destPath, '/');
  const srcNode = vfs[src];
  if (!srcNode) return { vfs, error: `Source not found: ${src}` };

  let next = { ...vfs };
  if (srcNode.type === 'file') {
    const finalDest = vfs[dest]?.type === 'dir' ? normalizePath(`${dest}/${baseName(src)}`, '/') : dest;
    next = writeFile(next, finalDest, srcNode.content ?? '');
    return { vfs: next };
  }

  const prefix = src + '/';
  next = makeDir(next, dest);
  for (const [k, node] of Object.entries(vfs)) {
    if (k.startsWith(prefix)) {
      const targetKey = dest + k.slice(src.length);
      next[targetKey] = { ...node, updatedAt: Date.now() };
    }
  }
  return { vfs: next };
}

export function formatTree(vfs: VfsMap, dirPath: string, prefix = ''): string[] {
  const children = listChildren(vfs, dirPath);
  const lines: string[] = [];
  children.forEach((child, idx) => {
    const isLast = idx === children.length - 1;
    const connector = isLast ? '└── ' : '├── ';
    lines.push(`${prefix}${connector}${child.name}${child.type === 'dir' ? '/' : ''}`);
    if (child.type === 'dir') {
      const nextPrefix = prefix + (isLast ? '    ' : '│   ');
      lines.push(...formatTree(vfs, child.path, nextPrefix));
    }
  });
  return lines;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatContext(tokens: number): string {
  if (!tokens) return '—';
  if (tokens >= 1000000) return `${(tokens / 1000000).toFixed(1)}M`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`;
  return String(tokens);
}
