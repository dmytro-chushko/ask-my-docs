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
