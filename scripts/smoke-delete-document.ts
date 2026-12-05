import { createHash, randomUUID } from 'node:crypto';

import 'dotenv/config';

import { deleteDocumentForUser } from '../src/entities/document/model/document-service';
import { prisma } from '../src/shared/db/prisma';
import { replaceDocumentChunks } from '../src/shared/rag/persist-chunks';

function createSmokeEmbedding(dimensions: number, seed: string): number[] {
  const digest = createHash('sha256').update(seed).digest();
  const embedding = new Array<number>(dimensions);

  for (let i = 0; i < dimensions; i += 1) {
    const byte = digest[i % digest.length] ?? 0;
    embedding[i] = (byte / 255) * 2 - 1;
  }

  return embedding;
}

async function countChunks(documentId: string): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT COUNT(*)::bigint AS count
    FROM "document_chunk"
    WHERE "documentId" = ${documentId}
  `;

  return Number(rows[0]?.count ?? 0);
}

async function main() {
  const dimensions = Number(
    process.env.OPENROUTER_EMBEDDING_DIMENSIONS?.trim() ?? '',
  );

  if (!Number.isInteger(dimensions) || dimensions <= 0) {
    throw new Error(
      'OPENROUTER_EMBEDDING_DIMENSIONS must be a positive integer.',
    );
  }

  const owner = await prisma.user.findFirst({
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });

  if (!owner) {
    throw new Error('No users in DB. Sign up first.');
  }

  const smokeId = randomUUID();
  const storagePath = `assets/${owner.id}/smoke-delete-${smokeId}.pdf`;

  const document = await prisma.document.create({
    data: {
      userId: owner.id,
      title: `Smoke delete ${smokeId}`,
      originalFilename: `smoke-delete-${smokeId}.pdf`,
      storagePath,
      contentType: 'application/pdf',
      byteSize: 1,
      status: 'ready',
    },
  });

  // console.log('documentId:', document.id);
  // console.log('storagePath:', document.storagePath);

  await replaceDocumentChunks(document.id, [
    {
      chunkIndex: 0,
      content: 'Smoke delete chunk zero.',
      embedding: createSmokeEmbedding(dimensions, `${document.id}:0`),
    },
    {
      chunkIndex: 1,
      content: 'Smoke delete chunk one.',
      embedding: createSmokeEmbedding(dimensions, `${document.id}:1`),
    },
  ]);

  const chunksBefore = await countChunks(document.id);

  if (chunksBefore !== 2) {
    console.error('expected 2 chunks before delete, got:', chunksBefore);
    process.exit(1);
  }

  // console.log('chunksBefore:', chunksBefore);

  const deleted = await deleteDocumentForUser(owner.id, document.id);

  if (!deleted || deleted.id !== document.id) {
    console.error('deleteDocumentForUser failed:', deleted);
    process.exit(1);
  }

  const documentAfter = await prisma.document.findUnique({
    where: { id: document.id },
    select: { id: true },
  });
  const chunksAfter = await countChunks(document.id);

  // console.log('documentAfter:', documentAfter);
  // console.log('chunksAfter:', chunksAfter);

  const ok = documentAfter === null && chunksAfter === 0;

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
