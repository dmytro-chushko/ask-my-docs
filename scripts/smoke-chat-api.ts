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

async function postChat(
  body: unknown,
  cookie?: string,
): Promise<{ status: number; payload: unknown }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Origin: BASE_URL,
  };

  if (cookie) {
    headers.Cookie = cookie;
  }

  const response = await fetch(`${BASE_URL}/api/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  let payload: unknown = null;

  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  return { status: response.status, payload };
}

function fail(message: string): never {
  throw new Error(message);
}

async function main() {
  const email = process.env.SEED_USER_EMAIL?.trim() ?? '';
  const password = process.env.SEED_USER_PASSWORD?.trim() ?? '';
  const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim() ?? '';

  if (!email || !password) {
    throw new Error('SEED_USER_EMAIL and SEED_USER_PASSWORD are required.');
  }

  if (!adminEmail) {
    throw new Error(
      'SEED_ADMIN_EMAIL is required for the foreign-document check.',
    );
  }

  const unauthenticated = await postChat({
    question: 'What is the vacation policy?',
  });

  if (unauthenticated.status !== 401) {
    fail(`expected 401 without session, got: ${unauthenticated.status}`);
  }

  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    select: { id: true },
  });

  if (!user) {
    throw new Error(`Seed user not found: ${email}`);
  }

  const otherUser = await prisma.user.findUnique({
    where: { email: adminEmail.toLowerCase() },
    select: { id: true },
  });

  if (!otherUser || otherUser.id === user.id) {
    throw new Error(
      `Need a second seed user (${adminEmail}) to assert foreign documentId → 404.`,
    );
  }

  const cookie = await signIn(email, password);

  const emptyQuestion = await postChat({ question: '   ' }, cookie);

  if (emptyQuestion.status !== 400) {
    fail(`expected 400 for empty question, got: ${emptyQuestion.status}`);
  }

  const smokeId = randomUUID();
  const createdDocumentIds: string[] = [];
  const createdMessageIds: string[] = [];

  try {
    const foreignDocument = await prisma.document.create({
      data: {
        userId: otherUser.id,
        title: `Smoke chat foreign ${smokeId}`,
        originalFilename: `smoke-chat-foreign-${smokeId}.pdf`,
        storagePath: `assets/${otherUser.id}/smoke-chat-foreign-${smokeId}.pdf`,
        contentType: 'application/pdf',
        byteSize: 1,
        status: 'ready',
      },
    });
    createdDocumentIds.push(foreignDocument.id);

    const foreignAsk = await postChat(
      {
        question: 'How many holiday days do employees get?',
        documentId: foreignDocument.id,
      },
      cookie,
    );

    if (foreignAsk.status !== 404) {
      fail(`expected 404 for foreign documentId, got: ${foreignAsk.status}`);
    }

    const processingDocument = await prisma.document.create({
      data: {
        userId: user.id,
        title: `Smoke chat processing ${smokeId}`,
        originalFilename: `smoke-chat-processing-${smokeId}.pdf`,
        storagePath: `assets/${user.id}/smoke-chat-processing-${smokeId}.pdf`,
        contentType: 'application/pdf',
        byteSize: 1,
        status: 'processing',
      },
    });
    createdDocumentIds.push(processingDocument.id);

    const notReadyAsk = await postChat(
      {
        question: 'How many holiday days do employees get?',
        documentId: processingDocument.id,
      },
      cookie,
    );

    if (notReadyAsk.status !== 400) {
      fail(`expected 400 for non-ready document, got: ${notReadyAsk.status}`);
    }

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
    createdDocumentIds.push(document.id);

    await replaceDocumentChunks(
      document.id,
      chunkContents.map((content, chunkIndex) => ({
        chunkIndex,
        content,
        embedding: embeddings[chunkIndex] ?? [],
      })),
    );

    const missingDoc = await postChat(
      {
        question: 'What is the vacation policy?',
        documentId: 'missing-document-id',
      },
      cookie,
    );

    if (missingDoc.status !== 404) {
      fail(`expected 404 for missing document, got: ${missingDoc.status}`);
    }

    const ask = await postChat(
      {
        question: 'How many holiday days do employees get?',
        documentId: document.id,
      },
      cookie,
    );

    if (
      ask.status !== 200 ||
      ask.payload === null ||
      typeof ask.payload !== 'object'
    ) {
      fail(`ask failed: ${ask.status} ${JSON.stringify(ask.payload)}`);
    }

    const result = ask.payload as {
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

    if (!ok) {
      fail('happy-path chat smoke failed: answer, citations, or DB messages');
    }
  } finally {
    if (createdMessageIds.length > 0) {
      await prisma.chatMessage.deleteMany({
        where: { id: { in: createdMessageIds.filter(Boolean) } },
      });
    }

    if (createdDocumentIds.length > 0) {
      await prisma.document.deleteMany({
        where: { id: { in: createdDocumentIds } },
      });
    }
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
