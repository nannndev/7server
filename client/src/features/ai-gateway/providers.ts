// AI providers that can be connected with an API key.
import type { MessageKey } from '@/shared/i18n';
import type { AiProviderId } from './types';

export interface ProviderMeta {
  id: AiProviderId;
  name: string;
  /** i18n keys */
  tagline: MessageKey;
  badge: MessageKey;
  color: string;
  models: string[];
  defaultUrl: string;
  /** literal key format, or an i18n key (Ollama) */
  keyPlaceholder: string;
  docsUrl: string;
}

export const PROVIDERS_META: ProviderMeta[] = [
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    tagline: 'aiGw.p.anthropic.tagline',
    badge: 'aiGw.p.anthropic.badge',
    color: 'from-amber-500/20 to-orange-500/10 text-amber-500 border-amber-500/30',
    models: [
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
      'claude-opus-4-6',
      'claude-sonnet-4-6',
      'claude-haiku-4-5',
      'claude-3-7-sonnet-20250219',
      'claude-3-5-haiku-20241022'
    ],
    defaultUrl: 'https://api.anthropic.com',
    keyPlaceholder: 'sk-ant-api03-...',
    docsUrl: 'https://console.anthropic.com/settings/keys'
  },
  {
    id: 'openai',
    name: 'OpenAI',
    tagline: 'aiGw.p.openai.tagline',
    badge: 'aiGw.p.openai.badge',
    color: 'from-emerald-500/20 to-teal-500/10 text-emerald-500 border-emerald-500/30',
    models: [
      'gpt-5.5',
      'gpt-5.4',
      'gpt-5.4-mini',
      'gpt-5.2',
      'gpt-5.1',
      'gpt-5',
      'gpt-5-mini',
      'gpt-4.1',
      'gpt-4o',
      'gpt-4o-mini',
      'o3',
      'o3-mini',
      'o3-pro',
      'o4-mini',
      'o1',
      'o1-mini',
      'gpt-4-turbo'
    ],
    defaultUrl: 'https://api.openai.com/v1',
    keyPlaceholder: 'sk-proj-...',
    docsUrl: 'https://platform.openai.com/api-keys'
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    tagline: 'aiGw.p.deepseek.tagline',
    badge: 'aiGw.p.deepseek.badge',
    color: 'from-blue-500/20 to-cyan-500/10 text-blue-500 border-blue-500/30',
    models: [
      'deepseek-v4-pro',
      'deepseek-v4.1-flash',
      'deepseek-v4-flash',
      'deepseek-chat',
      'deepseek-reasoner'
    ],
    defaultUrl: 'https://api.deepseek.com',
    keyPlaceholder: 'sk-...',
    docsUrl: 'https://platform.deepseek.com/api_keys'
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    tagline: 'aiGw.p.openrouter.tagline',
    badge: 'aiGw.p.openrouter.badge',
    color: 'from-[var(--foreground)]/10 to-pink-500/10 text-[var(--foreground)] border-[var(--rim)]',
    models: [
      'openrouter/anthropic/claude-sonnet-4',
      'openrouter/openai/gpt-4o-mini',
      'openrouter/nvidia/llama-nemotron-embed-vl-1b-v2:free',
      'openrouter/black-forest-labs/FLUX.1-schnell',
      'openrouter/google/imagen-3.0-generate-002',
      'openrouter/google/veo-3.1',
      'openrouter/openai/sora-2-pro'
    ],
    defaultUrl: 'https://openrouter.ai/api/v1',
    keyPlaceholder: 'sk-or-v1-...',
    docsUrl: 'https://openrouter.ai/keys'
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    tagline: 'aiGw.p.gemini.tagline',
    badge: 'aiGw.p.gemini.badge',
    color: 'from-red-500/20 to-amber-500/10 text-red-500 border-red-500/30',
    models: [
      'gemini-4-argon',
      'gemini-3.8-flash',
      'gemini-3.7-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-pro-preview',
      'gemini-3-flash-preview',
      'gemini-2.5-pro',
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
      'gemini-2.0-flash',
      'gemini-1.5-pro'
    ],
    defaultUrl: 'https://generativelanguage.googleapis.com',
    keyPlaceholder: 'AIzaSy...',
    docsUrl: 'https://aistudio.google.com/app/apikey'
  },
  {
    id: 'ollama',
    name: 'Ollama (Local LLM)',
    tagline: 'aiGw.p.ollama.tagline',
    badge: 'aiGw.p.ollama.badge',
    color: 'from-zinc-500/20 to-stone-500/10 text-zinc-300 border-zinc-500/30',
    models: [
      'llama3.2',
      'deepseek-r1:8b',
      'mistral',
      'qwen2.5-coder',
      'gpt-oss:120b',
      'kimi-k2.5',
      'glm-5',
      'minimax-m2.5',
      'glm-4.7-flash',
      'qwen3.5',
      'minimax-m3',
      'deepseek-v4.1-flash:cloud'
    ],
    defaultUrl: 'http://localhost:11434',
    keyPlaceholder: 'aiGw.ollamaNoKey',
    docsUrl: 'https://ollama.com'
  },
  // OpenAI-compatible API-key providers; requests use a "<id>/<model>" prefix (server: compatProviders.ts)
  {
    id: 'groq',
    name: 'Groq',
    tagline: 'aiGw.p.groq.tagline',
    badge: 'aiGw.p.groq.badge',
    color: 'from-orange-500/20 to-red-500/10 text-orange-500 border-orange-500/30',
    models: [
      'groq/llama-3.3-70b-versatile',
      'groq/meta-llama/llama-4-maverick-17b-128e-instruct',
      'groq/qwen/qwen3-32b',
      'groq/openai/gpt-oss-120b',
      'groq/whisper-large-v3-turbo'
    ],
    defaultUrl: 'https://api.groq.com/openai/v1',
    keyPlaceholder: 'gsk_...',
    docsUrl: 'https://console.groq.com/keys'
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    tagline: 'aiGw.p.mistral.tagline',
    badge: 'aiGw.p.mistral.badge',
    color: 'from-orange-500/20 to-amber-500/10 text-orange-400 border-orange-500/30',
    models: [
      'mistral/mistral-large-latest',
      'mistral/codestral-latest',
      'mistral/mistral-medium-latest',
      'mistral/mistral-embed'
    ],
    defaultUrl: 'https://api.mistral.ai/v1',
    keyPlaceholder: '...',
    docsUrl: 'https://console.mistral.ai/api-keys'
  },
  {
    id: 'xai',
    name: 'xAI Grok',
    tagline: 'aiGw.p.xai.tagline',
    badge: 'aiGw.p.xai.badge',
    color: 'from-zinc-500/20 to-zinc-500/10 text-[var(--foreground)] border-[var(--rim)]',
    models: [
      'xai/grok-4.7',
      'xai/grok-4.6',
      'xai/grok-4.5',
      'xai/grok-4',
      'xai/grok-4-fast-reasoning',
      'xai/grok-code-fast-1',
      'xai/grok-3',
      'xai/grok-3-mini'
    ],
    defaultUrl: 'https://api.x.ai/v1',
    keyPlaceholder: 'xai-...',
    docsUrl: 'https://console.x.ai'
  },
  {
    id: 'together',
    name: 'Together AI',
    tagline: 'aiGw.p.together.tagline',
    badge: 'aiGw.p.together.badge',
    color: 'from-blue-500/20 to-indigo-500/10 text-blue-400 border-blue-500/30',
    models: [
      'together/meta-llama/Llama-3.3-70B-Instruct-Turbo',
      'together/deepseek-ai/DeepSeek-R1',
      'together/Qwen/Qwen3-235B-A22B',
      'together/meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8'
    ],
    defaultUrl: 'https://api.together.xyz/v1',
    keyPlaceholder: '...',
    docsUrl: 'https://api.together.ai/settings/api-keys'
  },
  {
    id: 'fireworks',
    name: 'Fireworks AI',
    tagline: 'aiGw.p.fireworks.tagline',
    badge: 'aiGw.p.fireworks.badge',
    color: 'from-violet-500/20 to-fuchsia-500/10 text-violet-400 border-violet-500/30',
    models: [
      'fireworks/accounts/fireworks/models/deepseek-v3p1',
      'fireworks/accounts/fireworks/models/llama-v3p3-70b-instruct',
      'fireworks/accounts/fireworks/models/qwen3-235b-a22b',
      'fireworks/nomic-ai/nomic-embed-text-v1.5'
    ],
    defaultUrl: 'https://api.fireworks.ai/inference/v1',
    keyPlaceholder: 'fw_...',
    docsUrl: 'https://fireworks.ai/account/api-keys'
  },
  {
    id: 'cerebras',
    name: 'Cerebras',
    tagline: 'aiGw.p.cerebras.tagline',
    badge: 'aiGw.p.cerebras.badge',
    color: 'from-orange-500/20 to-rose-500/10 text-orange-400 border-orange-500/30',
    models: [
      'cerebras/gpt-oss-120b',
      'cerebras/zai-glm-4.7',
      'cerebras/llama-3.3-70b',
      'cerebras/llama-4-scout-17b-16e-instruct',
      'cerebras/qwen-3-235b-a22b-instruct-2507',
      'cerebras/qwen-3-32b'
    ],
    defaultUrl: 'https://api.cerebras.ai/v1',
    keyPlaceholder: 'csk-...',
    docsUrl: 'https://cloud.cerebras.ai'
  },
  {
    id: 'perplexity',
    name: 'Perplexity',
    tagline: 'aiGw.p.perplexity.tagline',
    badge: 'aiGw.p.perplexity.badge',
    color: 'from-teal-500/20 to-cyan-500/10 text-teal-400 border-teal-500/30',
    models: [
      'perplexity/sonar-pro',
      'perplexity/sonar'
    ],
    defaultUrl: 'https://api.perplexity.ai',
    keyPlaceholder: 'pplx-...',
    docsUrl: 'https://www.perplexity.ai/settings/api'
  },
  {
    id: 'moonshot',
    name: 'Moonshot Kimi',
    tagline: 'aiGw.p.moonshot.tagline',
    badge: 'aiGw.p.moonshot.badge',
    color: 'from-slate-500/20 to-zinc-500/10 text-[var(--foreground)] border-[var(--rim)]',
    models: [
      'moonshot/kimi-k3',
      'moonshot/k3',
      'moonshot/kimi-for-coding',
      'moonshot/kimi-for-coding-highspeed',
      'moonshot/kimi-k2.7-code',
      'moonshot/kimi-k2.6',
      'moonshot/kimi-k2.5',
      'moonshot/kimi-k2.5-thinking',
      'moonshot/kimi-k2-0711-preview',
      'moonshot/kimi-latest'
    ],
    defaultUrl: 'https://api.moonshot.ai/v1',
    keyPlaceholder: 'sk-...',
    docsUrl: 'https://platform.moonshot.ai/console/api-keys'
  },
  {
    id: 'dashscope',
    name: 'Alibaba Qwen (DashScope)',
    tagline: 'aiGw.p.dashscope.tagline',
    badge: 'aiGw.p.dashscope.badge',
    color: 'from-orange-500/20 to-amber-500/10 text-orange-400 border-orange-500/30',
    models: [
      'dashscope/qwen3.5-plus',
      'dashscope/kimi-k2.5',
      'dashscope/glm-5',
      'dashscope/MiniMax-M2.5',
      'dashscope/qwen3-coder-next',
      'dashscope/qwen3-coder-plus',
      'dashscope/glm-4.7',
      'dashscope/qwen-plus'
    ],
    defaultUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    keyPlaceholder: 'sk-...',
    docsUrl: 'https://bailian.console.alibabacloud.com'
  },
  {
    id: 'zai',
    name: 'Z.ai GLM',
    tagline: 'aiGw.p.zai.tagline',
    badge: 'aiGw.p.zai.badge',
    color: 'from-blue-500/20 to-sky-500/10 text-blue-400 border-blue-500/30',
    models: [
      'zai/glm-5.3',
      'zai/glm-5.3-flash',
      'zai/glm-5.2',
      'zai/glm-5.1',
      'zai/glm-5-turbo',
      'zai/glm-5',
      'zai/glm-4.7',
      'zai/glm-4.6v',
      'zai/glm-4.5',
      'zai/glm-4.5-air'
    ],
    defaultUrl: 'https://api.z.ai/api/paas/v4',
    keyPlaceholder: '...',
    docsUrl: 'https://z.ai/manage-apikey/apikey-list'
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    tagline: 'aiGw.p.minimax.tagline',
    badge: 'aiGw.p.minimax.badge',
    color: 'from-rose-500/20 to-pink-500/10 text-rose-400 border-rose-500/30',
    models: [
      'minimax/MiniMax-M3',
      'minimax/MiniMax-M2.7',
      'minimax/MiniMax-M2.5',
      'minimax/MiniMax-M2.1',
      'minimax/MiniMax-M1',
      'minimax/speech-2.8-hd',
      'minimax/speech-2.8-turbo'
    ],
    defaultUrl: 'https://api.minimax.io/v1',
    keyPlaceholder: '...',
    docsUrl: 'https://www.minimax.io/platform'
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    tagline: 'aiGw.p.nvidia.tagline',
    badge: 'aiGw.p.nvidia.badge',
    color: 'from-lime-500/20 to-green-500/10 text-lime-500 border-lime-500/30',
    models: [
      'nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b',
      'nvidia/nvidia/nemotron-3.5-lightning-30b-a3b',
      'nvidia/nvidia/nemotron-3-ultra-550b-a55b',
      'nvidia/deepseek-ai/deepseek-v4.1-flash',
      'nvidia/deepseek-ai/deepseek-v4-pro',
      'nvidia/deepseek-ai/deepseek-v4-flash',
      'nvidia/deepseek-ai/deepseek-r1',
      'nvidia/deepseek-ai/deepseek-v3',
      'nvidia/minimaxai/minimax-m3',
      'nvidia/minimaxai/minimax-m2.7',
      'nvidia/z-ai/glm-5.2',
      'nvidia/moonshotai/kimi-k2.6',
      'nvidia/meta/llama-3.3-70b-instruct',
      'nvidia/meta/llama-3.1-405b-instruct',
      'nvidia/meta/llama-3.1-70b-instruct',
      'nvidia/nvidia/llama-3.1-nemotron-70b-instruct',
      'nvidia/nvidia/llama-3.1-nemotron-51b-instruct',
      'nvidia/mistralai/mistral-large-2-instruct',
      'nvidia/qwen/qwen2.5-72b-instruct',
      'nvidia/qwen/qwen2.5-coder-32b-instruct'
    ],
    defaultUrl: 'https://integrate.api.nvidia.com/v1',
    keyPlaceholder: 'nvapi-...',
    docsUrl: 'https://build.nvidia.com'
  },
  {
    id: 'deepinfra',
    name: 'DeepInfra',
    tagline: 'aiGw.p.deepinfra.tagline',
    badge: 'aiGw.p.deepinfra.badge',
    color: 'from-sky-500/20 to-blue-500/10 text-sky-400 border-sky-500/30',
    models: [
      'deepinfra/meta-llama/Llama-3.3-70B-Instruct',
      'deepinfra/deepseek-ai/DeepSeek-R1',
      'deepinfra/Qwen/Qwen2.5-Coder-32B-Instruct',
      'deepinfra/mistralai/Mistral-Small-24B-Instruct-2501'
    ],
    defaultUrl: 'https://api.deepinfra.com/v1/openai',
    keyPlaceholder: '...',
    docsUrl: 'https://deepinfra.com/dash/api_keys'
  },
  {
    id: 'sambanova',
    name: 'SambaNova',
    tagline: 'aiGw.p.sambanova.tagline',
    badge: 'aiGw.p.sambanova.badge',
    color: 'from-rose-500/20 to-orange-500/10 text-rose-400 border-rose-500/30',
    models: [
      'sambanova/Meta-Llama-3.3-70B-Instruct',
      'sambanova/DeepSeek-R1',
      'sambanova/Qwen2.5-72B-Instruct'
    ],
    defaultUrl: 'https://api.sambanova.ai/v1',
    keyPlaceholder: '...',
    docsUrl: 'https://cloud.sambanova.ai/apis'
  },
  {
    id: 'custom',
    name: 'Custom (OpenAI-compatible)',
    tagline: 'aiGw.p.custom.tagline',
    badge: 'aiGw.p.custom.badge',
    color: 'from-zinc-500/20 to-stone-500/10 text-[var(--muted-foreground)] border-[var(--border)]',
    models: ['custom/<model-name>'],
    defaultUrl: '',
    keyPlaceholder: 'sk-... (optional)',
    docsUrl: 'https://platform.openai.com/docs/api-reference/chat'
  }
];
