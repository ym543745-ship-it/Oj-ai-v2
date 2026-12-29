import {
  Brain,
  Calculator,
  Code2,
  Eye,
  LucideIcon,
  MessageSquare,
  Mic,
  PenLine,
  Search,
  Shuffle,
  Wrench,
  Zap,
} from 'lucide-react';
import { OpenRouterModel } from '../types';

export interface ModelTag {
  label: string;
  icon: LucideIcon;
}

const TAG_DEF: Record<string, ModelTag> = {
  Coding: { label: 'Coding', icon: Code2 },
  Reasoning: { label: 'Reasoning', icon: Brain },
  Vision: { label: 'Vision', icon: Eye },
  Tools: { label: 'Tools', icon: Wrench },
  Fast: { label: 'Fast', icon: Zap },
  Research: { label: 'Research', icon: Search },
  Writing: { label: 'Writing', icon: PenLine },
  Math: { label: 'Math', icon: Calculator },
  Audio: { label: 'Audio', icon: Mic },
  Auto: { label: 'Auto', icon: Shuffle },
  Chat: { label: 'Chat', icon: MessageSquare },
};

export function getModelTags(model?: OpenRouterModel | null, limit = 3): ModelTag[] {
  if (!model) return [TAG_DEF.Chat];

  const hay = `${model.id} ${model.name} ${model.bestFor || ''} ${model.description || ''} ${model.modality || ''}`.toLowerCase();
  const keys: string[] = [];
  const add = (k: string) => {
    if (!keys.includes(k) && TAG_DEF[k]) keys.push(k);
  };

  if (model.id === 'openrouter/free' || hay.includes('auto-picks') || hay.includes('router')) {
    add('Auto');
  }
  if (hay.includes('cod') || hay.includes('refactor') || hay.includes('developer') || hay.includes('typescript')) {
    add('Coding');
  }
  if (hay.includes('math') || hay.includes('proof') || hay.includes('logic')) {
    add('Math');
  }
  if (model.supportsReasoning || hay.includes('reason')) {
    add('Reasoning');
  }
  if (model.supportsVision || hay.includes('vision') || hay.includes('multimodal') || hay.includes('image')) {
    add('Vision');
  }
  if (hay.includes('audio')) {
    add('Audio');
  }
  if (hay.includes('research') || hay.includes('search') || hay.includes('lookup')) {
    add('Research');
  }
  if (hay.includes('fast') || hay.includes('lightning') || hay.includes('flash') || hay.includes('compact') || hay.includes('lightweight') || hay.includes('mini')) {
    add('Fast');
  }
  if (hay.includes('writ') || hay.includes('summar')) {
    add('Writing');
  }
  if (model.supportsTools) {
    add('Tools');
  }
  if (keys.length === 0) {
    add('Chat');
  }

  return keys.slice(0, limit).map((k) => TAG_DEF[k]);
}

export function getShortModelName(model?: OpenRouterModel | null, fallbackId?: string): string {
  if (!model) {
    if (!fallbackId) return 'Select model';
    const part = fallbackId.split('/').pop() || fallbackId;
    return part.replace(/:free$/i, '');
  }
  return model.name.replace(/\s*\(free\)\s*/gi, '').trim();
}
