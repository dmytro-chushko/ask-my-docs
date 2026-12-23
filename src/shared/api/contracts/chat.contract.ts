import { initContract } from '@ts-rest/core';

import {
  chatAskBodySchema,
  chatAskResultSchema,
  chatMessagesQuerySchema,
  chatMessagesResultSchema,
} from './schemas/chat';
import {
  badRequestResponse,
  internalServerErrorResponse,
  notFoundResponse,
  unauthorizedResponse,
} from './schemas/error';

const c = initContract();

export const chatContract = c.router(
  {
    ask: {
      method: 'POST',
      path: '/',
      body: chatAskBodySchema,
      responses: {
        200: chatAskResultSchema,
        400: badRequestResponse,
        401: unauthorizedResponse,
        404: notFoundResponse,
        500: internalServerErrorResponse,
      },
      summary: 'Ask a grounded question over the current user documents',
    },

    listMessages: {
      method: 'GET',
      path: '/messages',
      query: chatMessagesQuerySchema,
      responses: {
        200: chatMessagesResultSchema,
        400: badRequestResponse,
        401: unauthorizedResponse,
        404: notFoundResponse,
        500: internalServerErrorResponse,
      },
      summary:
        'List current user chat messages oldest-first; optional documentId filter',
    },
  },
  {
    pathPrefix: '/chat',
  },
);

export type ChatContract = typeof chatContract;
