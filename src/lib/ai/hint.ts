import "server-only";
import { generateText, streamText, type LanguageModel, type ModelMessage } from "ai";
import { ApiError } from "@/lib/api";
import { toFriendlyProviderError } from "@/lib/ai/errors";
import { PipelineError, UsageMeter } from "@/lib/ai/pipeline/llm";
import { revealsSolution } from "@/lib/ai/pipeline/stages";
import { STRICT_HINT_ADDENDUM } from "@/lib/ai/prompts/hint";
import type { HintEvent } from "@/lib/schemas/hint";

const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

/**
 * Streams a hint answer as SSE `HintEvent`s. The finished text goes through the no-solution guardrail
 * (`question` says what was asked, so naming and outlining techniques counts as asked for) and is rewritten
 * if it goes too far. `onDone` gets the final text and may return `createdAt` for the done event;
 * `onError` runs when nothing usable came out.
 */
export function streamHintAnswer(opts: {
  model: LanguageModel;
  instructions: string;
  messages: ModelMessage[];
  statement: string;
  language: string;
  question: string;
  /** Aborts the model calls, e.g. when the learner closes the dialog. */
  signal?: AbortSignal;
  onDone?: (text: string) => Promise<{ createdAt?: string } | void>;
  onError?: () => Promise<void>;
}): Response {
  const encoder = new TextEncoder();
  const signal = AbortSignal.any([AbortSignal.timeout(280_000), ...(opts.signal ? [opts.signal] : [])]);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const send = (e: HintEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {
          open = false;
        }
      };

      void (async () => {
        const meter = new UsageMeter();
        try {
          const result = streamText({
            model: opts.model,
            instructions: opts.instructions,
            messages: opts.messages,
            maxRetries: 1,
            abortSignal: signal,
          });
          let text = "";
          for await (const part of result.stream) {
            if (part.type === "text-delta") {
              text += part.text;
              send({ type: "delta", text: part.text });
            } else if (part.type === "error") {
              throw part.error;
            }
          }
          if (!text.trim()) throw new PipelineError("empty", "The model didn't return an answer. Try again.");

          const learner = { statement: opts.statement, pseudoCode: "", idea: "", language: opts.language };
          const check = await revealsSolution({ model: opts.model, meter, learner, signal }, text, opts.question);
          if (check.reveals) {
            const fixed = await generateText({
              model: opts.model,
              instructions: `${opts.instructions}\n\n${STRICT_HINT_ADDENDUM}`,
              messages: [
                ...opts.messages,
                { role: "assistant", content: text },
                { role: "user", content: "Rewrite your previous answer as instructed." },
              ],
              maxRetries: 1,
              abortSignal: signal,
            });
            if (!fixed.text.trim()) throw new PipelineError("empty", "The model didn't return an answer. Try again.");
            text = fixed.text.trim();
            send({ type: "replace", text });
          }

          text = text.slice(0, 20_000);
          const extra = (await opts.onDone?.(text)) ?? {};
          send({ type: "done", text, ...extra });
        } catch (err) {
          const known = err instanceof ApiError || err instanceof PipelineError;
          if (!known && !signal.aborted) console.error("[hint] answer failed:", err instanceof Error ? err.message : err);
          await opts.onError?.().catch(() => {});
          send({ type: "error", message: (known ? err : toFriendlyProviderError(err)).message });
        } finally {
          open = false;
          try {
            controller.close();
          } catch {}
        }
      })();
    },
  });
  return new Response(stream, { headers: SSE_HEADERS });
}
