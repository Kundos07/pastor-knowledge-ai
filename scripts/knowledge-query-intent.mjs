import { tokenizeSearchText } from "./knowledge-retrieval.mjs";

const overviewFraming = new Set([
  "approved",
  "document",
  "give",
  "me",
  "message",
  "more",
  "overview",
  "sermon",
  "summarise",
  "summarize",
  "teaching",
  "tell",
  "this",
  "us",
]);

function queryTitleTerms(question) {
  return new Set(
    tokenizeSearchText(question).filter((term) => !overviewFraming.has(term)),
  );
}

function titleTermMatches(queryTerms, titleTerm) {
  if (queryTerms.has(titleTerm)) return true;
  if (titleTerm.endsWith("s") && queryTerms.has(titleTerm.slice(0, -1))) {
    return true;
  }
  return queryTerms.has(`${titleTerm}s`);
}

export function matchDocumentTitle(question, sources) {
  const queryTerms = queryTitleTerms(question);
  if (queryTerms.size === 0) return undefined;

  const matches = sources
    .map((source) => {
      const titleTerms = [...new Set(tokenizeSearchText(source.metadata.title))];
      const matchedTerms = titleTerms.filter((term) =>
        titleTermMatches(queryTerms, term),
      );
      return {
        source,
        score: titleTerms.length === 0 ? 0 : matchedTerms.length / titleTerms.length,
      };
    })
    .filter((match) => match.score >= 0.5)
    .sort((left, right) => right.score - left.score);

  if (matches.length === 0) return undefined;
  if (matches.length > 1 && matches[0].score === matches[1].score) {
    return undefined;
  }
  return matches[0].source;
}

export function mostRecentSource(sources) {
  const ordered = [...sources].sort((left, right) =>
    right.metadata.date.localeCompare(left.metadata.date),
  );
  if (
    ordered.length > 1 &&
    ordered[0].metadata.date === ordered[1].metadata.date
  ) {
    return undefined;
  }
  return ordered[0];
}

export function getFocusedResultLimit(question, defaultLimit) {
  return /\bwhat\s+does\s+[\p{L}\p{N}]+(?:\s+[\p{L}\p{N}]+){0,3}\s+do\s+to\b/iu.test(
    question,
  )
    ? Math.max(defaultLimit, 5)
    : defaultLimit;
}

export function getEvaluativeQueryExpansion(question) {
  const normalized = question.normalize("NFKC").toLocaleLowerCase("en-US");
  const isEvaluative =
    /\bhow\s+(?:can|do)\s+(?:i|we|you)\s+know\s+(?:whether|if)\b/iu.test(
      normalized,
    ) ||
    /\b(?:assess|consider|evaluate|examine|judge|reflect)\b/iu.test(
      normalized,
    );
  if (!isEvaluative) return undefined;

  const subject =
    normalized.match(
      /\b(?:whether|if)\s+([\p{L}\p{N}][\p{L}\p{N}'’ -]{1,60}?)\s+(?=(?:am|are|is|was|were|have|has|do|does|did)\b)/iu,
    )?.[1] ??
    normalized.match(
      /\b(?:assess|consider|evaluate|examine|judge|reflect)\s+(?:how\s+)?([\p{L}\p{N}][\p{L}\p{N}'’ -]{1,60}?)\s+(?=(?:affect|affects|influence|influences|shape|shapes|impact|impacts)\b)/iu,
    )?.[1];
  if (
    !subject ||
    !/\b(?:friend\w*|relationship\w*|choice\w*|decision\w*|behavio[u]?r\w*|action\w*|conduct|habit\w*|attitude\w*)\b/iu.test(
      subject,
    )
  ) {
    return undefined;
  }

  return `Assess how ${subject.trim()} affect personal growth, decisions, character and purpose.`;
}

export function getEvaluativeQueryExpansions(question) {
  const primaryExpansion = getEvaluativeQueryExpansion(question);
  if (!primaryExpansion) return [];

  const subject = primaryExpansion.match(/^Assess how (.+) affect/u)?.[1];
  if (!subject || !/\b(?:friend\w*|relationship\w*)\b/iu.test(subject)) {
    return [primaryExpansion];
  }

  const influenceExpansion =
    /\b(?:christ|god|faith|spiritual)\b/iu.test(question)
      ? "Do my closest relationships help me become more like Christ?"
      : `How do ${subject} influence decisions and character?`;

  return [
    primaryExpansion,
    influenceExpansion,
    "How can trusted friends correct me when I am wrong?",
    `Do ${subject} encourage a calling or distract from purpose?`,
  ];
}

export function getResponseInstructions(responseStyle) {
  switch (responseStyle) {
    case "summary":
      return "Summary instructions: Produce approximately 120–200 words unless the user specifies another length. Use one short title and 2–4 concise paragraphs. Synthesize the teaching's central message and major themes, combining related points rather than reproducing the sermon outline. Include the teaching's key conclusion or practical takeaway. Do not list every subpoint, give a lengthy section-by-section exposition, or invent claims. Attach citations to supported claims using the supplied [number] citation format.";
    case "document_overview":
      return "Document overview instructions: Give a broader explanation of the teaching, covering its major sections and supporting details represented in the evidence. Synthesize where appropriate but do not constrain the answer to summary length. Do not list headings alone or invent claims. Attach citations to supported claims using the supplied [number] citation format.";
    case "section_overview":
      return "Section overview instructions: Explain the identified section and its supporting content, including relevant explanations and practical applications in the evidence. Do not expand into unrelated sections or invent claims. Attach citations to supported claims using the supplied [number] citation format.";
    case "evaluative_question":
      return "Evaluative-question instructions: Review all supplied approved passages and synthesize every materially relevant criterion they support, rather than stopping after one criterion. Cite each supported criterion with its supplied citation number. Say a requested detail is missing only when none of the supplied passages supports it; do not imply that other criteria are unavailable when they appear in the evidence. Do not add advice, criteria, or conclusions beyond the supplied passages.";
    case "specific_detail":
    default:
      return "Specific-question instructions: Give a focused answer to the user's question, using only directly relevant supporting evidence. Do not add unrelated overview material or invent claims. Attach citations to supported claims using the supplied [number] citation format.";
  }
}

export function classifyQuestionIntent(question, sources = []) {
  const normalized = question.normalize("NFKC").toLocaleLowerCase("en-US");
  const matchedSource = matchDocumentTitle(question, sources);
  const isGenericOverview = queryTitleTerms(question).size === 0;
  const isSummaryRequest =
    /^\s*(?:please\s+)?(?:summari[sz]e|give\s+(?:me\s+)?(?:a\s+)?summary\s+of|provide\s+(?:a\s+)?summary\s+of)\b/iu.test(
      normalized,
    ) ||
    /\bsummary\s+of\s+(?:this|the)\s+(?:approved\s+)?(?:teaching|sermon|message|document)\b/iu.test(
      normalized,
    );
  const isOverviewRequest =
    /^\s*(?:please\s+)?(?:tell\s+(?:me|us)\s+more\s+about|summari[sz]e|give\s+(?:me\s+)?(?:an?\s+)?overview\s+of|provide\s+(?:an?\s+)?overview\s+of)\b/iu.test(
      normalized,
    ) ||
    /^\s*(?:give\s+(?:me\s+)?(?:a\s+)?summary\s+of|provide\s+(?:a\s+)?summary\s+of)\b/iu.test(
      normalized,
    ) ||
    /\b(?:overview|summary)\s+of\s+(?:this|the)\s+(?:approved\s+)?(?:teaching|sermon|message|document)\b/iu.test(
      normalized,
    );
  if (isOverviewRequest && (matchedSource || isGenericOverview)) {
    return {
      type: "document_overview",
      responseStyle: isSummaryRequest ? "summary" : "document_overview",
      source: matchedSource,
      generic: isGenericOverview,
    };
  }

  if (
    isOverviewRequest &&
    /^\s*(?:give|provide)\b/iu.test(normalized)
  ) {
    return { type: "section_overview" };
  }

  if (
    /^\s*(?:what|which)\s+(?:must|should|can|do|does|are|is)\b.*\b(?:expect|face|challenges?|principles?|steps?|requirements?)\b/iu.test(
      normalized,
    )
  ) {
    return { type: "section_overview" };
  }

  return { type: "specific_detail" };
}
