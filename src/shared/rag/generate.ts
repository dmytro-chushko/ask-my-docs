import { buildGroundedPrompt } from '@/shared/rag/prompt';
import {
  RetrieveError,
  retrieveRelevantChunks,
  type RetrievedChunk,
} from '@/shared/rag/retrieve';

const OPENROUTER_CHAT_COMPLETIONS_URL =
  'https://openrouter.ai/api/v1/chat/completions';

const CITATION_SNIPPET_MAX_LENGTH = 240;

const NO_CONTEXT_ANSWER =
  'I could not find relevant information in your documents for that question.';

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

export type GroundedCitation = {
  documentId: string;
  title: string;
  snippet: string;
  chunkId: string;
};

export type GenerateGroundedAnswerInput = {
  userId: string;
  question: string;
  documentId?: string;
  k?: number;
};

export type GenerateGroundedAnswerResult = {
  answer: string;
  citations: GroundedCitation[];
  retrieved: RetrievedChunk[];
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

function truncateSnippet(content: string): string {
  const normalized = content.trim().replace(/\s+/g, ' ');

  if (normalized.length <= CITATION_SNIPPET_MAX_LENGTH) {
    return normalized;
  }

  return `${normalized.slice(0, CITATION_SNIPPET_MAX_LENGTH - 1)}…`;
}

function toCitations(chunks: RetrievedChunk[]): GroundedCitation[] {
  return chunks.map((chunk) => ({
    documentId: chunk.documentId,
    title: chunk.documentTitle,
    snippet: truncateSnippet(chunk.content),
    chunkId: chunk.chunkId,
  }));
}

/**
 * Retrieve → grounded prompt → completeChat → citations.
 * No HTTP/session. Zero retrieve hits skip the LLM (explicit no-context answer).
 */
export async function generateGroundedAnswer(
  input: GenerateGroundedAnswerInput,
): Promise<GenerateGroundedAnswerResult> {
  const question = input.question.trim();

  if (!question) {
    throw new ChatCompletionError('question is required.');
  }

  let retrieved: RetrievedChunk[];

  try {
    retrieved = await retrieveRelevantChunks({
      userId: input.userId,
      question,
      documentId: input.documentId,
      k: input.k,
    });
  } catch (error) {
    if (error instanceof RetrieveError) {
      throw new ChatCompletionError(error.message, { cause: error });
    }

    throw new ChatCompletionError('Failed to retrieve context for answer.', {
      cause: error,
    });
  }

  // No hits: do not call the LLM with empty "fake" knowledge.
  if (retrieved.length === 0) {
    return {
      answer: NO_CONTEXT_ANSWER,
      citations: [],
      retrieved,
    };
  }

  const messages = buildGroundedPrompt({ question, chunks: retrieved });
  const answer = await completeChat(messages);

  return {
    answer,
    citations: toCitations(retrieved),
    retrieved,
  };
}
