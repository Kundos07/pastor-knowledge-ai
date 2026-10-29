"use client";

import { useRef, useState, type FormEvent } from "react";
import ReactMarkdown from "react-markdown";
import { normalizeAnswerMarkdown } from "../../lib/answer-markdown.mjs";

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
      className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(300px,0.8fr)] lg:gap-6"
    >
      <div className="question-card flex flex-col overflow-hidden">
        <div className="flex min-h-[76px] items-center justify-between gap-4 border-b border-line px-5 py-4 sm:px-7">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-navy-soft text-foreground">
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
              <p className="mt-0.5 text-xs text-muted">Grounded in approved sources</p>
            </div>
          </div>
          <span className="flex items-center gap-2 rounded-full border border-line bg-surface px-2.5 py-1.5 text-[10px] font-semibold text-muted sm:px-3 sm:text-[11px]">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            <span className="hidden sm:inline">Source-verified answers</span>
            <span className="sm:hidden">Verified</span>
          </span>
        </div>

        <div
          aria-busy={isSubmitting}
          aria-live="polite"
          className="flex flex-1 flex-col justify-center gap-6 p-5 sm:p-8"
        >
          {submittedQuestion ? (
            <>
              <div className="self-end">
                <p className="mb-1.5 text-right text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
                  Your question
                </p>
                <p className="max-w-[34rem] rounded-2xl rounded-br-md bg-strong-surface px-4 py-3 text-sm leading-6 text-strong-text shadow-sm">
                  {submittedQuestion}
                </p>
              </div>
              <div
                className={`max-w-[40rem] rounded-2xl rounded-bl-md border p-4 sm:p-5 ${requestError ? "theme-alert-error" : "border-line bg-surface-subtle"}`}
                role="status"
              >
                {isSubmitting ? (
                  <>
                    <p className="flex items-center gap-2.5 text-sm font-semibold text-foreground">
                      <span className="size-2 animate-pulse rounded-full bg-gold-deep" />
                      Looking through the approved teachings…
                    </p>
                    <p className="mt-1.5 text-sm leading-6 text-muted">
                      This can take a few moments.
                    </p>
                  </>
                ) : requestError ? (
                  <>
                    <p className="text-sm font-semibold text-danger">The assistant could not respond.</p>
                    <p className="mt-1.5 text-sm leading-6 text-muted">{requestError}</p>
                  </>
                ) : assistantResponse ? (
                  <>
                    <p className="text-xs font-bold uppercase tracking-[0.12em] text-gold-deep">
                      {assistantResponse.status === "abstained"
                        ? "No supporting passage found"
                        : "From the approved teachings"}
                    </p>
                    <div className="question-answer mt-3">
                      <ReactMarkdown>
                        {normalizeAnswerMarkdown(assistantResponse.answer)}
                      </ReactMarkdown>
                    </div>
                    {assistantResponse.citations.length > 0 ? (
                      <details className="citation-details mt-5 border-t border-line pt-4">
                        <summary className="citation-summary cursor-pointer text-xs font-semibold text-foreground marker:text-gold-deep">
                          View {assistantResponse.citations.length} cited{" "}
                          {assistantResponse.citations.length === 1
                            ? "source"
                            : "sources"}
                        </summary>
                        <ul className="citation-list mt-3">
                          {assistantResponse.citations.map((citation) => (
                            <li className="citation-card" key={`${citation.number}-${citation.title}`}>
                              <div className="citation-heading">
                                <span className="citation-number">
                                  [{citation.number}]
                                </span>
                                <p className="citation-title">{citation.title}</p>
                              </div>
                              <div className="citation-metadata">
                                <div>
                                  <span className="citation-field-label">Preacher</span>
                                  <span className="citation-field-value">{citation.preacher}</span>
                                </div>
                                <div>
                                  <span className="citation-field-label">Date</span>
                                  <span className="citation-field-value">{citation.date}</span>
                                </div>
                              </div>
                              <div className="citation-excerpt">
                                <span className="citation-field-label">Passage</span>
                                <blockquote className="citation-passage">
                                  {citation.passage}
                                </blockquote>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                  </>
                ) : null}
              </div>
            </>
          ) : (
            <div className="mx-auto max-w-md text-center">
              <span className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-line bg-navy-soft text-foreground">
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
              <p className="mt-4 font-serif text-2xl tracking-tight">Start with a question</p>
              <p className="mt-2 text-sm leading-6 text-muted">
                Ask about an approved teaching to explore its ideas and applications.
              </p>
            </div>
          )}
        </div>

        <div className="border-t border-line bg-surface-subtle p-4 sm:p-6">
          <form className="flex gap-2.5" onSubmit={handleSubmit} noValidate>
            <label className="sr-only" htmlFor="pastor-question">
              Your question
            </label>
            <input
              aria-describedby={validationError ? "question-error" : undefined}
              aria-invalid={validationError}
              disabled={isSubmitting}
              maxLength={1000}
              autoComplete="off"
              className="question-input"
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
              className="question-send focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-deep"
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
            <p className="mt-2 px-1 text-sm text-danger" id="question-error" role="alert">
              Please enter a question before sending.
            </p>
          ) : requestError ? (
            <p className="mt-2 px-1 text-xs text-muted">
              The assistant could not complete your request.
            </p>
          ) : isSubmitting ? (
            <p className="mt-2 px-1 text-xs text-muted">
              Searching approved teaching passages…
            </p>
          ) : (
            <p className="mt-2 px-1 text-xs leading-5 text-muted">
              Answers use approved teachings and include source citations.
            </p>
          )}
        </div>
      </div>

      <aside className="rounded-[18px] border border-line bg-surface p-5 shadow-[0_12px_40px_-34px_rgba(23,40,62,0.34)] sm:p-6">
        <div className="mb-5 border-b border-line pb-4">
          <p className="admin-kicker">
            Suggested questions
          </p>
          <h2 className="mt-1.5 font-serif text-2xl tracking-tight">
            Find a starting point
          </h2>
        </div>

        <ul className="space-y-2">
          {suggestedQuestions.map((item) => (
            <li key={item.number}>
              <button
                className="suggested-question group flex w-full items-start gap-3 rounded-xl border border-transparent px-3 py-3 text-left transition-colors hover:border-line hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-deep"
                onClick={() => chooseQuestion(item.question)}
                type="button"
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-navy-soft text-[10px] font-bold tabular-nums text-foreground">
                  {item.number}
                </span>
                <span className="suggested-question-copy">
                  <span className="suggested-question-topic">{item.topic}</span>
                  <span className="suggested-question-text">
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
      </aside>
    </section>
  );
}
