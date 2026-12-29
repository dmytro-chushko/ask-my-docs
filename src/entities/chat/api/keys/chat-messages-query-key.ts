export const chatMessagesQueryKeyRoot = ['chat', 'messages'] as const;

export function chatMessagesQueryKey(documentId?: string) {
  const scopedId = documentId?.trim();

  if (scopedId) {
    return ['chat', 'messages', scopedId] as const;
  }

  return chatMessagesQueryKeyRoot;
}
