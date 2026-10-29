import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_SEARCH_OPTIONS,
  getPassageBody,
  tokenizeSearchText,
} from "./knowledge-retrieval.mjs";
import {
  classifyQuestionIntent,
  getEvaluativeQueryExpansions,
  getFocusedResultLimit,
  mostRecentSource,
} from "./knowledge-query-intent.mjs";
import {
  getDefinitionFocusTerm,
  hasDefinitionEvidence,
  isSectionContextRelevant,
  requiresDefinitionEvidence,
  retrieveRefinedPassages,
} from "./knowledge-retrieval-refined.mjs";

const MODEL_VERSION = "passage-context-v5";
const OVERVIEW_RESULT_LIMIT = 40;
const EVALUATIVE_RESULT_LIMIT = 5;
const EVALUATIVE_SUPPLEMENT_LIMIT = 3;
const DEFAULT_PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_CACHE_PATH = resolve(
  DEFAULT_PROJECT_ROOT,
  "knowledge",
  ".cache",
  "hybrid-embeddings.json",
);
const CRITICAL_TERMS = new Set([
  "always",
  "alone",
  "all",
  "automatically",
  "entire",
  "entirely",
  "every",
  "everybody",
  "everyone",
  "exception",
  "full",
  "fully",
  "guarantee",
  "guaranteed",
  "guarantees",
  "many",
  "never",
  "no",
  "nobody",
  "nor",
  "not",
  "only",
  "schedule",
  "sole",
  "solely",
  "duration",
  "recommend",
  "recommended",
  "recommendation",
  "without",
]);
const NUMBER_WORDS = new Set([
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "once",
  "twice",
]);
const QUERY_FILLERS = new Set([
  "according",
  "ask",
  "asking",
  "define",
  "defined",
  "defines",
  "definition",
  "does",
  "explain",
  "explained",
  "explains",
  "happened",
  "how",
  "mean",
  "meaning",
  "means",
  "question",
  "say",
  "says",
  "teaching",
  "what",
  "which",
  "who",
  "whom",
]);
const SCOPE_ANCHOR_STOP_WORDS = new Set([
  ...QUERY_FILLERS,
  "a",
  "an",
  "and",
  "are",
  "be",
  "can",
  "does",
  "for",
  "in",
  "is",
  "of",
  "that",
  "the",
  "to",
  "will",
]);
const RRF_CONSTANT = 60;
const EVALUATIVE_EXPANSION = Symbol("evaluativeExpansion");

function termsIn(text) {
  const normalized = text.normalize("NFKC").toLocaleLowerCase("en-US");
  const rawTerms = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
  const searchableTerms = new Set(tokenizeSearchText(normalized));
  return [
    ...new Set(
      rawTerms.filter(
        (term) => searchableTerms.has(term) || CRITICAL_TERMS.has(term),
      ),
    ),
  ];
}

function normalizedQueryTerms(question, sources) {
  const normalizedQuestion = question
    .normalize("NFKC")
    .toLocaleLowerCase("en-US");
  let attributedQuestion = normalizedQuestion;
  for (const source of sources) {
    const preacher = source.metadata?.preacher;
    if (typeof preacher !== "string" || !preacher.trim()) continue;
    const escapedPreacher = preacher
      .normalize("NFKC")
      .toLocaleLowerCase("en-US")
      .replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    const attribution = new RegExp(
      `\\baccording\\s+to\\s+${escapedPreacher}(?:['’]s)?\\s+(?:(?:approved|the)\\s+)*(?:teaching|sermon|message)\\b`,
      "gu",
    );
    attributedQuestion = attributedQuestion.replace(attribution, " ");
  }
  const normalized = attributedQuestion
    .replace(/\baccording\s+to\b/gu, " ")
    .replace(/\btell\s+(?:me|us)\s+more\s+about\b/gu, " ")
    .replace(
      /\b(?:does|did|do|is|was)\s+(?:the\s+)?(?:sermon|teaching|message|text|passage)\s+(?:call|say|describe|define|give|connect)\b/gu,
      " ",
    );
  return termsIn(normalized).filter((term) => !QUERY_FILLERS.has(term));
}

function sourceFingerprint(sources) {
  const digest = createHash("sha256");
  digest.update(MODEL_VERSION);
  for (const source of sources) {
    digest.update("\0");
    digest.update(source.metadata.id);
    for (const passage of source.passages) {
      digest.update("\0");
      digest.update(passage);
    }
  }
  return digest.digest("hex");
}

function isWithin(parent, candidate) {
  const pathFromParent = relative(parent, candidate);
  return (
    pathFromParent === "" ||
    (pathFromParent !== ".." &&
      !pathFromParent.startsWith(`..${sep}`) &&
      !isAbsolute(pathFromParent))
  );
}

function normalizeVector(vector) {
  let magnitude = 0;
  for (const value of vector.values()) magnitude += value * value;
  magnitude = Math.sqrt(magnitude);
  if (magnitude === 0) return new Map();
  return new Map([...vector].map(([term, value]) => [term, value / magnitude]));
}

function buildEmbeddings(sources) {
  const documents = [];
  const documentFrequency = new Map();
  for (const [sourceIndex, source] of sources.entries()) {
    for (const [passageIndex, passage] of source.passages.entries()) {
      const terms = termsIn(getPassageBody(source, passageIndex));
      if (terms.length === 0) continue;
      const counts = new Map();
      for (const term of terms) counts.set(term, (counts.get(term) ?? 0) + 1);
      for (const term of counts.keys()) {
        documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
      }
      documents.push({ sourceIndex, passageIndex, passage, terms, counts });
    }
  }
  if (documents.length === 0) throw new Error("No searchable approved passages to embed.");

  const documentVectors = documents.map((document) => {
    const vector = new Map();
    for (const [term, count] of document.counts) {
      const inverseFrequency =
        Math.log(1 + documents.length / (1 + documentFrequency.get(term)));
      vector.set(term, (1 + Math.log(count)) * inverseFrequency);
    }
    return normalizeVector(vector);
  });

  const termContexts = new Map();
  for (const [documentIndex, document] of documents.entries()) {
    for (const term of document.counts.keys()) {
      const profile = termContexts.get(term) ?? new Map();
      for (const [contextTerm, value] of documentVectors[documentIndex]) {
        profile.set(contextTerm, (profile.get(contextTerm) ?? 0) + value);
      }
      termContexts.set(term, profile);
    }
  }
  const termVectors = new Map(
    [...termContexts].map(([term, vector]) => [term, normalizeVector(vector)]),
  );

  return {
    documents: documents.map((document, index) => ({
      sourceIndex: document.sourceIndex,
      passageIndex: document.passageIndex,
      vector: [...documentVectors[index]],
      termSet: [...document.counts.keys()],
    })),
    termVectors: [...termVectors].map(([term, vector]) => [term, [...vector]]),
  };
}

function validCache(cache, fingerprint, sources) {
  return (
    cache &&
    cache.modelVersion === MODEL_VERSION &&
    cache.sourceFingerprint === fingerprint &&
    Array.isArray(cache.documents) &&
    cache.documents.length > 0 &&
    Array.isArray(cache.termVectors) &&
    cache.documents.every(
      (document) =>
        Number.isInteger(document.sourceIndex) &&
        sources[document.sourceIndex] &&
        Number.isInteger(document.passageIndex) &&
        typeof sources[document.sourceIndex].passages[document.passageIndex] === "string" &&
        !Object.hasOwn(document, "passage") &&
        Array.isArray(document.vector) &&
        Array.isArray(document.termSet),
    ) &&
    cache.termVectors.every(
      ([term, vector]) =>
        typeof term === "string" &&
        Array.isArray(vector) &&
        vector.every(
          ([dimension, value]) =>
            typeof dimension === "string" && Number.isFinite(value),
        ),
    )
  );
}

async function loadOrBuildEmbeddings(sources, cachePath) {
  const fingerprint = sourceFingerprint(sources);
  let cacheStatus = "miss";
  try {
    const cache = JSON.parse(await readFile(cachePath, "utf8"));
    if (validCache(cache, fingerprint, sources)) {
      return { model: cache, cacheStatus: "hit", fingerprint };
    }
    cacheStatus = "invalidated";
  } catch (error) {
    if (error.code !== "ENOENT") cacheStatus = "invalidated";
  }

  const model = buildEmbeddings(sources);
  let cacheWriteError;
  const temporaryPath = `${cachePath}.${process.pid}.tmp`;
  try {
    await mkdir(dirname(cachePath), { recursive: true });
    await writeFile(
      temporaryPath,
      JSON.stringify({
        modelVersion: MODEL_VERSION,
        sourceFingerprint: fingerprint,
        ...model,
      }),
      "utf8",
    );
    await rename(temporaryPath, cachePath);
  } catch (error) {
    cacheStatus = "write_failed";
    cacheWriteError = error.message;
    try {
      await rm(temporaryPath, { force: true });
    } catch (cleanupError) {
      cacheWriteError += `; temporary cache cleanup failed: ${cleanupError.message}`;
    }
  }
  return {
    model: { modelVersion: MODEL_VERSION, sourceFingerprint: fingerprint, ...model },
    cacheStatus,
    fingerprint,
    cacheWriteError,
  };
}

function cosineSimilarity(left, right) {
  let dot = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;
  for (const value of left.values()) leftMagnitude += value * value;
  for (const value of right.values()) rightMagnitude += value * value;
  for (const [term, value] of left) dot += value * (right.get(term) ?? 0);
  const denominator = Math.sqrt(leftMagnitude * rightMagnitude);
  return denominator === 0 ? 0 : dot / denominator;
}

function makeQuestionVector(question, termVectors, sources) {
  const terms = normalizedQueryTerms(question, sources);
  const vector = new Map();
  let knownTermCount = 0;
  for (const term of terms) {
    const profile = termVectors.get(term);
    if (!profile) continue;
    knownTermCount += 1;
    for (const [contextTerm, weight] of profile) {
      vector.set(contextTerm, (vector.get(contextTerm) ?? 0) + weight);
    }
  }
  return {
    terms,
    vector: normalizeVector(vector),
    knownTermCount,
  };
}

function candidateKey(sourceId, passage) {
  return `${sourceId}\0${passage}`;
}

function structuredResults(source, passageIndexes, candidateOrigin) {
  return passageIndexes.map((passageIndex) => ({
    passage: source.passages[passageIndex],
    source: { ...source.metadata },
    score: 1,
    keywordScore: null,
    semanticSimilarity: null,
    lexicalCoverage: null,
    candidateOrigins: [candidateOrigin],
    keywordRank: null,
    semanticRank: null,
    fusedScore: 0,
    supportStatus: "candidate_only",
    passageIndex,
  }));
}

function selectStructuredPassageIndexes(source, passageIndexes, maxResults) {
  const structure = source.passageStructure;
  if (!Array.isArray(structure) || structure.length !== source.passages.length) {
    return passageIndexes.slice(0, maxResults);
  }

  const segments = new Map();
  for (const passageIndex of passageIndexes) {
    const item = structure[passageIndex];
    const segment = segments.get(item.segmentId) ?? {
      level: item.level,
      heading: item.heading,
      firstPassageIndex: passageIndex,
      passageIndexes: [],
    };
    segment.passageIndexes.push(passageIndex);
    segments.set(item.segmentId, segment);
  }

  const orderedSegments = [...segments.values()].sort(
    (left, right) =>
      left.firstPassageIndex - right.firstPassageIndex,
  );
  const selectedIndexes = [];
  const add = (passageIndex) => {
    if (
      passageIndex !== undefined &&
      !selectedIndexes.includes(passageIndex) &&
      selectedIndexes.length < maxResults
    ) {
      selectedIndexes.push(passageIndex);
    }
  };

  const bodyWordCount = (passageIndex) =>
    getPassageBody(source, passageIndex)
      .trim()
      .split(/\s+/u)
      .filter(Boolean).length;
  const substantiveBySegment = orderedSegments.map((segment) => {
    const minimumWords = segment.heading ? 8 : 12;
    return {
      ...segment,
      substantiveIndexes: segment.passageIndexes.filter(
        (passageIndex) => bodyWordCount(passageIndex) >= minimumWords,
      ),
    };
  });
  const representativeIndexes = substantiveBySegment.map((segment) => {
    const narrativeIndex = segment.substantiveIndexes.find((passageIndex) => {
      const body = getPassageBody(source, passageIndex).trim();
      return !/^(?:>\s*|(?:text|scripture):\s*|[“"‘])/iu.test(body);
    });
    return narrativeIndex ?? segment.substantiveIndexes[0];
  });
  const responseQuoteIndexes = substantiveBySegment
    .filter((segment) =>
      /\b(?:answer|respond|response|reply)\b/iu.test(segment.heading),
    )
    .map((segment) =>
      segment.substantiveIndexes.find((passageIndex) =>
        /^(?:>\s*|[“"‘])/u.test(
          getPassageBody(source, passageIndex).trim(),
        ),
      ),
    )
    .filter((passageIndex) => passageIndex !== undefined);
  const terminalIndexes = passageIndexes
    .slice(-3)
    .filter((passageIndex) => bodyWordCount(passageIndex) > 0);
  const reservedIndexes = new Set([
    ...responseQuoteIndexes,
    ...terminalIndexes,
  ]);
  const representativeLimit = Math.max(
    0,
    maxResults - reservedIndexes.size,
  );

  for (const passageIndex of representativeIndexes) {
    if (
      passageIndex !== undefined &&
      selectedIndexes.length < representativeLimit
    ) {
      add(passageIndex);
    }
  }

  for (const passageIndex of responseQuoteIndexes) add(passageIndex);
  for (const passageIndex of terminalIndexes) add(passageIndex);

  for (const segment of substantiveBySegment) {
    for (const passageIndex of segment.substantiveIndexes) add(passageIndex);
  }

  return selectedIndexes;
}

function documentOverviewResults(source, maxResults) {
  const passageIndexes = source.passages.map((_, index) => index);
  return structuredResults(
    source,
    selectStructuredPassageIndexes(source, passageIndexes, maxResults),
    "document_structure",
  );
}

function sectionOverviewResults(question, sources) {
  const queryTerms = normalizedQueryTerms(question, sources);
  if (queryTerms.length === 0) return undefined;

  const sections = new Map();
  for (const source of sources) {
    if (!Array.isArray(source.passageStructure)) continue;
    for (const item of source.passageStructure) {
      if (!item.sectionHeading) continue;
      const key = `${source.metadata.id}\0${item.sectionId}`;
      sections.set(key, {
        source,
        sectionId: item.sectionId,
        heading: item.sectionHeading,
      });
    }
  }

  const matches = [...sections.values()]
    .map((section) => {
      const headingTerms = new Set(termsIn(section.heading));
      const matchedTermCount = queryTerms.filter((term) =>
        headingTerms.has(term) ||
        (term.endsWith("s") && headingTerms.has(term.slice(0, -1))),
      ).length;
      return {
        ...section,
        matchedTermCount,
        coverage: matchedTermCount / queryTerms.length,
      };
    })
    .filter((section) => section.coverage >= 0.5)
    .sort(
      (left, right) =>
        right.coverage - left.coverage ||
        right.matchedTermCount - left.matchedTermCount,
    );

  if (matches.length === 0) return undefined;
  if (
    matches.length > 1 &&
    matches[0].coverage === matches[1].coverage &&
    matches[0].matchedTermCount === matches[1].matchedTermCount
  ) {
    return undefined;
  }

  const match = matches[0];
  const passageIndexes = match.source.passageStructure.flatMap(
    (item, index) => item.sectionId === match.sectionId ? [index] : [],
  );
  return structuredResults(
    match.source,
    selectStructuredPassageIndexes(
      match.source,
      passageIndexes,
      OVERVIEW_RESULT_LIMIT,
    ),
    "section_structure",
  );
}

function specificResponseResults(question, sources) {
  const responseTerms = new Set([
    "answer",
    "reaction",
    "respond",
    "response",
    "responded",
    "responds",
    "reply",
  ]);
  const queryTerms = normalizedQueryTerms(question, sources).filter(
    (term) => !responseTerms.has(term),
  );
  if (
    queryTerms.length === 0 ||
    !/\b(?:answer|react|respond|response|reply)\b/iu.test(question)
  ) {
    return undefined;
  }

  const sections = new Map();
  for (const source of sources) {
    if (!Array.isArray(source.passageStructure)) continue;
    for (const [passageIndex, item] of source.passageStructure.entries()) {
      const key = `${source.metadata.id}\0${item.segmentId}`;
      const segment = sections.get(key) ?? {
        source,
        sectionId: item.sectionId,
        segmentId: item.segmentId,
        heading: item.heading,
        passageIndexes: [],
        firstPassageIndex: passageIndex,
      };
      segment.passageIndexes.push(passageIndex);
      sections.set(key, segment);
    }
  }

  const headingTermsBySegment = [...sections.values()].map(
    (segment) => new Set(termsIn(segment.heading)),
  );
  const headingFrequency = new Map();
  for (const segment of sections.values()) {
    const headingTerms = new Set(termsIn(segment.heading));
    for (const term of headingTerms) {
      headingFrequency.set(term, (headingFrequency.get(term) ?? 0) + 1);
    }
  }

  const topics = [...sections.values()]
    .map((segment) => {
      const headingTerms = new Set(termsIn(segment.heading));
      const matchedTermScore = queryTerms.reduce((score, term) => {
        const frequency = headingFrequency.get(term) ?? 0;
        const weight =
          1 + Math.log((headingTermsBySegment.length + 1) / (frequency + 1));
        if (headingTerms.has(term)) return score + weight;
        if (
          headingTerms.has(`${term}s`) ||
          (term.endsWith("s") && headingTerms.has(term.slice(0, -1)))
        ) {
          return score + weight / 2;
        }
        return score;
      }, 0);
      return {
        ...segment,
        matchedTermScore,
        responseHeading:
          /\b(?:answer|respond|response|reply)\b/iu.test(segment.heading),
      };
    })
    .filter(
      (segment) => segment.matchedTermScore > 0 && !segment.responseHeading,
    )
    .sort(
      (left, right) =>
        right.matchedTermScore - left.matchedTermScore ||
        left.firstPassageIndex - right.firstPassageIndex,
    );
  if (topics.length === 0) return undefined;
  if (
    topics.length > 1 &&
    topics[0].matchedTermScore === topics[1].matchedTermScore
  ) {
    return undefined;
  }

  const topic = topics[0];
  const segments = [...sections.values()]
    .filter(
      (segment) =>
        segment.source.metadata.id === topic.source.metadata.id &&
        segment.sectionId === topic.sectionId
    )
    .sort((left, right) => left.firstPassageIndex - right.firstPassageIndex);
  const topicPosition = segments.findIndex(
    (segment) => segment.segmentId === topic.segmentId,
  );
  const nextPrimaryPosition = segments.findIndex(
    (segment, index) =>
      index > topicPosition &&
      /^\d+[.)]\s/u.test(segment.heading),
  );
  const endPosition = nextPrimaryPosition < 0
    ? segments.length
    : nextPrimaryPosition;
  const responseSegment = segments
    .slice(topicPosition + 1, endPosition)
    .find((segment) => /\b(?:answer|respond|response|reply)\b/iu.test(segment.heading));
  if (!responseSegment) return undefined;

  const passageIndexes = [
    ...responseSegment.passageIndexes,
    ...topic.passageIndexes,
  ];
  return structuredResults(
    topic.source,
    passageIndexes.slice(0, 3),
    "structured_response",
  );
}

function retrieveIntentEvidence(
  sources,
  question,
  options,
  { semanticStatus, modelVersion, cacheStatus },
) {
  const intent = classifyQuestionIntent(question, sources);
  if (intent.type === "document_overview") {
    const selectedSource =
      intent.source ??
      (intent.generic ? mostRecentSource(sources) : undefined);
    if (!selectedSource) {
      return {
        abstained: true,
        reason: intent.generic
          ? "ambiguous_document_overview"
          : "document_title_not_found",
        message:
          "Name the approved teaching you would like an overview of.",
        semanticStatus,
        modelVersion,
        cacheStatus,
        intent: intent.type,
        results: [],
      };
    }
    const results = documentOverviewResults(
      selectedSource,
      options.maxResults ?? OVERVIEW_RESULT_LIMIT,
    );
    return {
      abstained: results.length === 0,
      reason: results.length === 0 ? "empty_document" : undefined,
      message: "Retrieved overview passages are evidence candidates, not verified answers.",
      semanticStatus,
      modelVersion,
      cacheStatus,
      intent: intent.type,
      results,
    };
  }

  const responseEvidence = specificResponseResults(question, sources);
  if (responseEvidence?.length) {
    return {
      abstained: false,
      message: "Retrieved response passages are evidence candidates, not verified answers.",
      semanticStatus,
      modelVersion,
      cacheStatus,
      intent: "specific_detail",
      results: responseEvidence,
    };
  }

  if (intent.type === "section_overview") {
    const results = sectionOverviewResults(question, sources);
    if (results?.length) {
      return {
        abstained: false,
        message: "Retrieved section passages are evidence candidates, not verified answers.",
        semanticStatus,
        modelVersion,
        cacheStatus,
        intent: intent.type,
        results,
      };
    }
  }
  return undefined;
}

function hasScopeEvidence(question, passage) {
  const passageTerms = new Set(termsIn(passage));
  const questionTerms = termsIn(question);
  if (
    /\b(?:how\s+many|what\s+number|how\s+much)\b/iu.test(question) &&
    ![...passageTerms].some(
      (term) => /^\d+$/u.test(term) || NUMBER_WORDS.has(term),
    )
  ) {
    return false;
  }
  for (const [index, term] of questionTerms.entries()) {
    if (!CRITICAL_TERMS.has(term)) continue;
    if (!passageTerms.has(term)) return false;
    const anchor = questionTerms
      .slice(index + 1)
      .find(
        (nextTerm) =>
          !CRITICAL_TERMS.has(nextTerm) &&
          !SCOPE_ANCHOR_STOP_WORDS.has(nextTerm),
      );
      if (anchor && !passageTerms.has(anchor)) return false;
      const anchors = questionTerms
        .slice(index + 1)
        .filter(
          (nextTerm) =>
            !CRITICAL_TERMS.has(nextTerm) &&
            !SCOPE_ANCHOR_STOP_WORDS.has(nextTerm),
        )
        .slice(0, 2);
      if (anchors.length === 0) continue;
      const supportingClause = passage
        .split(/[.!?;:]+/u)
        .some((clause) => {
          const clauseTerms = new Set(termsIn(clause));
          return (
            clauseTerms.has(term) &&
            anchors.every((anchorTerm) => clauseTerms.has(anchorTerm))
          );
        });
      if (!supportingClause) return false;
  }
  return true;
}

function passagesAreNearDuplicates(left, right) {
  const leftTerms = new Set(termsIn(left));
  const rightTerms = new Set(termsIn(right));
  if (leftTerms.size === 0 || rightTerms.size === 0) return false;
  const intersectionSize = [...leftTerms].filter((term) =>
    rightTerms.has(term),
  ).length;
  const unionSize = leftTerms.size + rightTerms.size - intersectionSize;
  return intersectionSize / unionSize >= 0.85;
}

export function findEvaluativeSupplements({
  primaryResults,
  expandedResults,
  sources,
  minSemanticSimilarity,
  minSemanticLexicalCoverage,
  maxSupplements = 3,
}) {
  if (maxSupplements <= 0) return [];
  const representedSources = new Set(primaryResults.map((item) => item.source.id));
  const selected = [];
  for (const item of expandedResults) {
    if (
      !representedSources.has(item.source.id) ||
      typeof item.semanticSimilarity !== "number" ||
      item.semanticSimilarity < minSemanticSimilarity ||
      typeof item.lexicalCoverage !== "number" ||
      item.lexicalCoverage < minSemanticLexicalCoverage ||
      [...primaryResults, ...selected].some(
        (existing) =>
          existing.source.id === item.source.id &&
          existing.passage === item.passage,
      )
    ) {
      continue;
    }

    const source = sources.find(
      (candidate) => candidate.metadata.id === item.source.id,
    );
    const passageIndex = source?.passages.indexOf(item.passage) ?? -1;
    if (!source || passageIndex < 0) continue;

    const body = getPassageBody(source, passageIndex);
    const nearDuplicate = [...primaryResults, ...selected].some((existing) => {
      if (existing.source.id !== item.source.id) return false;
      const existingSource = sources.find(
        (candidate) => candidate.metadata.id === existing.source.id,
      );
      const existingIndex =
        existingSource?.passages.indexOf(existing.passage) ?? -1;
      return (
        existingIndex >= 0 &&
        passagesAreNearDuplicates(
          getPassageBody(existingSource, existingIndex),
          body,
        )
      );
    });
    if (nearDuplicate) continue;

    selected.push(item);
    if (selected.length >= maxSupplements) break;
  }
  return selected;
}

export function selectEvaluativeSupplements({
  primaryResults,
  expansionResults,
  sources,
  minSemanticSimilarity,
  minSemanticLexicalCoverage,
  maxResults,
  maxSupplements = 3,
}) {
  const capacity = Math.min(
    maxSupplements,
    Math.max(0, maxResults - primaryResults.length),
  );
  const selected = [];
  for (const expandedResults of expansionResults) {
    if (selected.length >= capacity) break;
    selected.push(
      ...findEvaluativeSupplements({
        primaryResults: [...primaryResults, ...selected],
        expandedResults,
        sources,
        minSemanticSimilarity,
        minSemanticLexicalCoverage,
        maxSupplements: 1,
      }),
    );
  }
  return selected;
}

function lexicalCoverage(questionTerms, passageTerms) {
  if (questionTerms.length === 0) return 0;
  const matches = questionTerms.filter((term) => passageTerms.has(term)).length;
  return matches / questionTerms.length;
}

function createKeywordOnlyRetriever(sources, reason, error) {
  return {
    semanticStatus: "unavailable",
    semanticError: error,
    cacheStatus: "disabled",
    retrieve(question, options = {}) {
      const structured = retrieveIntentEvidence(sources, question, options, {
        semanticStatus: "unavailable",
        modelVersion: MODEL_VERSION,
        cacheStatus: "disabled",
      });
      if (structured) {
        return {
          ...structured,
          semanticError: error,
          fallbackReason: reason,
        };
      }
      const result = retrieveRefinedPassages(sources, question, options);
      const scopedResults = result.results.filter((item) => {
        const source = sources.find(
          (candidate) => candidate.metadata.id === item.source.id,
        );
        const passageIndex = source?.passages.indexOf(item.passage) ?? -1;
        return (
          source !== undefined &&
          passageIndex >= 0 &&
          hasScopeEvidence(
            question,
            getPassageBody(source, passageIndex),
          )
        );
      });
      const scopeRejectedAll =
        result.results.length > 0 && scopedResults.length === 0;
      return {
        ...result,
        abstained: scopedResults.length === 0,
        reason: scopeRejectedAll
          ? "insufficient_scope_evidence"
          : result.reason,
        message: scopeRejectedAll
          ? "No sufficiently relevant approved passage was found."
          : result.message,
        semanticStatus: "unavailable",
        semanticError: error,
        fallbackReason: reason,
        results: scopedResults.map((item) => ({
          ...item,
          keywordScore: item.score,
          semanticSimilarity: null,
          candidateOrigins: ["keyword"],
          supportStatus: "candidate_only",
        })),
      };
    },
  };
}

export async function createHybridRetriever(
  sources,
  {
    cachePath = DEFAULT_CACHE_PATH,
    minSemanticSimilarity = 0.42,
    minSemanticLexicalCoverage = 0.25,
    maxResults = DEFAULT_SEARCH_OPTIONS.maxResults,
    candidateLimit = 12,
  } = {},
) {
  if (typeof cachePath !== "string" || !cachePath.trim()) {
    throw new TypeError("Hybrid embedding cache path must be a non-empty string.");
  }
  const resolvedCachePath = resolve(/*turbopackIgnore: true*/ cachePath);
  if (
    [resolve(DEFAULT_PROJECT_ROOT, "public"), resolve(DEFAULT_PROJECT_ROOT, "src")].some(
      (directory) => isWithin(directory, resolvedCachePath),
    )
  ) {
    throw new TypeError("Hybrid embedding cache must be outside public/ and src/.");
  }
  if (
    typeof minSemanticSimilarity !== "number" ||
    minSemanticSimilarity < 0 ||
    minSemanticSimilarity > 1 ||
    typeof minSemanticLexicalCoverage !== "number" ||
    minSemanticLexicalCoverage < 0 ||
    minSemanticLexicalCoverage > 1 ||
    !Number.isInteger(maxResults) ||
    maxResults < 1 ||
    !Number.isInteger(candidateLimit) ||
    candidateLimit < 1
  ) {
    throw new TypeError(
      "Hybrid retrieval options contain invalid thresholds or result limits.",
    );
  }
  if (!Array.isArray(sources) || sources.length === 0) {
    return createKeywordOnlyRetriever(
      sources,
      "no_approved_sources",
      "No approved source passages were provided for local embedding.",
    );
  }
  try {
    const { model, cacheStatus, fingerprint, cacheWriteError } =
      await loadOrBuildEmbeddings(sources, resolvedCachePath);
    const termVectors = new Map(
      model.termVectors.map(([term, vector]) => [term, new Map(vector)]),
    );
    const documentVectors = model.documents.map((document) => ({
      ...document,
      passage: sources[document.sourceIndex].passages[document.passageIndex],
      vector: new Map(document.vector),
      termSet: new Set(document.termSet),
    }));

    const retriever = {
      semanticStatus: "active",
      modelVersion: MODEL_VERSION,
      cacheStatus,
      cacheWriteError,
      sourceFingerprint: fingerprint,
      retrieve(question, options = {}) {
        const {
          [EVALUATIVE_EXPANSION]: evaluativeExpansion = false,
          ...queryOptions
        } = options;
        const intent = classifyQuestionIntent(question, sources);
        const structured = retrieveIntentEvidence(sources, question, queryOptions, {
          semanticStatus: "active",
          modelVersion: MODEL_VERSION,
          cacheStatus,
        });
        if (structured) return structured;

        const refined = retrieveRefinedPassages(sources, question, {
          ...queryOptions,
          maxResults: Math.max(
            candidateLimit,
            queryOptions.maxResults ??
              (intent.type === "section_overview" ? 12 : 0),
          ),
        });
        const { terms, vector: questionVector, knownTermCount } =
          makeQuestionVector(question, termVectors, sources);
        const definitionFocusTerm = getDefinitionFocusTerm(question, sources);
        const definitionEvidenceRequired =
          requiresDefinitionEvidence(question);
        const semanticEnabled = questionVector.size > 0;
        const rankedSemantic = semanticEnabled
          ? documentVectors
              .map((document) => ({
                document,
                semanticSimilarity: cosineSimilarity(
                  questionVector,
                  document.vector,
                ),
                lexicalCoverage: lexicalCoverage(terms, document.termSet),
                definitionMatch: hasDefinitionEvidence(
                  definitionFocusTerm,
                  document.passage,
                ),
                scopeEvidence: hasScopeEvidence(
                  question,
                  getPassageBody(
                    sources[document.sourceIndex],
                    document.passageIndex,
                  ),
                ),
              }))
              .filter(
                (candidate) =>
                  candidate.scopeEvidence &&
                  isSectionContextRelevant(
                    question,
                    candidate.document.passage,
                    sources,
                  ) &&
                  (!definitionEvidenceRequired ||
                    candidate.definitionMatch) &&
                  candidate.semanticSimilarity >= minSemanticSimilarity &&
                  candidate.lexicalCoverage >= minSemanticLexicalCoverage,
              )
              .sort(
                (left, right) =>
                  Number(right.definitionMatch) -
                    Number(left.definitionMatch) ||
                  right.semanticSimilarity - left.semanticSimilarity ||
                  right.lexicalCoverage - left.lexicalCoverage ||
                  left.document.sourceIndex - right.document.sourceIndex ||
                  left.document.passageIndex - right.document.passageIndex,
              )
              .slice(0, candidateLimit)
          : [];

        const rankedCandidates = new Map();
        const addCandidate = (key, entry, origin, rank) => {
          const current = rankedCandidates.get(key) ?? {
            entry,
            keywordRank: null,
            semanticRank: null,
            keywordScore: null,
            semanticSimilarity: null,
            lexicalCoverage: null,
            definitionMatch: hasDefinitionEvidence(
              definitionFocusTerm,
              entry.passage,
            ),
            origins: new Set(),
          };
          current.origins.add(origin);
          if (origin === "keyword") {
            current.keywordRank = rank;
            current.keywordScore = entry.score;
          } else {
            current.semanticRank = rank;
            current.semanticSimilarity = entry.semanticSimilarity;
            current.lexicalCoverage = entry.lexicalCoverage;
            current.definitionMatch = hasDefinitionEvidence(
              definitionFocusTerm,
              entry.passage,
            );
          }
          rankedCandidates.set(key, current);
        };

        for (const [index, result] of refined.results.entries()) {
          const source = sources.find(
            (item) => item.metadata.id === result.source.id,
          );
          const passageIndex = source?.passages.indexOf(result.passage) ?? -1;
          if (
            !source ||
            passageIndex < 0 ||
            !hasScopeEvidence(
              question,
              getPassageBody(source, passageIndex),
            )
          ) {
            continue;
          }
          addCandidate(
            candidateKey(result.source.id, result.passage),
            { ...result, source: { ...result.source } },
            "keyword",
            index + 1,
          );
        }
        for (const [index, candidate] of rankedSemantic.entries()) {
          const { document } = candidate;
          const source = sources[document.sourceIndex];
          addCandidate(
            candidateKey(source.metadata.id, document.passage),
            {
              passage: document.passage,
              source: { ...source.metadata },
              retrievalContext:
                refined.results.find(
                  (result) =>
                    result.source.id === source.metadata.id &&
                    result.passage === document.passage,
                )?.retrievalContext,
              score: candidate.semanticSimilarity,
              semanticSimilarity: candidate.semanticSimilarity,
              lexicalCoverage: candidate.lexicalCoverage,
            },
            "semantic",
            index + 1,
          );
        }

        const results = [...rankedCandidates.values()]
          .map((candidate) => ({
            ...candidate.entry,
            keywordScore: candidate.keywordScore,
            semanticSimilarity: candidate.semanticSimilarity,
            lexicalCoverage: candidate.lexicalCoverage,
            definitionMatch: candidate.definitionMatch,
            candidateOrigins: [...candidate.origins].sort(),
            keywordRank: candidate.keywordRank,
            semanticRank: candidate.semanticRank,
            fusedScore:
              (candidate.keywordRank === null
                ? 0
                : 1 / (RRF_CONSTANT + candidate.keywordRank)) +
              (candidate.semanticRank === null
                ? 0
                : 1 / (RRF_CONSTANT + candidate.semanticRank)),
            supportStatus: "candidate_only",
          }))
          .filter(
            (candidate) =>
              sources.some(
                (source) =>
                  source.metadata.id === candidate.source.id &&
                  source.passages.includes(candidate.passage),
              ),
          )
          .sort(
            (left, right) =>
              Number(right.definitionMatch) -
                Number(left.definitionMatch) ||
              right.fusedScore - left.fusedScore ||
              (right.keywordScore ?? -1) - (left.keywordScore ?? -1) ||
              (right.semanticSimilarity ?? -1) -
                (left.semanticSimilarity ?? -1) ||
              left.source.id.localeCompare(right.source.id) ||
              left.passage.localeCompare(right.passage),
          )
          .slice(
            0,
            queryOptions.maxResults ??
              (intent.type === "section_overview"
                ? 12
                : getFocusedResultLimit(question, maxResults)),
          )
          .map((candidate) => {
            const result = { ...candidate };
            delete result.definitionMatch;
            return result;
          });

        const abstained = results.length === 0;
        const result = {
          abstained,
          reason: abstained
            ? semanticEnabled
              ? "below_hybrid_relevance_threshold"
              : refined.reason ?? "no_semantic_query_terms"
            : undefined,
          message: abstained
            ? "No sufficiently relevant approved passage was found."
            : "Retrieved passages are evidence candidates, not verified answers.",
          semanticStatus: "active",
          modelVersion: MODEL_VERSION,
          cacheStatus,
          intent: intent.type,
          knownSemanticQueryTerms: knownTermCount,
          results,
        };

        const expansionQuestions =
          !evaluativeExpansion && !result.abstained &&
          intent.type === "specific_detail"
            ? getEvaluativeQueryExpansions(question)
            : [];
        if (expansionQuestions.length === 0) return result;

        const resultLimit =
          Math.min(
            EVALUATIVE_RESULT_LIMIT,
            queryOptions.maxResults ?? EVALUATIVE_RESULT_LIMIT,
          );
        const remainingCapacity = resultLimit - results.length;
        if (remainingCapacity <= 0) return result;

        const expansionResults = [];
        for (const expansionQuestion of expansionQuestions) {
          if (expansionResults.length >= 4) break;
          const expanded = retriever.retrieve(expansionQuestion, {
            maxResults: candidateLimit,
            [EVALUATIVE_EXPANSION]: true,
          });
          expansionResults.push(expanded.results);
        }
        const supplements = selectEvaluativeSupplements({
          primaryResults: results,
          expansionResults,
          sources,
          minSemanticSimilarity,
          minSemanticLexicalCoverage,
          maxResults: resultLimit,
          maxSupplements: EVALUATIVE_SUPPLEMENT_LIMIT,
        });
        if (supplements.length === 0) return result;

        return {
          ...result,
          results: [...results, ...supplements],
        };
      },
    };
    return retriever;
  } catch (error) {
    return createKeywordOnlyRetriever(
      sources,
      "embedding_initialization_failed",
      error instanceof Error ? error.message : String(error),
    );
  }
}
