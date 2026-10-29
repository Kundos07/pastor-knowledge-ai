import { createHybridRetriever } from "../../scripts/knowledge-retrieval-hybrid.mjs";
import {
  classifyQuestionIntent,
  getEvaluativeQueryExpansion,
  getResponseInstructions,
} from "../../scripts/knowledge-query-intent.mjs";
import { loadApprovedSources } from "../../scripts/knowledge-retrieval.mjs";
import {
  GeminiAnswerError,
  generateGeminiAnswer,
} from "./providers/gemini.mjs";

export const MAX_QUESTION_LENGTH = 1000;

export class QuestionValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "QuestionValidationError";
    this.code = "invalid_question";
  }
}

export function splitCompoundQuestion(question) {
  const trimmed = typeof question === "string" ? question.trim() : "";
  if (!trimmed) return [];

  const clauseSeparator =
    /(?:,\s*)?(?:and|but)\s+(?=(?:what|how|why|when|where|who|which|is|are|do|does|did|can|could|should|would|will)\b)/iu;

  if (!clauseSeparator.test(trimmed)) {
    return [trimmed];
  }

  const clauses = trimmed
    .split(clauseSeparator)
    .map((clause) => clause.trim())
    .filter(Boolean);

  return clauses.length > 1 ? clauses : [trimmed];
}

function dedupeCitations(citations) {
  const seen = new Set();
  return citations.filter((citation) => {
    const key = `${citation.sourceId}\0${citation.passage}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildAnswerForSupportedClauses(supportedClauses, clauses, originalQuestion) {
  const supportedText = supportedClauses.map((entry) => entry.clause).join(" ");
  if (supportedClauses.length === 1 && clauses.length === 1) {
    return { question: originalQuestion, hasUnsupported: false };
  }
  if (supportedClauses.length === 1) {
    return {
      question: supportedText,
      hasUnsupported: true,
      unsupportedNotice:
        "The approved teaching does not provide sufficient evidence for the remaining part of the question.",
    };
  }
  return {
    question: supportedText,
    hasUnsupported: clauses.length > supportedClauses.length,
    unsupportedNotice:
      clauses.length > supportedClauses.length
        ? "The approved teaching does not provide sufficient evidence for the remaining part of the question."
        : undefined,
  };
}

export function createKnowledgeAnswerService({
  loadSources = loadApprovedSources,
  createRetriever = createHybridRetriever,
  generateAnswer = generateGeminiAnswer,
} = {}) {
  return {
    /**
     * @param {string} question
     * @param {{
     *   signal?: AbortSignal,
     *   onStage?: (stage: string, details?: Record<string, unknown>) => void
     * }} [options]
     */
    async answerQuestion(question, options = {}) {
      const { signal, onStage = () => {} } = options;
      if (typeof question !== "string" || !question.trim()) {
        throw new QuestionValidationError("Enter a question before sending.");
      }
      const trimmedQuestion = question.trim();
      if (trimmedQuestion.length > MAX_QUESTION_LENGTH) {
        throw new QuestionValidationError(
          `Questions must be ${MAX_QUESTION_LENGTH} characters or fewer.`,
        );
      }

      onStage("source_load_started");
      const sources = await loadSources();
      onStage("source_load_completed", { sourceCount: sources.length });
      onStage("retriever_initialization_started");
      const retriever = await createRetriever(sources);
      const questionIntent = classifyQuestionIntent(
        trimmedQuestion,
        sources,
      );
      const responseStyle =
        questionIntent.responseStyle ??
        (getEvaluativeQueryExpansion(trimmedQuestion)
          ? "evaluative_question"
          : questionIntent.type);
      const responseInstructions =
        getResponseInstructions(responseStyle);
      onStage("retriever_initialization_completed", {
        semanticStatus: retriever.semanticStatus ?? "unknown",
      });
      onStage("retrieval_started");
      const retrieval = retriever.retrieve(trimmedQuestion);
      onStage("retrieval_completed", {
        candidateCount: retrieval.results.length,
        abstained: retrieval.abstained || retrieval.results.length === 0,
      });

      const clauses = splitCompoundQuestion(trimmedQuestion);
      const clauseResults = clauses.map((clause) => ({
        clause,
        result: retriever.retrieve(clause),
      }));
      const supportedClauses = clauseResults.filter(
        ({ result }) => !result.abstained && result.results.length > 0,
      );
      const hasAnyRetrieval = supportedClauses.length > 0 ||
        (!retrieval.abstained && retrieval.results.length > 0);

      const primaryEvidence = (supportedClauses.length > 0
        ? supportedClauses.flatMap(({ result }) => result.results)
        : retrieval.results
      )
        .filter((result) => result && result.source && result.passage)
        .map((result) => ({
          sourceId: result.source.id,
          title: result.source.title,
          preacher: result.source.preacher,
          date: result.source.date,
          passage: result.passage,
        }));
      const citations = dedupeCitations(
        primaryEvidence.map((citation, index) => ({
          number: index + 1,
          ...citation,
        })),
      );

      if (!hasAnyRetrieval) {
        return {
          status: "abstained",
          answer:
            "I couldn’t find a sufficiently relevant passage in the approved teachings to answer that question.",
          citations: [],
        };
      }

      const answerPlan = buildAnswerForSupportedClauses(
        supportedClauses,
        clauses,
        trimmedQuestion,
      );

      onStage("provider_started");
      let answer;
      try {
        answer = await generateAnswer({
          question: answerPlan.question,
          evidence: citations,
          responseStyle,
          responseInstructions,
          signal,
        });
        onStage("provider_completed");
      } catch (error) {
        const code =
          error && typeof error === "object" && "code" in error
            ? error.code
            : undefined;
        const safeCodes = new Set([
          "missing_api_key",
          "rate_limited",
          "provider_error",
          "provider_timeout",
          "request_aborted",
          "authentication_failed",
          "invalid_model",
          "invalid_request",
          "network_error",
        ]);
        const diagnostics =
          error instanceof GeminiAnswerError ? error.diagnostics : {};
        onStage("provider_failed", {
          providerErrorCode: safeCodes.has(code) ? code : "unknown",
          ...(Number.isInteger(diagnostics.providerHttpStatus)
            ? { providerHttpStatus: diagnostics.providerHttpStatus }
            : {}),
          ...(safeCodes.has(diagnostics.providerErrorCategory)
            ? { providerErrorCategory: diagnostics.providerErrorCategory }
            : {}),
          ...(typeof diagnostics.providerErrorMessage === "string"
            ? { providerErrorMessage: diagnostics.providerErrorMessage }
            : {}),
        });
        throw error;
      }

      if (clauses.length > 1 && supportedClauses.length > 0 && supportedClauses.length < clauses.length) {
        return {
          status: "answered",
          answer: `${answer}\n\n${answerPlan.unsupportedNotice}`,
          citations,
        };
      }

      return {
        status: "answered",
        answer,
        citations,
      };
    },
  };
}
