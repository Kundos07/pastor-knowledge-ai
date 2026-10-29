import {
  DEFAULT_SEARCH_OPTIONS,
  getPassageBody,
  KnowledgeError,
  loadApprovedSources,
  tokenizeSearchText,
} from "./knowledge-retrieval.mjs";
import { getFocusedResultLimit } from "./knowledge-query-intent.mjs";

const preservedCriticalTerms = new Set([
  "all",
  "automatically",
  "no",
  "nor",
  "not",
  "only",
]);
const queryFillers = new Set([
  "connect",
  "connected",
  "define",
  "defined",
  "defines",
  "definition",
  "explain",
  "explained",
  "explains",
  "give",
  "heading",
  "may",
  "mean",
  "meaning",
  "means",
  "message",
  "people",
  "person",
  "presented",
  "quotation",
  "quoted",
  "said",
  "say",
  "says",
  "somebody",
  "someone",
  "speaker",
  "teaching",
  "words",
]);
const reviewedPhraseEquivalences = [
  {
    triggers: ["believer", "receive", "mercy"],
    aliases: { believer: ["anyone"] },
  },
  {
    triggers: ["contrasted", "pity", "sympathy"],
    aliases: { contrasted: ["merely"] },
  },
  {
    triggers: ["respond", "others"],
    aliases: { respond: ["show", "express"], others: ["mercy"] },
  },
  {
    triggers: ["throughout", "life"],
    aliases: { throughout: ["all", "day", "days"] },
  },
  {
    triggers: ["sequence"],
    aliases: { sequence: ["first", "then"] },
  },
  {
    triggers: ["five", "challenges", "builders", "face"],
    aliases: {
      five: ["1", "2", "3", "4", "5"],
      challenges: ["challenge"],
      builders: ["builder", "rebuilder"],
      face: ["expect"],
    },
  },
  {
    triggers: ["rebuilder", "respond", "opposition"],
    aliases: { respond: ["response", "responded"] },
  },
];
const reviewedLexicalEquivalences = [
  new Set([
    "anybody",
    "anyone",
    "human",
    "individual",
    "people",
    "person",
    "persons",
    "somebody",
    "someone",
  ]),
  new Set(["builder", "builders", "rebuilder", "rebuilders"]),
];

export const REFINED_SEARCH_OPTIONS = Object.freeze({
  ...DEFAULT_SEARCH_OPTIONS,
  minScore: 0.9,
});

function getInflectionVariants(term) {
  const variants = new Set([term]);
  if (term.length < 4 || !/^\p{L}+$/u.test(term)) return variants;

  if (term.endsWith("tion") || term.endsWith("sion")) {
    const stem = term.slice(0, -3);
    variants.add(stem);
    if (stem.endsWith("t")) variants.add(`${stem}e`);
  }
  if (term.endsWith("ies")) {
    variants.add(`${term.slice(0, -3)}y`);
  }
  if (term.length >= 5 && term.endsWith("ied")) {
    variants.add(`${term.slice(0, -3)}y`);
  }
  if (term.endsWith("ing")) {
    const stem = term.slice(0, -3);
    variants.add(stem);
    if (stem.length > 1) variants.add(`${stem}e`);
    if (
      stem.length > 2 &&
      stem.at(-1) === stem.at(-2) &&
      !/[aeiou]/u.test(stem.at(-1))
    ) {
      variants.add(stem.slice(0, -1));
    }
  }
  if (term.endsWith("ed")) {
    const stem = term.slice(0, -2);
    variants.add(stem);
    variants.add(`${stem}e`);
    if (
      stem.length > 2 &&
      stem.at(-1) === stem.at(-2) &&
      !/[aeiou]/u.test(stem.at(-1))
    ) {
      variants.add(stem.slice(0, -1));
    }
  }
  if (term.endsWith("es")) {
    variants.add(term.slice(0, -2));
    variants.add(term.slice(0, -1));
  } else if (
    term.endsWith("s") &&
    !/(?:us|is|ss|se)$/u.test(term)
  ) {
    variants.add(term.slice(0, -1));
  }

  return variants;
}

function normalizeQuestionForSearch(question, sources = []) {
  let normalized = question
    .normalize("NFKC")
    .toLocaleLowerCase("en-US");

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
    normalized = normalized.replace(attribution, " ");
  }

  return normalized
    .replace(/\baccording\s+to\b/gu, " ")
    .replace(/\btell\s+(?:me|us)\s+more\s+about\b/gu, " ")
    .replace(/\bwhat\s+happened\b/gu, "what ")
    .replace(
      /\b(?:does|did|do|is|was)\s+(?:the\s+)?(?:sermon|teaching|message|text|passage)\s+(?:call|say|describe|define|give|connect)\b/gu,
      " ",
    )
    .replace(/\b([\p{L}\p{N}]+)['’]s\s+role\b/gu, "$1")
    .replace(/\brole\s+of\b/gu, " ");
}

function searchTokens(text) {
  const rawTerms =
    text
      .normalize("NFKC")
      .toLocaleLowerCase("en-US")
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  const criticalTerms = rawTerms.filter((term) =>
    preservedCriticalTerms.has(term),
  );
  return [...new Set([...tokenizeSearchText(text), ...criticalTerms])];
}

function getQueryTerms(question, sources) {
  const normalizedQuestion = normalizeQuestionForSearch(question, sources);
  const terms = searchTokens(normalizedQuestion).filter(
    (term) => !queryFillers.has(term),
  );
  const aliases = new Map(
    terms.map((term) => {
      const variants = getInflectionVariants(term);
      for (const equivalence of reviewedLexicalEquivalences) {
        if (equivalence.has(term)) {
          for (const alternative of equivalence) variants.add(alternative);
        }
      }
      return [term, variants];
    }),
  );

  for (const equivalence of reviewedPhraseEquivalences) {
    if (!equivalence.triggers.every((term) => terms.includes(term))) continue;
    for (const [term, alternatives] of Object.entries(equivalence.aliases)) {
      for (const alternative of alternatives) {
        aliases.get(term)?.add(alternative);
      }
    }
  }

  return aliases;
}

function hasDefinitionIntent(question) {
  return (
    /\b(?:explain|describe)\b/iu.test(question) ||
    /\b(?:define|defines|defined)\b/iu.test(question) ||
    /\b(?:meaning|definition)\s+of\b/iu.test(question) ||
    /\bwhat\s+(?:is|are)\b/iu.test(question) ||
    /\bwhat\s+does\b.*\bmean\b/iu.test(question)
  );
}

export function requiresDefinitionEvidence(question) {
  return (
    /\b(?:explain|describe)\s+(?:the\s+)?(?:meaning|definition)\s+of\b/iu.test(
      question,
    ) ||
    /\b(?:define|defines|defined)\b/iu.test(question) ||
    /\bwhat\s+does\b.*\bmean\b/iu.test(question)
  );
}

export function getDefinitionFocusTerm(question, sources) {
  if (!hasDefinitionIntent(question)) return undefined;
  return [...getQueryTerms(question, sources).keys()].at(-1);
}

export function hasDefinitionEvidence(focusTerm, passage) {
  if (!focusTerm) return false;
  const escapedTerm = focusTerm.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(
    `\\b${escapedTerm}(?:['’]s)?\\s+(?:(?:is|are|means|refers\\s+to|represents|consists\\s+of)\\b|[–—:-])`,
    "iu",
  ).test(passage);
}

function passagePositions(passage) {
  const positions = new Map();
  const terms = searchTokens(passage);
  for (const [index, term] of terms.entries()) {
    for (const variant of getInflectionVariants(term)) {
      const termPositions = positions.get(variant) ?? [];
      termPositions.push(index);
      positions.set(variant, termPositions);
    }
  }
  return positions;
}

function hasSectionHeadingEvidence(queryAliases, passage) {
  if (!/^PART\s+\d+\s*:/iu.test(passage)) return true;

  const heading = passage.split(/\r?\n/u, 1)[0];
  const headingPositions = passagePositions(heading);
  return [...queryAliases.values()].some((aliases) =>
    [...aliases].some(
      (term) =>
        term !== "part" &&
        !/^\d+$/u.test(term) &&
        headingPositions.has(term),
    ),
  );
}

export function isSectionContextRelevant(question, passage, sources) {
  return hasSectionHeadingEvidence(
    getQueryTerms(question, sources),
    passage,
  );
}

function getAdjacentAttribution(source, passageIndex) {
  if (passageIndex === 0) return undefined;
  const previous = source.passages[passageIndex - 1];
  if (
    typeof previous !== "string" ||
    previous.length > 180 ||
    !/:\s*$/u.test(previous) ||
    !/\b(?:say|says|said|write|writes|wrote|declare|declares|reveals?|asks?|quotes?|reads?)\b/iu.test(
      previous,
    )
  ) {
    return undefined;
  }
  return previous;
}

function smallestMatchedSpan(queryAliases, positions) {
  const occurrences = [];
  for (const [group, alternatives] of queryAliases.entries()) {
    const groupPositions = new Set(
      [...alternatives].flatMap((term) => positions.get(term) ?? []),
    );
    for (const position of groupPositions) occurrences.push({ group, position });
  }
  occurrences.sort((left, right) => left.position - right.position);
  if (queryAliases.size < 2) return 0;

  const counts = new Map();
  let coveredGroups = 0;
  let start = 0;
  let smallestSpan = Number.POSITIVE_INFINITY;
  for (let end = 0; end < occurrences.length; end += 1) {
    const group = occurrences[end].group;
    const count = counts.get(group) ?? 0;
    counts.set(group, count + 1);
    if (count === 0) coveredGroups += 1;

    while (coveredGroups === queryAliases.size && start <= end) {
      smallestSpan = Math.min(
        smallestSpan,
        occurrences[end].position - occurrences[start].position,
      );
      const startGroup = occurrences[start].group;
      const startCount = counts.get(startGroup);
      if (startCount === 1) {
        counts.delete(startGroup);
        coveredGroups -= 1;
      } else {
        counts.set(startGroup, startCount - 1);
      }
      start += 1;
    }
  }

  return smallestSpan;
}

function isHeading(passage) {
  return /^\s*(?:\d+[.)]\s|[A-Z][A-Z\s’'-]{5,}$)/u.test(passage.trim());
}

function validateOptions(options) {
  const resolved = { ...REFINED_SEARCH_OPTIONS, ...options };
  if (
    typeof resolved.minScore !== "number" ||
    resolved.minScore < 0 ||
    resolved.minScore > 1
  ) {
    throw new KnowledgeError("Minimum relevance score must be between 0 and 1.");
  }
  if (!Number.isInteger(resolved.maxResults) || resolved.maxResults < 1) {
    throw new KnowledgeError("Maximum result count must be a positive integer.");
  }
  return resolved;
}

export function retrieveRefinedPassages(sources, question, options = {}) {
  const settings = validateOptions({
    ...options,
    maxResults:
      options.maxResults ??
      getFocusedResultLimit(
        question,
        REFINED_SEARCH_OPTIONS.maxResults,
      ),
  });
  if (typeof question !== "string" || question.trim() === "") {
    return {
      abstained: true,
      reason: "empty_query",
      message: "Enter a question to search the approved teachings.",
      results: [],
    };
  }

  const queryAliases = getQueryTerms(question, sources);
  if (queryAliases.size === 0) {
    return {
      abstained: true,
      reason: "no_searchable_terms",
      message: "The question has no meaningful searchable terms.",
      results: [],
    };
  }
  if (!Array.isArray(sources) || sources.length === 0) {
    return {
      abstained: true,
      reason: "no_approved_sources",
      message: "No approved teaching passages are available to support an answer.",
      results: [],
    };
  }

  const candidates = [];
  const definitionFocusTerm = getDefinitionFocusTerm(question, sources);
  const definitionEvidenceRequired = requiresDefinitionEvidence(question);
  for (const [sourceIndex, source] of sources.entries()) {
    for (const [passageIndex, passage] of source.passages.entries()) {
      const passageBody = getPassageBody(source, passageIndex);
      if (!hasSectionHeadingEvidence(queryAliases, passage)) continue;
      const definitionMatch = hasDefinitionEvidence(
        definitionFocusTerm,
        passageBody,
      );
      if (definitionEvidenceRequired && !definitionMatch) continue;
      const retrievalContext = getAdjacentAttribution(source, passageIndex);
      const positions = passagePositions(
        retrievalContext ? `${retrievalContext} ${passageBody}` : passageBody,
      );
      const matchedQueryTerms = [...queryAliases].filter(([, aliases]) =>
        [...aliases].some((term) => positions.has(term)),
      );
      const matchedTermCount = matchedQueryTerms.length;
      const score = matchedTermCount / queryAliases.size;
      if (score < settings.minScore) continue;

      candidates.push({
        passage,
        retrievalContext,
        source: { ...source.metadata },
        score,
        definitionMatch,
        matchedTermCount,
        distinctQueryTerms: queryAliases.size,
        span: smallestMatchedSpan(
          new Map(matchedQueryTerms),
          positions,
        ),
        heading: isHeading(passage),
        sourceIndex,
        passageIndex,
      });
    }
  }

  candidates.sort(
    (left, right) =>
      right.score - left.score ||
      Number(right.definitionMatch) - Number(left.definitionMatch) ||
      right.matchedTermCount - left.matchedTermCount ||
      left.span - right.span ||
      Number(left.heading) - Number(right.heading) ||
      left.sourceIndex - right.sourceIndex ||
      left.passageIndex - right.passageIndex,
  );
  const results = candidates.slice(0, settings.maxResults).map((candidate) => ({
    passage: candidate.passage,
    ...(candidate.retrievalContext
      ? { retrievalContext: candidate.retrievalContext }
      : {}),
    source: candidate.source,
    score: candidate.score,
    matchedTermCount: candidate.matchedTermCount,
    distinctQueryTerms: candidate.distinctQueryTerms,
  }));

  if (results.length === 0) {
    return {
      abstained: true,
      reason: "below_relevance_threshold",
      message:
        "The available approved teachings do not contain a sufficiently relevant passage for this question.",
      results: [],
    };
  }

  return {
    abstained: false,
    message: "Retrieved passages are evidence candidates, not verified answers.",
    results,
  };
}

export async function searchApprovedTeachingsRefined(question, options = {}) {
  const { projectRoot, ...searchOptions } = options;
  const sources = await loadApprovedSources(
    projectRoot ? { projectRoot } : undefined,
  );
  return retrieveRefinedPassages(sources, question, searchOptions);
}
