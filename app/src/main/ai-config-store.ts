import { safeStorage } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { AiProviderId } from '../shared/contracts';
import type { AiConfig } from './ai-chat';
import { atomicWriteJson } from './persistence';

interface StoredAiConfig {
  enabled?: boolean;
  provider?: AiProviderId;
  baseUrl?: string;
  model?: string;
  city?: string;
  persona?: string;
  apiKey?: string;
  encryptedApiKey?: string;
}

export interface PublicAiConfiguration {
  baseUrl: string;
  model: string;
  city: string;
  configured: boolean;
  provider: AiProviderId;
  persona: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  encryptionAvailable: boolean;
}

export interface ConfigureAiInput {
  baseUrl: string;
  model: string;
  apiKey?: string;
  city?: string;
  provider?: AiProviderId;
  persona?: string;
}

const KNOWN_PROVIDERS = new Set<AiProviderId>(['zhipu', 'deepseek', 'volcengine', 'siliconflow', 'openai', 'custom']);

function configPath(userDataDir: string): string {
  return path.join(userDataDir, 'ai-config.json');
}

export function validateAiUrl(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('请检查 AI 地址、模型和密钥。');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new Error('AI 地址请使用 HTTPS，或本机服务地址。');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('AI 地址不能包含密码或查询参数。');
  }
  return rawUrl.trim().replace(/\/+$/, '');
}

function decryptKey(stored: StoredAiConfig): string {
  if (typeof stored.encryptedApiKey === 'string' && stored.encryptedApiKey.length > 0) {
    try {
      if (safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(Buffer.from(stored.encryptedApiKey, 'base64')).trim();
      }
    } catch {
      // Fallback to plaintext if present
    }
  }
  if (typeof stored.apiKey === 'string') return stored.apiKey.trim();
  return '';
}

function maskKey(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return `${key.slice(0, 2)}****`;
  return `${key.slice(0, 4)}****${key.slice(-4)}`;
}

async function readRaw(userDataDir: string): Promise<StoredAiConfig> {
  try {
    const raw = await readFile(configPath(userDataDir), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as StoredAiConfig;
  } catch {
    return {};
  }
}

export async function loadRuntimeAiConfig(userDataDir: string): Promise<AiConfig | undefined> {
  const stored = await readRaw(userDataDir);
  if (stored.enabled === false) return undefined;
  const baseUrl = typeof stored.baseUrl === 'string' ? stored.baseUrl.trim().replace(/\/+$/, '') : '';
  const model = typeof stored.model === 'string' ? stored.model.trim() : '';
  const apiKey = decryptKey(stored);
  if (!baseUrl || !apiKey || !model) return undefined;
  try {
    validateAiUrl(baseUrl);
  } catch {
    return undefined;
  }
  const config: AiConfig = { baseUrl, apiKey, model };
  if (typeof stored.city === 'string' && stored.city.trim()) config.city = stored.city.trim();
  if (typeof stored.persona === 'string' && stored.persona.trim()) config.persona = stored.persona.trim().slice(0, 240);
  return config;
}

export async function getPublicAiConfiguration(userDataDir: string, liveConfig: AiConfig | undefined): Promise<PublicAiConfiguration> {
  const stored = await readRaw(userDataDir);
  const key = liveConfig?.apiKey || decryptKey(stored);
  const provider: AiProviderId = stored.provider && KNOWN_PROVIDERS.has(stored.provider) ? stored.provider : 'zhipu';
  return {
    baseUrl: liveConfig?.baseUrl ?? (typeof stored.baseUrl === 'string' && stored.baseUrl.trim() ? stored.baseUrl.trim() : 'https://open.bigmodel.cn/api/paas/v4'),
    model: liveConfig?.model ?? (typeof stored.model === 'string' && stored.model.trim() ? stored.model.trim() : 'glm-4-flash'),
    city: liveConfig?.city ?? (typeof stored.city === 'string' && stored.city.trim() ? stored.city.trim() : '北京'),
    configured: Boolean(liveConfig),
    provider,
    persona: liveConfig?.persona ?? (typeof stored.persona === 'string' ? stored.persona.trim() : ''),
    hasApiKey: Boolean(key),
    apiKeyMasked: maskKey(key),
    encryptionAvailable: safeStorage.isEncryptionAvailable(),
  };
}

export async function saveAiConfiguration(
  userDataDir: string,
  data: ConfigureAiInput,
  liveConfig: AiConfig | undefined,
): Promise<AiConfig> {
  if (
    !data
    || typeof data.baseUrl !== 'string'
    || typeof data.model !== 'string'
    || !data.model.trim()
    || data.model.length > 150
    || (data.apiKey !== undefined && (typeof data.apiKey !== 'string' || data.apiKey.length > 2000))
    || (data.city !== undefined && (typeof data.city !== 'string' || data.city.length > 50))
    || (data.persona !== undefined && (typeof data.persona !== 'string' || data.persona.length > 240))
  ) {
    throw new Error('请检查 AI 地址、模型和密钥。');
  }

  const baseUrl = validateAiUrl(data.baseUrl);
  const existing = await readRaw(userDataDir);
  const key = data.apiKey?.trim() || liveConfig?.apiKey || decryptKey(existing);
  if (!key) throw new Error('请输入 API Key。');

  const provider: AiProviderId = data.provider && KNOWN_PROVIDERS.has(data.provider)
    ? data.provider
    : (existing.provider && KNOWN_PROVIDERS.has(existing.provider) ? existing.provider : 'zhipu');
  const model = data.model.trim();
  const city = data.city?.trim() || '北京';
  const persona = data.persona !== undefined ? data.persona.trim().slice(0, 240) : (existing.persona?.trim() || '');

  const stored: StoredAiConfig = {
    enabled: true,
    provider,
    baseUrl,
    model,
    city,
    ...(persona ? { persona } : {}),
  };

  if (safeStorage.isEncryptionAvailable()) {
    stored.encryptedApiKey = safeStorage.encryptString(key).toString('base64');
  } else {
    stored.apiKey = key;
  }

  await atomicWriteJson(configPath(userDataDir), stored);
  return {
    baseUrl,
    apiKey: key,
    model,
    city,
    ...(persona ? { persona } : {}),
  };
}
