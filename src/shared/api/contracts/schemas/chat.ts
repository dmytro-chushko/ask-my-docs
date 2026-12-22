import { z } from 'zod';

export const chatCitationSchema = z.object({
  documentId: z.string().min(1),
  title: z.string(),
  snippet: z.string(),
  chunkId: z.string().min(1).optional(),
});

export type ChatCitation = z.infer<typeof chatCitationSchema>;

export const chatAskBodySchema = z.object({
  question: z.string().trim().min(1).max(2000),
  documentId: z.string().trim().min(1).optional(),
});

export type ChatAskBody = z.infer<typeof chatAskBodySchema>;

export const chatAskResultSchema = z.object({
  answer: z.string(),
  citations: z.array(chatCitationSchema),
  messageIds: z
    .object({
      user: z.string().min(1),
      assistant: z.string().min(1),
    })
    .optional(),
});

export type ChatAskResult = z.infer<typeof chatAskResultSchema>;

export const chatMessageRoleSchema = z.enum(['user', 'assistant']);

export type ChatMessageRole = z.infer<typeof chatMessageRoleSchema>;

export const chatMessageSchema = z.object({
  id: z.string().min(1),
  role: chatMessageRoleSchema,
  content: z.string(),
  citations: z.array(chatCitationSchema),
  documentId: z.string().min(1).nullable(),
  createdAt: z.coerce.date(),
});

export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const chatMessagesQuerySchema = z.object({
  documentId: z.string().trim().min(1).optional(),
});

export type ChatMessagesQuery = z.infer<typeof chatMessagesQuerySchema>;

export const chatMessagesResultSchema = z.object({
  items: z.array(chatMessageSchema),
});

export type ChatMessagesResult = z.infer<typeof chatMessagesResultSchema>;
