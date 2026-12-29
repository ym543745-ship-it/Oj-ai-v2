import React, { useState } from 'react';
import { Check, Copy, FilePlus, Play } from 'lucide-react';

interface MarkdownRendererProps {
  content: string;
  onRunCommand?: (cmd: string) => void;
  onSaveSnippet?: (code: string, lang: string) => void;
}

function isSafeUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern = /(`[^`]+`|\$[^$\n]+\$|\*\*[^*]+\*\*|__[^_]+__|\[[^\]]+\]\([^)]+\)|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let i = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const k = `${keyPrefix}_${i++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={k}
          className="px-1.5 py-0.5 rounded-md text-[0.87em] font-mono bg-[#F2F2F2] dark:bg-[#2A2A2A] text-[#0D0D0D] dark:text-[#ECECEC]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('$') && token.endsWith('$') && token.length > 2) {
      nodes.push(
        <span
          key={k}
          className="px-1 py-0.5 rounded font-serif italic text-[1.03em] text-[#0D0D0D] dark:text-white"
        >
          {token.slice(1, -1)}
        </span>
      );
    } else if (
      (token.startsWith('**') && token.endsWith('**')) ||
      (token.startsWith('__') && token.endsWith('__'))
    ) {
      nodes.push(
        <strong key={k} className="font-semibold text-[#0D0D0D] dark:text-white">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      nodes.push(
        <em key={k} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('[')) {
      const m = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (m && isSafeUrl(m[2])) {
        nodes.push(
          <a
            key={k}
            href={m[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#0D0D0D] dark:text-white underline decoration-neutral-400 dark:decoration-neutral-500 underline-offset-2 hover:opacity-75"
          >
            {m[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

const CODE_TOKEN_RE =
  /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:include|define|pragma|template|typename|namespace|using|std|cout|cin|cerr|endl|vector|string|map|unordered_map|set|pair|auto|constexpr|const|let|var|mut|fn|pub|struct|enum|impl|trait|int|long|short|float|double|char|bool|void|size_t|unsigned|signed|nullptr|sizeof|static|virtual|override|public|private|protected|function|return|if|else|elif|for|while|do|switch|case|break|continue|import|export|from|default|type|interface|class|extends|new|delete|async|await|try|catch|except|finally|throw|raise|true|false|null|undefined|def|lambda|pass|with|as|in|not|and|or|None|True|False|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|JOIN|echo|local|fi|done|then|esac)\b|\b\d+(?:\.\d+)?\b)/g;

const RUNNABLE_LANG_MAP: Record<string, string> = {
  cpp: 'cpp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  c: 'c',
  py: 'python',
  python: 'python',
  python3: 'python',
  js: 'javascript',
  javascript: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  node: 'javascript',
  ts: 'typescript',
  typescript: 'typescript',
  mts: 'typescript',
  pl: 'perl',
  perl: 'perl',
  sh: 'bash',
  bash: 'bash',
  shell: 'bash',
  zsh: 'bash',
};

function highlightCode(code: string, lang: string): React.ReactNode {
  const normalized = lang.toLowerCase();
  if (!normalized || normalized === 'text' || normalized === 'plain' || normalized === 'md') {
    return code;
  }
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;
  CODE_TOKEN_RE.lastIndex = 0;
  while ((m = CODE_TOKEN_RE.exec(code)) !== null) {
    if (m.index > last) nodes.push(code.slice(last, m.index));
    const tok = m[0];
    let cls = '';
    if (
      tok.startsWith('//') ||
      tok.startsWith('/*') ||
      (tok.startsWith('#') && !normalized.includes('css') && !/^#(include|define|pragma)\b/.test(tok))
    ) {
      cls = 'text-neutral-500 italic';
    } else if (/^#(include|define|pragma)\b/.test(tok)) {
      cls = 'text-neutral-300 font-medium';
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) {
      cls = 'text-emerald-300';
    } else if (/^\d/.test(tok)) {
      cls = 'text-amber-300';
    } else {
      cls = 'text-white font-semibold';
    }
    nodes.push(
      <span key={idx++} className={cls}>
        {tok}
      </span>
    );
    last = CODE_TOKEN_RE.lastIndex;
  }
  if (last < code.length) nodes.push(code.slice(last));
  return nodes;
}

interface CodeRunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  compileError: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
}

const CodeBlock: React.FC<{
  lang: string;
  code: string;
  onRunCommand?: (cmd: string) => void;
  onSaveSnippet?: (code: string, lang: string) => void;
}> = ({ lang, code, onRunCommand: _onRunCommand, onSaveSnippet }) => {
  const [copied, setCopied] = useState(false);
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<CodeRunResult | null>(null);

  const normalizedLang = lang.toLowerCase().trim();
  const runnableLang = RUNNABLE_LANG_MAP[normalizedLang];

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const handleRun = async () => {
    if (!runnableLang || running) return;
    setRunning(true);
    try {
      const res = await fetch('/api/run-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: runnableLang, code }),
      });
      const data = (await res.json()) as Partial<CodeRunResult> & { error?: string };
      if (!res.ok && !data.compileError && !data.stderr) {
        setRunResult({
          ok: false,
          stdout: '',
          stderr: data.error || 'Could not execute code.',
          compileError: '',
          exitCode: null,
          timedOut: false,
          durationMs: 0,
        });
      } else {
        setRunResult({
          ok: Boolean(data.ok),
          stdout: data.stdout || '',
          stderr: data.stderr || '',
          compileError: data.compileError || '',
          exitCode: data.exitCode ?? null,
          timedOut: Boolean(data.timedOut),
          durationMs: Number(data.durationMs || 0),
        });
      }
    } catch (err) {
      setRunResult({
        ok: false,
        stdout: '',
        stderr: err instanceof Error ? err.message : 'Execution failed.',
        compileError: '',
        exitCode: null,
        timedOut: false,
        durationMs: 0,
      });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="my-3.5 rounded-2xl bg-[#171717] dark:bg-[#171717] text-[#ECECEC] overflow-hidden border border-black/10 dark:border-white/10">
      <div className="flex items-center justify-between gap-4 px-4 py-2 bg-[#212121] text-xs text-neutral-400">
        <span className="font-mono text-[11px]">{lang || 'text'}</span>
        <div className="flex items-center gap-1.5">
          {runnableLang && (
            <button
              type="button"
              disabled={running}
              onClick={() => void handleRun()}
              className="flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-white transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Play className="w-3 h-3" />
              {running ? 'Running…' : 'Run'}
            </button>
          )}
          {onSaveSnippet && (
            <button
              type="button"
              onClick={() => onSaveSnippet(code, lang)}
              className="flex items-center gap-1 px-2 py-0.5 rounded hover:bg-neutral-800 text-neutral-300 transition-colors whitespace-nowrap"
            >
              <FilePlus className="w-3 h-3" />
              Save
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 px-2 py-0.5 rounded hover:bg-neutral-800 text-neutral-300 transition-colors whitespace-nowrap"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
      <pre className="p-3.5 overflow-x-auto text-[13px] leading-relaxed font-mono">
        <code>{highlightCode(code, lang)}</code>
      </pre>
      {runResult && (
        <div className="border-t border-white/10 bg-[#101010] px-3.5 py-2.5 text-xs font-mono space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-400">
            <span className={runResult.ok ? 'text-emerald-400' : 'text-rose-400'}>
              {runResult.timedOut
                ? 'Timed out'
                : runResult.compileError
                ? 'Compile error'
                : runResult.ok
                ? `Output · ${runResult.durationMs}ms`
                : `Exit ${runResult.exitCode ?? '?'} · ${runResult.durationMs}ms`}
            </span>
            <button
              type="button"
              onClick={() => setRunResult(null)}
              className="text-neutral-500 hover:text-neutral-200"
            >
              Clear
            </button>
          </div>
          {runResult.compileError && (
            <pre className="whitespace-pre-wrap break-words text-rose-300 max-h-48 overflow-y-auto">
              {runResult.compileError}
            </pre>
          )}
          {runResult.stdout && (
            <pre className="whitespace-pre-wrap break-words text-neutral-100 max-h-60 overflow-y-auto">
              {runResult.stdout}
            </pre>
          )}
          {runResult.stderr && (
            <pre className="whitespace-pre-wrap break-words text-rose-300 max-h-48 overflow-y-auto">
              {runResult.stderr}
            </pre>
          )}
          {!runResult.compileError && !runResult.stdout && !runResult.stderr && (
            <div className="text-neutral-500">(no output)</div>
          )}
        </div>
      )}
    </div>
  );
};

const MarkdownRendererInner: React.FC<MarkdownRendererProps> = ({
  content,
  onRunCommand,
  onSaveSnippet,
}) => {
  const blocks: React.ReactNode[] = [];
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        <CodeBlock
          key={`cb_${i}`}
          lang={lang}
          code={codeLines.join('\n')}
          onRunCommand={onRunCommand}
          onSaveSnippet={onSaveSnippet}
        />
      );
      continue;
    }

    // Block math equation ($$ ... $$)
    if (line.trim().startsWith('$$')) {
      const mathLines: string[] = [];
      const single = line.trim();
      if (single.length > 4 && single.endsWith('$$')) {
        mathLines.push(single.slice(2, -2).trim());
        i++;
      } else {
        const firstRest = single.slice(2).trim();
        if (firstRest) mathLines.push(firstRest);
        i++;
        while (i < lines.length && !lines[i].trim().endsWith('$$')) {
          mathLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) {
          const endRest = lines[i].trim().slice(0, -2).trim();
          if (endRest) mathLines.push(endRest);
          i++;
        }
      }
      blocks.push(
        <div
          key={`math_${i}`}
          className="my-3.5 px-4 py-3 rounded-2xl bg-[#F4F4F4] dark:bg-[#171717] text-center font-serif italic text-[17px] leading-relaxed text-[#0D0D0D] dark:text-white overflow-x-auto"
        >
          {mathLines.join('\n')}
        </div>
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const cls =
        level === 1
          ? 'text-[1.28rem] font-semibold tracking-tight mt-5 mb-2 text-[#0D0D0D] dark:text-white'
          : level === 2
          ? 'text-[1.12rem] font-semibold tracking-tight mt-4 mb-1.5 text-[#0D0D0D] dark:text-white'
          : 'text-[1rem] font-semibold mt-3.5 mb-1 text-[#0D0D0D] dark:text-neutral-100';
      blocks.push(
        <div key={`h_${i}`} className={cls}>
          {renderInline(text, `hi_${i}`)}
        </div>
      );
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(\*{3,}|-{3,}|_{3,})$/.test(line.trim())) {
      blocks.push(<hr key={`hr_${i}`} className="my-5 border-black/10 dark:border-white/10" />);
      i++;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote
          key={`bq_${i}`}
          className="my-3 pl-4 border-l-2 border-neutral-300 dark:border-neutral-600 text-neutral-700 dark:text-neutral-300"
        >
          {quoteLines.map((ql, idx) => (
            <p key={idx} className={idx > 0 ? 'mt-1' : ''}>
              {renderInline(ql, `bqi_${i}_${idx}`)}
            </p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Table
    if (line.includes('|') && i + 1 < lines.length && /^\|?[\s:|-]+\|[\s:|-]+\|?$/.test(lines[i + 1].trim())) {
      const parseRow = (row: string) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const headers = parseRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      blocks.push(
        <div key={`tbl_${i}`} className="my-3.5 max-w-full overflow-x-auto overscroll-x-contain rounded-xl border border-black/10 dark:border-white/10">
          <table className="w-full text-left text-sm border-collapse">
            <thead className="bg-[#F4F4F4] dark:bg-[#171717] border-b border-black/10 dark:border-white/10">
              <tr>
                {headers.map((h, idx) => (
                  <th key={idx} className="px-3.5 py-2 font-medium text-[#0D0D0D] dark:text-white whitespace-nowrap">
                    {renderInline(h, `th_${i}_${idx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, rIdx) => (
                <tr key={rIdx} className="border-t border-black/[0.07] dark:border-white/[0.08]">
                  {r.map((cell, cIdx) => (
                    <td key={cIdx} className="px-3.5 py-2 text-[#0D0D0D] dark:text-[#ECECEC]">
                      {renderInline(cell, `td_${i}_${rIdx}_${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Checklist (- [ ] / - [x])
    if (/^\s*[-*]\s+\[[ xX]\]\s+/.test(line)) {
      const items: { done: boolean; text: string }[] = [];
      while (i < lines.length && /^\s*[-*]\s+\[[ xX]\]\s+/.test(lines[i])) {
        const done = /^\s*[-*]\s+\[[xX]\]\s+/.test(lines[i]);
        items.push({ done, text: lines[i].replace(/^\s*[-*]\s+\[[ xX]\]\s+/, '') });
        i++;
      }
      blocks.push(
        <ul key={`chk_${i}`} className="my-2.5 space-y-2 text-[#0D0D0D] dark:text-[#ECECEC]">
          {items.map((it, idx) => (
            <li key={idx} className="flex items-start gap-2.5 leading-[1.55]">
              <span
                className={`mt-1 w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${
                  it.done
                    ? 'bg-[#0D0D0D] dark:bg-white border-[#0D0D0D] dark:border-white text-white dark:text-[#0D0D0D]'
                    : 'border-neutral-300 dark:border-neutral-600'
                }`}
              >
                {it.done && <Check className="w-3 h-3 stroke-[2.8]" />}
              </span>
              <span className={it.done ? 'line-through text-neutral-500 dark:text-neutral-400' : ''}>
                {renderInline(it.text, `chki_${i}_${idx}`)}
              </span>
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={`ul_${i}`} className="my-2.5 pl-5 space-y-1.5 list-disc marker:text-neutral-500 text-[#0D0D0D] dark:text-[#ECECEC]">
          {items.map((it, idx) => (
            <li key={idx} className="leading-[1.6] pl-0.5">
              {renderInline(it, `uli_${i}_${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={`ol_${i}`} className="my-2.5 pl-5 space-y-1.5 list-decimal marker:text-neutral-500 text-[#0D0D0D] dark:text-[#ECECEC]">
          {items.map((it, idx) => (
            <li key={idx} className="leading-[1.6] pl-0.5">
              {renderInline(it, `oli_${i}_${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith('>') &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={`p_${i}`} className="my-2.5 leading-[1.62] text-[#0D0D0D] dark:text-[#ECECEC]">
        {paraLines.map((pl, idx) => (
          <React.Fragment key={idx}>
            {idx > 0 && <br />}
            {renderInline(pl, `pi_${i}_${idx}`)}
          </React.Fragment>
        ))}
      </p>
    );
  }

  return <div className="w-full max-w-full min-w-0 space-y-0.5 break-words [overflow-wrap:anywhere] text-[15.5px] select-text">{blocks}</div>;
};

export const MarkdownRenderer = React.memo(MarkdownRendererInner);
