import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadApprovedSources, retrievePassages } from "./knowledge-retrieval.mjs";
import { retrieveRefinedPassages } from "./knowledge-retrieval-refined.mjs";
import { evidencePhraseMatches } from "./evaluate-retrieval.mjs";
import { createHybridRetriever } from "./knowledge-retrieval-hybrid.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const primaryPath = resolve(projectRoot, "scripts", "retrieval-evaluation.json");
const developmentPath = resolve(
  projectRoot,
  "scripts",
  "retrieval-development.json",
);
const evaluationSets = process.argv[2]
  ? [
      {
        name: process.argv[2].split(/[\\/]/u).at(-1),
        path: resolve(projectRoot, process.argv[2]),
      },
    ]
  : [
      { name: "primary", path: primaryPath },
      { name: "development", path: developmentPath },
    ];

async function loadCases(path) {
  let evaluation;
  try {
    evaluation = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new Error(`Unable to load ${path}: ${error.message}`, { cause: error });
  }
  if (!evaluation || !Array.isArray(evaluation.cases) || evaluation.cases.length === 0) {
    throw new Error(`${path} must contain a non-empty cases array.`);
  }
  return evaluation.cases;
}

function evaluateCase(item, sources, retrieve) {
  return evaluateActual(item, retrieve(sources, item.question));
}

function evaluateActual(item, actual) {
  const evidenceResult =
    item.expected === "retrieve" &&
    actual.results.find(
      (result) =>
        result.source.id === item.expectedSourceId &&
        evidencePhraseMatches(result.passage, item.expectedEvidence),
    );
  const evidenceFound = Boolean(evidenceResult);
  return {
    id: item.id,
    question: item.question,
    expected: item.expected,
    actual: actual.abstained ? "abstain" : "retrieve",
    abstentionReason: actual.reason ?? null,
    evidenceFound,
    passed: item.expected === "retrieve" ? evidenceFound : actual.abstained,
    topPassage: actual.results[0]?.passage.slice(0, 180) ?? null,
    topScore: actual.results[0]?.score ?? null,
    topCandidateOrigins: actual.results[0]?.candidateOrigins ?? [],
    evidenceCandidateOrigins: evidenceResult?.candidateOrigins ?? [],
  };
}

function summarize(results) {
  const supported = results.filter((item) => item.expected === "retrieve");
  const unsupported = results.filter((item) => item.expected === "abstain");
  const supportedCorrect = supported.filter((item) => item.passed).length;
  const unsupportedCorrect = unsupported.filter((item) => item.passed).length;
  return {
    totalQuestions: results.length,
    supportedQuestionsCorrectlyRetrieved: supportedCorrect,
    supportedQuestionsMissed: supported.length - supportedCorrect,
    unsupportedQuestionsCorrectlyRejected: unsupportedCorrect,
    unsupportedQuestionsIncorrectlyMatched: unsupported.length - unsupportedCorrect,
    passedCases: results.filter((item) => item.passed).length,
    failedCases: results.filter((item) => !item.passed).length,
  };
}

function summarizeByCategory(results) {
  const categories = new Map();
  for (const result of results) {
    const category = categories.get(result.category) ?? [];
    category.push(result);
    categories.set(result.category, category);
  }
  return Object.fromEntries(
    [...categories].map(([category, cases]) => [
      category,
      summarize(cases),
    ]),
  );
}

async function main() {
  const cases = [];
  for (const set of evaluationSets) {
    const setCases = await loadCases(set.path);
    cases.push(...setCases.map((item) => ({ ...item, set: set.name })));
  }
  const sources = await loadApprovedSources({ projectRoot });
  const hybrid = await createHybridRetriever(sources);
  const sourceIds = new Set(sources.map((source) => source.metadata.id));

  for (const item of cases) {
    if (
      item.expected === "retrieve" &&
      !sourceIds.has(item.expectedSourceId)
    ) {
      throw new Error(
        `Case "${item.id}" expects unavailable source "${item.expectedSourceId}".`,
      );
    }
  }

  const baseline = cases.map((item) => ({
    ...item,
    ...evaluateCase(item, sources, retrievePassages),
  }));
  const refined = cases.map((item) => ({
    ...item,
    ...evaluateCase(item, sources, retrieveRefinedPassages),
  }));
  const hybridResults = cases.map((item) => ({
    ...item,
    ...evaluateActual(item, hybrid.retrieve(item.question)),
  }));
  const baselineById = new Map(baseline.map((item) => [item.id, item]));
  const comparison = refined.map((item) => ({
    set: item.set,
    id: item.id,
    question: item.question,
    baselinePassed: baselineById.get(item.id).passed,
    refinedPassed: item.passed,
    change: item.passed
      ? baselineById.get(item.id).passed
        ? "still_passes"
        : "improvement"
      : baselineById.get(item.id).passed
        ? "regression"
        : "still_fails",
    baselineActual: baselineById.get(item.id).actual,
    refinedActual: item.actual,
    baselineAbstentionReason: baselineById.get(item.id).abstentionReason,
    refinedReason: item.abstentionReason,
    baselineEvidenceFound: baselineById.get(item.id).evidenceFound,
    refinedEvidenceFound: item.evidenceFound,
    baselineTopPassage: baselineById.get(item.id).topPassage,
    refinedTopPassage: item.topPassage,
  }));

  for (const { name: set } of evaluationSets) {
    const baselineSet = baseline.filter((item) => item.set === set);
    const refinedSet = refined.filter((item) => item.set === set);
    const hybridSet = hybridResults.filter((item) => item.set === set);
    const hybridChanges = hybridResults
      .filter((item) => item.set === set)
      .map((item) => ({
        id: item.id,
        change: item.passed
          ? refined.find((candidate) => candidate.id === item.id).passed
            ? "still_passes"
            : "improvement"
          : refined.find((candidate) => candidate.id === item.id).passed
            ? "regression"
            : "still_fails",
      }));
    console.log(`\n${set.toUpperCase()} (${baselineSet.length} questions)`);
    console.log(
      JSON.stringify(
        {
          baseline: summarize(baselineSet),
          baselineByCategory: summarizeByCategory(baselineSet),
          refined: summarize(refinedSet),
          refinedByCategory: summarizeByCategory(refinedSet),
          hybrid: summarize(hybridSet),
          hybridByCategory: summarizeByCategory(hybridSet),
          hybridModel: {
            semanticStatus: hybrid.semanticStatus,
            modelVersion: hybrid.modelVersion ?? null,
            cacheStatus: hybrid.cacheStatus,
            semanticError: hybrid.semanticError ?? null,
            cacheWriteError: hybrid.cacheWriteError ?? null,
          },
          hybridImprovements: hybridChanges
            .filter((item) => item.change === "improvement")
            .map((item) => item.id),
          hybridRegressions: hybridChanges
            .filter((item) => item.change === "regression")
            .map((item) => item.id),
          improvements: comparison.filter(
            (item) => item.set === set && item.change === "improvement",
          ).map((item) => item.id),
          regressions: comparison.filter(
            (item) => item.set === set && item.change === "regression",
          ).map((item) => item.id),
        },
        null,
        2,
      ),
    );
  }

  console.log("\nEvery case:");
  for (const item of comparison) {
    const hybridItem = hybridResults.find((candidate) => candidate.id === item.id);
    console.log(JSON.stringify({
      ...item,
      hybridPassed: hybridItem.passed,
      hybridActual: hybridItem.actual,
      hybridEvidenceFound: hybridItem.evidenceFound,
      hybridTopPassage: hybridItem.topPassage,
      hybridTopScore: hybridItem.topScore,
      hybridTopCandidateOrigins: hybridItem.topCandidateOrigins,
      hybridEvidenceCandidateOrigins: hybridItem.evidenceCandidateOrigins,
      hybridAbstentionReason: hybridItem.abstentionReason,
      hybridChange: hybridItem.passed
        ? item.refinedPassed
          ? "still_passes"
          : "improvement"
        : item.refinedPassed
          ? "regression"
          : "still_fails",
    }));
  }
}

main().catch((error) => {
  console.error(`Retrieval comparison failed: ${error.message}`);
  process.exitCode = 1;
});
