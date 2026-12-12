const OPENROUTER_CHAT_COMPLETIONS_URL =
  'https://openrouter.ai/api/v1/chat/completions';

export class ChatCompletionError extends Error {
  readonly code = 'CHAT_COMPLETION_FAILED' as const;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ChatCompletionError';
  }
}

export type ChatMessageRole = 'system' | 'user' | 'assistant';

export type ChatCompletionMessage = {
  role: ChatMessageRole;
  content: string;
};

type OpenRouterChatConfig = {
  apiKey: string;
  model: string;
};

type OpenRouterChatChoice = {
  message?: {
    content?: unknown;
    role?: unknown;
  };
};

type OpenRouterChatCompletionsResponse = {
  choices?: OpenRouterChatChoice[];
  error?: { message?: string };
};

function requireOpenRouterChatConfig(): OpenRouterChatConfig {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim() ?? '';
  const model = process.env.OPENROUTER_CHAT_MODEL?.trim() ?? '';

  if (!apiKey) {
    throw new ChatCompletionError('Missing OPENROUTER_API_KEY.');
  }

  if (!model) {
    throw new ChatCompletionError('Missing OPENROUTER_CHAT_MODEL.');
  }

  return { apiKey, model };
}

function assertAssistantContent(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ChatCompletionError(
      'OpenRouter chat completion returned non-string content.',
    );
  }

  const content = value.trim();

  if (!content) {
    throw new ChatCompletionError(
      'OpenRouter chat completion returned empty content.',
    );
  }

  return content;
}

/**
 * Messages → assistant text via OpenRouter chat completions.
 * Server-only; requires OPENROUTER_API_KEY + OPENROUTER_CHAT_MODEL.
 * No Prisma, retrieve, or prompt assembly.
 */
export async function completeChat(
  messages: ChatCompletionMessage[],
): Promise<string> {
  if (messages.length === 0) {
    throw new ChatCompletionError('Cannot complete chat with empty messages.');
  }

  for (const [index, message] of messages.entries()) {
    if (!message.content.trim()) {
      throw new ChatCompletionError(
        `Cannot complete chat with empty content at index ${index}.`,
      );
    }
  }

  const config = requireOpenRouterChatConfig();

  let response: Response;

  try {
    response = await fetch(OPENROUTER_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.model,
        messages: messages.map((message) => ({
          role: message.role,
          content: message.content.trim(),
        })),
      }),
    });
  } catch (error) {
    throw new ChatCompletionError(
      'OpenRouter chat completion request failed.',
      {
        cause: error,
      },
    );
  }

  let payload: OpenRouterChatCompletionsResponse;

  try {
    payload = (await response.json()) as OpenRouterChatCompletionsResponse;
  } catch (error) {
    throw new ChatCompletionError(
      `OpenRouter chat completion returned non-JSON (HTTP ${response.status}).`,
      { cause: error },
    );
  }

  if (!response.ok) {
    const detail = payload.error?.message?.trim();
    throw new ChatCompletionError(
      detail
        ? `OpenRouter chat completion error (HTTP ${response.status}): ${detail}`
        : `OpenRouter chat completion error (HTTP ${response.status}).`,
    );
  }

  const content = payload.choices?.[0]?.message?.content;

  return assertAssistantContent(content);
}
