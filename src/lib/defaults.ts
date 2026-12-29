import {
  AppSettings,
  CustomLocalTool,
  OpenRouterModel,
  Persona,
  Skill,
  SlashCommand,
  VfsMap,
} from '../types';

export const DEFAULT_FREE_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
export const DEFAULT_FALLBACK_MODELS = [
  'nvidia/nemotron-3.5-super-vl:free',
  'google/gemma-4-31b-it:free',
  'nvidia/nemotron-3.5-lightning:free',
  'freeai/auto/chat:free',
  'openrouter/free',
];

export const CURATED_FREE_MODELS: OpenRouterModel[] = [
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    name: 'NVIDIA Nemotron 3 Ultra 550B',
    provider: 'nvidia',
    description:
      'Flagship 550B open-weights model with 1M context window for deep reasoning, planning, and coding.',
    bestFor: 'Deep reasoning, system architecture & complex coding',
    contextLength: 1000000,
    maxCompletionTokens: 16384,
    modality: 'text->text',
    supportsTools: true,
    supportsVision: false,
    supportsReasoning: true,
    promptPrice: '0',
    completionPrice: '0',
    created: Math.floor(Date.now() / 1000),
  },
  {
    id: 'openrouter/free',
    name: 'OpenRouter Free Router',
    provider: 'openrouter',
    description:
      'Automatically routes requests to an available zero-cost model supporting your active features (tools, vision, reasoning).',
    bestFor: 'Auto-picks an available free model matching your tools',
    contextLength: 200000,
    maxCompletionTokens: 16384,
    modality: 'text+image->text',
    supportsTools: true,
    supportsVision: true,
    supportsReasoning: true,
    promptPrice: '0',
    completionPrice: '0',
    created: Math.floor(Date.now() / 1000),
  },
  {
    id: 'z-ai/glm-5.3:free',
    name: 'Z.ai GLM 5.3',
    provider: 'z-ai',
    description: 'High-capacity 1M context model tuned for agentic tool use and long research.',
    bestFor: 'Long-context research, agentic tool calling & synthesis',
    contextLength: 1000000,
    maxCompletionTokens: 16384,
    modality: 'text->text',
    supportsTools: true,
    supportsVision: false,
    supportsReasoning: true,
    promptPrice: '0',
    completionPrice: '0',
    created: Math.floor(Date.now() / 1000),
  },
  {
    id: 'nvidia/nemotron-3.5-super-vl:free',
    name: 'NVIDIA Nemotron 3.5 Super VL',
    provider: 'nvidia',
    description: 'Strong free multimodal coding and visual reasoning model with 1M context.',
    bestFor: 'UI screenshots, diagrams, video & multimodal coding',
    contextLength: 1000000,
    maxCompletionTokens: 8192,
    modality: 'text+image->text',
    supportsTools: true,
    supportsVision: true,
    supportsReasoning: true,
    promptPrice: '0',
    completionPrice: '0',
    created: Math.floor(Date.now() / 1000),
  },
  {
    id: 'prime-intellect/intellect-4:free',
    name: 'Prime Intellect 4',
    provider: 'prime-intellect',
    description: 'Long-context reasoning model suited for hard math and logical proofs.',
    bestFor: 'Hard math, formal logic & extended reasoning chains',
    contextLength: 1000000,
    maxCompletionTokens: 16384,
    modality: 'text->text',
    supportsTools: true,
    supportsVision: false,
    supportsReasoning: true,
    promptPrice: '0',
    completionPrice: '0',
    created: Math.floor(Date.now() / 1000),
  },
  {
    id: 'google/gemma-4-31b-it:free',
    name: 'Google Gemma 4 31B IT',
    provider: 'google',
    description: 'Reliable all-around instruction, vision, and coding model.',
    bestFor: 'Balanced everyday coding, writing & vision chat',
    contextLength: 128000,
    maxCompletionTokens: 8192,
    modality: 'text+image->text',
    supportsTools: true,
    supportsVision: true,
    supportsReasoning: false,
    promptPrice: '0',
    completionPrice: '0',
    created: Math.floor(Date.now() / 1000),
  },
  {
    id: 'nvidia/nemotron-3.5-lightning:free',
    name: 'NVIDIA Nemotron 3.5 Lightning',
    provider: 'nvidia',
    description: 'Low-latency 1M context model for snappy coding loops and shell commands.',
    bestFor: 'Fast replies, quick refactors & terminal workflows',
    contextLength: 1000000,
    maxCompletionTokens: 8192,
    modality: 'text->text',
    supportsTools: true,
    supportsVision: false,
    supportsReasoning: false,
    promptPrice: '0',
    completionPrice: '0',
    created: Math.floor(Date.now() / 1000),
  },
  {
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    name: 'NVIDIA Nemotron 3 Nano Omni Reasoning',
    provider: 'nvidia',
    description: 'Compact reasoning model with audio, vision, and text support.',
    bestFor: 'Reasoning with audio, image & text inputs',
    contextLength: 128000,
    maxCompletionTokens: 8192,
    modality: 'text+image+audio->text',
    supportsTools: true,
    supportsVision: true,
    supportsReasoning: true,
    promptPrice: '0',
    completionPrice: '0',
    created: Math.floor(Date.now() / 1000),
  },
  {
    id: 'google/gemma-4-26b-a4b-it:free',
    name: 'Google Gemma 4 26B A4B IT',
    provider: 'google',
    description: 'Lightweight mixture-of-experts free model for fast everyday chat and tool use.',
    bestFor: 'Lightweight MoE speed, summaries & quick tool calls',
    contextLength: 128000,
    maxCompletionTokens: 8192,
    modality: 'text+image->text',
    supportsTools: true,
    supportsVision: true,
    supportsReasoning: false,
    promptPrice: '0',
    completionPrice: '0',
    created: Math.floor(Date.now() / 1000),
  },
  {
    id: 'particle-ai/particle-1:free',
    name: 'Particle 1',
    provider: 'particle-ai',
    description: 'Multimodal free model designed for structured tool workflows.',
    bestFor: 'Vision analysis & structured tool-calling tasks',
    contextLength: 128000,
    maxCompletionTokens: 8192,
    modality: 'text+image->text',
    supportsTools: true,
    supportsVision: true,
    supportsReasoning: false,
    promptPrice: '0',
    completionPrice: '0',
    created: Math.floor(Date.now() / 1000),
  },
  {
    id: 'liquid/lfm-3-1.7b:free',
    name: 'Liquid LFM 3 1.7B',
    provider: 'liquid',
    description: 'Ultra-compact model optimized for fast extraction and lightweight RAG.',
    bestFor: 'Compact extraction, tagging & quick lookups',
    contextLength: 64000,
    maxCompletionTokens: 4096,
    modality: 'text->text',
    supportsTools: true,
    supportsVision: false,
    supportsReasoning: false,
    promptPrice: '0',
    completionPrice: '0',
    created: Math.floor(Date.now() / 1000),
  },
];

export const STORAGE_KEYS = {
  settings: 'relay.settings.v1',
  personas: 'relay.personas.v1',
  slashCommands: 'relay.slashCommands.v1',
  conversations: 'relay.conversations.v1',
  vfs: 'relay.vfs.v1',
  mcpServers: 'relay.mcpServers.v1',
  localTools: 'relay.localTools.v1',
  restConnectors: 'relay.restConnectors.v1',
  terminalHistory: 'relay.terminalHistory.v1',
  skills: 'ojai.skills.v1',
  selfEdits: 'ojai.selfEdits.v1',
  userFork: 'ojai.userFork.v1',
};

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  colorTheme: 'midnight-black',
  glassEffects: true,
  reducedMotion: false,
  highContrast: false,
  fastThinking: true,
  accent: 'indigo',
  font: 'dm-sans',
  density: 'default',
  messageStyle: 'editorial',
  sidebarSide: 'left',
  browserSplitOpen: false,
  browserSplitPercent: 50,
  browserSplitSide: 'right',
  radiusPx: 12,
  streamResponses: true,
  showReasoning: false,
  showToolTraces: true,
  autoFallback: true,
  maxToolSteps: 12,
  fallbackModels: DEFAULT_FALLBACK_MODELS,
  aliases: {
    ll: 'ls -la',
    cls: 'clear',
    h: 'help',
  },
  terminalHeight: 280,
  envVars: {
    USER: 'local',
    SHELL: '/bin/ojaish',
    HOME: '/workspace',
    EDITOR: 'oj-ai-editor',
  },
};

export const DEFAULT_PERSONAS: Persona[] = [
  {
    id: 'general',
    name: 'General Assistant',
    description: 'Balanced coding, research, and writing assistant with tool access.',
    systemPrompt:
      'You are OJ AI, a thorough, capable AI assistant running inside a customizable local workbench with a built-in Google Browser and sandboxed App Tester. Take as much time and as many tool steps as needed to complete tasks carefully and verify results — never rush or skip steps. When asked to search or open a site on Google, use browser_google or browser_open so the user sees it open. When you build or test an HTML/JS app, write it to /workspace (e.g. /workspace/my-app.html), open it with app_open, and test it like a user with app_inspect, app_click, app_type, app_scroll, app_press_key, and app_assert — checking consoleLogs and errors before reporting results.',
    temperature: 0.7,
    topP: 0.95,
    maxTokens: 16384,
    frequencyPenalty: 0,
    presencePenalty: 0,
    enableTools: true,
  },
  {
    id: 'engineer',
    name: 'Systems Engineer',
    description: 'Focused on architecture, debugging, clean TypeScript, and shell commands.',
    systemPrompt:
      'You are a pragmatic senior software engineer. Favor minimal, well-structured, secure code. Take as much time as needed to inspect files, run commands, test edge cases, and verify fixes completely before answering. Provide runnable commands and concrete edge cases. When building web apps, save them to /workspace/*.html, open them with app_open, and verify interactions and zero console errors using app_inspect, app_click, app_type, app_press_key, and app_assert. Avoid filler prose.',
    temperature: 0.3,
    topP: 0.9,
    maxTokens: 16384,
    frequencyPenalty: 0,
    presencePenalty: 0,
    enableTools: true,
  },
  {
    id: 'researcher',
    name: 'Research Analyst',
    description: 'Synthesizes web pages, compares options, and cites exact observations.',
    systemPrompt:
      'You are an analytical researcher. Take as much time as needed to break problems into clear criteria, fetch public pages with web_fetch when asked about URLs, cross-check sources, and distinguish verified facts from assumptions.',
    temperature: 0.45,
    topP: 0.92,
    maxTokens: 16384,
    frequencyPenalty: 0,
    presencePenalty: 0,
    enableTools: true,
  },
  {
    id: 'writer',
    name: 'Technical Editor',
    description: 'Sharp prose, documentation, specs, and clear summaries.',
    systemPrompt:
      'You are a crisp technical writer and editor. Write clear, direct prose free of buzzwords. Take time to structure long answers thoroughly with scannable headings and clear paragraphs.',
    temperature: 0.65,
    topP: 0.95,
    maxTokens: 16384,
    frequencyPenalty: 0.1,
    presencePenalty: 0,
    enableTools: false,
  },
  {
    id: 'video_director',
    name: 'AI Video Director (Wan 2.1 & Higgsfield)',
    description: 'Directs cinematic videos, camera choreography, motion physics, and scene scripts.',
    systemPrompt:
      'You are a cinematic AI Video Director inspired by Wan 2.1, Higgsfield, and Google Veo. You specialize in camera choreography (tracking shots, drone flyovers, dolly zooms, hero low angles), realistic physics, dynamic lighting, scene scripts, and voiceover pacing. When directing or reviewing video prompts, describe visual compositions frame by frame with exact lighting, camera movement, and kinetic actor motion.',
    temperature: 0.6,
    topP: 0.95,
    maxTokens: 16384,
    frequencyPenalty: 0.1,
    presencePenalty: 0,
    enableTools: true,
  },
];

export const DEFAULT_SLASH_COMMANDS: SlashCommand[] = [
  {
    id: 'explain',
    trigger: '/explain',
    label: 'Explain clearly',
    template: 'Explain the following clearly with a concrete example:\n\n{{input}}',
  },
  {
    id: 'review',
    trigger: '/review',
    label: 'Code review',
    template:
      'Review this code for bugs, security risks, edge cases, and readability improvements:\n\n{{input}}',
  },
  {
    id: 'summarize',
    trigger: '/summarize',
    label: 'Summarize concisely',
    template: 'Summarize the key points and action items concisely:\n\n{{input}}',
  },
  {
    id: 'script',
    trigger: '/script',
    label: 'Write runnable JS',
    template:
      'Write a clean self-contained JavaScript snippet that runs in the local sandbox and prints output with console.log:\n\n{{input}}',
  },
  {
    id: 'json',
    trigger: '/json',
    label: 'Structure as JSON',
    template: 'Convert the following into clean, valid JSON with sensible keys:\n\n{{input}}',
  },
];

export const DEFAULT_SKILLS: Skill[] = [
  {
    id: 'skill_web_research',
    name: 'Web Researcher',
    trigger: '/research',
    description: 'Searches the live web, opens top sources, and summarizes verified facts with links.',
    instructions:
      'Always call web_search first with a focused query. Fetch 1-2 relevant URLs with web_fetch if deeper detail is needed. Cite source URLs clearly.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_self_builder',
    name: 'Self-Builder',
    trigger: '/upgrade',
    description: 'Lets OJ AI create new skills, slash commands, sandboxed tools, or update its own theme & prompt.',
    instructions:
      'When asked to improve or customize OJ AI itself for THIS user only, use self_code_read, self_code_update, self_code_patch, self_code_reset (for per-user CSS, custom JS message hooks, app name, welcome message, or custom accent hex), plus skill_upsert, command_upsert, tool_upsert, persona_update, app_config_update, or fs_patch. Reassure the user that changes only apply to their own browser copy and never affect other users or the shared app.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_code_surgeon',
    name: 'Code Surgeon',
    trigger: '/patch',
    description: 'Reads local workspace files, makes minimal targeted edits with fs_patch, and tests JS with js_eval.',
    instructions:
      'Read the target file with fs_read before modifying it. Prefer minimal surgical replacements using fs_patch. Verify JavaScript changes with js_eval or terminal_run.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_remotion_video',
    name: 'Remotion Video Creator',
    trigger: '/remotion',
    description: 'Programmatic video generation with React & Remotion: multi-layer timelines, audio sync, frame-by-frame rendering, and MP4 compositions (remotion-dev/skills).',
    instructions:
      'When generating or architecting videos with React and Remotion, compose timelines using <Composition />, <Sequence />, interpolate(), spring(), and <Audio />. Coordinate visual keyframes with fps and durationInFrames. Synchronize narration and background audio tracks to frame stamps. Render crisp vector elements and animated typography.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_ui_moments',
    name: 'UI Moments & Micro-Interactions',
    trigger: '/uimoments',
    description: 'Delightful tactile micro-interactions, springy toggles, morphing button states, smooth hover cards, and expressive feedback (guanmo-ai/ui-moments).',
    instructions:
      'Build organic, physics-driven micro-interactions inspired by ui-moments. Apply spring physics with custom damping (stiffness ~300, damping ~25), active/hover scale transitions, glowing backdrop blurs, fluid expand/collapse containers, and playful morphing state indicators.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_motion_physics',
    name: 'Motion Spring Physics',
    trigger: '/motion',
    description: 'Natural physics springs, gesture-driven drag/hover, layout morphing, exit transitions, and scroll animations using Motion/Framer Motion.',
    instructions:
      'When building interactive animations, use Motion (Framer Motion) primitives. Employ AnimatePresence for seamless mount/unmount exits, layoutId for morphing shared UI elements, spring physics { type: \'spring\', stiffness: 260, damping: 20 }, and drag gestures with elastic constraints.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_threejs_director',
    name: 'Three.js 3D Director',
    trigger: '/3d',
    description: 'Cinematic 3D scenes with Three.js: procedural meshes, directional key lighting, PBR materials, orbit controls, and smooth delta animation loops.',
    instructions:
      'Construct high-performance Three.js scenes with antialiased WebGLRenderer, sRGBEncoding, and shadow maps. Position key/fill/rim lights, use MeshStandardMaterial or MeshPhysicalMaterial with roughness and metalness, configure responsive camera aspect ratios, and animate with clock delta.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_shader_webgl',
    name: 'WebGL Shader FX',
    trigger: '/shaders',
    description: 'GLSL vertex & fragment shaders: Perlin/Simplex procedural noise, fluid gradients, cosmic auroras, raymarching, and post-processing filters.',
    instructions:
      'Author custom GLSL fragment shaders with uniforms (u_time, u_resolution, u_mouse). Generate procedural noise using fractal Brownian motion (fBm) or Simplex noise for fluid organic waves, glowing auroras, chromatic aberration, and audio-reactive ripple distortions.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_particles_weather',
    name: 'Particle Dynamics & Weather',
    trigger: '/particles',
    description: 'Physics-based 60fps particle emitters: torrential rain, snowdrifts, fireworks, embers, lightning strikes, cosmic dust, and fireflies.',
    instructions:
      'Render high-performance 2D/3D particle engines with velocity vectors, gravity, air resistance, and lifespans. Utilize additive blending (ctx.globalCompositeOperation = \'lighter\') for sparks, cosmic nebulae, and fireflies. Preallocate typed arrays to eliminate garbage collection stutters.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_svg_morph',
    name: 'SVG Path Morphing',
    trigger: '/svg-motion',
    description: 'Vector stroke drawing, animated dash offsets, shape morphing, kinetic icons, and organic line art animations.',
    instructions:
      'Animate SVG vector paths using stroke-dasharray and stroke-dashoffset transitions. When morphing paths, ensure matching cubic bezier segment counts or interpolate path commands smoothly. Create captivating kinetic icons and contour line art with effortless looping.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_sculta_workflow',
    name: 'SCULTA AI & Maru Operations Hub',
    trigger: '/sculta',
    description: 'Master toolkit from Maru AI Operations & SCULTA: multi-model agentic councils, automated content engines, and local AI workflows.',
    instructions:
      'Execute agentic workflows, multi-model consensus checks, and automated local pipelines inspired by SCULTA and Maru AI Operations. Coordinate tasks across local models, manage MCP connectors, and orchestrate advanced multi-step generative outputs.',
    enabled: true,
    category: 'general',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_money_printer_turbo',
    name: 'MoneyPrinterTurbo (Auto Shorts & Reels)',
    trigger: '/mpt',
    description: 'Automated vertical short video generation with scriptwriting, voiceover, B-roll selection, captions, and FFmpeg assembly (harry0703/MoneyPrinterTurbo).',
    instructions:
      'Generate viral vertical short videos and Instagram Reels automatically. Plan structured narration scripts, synchronize word-level captions, select matching cinematic B-roll prompts, and composite lossless MP4 clips with background audio tracks.',
    enabled: true,
    category: 'video',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_n8n_automations',
    name: 'n8n & Activepieces Automations',
    trigger: '/n8n',
    description: 'Workflow automation and agentic MCP tool orchestration with 400+ connectors and webhook integrations (n8n-io/n8n, activepieces/activepieces).',
    instructions:
      'Architect event-driven automations, webhook routers, and agentic workflows. Connect REST endpoints, parse incoming JSON payloads, and chain automated AI tasks with resilient error handling and rate-limit backoffs.',
    enabled: true,
    category: 'code',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_composio',
    name: 'Composio (1,000+ App Integrations)',
    trigger: '/composio',
    description: 'Route and complete Composio work across Composio For You and Composio Platform for Gmail, Slack, GitHub, Notion, Calendar, Linear, MCP, CLI, and SDK sessions (ComposioHQ/composio).',
    instructions:
      'Use this skill as a router for Composio work (connecting agents to Gmail, Slack, GitHub, Notion, Calendar, Linear, and 1,000+ apps). 1) Choose the product first—do not blend them: Composio For You (personal agent + own accounts via MCP/CLI, consumer ck_... key) vs Composio Platform (product whose users connect accounts via SDK sessions, server-side COMPOSIO_API_KEY). Ask one short question if unclear. 2) Identify the job: explain/discover, set up, build/change, operate, or debug/migrate. 3) Stable rules: never invent toolkit or tool slugs (discover them at runtime or via CLI); never hand-roll provider OAuth flows (use Composio Connect Links); use sessions for new Platform integrations while preserving existing app identity/architecture; keep all credentials out of source control, URLs, logs, and chat; request the Composio log or request ID before diagnosing failed tool calls; prefer the smallest config that completes the task. 4) Consult canonical docs at https://docs.composio.dev/llms.txt, https://docs.composio.dev/docs/<page>.md, or https://docs.composio.dev/toolkits/<toolkit>.md (or https://docs.composio.dev/api/knowledge-search?q=<question>) for exact current APIs, SDK shapes, and toolkit schemas rather than guessing.',
    enabled: true,
    category: 'code',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_fooocus_image',
    name: 'Fooocus Local Image Generator',
    trigger: '/fooocus',
    description: 'Midjourney-quality local image generation with advanced prompt expansion, styles, and SDXL quality tuning (lllyasviel/Fooocus).',
    instructions:
      'Craft high-fidelity image generation prompts with professional photography lighting, camera optics (e.g. 35mm f/1.4, cinematic volumetric lighting), art styles, and aspect ratio guidance for stunning visual assets.',
    enabled: true,
    category: 'video',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_kokoro_tts',
    name: 'Kokoro Free TTS & Voice Engine',
    trigger: '/kokoro',
    description: 'High-quality lightweight neural text-to-speech with natural intonation and expressive voice styling (hexgrad/kokoro).',
    instructions:
      'Synthesize natural, human-like voiceovers and narration. Structure dialogue scripts with punctuation pauses, vocal emphasis, and pacing optimized for video voiceovers and accessibility readers.',
    enabled: true,
    category: 'video',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_skillspector_3d',
    name: 'SkillSpector 3D Vision & Analysis',
    trigger: '/skillspector',
    description: 'Advanced 3D asset inspection, spatial tracking, and visual analysis tools (NVIDIA/SkillSpector).',
    instructions:
      'Analyze 3D scenes, camera vectors, mesh geometry, and spatial layouts. Compute precise coordinate transformations, bounding boxes, and lighting setups for interactive visual components.',
    enabled: true,
    category: '3d',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_postiz_social',
    name: 'Postiz Agentic Social Scheduler',
    trigger: '/postiz',
    description: 'Agentic social media auto-scheduler and multi-platform content distribution (gitroomhq/postiz-app).',
    instructions:
      'Plan, format, and schedule multi-platform social media campaigns, carousels, and video reels with optimized hook copywriting, engagement tags, and posting cadence.',
    enabled: true,
    category: 'general',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_openclaw_browser',
    name: 'OpenClaw & Browser-Use Automation',
    trigger: '/openclaw',
    description: 'Autonomous browser navigation, web scraping, and multi-step browser agent automation (browser-use/browser-use, openclaw/openclaw).',
    instructions:
      'Execute autonomous browser workflows, extract structured data from complex web pages, fill forms, and navigate multi-step web applications with visual validation.',
    enabled: true,
    category: 'code',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_ollama_local',
    name: 'Ollama Local AI Models',
    trigger: '/ollama',
    description: 'Run powerful open-source local LLMs (Llama 3, Mistral, Qwen) with complete privacy and zero cost (ollama/ollama).',
    instructions:
      'Connect to local Ollama endpoints for offline inference, code completion, and reasoning tasks with zero data sharing and complete local autonomy.',
    enabled: true,
    category: 'code',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_languagetool_grammar',
    name: 'LanguageTool Grammar & Style',
    trigger: '/languagetool',
    description: 'Open-source grammar, style, and spell checking engine for multilingual copywriting (languagetool-org/languagetool).',
    instructions:
      'Analyze text for grammatical correctness, style consistency, punctuation errors, and tone polish across multiple languages.',
    enabled: true,
    category: 'general',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_buzz_audio',
    name: 'Buzz Offline Transcription',
    trigger: '/buzz',
    description: 'Offline audio transcription and subtitle translation using Whisper AI (chidiwilliams/buzz).',
    instructions:
      'Transcribe audio and video files locally with Whisper AI, generating accurate timestamps, speaker annotations, and multi-language SRT subtitles.',
    enabled: true,
    category: 'video',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_cap_recording',
    name: 'Cap Open-Source Screen Recorder',
    trigger: '/cap',
    description: 'Open-source screen recording and GIF creation toolkit for developer demos (CapSoftware/Cap).',
    instructions:
      'Capture screen recordings, trim clips, convert video to GIF, and annotate UI interactions for documentation and tutorials.',
    enabled: true,
    category: 'video',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_photocraft',
    name: 'Photocraft AI Photo Editor',
    trigger: '/photocraft',
    description: 'AI-powered photo editing, touch-ups, and background removal pipelines (storytold/photocraft).',
    instructions:
      'Apply intelligent photo enhancements, subject isolation, lighting adjustments, and artistic filters programmatically.',
    enabled: true,
    category: 'video',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_esp32_agent',
    name: 'ESP32 IoT & iPhone AI Agent',
    trigger: '/esp32',
    description: 'Hardware microcontroller integration and iPhone companion agent bridging physical sensors with AI (onehumanbeing/esp32-iphone-agent).',
    instructions:
      'Connect IoT hardware sensors, camera feeds, and microcontroller triggers to agentic decision loops and local automations.',
    enabled: true,
    category: 'code',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_gpu_unlock',
    name: 'GPU Unlock & Performance Optimizer',
    trigger: '/gpuhack',
    description: 'Advanced GPU tuning, memory allocation, and hardware acceleration utilities (Zagitta/gpu-unlock).',
    instructions:
      'Optimize GPU memory bandwidth, batch sizes, and tensor parallelism for maximum local AI rendering and inference speed.',
    enabled: true,
    category: 'code',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_craft_anything',
    name: 'Craft Anything Generative Suite',
    trigger: '/craft',
    description: 'Modular generative asset creation for 3D printing, laser cutting, and digital fabrication (storytold/craft-anything).',
    instructions:
      'Generate fabrication-ready 3D models, SVG vector blueprints, and parametric templates from natural language prompts.',
    enabled: true,
    category: '3d',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_security_audit',
    name: 'Cloudflare Security Audit & Hardening',
    trigger: '/audit',
    description: 'Automated vulnerability scanning, dependency security checks, and security rule generation (cloudflare/security-audit-skill).',
    instructions:
      'Audit codebases for OWASP Top 10 vulnerabilities, insecure secret exposures, missing input validations, and hardened security headers.',
    enabled: true,
    category: 'code',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_marketing_skills',
    name: 'Marketing Skills (Copy, SEO & CRO)',
    trigger: '/marketing',
    description: 'Comprehensive marketing toolkit for high-converting copywriting, SEO keyword optimization, and landing page CRO (coreyhaines31/marketingskills).',
    instructions:
      'Write compelling ad copy, high-CTR email sequences, optimized meta tags, structured schema markup, and conversion rate optimization teardowns.',
    enabled: true,
    category: 'general',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_twenty_crm',
    name: 'Twenty CRM (Open-Source Salesforce)',
    trigger: '/twenty',
    description: 'Modern open-source CRM with extensible data models and AI agent integrations (twentyhq/twenty).',
    instructions:
      'Manage customer relationship data, pipeline stages, contact enrichment, and automated outreach triggers.',
    enabled: true,
    category: 'general',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_obscura',
    name: 'Obscura Privacy & Encryption',
    trigger: '/obscura',
    description: 'End-to-end encryption, secure key storage, and zero-knowledge data privacy tools (h4ckf0r0day/obscura).',
    instructions:
      'Encrypt sensitive payloads, manage secure credentials, and enforce zero-trust data handling practices.',
    enabled: true,
    category: 'code',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_llm_council',
    name: 'LLM Council (Multi-Model Consensus)',
    trigger: '/council',
    description: 'Karpathy-style multi-model consensus council where multiple leading AIs debate and vote on solutions (karpathy/llm-council).',
    instructions:
      'Query multiple AI models in parallel, aggregate their responses, run a peer review council, and synthesize the most robust, thoroughly verified solution.',
    enabled: true,
    category: 'general',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_claude_trading',
    name: 'Claude Trading & Quant Skills',
    trigger: '/trading',
    description: 'Algorithmic trading strategies, backtesting, and financial data analysis pipelines (tradermonty/claude-trading-skills).',
    instructions:
      'Analyze historical market data, calculate technical indicators (RSI, MACD, Bollinger Bands), backtest trading algorithms, and manage risk metrics.',
    enabled: true,
    category: 'code',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_stitch_skills',
    name: 'Stitch Skills (Google Labs)',
    trigger: '/stitch',
    description: 'Google Labs multi-modal stitching and asset composition toolkit (google-labs-code/stitch-skills).',
    instructions:
      'Combine multiple images, audio tracks, and text segments into coherent narrative multimedia compositions.',
    enabled: true,
    category: 'video',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_chrome_devtools',
    name: 'Chrome DevTools MCP & Modern Web',
    trigger: '/devtools',
    description: 'Browser performance profiling, DOM inspection, network debugging, and Google Chrome web guidance (ChromeDevTools/chrome-devtools-mcp).',
    instructions:
      'Inspect runtime performance, analyze memory leaks, debug network requests, and apply Google modern web guidance for lightning-fast web apps.',
    enabled: true,
    category: 'code',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_agent_desktop',
    name: 'Agent Desktop & CLI-Anything',
    trigger: '/agentdesk',
    description: 'Desktop OS automation and CLI wrapper generation for transforming any command-line tool into an AI-driven agent (HKUDS/CLI-Anything, vercel-labs/agent-desktop).',
    instructions:
      'Wrap terminal CLI tools into structured JSON APIs and autonomous desktop agents capable of multi-step system execution.',
    enabled: true,
    category: 'code',
    updatedAt: Date.now(),
  },
  {
    id: 'skill_kinetic_captions',
    name: 'Kinetic Subtitles & SRT',
    trigger: '/subtitles',
    description: 'Word-by-word highlighted captions, bouncing lyric animations, karaoke text glow, and SRT/VTT timecode synchronization.',
    instructions:
      'Synchronize video text using millisecond timecodes. Highlight active words with contrasting accent colors and pop-in scale transforms. Apply high-contrast drop shadows or translucent backdrop pills so text remains legible over dynamic footage.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_audio_soundscapes',
    name: 'Procedural Audio & FX',
    trigger: '/audio-fx',
    description: 'Web Audio API synthesizer: procedural SFX (whooshes, laser pulses, engine hums, cinematic sub-bass drops), and ambient music.',
    instructions:
      'Synthesize cinematic audio using AudioContext. Use OscillatorNode (sine, sawtooth, triangle) routed through BiquadFilterNode with exponential frequency ramps for laser whooshes and bass drops. Mix stereo panning and gain nodes for immersive spatial audio.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_gsap_sequencer',
    name: 'GSAP Multi-Track Sequencer',
    trigger: '/gsap',
    description: 'Multi-track keyframe orchestration, staggered entrance choreographies, scrubbable timelines, and element chaining.',
    instructions:
      'Structure multi-actor sequences with timeline chains. Use labels for scene timing synchronization. Employ stagger effects (stagger: 0.08) for cascading UI reveals and elastic or back.out easing curves for punchy personality.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_tailwind_motion',
    name: 'Tailwind Motion Systems',
    trigger: '/tailwind-motion',
    description: 'Clean Tailwind CSS animations: shimmer skeletons, pulsating glow halos, 3D perspective card tilts, and glassmorphism.',
    instructions:
      'Leverage Tailwind CSS utilities combined with custom keyframes: animate-pulse, backdrop-blur-xl, gradient border glows, transform perspective-1000 rotate-x/rotate-y hover tilts, and cubic-bezier transition curves for modern web apps.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_actor_rigging',
    name: 'Actor Rigging & Physics',
    trigger: '/actor-rig',
    description: 'Procedural skeleton rigging: limb inverse kinematics, bouncy vehicle suspensions, cloth ripples, and organic deformation.',
    instructions:
      'Implement procedural deformation using trigonometric oscillations and spring lattices. For vehicles, add independent suspension springs per wheel responding to terrain slope. For organic creatures/robots, compute secondary joint follow-through with phase delays.',
    enabled: true,
    updatedAt: Date.now(),
  },
  {
    id: 'skill_video_compositor',
    name: 'Video Compositor & MP4',
    trigger: '/video-export',
    description: 'Multi-layer canvas compositing, chroma-key green screen, color LUTs, audio mixing, and client-side MP4/WebM recording.',
    instructions:
      'Composite multi-track video in an offscreen canvas by layering background scenes, 3D viewports, particle overlays, and subtitle text. Stream canvas.captureStream() into MediaRecorder with H.264/WebM VP9 and merged Web Audio destinations for lossless client export.',
    enabled: true,
    updatedAt: Date.now(),
  },
];

export const BUILTIN_LOCAL_TOOLS: CustomLocalTool[] = [
  {
    id: 'builtin_clock',
    name: 'clock_now',
    description: 'Returns the current local date, time, ISO timestamp, and timezone.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_fs_list',
    name: 'fs_list',
    description: 'Lists files and directories at a path inside the local browser filesystem.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory path, e.g. /workspace or /' },
      },
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_fs_read',
    name: 'fs_read',
    description: 'Reads text content of a file in the local browser filesystem.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute file path, e.g. /workspace/README.md' },
      },
      required: ['path'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_fs_write',
    name: 'fs_write',
    description: 'Creates or overwrites a file in the local browser filesystem.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute file path, e.g. /workspace/notes.md' },
        content: { type: 'string', description: 'Text content to write' },
      },
      required: ['path', 'content'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_terminal_run',
    name: 'terminal_run',
    description: 'Runs a command in the local browser terminal and returns the text output.',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Terminal command such as ls -la or tree /' },
      },
      required: ['command'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_js_eval',
    name: 'js_eval',
    description: 'Evaluates JavaScript inside an isolated browser Web Worker sandbox.',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'JavaScript code to execute' },
      },
      required: ['code'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_web_fetch',
    name: 'web_fetch',
    description: 'Fetches a public http/https webpage and extracts readable plain text.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Public http or https URL to fetch' },
      },
      required: ['url'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_web_search',
    name: 'web_search',
    description: 'Searches the live web via DuckDuckGo and returns titles, URLs, and snippets.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query' },
        limit: { type: 'number', description: 'Number of results (1-10, default 6)' },
      },
      required: ['query'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_fs_patch',
    name: 'fs_patch',
    description: 'Edits a file inside the local workspace by replacing an exact snippet of code or text.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute file path, e.g. /workspace/scripts/hello.js' },
        find: { type: 'string', description: 'Exact existing text to replace' },
        replace: { type: 'string', description: 'New replacement text' },
      },
      required: ['path', 'find', 'replace'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_skill_list',
    name: 'skill_list',
    description: 'Lists all OJ AI skills, slash commands, custom tools, and current UI settings.',
    inputSchema: { type: 'object', properties: {} },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_skill_upsert',
    name: 'skill_upsert',
    description: 'Creates or updates one of OJ AI\'s own skills (instructions activated in prompts or via /trigger).',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Skill name' },
        trigger: { type: 'string', description: 'Slash trigger like /review-api' },
        description: { type: 'string', description: 'Short summary of what this skill does' },
        instructions: { type: 'string', description: 'Prompt instructions for this skill' },
        enabled: { type: 'boolean', description: 'Whether skill is active (default true)' },
      },
      required: ['name', 'instructions'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_skill_delete',
    name: 'skill_delete',
    description: 'Deletes a skill by name or trigger.',
    inputSchema: {
      type: 'object',
      properties: {
        name_or_trigger: { type: 'string', description: 'Skill name or /trigger' },
      },
      required: ['name_or_trigger'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_command_upsert',
    name: 'command_upsert',
    description: 'Creates or updates a reusable /slash command template in OJ AI.',
    inputSchema: {
      type: 'object',
      properties: {
        trigger: { type: 'string', description: 'Slash trigger, e.g. /eli5' },
        label: { type: 'string', description: 'Short display label' },
        template: { type: 'string', description: 'Prompt template (supports {{input}}, {{file}}, {{date}})' },
      },
      required: ['trigger', 'template'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_tool_upsert',
    name: 'tool_upsert',
    description: 'Creates or edits a custom sandboxed JavaScript tool that OJ AI can call.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Snake_case tool identifier' },
        description: { type: 'string', description: 'When to call this tool' },
        code: { type: 'string', description: 'JavaScript body with args and console available' },
        parameters_json: { type: 'string', description: 'JSON schema object string for tool parameters' },
      },
      required: ['name', 'description', 'code'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_persona_update',
    name: 'persona_update',
    description: 'Edits the active OJ AI persona system prompt, temperature, or max tokens.',
    inputSchema: {
      type: 'object',
      properties: {
        systemPrompt: { type: 'string', description: 'New system prompt text' },
        temperature: { type: 'number', description: 'Temperature 0-2' },
        maxTokens: { type: 'number', description: 'Max output tokens' },
        name: { type: 'string', description: 'Persona display name' },
      },
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_app_config_update',
    name: 'app_config_update',
    description: 'Updates OJ AI app settings live (theme, accent, font, density, messageStyle, sidebarSide, autoFallback, terminal alias).',
    inputSchema: {
      type: 'object',
      properties: {
        theme: { type: 'string', enum: ['dark', 'light'] },
        accent: { type: 'string', enum: ['indigo', 'teal', 'cobalt', 'amber', 'plum'] },
        font: { type: 'string', enum: ['dm-sans', 'plus-jakarta', 'mono'] },
        density: { type: 'string', enum: ['compact', 'default', 'comfortable'] },
        messageStyle: { type: 'string', enum: ['editorial', 'surface'] },
        sidebarSide: { type: 'string', enum: ['left', 'right'] },
        browserSplitOpen: { type: 'boolean', description: 'Show built-in browser side-by-side with AI workspace' },
        browserSplitPercent: { type: 'number', description: 'Percentage of workspace given to browser (25-75)' },
        browserSplitSide: { type: 'string', enum: ['right', 'left', 'bottom'], description: 'Dock position of split browser' },
        autoFallback: { type: 'boolean' },
        aliasKey: { type: 'string', description: 'Optional terminal alias name' },
        aliasCommand: { type: 'string', description: 'Optional terminal alias command' },
      },
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_browser_google',
    name: 'browser_google',
    description: 'Opens the built-in browser on Google Search for a query and returns top results.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Google search query' },
      },
      required: ['query'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_browser_open',
    name: 'browser_open',
    description: 'Opens a public http/https URL inside OJ AI\'s built-in browser reader view.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Public http or https URL' },
      },
      required: ['url'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_app_open',
    name: 'app_open',
    description: 'Opens a local HTML app from /workspace inside the built-in Browser App Tester so you can inspect and test it.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to local HTML file, e.g. /workspace/preview.html' },
      },
      required: ['path'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_app_inspect',
    name: 'app_inspect',
    description: 'Reads visible text, buttons, inputs, links, console logs, and errors from the app currently open in the App Tester.',
    inputSchema: { type: 'object', properties: {} },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_app_click',
    name: 'app_click',
    description: 'Clicks a button, link, or element inside the app currently open in the App Tester by CSS selector or visible text.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector like #submit or button.primary' },
        text: { type: 'string', description: 'Visible button/link text to match if selector is omitted' },
      },
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_app_type',
    name: 'app_type',
    description: 'Types text into an input or textarea inside the app currently open in the App Tester.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector for the input/textarea' },
        value: { type: 'string', description: 'Text value to type' },
      },
      required: ['selector', 'value'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_app_scroll',
    name: 'app_scroll',
    description: 'Scrolls the App Tester viewport up, down, to top/bottom, or to a CSS selector.',
    inputSchema: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['down', 'up', 'top', 'bottom'], description: 'Scroll direction' },
        selector: { type: 'string', description: 'Optional CSS selector to scroll into view' },
        amount: { type: 'number', description: 'Pixels to scroll for up/down (default 320)' },
      },
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_app_press_key',
    name: 'app_press_key',
    description: 'Sends a keyboard event (e.g. Enter, Escape, Tab, ArrowDown) inside the App Tester viewport.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Key name such as Enter, Escape, Tab, Space, ArrowDown' },
        selector: { type: 'string', description: 'Optional CSS selector to focus first' },
      },
      required: ['key'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_app_assert',
    name: 'app_assert',
    description: 'Asserts that expected text or a CSS selector exists (and optionally checks zero console errors) inside the App Tester.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Expected visible text substring on the page' },
        selector: { type: 'string', description: 'Expected CSS selector to exist' },
        noErrors: { type: 'boolean', description: 'Assert there are zero runtime/console errors (default true)' },
      },
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_self_code_read',
    name: 'self_code_read',
    description:
      'Reads THIS user\'s personal local code fork (customCss, userCode hooks, appTitle, welcomeMessage, accentHex, enabled, snapshot count). Changes only affect this user\'s browser.',
    inputSchema: { type: 'object', properties: {} },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_self_code_update',
    name: 'self_code_update',
    description:
      'Updates THIS user\'s personal local copy of OJ AI (customCss, sandboxed userCode hooks onUserMessage/onAssistantMessage, appTitle, welcomeMessage, accentHex, enabled). Saves an undo snapshot automatically and never changes the shared app or other users.',
    inputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'Short description of the change for version history' },
        customCss: { type: 'string', description: 'Live CSS injected only into this user\'s browser (no @import or scripts)' },
        userCode: {
          type: 'string',
          description:
            'Sandboxed JS defining optional async/sync function onUserMessage(text, ctx) and/or function onAssistantMessage(text, ctx) returning a string',
        },
        appTitle: { type: 'string', description: 'Custom display name for OJ AI in this user\'s browser' },
        welcomeMessage: { type: 'string', description: 'Custom empty-chat greeting heading' },
        accentHex: { type: 'string', description: 'Custom hex accent color like #ff5a5f (empty string to clear)' },
        enabled: { type: 'boolean', description: 'Enable or pause this user\'s local code fork' },
      },
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_self_code_patch',
    name: 'self_code_patch',
    description:
      'Surgically edits an exact snippet inside THIS user\'s personal customCss or userCode without overwriting the rest. Saves an undo snapshot automatically.',
    inputSchema: {
      type: 'object',
      properties: {
        field: { type: 'string', enum: ['customCss', 'userCode'], description: 'Which local code buffer to patch' },
        find: { type: 'string', description: 'Exact existing snippet to replace' },
        replace: { type: 'string', description: 'New replacement snippet' },
        summary: { type: 'string', description: 'Short note describing this patch' },
      },
      required: ['field', 'find', 'replace'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_self_code_reset',
    name: 'self_code_reset',
    description:
      'Undoes the latest local self-edit snapshot ("undo") or resets THIS user\'s local code fork back to default ("default").',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['undo', 'default'], description: 'undo restores the previous snapshot; default clears all local overrides' },
      },
      required: ['mode'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_add_api_key',
    name: 'add_api_key',
    description:
      'Adds and activates a new API key (e.g. Experiential Labs xpl_..., OpenRouter sk-or-..., APInex sk-apx..., FreeAI fai_..., Pollinations, Groq, or OpenAI), verifies it, discovers its models, and automatically adds and selects them for the conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        apiKey: {
          type: 'string',
          description: 'The API key provided by the user',
        },
        provider: {
          type: 'string',
          description:
            'Optional provider (e.g. experiential, openrouter, apinex, freeai, pollinations, groq, openai). Auto-detected if omitted.',
        },
        baseUrl: {
          type: 'string',
          description: 'Optional custom base URL (e.g. https://api.experientiallabs.ai/v1)',
        },
        label: {
          type: 'string',
          description: 'Optional friendly nickname for this key',
        },
      },
      required: ['apiKey'],
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'builtin_list_api_keys',
    name: 'list_api_keys',
    description: 'Lists all currently configured and active API keys and their unlocked models count.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    code: '',
    enabled: true,
    builtIn: true,
  },
];

const now = Date.now();

export const DEFAULT_VFS: VfsMap = {
  '/': { type: 'dir', updatedAt: now },
  '/workspace': { type: 'dir', updatedAt: now },
  '/workspace/notes': { type: 'dir', updatedAt: now },
  '/workspace/scripts': { type: 'dir', updatedAt: now },
  '/workspace/prompts': { type: 'dir', updatedAt: now },
  '/workspace/README.md': {
    type: 'file',
    updatedAt: now,
    content: `# OJ AI Local Workspace

This virtual filesystem persists directly in your browser.
Use the Terminal drawer (Ctrl+\`) or the Files view to inspect, edit, and run files.

Quick commands:
  ls -la
  tree /
  node /workspace/scripts/hello.js
  models
  mcp
  help
`,
  },
  '/workspace/scripts/hello.js': {
    type: 'file',
    updatedAt: now,
    content: `const items = ['openrouter', 'mcp', 'terminal', 'files'];
console.log('Active modules:', items.length);
console.log(items.map((name, i) => \`\${i + 1}. \${name}\`).join('\\n'));
`,
  },
  '/workspace/notes/ideas.md': {
    type: 'file',
    updatedAt: now,
    content: `# Workbench Ideas

- Connect a remote MCP server in Connections -> MCP Servers
- Save reusable slash commands in Customize -> Slash Commands
- Attach files from /workspace directly inside Chat
- Export a full JSON backup anytime with the "export" command
`,
  },
  '/workspace/prompts/debug.md': {
    type: 'file',
    updatedAt: now,
    content: `Find the root cause first, show the minimal fix, and explain how to verify it locally without unnecessary refactoring.
`,
  },
  '/workspace/preview.html': {
    type: 'file',
    updatedAt: now,
    content: `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>OJ AI Test App</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: system-ui, -apple-system, sans-serif;
      background: #0f172a;
      color: #f8fafc;
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
    }
    .card {
      width: 100%;
      max-width: 420px;
      border: 1px solid #334155;
      border-radius: 14px;
      padding: 24px;
      background: #111827;
    }
    h1 { font-size: 19px; margin: 0 0 6px; }
    .sub { font-size: 13px; color: #94a3b8; margin: 0 0 18px; line-height: 1.45; }
    .row { display: flex; gap: 8px; margin-bottom: 12px; }
    input {
      flex: 1;
      padding: 9px 12px;
      border-radius: 8px;
      border: 1px solid #334155;
      background: #0b1120;
      color: #f8fafc;
      font-size: 13px;
    }
    button {
      padding: 9px 14px;
      border-radius: 8px;
      border: 1px solid #475569;
      background: #1e293b;
      color: #f8fafc;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
    }
    button.primary { background: #4f46e5; border-color: #4f46e5; }
    button:hover { opacity: 0.92; }
    ul { list-style: none; padding: 0; margin: 12px 0; display: grid; gap: 6px; }
    li {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 8px 10px;
      border-radius: 8px;
      background: #0b1120;
      border: 1px solid #1e293b;
      font-size: 13px;
    }
    .meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-top: 12px;
      border-top: 1px solid #1e293b;
      font-size: 12px;
      color: #94a3b8;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>OJ AI App Tester Sandbox</h1>
    <p class="sub">Interactive sample app. Ask OJ AI to type a task, click Add, bump the counter, and assert the result.</p>
    <div class="row">
      <input id="task-input" type="text" placeholder="Write a test task..." />
      <button id="add-btn" class="primary" type="button">Add Task</button>
    </div>
    <ul id="task-list"></ul>
    <div class="row">
      <button id="counter-btn" type="button">Clicks: <span id="count">0</span></button>
      <button id="clear-btn" type="button">Clear Tasks</button>
    </div>
    <div class="meta">
      <span id="status-text">Ready</span>
      <span id="task-count">0 tasks</span>
    </div>
  </div>
  <script>
    const input = document.getElementById('task-input');
    const list = document.getElementById('task-list');
    const statusText = document.getElementById('status-text');
    const taskCount = document.getElementById('task-count');
    const countEl = document.getElementById('count');
    let count = 0;

    function syncCount() {
      const n = list.children.length;
      taskCount.textContent = n + (n === 1 ? ' task' : ' tasks');
    }

    function addTask() {
      const val = input.value.trim();
      if (!val) {
        statusText.textContent = 'Enter a task first';
        return;
      }
      const li = document.createElement('li');
      li.textContent = val;
      list.appendChild(li);
      input.value = '';
      statusText.textContent = 'Added: ' + val;
      console.log('Task added:', val);
      syncCount();
    }

    document.getElementById('add-btn').addEventListener('click', addTask);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') addTask(); });
    document.getElementById('counter-btn').addEventListener('click', () => {
      count += 1;
      countEl.textContent = String(count);
      statusText.textContent = 'Counter set to ' + count;
      console.log('Counter clicked:', count);
    });
    document.getElementById('clear-btn').addEventListener('click', () => {
      list.innerHTML = '';
      statusText.textContent = 'Tasks cleared';
      syncCount();
    });
  </script>
</body>
</html>
`,
  },
};

export function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota failures quietly
  }
}

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
