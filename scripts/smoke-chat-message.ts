import 'dotenv/config';

import { Prisma } from '../src/generated/prisma/client';
import { prisma } from '../src/shared/db/prisma';

async function main() {
  const document = await prisma.document.findFirst({
    where: { status: 'ready' },
    orderBy: { createdAt: 'desc' },
    select: { id: true, title: true, userId: true },
  });

  const user =
    document != null
      ? { id: document.userId }
      : await prisma.user.findFirst({
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        });

  if (!user) {
    throw new Error('No users in DB. Sign up first.');
  }

  const sampleCitations = [
    {
      documentId: document?.id ?? 'doc_smoke',
      title: document?.title ?? 'Smoke Doc',
      snippet: 'Sample citation snippet for ChatMessage smoke.',
      chunkId: 'chunk_smoke_0',
    },
  ];

  const userMessage = await prisma.chatMessage.create({
    data: {
      userId: user.id,
      documentId: document?.id ?? null,
      role: 'user',
      content: 'Smoke: what is the vacation policy?',
      citationsJson: Prisma.DbNull,
    },
  });

  const assistantMessage = await prisma.chatMessage.create({
    data: {
      userId: user.id,
      documentId: document?.id ?? null,
      role: 'assistant',
      content:
        'Smoke answer: employees receive holiday entitlement per the handbook.',
      citationsJson: sampleCitations,
    },
  });

  const crossDocMessage = await prisma.chatMessage.create({
    data: {
      userId: user.id,
      documentId: null,
      role: 'user',
      content: 'Smoke cross-doc question without documentId.',
      citationsJson: Prisma.DbNull,
    },
  });

  const loaded = await prisma.chatMessage.findMany({
    where: {
      id: {
        in: [userMessage.id, assistantMessage.id, crossDocMessage.id],
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  // console.log(
  //   'rows:',
  //   loaded.map((row) => ({
  //     id: row.id,
  //     role: row.role,
  //     documentId: row.documentId,
  //     hasCitations: row.citationsJson !== null,
  //   })),
  // );

  const ok =
    loaded.length === 3 &&
    loaded.some((row) => row.role === 'user' && row.citationsJson === null) &&
    loaded.some(
      (row) =>
        row.role === 'assistant' &&
        row.citationsJson !== null &&
        Array.isArray(row.citationsJson) &&
        (document ? row.documentId === document.id : true),
    ) &&
    loaded.some((row) => row.role === 'user' && row.documentId === null) &&
    (document
      ? loaded.some(
          (row) => row.role === 'user' && row.documentId === document.id,
        )
      : true);

  // console.log('ok:', ok);

  await prisma.chatMessage.deleteMany({
    where: {
      id: {
        in: [userMessage.id, assistantMessage.id, crossDocMessage.id],
      },
    },
  });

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
