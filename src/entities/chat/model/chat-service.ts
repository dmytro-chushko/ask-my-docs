import { Prisma } from '@/generated/prisma/client';
import type {
  ChatAskBody,
  ChatAskResult,
  ChatCitation,
  ChatMessage,
  ChatMessagesQuery,
  ChatMessagesResult,
} from '@/shared/api';
import { chatCitationSchema } from '@/shared/api/contracts/schemas/chat';
import { prisma } from '@/shared/db';
import { generateGroundedAnswer } from '@/shared/rag/generate';

export class ChatAskError extends Error {
  readonly status: 400 | 404;

  constructor(status: 400 | 404, message: string) {
    super(message);
    this.name = 'ChatAskError';
    this.status = status;
  }
}

async function assertReadyOwnedDocument(
  userId: string,
  documentId: string,
): Promise<void> {
  const document = await prisma.document.findFirst({
    where: { id: documentId, userId },
    select: { id: true, status: true },
  });

  if (!document) {
    throw new ChatAskError(404, 'Document not found');
  }

  if (document.status !== 'ready') {
    throw new ChatAskError(400, 'Document is not ready for chat');
  }
}

/**
 * Ask a grounded question for one user and persist user + assistant messages.
 * Optional documentId scopes retrieve; omit for cross-doc Ask.
 */
export async function askChatForUser(
  userId: string,
  body: ChatAskBody,
): Promise<ChatAskResult> {
  const question = body.question.trim();
  const documentId = body.documentId?.trim() || undefined;

  if (documentId) {
    await assertReadyOwnedDocument(userId, documentId);
  }

  const generated = await generateGroundedAnswer({
    userId,
    question,
    documentId,
  });

  const [userMessage, assistantMessage] = await prisma.$transaction([
    prisma.chatMessage.create({
      data: {
        userId,
        documentId: documentId ?? null,
        role: 'user',
        content: question,
        citationsJson: Prisma.DbNull,
      },
    }),
    prisma.chatMessage.create({
      data: {
        userId,
        documentId: documentId ?? null,
        role: 'assistant',
        content: generated.answer,
        citationsJson: generated.citations,
      },
    }),
  ]);

  return {
    answer: generated.answer,
    citations: generated.citations,
    messageIds: {
      user: userMessage.id,
      assistant: assistantMessage.id,
    },
  };
}

function parseCitations(value: Prisma.JsonValue): ChatCitation[] {
  const parsed = chatCitationSchema.array().safeParse(value);

  return parsed.success ? parsed.data : [];
}

function mapChatMessage(row: {
  id: string;
  role: ChatMessage['role'];
  content: string;
  citationsJson: Prisma.JsonValue;
  documentId: string | null;
  createdAt: Date;
}): ChatMessage {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    citations:
      row.role === 'assistant' ? parseCitations(row.citationsJson) : [],
    documentId: row.documentId,
    createdAt: row.createdAt,
  };
}

/**
 * List this user's chat messages oldest-first (chat thread order).
 * Optional documentId limits to one owned document.
 */
export async function listChatMessagesForUser(
  userId: string,
  query: ChatMessagesQuery,
): Promise<ChatMessagesResult> {
  const documentId = query.documentId?.trim() || undefined;

  if (documentId) {
    const document = await prisma.document.findFirst({
      where: { id: documentId, userId },
      select: { id: true },
    });

    if (!document) {
      throw new ChatAskError(404, 'Document not found');
    }
  }

  const rows = await prisma.chatMessage.findMany({
    where: {
      userId,
      ...(documentId ? { documentId } : {}),
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      role: true,
      content: true,
      citationsJson: true,
      documentId: true,
      createdAt: true,
    },
  });

  return { items: rows.map(mapChatMessage) };
}
