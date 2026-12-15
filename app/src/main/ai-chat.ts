import { readFile } from 'node:fs/promises';
import path from 'node:path';

export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  city?: string;
  persona?: string;
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiChatOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  temperature?: number;
  maxTokens?: number;
}

// 从 userData 目录读取 ai-config.json；文件缺失或字段不完整时返回 undefined（回退到本地规则回复）。
export async function loadAiConfig(userDataDir: string): Promise<AiConfig | undefined> {
  try {
    const raw = await readFile(path.join(userDataDir, 'ai-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed.enabled === false) return undefined;
    const baseUrl = typeof parsed.baseUrl === 'string' ? parsed.baseUrl.trim() : '';
    const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
    const model = typeof parsed.model === 'string' ? parsed.model.trim() : '';
    if (!baseUrl || !apiKey || !model) return undefined;
    const city = typeof parsed.city === 'string' && parsed.city.trim() ? parsed.city.trim() : undefined;
    const persona = typeof parsed.persona === 'string' && parsed.persona.trim() ? parsed.persona.trim() : undefined;
    const config: AiConfig = { baseUrl: baseUrl.replace(/\/+$/, ''), apiKey, model };
    if (city) config.city = city;
    if (persona) config.persona = persona;
    return config;
  } catch {
    return undefined;
  }
}

function chatUrl(baseUrl: string): string {
  return /\/chat\/completions\/?$/i.test(baseUrl) ? baseUrl : `${baseUrl}/chat/completions`;
}

// 调用 OpenAI 兼容的 chat/completions 接口（豆包/智谱 GLM/DeepSeek/硅基流动等均兼容）。
export async function chatWithAi(config: AiConfig, messages: AiChatMessage[], options: AiChatOptions = {}): Promise<string> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  if (options.signal?.aborted) controller.abort();
  const timer = setTimeout(abort, options.timeoutMs ?? 30_000);
  try {
    const response = await fetch(chatUrl(config.baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: options.temperature ?? 0.8,
        max_tokens: options.maxTokens ?? 320,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`AI request failed: HTTP ${response.status}`);
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error('AI returned empty reply');
    return content.slice(0, 500);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
}

// 流式 SSE 调用：一边吐字一边推送；检测到动作标记前缀（【）时自动暂缓避免闪烁；遇到非流式 JSON 自动降级。
export async function chatWithAiStream(
  config: AiConfig,
  messages: AiChatMessage[],
  onDelta: (visibleDelta: string) => void,
  options: AiChatOptions = {},
): Promise<string> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  if (options.signal?.aborted) controller.abort();
  const timer = setTimeout(abort, options.timeoutMs ?? 45_000);
  try {
    const response = await fetch(chatUrl(config.baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: options.temperature ?? 0.8,
        max_tokens: options.maxTokens ?? 360,
        stream: true,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`AI request failed: HTTP ${response.status}`);

    const contentType = response.headers.get('content-type') || '';
    if (!response.body || contentType.includes('application/json')) {
      const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const content = data.choices?.[0]?.message?.content?.trim();
      if (!content) throw new Error('AI returned empty reply');
      const markerAt = content.indexOf('【');
      const visible = markerAt >= 0 ? content.slice(0, markerAt).trimEnd() : content;
      if (visible) onDelta(visible);
      return content.slice(0, 800);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let sseBuffer = '';
    let fullText = '';
    let holdingMarker = false;
    let pendingTail = '';

    const emitChunk = (chunk: string) => {
      if (!chunk || holdingMarker) return;
      pendingTail += chunk;
      const markerIdx = pendingTail.indexOf('【');
      if (markerIdx >= 0) {
        const before = pendingTail.slice(0, markerIdx).replace(/\s+$/, '');
        if (before) onDelta(before);
        holdingMarker = true;
        pendingTail = '';
        return;
      }
      if (pendingTail.length > 2) {
        const flush = pendingTail.slice(0, -1);
        pendingTail = pendingTail.slice(-1);
        onDelta(flush);
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });
      const lines = sseBuffer.split(/\r?\n/);
      sseBuffer = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
          };
          const piece = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content ?? '';
          if (piece) {
            fullText += piece;
            emitChunk(piece);
          }
        } catch {
          // Ignore malformed SSE keepalive frames
        }
      }
    }

    if (!holdingMarker && pendingTail) {
      onDelta(pendingTail);
      pendingTail = '';
    }
    const trimmed = fullText.trim();
    if (!trimmed) throw new Error('AI returned empty stream');
    return trimmed.slice(0, 800);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
}
