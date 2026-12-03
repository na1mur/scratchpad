"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { CompassIcon, Loader2Icon, RefreshCwIcon, SendIcon, TriangleAlertIcon } from "lucide-react";
import { cn } from "cn";
import { ChatMarkdown } from "@/components/markdown";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api, apiRaw, toApiError } from "@/lib/fetcher";
import type { HintChatMessage, HintEvent } from "@/lib/schemas/hint";
import { MAX_MESSAGE } from "@/lib/schemas/messages";
import { readSSE } from "@/lib/sse";

type Hint = { content: string; createdAt: string };

const dateFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });

/** Reads a hint stream: `onText` gets the whole text so far. Resolves with the done event, throws on an error one. */
async function readHintStream(res: Response, onText: (text: string) => void) {
  let text = "";
  for await (const e of readSSE<HintEvent>(res)) {
    if (e.type === "delta") onText((text += e.text));
    else if (e.type === "replace") onText((text = e.text));
    else if (e.type === "done") return e;
    else if (e.type === "error") throw new Error(e.message);
  }
  throw new Error("The answer was cut off. Try again.");
}

/**
 * A starting point for the problem: how to think about it, approaches from brute force up, and the techniques
 * worth learning first. Written once and saved on the problem; follow-up questions live only in this page's
 * memory. The button stays mounted while the dialog is closed, so a guide or answer still being written keeps
 * going and is there on reopening.
 */
export function HintButton({ problemId, canGenerate }: { problemId: string; canGenerate: boolean }) {
  const [open, setOpen] = useState(false);
  /** `undefined` until loaded, `null` when none has been written. */
  const [hint, setHint] = useState<Hint | null | undefined>(undefined);
  const [writing, setWriting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chat, setChat] = useState<HintChatMessage[]>([]);
  const [answer, setAnswer] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const loading = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);

  async function write() {
    setError(null);
    setWriting("");
    try {
      const res = await apiRaw(`/api/problems/${problemId}/hint`, { method: "POST" });
      if (!res.ok) throw await toApiError(res);
      const done = await readHintStream(res, setWriting);
      setHint({ content: done.text, createdAt: done.createdAt ?? new Date().toISOString() });
      // Earlier questions were about the old guide.
      setChat([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't write the hint.");
    } finally {
      setWriting(null);
    }
  }

  async function load() {
    if (loading.current) return;
    loading.current = true;
    try {
      const { hint } = await api<{ hint: Hint | null }>(`/api/problems/${problemId}/hint`);
      setHint(hint);
      if (!hint && canGenerate) void write();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load the hint.");
    } finally {
      loading.current = false;
    }
  }

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next && hint === undefined && writing === null) void load();
    // A failed first load is retried on reopening.
    if (next && error && hint === undefined) setError(null);
  }

  async function ask() {
    const content = question.trim();
    if (!content || answer !== null) return;
    if (content.length > MAX_MESSAGE) {
      toast.error(`Keep questions under ${MAX_MESSAGE.toLocaleString()} characters.`);
      return;
    }
    const messages: HintChatMessage[] = [...chat, { role: "user", content }];
    setChat(messages);
    setQuestion("");
    setAnswer("");
    try {
      const res = await apiRaw(`/api/problems/${problemId}/hint/messages`, { method: "POST", body: { messages } });
      if (!res.ok) throw await toApiError(res);
      const done = await readHintStream(res, setAnswer);
      setChat([...messages, { role: "assistant", content: done.text }]);
    } catch (err) {
      setChat(chat);
      setQuestion(content);
      toast.error(err instanceof Error ? err.message : "Couldn't send your question.");
    } finally {
      setAnswer(null);
    }
  }

  useEffect(() => {
    if (chat.length || answer) bottom.current?.scrollIntoView({ block: "nearest" });
  }, [chat.length, answer]);

  const shown = writing ?? hint?.content ?? null;

  return (
    <>
      <Button
        variant="outline"
        className="border-brand/50 bg-brand-soft text-brand-strong shadow-sm hover:bg-brand-soft/70 hover:text-brand-strong dark:border-brand/40 dark:bg-brand-soft"
        onClick={() => onOpenChange(true)}
        title="How to think about this problem, ways to approach it, and the techniques worth learning first"
      >
        <CompassIcon /> Hint
      </Button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="flex max-h-[min(90dvh,56rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
          <DialogHeader className="border-b px-4 py-3 pr-12">
            <DialogTitle className="flex items-center gap-2">
              <CompassIcon className="size-4 text-brand-strong" aria-hidden /> Where to start
            </DialogTitle>
            <DialogDescription className="text-xs">
              Ways to think about the problem and the techniques that fit. No code: the solving is still yours.
            </DialogDescription>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4" aria-busy={writing !== null}>
            {error && (
              <Alert variant="destructive">
                <TriangleAlertIcon />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {shown ? (
              <ChatMarkdown className="prose-h2:border-t prose-h2:pt-3 [&>h2:first-child]:border-0 [&>h2:first-child]:pt-0">
                {shown}
              </ChatMarkdown>
            ) : writing !== null || (hint === undefined && !error) ? (
              <div className="flex flex-col gap-3" role="status" aria-label="Writing the hint">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-5/6" />
                <Skeleton className="mt-2 h-4 w-32" />
                <Skeleton className="h-4 w-full" />
              </div>
            ) : hint === null && !canGenerate ? (
              <p className="text-sm text-muted-foreground">
                A hint is written by your AI model.{" "}
                <Link href="/settings" className="underline underline-offset-2 hover:text-foreground">
                  Set up or activate an API key
                </Link>{" "}
                to get one.
              </p>
            ) : null}

            {hint && writing === null && (
              <section aria-label="Follow-up questions" className="flex flex-col gap-3 border-t pt-4">
                <h3 className="text-sm font-medium">Ask about it</h3>
                {chat.length === 0 && answer === null && (
                  <p className="text-sm text-muted-foreground">
                    e.g. &ldquo;What is a sliding window?&rdquo; or &ldquo;Why is the brute force too slow here?&rdquo;
                    These questions aren&apos;t saved.
                  </p>
                )}
                {chat.map((m, i) => (
                  <Bubble key={i} role={m.role}>
                    <ChatMarkdown>{m.content}</ChatMarkdown>
                  </Bubble>
                ))}
                {answer !== null && (
                  <Bubble role="assistant">
                    {answer ? (
                      <ChatMarkdown>{answer}</ChatMarkdown>
                    ) : (
                      <span role="status" className="flex items-center gap-1.5 text-muted-foreground">
                        <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> Thinking…
                      </span>
                    )}
                  </Bubble>
                )}
                <div ref={bottom} />
              </section>
            )}
          </div>

          <footer className="flex flex-col gap-2 border-t bg-muted/30 px-4 py-3">
            {hint && writing === null && (
              <form
                className="flex items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void ask();
                }}
              >
                <Textarea
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void ask();
                    }
                  }}
                  rows={2}
                  maxLength={MAX_MESSAGE}
                  placeholder={canGenerate ? "Ask a follow-up question…" : "Activate an API key to ask questions"}
                  aria-label="Your question"
                  disabled={answer !== null || !canGenerate}
                  className="min-h-0 flex-1 resize-none bg-background"
                />
                <Button
                  type="submit"
                  variant="brand"
                  size="icon"
                  aria-label="Send"
                  disabled={answer !== null || !canGenerate || !question.trim()}
                >
                  {answer !== null ? <Loader2Icon className="animate-spin" /> : <SendIcon />}
                </Button>
              </form>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {writing !== null
                  ? "Writing… you can close this; it keeps going and is saved when it's done."
                  : hint
                    ? `Saved ${dateFormat.format(new Date(hint.createdAt))}`
                    : ""}
              </span>
              {(hint || error) && writing === null && canGenerate && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void (hint === undefined ? load() : write())}
                  disabled={answer !== null}
                  title={hint ? "Replace this hint with a freshly written one" : undefined}
                >
                  <RefreshCwIcon /> {hint ? "Write a new one" : "Try again"}
                </Button>
              )}
            </div>
          </footer>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Bubble({ role, children }: { role: "user" | "assistant"; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "max-w-[85%] min-w-0 rounded-lg border px-3 py-2 text-sm",
        role === "user" ? "self-end bg-tile" : "self-start bg-sheet",
      )}
    >
      {children}
    </div>
  );
}
