import type { AiConnection } from './ai-provider';

export type AiProviderPreset = {
  id: string;
  label: string;
  baseUrl: string;
  protocol: AiConnection['protocol'];
  hint: string;
  webCorsLimited?: boolean;
  webNote?: string;
};

export const DEFAULT_AI_URL_PLACEHOLDER = 'https://api.openai.com/v1';

/** Mainstream vision-capable OpenAI-compatible provider presets. No private or third-party relay domains. */
export const AI_PROVIDER_PRESETS: readonly AiProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    protocol: 'responses',
    hint: '官方 Responses 接口 · 支持 GPT-4o / GPT-4.1 / GPT-5 识图',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    protocol: 'chat_completions',
    hint: 'Google Gemini OpenAI 兼容端点 · 支持 Gemini 2.5 Flash 等视觉模型',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    protocol: 'chat_completions',
    hint: '聚合多家视觉模型 · 单 Key 切换主流模型',
  },
  {
    id: 'siliconflow',
    label: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    protocol: 'chat_completions',
    hint: '国内直连 · 支持 Qwen-VL 等视觉模型',
  },
  {
    id: 'zhipu',
    label: '智谱',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    protocol: 'chat_completions',
    hint: '国内直连 · 支持 GLM-4V 视觉模型',
    webCorsLimited: true,
    webNote: '智谱开放平台未返回浏览器跨域头，仅支持 Android / iOS 原生端直连；Web 版请改用 OpenRouter / Gemini / 硅基流动 / 阿里云百炼 / OpenAI，或自行填写支持跨域的代理地址。',
  },
  {
    id: 'dashscope',
    label: '阿里云百炼',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    protocol: 'chat_completions',
    hint: '国内直连 · 支持 Qwen-VL 视觉模型',
  },
] as const;

function cleanUrl(value: string): string {
  return value.trim().replace(/\/+$/, '').toLocaleLowerCase();
}

export function matchAiProviderPreset(baseUrl: string, protocol?: AiConnection['protocol']): AiProviderPreset | null {
  const normalized = cleanUrl(baseUrl);
  if (!normalized) return null;
  const byUrl = AI_PROVIDER_PRESETS.filter((preset) => cleanUrl(preset.baseUrl) === normalized);
  if (!byUrl.length) return null;
  if (protocol) {
    const exact = byUrl.find((preset) => preset.protocol === protocol);
    if (exact) return exact;
  }
  return byUrl[0];
}
