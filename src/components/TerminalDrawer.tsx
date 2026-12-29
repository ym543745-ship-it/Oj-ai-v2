import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, Terminal, Trash2, X } from 'lucide-react';
import { getTabCompletions } from '../lib/terminal';
import { VfsMap } from '../types';

export interface TerminalEntry {
  id: string;
  cwd: string;
  command: string;
  output: string;
  isError?: boolean;
  timestamp: number;
}

interface TerminalDrawerProps {
  open: boolean;
  onClose: () => void;
  height: number;
  onHeightChange: (h: number) => void;
  cwd: string;
  vfs: VfsMap;
  entries: TerminalEntry[];
  history: string[];
  busy: boolean;
  onExecute: (command: string) => void;
  onClear: () => void;
}

const QUICK_COMMANDS = ['help', 'ls -la', 'tree /', 'models', 'mcp'];

export const TerminalDrawer: React.FC<TerminalDrawerProps> = ({
  open,
  onClose,
  height,
  onHeightChange,
  cwd,
  vfs,
  entries,
  history,
  busy,
  onExecute,
  onClear,
}) => {
  const [input, setInput] = useState('');
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [expanded, setExpanded] = useState(false);
  const [completions, setCompletions] = useState<string[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [entries, busy, open]);

  if (!open) return null;

  const handleDragStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;

    const onMove = (ev: MouseEvent) => {
      const next = Math.min(window.innerHeight * 0.78, Math.max(170, startH + (startY - ev.clientY)));
      onHeightChange(Math.round(next));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const cmd = input;
    setInput('');
    setHistoryIndex(-1);
    setCompletions([]);
    if (!cmd.trim()) return;
    onExecute(cmd);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!history.length) return;
      const nextIdx = Math.min(history.length - 1, historyIndex + 1);
      setHistoryIndex(nextIdx);
      setInput(history[history.length - 1 - nextIdx] || '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex <= 0) {
        setHistoryIndex(-1);
        setInput('');
      } else {
        const nextIdx = historyIndex - 1;
        setHistoryIndex(nextIdx);
        setInput(history[history.length - 1 - nextIdx] || '');
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const matches = getTabCompletions(input, { cwd, vfs });
      if (matches.length === 1) {
        const parts = input.split(/\s+/);
        parts[parts.length - 1] = matches[0];
        setInput(parts.join(' '));
        setCompletions([]);
      } else if (matches.length > 1) {
        setCompletions(matches);
      }
    } else if (e.key === 'l' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onClear();
    }
  };

  return (
    <section
      aria-label="Local browser terminal"
      className="border-t border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 flex flex-col shrink-0"
      style={{ height: expanded ? '62vh' : `${height}px` }}
    >
      {!expanded && (
        <div
          onMouseDown={handleDragStart}
          title="Drag to resize terminal"
          className="h-1.5 w-full cursor-ns-resize hover:bg-slate-700/60 transition-colors shrink-0"
        />
      )}

      <div className="flex items-center justify-between gap-4 px-4 py-2 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0">
            <Terminal className="w-3.5 h-3.5 text-slate-400" />
            Terminal
          </div>
          <span className="text-slate-700 hidden sm:inline">·</span>
          <span className="text-xs font-mono text-slate-400 truncate hidden sm:inline">{cwd}</span>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto">
          {QUICK_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              type="button"
              onClick={() => onExecute(cmd)}
              disabled={busy}
              className="hidden md:inline-flex px-2 py-1 text-[11px] font-mono text-slate-300 hover:text-white hover:bg-slate-800 rounded transition-colors whitespace-nowrap shrink-0"
            >
              {cmd}
            </button>
          ))}
          <button
            type="button"
            onClick={onClear}
            title="Clear terminal"
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded transition-colors shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? 'Restore height' : 'Expand terminal'}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded transition-colors shrink-0"
          >
            {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Close terminal (Ctrl+`)"
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded transition-colors shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        onClick={() => inputRef.current?.focus()}
        className="flex-1 overflow-y-auto px-4 py-3 font-mono text-[12.5px] leading-relaxed space-y-2.5"
      >
        {entries.map((entry) => (
          <div key={entry.id}>
            {entry.command && (
              <div className="flex items-baseline gap-2">
                <span className="text-slate-500 shrink-0">{entry.cwd} $</span>
                <span className="text-slate-100 break-all">{entry.command}</span>
              </div>
            )}
            {entry.output && (
              <pre
                className={`mt-1 whitespace-pre-wrap break-words ${
                  entry.isError ? 'text-rose-400' : 'text-slate-300'
                }`}
              >
                {entry.output}
              </pre>
            )}
          </div>
        ))}

        {busy && <div className="text-slate-400">Running…</div>}

        {completions.length > 0 && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sky-400">
            {completions.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 px-4 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] border-t border-slate-800 bg-slate-950 shrink-0"
      >
        <span className="text-xs font-mono text-slate-500 whitespace-nowrap shrink-0">{cwd} $</span>
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            setCompletions([]);
          }}
          onKeyDown={handleKeyDown}
          disabled={busy}
          spellCheck={false}
          autoComplete="off"
          placeholder="Type a command (try: help, ls -la, models, node /workspace/scripts/hello.js)"
          className="flex-1 bg-transparent text-[13px] font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none min-w-0"
        />
      </form>
    </section>
  );
};
