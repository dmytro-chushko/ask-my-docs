import 'dotenv/config';

import { processDocumentIngestForUser } from '../src/entities/document/model/document-service';
import { prisma } from '../src/shared/db/prisma';

async function main() {
  const documentIdArg = process.argv[2]?.trim();

  const document = documentIdArg
    ? await prisma.document.findUnique({
        where: { id: documentIdArg },
        select: {
          id: true,
          userId: true,
          title: true,
          storagePath: true,
          status: true,
        },
      })
    : await prisma.document.findFirst({
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          userId: true,
          title: true,
          storagePath: true,
          status: true,
        },
      });

  if (!document) {
    throw new Error(
      documentIdArg
        ? `Document not found: ${documentIdArg}`
        : 'No documents in DB. Upload a PDF first.',
    );
  }

  // console.log('documentId:', document.id);
  // console.log('title:', document.title);
  // console.log('before:', document.status);

  const happy = await processDocumentIngestForUser(
    document.userId,
    document.id,
  );

  if (!happy || happy.status !== 'ready' || happy.errorMessage !== null) {
    console.error('happy path failed:', happy);
    process.exit(1);
  }

  // console.log('happy:', {
  //   status: happy.status,
  //   errorMessage: happy.errorMessage,
  // });

  const originalPath = document.storagePath;
  const brokenPath = originalPath.replace(/\.pdf$/i, '-missing.pdf');

  await prisma.document.update({
    where: { id: document.id },
    data: { storagePath: brokenPath },
  });

  try {
    const failed = await processDocumentIngestForUser(
      document.userId,
      document.id,
    );

    if (!failed || failed.status !== 'failed' || !failed.errorMessage?.trim()) {
      console.error('forced failure path did not mark failed:', failed);
      process.exit(1);
    }

    // console.log('forcedFailure:', {
    //   status: failed.status,
    //   errorMessage: failed.errorMessage,
    // });
  } finally {
    await prisma.document.update({
      where: { id: document.id },
      data: { storagePath: originalPath },
    });
  }

  const restored = await processDocumentIngestForUser(
    document.userId,
    document.id,
  );

  if (!restored || restored.status !== 'ready') {
    console.error('restore happy path failed:', restored);
    process.exit(1);
  }

  // console.log('restored:', {
  //   status: restored.status,
  //   errorMessage: restored.errorMessage,
  // });
  // console.log('ok: true');
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
