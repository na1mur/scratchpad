import type { NextRequest } from "next/server";
import { ApiError, handle, parseJson, requireUser } from "@/lib/api";
import { streamHintAnswer } from "@/lib/ai/hint";
import { HINT_CHAT_ROLE, hintInstructions } from "@/lib/ai/prompts/hint";
import { sourceBlock } from "@/lib/ai/prompts/system";
import { getModel } from "@/lib/ai/providers";
import { getOwnedProblem } from "@/lib/problems";
import { rateLimits } from "@/lib/rateLimit";
import { hintChatSchema } from "@/lib/schemas/hint";
import { loadUser } from "@/lib/users";

export const maxDuration = 300;

/**
 * Answers a follow-up question about the saved guide. Nothing is stored: the browser keeps the conversation
 * and sends it whole. Closing the dialog aborts the request, which stops the model call.
 */
export function POST(req: NextRequest, ctx: RouteContext<"/api/problems/[id]/hint/messages">) {
  return handle(req, async () => {
    const session = await requireUser({ onboarded: true });
    const { id } = await ctx.params;
    const { messages } = await parseJson(req, hintChatSchema);
    const problem = await getOwnedProblem(session.userId, id);
    if (!problem.hint) throw new ApiError(409, "no_hint", "Open the hint first.");
    const user = await loadUser(session);
    const { model } = getModel(user, "reasoning");
    const limit = await rateLimits.messages().consume(session.userId);
    if (!limit.ok) {
      throw new ApiError(429, "rate_limited", `You've hit the hourly limit. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} min.`);
    }

    const context = [
      `<problem>\n${problem.statement}\n</problem>`,
      sourceBlock(problem.sourceText),
      `<hint_guide>\n${problem.hint.content}\n</hint_guide>`,
    ]
      .filter(Boolean)
      .join("\n\n");
    return streamHintAnswer({
      model,
      instructions: `${hintInstructions(problem.language, HINT_CHAT_ROLE)}\n\n${context}`,
      messages,
      statement: problem.statement,
      language: problem.language,
      question: messages.at(-1)!.content,
      signal: req.signal,
      onError: () => rateLimits.messages().refund(session.userId),
    });
  });
}
