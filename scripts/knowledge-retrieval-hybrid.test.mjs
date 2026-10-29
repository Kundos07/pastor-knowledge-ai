import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createHybridRetriever,
  selectEvaluativeSupplements,
} from "./knowledge-retrieval-hybrid.mjs";
import {
  getPassageBody,
  loadApprovedSources,
} from "./knowledge-retrieval.mjs";
import {
  getEvaluativeQueryExpansion,
  getEvaluativeQueryExpansions,
} from "./knowledge-query-intent.mjs";
import { createKnowledgeAnswerService } from "../src/lib/knowledge-answer.mjs";

function source(passages, id = "fixture") {
  return {
    metadata: {
      id,
      title: "Fixture teaching",
      preacher: "Pastor Example",
      date: "2026-04",
    },
    passages,
  };
}

function structuredSource(passages, sectionHeadings, id = "fixture") {
  return {
    ...source(passages, id),
    passageStructure: sectionHeadings.map((heading, index) => ({
      sectionId: index + 1,
      segmentId: index + 1,
      sectionHeading: heading,
      heading,
      level: 1,
      chunkIndex: 0,
    })),
  };
}

async function temporaryCache(t) {
  const directory = await mkdtemp(join(tmpdir(), "pastor-hybrid-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return join(directory, "embeddings.json");
}

test("distributional embeddings retrieve a paraphrase and preserve source evidence", async (t) => {
  const fixture = source([
    "Compassion is the expression of mercy toward people facing misery.",
    "God responds to human misery with compassion, mercy, and restoration.",
    "The teaching concludes with a call to remember mercy.",
  ]);
  const retriever = await createHybridRetriever([fixture], {
    cachePath: await temporaryCache(t),
    minSemanticSimilarity: 0.1,
    minSemanticLexicalCoverage: 0.25,
  });
  const result = retriever.retrieve("How does God respond when humanity suffers?");

  assert.equal(retriever.semanticStatus, "active");
  assert.equal(result.abstained, false);
  assert.ok(result.results.some((item) =>
    item.passage === fixture.passages[1] &&
    item.source.id === fixture.metadata.id &&
    item.candidateOrigins.includes("semantic"),
  ));
  const evidence = result.results.find((item) => item.passage === fixture.passages[1]);
  assert.equal(evidence.supportStatus, "candidate_only");
  assert.equal(evidence.source.title, fixture.metadata.title);
});

test("treats tell me more about as framing and retrieves the same mercy evidence", async (t) => {
  const fixture = source([
    "Mercy is God withholding the punishment people deserve.",
    "The teaching also describes faith and grace.",
  ]);
  const retriever = await createHybridRetriever([fixture], {
    cachePath: await temporaryCache(t),
  });

  const continuation = retriever.retrieve("Tell me more about mercy.");
  const direct = retriever.retrieve("What is mercy?");

  assert.equal(continuation.abstained, false);
  assert.deepEqual(
    continuation.results.map((item) => item.passage),
    direct.results.map((item) => item.passage),
  );
  assert.equal(continuation.results[0].keywordScore, 1);
});

test("retrieves multiple evaluative friendship criteria for the answer generator", async (t) => {
  const question =
    "How can I know whether my friendships are leading me closer to Christ or farther from Him?";
  const expansions = getEvaluativeQueryExpansions(question);
  const passages = [
    "Fellowship\n\nBuild friendships that draw everyone closer to God, not farther from Him.",
    "Purpose\n\nNaomi guided a friend toward a purpose.",
    "Growth\n\nSpend more time with people who inspire spiritual and personal growth.",
    "Influence\n\nEvaluate your closest friends and ask whether you are becoming more like Christ because of this relationship.",
    "Accountability\n\nGive trusted friends permission to correct you when you are wrong.",
    "Purpose\n\nSurround yourself with people who encourage your calling and avoid friendships that distract you from your purpose.",
  ];
  const fixture = structuredSource(
    passages,
    ["Fellowship", "Purpose", "Growth", "Influence", "Accountability", "Purpose"],
    "friendship-evaluation-fixture",
  );
  const retriever = await createHybridRetriever([fixture], {
    cachePath: await temporaryCache(t),
  });
  const originalResults = retriever.retrieve(question, { maxResults: 3 });
  const expandedResults = retriever.retrieve(question);
  let generatorRequest;
  const answerService = createKnowledgeAnswerService({
    loadSources: async () => [fixture],
    createRetriever: async () => retriever,
    generateAnswer: async (request) => {
      generatorRequest = request;
      return "Mock grounded answer.";
    },
  });
  const answer = await answerService.answerQuestion(question);
  const evidencePassages = generatorRequest.evidence.map(
    (item) => item.passage,
  );

  assert.equal(expansions.length, 4);
  assert.equal(originalResults.abstained, false);
  assert.equal(expandedResults.abstained, false);
  assert.ok(expandedResults.results.length <= 5);
  assert.deepEqual(
    expandedResults.results.slice(0, originalResults.results.length),
    originalResults.results,
  );
  assert.ok(
    expandedResults.results.some((item) =>
      item.passage.startsWith("Influence\n"),
    ),
  );
  assert.ok(
    expandedResults.results.some((item) =>
      item.passage.startsWith("Accountability\n"),
    ),
  );
  assert.ok(
    expandedResults.results.every(
      (item) =>
        item.semanticSimilarity >= 0.42 &&
        item.lexicalCoverage >= 0.25 &&
        item.source.id === fixture.metadata.id,
    ),
  );
  assert.equal(answer.status, "answered");
  assert.ok(evidencePassages.some((passage) => passage.startsWith("Influence\n")));
  assert.ok(
    evidencePassages.some((passage) =>
      passage.startsWith("Accountability\n"),
    ),
  );
});

test("deduplicates passages by identity while allowing distinct passages with the same heading", async () => {
  const fixture = structuredSource(
    [
      "Shared heading\n\nA passage about evaluating the effect of friends on important decisions.",
      "Shared heading\n\nA distinct passage describing accountability and trusted correction.",
      "Shared heading\n\nA distinct passage describing accountability and trusted correction.",
      "Other heading\n\nA trusted friend may correct your important choices and actions kindly.",
    ],
    ["Shared heading", "Shared heading", "Shared heading", "Other heading"],
  );
  const makeCandidate = (index, semanticSimilarity = 0.8) => ({
    source: { ...fixture.metadata },
    passage: fixture.passages[index],
    semanticSimilarity,
    lexicalCoverage: 0.5,
  });
  const selected = selectEvaluativeSupplements({
    primaryResults: [makeCandidate(0)],
    expansionResults: [
      [
        makeCandidate(0),
        makeCandidate(1),
        makeCandidate(2),
        makeCandidate(3),
      ],
    ],
    sources: [fixture],
    minSemanticSimilarity: 0.42,
    minSemanticLexicalCoverage: 0.25,
    maxResults: 5,
  });

  assert.deepEqual(selected.map((item) => item.passage), [
    fixture.passages[1],
  ]);
});

test("does not add evaluative supplements below existing relevance thresholds", async () => {
  const fixture = structuredSource(
    ["Relationships\n\nFriends influence personal choices."],
    ["Relationships"],
  );
  const candidate = {
    source: { ...fixture.metadata },
    passage: fixture.passages[0],
    semanticSimilarity: 0.419,
    lexicalCoverage: 0.25,
  };
  const selected = selectEvaluativeSupplements({
    primaryResults: [],
    expansionResults: [[candidate]],
    sources: [fixture],
    minSemanticSimilarity: 0.42,
    minSemanticLexicalCoverage: 0.25,
    maxResults: 5,
  });

  assert.deepEqual(selected, []);
});

test("does not expand ordinary friendship fact questions", async (t) => {
  const fixture = structuredSource(
    [
      "Friendship\n\nFriendship is a relationship of mutual care and support.",
      "Growth\n\nPersonal growth, decisions, character and purpose are strengthened by companions who challenge a person to develop spiritually.",
    ],
    ["Friendship", "Growth"],
  );
  const retriever = await createHybridRetriever([fixture], {
    cachePath: await temporaryCache(t),
  });
  const question = "What is friendship?";
  const result = retriever.retrieve(question);

  assert.equal(getEvaluativeQueryExpansion(question), undefined);
  assert.equal(result.abstained, false);
  assert.ok(result.results.length <= 3);
  assert.ok(
    result.results.every((item) => item.passage !== fixture.passages[1]),
  );
});

test("does not expand an unsupported evaluative question", async (t) => {
  const fixture = structuredSource(
    [
      "Friendship\n\nFriendship is a relationship of mutual care and support.",
      "Growth\n\nPersonal growth, decisions, character and purpose are strengthened by companions who challenge a person to develop spiritually.",
    ],
    ["Friendship", "Growth"],
  );
  const retriever = await createHybridRetriever([fixture], {
    cachePath: await temporaryCache(t),
  });
  const question =
    "How can I know whether my investment choices are compatible with quantum physics?";

  assert.ok(getEvaluativeQueryExpansion(question));
  const result = retriever.retrieve(question);

  assert.equal(result.abstained, true);
  assert.deepEqual(result.results, []);
});

test("retrieves all supplied mercy paraphrases from the approved teaching", async (t) => {
  const sources = await loadApprovedSources();
  const retriever = await createHybridRetriever(sources, {
    cachePath: await temporaryCache(t),
  });
  const cases = [
    ["What is mercy?", "mercy is not"],
    ["Explain the meaning of God's mercy.", "compassionate response to human misery"],
    [
      "Explain the meaning of God's mercy according to Pastor Oladosu Kehinde's teaching.",
      "compassionate response to human misery",
    ],
    ["How does the sermon define mercy?", "mercy is not"],
    ["What does mercy mean in this teaching?", "mercy is not"],
    ["Tell me more about mercy.", "withholding the punishment"],
    ["Why are we still alive today according to the teaching on mercy?", "still alive today"],
    ["What does the sermon say about God's character?", "revelations of God's character"],
  ];

  for (const [question, evidence] of cases) {
    const result = retriever.retrieve(question);
    assert.equal(result.abstained, false, question);
    assert.ok(
      result.results.some((item) =>
        item.passage.toLocaleLowerCase("en-US").includes(
          evidence.toLocaleLowerCase("en-US"),
        ),
      ),
      `Expected source evidence for: ${question}`,
    );
    assert.ok(result.results.every((item) =>
      sources.some((source) =>
        source.metadata.id === item.source.id &&
        source.passages.includes(item.passage),
      ),
    ));
  }
});

test("retrieves a representative document overview from its actual title", async (t) => {
  const sources = await loadApprovedSources();
  const retriever = await createHybridRetriever(sources, {
    cachePath: await temporaryCache(t),
  });
  const expectedEvidence = [
    "God is looking for builders",
    "1. MOCKERY",
    "Nehemiah did not fight mockery with arguments",
    "2. OPPOSITION",
    "Nehemiah teaches that every builder must build and battle",
    "3. WEAK BUILDERS",
    "Nehemiah did not condemn tired people",
    "4. DISTRACTION",
    "I am doing a great work, and I cannot come down",
    "5. FALSE VOICES",
    "He tested the message before accepting it.",
    "The Rebuilder's Code",
    "The enemy expects you to quit.",
  ];
  for (const question of [
    "Tell me more about the warfare of the builder.",
    "Summarize the warfare of the builder.",
    "Give me an overview of this teaching.",
  ]) {
    const result = retriever.retrieve(question);
    const evidence = result.results.map((item) => item.passage).join("\n");
    const uniquePassages = new Set(result.results.map((item) => item.passage));

    assert.equal(result.abstained, false, question);
    assert.equal(result.intent, "document_overview");
    assert.equal(uniquePassages.size, result.results.length);
    assert.ok(result.results.length >= 10, `Expected a representative set: ${question}`);
    assert.ok(
      result.results.every(
        (item) => item.source.id === "warfare-of-the-builder-july-2026",
      ),
      `Expected title-based source selection: ${question}`,
    );
    assert.ok(
      expectedEvidence.every((phrase) => evidence.includes(phrase)),
      `Expected evidence across the introduction, sections, responses, and closing: ${question}`,
    );
    assert.ok(
      result.results.slice(0, 20).every((item) => {
        const source = sources.find(
          (candidate) => candidate.metadata.id === item.source.id,
        );
        const body = getPassageBody(source, item.passageIndex);
        return (body.match(/\S+/gu) ?? []).length >= 8;
      }),
      `The leading evidence should be substantive body text, not headings: ${question}`,
    );
  }
});

test("section overview includes all expectations and explanations in that section", async (t) => {
  const sources = await loadApprovedSources();
  const retriever = await createHybridRetriever(sources, {
    cachePath: await temporaryCache(t),
  });
  const result = retriever.retrieve("What must a rebuilder expect?");
  const evidence = result.results.map((item) => item.passage).join("\n");
  const expectedEvidence = [
    "1. MOCKERY",
    "2. OPPOSITION",
    "3. WEAK BUILDERS",
    "4. DISTRACTION",
    "5. FALSE VOICES",
    "PRAYER",
    "Build and Battle",
    "Restore Your Strength",
    "Stay Focused",
    "Develop Discernment",
  ];

  assert.equal(result.abstained, false);
  assert.equal(result.intent, "section_overview");
  assert.ok(result.results.length >= 10);
  assert.ok(
    result.results.every(
      (item) => item.source.id === "warfare-of-the-builder-july-2026",
    ),
  );
  assert.ok(expectedEvidence.every((phrase) => evidence.includes(phrase)));
});

test("specific opposition questions stay focused and retrieve the response", async (t) => {
  const sources = await loadApprovedSources();
  const retriever = await createHybridRetriever(sources, {
    cachePath: await temporaryCache(t),
  });
  const result = retriever.retrieve(
    "Explain the builder’s response to opposition.",
  );

  assert.equal(result.abstained, false);
  assert.equal(result.intent, "specific_detail");
  assert.ok(result.results.length <= 3);
  assert.ok(
    result.results.some(
      (item) =>
        item.passage.includes("The Builder's Response — “Build and Battle”") &&
        item.passage.includes("Nehemiah teaches that every builder must build and battle"),
    ),
  );
});

test("still abstains for questions unrelated to approved teachings", async (t) => {
  const sources = await loadApprovedSources();
  const retriever = await createHybridRetriever(sources, {
    cachePath: await temporaryCache(t),
  });
  const result = retriever.retrieve("How does quantum physics explain black holes?");

  assert.equal(result.abstained, true);
  assert.deepEqual(result.results, []);
});

test("overview matching uses the approved title and source structure for mercy", async (t) => {
  const sources = await loadApprovedSources();
  const retriever = await createHybridRetriever(sources, {
    cachePath: await temporaryCache(t),
  });
  const result = retriever.retrieve(
    "Give me an overview of THE REVELATION OF GOD’S MERCY.",
  );
  const evidence = result.results.map((item) => item.passage).join("\n");
  const expectedEvidence = [
    "The Bible presents Mercy as one of the deepest revelations",
    "1. Mercy Is the Nature of God",
    "2. Mercy Came Before Salvation",
    "3. Mercy Triumphs Over Judgment",
    "4. Jesus Is the Visible Expression of Mercy",
    "5. Mercy forgives",
    "6. Mercy Must Be Practiced by Believers",
    "7. Mercy Is Greater Than Religious Activity",
    "8. Mercy Sustains the Believer Every Day",
    "The Relationship Between Mercy, Grace, and Faith",
    "The gospel is ultimately the story of divine mercy.",
  ];

  assert.equal(result.abstained, false);
  assert.equal(result.intent, "document_overview");
  assert.ok(result.results.length >= 8);
  assert.ok(
    result.results.every(
      (item) => item.source.id === "revelation-of-gods-mercy-april-2026",
    ),
  );
  assert.ok(expectedEvidence.every((phrase) => evidence.includes(phrase)));

  const summary = retriever.retrieve("Summarize The Revelation of God's Mercy.");
  const summaryEvidence = summary.results
    .map((item) => item.passage)
    .join("\n");
  assert.equal(summary.intent, "document_overview");
  assert.ok(summary.results.length >= 8);
  assert.ok(summaryEvidence.includes("Mercy is God withholding the punishment"));
  assert.ok(summaryEvidence.includes("The gospel is ultimately the story of divine mercy."));
});

test("does not use a whole section to match incidental detail terms", async (t) => {
  const sources = await loadApprovedSources();
  const retriever = await createHybridRetriever(sources, {
    cachePath: await temporaryCache(t),
  });
  const result = retriever.retrieve("What does the teaching say about marriage?");

  assert.ok(
    result.results.every(
      (item) =>
        !item.passage.startsWith("PART 1: WHAT A REBUILDER MUST EXPECT"),
    ),
  );
});

test("definition questions rank direct topic definitions above incidental mentions", async (t) => {
  const fixture = source([
    "Before you ever looked for God, mercy was already looking for you.",
    "Mercy is God's compassionate response to human misery.",
  ]);
  const retriever = await createHybridRetriever([fixture], {
    cachePath: await temporaryCache(t),
  });
  const result = retriever.retrieve("Explain the meaning of God's mercy.");

  assert.equal(result.abstained, false);
  assert.equal(result.results[0].passage, fixture.passages[1]);
});

test("abstains when a definition request only matches incidental topic mentions", async (t) => {
  const sources = await loadApprovedSources();
  const retriever = await createHybridRetriever(sources, {
    cachePath: await temporaryCache(t),
  });
  const result = retriever.retrieve("Explain the meaning of God's anger.");

  assert.equal(result.abstained, true);
  assert.deepEqual(result.results, []);
});

test("rank fusion merges keyword and semantic candidates without duplicates", async (t) => {
  const fixture = source([
    "Mercy comforts people in deep sorrow and grief.",
    "Compassion and mercy bring comfort to those facing sorrow.",
    "The teaching also describes faith and grace.",
  ]);
  const retriever = await createHybridRetriever([fixture], {
    cachePath: await temporaryCache(t),
    minSemanticSimilarity: 0,
  });
  const result = retriever.retrieve("How does mercy comfort people in grief?");
  const passages = result.results.map((item) => item.passage);

  assert.equal(new Set(passages).size, passages.length);
  const merged = result.results.find((item) =>
    item.passage === fixture.passages[0],
  );
  assert.ok(merged);
  assert.deepEqual(merged.candidateOrigins, ["keyword", "semantic"]);
  assert.equal(typeof merged.keywordScore, "number");
  assert.equal(typeof merged.semanticSimilarity, "number");
  assert.equal(typeof merged.keywordRank, "number");
  assert.equal(typeof merged.semanticRank, "number");
});

test("semantic candidates cannot bypass negation or scope evidence", async (t) => {
  const fixture = source([
    "Mercy sustains our lives daily.",
    "Mercy can offer comfort in difficult seasons.",
  ]);
  const retriever = await createHybridRetriever([fixture], {
    cachePath: await temporaryCache(t),
    minSemanticSimilarity: 0,
    minSemanticLexicalCoverage: 0,
  });
  for (const question of [
    "Does mercy automatically sustain every life without exception?",
    "Does mercy not sustain our lives?",
    "Does only mercy sustain our lives?",
  ]) {
    assert.equal(retriever.retrieve(question).abstained, true, question);
  }
});

test("scope words cannot borrow unrelated anchors from another sentence", async (t) => {
  const fixture = source([
    "Jesus did not only preach mercy. People fast, give, and attend church, yet they do not receive grace.",
  ]);
  const retriever = await createHybridRetriever([fixture], {
    cachePath: await temporaryCache(t),
    minSemanticSimilarity: 0,
    minSemanticLexicalCoverage: 0,
  });
  const result = retriever.retrieve(
    "Does only fasting qualify people for mercy?",
    { minScore: 0.2 },
  );

  assert.equal(result.abstained, true);
  assert.deepEqual(result.results, []);
});

test("keeps a supported negated statement when its anchors share the clause", async (t) => {
  const fixture = source([
    "Mercy is not\nmerely pity or sympathy.",
    "The teaching also describes faith and grace.",
  ]);
  const retriever = await createHybridRetriever([fixture], {
    cachePath: await temporaryCache(t),
    minSemanticSimilarity: 0,
    minSemanticLexicalCoverage: 0,
  });
  const result = retriever.retrieve(
    "What does the sentence say mercy is not: pity or sympathy?",
    { minScore: 0.2 },
  );

  assert.equal(result.abstained, false);
  assert.ok(result.results.some((item) =>
    item.passage === fixture.passages[0],
  ));
});

test("high keyword overlap does not establish support for an absent guarantee", async (t) => {
  const fixture = source([
    "The merciful shall obtain mercy.",
    "Mercy is a compassionate response to human misery.",
  ]);
  const retriever = await createHybridRetriever([fixture], {
    cachePath: await temporaryCache(t),
    minSemanticSimilarity: 0,
    minSemanticLexicalCoverage: 0,
  });
  const result = retriever.retrieve(
    "Does the teaching guarantee that every merciful person will become wealthy?",
  );

  assert.equal(result.abstained, true);
});

test("abstains when a specific recommendation detail is absent", async (t) => {
  const fixture = source([
    "Surely goodness and mercy shall follow me all the days of my life.",
    "You can pray, fast, give offerings, and attend church regularly, yet lack mercy.",
  ]);
  const retriever = await createHybridRetriever([fixture], {
    cachePath: await temporaryCache(t),
  });
  const result = retriever.retrieve(
    "How many days should someone fast to receive mercy?",
  );

  assert.equal(result.abstained, true);
});

test("requires explicit numeric evidence for count questions", async (t) => {
  const fixture = source([
    "Mercy sustains our lives daily.",
    "You can pray, fast, give offerings, and attend church regularly, yet lack mercy.",
    "The teaching mentions mercy every morning.",
  ]);
  const retriever = await createHybridRetriever([fixture], {
    cachePath: await temporaryCache(t),
    minSemanticSimilarity: 0,
    minSemanticLexicalCoverage: 0,
  });
  const result = retriever.retrieve("How many days should someone fast?");

  assert.equal(result.abstained, true);
});

test("falls back to keyword-only retrieval if local embedding initialization fails", async () => {
  const retriever = await createHybridRetriever(
    [source([], "empty-source")],
    { cachePath: join(tmpdir(), "unused-hybrid-cache.json") },
  );

  assert.equal(retriever.semanticStatus, "unavailable");
  assert.match(retriever.semanticError, /No searchable approved passages/u);
  assert.equal(retriever.retrieve("mercy").semanticStatus, "unavailable");
  assert.equal(
    retriever.retrieve("mercy").fallbackReason,
    "embedding_initialization_failed",
  );
});

test("refuses an embedding cache path inside public assets or client source", async () => {
  await assert.rejects(
    createHybridRetriever(
      [source(["Mercy offers compassion."])],
      { cachePath: join(process.cwd(), "src", "unsafe-cache.json") },
    ),
    /outside public\/ and src\//u,
  );
});

test("caches embeddings and invalidates them when approved passage text changes", async (t) => {
  const cachePath = await temporaryCache(t);
  const original = source([
    "Mercy sustains life with compassion.",
    "Faith receives grace.",
  ]);
  const first = await createHybridRetriever([original], { cachePath });
  const saved = JSON.parse(await readFile(cachePath, "utf8"));
  const second = await createHybridRetriever([original], { cachePath });
  const changed = await createHybridRetriever(
    [source(["Mercy sustains life in a new way.", "Faith receives grace."])],
    { cachePath },
  );

  assert.equal(first.cacheStatus, "miss");
  assert.equal(second.cacheStatus, "hit");
  assert.equal(changed.cacheStatus, "invalidated");
  assert.notEqual(changed.sourceFingerprint, saved.sourceFingerprint);
  assert.equal(Object.hasOwn(saved.documents[0], "passage"), false);
});

test("hybrid ranking is deterministic across repeated calls and cache loads", async (t) => {
  const cachePath = await temporaryCache(t);
  const fixture = source([
    "Mercy offers compassion in times of trouble.",
    "Compassion gives comfort during hardship.",
    "Faith receives grace.",
  ]);
  const firstRetriever = await createHybridRetriever([fixture], {
    cachePath,
    minSemanticSimilarity: 0,
  });
  const secondRetriever = await createHybridRetriever([fixture], {
    cachePath,
    minSemanticSimilarity: 0,
  });
  const first = firstRetriever.retrieve("How can people be comforted in difficulty?");
  const repeated = firstRetriever.retrieve("How can people be comforted in difficulty?");
  const cached = secondRetriever.retrieve("How can people be comforted in difficulty?");
  const signature = (result) =>
    result.results.map(({ passage, fusedScore, candidateOrigins }) => ({
      passage,
      fusedScore,
      candidateOrigins,
    }));

  assert.deepEqual(signature(first), signature(repeated));
  assert.deepEqual(signature(first), signature(cached));
});
