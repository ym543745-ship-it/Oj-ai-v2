import React, { useState } from 'react';
import { Check, Copy, Download, Eye, Layers, Plus, RefreshCw, RotateCcw, Sparkles, Trash2, Upload, Zap } from 'lucide-react';
import {
  AccentColor,
  AppSettings,
  OpenRouterModel,
  Persona,
  SelfEditEntry,
  Skill,
  SlashCommand,
  UserFork,
  UserForkSnapshot,
} from '../types';
import { DEFAULT_SKILLS, uid } from '../lib/defaults';
import { useAppUpdate } from '../lib/autoUpdate';
import { COLOR_THEMES, getColorTheme } from '../lib/themes';

interface CustomizeViewProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  personas: Persona[];
  onChangePersonas: (next: Persona[]) => void;
  activePersonaId: string;
  onSelectPersona: (id: string) => void;
  slashCommands: SlashCommand[];
  onChangeSlashCommands: (next: SlashCommand[]) => void;
  skills: Skill[];
  onChangeSkills: (next: Skill[]) => void;
  selfEdits: SelfEditEntry[];
  onClearSelfEdits: () => void;
  models: OpenRouterModel[];
  onExportWorkspace: () => void;
  onImportWorkspace: (jsonText: string) => { ok: boolean; message: string };
  onResetAll: () => void;
  resetPending: boolean;
  userFork: UserFork;
  onUpdateUserFork: (
    patch: Partial<Pick<UserFork, 'enabled' | 'appTitle' | 'welcomeMessage' | 'accentHex' | 'customCss' | 'userCode'>>,
    summary: string
  ) => void;
  onRestoreForkSnapshot: (snapshot: UserForkSnapshot) => void;
  onResetUserFork: () => void;
  onNotify?: (message: string) => void;
}

type CustTab = 'appearance' | 'mycode' | 'personas' | 'skills' | 'commands' | 'behavior';

const ACCENTS: { id: AccentColor; label: string; swatch: string }[] = [
  { id: 'indigo', label: 'Mono', swatch: '#0d0d0d' },
  { id: 'teal', label: 'Teal', swatch: '#0d9488' },
  { id: 'cobalt', label: 'Cobalt', swatch: '#2563eb' },
  { id: 'amber', label: 'Amber', swatch: '#b45309' },
  { id: 'plum', label: 'Plum', swatch: '#7c3aed' },
];

export const CustomizeView: React.FC<CustomizeViewProps> = ({
  settings,
  onUpdateSettings,
  personas,
  onChangePersonas,
  activePersonaId,
  onSelectPersona,
  slashCommands,
  onChangeSlashCommands,
  skills,
  onChangeSkills,
  selfEdits,
  onClearSelfEdits,
  models,
  onExportWorkspace,
  onImportWorkspace,
  onResetAll,
  resetPending,
  userFork,
  onUpdateUserFork,
  onRestoreForkSnapshot,
  onResetUserFork,
  onNotify,
}) => {
  const [tab, setTab] = useState<CustTab>('appearance');
  const [themeFilter, setThemeFilter] = useState<'all' | 'dark' | 'light' | 'gradient'>('all');
  const [editingPersonaId, setEditingPersonaId] = useState<string>(activePersonaId);
  const [newCmdTrigger, setNewCmdTrigger] = useState('');
  const [newCmdLabel, setNewCmdLabel] = useState('');
  const [newCmdTemplate, setNewCmdTemplate] = useState('');
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillTrigger, setNewSkillTrigger] = useState('');
  const [newSkillDesc, setNewSkillDesc] = useState('');
  const [newSkillInstr, setNewSkillInstr] = useState('');
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [aliasKey, setAliasKey] = useState('');
  const [aliasVal, setAliasVal] = useState('');
  const [forkSavedNote, setForkSavedNote] = useState<string | null>(null);

  const editingPersona = personas.find((p) => p.id === editingPersonaId) || personas[0];

  const updatePersona = (id: string, patch: Partial<Persona>) => {
    onChangePersonas(personas.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const handleAddPersona = () => {
    const next: Persona = {
      id: uid('persona'),
      name: 'Custom Assistant',
      description: 'Describe what this assistant specializes in.',
      systemPrompt: 'You are a helpful, concise specialist assistant.',
      temperature: 0.6,
      topP: 0.95,
      maxTokens: 16384,
      frequencyPenalty: 0,
      presencePenalty: 0,
      enableTools: true,
    };
    onChangePersonas([...personas, next]);
    setEditingPersonaId(next.id);
  };

  const handleDuplicatePersona = (p: Persona) => {
    const copy: Persona = { ...p, id: uid('persona'), name: `${p.name} copy` };
    onChangePersonas([...personas, copy]);
    setEditingPersonaId(copy.id);
  };

  const handleAddSlash = (e: React.FormEvent) => {
    e.preventDefault();
    const rawTrigger = newCmdTrigger.trim();
    if (!rawTrigger || !newCmdTemplate.trim()) return;
    const trigger = rawTrigger.startsWith('/') ? rawTrigger : `/${rawTrigger}`;
    onChangeSlashCommands([
      ...slashCommands,
      {
        id: uid('cmd'),
        trigger,
        label: newCmdLabel.trim() || trigger,
        template: newCmdTemplate,
      },
    ]);
    setNewCmdTrigger('');
    setNewCmdLabel('');
    setNewCmdTemplate('');
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = onImportWorkspace(String(reader.result || ''));
      setImportStatus(res.message);
    };
    reader.readAsText(file);
  };

  const activeColorTheme = getColorTheme(settings.colorTheme, settings.theme);
  const filteredThemes =
    themeFilter === 'all'
      ? COLOR_THEMES
      : COLOR_THEMES.filter((t) => t.category === themeFilter);

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6 bg-transparent text-[#0D0D0D] dark:text-[#ECECEC]">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#0D0D0D] dark:text-white">
              Settings
            </h1>
            <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
              Tailor appearance, AI personas, slash commands, terminal aliases, and backup settings.
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E] overflow-x-auto max-w-full">
            {([
              ['appearance', 'Appearance'],
              ['mycode', 'My AI Code'],
              ['personas', 'Personas'],
              ['skills', 'Skills'],
              ['commands', 'Commands'],
              ['behavior', 'Behavior & Data'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  tab === id
                    ? 'bg-white dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* My AI Code (Per-User Local Fork) */}
        {tab === 'mycode' && (
          <div className="space-y-6 border-t border-black/[0.08] dark:border-white/[0.09] pt-5 pb-10">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1 max-w-2xl">
                <h2 className="text-base font-semibold text-[#0D0D0D] dark:text-white">
                  Your Personal AI Copy
                </h2>
                <p className="text-xs text-neutral-600 dark:text-neutral-400">
                  Changes made here (by you or by asking the AI in chat) only modify{' '}
                  <strong className="font-medium text-[#0D0D0D] dark:text-white">your browser’s version</strong>.
                  The shared app and other users are never affected.
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700 dark:text-neutral-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={userFork.enabled}
                    onChange={(e) =>
                      onUpdateUserFork(
                        { enabled: e.target.checked },
                        e.target.checked ? 'Enabled local overrides' : 'Paused local overrides'
                      )
                    }
                  />
                  {userFork.enabled ? 'Active' : 'Paused'}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    onResetUserFork();
                    setForkSavedNote('Reset your local copy to defaults.');
                    window.setTimeout(() => setForkSavedNote(null), 2600);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] hover:bg-[#EAEAEA] dark:hover:bg-[#2C2C2E] text-xs font-medium text-neutral-800 dark:text-neutral-200 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset to default
                </button>
              </div>
            </div>

            {forkSavedNote && (
              <p className="text-xs text-emerald-600 dark:text-emerald-400">{forkSavedNote}</p>
            )}

            {/* Quick branding overrides */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1">
                <span className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Custom App Name
                </span>
                <input
                  type="text"
                  value={userFork.appTitle}
                  onChange={(e) => onUpdateUserFork({ appTitle: e.target.value }, 'Updated app name')}
                  placeholder="OJ AI"
                  className="w-full px-3 py-2 rounded-lg bg-[#F4F4F4] dark:bg-[#1C1C1E] text-xs text-[#0D0D0D] dark:text-white placeholder:text-neutral-400"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Custom Accent Hex
                </span>
                <input
                  type="text"
                  value={userFork.accentHex}
                  onChange={(e) => onUpdateUserFork({ accentHex: e.target.value }, 'Updated accent color')}
                  placeholder="#2563eb"
                  className="w-full px-3 py-2 rounded-lg bg-[#F4F4F4] dark:bg-[#1C1C1E] text-xs font-mono text-[#0D0D0D] dark:text-white placeholder:text-neutral-400"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Welcome Heading
                </span>
                <input
                  type="text"
                  value={userFork.welcomeMessage}
                  onChange={(e) =>
                    onUpdateUserFork({ welcomeMessage: e.target.value }, 'Updated welcome heading')
                  }
                  placeholder="What can I help with?"
                  className="w-full px-3 py-2 rounded-lg bg-[#F4F4F4] dark:bg-[#1C1C1E] text-xs text-[#0D0D0D] dark:text-white placeholder:text-neutral-400"
                />
              </label>
            </div>

            {/* Live Custom CSS */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-[#0D0D0D] dark:text-white">
                  Custom CSS (live UI styling)
                </span>
                <span className="text-[11px] text-neutral-500">
                  {userFork.customCss.length} chars · applied instantly
                </span>
              </div>
              <textarea
                rows={7}
                value={userFork.customCss}
                onChange={(e) => onUpdateUserFork({ customCss: e.target.value }, 'Edited custom CSS')}
                placeholder={`/* Ask the AI in chat: "Change my copy of OJ AI to a retro neon theme" */\n`}
                className="w-full px-3 py-2.5 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E] text-xs font-mono text-[#0D0D0D] dark:text-neutral-100 placeholder:text-neutral-400"
              />
            </div>

            {/* Sandboxed JS Hooks */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-[#0D0D0D] dark:text-white">
                  Custom JS Hooks (isolated sandbox)
                </span>
                <span className="text-[11px] text-neutral-500">
                  onUserMessage(text, ctx) · onAssistantMessage(text, ctx)
                </span>
              </div>
              <textarea
                rows={8}
                value={userFork.userCode}
                onChange={(e) => onUpdateUserFork({ userCode: e.target.value }, 'Edited custom JS hooks')}
                placeholder={`// Runs safely in an isolated Web Worker (1.5s timeout, no storage/network)\n// function onUserMessage(text, ctx) { return text; }\n// function onAssistantMessage(text, ctx) { return text; }\n`}
                className="w-full px-3 py-2.5 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E] text-xs font-mono text-[#0D0D0D] dark:text-neutral-100 placeholder:text-neutral-400"
              />
              <p className="text-[11px] text-neutral-500">
                Safety tip: if a style edit ever hides something, open this app with{' '}
                <code className="font-mono">?safe=1</code> in the URL to temporarily pause your local overrides.
              </p>
            </div>

            {/* Version History */}
            <section className="pt-4 border-t border-black/[0.08] dark:border-white/[0.09] space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                  Local Version History ({userFork.history.length})
                </h3>
                {userFork.history.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onRestoreForkSnapshot(userFork.history[0])}
                    className="inline-flex items-center gap-1 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:opacity-75"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Undo last edit
                  </button>
                )}
              </div>
              {userFork.history.length === 0 ? (
                <p className="text-xs text-neutral-500">
                  No snapshots yet. Every change you or the AI makes saves a backup here automatically.
                </p>
              ) : (
                <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08] text-xs">
                  {userFork.history.map((snap) => (
                    <div key={snap.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#0D0D0D] dark:text-neutral-100">
                          {snap.summary}
                        </div>
                        <div className="text-[11px] text-neutral-500 tabular-nums">
                          {new Date(snap.timestamp).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onRestoreForkSnapshot(snap);
                          setForkSavedNote(`Restored snapshot: ${snap.summary}`);
                          window.setTimeout(() => setForkSavedNote(null), 2600);
                        }}
                        className="px-3 py-1 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] hover:bg-[#EAEAEA] dark:hover:bg-[#2C2C2E] text-xs font-medium text-[#0D0D0D] dark:text-white shrink-0"
                      >
                        Restore
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* Appearance */}
        {tab === 'appearance' && (
          <div className="divide-y divide-black/[0.08] dark:divide-white/[0.09] border-t border-black/[0.08] dark:border-white/[0.09]">
            {/* 15 Color Themes Gallery */}
            <div className="py-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-[#0D0D0D] dark:text-white flex items-center gap-2">
                    <Sparkles className="w-4 h-4 accent-text" />
                    Color Themes ({COLOR_THEMES.length})
                  </h2>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Active: <span className="font-medium text-[#0D0D0D] dark:text-white">{activeColorTheme.name}</span> — switch instantly across every screen.
                  </p>
                </div>
                <div className="inline-flex gap-1 p-1 rounded-xl bg-black/[0.05] dark:bg-white/[0.07]">
                  {([
                    ['all', 'All'],
                    ['dark', 'Dark'],
                    ['light', 'Light'],
                    ['gradient', 'Gradient'],
                  ] as const).map(([cat, label]) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setThemeFilter(cat)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-all whitespace-nowrap shrink-0 ${
                        themeFilter === cat
                          ? 'bg-white dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white shadow-sm'
                          : 'text-neutral-600 dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {filteredThemes.map((t) => {
                  const selected = activeColorTheme.id === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        onUpdateSettings({ colorTheme: t.id, theme: t.mode });
                        onNotify?.(`Theme switched to ${t.name}`);
                      }}
                      className={`group oj-theme-card relative text-left rounded-2xl p-2 border transition-all duration-200 hover:-translate-y-0.5 ${
                        selected
                          ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/25 shadow-md'
                          : 'hover:border-black/25 dark:hover:border-white/25'
                      }`}
                    >
                      <div
                        className="h-14 w-full rounded-xl relative overflow-hidden border border-black/10 dark:border-white/10"
                        style={{ background: t.preview }}
                      >
                        <div className="absolute inset-x-2 bottom-2 flex items-center gap-1.5">
                          <span
                            className="h-2.5 w-2.5 rounded-full border border-white/30"
                            style={{ backgroundColor: t.accent }}
                          />
                          <span className="h-1.5 flex-1 rounded-full bg-white/30" />
                        </div>
                        {selected && (
                          <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-white text-black shadow flex items-center justify-center">
                            <Check className="w-3 h-3 stroke-[2.75]" />
                          </span>
                        )}
                      </div>
                      <div className="pt-2 px-0.5 flex items-center justify-between gap-1.5">
                        <span className="text-xs font-medium truncate text-[#0D0D0D] dark:text-white">
                          {t.name}
                        </span>
                        <span className="text-[10px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400 shrink-0">
                          {t.category === 'gradient' ? 'Pro' : t.mode}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* AI Speed & Premium UX Toggles */}
            <div className="py-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  const next = settings.fastThinking === false;
                  onUpdateSettings({
                    fastThinking: next,
                    showReasoning: next ? false : settings.showReasoning,
                    maxToolSteps: next ? 12 : 40,
                  });
                  onNotify?.(
                    next
                      ? 'Fast Thinking enabled — quicker, concise answers'
                      : 'Deep Thinking enabled — thorough step-by-step replies'
                  );
                }}
                className={`oj-theme-card flex items-start justify-between gap-3 p-4 rounded-2xl border text-left transition-all ${
                  settings.fastThinking !== false
                    ? 'border-[var(--accent)]/60 ring-1 ring-[var(--accent)]/15'
                    : ''
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-sm font-medium text-[#0D0D0D] dark:text-white">
                    <Zap className="w-4 h-4 accent-text shrink-0" />
                    <span>Fast Thinking Mode</span>
                  </div>
                  <p className="text-xs text-neutral-500 leading-relaxed">
                    Keeps replies snappy, clear, and direct without overthinking or rambling.
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors ${
                    settings.fastThinking !== false ? 'bg-[var(--accent)]' : 'bg-neutral-300 dark:bg-neutral-700'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow transform transition-transform ${
                      settings.fastThinking !== false ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = settings.glassEffects === false;
                  onUpdateSettings({ glassEffects: next });
                  onNotify?.(next ? 'Glassmorphism enabled' : 'Glassmorphism disabled');
                }}
                className={`oj-theme-card flex items-start justify-between gap-3 p-4 rounded-2xl border text-left transition-all ${
                  settings.glassEffects !== false
                    ? 'border-[var(--accent)]/60 ring-1 ring-[var(--accent)]/15'
                    : ''
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-sm font-medium text-[#0D0D0D] dark:text-white">
                    <Layers className="w-4 h-4 accent-text shrink-0" />
                    <span>Glassmorphism</span>
                  </div>
                  <p className="text-xs text-neutral-500 leading-relaxed">
                    Frosted translucent bars, ambient depth lighting, and smooth blur surfaces.
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors ${
                    settings.glassEffects !== false ? 'bg-[var(--accent)]' : 'bg-neutral-300 dark:bg-neutral-700'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow transform transition-transform ${
                      settings.glassEffects !== false ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !settings.highContrast;
                  onUpdateSettings({ highContrast: next });
                  onNotify?.(next ? 'High contrast enabled' : 'High contrast disabled');
                }}
                className={`oj-theme-card flex items-start justify-between gap-3 p-4 rounded-2xl border text-left transition-all ${
                  settings.highContrast
                    ? 'border-[var(--accent)]/60 ring-1 ring-[var(--accent)]/15'
                    : ''
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-sm font-medium text-[#0D0D0D] dark:text-white">
                    <Eye className="w-4 h-4 accent-text shrink-0" />
                    <span>High Contrast</span>
                  </div>
                  <p className="text-xs text-neutral-500 leading-relaxed">
                    Boosts text clarity and panel border visibility for easier reading.
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors ${
                    settings.highContrast ? 'bg-[var(--accent)]' : 'bg-neutral-300 dark:bg-neutral-700'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow transform transition-transform ${
                      settings.highContrast ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !settings.reducedMotion;
                  onUpdateSettings({ reducedMotion: next });
                  onNotify?.(next ? 'Reduced motion enabled' : 'Smooth animations enabled');
                }}
                className={`oj-theme-card flex items-start justify-between gap-3 p-4 rounded-2xl border text-left transition-all ${
                  settings.reducedMotion
                    ? 'border-[var(--accent)]/60 ring-1 ring-[var(--accent)]/15'
                    : ''
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-sm font-medium text-[#0D0D0D] dark:text-white">
                    <RefreshCw className="w-4 h-4 accent-text shrink-0" />
                    <span>Reduced Motion</span>
                  </div>
                  <p className="text-xs text-neutral-500 leading-relaxed">
                    Minimizes decorative transitions and ambient motion across the interface.
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors ${
                    settings.reducedMotion ? 'bg-[var(--accent)]' : 'bg-neutral-300 dark:bg-neutral-700'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow transform transition-transform ${
                      settings.reducedMotion ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>

            <div className="py-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-medium text-[#0D0D0D] dark:text-[#ECECEC]">Accent color</h2>
                <p className="text-xs text-neutral-500 mt-0.5">Override theme accent for primary buttons, active tabs, and focus rings.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {ACCENTS.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => onUpdateSettings({ accent: a.id })}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs transition-colors ${
                      settings.accent === a.id
                        ? 'border-[#0D0D0D] dark:border-white font-medium text-[#0D0D0D] dark:text-white'
                        : 'border-black/10 dark:border-white/10 text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    <span className="w-3 h-3 rounded-full" style={{ backgroundColor: a.swatch }} />
                    {a.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="py-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-medium text-[#0D0D0D] dark:text-[#ECECEC]">Interface font</h2>
                <p className="text-xs text-neutral-500 mt-0.5">Choose your preferred reading typeface across chat and panels.</p>
              </div>
              <div className="inline-flex gap-1 p-1 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E]">
                {([
                  ['dm-sans', 'DM Sans'],
                  ['plus-jakarta', 'Plus Jakarta'],
                  ['mono', 'JetBrains Mono'],
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onUpdateSettings({ font: id })}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                      settings.font === id
                        ? 'bg-white dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="py-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-medium text-[#0D0D0D] dark:text-[#ECECEC]">Message layout & density</h2>
                <p className="text-xs text-neutral-500 mt-0.5">Adjust vertical rhythm and message separation style.</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={settings.density}
                  onChange={(e) =>
                    onUpdateSettings({ density: e.target.value as AppSettings['density'] })
                  }
                  className="px-3 py-1.5 rounded-lg border border-black/10 dark:border-white/10 bg-[#F4F4F4] dark:bg-[#1C1C1E] text-xs"
                >
                  <option value="compact">Compact</option>
                  <option value="default">Default</option>
                  <option value="comfortable">Comfortable</option>
                </select>
                <select
                  value={settings.messageStyle}
                  onChange={(e) =>
                    onUpdateSettings({
                      messageStyle: e.target.value as AppSettings['messageStyle'],
                    })
                  }
                  className="px-3 py-1.5 rounded-lg border border-black/10 dark:border-white/10 bg-[#F4F4F4] dark:bg-[#1C1C1E] text-xs"
                >
                  <option value="editorial">Editorial flat</option>
                  <option value="surface">Surface cards</option>
                </select>
              </div>
            </div>

            <div className="py-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-medium text-[#0D0D0D] dark:text-[#ECECEC]">Sidebar position</h2>
                <p className="text-xs text-neutral-500 mt-0.5">Dock navigation on the left or right side on desktop.</p>
              </div>
              <div className="inline-flex gap-1 p-1 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E]">
                {(['left', 'right'] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    onClick={() => onUpdateSettings({ sidebarSide: side })}
                    className={`px-3.5 py-1.5 text-xs font-medium rounded-lg capitalize transition-colors ${
                      settings.sidebarSide === side
                        ? 'bg-white dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    {side}
                  </button>
                ))}
              </div>
            </div>

            <div className="py-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-medium text-[#0D0D0D] dark:text-[#ECECEC]">Browser space (split screen)</h2>
                  <p className="text-xs text-neutral-500 mt-0.5">Share the AI workspace with the built-in Google Browser &amp; App Tester (default 50%).</p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.browserSplitOpen}
                    onChange={(e) => onUpdateSettings({ browserSplitOpen: e.target.checked })}
                  />
                  Show alongside AI
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="inline-flex gap-1 p-1 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E]">
                  {(['left', 'right', 'bottom'] as const).map((side) => (
                    <button
                      key={side}
                      type="button"
                      onClick={() => onUpdateSettings({ browserSplitSide: side, browserSplitOpen: true })}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg capitalize transition-colors ${
                        settings.browserSplitSide === side
                          ? 'bg-white dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white shadow-sm'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      {side}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-3 flex-1 min-w-[220px] max-w-sm">
                  <span className="text-xs text-neutral-500 whitespace-nowrap">Browser share</span>
                  <input
                    type="range"
                    min={25}
                    max={75}
                    step={1}
                    value={settings.browserSplitPercent}
                    onChange={(e) => onUpdateSettings({ browserSplitPercent: Number(e.target.value) })}
                    className="flex-1"
                  />
                  <span className="text-xs font-mono tabular-nums text-[#0D0D0D] dark:text-[#ECECEC] w-9 text-right">
                    {settings.browserSplitPercent}%
                  </span>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ browserSplitPercent: 50 })}
                    className="text-xs text-neutral-500 hover:text-[#0D0D0D] dark:hover:text-white underline underline-offset-2 whitespace-nowrap"
                  >
                    50%
                  </button>
                </div>
              </div>
            </div>

            <AppUpdatesSettingsRow />
          </div>
        )}

        {/* Personas */}
        {tab === 'personas' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="space-y-2">
              <button
                type="button"
                onClick={handleAddPersona}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md accent-bg text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                New persona
              </button>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
                {personas.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setEditingPersonaId(p.id)}
                    className={`w-full text-left px-3 py-3 transition-colors ${
                      editingPersona?.id === p.id
                        ? 'accent-soft-bg'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {p.name}
                      </span>
                      {p.id === activePersonaId && (
                        <span className="text-[11px] accent-text shrink-0">Active</span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 truncate mt-0.5">{p.description}</p>
                  </button>
                ))}
              </div>
            </div>

            {editingPersona && (
              <div className="lg:col-span-2 p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectPersona(editingPersona.id)}
                      className="px-3 py-1.5 rounded-md accent-bg text-xs font-medium"
                    >
                      {editingPersona.id === activePersonaId ? 'Active in chat' : 'Use in chat'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDuplicatePersona(editingPersona)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs"
                    >
                      <Copy className="w-3 h-3" />
                      Duplicate
                    </button>
                  </div>
                  {personas.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        const remaining = personas.filter((p) => p.id !== editingPersona.id);
                        onChangePersonas(remaining);
                        if (activePersonaId === editingPersona.id) {
                          onSelectPersona(remaining[0].id);
                        }
                        setEditingPersonaId(remaining[0].id);
                      }}
                      className="p-1.5 text-slate-400 hover:text-rose-500"
                      title="Delete persona"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs text-slate-500">Name</span>
                    <input
                      type="text"
                      value={editingPersona.name}
                      onChange={(e) => updatePersona(editingPersona.id, { name: e.target.value })}
                      className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-slate-500">Default free model</span>
                    <select
                      value={editingPersona.defaultModelId || ''}
                      onChange={(e) =>
                        updatePersona(editingPersona.id, {
                          defaultModelId: e.target.value || undefined,
                        })
                      }
                      className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                    >
                      <option value="">Use workspace selection</option>
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs text-slate-500">Short description</span>
                  <input
                    type="text"
                    value={editingPersona.description}
                    onChange={(e) =>
                      updatePersona(editingPersona.id, { description: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs text-slate-500">System prompt</span>
                  <textarea
                    rows={5}
                    value={editingPersona.systemPrompt}
                    onChange={(e) =>
                      updatePersona(editingPersona.id, { systemPrompt: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm leading-relaxed"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs text-slate-500">
                      <span>Temperature</span>
                      <span className="font-mono tabular-nums">
                        {editingPersona.temperature.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.05}
                      value={editingPersona.temperature}
                      onChange={(e) =>
                        updatePersona(editingPersona.id, { temperature: Number(e.target.value) })
                      }
                      className="w-full"
                    />
                  </label>
                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs text-slate-500">
                      <span>Top P</span>
                      <span className="font-mono tabular-nums">{editingPersona.topP.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.01}
                      value={editingPersona.topP}
                      onChange={(e) =>
                        updatePersona(editingPersona.id, { topP: Number(e.target.value) })
                      }
                      className="w-full"
                    />
                  </label>
                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs text-slate-500">
                      <span>Max tokens</span>
                      <span className="font-mono tabular-nums">{editingPersona.maxTokens}</span>
                    </div>
                    <input
                      type="range"
                      min={256}
                      max={16384}
                      step={256}
                      value={editingPersona.maxTokens}
                      onChange={(e) =>
                        updatePersona(editingPersona.id, { maxTokens: Number(e.target.value) })
                      }
                      className="w-full"
                    />
                  </label>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={editingPersona.enableTools}
                    onChange={(e) =>
                      updatePersona(editingPersona.id, { enableTools: e.target.checked })
                    }
                  />
                  Allow this persona to invoke enabled MCP, local, and REST tools
                </label>
              </div>
            )}
          </div>
        )}

        {/* Skills */}
        {tab === 'skills' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-500 max-w-xl">
                Enabled skills guide OJ AI automatically and appear in the chat <code className="font-mono">/</code> menu. Includes 14 animation, UI motion, Remotion, and video creation skills from the viral toolkit.
              </p>
              <button
                type="button"
                onClick={() => onChangeSkills(DEFAULT_SKILLS)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 transition shrink-0"
                title="Restore all default skills including Remotion, UI Moments, Motion physics, Three.js 3D, and Shaders"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset to Defaults
              </button>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
              {skills.map((sk) => (
                <div key={sk.id} className="py-4 flex items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {sk.name}
                      </span>
                      {sk.trigger && (
                        <>
                          <span className="text-slate-400">·</span>
                          <span className="font-mono text-xs accent-text">{sk.trigger}</span>
                        </>
                      )}
                    </div>
                    {sk.description && (
                      <p className="text-xs text-slate-600 dark:text-slate-400">{sk.description}</p>
                    )}
                    <p className="text-xs font-mono text-slate-500 whitespace-pre-wrap">
                      {sk.instructions}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                      <input
                        type="checkbox"
                        checked={sk.enabled}
                        onChange={(e) =>
                          onChangeSkills(
                            skills.map((s) =>
                              s.id === sk.id ? { ...s, enabled: e.target.checked } : s
                            )
                          )
                        }
                      />
                      Active
                    </label>
                    <button
                      type="button"
                      onClick={() => onChangeSkills(skills.filter((s) => s.id !== sk.id))}
                      className="p-1 text-slate-400 hover:text-rose-500"
                      title="Delete skill"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newSkillName.trim() || !newSkillInstr.trim()) return;
                const rawTrig = newSkillTrigger.trim();
                const trigger = rawTrig ? (rawTrig.startsWith('/') ? rawTrig : `/${rawTrig}`) : '';
                onChangeSkills([
                  ...skills,
                  {
                    id: uid('skill'),
                    name: newSkillName.trim(),
                    trigger,
                    description: newSkillDesc.trim(),
                    instructions: newSkillInstr.trim(),
                    enabled: true,
                    updatedAt: Date.now(),
                  },
                ]);
                setNewSkillName('');
                setNewSkillTrigger('');
                setNewSkillDesc('');
                setNewSkillInstr('');
              }}
              className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 space-y-3"
            >
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Add skill manually
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={newSkillName}
                  onChange={(e) => setNewSkillName(e.target.value)}
                  placeholder="Skill name (e.g. API Auditor)"
                  className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
                <input
                  type="text"
                  value={newSkillTrigger}
                  onChange={(e) => setNewSkillTrigger(e.target.value)}
                  placeholder="Trigger (e.g. /audit)"
                  className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono"
                />
              </div>
              <input
                type="text"
                value={newSkillDesc}
                onChange={(e) => setNewSkillDesc(e.target.value)}
                placeholder="Short description"
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
              <textarea
                rows={3}
                value={newSkillInstr}
                onChange={(e) => setNewSkillInstr(e.target.value)}
                placeholder="Instructions OJ AI should follow when this skill is active or triggered…"
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md accent-bg text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                Save skill
              </button>
            </form>

            {selfEdits.length > 0 && (
              <section className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Recent AI self-edits
                  </h2>
                  <button
                    type="button"
                    onClick={onClearSelfEdits}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    Clear log
                  </button>
                </div>
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 text-xs">
                  {selfEdits.slice(0, 12).map((entry) => (
                    <div key={entry.id} className="py-2 flex items-center justify-between gap-3">
                      <div className="min-w-0 truncate text-slate-700 dark:text-slate-300">
                        <span className="font-mono font-medium">{entry.action}</span> · {entry.target}
                      </div>
                      <span className="text-slate-400 tabular-nums shrink-0">
                        {new Date(entry.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* Slash Commands */}
        {tab === 'commands' && (
          <div className="space-y-6">
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
              {slashCommands.map((cmd) => (
                <div key={cmd.id} className="py-4 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-medium accent-text">{cmd.trigger}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-xs text-slate-600 dark:text-slate-400">{cmd.label}</span>
                    </div>
                    <p className="text-xs font-mono text-slate-500 mt-1 whitespace-pre-wrap">
                      {cmd.template}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeSlashCommands(slashCommands.filter((c) => c.id !== cmd.id))
                    }
                    className="p-1 text-slate-400 hover:text-rose-500 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>

            <form
              onSubmit={handleAddSlash}
              className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 space-y-3"
            >
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Add slash command
              </h2>
              <p className="text-xs text-slate-500">
                Use <code className="font-mono">{'{{input}}'}</code>, <code className="font-mono">{'{{file}}'}</code>, or <code className="font-mono">{'{{date}}'}</code> inside your template.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={newCmdTrigger}
                  onChange={(e) => setNewCmdTrigger(e.target.value)}
                  placeholder="/rewrite"
                  className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono"
                />
                <input
                  type="text"
                  value={newCmdLabel}
                  onChange={(e) => setNewCmdLabel(e.target.value)}
                  placeholder="Short label"
                  className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
              </div>
              <textarea
                rows={3}
                value={newCmdTemplate}
                onChange={(e) => setNewCmdTemplate(e.target.value)}
                placeholder="Rewrite this text to be shorter and clearer:\n\n{{input}}"
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md accent-bg text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                Save command
              </button>
            </form>
          </div>
        )}

        {/* Behavior & Data */}
        {tab === 'behavior' && (
          <div className="space-y-8">
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
              {([
                ['streamResponses', 'Stream responses token-by-token', 'Use server-sent events for lower perceived latency.'],
                ['showReasoning', 'Show reasoning trace toggle', 'Reveal chain-of-thought blocks emitted by reasoning models.'],
                ['showToolTraces', 'Show tool execution traces', 'Display expandable arguments and results for MCP and local tools.'],
                ['autoFallback', 'Enable OpenRouter fallback chain', 'Automatically try fallback free models if the primary model fails.'],
              ] as const).map(([key, title, desc]) => (
                <label key={key} className="py-4 flex items-center justify-between gap-4 cursor-pointer">
                  <div>
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{title}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{desc}</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings[key])}
                    onChange={(e) => onUpdateSettings({ [key]: e.target.checked })}
                  />
                </label>
              ))}

              <div className="py-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    Max tool loop steps
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Limits chained tool calls per single user prompt (up to 50 for deep multi-step tasks).
                  </div>
                </div>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={settings.maxToolSteps}
                  onChange={(e) =>
                    onUpdateSettings({
                      maxToolSteps: Math.min(50, Math.max(1, Number(e.target.value) || 1)),
                    })
                  }
                  className="w-20 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
                />
              </div>
            </div>

            {/* Terminal Aliases */}
            <section className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Terminal aliases
              </h2>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs font-mono text-slate-700 dark:text-slate-300">
                {Object.entries(settings.aliases).map(([k, v]) => (
                  <div key={k} className="inline-flex items-center gap-2">
                    <span>
                      {k} = &apos;{v}&apos;
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = { ...settings.aliases };
                        delete next[k];
                        onUpdateSettings({ aliases: next });
                      }}
                      className="text-slate-400 hover:text-rose-500"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={aliasKey}
                  onChange={(e) => setAliasKey(e.target.value)}
                  placeholder="alias"
                  className="w-28 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                />
                <input
                  type="text"
                  value={aliasVal}
                  onChange={(e) => setAliasVal(e.target.value)}
                  placeholder="command (e.g. models deepseek)"
                  className="flex-1 min-w-[200px] px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!aliasKey.trim() || !aliasVal.trim()) return;
                    onUpdateSettings({
                      aliases: { ...settings.aliases, [aliasKey.trim()]: aliasVal.trim() },
                    });
                    setAliasKey('');
                    setAliasVal('');
                  }}
                  className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Add alias
                </button>
              </div>
            </section>

            {/* Backup & Reset */}
            <section className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Backup & reset
              </h2>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onExportWorkspace}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export workspace JSON
                </button>
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Import backup
                  <input type="file" accept=".json,application/json" className="hidden" onChange={handleImportFile} />
                </label>
                <button
                  type="button"
                  onClick={onResetAll}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border text-xs font-medium transition-colors ${
                    resetPending
                      ? 'border-rose-600 bg-rose-600 text-white'
                      : 'border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {resetPending ? 'Confirm reset' : 'Reset defaults'}
                </button>
              </div>
              {importStatus && <p className="text-xs text-slate-500">{importStatus}</p>}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};

const AppUpdatesSettingsRow: React.FC = () => {
  const {
    status,
    currentVersion,
    lastCheckedAt,
    autoUpdateEnabled,
    errorMessage,
    checkForUpdates,
    applyUpdateNow,
    setAutoUpdateEnabled,
  } = useAppUpdate();

  const statusLabel =
    status === 'checking'
      ? 'Checking…'
      : status === 'updating'
      ? 'Updating…'
      : status === 'waiting-idle'
      ? 'Update ready (waiting for reply)'
      : status === 'ready'
      ? 'Update available'
      : status === 'error'
      ? errorMessage || 'Check failed'
      : lastCheckedAt
      ? `Up to date · v${currentVersion}`
      : `v${currentVersion}`;

  return (
    <div className="py-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium text-[#0D0D0D] dark:text-[#ECECEC]">App updates</h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            Automatically download and apply new versions inside the app while keeping your chats and settings.
          </p>
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer shrink-0">
          <input
            type="checkbox"
            checked={autoUpdateEnabled}
            onChange={(e) => setAutoUpdateEnabled(e.target.checked)}
          />
          Auto-update
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-neutral-500">{statusLabel}</span>
        {status === 'ready' || status === 'waiting-idle' ? (
          <button
            type="button"
            onClick={() => void applyUpdateNow()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] text-xs font-medium hover:opacity-90 transition-opacity"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Update now
          </button>
        ) : (
          <button
            type="button"
            disabled={status === 'checking' || status === 'updating'}
            onClick={() => void checkForUpdates()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-black/10 dark:border-white/15 bg-[#F4F4F4] dark:bg-[#1C1C1E] text-[#0D0D0D] dark:text-[#ECECEC] text-xs font-medium hover:bg-[#EAEAEA] dark:hover:bg-[#2C2C2E] disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${status === 'checking' || status === 'updating' ? 'animate-spin' : ''}`} />
            {status === 'checking' ? 'Checking…' : 'Check for updates'}
          </button>
        )}
      </div>
    </div>
  );
};
