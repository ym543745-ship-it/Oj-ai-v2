import React, { useMemo, useRef, useState } from 'react';
import {
  Download,
  Eye,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Play,
  Save,
  Trash2,
} from 'lucide-react';
import { VfsMap } from '../types';
import { formatBytes, listChildren, makeDir, removeNode, writeFile } from '../lib/vfs';
import { triggerBlobDownload } from '../lib/download';
import { MarkdownRenderer } from './MarkdownRenderer';

interface FilesViewProps {
  vfs: VfsMap;
  onChangeVfs: (next: VfsMap) => void;
  selectedPath: string;
  onSelectPath: (path: string) => void;
  onRunCommand: (cmd: string) => void;
  onTestInBrowser?: (path: string) => void;
}

const SKIP_DIR_RE = /(^|\/)(node_modules|\.git|dist|build|\.next|__pycache__|\.venv|venv|\.cache|target)(\/|$)/i;

function isTextOrCodeFile(file: File): boolean {
  if (file.type.startsWith('text/')) return true;
  const name = file.name.toLowerCase();
  if (['makefile', 'dockerfile', 'license', 'readme', '.gitignore', '.env.example'].includes(name)) {
    return true;
  }
  return /\.(md|txt|json|csv|js|ts|tsx|jsx|mjs|cjs|css|scss|html|htm|svg|xml|py|cpp|cc|cxx|c|h|hpp|rs|go|java|kt|swift|rb|php|pl|sh|bash|zsh|sql|toml|yml|yaml|cmake|ini|cfg|conf)$/i.test(
    name
  );
}

export const FilesView: React.FC<FilesViewProps> = ({
  vfs,
  onChangeVfs,
  selectedPath,
  onSelectPath,
  onRunCommand,
  onTestInBrowser,
}) => {
  const [newPath, setNewPath] = useState('');
  const [previewMode, setPreviewMode] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const folderEntries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [p, node] of Object.entries(vfs)) {
      if (node.type === 'dir' && p !== '/') {
        if (!counts.has(p)) counts.set(p, 0);
      }
      if (node.type === 'file') {
        const parts = p.split('/').filter(Boolean);
        let cur = '';
        for (let i = 0; i < parts.length - 1; i++) {
          cur += '/' + parts[i];
          counts.set(cur, (counts.get(cur) || 0) + 1);
        }
      }
    }
    return Array.from(counts.entries())
      .map(([path, fileCount]) => ({ path, fileCount }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }, [vfs]);

  const fileEntries = useMemo(
    () =>
      Object.entries(vfs)
        .filter(([k, node]) => node.type === 'file' && k !== '/')
        .sort(([a], [b]) => a.localeCompare(b)),
    [vfs]
  );

  const currentNode = vfs[selectedPath];
  const isFolderSelected =
    Boolean(selectedPath) &&
    (currentNode?.type === 'dir' || folderEntries.some((f) => f.path === selectedPath));
  const folderChildren = useMemo(
    () => (isFolderSelected ? listChildren(vfs, selectedPath) : []),
    [isFolderSelected, vfs, selectedPath]
  );
  const folderTotalFiles = useMemo(() => {
    if (!isFolderSelected) return 0;
    const prefix = selectedPath === '/' ? '/' : `${selectedPath}/`;
    return fileEntries.filter(([p]) => p.startsWith(prefix)).length;
  }, [isFolderSelected, selectedPath, fileEntries]);

  const content = currentNode?.type === 'file' ? currentNode.content ?? '' : '';
  const isHtml = selectedPath.endsWith('.html') || selectedPath.endsWith('.htm');
  const isMd = selectedPath.endsWith('.md');
  const isJs = selectedPath.endsWith('.js') || selectedPath.endsWith('.mjs');

  const resolveCreatePath = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return '';
    if (clean.startsWith('/')) return clean;
    if (isFolderSelected && selectedPath) {
      return `${selectedPath === '/' ? '' : selectedPath}/${clean}`;
    }
    return `/workspace/${clean}`;
  };

  const handleCreateFile = () => {
    const path = resolveCreatePath(newPath);
    if (!path) return;
    onChangeVfs(writeFile(vfs, path, ''));
    onSelectPath(path);
    setNewPath('');
    setPreviewMode(false);
  };

  const handleCreateDir = () => {
    const path = resolveCreatePath(newPath);
    if (!path) return;
    onChangeVfs(makeDir(vfs, path));
    onSelectPath(path);
    setNewPath('');
  };

  const handleFolderUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;

    const MAX_FILES = 60;
    const MAX_FILE_BYTES = 200 * 1024;
    let nextVfs = vfs;
    let imported = 0;
    let skipped = 0;
    let topFolder = '';

    for (const file of files) {
      const rel = ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name)
        .replace(/\\/g, '/')
        .replace(/^\/+/, '');
      if (!topFolder && rel.includes('/')) {
        topFolder = rel.split('/')[0];
      }
      if (SKIP_DIR_RE.test(rel) || file.name === '.DS_Store' || imported >= MAX_FILES) {
        skipped += 1;
        continue;
      }
      if (file.size > MAX_FILE_BYTES || !isTextOrCodeFile(file)) {
        skipped += 1;
        continue;
      }
      try {
        const text = await file.text();
        nextVfs = writeFile(nextVfs, `/workspace/${rel}`, text);
        imported += 1;
      } catch {
        skipped += 1;
      }
    }

    if (imported > 0) {
      onChangeVfs(nextVfs);
      if (topFolder) {
        onSelectPath(`/workspace/${topFolder}`);
      }
      setUploadNotice(`Imported ${imported} file${imported === 1 ? '' : 's'}${skipped ? ` (${skipped} skipped)` : ''}`);
    } else {
      setUploadNotice('No supported text or code files found.');
    }
    window.setTimeout(() => setUploadNotice(null), 3200);
  };

  const handleDelete = (path: string) => {
    const res = removeNode(vfs, path, true);
    if (!res.error) {
      onChangeVfs(res.vfs);
      if (selectedPath === path || selectedPath.startsWith(`${path}/`)) {
        const fallback = Object.keys(res.vfs).find((k) => res.vfs[k].type === 'file') || '/workspace';
        onSelectPath(fallback);
      }
    }
  };

  const handleDownload = () => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    triggerBlobDownload(blob, selectedPath.split('/').pop() || 'file.txt');
  };

  return (
    <div className="h-full flex flex-col md:flex-row min-h-0 bg-transparent text-[#0D0D0D] dark:text-[#ECECEC]">
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        onChange={(e) => void handleFolderUpload(e)}
      />

      {/* File & folder sidebar */}
      <aside className="w-full md:w-64 border-b md:border-b-0 md:border-r border-black/[0.08] dark:border-white/[0.1] bg-[#FAFAFA] dark:bg-[#111111] flex flex-col shrink-0 max-h-64 md:max-h-none">
        <div className="p-3 border-b border-black/[0.08] dark:border-white/[0.1] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
              Workspace
            </div>
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-black/10 dark:border-white/15 bg-white dark:bg-[#1C1C1E] text-[11px] font-medium hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
            >
              <FolderUp className="w-3 h-3" />
              Upload folder
            </button>
          </div>

          {uploadNotice && (
            <div className="text-[11px] text-neutral-600 dark:text-neutral-300 bg-black/[0.04] dark:bg-white/[0.08] px-2.5 py-1.5 rounded-lg">
              {uploadNotice}
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newPath}
              onChange={(e) => setNewPath(e.target.value)}
              placeholder={isFolderSelected ? 'new.md' : 'notes/new.md'}
              onKeyDown={(e) => e.key === 'Enter' && handleCreateFile()}
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-black/10 dark:border-white/15 bg-white dark:bg-black text-[16px] sm:text-xs font-mono focus:outline-none"
            />
            <button
              type="button"
              onClick={handleCreateFile}
              title="New file"
              className="p-1.5 rounded-lg border border-black/10 dark:border-white/15 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <FilePlus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleCreateDir}
              title="New folder"
              className="p-1.5 rounded-lg border border-black/10 dark:border-white/15 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto py-1">
          {folderEntries.length > 0 && (
            <div className="pb-1 mb-1 border-b border-black/[0.06] dark:border-white/[0.08]">
              <div className="px-3 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                Folders
              </div>
              {folderEntries.map((folder) => {
                const active = folder.path === selectedPath;
                return (
                  <div
                    key={folder.path}
                    onClick={() => {
                      onSelectPath(folder.path);
                      setPreviewMode(false);
                    }}
                    className={`group flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer transition-colors ${
                      active
                        ? 'bg-black/[0.07] dark:bg-white/[0.12] text-[#0D0D0D] dark:text-white font-medium'
                        : 'text-neutral-700 dark:text-neutral-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {active ? (
                        <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Folder className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                      )}
                      <span className="font-mono truncate">
                        {folder.path === '/workspace' ? 'workspace' : folder.path.replace(/^\/workspace\//, '')}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[11px] text-neutral-400 tabular-nums">{folder.fileCount}</span>
                      {folder.path !== '/workspace' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDelete(folder.path);
                          }}
                          title="Delete folder"
                          className="opacity-75 md:opacity-0 md:group-hover:opacity-100 p-1 text-neutral-400 hover:text-rose-500 transition-opacity"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="px-3 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
            Files
          </div>
          {fileEntries.map(([path, node]) => {
            const active = path === selectedPath;
            return (
              <div
                key={path}
                className={`group flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer transition-colors ${
                  active
                    ? 'bg-black/[0.07] dark:bg-white/[0.12] text-[#0D0D0D] dark:text-white font-medium'
                    : 'text-neutral-700 dark:text-neutral-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                }`}
                onClick={() => {
                  onSelectPath(path);
                  setPreviewMode(false);
                }}
              >
                <div className="min-w-0">
                  <div className="font-mono truncate">{path.replace(/^\/workspace\//, '')}</div>
                  <div className="text-[11px] text-neutral-400 tabular-nums">
                    {formatBytes(node.content?.length ?? 0)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDelete(path);
                  }}
                  title="Delete file"
                  className="opacity-75 md:opacity-0 md:group-hover:opacity-100 p-1 text-neutral-400 hover:text-rose-500 transition-opacity"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Editor or folder pane */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {isFolderSelected ? (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#111111] shrink-0">
              <div className="flex items-center gap-2 min-w-0 text-xs">
                <FolderOpen className="w-4 h-4 text-neutral-500 shrink-0" />
                <span className="font-mono font-semibold truncate">{selectedPath}</span>
                <span className="text-neutral-400">·</span>
                <span className="text-neutral-500 tabular-nums">
                  {folderTotalFiles} file{folderTotalFiles === 1 ? '' : 's'}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const name = `file_${Date.now().toString(36).slice(-4)}.txt`;
                    const target = `${selectedPath === '/' ? '' : selectedPath}/${name}`;
                    onChangeVfs(writeFile(vfs, target, ''));
                    onSelectPath(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-black/10 dark:border-white/15 text-xs hover:bg-black/[0.05] dark:hover:bg-white/[0.08] whitespace-nowrap"
                >
                  <FilePlus className="w-3.5 h-3.5" />
                  New file in folder
                </button>
                {selectedPath !== '/workspace' && (
                  <button
                    type="button"
                    onClick={() => handleDelete(selectedPath)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete folder
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6">
              {folderChildren.length === 0 ? (
                <div className="text-sm text-neutral-500 py-8 text-center">
                  This folder is empty. Create a file inside it or upload a folder from your device.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-w-4xl">
                  {folderChildren.map((child) => (
                    <button
                      key={child.path}
                      type="button"
                      onClick={() => {
                        onSelectPath(child.path);
                        setPreviewMode(false);
                      }}
                      className="flex items-center gap-3 p-3 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-[#FAFAFA] dark:bg-[#161616] hover:bg-[#F2F2F2] dark:hover:bg-[#1F1F1F] text-left transition-colors"
                    >
                      {child.type === 'dir' ? (
                        <Folder className="w-4 h-4 text-neutral-500 shrink-0" />
                      ) : (
                        <FilePlus className="w-4 h-4 text-neutral-500 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-mono font-medium truncate">{child.name}</div>
                        <div className="text-[11px] text-neutral-400 tabular-nums">
                          {child.type === 'dir' ? 'Folder' : formatBytes(child.size)}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : currentNode?.type === 'file' ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#111111] shrink-0">
              <div className="flex items-center gap-2 min-w-0 text-xs">
                <span className="font-mono font-medium truncate">{selectedPath}</span>
                <span className="text-neutral-400">·</span>
                <span className="text-neutral-500 tabular-nums">{formatBytes(content.length)}</span>
                {savedNotice && <span className="text-emerald-600 dark:text-emerald-400">Saved</span>}
              </div>

              <div className="flex items-center gap-1.5">
                {isJs && (
                  <button
                    type="button"
                    onClick={() => onRunCommand(`node ${selectedPath}`)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-black/10 dark:border-white/15 text-xs hover:bg-black/[0.05] dark:hover:bg-white/[0.08] whitespace-nowrap"
                  >
                    <Play className="w-3 h-3" />
                    Run in terminal
                  </button>
                )}
                {(isHtml || isMd) && (
                  <button
                    type="button"
                    onClick={() => setPreviewMode((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs whitespace-nowrap transition-colors ${
                      previewMode
                        ? 'accent-border accent-text'
                        : 'border-black/10 dark:border-white/15 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    <Eye className="w-3 h-3" />
                    {previewMode ? 'Edit' : 'Preview'}
                  </button>
                )}
                {isHtml && onTestInBrowser && (
                  <button
                    type="button"
                    onClick={() => onTestInBrowser(selectedPath)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg accent-bg text-xs font-medium whitespace-nowrap"
                  >
                    <Play className="w-3 h-3" />
                    Test in App Tester
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onChangeVfs(writeFile(vfs, selectedPath, content));
                    setSavedNotice(true);
                    window.setTimeout(() => setSavedNotice(false), 1200);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-black/10 dark:border-white/15 text-xs hover:bg-black/[0.05] dark:hover:bg-white/[0.08] whitespace-nowrap"
                >
                  <Save className="w-3 h-3" />
                  Save
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  title="Download file"
                  aria-label="Download file"
                  className="p-1.5 rounded-lg border border-black/10 dark:border-white/15 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(selectedPath)}
                  title="Delete file"
                  aria-label="Delete file"
                  className="p-1.5 rounded-lg border border-black/10 dark:border-white/15 text-neutral-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {previewMode && isHtml ? (
              <iframe
                title={`Preview ${selectedPath}`}
                sandbox="allow-scripts"
                srcDoc={content}
                className="flex-1 w-full bg-white border-0"
              />
            ) : previewMode && isMd ? (
              <div className="flex-1 overflow-y-auto px-6 py-6 max-w-3xl">
                <MarkdownRenderer content={content} onRunCommand={onRunCommand} />
              </div>
            ) : (
              <textarea
                value={content}
                onChange={(e) => onChangeVfs(writeFile(vfs, selectedPath, e.target.value))}
                spellCheck={false}
                className="flex-1 w-full p-5 bg-transparent text-[#0D0D0D] dark:text-[#ECECEC] font-mono text-[13px] leading-relaxed resize-none focus:outline-none"
              />
            )}
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-sm text-neutral-500 p-6">
            Select a file or folder from the left, or upload a folder.
          </div>
        )}
      </div>
    </div>
  );
};
