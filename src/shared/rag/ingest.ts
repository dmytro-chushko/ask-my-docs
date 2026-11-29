import { chunkText } from '@/shared/rag/chunk-text';
import { embedTexts } from '@/shared/rag/embed';
import { parsePdf } from '@/shared/rag/parse-pdf';
import { replaceDocumentChunks } from '@/shared/rag/persist-chunks';
import { downloadDocumentObject } from '@/shared/storage';

/** Max strings per OpenRouter embeddings request (simple batching). */
const EMBED_BATCH_SIZE = 64;

export class IngestError extends Error {
  readonly code = 'INGEST_FAILED' as const;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'IngestError';
  }
}

export type IngestDocumentInput = {
  documentId: string;
  storagePath: string;
};

export type IngestDocumentResult = {
  documentId: string;
  chunkCount: number;
  totalPages: number;
  charCount: number;
};

async function embedContents(contents: string[]): Promise<number[][]> {
  if (contents.length <= EMBED_BATCH_SIZE) {
    return embedTexts(contents);
  }

  const embeddings: number[][] = [];

  for (let offset = 0; offset < contents.length; offset += EMBED_BATCH_SIZE) {
    const batch = contents.slice(offset, offset + EMBED_BATCH_SIZE);
    const batchEmbeddings = await embedTexts(batch);
    embeddings.push(...batchEmbeddings);
  }

  return embeddings;
}

/**
 * Ingest from already-downloaded PDF bytes (parse → chunk → embed → persist).
 * Useful for scripts/tests; production path uses `ingestDocument`.
 */
export async function ingestDocumentFromBytes(
  documentId: string,
  bytes: Uint8Array,
): Promise<IngestDocumentResult> {
  const id = documentId.trim();

  if (!id) {
    throw new IngestError('documentId is required.');
  }

  const parsed = await parsePdf(bytes);
  const chunks = chunkText(parsed.text);

  if (chunks.length === 0) {
    throw new IngestError('No text chunks produced from PDF.');
  }

  const embeddings = await embedContents(chunks.map((chunk) => chunk.content));

  if (embeddings.length !== chunks.length) {
    throw new IngestError(
      `Embedding count mismatch: got ${embeddings.length}, expected ${chunks.length}.`,
    );
  }

  await replaceDocumentChunks(
    id,
    chunks.map((chunk, index) => ({
      chunkIndex: chunk.chunkIndex,
      content: chunk.content,
      embedding: embeddings[index]!,
    })),
  );

  return {
    documentId: id,
    chunkCount: chunks.length,
    totalPages: parsed.totalPages,
    charCount: parsed.text.length,
  };
}

/**
 * One document end-to-end: download → parse → chunk → embed → persist.
 * Ownership/ACL checks belong in the entity/service caller.
 */
export async function ingestDocument(
  input: IngestDocumentInput,
): Promise<IngestDocumentResult> {
  const documentId = input.documentId.trim();
  const storagePath = input.storagePath.trim();

  if (!documentId) {
    throw new IngestError('documentId is required.');
  }

  if (!storagePath) {
    throw new IngestError('storagePath is required.');
  }

  const bytes = await downloadDocumentObject(storagePath);

  return ingestDocumentFromBytes(documentId, bytes);
}
