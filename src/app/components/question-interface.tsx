"use client";

import { useRef, useState, type FormEvent } from "react";

const suggestedQuestions = [
  {
    number: "01",
    topic: "Spiritual growth",
    question: "How can I grow spiritually in everyday life?",
  },
  {
    number: "02",
    topic: "Purpose",
    question: "How do I discover and live out my purpose?",
  },
  {
    number: "03",
    topic: "Faith",
    question: "What does it mean to keep faith in difficult seasons?",
  },
  {
    number: "04",
    topic: "Stewardship",
    question: "How should I approach stewardship with wisdom?",
  },
];

type AssistantResponse = {
  status: "answered" | "abstained";
  answer: string;
  citations: Array<{
    number: number;
    title: string;
    preacher: string;
    date: string;
    passage: string;
  }>;
};

const REQUEST_TIMEOUT_MS = 40_000;

function isAssistantResponse(value: unknown): value is AssistantResponse {
  if (!value || typeof value !== "object") return false;
  const response = value as Partial<AssistantResponse>;
  return (
    (response.status === "answered" || response.status === "abstained") &&
    typeof response.answer === "string" &&
    Array.isArray(response.citations) &&
    response.citations.every(
      (citation) =>
        citation &&
        typeof citation.number === "number" &&
        typeof citation.title === "string" &&
        typeof citation.preacher === "string" &&
        typeof citation.date === "string" &&
        typeof citation.passage === "string",
    )
  );
}

export default function QuestionInterface() {
  const [question, setQuestion] = useState("");
  const [submittedQuestion, setSubmittedQuestion] = useState("");
  const [validationError, setValidationError] = useState(false);
  const [assistantResponse, setAssistantResponse] =
    useState<AssistantResponse | null>(null);
  const [requestError, setRequestError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmedQuestion = question.trim();
    if (!trimmedQuestion) {
      setValidationError(true);
      return;
    }
    if (isSubmitting) return;

    setSubmittedQuestion(trimmedQuestion);
    setValidationError(false);
    setRequestError("");
    setAssistantResponse(null);
    setIsSubmitting(true);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT_MS,
    );
    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: trimmedQuestion }),
        signal: controller.signal,
      });
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new Error("The assistant returned an invalid response.");
      }
      if (!response.ok) {
        const errorMessage =
          body &&
          typeof body === "object" &&
          "error" in body &&
          typeof body.error === "string"
            ? body.error
            : "The assistant is temporarily unavailable.";
        throw new Error(
          errorMessage,
        );
      }
      if (!isAssistantResponse(body)) {
        throw new Error("The assistant returned an invalid response.");
      }
      setAssistantResponse(body);
      setQuestion("");
    } catch (error) {
      setRequestError(
        controller.signal.aborted
          ? "The request took too long. Please try again."
          : error instanceof Error &&
              error.message !== "Failed to fetch" &&
              error.message !== "Load failed"
            ? error.message
            : "We couldn’t reach the assistant. Check your connection and try again.",
      );
    } finally {
      window.clearTimeout(timeoutId);
      setIsSubmitting(false);
    }
  }

  function chooseQuestion(suggestion: string) {
    setQuestion(suggestion);
    setValidationError(false);
    setRequestError("");
    inputRef.current?.focus();
  }

  return (
    <section
      aria-label="Ask about the pastor's teachings"
      className="grid gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(300px,0.8fr)] lg:gap-6"
    >
      <div className="flex min-h-[570px] flex-col overflow-hidden rounded-3xl border border-foreground/10 bg-white/75 shadow-[0_16px_50px_-36px_rgba(47,45,38,0.32)]">
        <div className="flex items-center justify-between border-b border-foreground/10 px-5 py-4 sm:px-7">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-full bg-gold/15 text-gold-deep">
              <svg
                aria-hidden="true"
                className="size-5"
                fill="none"
                viewBox="0 0 24 24"
              >
                <path
                  d="M12 3.75v2.5m0 11.5v2.5m8.25-8.25h-2.5m-11.5 0h-2.5m14.09-5.84-1.77 1.77m-8.14 8.14-1.77 1.77m11.68 0-1.77-1.77m-8.14-8.14L5.66 5.88M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="1.5"
                />
              </svg>
            </span>
            <div>
              <h2 className="text-sm font-semibold">Teaching assistant</h2>
              <p className="mt-0.5 text-xs text-muted">A preview of what&apos;s to come</p>
            </div>
          </div>
          <span className="flex items-center gap-2 rounded-full bg-ivory-deep px-3 py-1.5 text-[11px] font-medium text-muted">
            <span className="size-1.5 rounded-full bg-gold" />
            Source-grounded answers
          </span>
        </div>

        <div
          aria-busy={isSubmitting}
          aria-live="polite"
          className="flex flex-1 flex-col justify-center gap-5 p-5 sm:p-8"
        >
          {submittedQuestion ? (
            <>
              <div className="self-end">
                <p className="mb-1.5 text-right text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
                  Your question
                </p>
                <p className="max-w-[34rem] rounded-2xl rounded-br-md bg-foreground px-4 py-3 text-sm leading-6 text-white">
                  {submittedQuestion}
                </p>
              </div>
              <div
                className="max-w-[36rem] rounded-2xl rounded-bl-md border border-gold/25 bg-gold/10 p-4 sm:p-5"
                role="status"
              >
                {isSubmitting ? (
                  <>
                    <p className="text-sm font-semibold">Looking through the approved teachings…</p>
                    <p className="mt-1.5 text-sm leading-6 text-muted">
                      This can take a few moments.
                    </p>
                  </>
                ) : requestError ? (
                  <>
                    <p className="text-sm font-semibold">The assistant could not respond.</p>
                    <p className="mt-1.5 text-sm leading-6 text-muted">{requestError}</p>
                  </>
                ) : assistantResponse ? (
                  <>
                    <p className="text-sm font-semibold">
                      {assistantResponse.status === "abstained"
                        ? "No supporting passage found"
                        : "From the approved teachings"}
                    </p>
                    <p className="mt-1.5 whitespace-pre-wrap text-sm leading-6 text-muted">
                      {assistantResponse.answer}
                    </p>
                    {assistantResponse.citations.length > 0 ? (
                      <ul className="mt-4 space-y-3 border-t border-gold/20 pt-3">
                        {assistantResponse.citations.map((citation) => (
                          <li className="text-xs leading-5 text-muted" key={`${citation.number}-${citation.title}`}>
                            <span className="font-semibold text-foreground">
                              [{citation.number}] {citation.title}
                            </span>
                            <span> · {citation.preacher} · {citation.date}</span>
                            <blockquote className="mt-1 border-l-2 border-gold/50 pl-3">
                              {citation.passage}
                            </blockquote>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </>
                ) : null}
              </div>
            </>
          ) : (
            <div className="mx-auto max-w-md text-center">
              <span className="mx-auto flex size-14 items-center justify-center rounded-full border border-gold/25 bg-gold/10 text-gold-deep">
                <svg
                  aria-hidden="true"
                  className="size-6"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <path
                    d="M7.5 9.75h9m-9 4.5h5.25m-8.25 6 2.45-3.07A8.25 8.25 0 1 1 12 20.25c-1.3 0-2.53-.3-3.63-.85L4.5 20.25Z"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.5"
                  />
                </svg>
              </span>
              <p className="mt-4 font-serif text-xl">Start with a question</p>
              <p className="mt-2 text-sm leading-6 text-muted">
                Ask a question to find relevant passages in the approved
                teachings. Answers are generated only when evidence is found.
              </p>
            </div>
          )}
        </div>

        <div className="border-t border-foreground/10 bg-white/60 p-4 sm:p-6">
          <form className="flex gap-2" onSubmit={handleSubmit} noValidate>
            <label className="sr-only" htmlFor="pastor-question">
              Your question
            </label>
            <input
              aria-describedby={validationError ? "question-error" : undefined}
              aria-invalid={validationError}
              disabled={isSubmitting}
              maxLength={1000}
              autoComplete="off"
              className="min-w-0 flex-1 rounded-xl border border-foreground/15 bg-background px-4 py-3 text-sm outline-none transition placeholder:text-muted/80 focus:border-gold-deep focus:ring-2 focus:ring-gold/20"
              id="pastor-question"
              onChange={(event) => {
                setQuestion(event.target.value);
                if (event.target.value.trim()) setValidationError(false);
              }}
              placeholder="Ask a question about the teachings..."
              ref={inputRef}
              value={question}
            />
            <button
              aria-label="Send question"
              className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-foreground text-white transition-colors hover:bg-foreground/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-deep"
              disabled={isSubmitting}
              type="submit"
            >
              <svg
                aria-hidden="true"
                className="size-5"
                fill="none"
                viewBox="0 0 24 24"
              >
                <path
                  d="m5 12 14-7-4.5 14-2.75-5.75L5 12Zm6.75 1.25L19 5"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="1.6"
                />
              </svg>
            </button>
          </form>
          {validationError ? (
            <p className="mt-2 px-1 text-sm text-red-700" id="question-error" role="alert">
              Please enter a question before sending.
            </p>
          ) : requestError ? (
            <p className="mt-2 px-1 text-xs text-muted">
              Your question was sent to the server, but no API key or provider details are shown in the page.
            </p>
          ) : isSubmitting ? (
            <p className="mt-2 px-1 text-xs text-muted">
              Searching approved teaching passages…
            </p>
          ) : (
            <p className="mt-2 px-1 text-xs text-muted">
              Your question is sent securely to the server for source-grounded retrieval.
            </p>
          )}
        </div>
      </div>

      <aside className="rounded-3xl border border-foreground/10 bg-white/55 p-6 sm:p-8">
        <div className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-gold-deep">
            Find a starting point
          </p>
          <h2 className="mt-2 font-serif text-2xl tracking-tight">
            Questions to explore
          </h2>
        </div>

        <ul className="space-y-2">
          {suggestedQuestions.map((item) => (
            <li key={item.number}>
              <button
                className="group flex w-full items-start gap-4 rounded-2xl border border-transparent px-3 py-3 text-left transition-colors hover:border-foreground/10 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-deep"
                onClick={() => chooseQuestion(item.question)}
                type="button"
              >
                <span className="pt-0.5 text-xs tabular-nums text-gold-deep">
                  {item.number}
                </span>
                <span>
                  <span className="block text-sm font-medium">{item.topic}</span>
                  <span className="mt-1 block text-sm leading-5 text-muted">
                    {item.question}
                  </span>
                </span>
                <svg
                  aria-hidden="true"
                  className="ml-auto mt-1 size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5"
                  fill="none"
                  viewBox="0 0 20 20"
                >
                  <path
                    d="M4.5 10h11m-4.5-4.5L15.5 10 11 14.5"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.5"
                  />
                </svg>
              </button>
            </li>
          ))}
        </ul>

        <div className="mt-6 rounded-2xl bg-ivory-deep/70 p-4">
          <p className="text-sm font-medium">A note about these answers</p>
          <p className="mt-1.5 text-sm leading-6 text-muted">
            Generated answers cite approved teaching passages. If the sources
            do not provide relevant evidence, the assistant will say so.
          </p>
        </div>
      </aside>
    </section>
  );
}
