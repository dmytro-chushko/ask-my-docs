import {
  askChatForUser,
  ChatAskError,
} from '@/entities/chat/model/chat-service';
import { chatAskBodySchema } from '@/shared/api/contracts/schemas/chat';
import { apiErrorResponse } from '@/shared/api/helpers/api-error-response';
import { getSession } from '@/shared/auth/session';

/**
 * POST /api/chat — implements `chatContract.ask`.
 */
export async function POST(request: Request) {
  try {
    const session = await getSession();

    if (!session) {
      return apiErrorResponse(401, 'Unauthorized');
    }

    const json: unknown = await request.json();
    const parsed = chatAskBodySchema.safeParse(json);

    if (!parsed.success) {
      return apiErrorResponse(400, 'Invalid chat payload');
    }

    const result = await askChatForUser(session.user.id, parsed.data);

    return Response.json(result, { status: 200 });
  } catch (error: unknown) {
    if (error instanceof ChatAskError) {
      return apiErrorResponse(error.status, error.message);
    }

    console.error('[api/chat] ask failed', error);

    return apiErrorResponse(500, 'Internal Server Error');
  }
}
