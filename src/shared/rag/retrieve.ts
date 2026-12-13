import { prisma } from '@/shared/db';
import { EmbeddingError, embedText } from '@/shared/rag/embed';
import { formatPgvectorLiteral } from '@/shared/rag/persist-chunks';

const DEFAULT_RETRIEVE_K = 5;
const MAX_RETRIEVE_K = 20;

export class RetrieveError extends Error {
  readonly code = 'RETRIEVE_FAILED' as const;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'RetrieveError';
  }
}

export type RetrieveRelevantChunksInput = {
  userId: string;
  question: string;
  documentId?: string;
  /** Default 5; clamped to 1..20 */
  k?: number;
};

export type RetrievedChunk = {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  content: string;
  distance: number;
};

type RetrievedChunkRow = {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  content: string;
  distance: number;
};

function normalizeK(k: number | undefined): number {
  const value = k ?? DEFAULT_RETRIEVE_K;

  if (!Number.isInteger(value) || value < 1 || value > MAX_RETRIEVE_K) {
    throw new RetrieveError(
      `k must be an integer between 1 and ${MAX_RETRIEVE_K} (got ${k}).`,
    );
  }

  return value;
}

/**
 * Question → top-k document chunks for one user (pgvector cosine distance).
 * Always ACL-filters by userId; optional documentId; ready docs only.
 * Reuses ingest embedding model via embedText. No chat calls.
 */
export async function retrieveRelevantChunks(
  input: RetrieveRelevantChunksInput,
): Promise<RetrievedChunk[]> {
  const userId = input.userId.trim();
  const question = input.question.trim();
  const documentId = input.documentId?.trim() || undefined;
  const k = normalizeK(input.k);

  if (!userId) {
    throw new RetrieveError('userId is required.');
  }

  if (!question) {
    throw new RetrieveError('question is required.');
  }

  let embedding: number[];

  try {
    embedding = await embedText(question);
  } catch (error) {
    if (error instanceof EmbeddingError) {
      throw new RetrieveError(error.message, { cause: error });
    }

    throw new RetrieveError('Failed to embed question for retrieve.', {
      cause: error,
    });
  }

  const vectorLiteral = formatPgvectorLiteral(embedding);

  try {
    const rows = documentId
      ? await prisma.$queryRaw<RetrievedChunkRow[]>`
          SELECT
            c.id AS "chunkId",
            c."documentId" AS "documentId",
            d.title AS "documentTitle",
            c."chunkIndex" AS "chunkIndex",
            c.content AS content,
            (c.embedding <=> ${vectorLiteral}::vector) AS distance
          FROM "document_chunk" c
          INNER JOIN "document" d ON d.id = c."documentId"
          WHERE d."userId" = ${userId}
            AND d.status = 'ready'
            AND c."documentId" = ${documentId}
          ORDER BY c.embedding <=> ${vectorLiteral}::vector ASC
          LIMIT ${k}
        `
      : await prisma.$queryRaw<RetrievedChunkRow[]>`
          SELECT
            c.id AS "chunkId",
            c."documentId" AS "documentId",
            d.title AS "documentTitle",
            c."chunkIndex" AS "chunkIndex",
            c.content AS content,
            (c.embedding <=> ${vectorLiteral}::vector) AS distance
          FROM "document_chunk" c
          INNER JOIN "document" d ON d.id = c."documentId"
          WHERE d."userId" = ${userId}
            AND d.status = 'ready'
          ORDER BY c.embedding <=> ${vectorLiteral}::vector ASC
          LIMIT ${k}
        `;

    return rows.map((row) => ({
      chunkId: row.chunkId,
      documentId: row.documentId,
      documentTitle: row.documentTitle,
      chunkIndex: Number(row.chunkIndex),
      content: row.content,
      distance: Number(row.distance),
    }));
  } catch (error) {
    if (error instanceof RetrieveError) {
      throw error;
    }

    throw new RetrieveError('Failed to retrieve relevant chunks.', {
      cause: error,
    });
  }
}
