import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { retrievePassages, loadApprovedSources } from "./knowledge-retrieval.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const evaluationPath = resolve(
  projectRoot,
  "scripts",
  "retrieval-evaluation.json",
);

function normalizeForEvidenceComparison(text) {
  return text.normalize("NFKC").toLocaleLowerCase("en-US").replace(/\s+/gu, " ").trim();
}

export function evidencePhraseMatches(passage, expectedEvidence) {
  return normalizeForEvidenceComparison(passage).includes(
    normalizeForEvidenceComparison(expectedEvidence),
  );
}

function validateEvaluation(evaluation) {
  if (
    !evaluation ||
    !Array.isArray(evaluation.cases) ||
    evaluation.cases.length === 0
  ) {
    throw new Error("Evaluation data must contain a non-empty cases array.");
  }

  const ids = new Set();
  for (const [index, item] of evaluation.cases.entries()) {
    if (!item || typeof item !== "object") {
      throw new Error(`Evaluation case ${index + 1} must be an object.`);
    }
    if (
      typeof item.id !== "string" ||
      !item.id ||
      ids.has(item.id) ||
      typeof item.category !== "string" ||
      typeof item.question !== "string" ||
      !["retrieve", "abstain"].includes(item.expected) ||
      typeof item.reason !== "string"
    ) {
      throw new Error(`Evaluation case ${index + 1} has missing or invalid fields.`);
    }
    ids.add(item.id);

    if (
      item.expected === "retrieve" &&
      (typeof item.expectedSourceId !== "string" ||
        typeof item.expectedEvidence !== "string" ||
        !item.expectedEvidence)
    ) {
      throw new Error(
        `Supported evaluation case "${item.id}" must define source and expected evidence.`,
      );
    }
    if (
      item.expected === "abstain" &&
      (item.expectedSourceId !== null || item.expectedEvidence !== null)
    ) {
      throw new Error(
        `Abstention case "${item.id}" must have null expected source and evidence.`,
      );
    }
  }
}

async function main() {
  let evaluation;
  try {
    evaluation = JSON.parse(await readFile(evaluationPath, "utf8"));
  } catch (error) {
    throw new Error(`Unable to load evaluation set: ${error.message}`, {
      cause: error,
    });
  }
  validateEvaluation(evaluation);

  const sources = await loadApprovedSources({ projectRoot });
  const sourceIds = new Set(sources.map((source) => source.metadata.id));
  for (const item of evaluation.cases) {
    if (
      item.expected === "retrieve" &&
      !sourceIds.has(item.expectedSourceId)
    ) {
      throw new Error(
        `Evaluation case "${item.id}" expects unavailable source "${item.expectedSourceId}".`,
      );
    }
  }

  const supported = { correct: 0, missed: 0 };
  const unsupported = { correctlyRejected: 0, incorrectlyMatched: 0 };
  const evaluatedCases = [];

  for (const item of evaluation.cases) {
    const actual = retrievePassages(sources, item.question);
    const evidenceMatch =
      item.expected === "retrieve" &&
      actual.results.some(
        (result) =>
          result.source.id === item.expectedSourceId &&
          evidencePhraseMatches(result.passage, item.expectedEvidence),
      );
    const passed =
      item.expected === "retrieve"
        ? evidenceMatch
        : actual.abstained;

    if (item.expected === "retrieve") {
      if (evidenceMatch) supported.correct += 1;
      else supported.missed += 1;
    } else if (actual.abstained) {
      unsupported.correctlyRejected += 1;
    } else {
      unsupported.incorrectlyMatched += 1;
    }

    evaluatedCases.push({
      id: item.id,
      category: item.category,
      question: item.question,
      expected: item.expected,
      expectedSourceId: item.expectedSourceId,
      expectedEvidence: item.expectedEvidence,
      reason: item.reason,
      actual: {
        abstained: actual.abstained,
        reason: actual.reason ?? null,
        matches: actual.results.map((result) => ({
          sourceId: result.source.id,
          score: result.score,
          passage: result.passage,
        })),
        expectedEvidenceFound: evidenceMatch,
      },
      passed,
    });
  }

  const total = evaluatedCases.length;
  const passedCount = evaluatedCases.filter((item) => item.passed).length;
  const summary = {
    totalQuestions: total,
    supportedQuestionsCorrectlyRetrieved: supported.correct,
    supportedQuestionsMissed: supported.missed,
    unsupportedQuestionsCorrectlyRejected: unsupported.correctlyRejected,
    unsupportedQuestionsIncorrectlyMatched: unsupported.incorrectlyMatched,
    passedCases: passedCount,
    failedCases: total - passedCount,
  };

  console.log("Retrieval evaluation (keyword matching; no generated answers)\n");
  console.log(JSON.stringify(summary, null, 2));
  console.log("\nPer-question results (passages clipped to 180 characters):");
  for (const item of evaluatedCases) {
    console.log(
      JSON.stringify({
        id: item.id,
        category: item.category,
        question: item.question,
        expected: item.expected,
        expectedSourceId: item.expectedSourceId,
        expectedEvidence: item.expectedEvidence,
        reason: item.reason,
        actual: {
          abstained: item.actual.abstained,
          reason: item.actual.reason,
          matches: item.actual.matches.map((match) => ({
            sourceId: match.sourceId,
            score: match.score,
            expectedEvidenceFound:
              item.expected === "retrieve" &&
              match.sourceId === item.expectedSourceId &&
              evidencePhraseMatches(match.passage, item.expectedEvidence),
            passage: match.passage.slice(0, 180),
          })),
        },
        passed: item.passed,
      }),
    );
  }

  if (summary.failedCases > 0) process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((error) => {
    console.error(`Retrieval evaluation failed: ${error.message}`);
    process.exitCode = 1;
  });
}
