import {
  ChatAskError,
  listChatMessagesForUser,
} from '@/entities/chat/model/chat-service';
import { chatMessagesQuerySchema } from '@/shared/api/contracts/schemas/chat';
import { apiErrorResponse } from '@/shared/api/helpers/api-error-response';
import { getSession } from '@/shared/auth/session';

/**
 * GET /api/chat/messages — implements `chatContract.listMessages`.
 * Oldest-first so the chat UI can render the thread in order.
 */
export async function GET(request: Request) {
  try {
    const session = await getSession();

    if (!session) {
      return apiErrorResponse(401, 'Unauthorized');
    }

    const url = new URL(request.url);
    const parsed = chatMessagesQuerySchema.safeParse({
      documentId: url.searchParams.get('documentId') ?? undefined,
    });

    if (!parsed.success) {
      return apiErrorResponse(400, 'Invalid chat messages query');
    }

    const result = await listChatMessagesForUser(session.user.id, parsed.data);

    return Response.json(result, { status: 200 });
  } catch (error: unknown) {
    if (error instanceof ChatAskError) {
      return apiErrorResponse(error.status, error.message);
    }

    console.error('[api/chat/messages] list failed', error);

    return apiErrorResponse(500, 'Internal Server Error');
  }
}
