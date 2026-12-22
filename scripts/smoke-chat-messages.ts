import { randomUUID } from 'node:crypto';

import 'dotenv/config';

import { prisma } from '../src/shared/db/prisma';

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

type ListedMessage = {
  id: string;
  role: string;
  content: string;
  citations: unknown[];
  documentId: string | null;
};

function readListedItems(payload: unknown): ListedMessage[] {
  if (payload === null || typeof payload !== 'object') {
    return [];
  }

  const items = (payload as { items?: unknown }).items;

  if (!Array.isArray(items)) {
    return [];
  }

  return items.filter(
    (item): item is ListedMessage =>
      item !== null &&
      typeof item === 'object' &&
      typeof (item as { id?: unknown }).id === 'string',
  );
}

async function main() {
  const email = process.env.SEED_USER_EMAIL?.trim() ?? '';
  const password = process.env.SEED_USER_PASSWORD?.trim() ?? '';

  if (!email || !password) {
    throw new Error('SEED_USER_EMAIL and SEED_USER_PASSWORD are required.');
  }

  const unauthenticated = await fetch(`${BASE_URL}/api/chat/messages`, {
    method: 'GET',
    headers: { Origin: BASE_URL },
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
  const document = await prisma.document.create({
    data: {
      userId: user.id,
      title: `Smoke chat messages ${smokeId}`,
      originalFilename: `smoke-chat-messages-${smokeId}.pdf`,
      storagePath: `assets/${user.id}/smoke-chat-messages-${smokeId}.pdf`,
      contentType: 'application/pdf',
      byteSize: 1,
      status: 'ready',
    },
  });

  const createdMessageIds: string[] = [];

  try {
    const citations = [
      {
        documentId: document.id,
        title: document.title,
        snippet: 'Employees receive 20 days of holiday.',
        chunkId: 'chunk_smoke_0',
      },
    ];

    const userMessage = await prisma.chatMessage.create({
      data: {
        userId: user.id,
        documentId: document.id,
        role: 'user',
        content: 'How many holiday days do employees get?',
      },
    });
    const assistantMessage = await prisma.chatMessage.create({
      data: {
        userId: user.id,
        documentId: document.id,
        role: 'assistant',
        content: 'Employees receive 20 days of holiday.',
        citationsJson: citations,
      },
    });

    createdMessageIds.push(userMessage.id, assistantMessage.id);

    const cookie = await signIn(email, password);

    const missingDoc = await fetch(
      `${BASE_URL}/api/chat/messages?documentId=missing-document-id`,
      {
        method: 'GET',
        headers: {
          Cookie: cookie,
          Origin: BASE_URL,
        },
      },
    );

    if (missingDoc.status !== 404) {
      console.error(
        'expected 404 for foreign/missing document, got:',
        missingDoc.status,
      );
      process.exit(1);
    }

    const headers = {
      Cookie: cookie,
      Origin: BASE_URL,
    };

    const scopedList = await fetch(
      `${BASE_URL}/api/chat/messages?documentId=${encodeURIComponent(document.id)}`,
      { method: 'GET', headers },
    );
    const scopedPayload: unknown = await scopedList.json();
    const scopedItems = readListedItems(scopedPayload);

    const allList = await fetch(`${BASE_URL}/api/chat/messages`, {
      method: 'GET',
      headers,
    });
    const allPayload: unknown = await allList.json();
    const allItems = readListedItems(allPayload);

    const userItem = scopedItems.find((item) => item.id === userMessage.id);
    const assistantItem = scopedItems.find(
      (item) => item.id === assistantMessage.id,
    );

    const scopedOk =
      scopedList.status === 200 &&
      scopedItems.length === 2 &&
      userItem?.role === 'user' &&
      userItem.documentId === document.id &&
      assistantItem?.role === 'assistant' &&
      Array.isArray(assistantItem.citations) &&
      assistantItem.citations.length >= 1 &&
      scopedItems.findIndex((item) => item.id === userMessage.id) <
        scopedItems.findIndex((item) => item.id === assistantMessage.id);

    const unscopedHasPair =
      allList.status === 200 &&
      allItems.some((item) => item.id === userMessage.id) &&
      allItems.some((item) => item.id === assistantMessage.id);

    if (!scopedOk || !unscopedHasPair) {
      console.error('history list mismatch:', {
        scopedStatus: scopedList.status,
        scopedItems,
        allStatus: allList.status,
        hasUser: allItems.some((item) => item.id === userMessage.id),
        hasAssistant: allItems.some((item) => item.id === assistantMessage.id),
      });
      process.exit(1);
    }
  } finally {
    if (createdMessageIds.length > 0) {
      await prisma.chatMessage.deleteMany({
        where: { id: { in: createdMessageIds } },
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
