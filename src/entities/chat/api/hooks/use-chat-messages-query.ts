'use client';

import { useQuery } from '@tanstack/react-query';

import {
  apiClient,
  ApiRequestError,
  getApiErrorMessage,
  type ChatMessagesResult,
} from '@/shared/api';

import { chatMessagesQueryKey } from '../keys/chat-messages-query-key';

type UseChatMessagesQueryOptions = {
  documentId?: string;
  enabled?: boolean;
};

export function useChatMessagesQuery({
  documentId,
  enabled = true,
}: UseChatMessagesQueryOptions = {}) {
  const scopedDocumentId = documentId?.trim() || undefined;

  return useQuery<ChatMessagesResult>({
    queryKey: chatMessagesQueryKey(scopedDocumentId),
    enabled,
    queryFn: async () => {
      const result = await apiClient.chat.listMessages({
        query: scopedDocumentId ? { documentId: scopedDocumentId } : {},
      });

      if (result.status !== 200) {
        throw new ApiRequestError(
          result.status,
          getApiErrorMessage(result.status, result.body),
        );
      }

      return result.body;
    },
  });
}
