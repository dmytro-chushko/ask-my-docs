import { randomUUID } from 'node:crypto';

import 'dotenv/config';

import { prisma } from '../src/shared/db/prisma';
import { embedTexts } from '../src/shared/rag/embed';
import { replaceDocumentChunks } from '../src/shared/rag/persist-chunks';

const BASE_URL = process.env.BETTER_AUTH_URL?.trim() || 'http://localhost:3000';

function cookieHeaderFromResponse(response: Response): string {
  const cookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [];

  if (cookies.length > 0) {
    return cookies.map((cookie) => cookie.split(';')[0]).join('; ');
  }

  const single = response.headers.get('set-cookie');

  if (!single) {
    return '';
  }

  return single
    .split(',')
    .map((part) => part.split(';')[0]?.trim() ?? '')
    .filter(Boolean)
    .join('; ');
}

async function signIn(email: string, password: string): Promise<string> {
  const response = await fetch(`${BASE_URL}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: BASE_URL,
    },
    body: JSON.stringify({ email, password }),
  });

  if (!response.ok) {
    throw new Error(`Sign-in failed (HTTP ${response.status}).`);
  }

  const cookie = cookieHeaderFromResponse(response);

  if (!cookie) {
    throw new Error('Sign-in succeeded but no session cookie was returned.');
  }

  return cookie;
}

async function main() {
  const email = process.env.SEED_USER_EMAIL?.trim() ?? '';
  const password = process.env.SEED_USER_PASSWORD?.trim() ?? '';

  if (!email || !password) {
    throw new Error('SEED_USER_EMAIL and SEED_USER_PASSWORD are required.');
  }

  const unauthenticated = await fetch(`${BASE_URL}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: BASE_URL,
    },
    body: JSON.stringify({ question: 'What is the vacation policy?' }),
  });

  if (unauthenticated.status !== 401) {
    console.error('expected 401 without session, got:', unauthenticated.status);
    process.exit(1);
  }

  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    select: { id: true },
  });

  if (!user) {
    throw new Error(`Seed user not found: ${email}`);
  }

  const smokeId = randomUUID();
  const chunkContents = [
    'Full-time employees receive 20 days of holiday per year in the first two years of service.',
    'Holiday requests must be submitted on the company form with three weeks notice.',
  ];
  const embeddings = await embedTexts(chunkContents);

  const document = await prisma.document.create({
    data: {
      userId: user.id,
      title: `Smoke chat ${smokeId}`,
      originalFilename: `smoke-chat-${smokeId}.pdf`,
      storagePath: `assets/${user.id}/smoke-chat-${smokeId}.pdf`,
      contentType: 'application/pdf',
      byteSize: 1,
      status: 'ready',
    },
  });

  const createdMessageIds: string[] = [];

  try {
    await replaceDocumentChunks(
      document.id,
      chunkContents.map((content, chunkIndex) => ({
        chunkIndex,
        content,
        embedding: embeddings[chunkIndex] ?? [],
      })),
    );

    const cookie = await signIn(email, password);

    const missingDoc = await fetch(`${BASE_URL}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        Origin: BASE_URL,
      },
      body: JSON.stringify({
        question: 'What is the vacation policy?',
        documentId: 'missing-document-id',
      }),
    });

    if (missingDoc.status !== 404) {
      console.error(
        'expected 404 for foreign/missing document, got:',
        missingDoc.status,
      );
      process.exit(1);
    }

    const ask = await fetch(`${BASE_URL}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        Origin: BASE_URL,
      },
      body: JSON.stringify({
        question: 'How many holiday days do employees get?',
        documentId: document.id,
      }),
    });

    const payload: unknown = await ask.json();

    if (ask.status !== 200 || payload === null || typeof payload !== 'object') {
      console.error('ask failed:', ask.status, payload);
      process.exit(1);
    }

    const result = payload as {
      answer?: unknown;
      citations?: unknown;
      messageIds?: { user?: unknown; assistant?: unknown };
    };

    const userMessageId =
      typeof result.messageIds?.user === 'string' ? result.messageIds.user : '';
    const assistantMessageId =
      typeof result.messageIds?.assistant === 'string'
        ? result.messageIds.assistant
        : '';

    createdMessageIds.push(userMessageId, assistantMessageId);

    const stored = await prisma.chatMessage.findMany({
      where: { id: { in: [userMessageId, assistantMessageId] } },
      select: {
        id: true,
        role: true,
        documentId: true,
        userId: true,
        citationsJson: true,
      },
    });

    const citations = Array.isArray(result.citations) ? result.citations : [];

    // console.log('documentId:', document.id);
    // console.log('status:', ask.status);
    // console.log('answer:', result.answer);
    // console.log('citationCount:', citations.length);
    // console.log('stored:', stored);

    const ok =
      typeof result.answer === 'string' &&
      result.answer.trim().length > 0 &&
      citations.length >= 1 &&
      userMessageId.length > 0 &&
      assistantMessageId.length > 0 &&
      stored.length === 2 &&
      stored.some(
        (row) =>
          row.role === 'user' &&
          row.userId === user.id &&
          row.documentId === document.id,
      ) &&
      stored.some(
        (row) =>
          row.role === 'assistant' &&
          row.citationsJson !== null &&
          Array.isArray(row.citationsJson),
      );

    // console.log('ok:', ok);

    if (!ok) {
      process.exit(1);
    }
  } finally {
    if (createdMessageIds.length > 0) {
      await prisma.chatMessage.deleteMany({
        where: { id: { in: createdMessageIds.filter(Boolean) } },
      });
    }

    await prisma.document.delete({ where: { id: document.id } }).catch(() => {
      // already gone
    });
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
