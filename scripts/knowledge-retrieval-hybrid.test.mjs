import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createHybridRetriever } from "./knowledge-retrieval-hybrid.mjs";
import { loadApprovedSources } from "./knowledge-retrieval.mjs";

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
