import { z } from "zod";
import { MAX_MESSAGE } from "./messages";

/** The most follow-up messages sent back with a question; older ones are dropped. */
export const MAX_HINT_HISTORY = 12;

/** Follow-up questions about the hint guide. The conversation lives in the browser only, so it's sent whole. */
export const hintChatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(20_000),
      }),
    )
    .min(1)
    .refine((m) => m.at(-1)?.role === "user", "The last message must be a question")
    .refine((m) => (m.at(-1)?.content.length ?? 0) <= MAX_MESSAGE, `Keep questions under ${MAX_MESSAGE.toLocaleString()} characters`)
    // Some providers refuse a conversation that opens with the assistant, so a cut never starts on an answer.
    .transform((m) => {
      const kept = m.slice(-MAX_HINT_HISTORY);
      return kept[0].role === "assistant" ? kept.slice(1) : kept;
    }),
});

export type HintChatMessage = { role: "user" | "assistant"; content: string };

export type HintEvent =
  | { type: "delta"; text: string }
  /** The guardrail rewrote the answer; this replaces everything streamed so far. */
  | { type: "replace"; text: string }
  | { type: "done"; text: string; createdAt?: string }
  | { type: "error"; message: string };
