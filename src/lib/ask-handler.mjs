import {
  MAX_QUESTION_LENGTH,
  QuestionValidationError,
} from "./knowledge-answer.mjs";
import { randomUUID } from "node:crypto";

const MAX_BODY_BYTES = 16_384;
const REQUEST_TIMEOUT_MS = 32_000;

class RequestBodyTooLargeError extends Error {}

/**
 * @typedef {{
 *   requestId: string,
 *   stage: string,
 *   elapsedMs: number,
 *   [key: string]: unknown
 * }} AskDiagnosticEvent
 */

function jsonResponse(body, status, headers = {}) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

async function readBoundedBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return "";

  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new RequestBodyTooLargeError("Request body is too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder().decode(
    chunks.reduce((all, chunk) => {
      const joined = new Uint8Array(all.length + chunk.length);
      joined.set(all);
      joined.set(chunk, all.length);
      return joined;
    }, new Uint8Array()),
  );
}

/**
 * @param {{
 *   answerQuestion: (question: string, options?: {
 *     signal?: AbortSignal,
 *     onStage?: (stage: string, details?: Record<string, unknown>) => void
 *   }) => Promise<unknown>,
 *   timeoutMs?: number,
 *   onStage?: (event: AskDiagnosticEvent) => void
 * }} options
 */
export function createAskHandler({
  answerQuestion,
  timeoutMs = REQUEST_TIMEOUT_MS,
  onStage = () => {},
}) {
  async function handleRequest(request, signal, reportStage) {
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > MAX_BODY_BYTES) {
      return jsonResponse({ error: "Request body is too large." }, 413);
    }

    let body;
    try {
      const rawBody = await readBoundedBody(request);
      body = JSON.parse(rawBody);
    } catch (error) {
      if (error instanceof RequestBodyTooLargeError) {
        return jsonResponse({ error: "Request body is too large." }, 413);
      }
      return jsonResponse(
        { error: "Request body must be valid JSON and no larger than 16 KB." },
        400,
      );
    }

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      typeof body.question !== "string"
    ) {
      return jsonResponse({ error: "A question is required." }, 400);
    }
    if (!body.question.trim()) {
      return jsonResponse({ error: "Enter a question before sending." }, 400);
    }
    if (body.question.trim().length > MAX_QUESTION_LENGTH) {
      return jsonResponse(
        { error: `Questions must be ${MAX_QUESTION_LENGTH} characters or fewer.` },
        400,
      );
    }

    try {
      reportStage("question_validated");
      return jsonResponse(
        await answerQuestion(body.question, { signal, onStage: reportStage }),
        200,
      );
    } catch (error) {
      if (error instanceof QuestionValidationError) {
        return jsonResponse({ error: error.message }, 400);
      }
      if (error && typeof error === "object" && "code" in error) {
        if (error.code === "missing_api_key") {
          return jsonResponse(
            { error: "The teaching assistant is not configured yet." },
            503,
          );
        }
        if (error.code === "rate_limited") {
          return jsonResponse(
            { error: "The assistant is busy. Please try again shortly." },
            429,
            { "Retry-After": "30" },
          );
        }
        if (error.code === "provider_timeout") {
          return jsonResponse(
            { error: "The assistant took too long to respond. Please try again." },
            504,
          );
        }
        if (
          error.code === "authentication_failed" ||
          error.code === "invalid_model" ||
          error.code === "invalid_request"
        ) {
          return jsonResponse(
            { error: "The teaching assistant is misconfigured. Please contact the site administrator." },
            503,
          );
        }
      }
      return jsonResponse(
        { error: "The teaching assistant is temporarily unavailable." },
        502,
      );
    }
  }

  return async function POST(request) {
    const requestId = randomUUID();
    const startedAt = performance.now();
    const reportStage = (stage, details = {}) => {
      onStage({
        requestId,
        stage,
        elapsedMs: Math.round(performance.now() - startedAt),
        ...details,
      });
    };
    const controller = new AbortController();
    let timedOut = false;
    let timeoutId;
    let rejectOnAbort;
    const aborted = new Promise((resolve) => {
      rejectOnAbort = resolve;
    });
    const onRequestAbort = () => {
      controller.abort(request.signal.reason);
      rejectOnAbort(new Response(null, { status: 499 }));
    };
    if (request.signal.aborted) {
      onRequestAbort();
    } else {
      request.signal.addEventListener("abort", onRequestAbort, { once: true });
    }

    reportStage("request_received");
    const work = handleRequest(request, controller.signal, reportStage);
    const timeout = new Promise((resolve) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error("Request timed out."));
        reportStage("request_timed_out");
        resolve(
          jsonResponse(
            { error: "The assistant took too long to respond. Please try again." },
            504,
          ),
        );
      }, timeoutMs);
    });

    try {
      const response = await Promise.race([work, timeout, aborted]);
      if (timedOut) reportStage("request_finished", { status: 504 });
      else if (response instanceof Response) {
        reportStage("request_finished", { status: response.status });
      }
      return response;
    } finally {
      clearTimeout(timeoutId);
      request.signal.removeEventListener("abort", onRequestAbort);
    }
  };
}
