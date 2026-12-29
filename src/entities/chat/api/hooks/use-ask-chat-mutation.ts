'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';

import {
  apiClient,
  ApiRequestError,
  getApiErrorMessage,
  type ChatAskBody,
  type ChatAskResult,
} from '@/shared/api';

import { chatMessagesQueryKeyRoot } from '../keys/chat-messages-query-key';

export function useAskChatMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (body: ChatAskBody): Promise<ChatAskResult> => {
      const result = await apiClient.chat.ask({ body });

      if (result.status !== 200) {
        throw new ApiRequestError(
          result.status,
          getApiErrorMessage(result.status, result.body),
        );
      }

      return result.body;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: chatMessagesQueryKeyRoot,
      });
    },
  });
}
