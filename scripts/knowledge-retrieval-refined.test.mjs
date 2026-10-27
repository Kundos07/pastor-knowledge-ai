import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadApprovedSources } from "./knowledge-retrieval.mjs";
import {
  REFINED_SEARCH_OPTIONS,
  retrieveRefinedPassages,
} from "./knowledge-retrieval-refined.mjs";
import { evidencePhraseMatches } from "./evaluate-retrieval.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

test("reviewed phrase equivalences retrieve the mercy-response teaching", async () => {
  const sources = await loadApprovedSources({ projectRoot });
  const result = retrieveRefinedPassages(
    sources,
    "How should someone who has received mercy respond to others?",
  );

  assert.equal(result.abstained, false);
  assert.ok(
    result.results.some((item) =>
      item.passage.includes("Mercy received must become mercy expressed."),
    ),
  );
});

test("retrieves the compassion passage with regular inflection differences", async () => {
  const sources = await loadApprovedSources({ projectRoot });
  const result = retrieveRefinedPassages(
    sources,
    "Whom does mercy show compassion to?",
  );

  assert.equal(result.abstained, false);
  assert.ok(
    result.results.some((item) =>
      item.passage.includes("compassion to those who deserve judgment."),
    ),
  );
});

test("retrieves the sustaining passage despite the query's base verb form", async () => {
  const sources = await loadApprovedSources({ projectRoot });
  const result = retrieveRefinedPassages(
    sources,
    "What does mercy sustain?",
  );

  assert.equal(result.abstained, false);
  assert.ok(
    result.results.some((item) =>
      item.passage.includes("Mercy sustains our lives daily."),
    ),
  );
});

test("reviewed inflection and phrase rules retrieve the Psalm 23 passage", async () => {
  const sources = await loadApprovedSources({ projectRoot });
  const result = retrieveRefinedPassages(
    sources,
    "What does the message say follows a person throughout life?",
  );

  assert.equal(result.abstained, false);
  assert.ok(
    result.results.some((item) =>
      item.passage.includes(
        "Surely goodness and mercy shall follow me all the days of my life.",
      ),
    ),
  );
});

test("reviewed sequence equivalence retrieves the mercy-and-grace passage", async () => {
  const sources = await loadApprovedSources({ projectRoot });
  const result = retrieveRefinedPassages(
    sources,
    "What sequence does the teaching give for mercy before grace?",
  );

  assert.equal(result.abstained, false);
  assert.ok(
    result.results.some((item) =>
      item.passage.includes("First mercy, then grace."),
    ),
  );
});

test("ranks the concise direct judgment statement above generic matches", async () => {
  const sources = await loadApprovedSources({ projectRoot });
  const result = retrieveRefinedPassages(
    sources,
    "What does mercy do to judgment?",
  );

  assert.equal(result.abstained, false);
  assert.ok(
    result.results.some((item) => item.passage.includes("Mercy removes the judgment.")),
  );
});

test("uses a conservative minimum for partial keyword matches", async () => {
  const sources = await loadApprovedSources({ projectRoot });
  const result = retrieveRefinedPassages(
    sources,
    "Does this mean mercy eliminates punishment and judgment for everybody?",
  );

  assert.equal(REFINED_SEARCH_OPTIONS.minScore, 0.9);
  assert.equal(result.abstained, true);
  assert.equal(result.reason, "below_relevance_threshold");
});

test("does not treat a certainty word as evidence of its claim", async () => {
  const sources = await loadApprovedSources({ projectRoot });
  const result = retrieveRefinedPassages(
    sources,
    "Does mercy mean judgment is impossible?",
  );

  assert.equal(result.abstained, true);
  assert.equal(result.reason, "below_relevance_threshold");
});

test("refined retrieval still abstains for unrelated questions", async () => {
  const sources = await loadApprovedSources({ projectRoot });
  const result = retrieveRefinedPassages(
    sources,
    "How do I configure a TypeScript compiler?",
  );

  assert.equal(result.abstained, true);
});

test("matches regular inflections using general suffix variants", () => {
  const source = {
    metadata: {
      id: "fixture",
      title: "Fixture teaching",
      date: "2026-04",
    },
    passages: [
      "A servant was guiding and sustaining the ministry daily.",
    ],
  };
  const result = retrieveRefinedPassages(
    [source],
    "How does the servant guide and sustain the ministry?",
  );

  assert.equal(result.abstained, false);
  assert.equal(result.results[0].passage, source.passages[0]);
});

test("matches regular past-tense and third-person verb forms", () => {
  const source = {
    metadata: {
      id: "fixture",
      title: "Fixture teaching",
      date: "2026-04",
    },
    passages: ["Mercy was received and forgiveness was expressed."],
  };
  const result = retrieveRefinedPassages(
    [source],
    "Who receives mercy and expresses forgiveness?",
  );

  assert.equal(result.abstained, false);
  assert.equal(result.results[0].passage, source.passages[0]);
});

test("matches derivational noun forms with their source adjective", () => {
  const source = {
    metadata: {
      id: "fixture",
      title: "Fixture teaching",
      date: "2026-04",
    },
    passages: ["A perfect example can help a learner."],
  };
  const result = retrieveRefinedPassages(
    [source],
    "What is perfection in an example?",
  );

  assert.equal(result.abstained, false);
  assert.equal(result.results[0].passage, source.passages[0]);
});

test("matches common person references with human wording", () => {
  const source = {
    metadata: {
      id: "fixture",
      title: "Fixture teaching",
      date: "2026-04",
    },
    passages: ["No human being can approach God based on perfection."],
  };
  const result = retrieveRefinedPassages(
    [source],
    "Can anyone approach God because they are perfect?",
  );

  assert.equal(result.abstained, false);
  assert.equal(result.results[0].passage, source.passages[0]);
});

test("does not generalize person references into universal-scope claims", () => {
  const source = {
    metadata: {
      id: "fixture",
      title: "Fixture teaching",
      date: "2026-04",
    },
    passages: ["Some people receive mercy."],
  };
  const result = retrieveRefinedPassages(
    [source],
    "Does every person receive mercy without exception?",
  );

  assert.equal(result.abstained, true);
  assert.equal(result.reason, "below_relevance_threshold");
});

test("matches consonant-y past tense forms without broad stemming", () => {
  const source = {
    metadata: {
      id: "fixture",
      title: "Fixture teaching",
      date: "2026-04",
    },
    passages: ["They cry for mercy."],
  };
  const result = retrieveRefinedPassages([source], "Who cried for mercy?");

  assert.equal(result.abstained, false);
  assert.equal(result.results[0].passage, source.passages[0]);
});

test("does not map short ied words to unrelated consonant-y forms", () => {
  const source = {
    metadata: {
      id: "fixture",
      title: "Fixture teaching",
      date: "2026-04",
    },
    passages: ["They died peacefully."],
  };
  const result = retrieveRefinedPassages([source], "Did they dye the fabric?");

  assert.equal(result.abstained, true);
  assert.equal(result.reason, "below_relevance_threshold");
});

test("removes question framing while retaining names and Scripture references", () => {
  const source = {
    metadata: {
      id: "fixture",
      title: "Fixture teaching",
      date: "2026-04",
    },
    passages: [
      "Faith – The hand that receives mercy and grace.",
      "Jude 1:21 says mercy.",
    ],
  };
  const framedResult = retrieveRefinedPassages(
    [source],
    "What does the teaching call faith's role in receiving mercy and grace?",
  );
  const referenceResult = retrieveRefinedPassages(
    [source],
    "According to Jude, what does Jude 1:21 say about mercy?",
  );

  assert.equal(framedResult.abstained, false);
  assert.equal(
    framedResult.results[0].passage,
    source.passages[0],
  );
  assert.equal(referenceResult.abstained, false);
  assert.equal(referenceResult.results[0].passage, source.passages[1]);
});

test("removes a generic what-happened question frame", () => {
  const source = {
    metadata: {
      id: "fixture",
      title: "Fixture teaching",
      date: "2026-04",
    },
    passages: ["After the servant returned, mercy restored him."],
  };
  const result = retrieveRefinedPassages(
    [source],
    "What happened to the servant after returning?",
  );

  assert.equal(result.abstained, false);
  assert.equal(result.results[0].passage, source.passages[0]);
});

test("removes tell me more about framing while preserving the topic", () => {
  const source = {
    metadata: {
      id: "fixture",
      title: "Fixture teaching",
      date: "2026-04",
    },
    passages: ["Mercy is compassion shown to those who deserve judgment."],
  };
  const result = retrieveRefinedPassages([source], "Tell me more about mercy.");

  assert.equal(result.abstained, false);
  assert.equal(result.results[0].score, 1);
  assert.equal(result.results[0].passage, source.passages[0]);
});

test("preserves scope terms and negation as query evidence", () => {
  const source = {
    metadata: {
      id: "fixture",
      title: "Fixture teaching",
      date: "2026-04",
    },
    passages: ["Mercy removes judgment for people."],
  };
  for (const question of [
    "Does mercy automatically remove all judgment for people?",
    "Does mercy only remove judgment for people?",
    "Does mercy not remove judgment?",
  ]) {
    const result = retrieveRefinedPassages([source], question);
    assert.equal(result.abstained, true, question);
    assert.equal(result.reason, "below_relevance_threshold", question);
  }
});

test("uses a short adjacent attribution as separate retrieval context", () => {
  const source = {
    metadata: {
      id: "fixture",
      title: "Fixture teaching",
      date: "2026-04",
    },
    passages: [
      "The prophet says something important:",
      "The Lord seeks mercy, not sacrifice.",
      "A separate note without attribution:",
      "The Lord shows compassion to those in need.",
    ],
  };
  const result = retrieveRefinedPassages(
    [source],
    "What does the prophet say about sacrifice and mercy?",
  );
  const unrelatedResult = retrieveRefinedPassages(
    [source],
    "What does the author say about compassion?",
  );

  assert.equal(result.abstained, false);
  assert.equal(result.results[0].passage, source.passages[1]);
  assert.equal(result.results[0].retrievalContext, source.passages[0]);
  assert.equal(unrelatedResult.abstained, true);
});

test("evidence comparison ignores case and repeated whitespace but keeps punctuation", () => {
  assert.equal(
    evidencePhraseMatches(
      "Faith – The hand\nthat   receives mercy.",
      "faith – the hand that receives",
    ),
    true,
  );
  assert.equal(
    evidencePhraseMatches("Faith – The hand receives mercy.", "Faith - The hand"),
    false,
  );
});
