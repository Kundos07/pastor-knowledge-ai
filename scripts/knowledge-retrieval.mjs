import { readFile, realpath, stat } from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  relative,
  resolve,
  sep,
  win32,
} from "node:path";
import { fileURLToPath } from "node:url";

const defaultProjectRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
);
const approvedStatuses = new Set(["reviewed_approved", "approved"]);
const belowThresholdMessage = [
  "The available approved teachings do not contain a sufficiently",
  "relevant passage for this question.",
].join(" ");
const stopWords = new Set(
  [
    "a", "about", "after", "all", "also", "am", "an", "and", "any", "are",
    "as", "at", "be", "because", "been", "before", "being", "but", "by",
    "can", "could", "did", "do", "does", "doing", "down", "during", "each",
    "for", "from", "further", "had", "has", "have", "having", "he", "her",
    "here", "hers", "him", "his", "how", "i", "if", "in", "into", "is",
    "it", "its", "me", "more", "most", "my", "no", "nor", "not", "of",
    "off", "on", "once", "only", "or", "other", "our", "ours", "out",
    "over", "own", "same", "she", "should", "so", "some", "such", "than",
    "that", "the", "their", "theirs", "them", "then", "there", "these",
    "they", "this", "those", "through", "to", "too", "under", "until", "up",
    "us", "very", "was", "we", "were", "what", "when", "where", "which",
    "while", "who", "whom", "why", "will", "with", "would", "you", "your",
    "yours", "s",
  ],
);

export const DEFAULT_SEARCH_OPTIONS = Object.freeze({
  minScore: 0.5,
  maxResults: 3,
  maxPassageLength: 1200,
});

export class KnowledgeError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "KnowledgeError";
  }
}

function isWithin(parentPath, candidatePath) {
  const pathFromParent = relative(parentPath, candidatePath);
  return (
    pathFromParent === "" ||
    (pathFromParent !== ".." &&
      !pathFromParent.startsWith(`..${sep}`) &&
      !isAbsolute(pathFromParent))
  );
}

function validateRelativeKnowledgePath(value, area, projectRoot, sourceId) {
  if (typeof value !== "string" || value.trim() === "" || value.includes("\0")) {
    throw new KnowledgeError(`Approved source "${sourceId}" has an invalid ${area} path.`);
  }

  const normalized = value.replace(/\\/gu, "/");
  const segments = normalized.split("/");
  if (
    win32.isAbsolute(value) ||
    isAbsolute(value) ||
    segments[0] !== "knowledge" ||
    segments[1] !== area ||
    segments.length < 3 ||
    segments.some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new KnowledgeError(
      `Approved source "${sourceId}" has a ${area} path outside knowledge/${area}/.`,
    );
  }

  const knowledgeArea = resolve(projectRoot, "knowledge", area);
  const candidate = resolve(projectRoot, ...segments);
  if (!isWithin(knowledgeArea, candidate)) {
    throw new KnowledgeError(
      `Approved source "${sourceId}" has a ${area} path outside knowledge/${area}/.`,
    );
  }

  return candidate;
}

function validateApprovedRecord(record, index, projectRoot) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new KnowledgeError(`Approved manifest record ${index + 1} must be an object.`);
  }

  const sourceId =
    typeof record.id === "string" && record.id.trim()
      ? record.id.trim()
      : `record ${index + 1}`;
  for (const field of ["id", "title", "date", "format", "language"]) {
    if (typeof record[field] !== "string" || !record[field].trim()) {
      throw new KnowledgeError(
        `Approved source "${sourceId}" is missing valid ${field} metadata.`,
      );
    }
  }
  if (!/^\d{4}-\d{2}$/u.test(record.date)) {
    throw new KnowledgeError(`Approved source "${sourceId}" has an invalid date.`);
  }
  if (record.language !== "en") {
    throw new KnowledgeError(
      `Approved source "${sourceId}" must declare language "en".`,
    );
  }
  if (record.preacher !== undefined && typeof record.preacher !== "string") {
    throw new KnowledgeError(`Approved source "${sourceId}" has invalid preacher metadata.`);
  }

  const originalPath = validateRelativeKnowledgePath(
    record.original_file,
    "originals",
    projectRoot,
    sourceId,
  );
  const processedPath = validateRelativeKnowledgePath(
    record.processed_file,
    "processed",
    projectRoot,
    sourceId,
  );

  return {
    sourceId: record.id.trim(),
    title: record.title.trim(),
    preacher: record.preacher?.trim() || undefined,
    date: record.date,
    format: record.format.trim(),
    originalFilename: basename(originalPath),
    processedFilename: basename(processedPath),
    processedPath,
  };
}

function splitLongPassage(text, maxLength) {
  const passages = [];
  let remaining = text;

  while (remaining.length > maxLength) {
    let splitAt = 0;
    const sentenceBoundary = /[.!?]["'’”)]*\s+/gu;
    for (const match of remaining.matchAll(sentenceBoundary)) {
      const boundary = match.index + match[0].length;
      if (boundary > maxLength) break;
      splitAt = boundary;
    }

    if (splitAt === 0) {
      splitAt = remaining.lastIndexOf(" ", maxLength);
      if (splitAt < Math.floor(maxLength / 2)) {
        splitAt = remaining.indexOf(" ", maxLength);
      }
    }
    if (splitAt <= 0) break;

    const passage = remaining.slice(0, splitAt).trim();
    if (passage) passages.push(passage);
    remaining = remaining.slice(splitAt).trim();
  }

  if (remaining) passages.push(remaining);
  return passages;
}

export function splitTeachingPassages(text, maxPassageLength = DEFAULT_SEARCH_OPTIONS.maxPassageLength) {
  return parseTeachingPassages(text, maxPassageLength).map(
    ({ passage }) => passage,
  );
}

function headingLevel(paragraph, hasPartSection) {
  if (
    /^PART\s+\d+\s*:/iu.test(paragraph) ||
    /^(?:Introduction|Conclusion|Closing Charge)\s*:?\s*$/iu.test(paragraph) ||
    /^Conclusion\s*:/iu.test(paragraph)
  ) {
    return 1;
  }
  if (
    /^\d+[.)]\s+\S/u.test(paragraph) &&
    (paragraph.split(/\r?\n/u).length === 1 ||
      !/[.!?]\s*$/u.test(paragraph)) &&
    paragraph.length <= 140
  ) {
    return hasPartSection ? 2 : 1;
  }
  if (
    /^(?:Key\s+(?:lesson|principle)|Rebuilder['’]s Code)\s*:?\s*$/iu.test(paragraph) ||
    /\bResponse\s*:/iu.test(paragraph)
  ) {
    return hasPartSection ? 2 : 1;
  }
  if (
    paragraph.length <= 100 &&
    !/[.!?]\s*$/u.test(paragraph) &&
    /^[\p{Lu}][^:\r\n]*$/u.test(paragraph) &&
    tokenizeSearchText(paragraph).length >= 2
  ) {
    return hasPartSection ? 2 : 1;
  }
  return 0;
}

export function parseTeachingPassages(
  text,
  maxPassageLength = DEFAULT_SEARCH_OPTIONS.maxPassageLength,
) {
  if (typeof text !== "string") {
    throw new KnowledgeError("Processed teaching text must be a string.");
  }
  if (!Number.isInteger(maxPassageLength) || maxPassageLength < 100) {
    throw new KnowledgeError("Maximum passage length must be an integer of at least 100.");
  }

  const marker = /^----- Extracted text -----[ \t]*$/mu;
  const markerMatch = marker.exec(text);
  if (!markerMatch) {
    throw new KnowledgeError(
      "Processed text is missing the '----- Extracted text -----' content marker.",
    );
  }

  const bodyStart = markerMatch.index + markerMatch[0].length;
  const body = text
    .slice(bodyStart)
    .replace(/^(?:\r?\n)+/u, "")
    .replace(/^[ \t]*---[ \t]*\r?\n/gmu, "")
    .replace(
      /(^|\r?\n)(\d{1,2}[.)]\s+[A-Z][A-Z\s’'-]{2,}\s+[—–-])/gu,
      "$1\n\n$2",
    );
  const paragraphs = body
    .split(/\r?\n[ \t]*\r?\n/gu)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  const passages = [];
  let current;
  let primarySectionId = 0;
  let segmentId = 0;
  let hasPartSection = false;
  const flush = () => {
    if (!current) return;
    if (current.paragraphs.length > 0) {
      const prefix = [current.primaryHeading, current.heading]
        .filter((heading, index, headings) =>
          heading && (index === 0 || heading !== headings[0]),
        )
        .join("\n\n");
      const availableLength = Math.max(100, maxPassageLength - prefix.length - 2);
      for (const paragraph of current.paragraphs) {
        for (const [chunkIndex, chunk] of splitLongPassage(
          paragraph,
          availableLength,
        ).entries()) {
          passages.push({
            passage: prefix ? `${prefix}\n\n${chunk}` : chunk,
            structure: {
              sectionId: current.sectionId,
              segmentId: current.segmentId,
              sectionHeading: current.primaryHeading || current.heading,
              heading: current.heading,
              level: current.level,
              chunkIndex,
            },
          });
        }
      }
    }
    current = undefined;
  };

  for (const paragraph of paragraphs) {
    const level = headingLevel(paragraph, hasPartSection);
    if (!current) {
      current = {
        heading: "",
        primaryHeading: "",
        paragraphs: [],
        sectionId: primarySectionId,
        segmentId: segmentId++,
        level: 1,
      };
    }
    if (!level) {
      current.paragraphs.push(paragraph);
      continue;
    }

    const previous = current;
    flush();
    if (level === 1) {
      primarySectionId += 1;
      if (/^PART\s+\d+\s*:/iu.test(paragraph)) {
        hasPartSection = true;
      } else if (/^Conclusion\s*:/iu.test(paragraph)) {
        hasPartSection = false;
      }
      current = {
        heading: paragraph,
        primaryHeading: paragraph,
        paragraphs: [],
        sectionId: primarySectionId,
        segmentId: segmentId++,
        level,
      };
    } else {
      current = {
        heading: paragraph,
        primaryHeading: previous.primaryHeading,
        paragraphs: [],
        sectionId: previous.sectionId,
        segmentId: segmentId++,
        level,
      };
    }
  }
  flush();
  return passages;
}

export function getPassageBody(source, passageIndex) {
  const passage = source.passages[passageIndex];
  const structure = source.passageStructure?.[passageIndex];
  if (!structure) return passage;

  const prefix = [structure.sectionHeading, structure.heading]
    .filter((heading, index, headings) =>
      heading && (index === 0 || heading !== headings[0]),
    )
    .join("\n\n");
  if (!prefix || !passage.startsWith(`${prefix}\n\n`)) return passage;
  return passage.slice(prefix.length + 2).trim();
}

export function tokenizeSearchText(text) {
  if (typeof text !== "string") return [];

  const normalized = text
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/['’]s\b/gu, "");
  const tokens = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
  return tokens.filter((token) => !stopWords.has(token));
}

function validateSearchOptions(options) {
  const resolved = { ...DEFAULT_SEARCH_OPTIONS, ...options };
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
  if (!Number.isInteger(resolved.maxPassageLength) || resolved.maxPassageLength < 100) {
    throw new KnowledgeError("Maximum passage length must be an integer of at least 100.");
  }
  return resolved;
}

export async function loadApprovedSources({ projectRoot = defaultProjectRoot } = {}) {
  const root = resolve(/*turbopackIgnore: true*/ projectRoot);
  const manifestPath = resolve(root, "knowledge", "manifest.json");
  let manifestText;
  try {
    manifestText = await readFile(manifestPath, "utf8");
  } catch (error) {
    throw new KnowledgeError(
      `Unable to read knowledge/manifest.json: ${error.message}`,
      { cause: error },
    );
  }

  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch (error) {
    throw new KnowledgeError(`knowledge/manifest.json is not valid JSON: ${error.message}`, {
      cause: error,
    });
  }
  if (!manifest || typeof manifest !== "object" || !Array.isArray(manifest.sources)) {
    throw new KnowledgeError('knowledge/manifest.json must contain a "sources" array.');
  }

  const sources = [];
  for (const [index, record] of manifest.sources.entries()) {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      if (approvedStatuses.has(record?.processing_status)) {
        throw new KnowledgeError(`Approved manifest record ${index + 1} must be an object.`);
      }
      continue;
    }
    if (!approvedStatuses.has(record.processing_status)) continue;

    const metadata = validateApprovedRecord(record, index, root);
    const processedDirectory = await realpath(resolve(root, "knowledge", "processed")).catch(
      (error) => {
        throw new KnowledgeError(`Unable to access knowledge/processed/: ${error.message}`, {
          cause: error,
        });
      },
    );
    let processedPath;
    try {
      processedPath = await realpath(metadata.processedPath);
    } catch (error) {
      throw new KnowledgeError(
        `Approved source "${metadata.sourceId}" processed text is missing or unreadable: ${error.message}`,
        { cause: error },
      );
    }
    if (!isWithin(processedDirectory, processedPath)) {
      throw new KnowledgeError(
        `Approved source "${metadata.sourceId}" processed path resolves outside knowledge/processed/.`,
      );
    }

    let processedInfo;
    try {
      processedInfo = await stat(processedPath);
    } catch (error) {
      throw new KnowledgeError(
        `Approved source "${metadata.sourceId}" processed text is unreadable: ${error.message}`,
        { cause: error },
      );
    }
    if (!processedInfo.isFile()) {
      throw new KnowledgeError(
        `Approved source "${metadata.sourceId}" processed path is not a file.`,
      );
    }

    let text;
    try {
      text = await readFile(processedPath, "utf8");
    } catch (error) {
      throw new KnowledgeError(
        `Approved source "${metadata.sourceId}" processed text is unreadable: ${error.message}`,
        { cause: error },
      );
    }
    const passageRecords = parseTeachingPassages(text);
    sources.push({
      metadata: {
        id: metadata.sourceId,
        title: metadata.title,
        preacher: metadata.preacher,
        date: metadata.date,
        format: metadata.format,
        filename: metadata.originalFilename,
      },
      passages: passageRecords.map(({ passage }) => passage),
      passageStructure: passageRecords.map(({ structure }) => structure),
    });
  }

  if (sources.length === 0) {
    throw new KnowledgeError("No approved English sources are available for retrieval.");
  }

  return sources;
}

export function retrievePassages(sources, question, options = {}) {
  const settings = validateSearchOptions(options);
  if (typeof question !== "string" || question.trim() === "") {
    return {
      abstained: true,
      reason: "empty_query",
      message: "Enter a question to search the approved teachings.",
      results: [],
    };
  }

  const queryTerms = [...new Set(tokenizeSearchText(question))];
  if (queryTerms.length === 0) {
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
  for (const [sourceIndex, source] of sources.entries()) {
    for (const [passageIndex, passage] of source.passages.entries()) {
      const passageTerms = new Set(tokenizeSearchText(passage));
      const matchedTerms = queryTerms.filter((term) => passageTerms.has(term));
      const score = matchedTerms.length / queryTerms.length;
      if (score < settings.minScore) continue;

      candidates.push({
        passage,
        source: { ...source.metadata },
        score,
        matchedTermCount: matchedTerms.length,
        distinctQueryTerms: queryTerms.length,
        sourceIndex,
        passageIndex,
      });
    }
  }

  candidates.sort(
    (left, right) =>
      right.score - left.score ||
      right.matchedTermCount - left.matchedTermCount ||
      left.sourceIndex - right.sourceIndex ||
      left.passageIndex - right.passageIndex,
  );
  const results = candidates.slice(0, settings.maxResults).map((candidate) => ({
    passage: candidate.passage,
    source: candidate.source,
    score: candidate.score,
    matchedTermCount: candidate.matchedTermCount,
    distinctQueryTerms: candidate.distinctQueryTerms,
  }));

  if (results.length === 0) {
    return {
      abstained: true,
      reason: "below_relevance_threshold",
      message: belowThresholdMessage,
      results: [],
    };
  }

  return {
    abstained: false,
    message: "Retrieved passages are evidence, not a generated answer.",
    results,
  };
}

export async function searchApprovedTeachings(question, options = {}) {
  const { projectRoot = defaultProjectRoot, ...searchOptions } = options;
  const sources = await loadApprovedSources({ projectRoot });
  return retrievePassages(sources, question, searchOptions);
}
