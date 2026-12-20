import { initContract } from '@ts-rest/core';

import { chatAskBodySchema, chatAskResultSchema } from './schemas/chat';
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
  },
  {
    pathPrefix: '/chat',
  },
);

export type ChatContract = typeof chatContract;
