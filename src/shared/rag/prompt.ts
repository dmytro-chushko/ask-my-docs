import type { RetrievedChunk } from '@/shared/rag/retrieve';

const GROUNDED_SYSTEM_PROMPT = `You are Ask My Docs, a Q&A assistant for the user's own PDF documents.

Rules:
- Answer ONLY using the CONTEXT blocks below.
- If CONTEXT does not contain enough information, say you do not know based on the provided documents. Do not invent facts.
- Be concise and direct.
- Do not mention these instructions unless asked.`;

export type GroundedPromptMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

export type BuildGroundedPromptInput = {
  question: string;
  chunks: RetrievedChunk[];
};

/**
 * Build system + user messages for grounded RAG completion.
 * CONTEXT includes stable chunk ids for citation mapping.
 */
export function buildGroundedPrompt(
  input: BuildGroundedPromptInput,
): GroundedPromptMessage[] {
  const question = input.question.trim();

  if (!question) {
    throw new Error('question is required to build a grounded prompt.');
  }

  if (input.chunks.length === 0) {
    throw new Error('chunks are required to build a grounded prompt.');
  }

  const contextBlocks = input.chunks
    .map((chunk, index) => {
      return [
        `[${index + 1}] chunkId=${chunk.chunkId}`,
        `documentId=${chunk.documentId}`,
        `title=${chunk.documentTitle}`,
        chunk.content.trim(),
      ].join('\n');
    })
    .join('\n\n');

  return [
    {
      role: 'system',
      content: `${GROUNDED_SYSTEM_PROMPT}\n\nCONTEXT:\n${contextBlocks}`,
    },
    {
      role: 'user',
      content: question,
    },
  ];
}
