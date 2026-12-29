export type ViewId = 'chat' | 'models' | 'browser' | 'connections' | 'files' | 'desktop' | 'customize';

export type AccentColor = 'indigo' | 'teal' | 'cobalt' | 'amber' | 'plum';
export type ThemeMode = 'dark' | 'light';
export type FontChoice = 'dm-sans' | 'plus-jakarta' | 'mono';
export type DensityMode = 'compact' | 'default' | 'comfortable';
export type MessageStyle = 'editorial' | 'surface';

export interface OpenRouterModel {
  id: string;
  name: string;
  provider: string;
  description: string;
  bestFor?: string;
  contextLength: number;
  maxCompletionTokens: number;
  modality: string;
  supportsTools: boolean;
  supportsVision: boolean;
  supportsReasoning: boolean;
  promptPrice: string;
  completionPrice: string;
  created: number;
  customGateway?: boolean;
  freeAiGateway?: boolean;
  apinexGateway?: boolean;
  pollinationsGateway?: boolean;
  experientialGateway?: boolean;
}

export interface CustomApiKeyInfo {
  id: string;
  provider: string;
  providerName: string;
  keyMasked: string;
  baseUrl?: string;
  label: string;
  modelsCount: number;
  sampleModels?: string[];
  createdAt: number;
  status: 'active' | 'error';
  lastError?: string;
  source?: 'user' | 'secret';
}

export interface ToolParameterProperty {
  type: string;
  description?: string;
  enum?: string[];
}

export interface ToolSchema {
  type: 'object';
  properties: Record<string, ToolParameterProperty>;
  required?: string[];
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: ToolSchema;
  enabled: boolean;
}

export interface McpResource {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface McpPrompt {
  name: string;
  description?: string;
}

export interface McpServerConfig {
  id: string;
  name: string;
  url: string;
  transport: 'http';
  headers: Record<string, string>;
  enabled: boolean;
  status: 'connected' | 'disconnected' | 'error';
  lastError?: string;
  lastSynced?: number;
  serverInfo?: {
    name?: string;
    version?: string;
  };
  tools: McpToolDefinition[];
  resources: McpResource[];
  prompts: McpPrompt[];
}

export interface CustomLocalTool {
  id: string;
  name: string;
  description: string;
  inputSchema: ToolSchema;
  code: string;
  enabled: boolean;
  builtIn?: boolean;
}

export interface RestConnector {
  id: string;
  name: string;
  description: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  headers: Record<string, string>;
  bodyTemplate: string;
  enabled: boolean;
  exposeAsTool: boolean;
  lastStatus?: number;
  lastDurationMs?: number;
  lastResponse?: string;
}

export interface ComposioToolkit {
  slug: string;
  name: string;
  description: string;
  logo?: string;
  connected: boolean;
  connectedAccountId?: string | null;
  isNoAuth?: boolean;
  authSchemes?: string[];
  popular?: boolean;
}

export interface Persona {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  defaultModelId?: string;
  temperature: number;
  topP: number;
  maxTokens: number;
  frequencyPenalty: number;
  presencePenalty: number;
  enableTools: boolean;
}

export interface SlashCommand {
  id: string;
  trigger: string;
  label: string;
  template: string;
}

export interface Skill {
  id: string;
  name: string;
  trigger: string;
  description: string;
  instructions: string;
  enabled: boolean;
  category?: 'code' | 'video' | '3d' | 'general';
  updatedAt: number;
}

export interface SelfEditEntry {
  id: string;
  action: string;
  target: string;
  timestamp: number;
}

export interface ToolCallTrace {
  id: string;
  name: string;
  source: 'local' | 'mcp' | 'rest' | 'composio';
  arguments: string;
  result?: string;
  status: 'running' | 'done' | 'error';
  durationMs?: number;
}

export interface GeneratedMediaItem {
  id: string;
  kind: 'image' | 'video';
  url: string;
  mimeType: string;
  prompt: string;
  aspectRatio?: string;
  duration?: string;
  model?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  modelId?: string;
  switchedFrom?: string;
  switchReason?: string;
  reasoning?: string;
  attachments?: { path: string; name: string; content: string }[];
  generatedMedia?: GeneratedMediaItem[];
  toolCalls?: ToolCallTrace[];
  toolCallId?: string;
  name?: string;
  timestamp: number;
  error?: boolean;
  feedback?: 'up' | 'down';
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  personaId: string;
  modelId: string;
  createdAt: number;
  updatedAt: number;
  pinned?: boolean;
}

export interface VfsNode {
  type: 'file' | 'dir';
  content?: string;
  updatedAt: number;
}

export type VfsMap = Record<string, VfsNode>;

export interface AppSettings {
  theme: ThemeMode;
  colorTheme?: string;
  glassEffects?: boolean;
  reducedMotion?: boolean;
  highContrast?: boolean;
  fastThinking?: boolean;
  accent: AccentColor;
  font: FontChoice;
  density: DensityMode;
  messageStyle: MessageStyle;
  sidebarSide: 'left' | 'right';
  browserSplitOpen: boolean;
  browserSplitPercent: number;
  browserSplitSide: 'right' | 'left' | 'bottom';
  radiusPx: number;
  streamResponses: boolean;
  showReasoning: boolean;
  showToolTraces: boolean;
  autoFallback: boolean;
  maxToolSteps: number;
  fallbackModels: string[];
  aliases: Record<string, string>;
  terminalHeight: number;
  envVars: Record<string, string>;
}

export interface ServerStatus {
  openRouterConfigured: boolean;
  openRouterKeyCount?: number;
  customConfigured?: boolean;
  customModelCount?: number;
  freeAiConfigured?: boolean;
  freeAiModelCount?: number;
  apinexConfigured?: boolean;
  apinexModelCount?: number;
  pollinationsConfigured?: boolean;
  pollinationsModelCount?: number;
  experientialConfigured?: boolean;
  experientialModelCount?: number;
  composioConfigured?: boolean;
  chatConfigured?: boolean;
  cachedModelCount: number;
  version: string;
}

export interface UserForkSnapshot {
  id: string;
  timestamp: number;
  summary: string;
  appTitle: string;
  welcomeMessage: string;
  accentHex: string;
  customCss: string;
  userCode: string;
}

export interface UserFork {
  enabled: boolean;
  appTitle: string;
  welcomeMessage: string;
  accentHex: string;
  customCss: string;
  userCode: string;
  updatedAt: number;
  history: UserForkSnapshot[];
}

export interface BackgroundChatJob {
  id: string;
  convId: string;
  assistantMsgId: string;
  prompt: string;
  model: string;
  status: 'pending' | 'running' | 'done' | 'error';
  runAt: number;
  repeatEveryMinutes?: number;
  content?: string;
  reasoning?: string;
  toolCalls?: ToolCallTrace[];
  error?: string;
  createdAt: number;
  completedAt?: number;
}

