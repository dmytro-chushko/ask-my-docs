import {
  mapDocumentToDetail,
  mapDocumentToListItem,
  titleFromFilename,
} from '@/entities/document/model/map-document';
import type {
  DocumentConfirmBody,
  DocumentDetail,
  DocumentListResult,
} from '@/shared/api';
import { prisma } from '@/shared/db';
import { EmbeddingError } from '@/shared/rag/embed';
import { IngestError, ingestDocument } from '@/shared/rag/ingest';
import { PdfParseError } from '@/shared/rag/parse-pdf';
import { PersistChunksError } from '@/shared/rag/persist-chunks';
import {
  assertUploadedDocument,
  AvatarStorageError,
  createDocumentUploadIntent,
  deleteDocumentObject,
  type DocumentContentType,
  verifyAvatarConfirmToken,
} from '@/shared/storage';

const MAX_ERROR_MESSAGE_LENGTH = 240;

function toSafeIngestErrorMessage(error: unknown): string {
  if (error instanceof PdfParseError) {
    return 'Could not read PDF text.';
  }

  if (error instanceof EmbeddingError) {
    return 'Could not create embeddings.';
  }

  if (error instanceof PersistChunksError) {
    return 'Could not save document chunks.';
  }

  if (error instanceof AvatarStorageError) {
    return 'Could not download document.';
  }

  if (error instanceof IngestError) {
    return truncateErrorMessage(error.message);
  }

  return 'Document processing failed.';
}

function truncateErrorMessage(message: string): string {
  const normalized = message.trim().replace(/\s+/g, ' ');

  if (normalized.length <= MAX_ERROR_MESSAGE_LENGTH) {
    return normalized;
  }

  return `${normalized.slice(0, MAX_ERROR_MESSAGE_LENGTH - 1)}…`;
}

export async function listDocumentsForUser(
  userId: string,
): Promise<DocumentListResult> {
  const items = await prisma.document.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
  });

  return { items: items.map(mapDocumentToListItem) };
}

export async function getDocumentForUser(
  userId: string,
  documentId: string,
): Promise<DocumentDetail | null> {
  const document = await prisma.document.findFirst({
    where: { id: documentId, userId },
  });

  if (!document) {
    return null;
  }

  return mapDocumentToDetail(document);
}

export async function createDocumentUploadIntentForUser(
  userId: string,
  input: { contentType: DocumentContentType; contentLength: number },
) {
  return createDocumentUploadIntent(userId, input);
}

export async function confirmDocumentUploadForUser(
  userId: string,
  body: DocumentConfirmBody,
): Promise<DocumentDetail> {
  verifyAvatarConfirmToken(body.confirmToken, userId, body.path);

  const { byteSize } = await assertUploadedDocument(body.path, userId);
  const title = body.title?.trim() || titleFromFilename(body.originalFilename);

  let documentId: string;

  try {
    const document = await prisma.document.create({
      data: {
        userId,
        title,
        originalFilename: body.originalFilename.trim(),
        storagePath: body.path,
        contentType: 'application/pdf',
        byteSize,
        status: 'uploaded',
      },
    });

    documentId = document.id;
  } catch (error: unknown) {
    await deleteDocumentObject(body.path).catch(() => undefined);
    throw error;
  }

  // Sync ingest: confirm response is ready | failed (not uploaded).
  const ingested = await processDocumentIngestForUser(userId, documentId);

  if (!ingested) {
    throw new Error('Document missing after upload confirm.');
  }

  return ingested;
}

/**
 * Run ingest with document status transitions:
 * uploaded|ready|failed → processing → ready | failed.
 * Ownership is enforced here; ingest itself stays ACL-free.
 */
export async function processDocumentIngestForUser(
  userId: string,
  documentId: string,
): Promise<DocumentDetail | null> {
  const document = await prisma.document.findFirst({
    where: { id: documentId, userId },
  });

  if (!document) {
    return null;
  }

  await prisma.document.update({
    where: { id: document.id },
    data: {
      status: 'processing',
      errorMessage: null,
    },
  });

  try {
    await ingestDocument({
      documentId: document.id,
      storagePath: document.storagePath,
    });

    const ready = await prisma.document.update({
      where: { id: document.id },
      data: {
        status: 'ready',
        errorMessage: null,
      },
    });

    return mapDocumentToDetail(ready);
  } catch (error: unknown) {
    const failed = await prisma.document.update({
      where: { id: document.id },
      data: {
        status: 'failed',
        errorMessage: toSafeIngestErrorMessage(error),
      },
    });

    return mapDocumentToDetail(failed);
  }
}

export async function deleteDocumentForUser(
  userId: string,
  documentId: string,
): Promise<{ id: string } | null> {
  const document = await prisma.document.findFirst({
    where: { id: documentId, userId },
  });

  if (!document) {
    return null;
  }

  try {
    await deleteDocumentObject(document.storagePath);
  } catch (error: unknown) {
    if (!(error instanceof AvatarStorageError && error.status === 500)) {
      throw error;
    }

    console.error(
      '[documents] storage delete failed; removing DB row anyway',
      document.storagePath,
    );
  }

  await prisma.document.delete({ where: { id: document.id } });

  return { id: document.id };
}
