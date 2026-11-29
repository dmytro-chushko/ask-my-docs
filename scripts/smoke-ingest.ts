import { readFile } from 'node:fs/promises';

import 'dotenv/config';

import { prisma } from '../src/shared/db/prisma';
import {
  ingestDocument,
  ingestDocumentFromBytes,
} from '../src/shared/rag/ingest';

function readArgValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);

  if (index === -1) {
    return undefined;
  }

  return process.argv[index + 1]?.trim();
}

function readPositionalDocumentId(): string | undefined {
  const consumed = new Set<number>();

  for (const flag of ['--file', '--documentId']) {
    const index = process.argv.indexOf(flag);

    if (index !== -1) {
      consumed.add(index);
      consumed.add(index + 1);
    }
  }

  return process.argv
    .find((arg, index) => index >= 2 && !consumed.has(index) && !!arg.trim())
    ?.trim();
}

async function main() {
  const filePath = readArgValue('--file');
  const documentIdArg =
    readArgValue('--documentId') ?? readPositionalDocumentId();
  const expectedDims = Number(
    process.env.OPENROUTER_EMBEDDING_DIMENSIONS?.trim() ?? '',
  );

  if (!Number.isInteger(expectedDims) || expectedDims <= 0) {
    throw new Error(
      'OPENROUTER_EMBEDDING_DIMENSIONS must be a positive integer.',
    );
  }

  const document = documentIdArg
    ? await prisma.document.findUnique({
        where: { id: documentIdArg },
        select: {
          id: true,
          title: true,
          status: true,
          storagePath: true,
        },
      })
    : await prisma.document.findFirst({
        where: { status: 'uploaded' },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          title: true,
          status: true,
          storagePath: true,
        },
      });

  if (!document) {
    throw new Error(
      documentIdArg
        ? `Document not found: ${documentIdArg}`
        : 'No uploaded document found. Upload a PDF first, or pass a documentId.',
    );
  }

  const result = filePath
    ? await ingestDocumentFromBytes(
        document.id,
        new Uint8Array(await readFile(filePath)),
      )
    : await ingestDocument({
        documentId: document.id,
        storagePath: document.storagePath,
      });

  const rows = await prisma.$queryRaw<
    Array<{ chunkCount: number; dims: number }>
  >`
    SELECT
      COUNT(*)::int AS "chunkCount",
      COALESCE(MIN(vector_dims(embedding)), 0)::int AS dims
    FROM "document_chunk"
    WHERE "documentId" = ${document.id}
  `;

  const summary = rows[0];
  const ok =
    !!summary &&
    summary.chunkCount === result.chunkCount &&
    summary.chunkCount > 0 &&
    summary.dims === expectedDims;

  // console.log('documentId:', document.id);
  // console.log('title:', document.title);
  // console.log('status:', document.status);
  // console.log('mode:', filePath ? `file:${filePath}` : 'storage');
  // console.log('result:', result);
  // console.log('db:', summary);
  // console.log('expectedDims:', expectedDims);
  // console.log('ok:', ok);

  if (!ok) {
    process.exit(1);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
