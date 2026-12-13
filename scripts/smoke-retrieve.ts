import 'dotenv/config';

import { prisma } from '../src/shared/db/prisma';
import { retrieveRelevantChunks } from '../src/shared/rag/retrieve';

async function main() {
  const documentIdArg = process.argv[2]?.trim();
  const question =
    process.argv[3]?.trim() || 'What is the vacation policy for employees?';

  const document = documentIdArg
    ? await prisma.document.findFirst({
        where: { id: documentIdArg, status: 'ready' },
        select: {
          id: true,
          userId: true,
          title: true,
          status: true,
          _count: { select: { chunks: true } },
        },
      })
    : await prisma.document.findFirst({
        where: { status: 'ready' },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          userId: true,
          title: true,
          status: true,
          _count: { select: { chunks: true } },
        },
      });

  if (!document) {
    throw new Error(
      documentIdArg
        ? `Ready document not found: ${documentIdArg}`
        : 'No ready documents with chunks. Ingest a PDF first.',
    );
  }

  if (document._count.chunks < 1) {
    throw new Error(`Document ${document.id} has no chunks.`);
  }

  // console.log('documentId:', document.id);
  // console.log('title:', document.title);
  // console.log('chunkCount:', document._count.chunks);
  // console.log('question:', question);

  const hits = await retrieveRelevantChunks({
    userId: document.userId,
    documentId: document.id,
    question,
    k: 5,
  });

  // console.log(
  //   'hits:',
  //   hits.map((hit) => ({
  //     chunkIndex: hit.chunkIndex,
  //     distance: hit.distance,
  //     title: hit.documentTitle,
  //     snippet: hit.content.slice(0, 120).replace(/\s+/g, ' '),
  //   })),
  // );

  const ok =
    hits.length > 0 &&
    hits.every(
      (hit) =>
        hit.documentId === document.id &&
        hit.content.trim().length > 0 &&
        Number.isFinite(hit.distance),
    );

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
