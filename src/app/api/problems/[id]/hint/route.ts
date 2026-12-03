import { NextResponse, type NextRequest } from "next/server";
import { ApiError, handle, requireUser } from "@/lib/api";
import { streamHintAnswer } from "@/lib/ai/hint";
import { HINT_GUARD_QUESTION, HINT_GUIDE_ROLE, hintInstructions } from "@/lib/ai/prompts/hint";
import { sourceBlock } from "@/lib/ai/prompts/system";
import { getModel } from "@/lib/ai/providers";
import { getOwnedProblem } from "@/lib/problems";
import { rateLimits } from "@/lib/rateLimit";
import { loadUser } from "@/lib/users";
import { Problem } from "@/models/Problem";

export const maxDuration = 300;

/** The saved guide, or `null` before one was written. */
export function GET(req: NextRequest, ctx: RouteContext<"/api/problems/[id]/hint">) {
  return handle(req, async () => {
    const session = await requireUser({ onboarded: true });
    const { id } = await ctx.params;
    const problem = await getOwnedProblem(session.userId, id);
    const hint = problem.hint ? { content: problem.hint.content, createdAt: problem.hint.createdAt.toISOString() } : null;
    return NextResponse.json({ hint });
  });
}

/**
 * Writes the guide (replacing any saved one) and streams it. It's saved once it's finished, even if the
 * learner closed the dialog meanwhile, so the tokens aren't wasted.
 */
export function POST(req: NextRequest, ctx: RouteContext<"/api/problems/[id]/hint">) {
  return handle(req, async () => {
    const session = await requireUser({ onboarded: true });
    const { id } = await ctx.params;
    const problem = await getOwnedProblem(session.userId, id);
    const user = await loadUser(session);
    const { model } = getModel(user, "reasoning");
    const limit = await rateLimits.messages().consume(session.userId);
    if (!limit.ok) {
      throw new ApiError(429, "rate_limited", `You've hit the hourly limit. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} min.`);
    }

    const tags = problem.tags.length ? `\n\nTopics the problem is tagged with: ${problem.tags.join(", ")}` : "";
    const prompt = [`<problem>\n${problem.statement}\n</problem>`, sourceBlock(problem.sourceText)].filter(Boolean).join("\n\n");
    return streamHintAnswer({
      model,
      instructions: hintInstructions(problem.language, HINT_GUIDE_ROLE),
      messages: [{ role: "user", content: `${prompt}${tags}\n\nWrite the guide.` }],
      statement: problem.statement,
      language: problem.language,
      question: HINT_GUARD_QUESTION,
      onDone: async (content) => {
        const createdAt = new Date();
        // Only if the statement is unchanged: an edit meanwhile cleared the guide, and this one is about the old text.
        await Problem.updateOne(
          { _id: problem._id, userId: session.userId, statement: problem.statement },
          { $set: { hint: { content, createdAt } } },
        );
        return { createdAt: createdAt.toISOString() };
      },
      onError: () => rateLimits.messages().refund(session.userId),
    });
  });
}
