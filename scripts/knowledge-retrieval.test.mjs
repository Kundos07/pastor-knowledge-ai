import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  loadApprovedSources,
  retrievePassages,
} from "./knowledge-retrieval.mjs";

const HEADER = [
  "Title: Fixture teaching",
  "Teaching date: 2026-04",
  "Preacher: Pastor Example",
  "Source filename: fixture.pdf",
  "",
  "----- Extracted text -----",
  "",
].join("\n");

async function createFixture(t, records = [], documents = {}) {
  const projectRoot = await mkdtemp(join(tmpdir(), "pastor-knowledge-test-"));
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  await mkdir(join(projectRoot, "knowledge", "originals"), { recursive: true });
  await mkdir(join(projectRoot, "knowledge", "processed"), { recursive: true });
  for (const [filename, content] of Object.entries(documents)) {
    await writeFile(join(projectRoot, "knowledge", "processed", filename), content);
  }
  await writeFile(
    join(projectRoot, "knowledge", "manifest.json"),
    JSON.stringify({ sources: records }),
  );
  return projectRoot;
}

function sourceRecord({
  id = "fixture",
  status = "approved",
  processedFile = "fixture.txt",
  ...overrides
} = {}) {
  return {
    id,
    title: "Fixture teaching",
    date: "2026-04",
    preacher: "Pastor Example",
    original_file: "knowledge/originals/fixture.pdf",
    processed_file: `knowledge/processed/${processedFile}`,
    format: "pdf",
    language: "en",
    processing_status: status,
    ...overrides,
  };
}

test("accepts both approved statuses and excludes pending and unknown statuses", async (t) => {
  const records = [
    sourceRecord({ id: "legacy", status: "reviewed_approved", processedFile: "legacy.txt" }),
    sourceRecord({ id: "current", status: "approved", processedFile: "current.txt" }),
    sourceRecord({ id: "pending", status: "pending_review", processedFile: "pending.txt" }),
    sourceRecord({ id: "unknown", status: "approved_by_someone", processedFile: "unknown.txt" }),
    { processing_status: "pending_review" },
  ];
  const projectRoot = await createFixture(
    t,
    records,
    Object.fromEntries(
      ["legacy", "current", "pending", "unknown"].map((name) => [
        `${name}.txt`,
        `${HEADER}Mercy and grace.`,
      ]),
    ),
  );

  const sources = await loadApprovedSources({ projectRoot });
  assert.deepEqual(sources.map((source) => source.metadata.id), ["legacy", "current"]);
});

test("retrieves a relevant mercy passage from the actual approved teaching", async () => {
  const projectRoot = fileURLToPath(new URL("../", import.meta.url));
  const sources = await loadApprovedSources({ projectRoot });
  const result = retrievePassages(sources, "What does God's mercy mean?");

  assert.equal(result.abstained, false);
  assert.ok(result.results.some((item) => /mercy/iu.test(item.passage)));
  assert.equal(result.results[0].source.title, "THE REVELATION OF GOD’S MERCY");
});

test("ranks broader distinct-term coverage above repeated single-term matches", async (t) => {
  const projectRoot = await createFixture(
    t,
    [sourceRecord()],
    {
      "fixture.txt": [
        HEADER,
        "Mercy grace faith.",
        "",
        "Mercy grace.",
        "",
        "Mercy mercy mercy mercy mercy.",
      ].join("\n"),
    },
  );
  const [source] = await loadApprovedSources({ projectRoot });
  const result = retrievePassages([source], "mercy grace faith", { minScore: 0.3 });

  assert.equal(result.abstained, false);
  assert.equal(result.results[0].passage, "Mercy grace faith.");
  assert.equal(result.results[0].score, 1);
});

test("applies the configurable minimum relevance score", async (t) => {
  const projectRoot = await createFixture(
    t,
    [sourceRecord()],
    { "fixture.txt": `${HEADER}Mercy helps people.` },
  );
  const [source] = await loadApprovedSources({ projectRoot });
  const question = "mercy grace faith";

  assert.equal(retrievePassages([source], question, { minScore: 0.3 }).abstained, false);
  assert.equal(retrievePassages([source], question, { minScore: 0.5 }).abstained, true);
});

test("abstains for unrelated and differently phrased questions with insufficient overlap", async (t) => {
  const projectRoot = await createFixture(
    t,
    [sourceRecord()],
    { "fixture.txt": `${HEADER}Mercy helps people through compassion.` },
  );
  const [source] = await loadApprovedSources({ projectRoot });

  assert.equal(
    retrievePassages([source], "How do I configure a TypeScript compiler?").abstained,
    true,
  );
  const differentlyPhrased = retrievePassages(
    [source],
    "How does compassion comfort someone in grief?",
  );
  assert.equal(differentlyPhrased.abstained, true);
  assert.equal(differentlyPhrased.reason, "below_relevance_threshold");
});

test("returns clear validation results for empty and stop-word-only questions", async (t) => {
  const projectRoot = await createFixture(
    t,
    [sourceRecord()],
    { "fixture.txt": `${HEADER}Mercy helps people.` },
  );
  const [source] = await loadApprovedSources({ projectRoot });

  assert.equal(retrievePassages([source], "   ").reason, "empty_query");
  assert.equal(retrievePassages([source], "the is and to of").reason, "no_searchable_terms");
});

test("formats the below-threshold abstention message with a space", async (t) => {
  const projectRoot = await createFixture(
    t,
    [sourceRecord()],
    { "fixture.txt": `${HEADER}Mercy helps people.` },
  );
  const [source] = await loadApprovedSources({ projectRoot });
  const result = retrievePassages([source], "unrelated query");

  assert.equal(result.abstained, true);
  assert.equal(
    result.message,
    "The available approved teachings do not contain a sufficiently relevant passage for this question.",
  );
});

test("matches case-insensitively and preserves the exact source passage", async (t) => {
  const passage = "Mercy forgives ,mercy empowers.";
  const projectRoot = await createFixture(
    t,
    [sourceRecord()],
    { "fixture.txt": `${HEADER}${passage}` },
  );
  const [source] = await loadApprovedSources({ projectRoot });
  const result = retrievePassages([source], "FORGIVES EMPOWERS");

  assert.equal(result.abstained, false);
  assert.equal(result.results[0].passage, passage);
});

test("returns validated manifest attribution without inventing missing metadata", async (t) => {
  const projectRoot = await createFixture(
    t,
    [
      sourceRecord({
        preacher: undefined,
        preacher_metadata_source: undefined,
      }),
    ],
    { "fixture.txt": `${HEADER}Faith receives grace.` },
  );
  const [source] = await loadApprovedSources({ projectRoot });
  const result = retrievePassages([source], "faith grace");

  assert.equal(result.results[0].source.title, "Fixture teaching");
  assert.equal(result.results[0].source.date, "2026-04");
  assert.equal(result.results[0].source.filename, "fixture.pdf");
  assert.equal(result.results[0].source.preacher, undefined);
});

test("fails explicitly when an approved processed text file is missing", async (t) => {
  const projectRoot = await createFixture(t, [sourceRecord()]);
  await assert.rejects(
    loadApprovedSources({ projectRoot }),
    /processed text is missing or unreadable/u,
  );
});

test("rejects malformed approved records instead of treating them as approved", async (t) => {
  const projectRoot = await createFixture(
    t,
    [sourceRecord({ title: undefined })],
    { "fixture.txt": `${HEADER}Mercy.` },
  );

  await assert.rejects(
    loadApprovedSources({ projectRoot }),
    /missing valid title metadata/u,
  );
});

test("rejects manifest paths that traverse outside knowledge", async (t) => {
  const projectRoot = await createFixture(
    t,
    [sourceRecord({ processed_file: "knowledge/processed/../../outside.txt" })],
  );

  await assert.rejects(
    loadApprovedSources({ projectRoot }),
    /path outside knowledge\/processed/u,
  );
});

test("retrieval does not modify the manifest or processed teaching text", async (t) => {
  const content = `${HEADER}Mercy and faith are present.`;
  const projectRoot = await createFixture(
    t,
    [sourceRecord()],
    { "fixture.txt": content },
  );
  const manifestPath = join(projectRoot, "knowledge", "manifest.json");
  const processedPath = join(projectRoot, "knowledge", "processed", "fixture.txt");
  const originalManifest = await readFile(manifestPath, "utf8");
  const originalText = await readFile(processedPath, "utf8");
  const [source] = await loadApprovedSources({ projectRoot });
  retrievePassages([source], "mercy faith");

  assert.equal(await readFile(manifestPath, "utf8"), originalManifest);
  assert.equal(await readFile(processedPath, "utf8"), originalText);
});

test("rejects a processed symlink that resolves outside knowledge/processed", async (t) => {
  const projectRoot = await createFixture(t, [sourceRecord()]);
  const outsidePath = join(projectRoot, "outside.txt");
  const processedPath = join(projectRoot, "knowledge", "processed", "fixture.txt");
  await writeFile(outsidePath, `${HEADER}Mercy.`);
  try {
    const { symlink } = await import("node:fs/promises");
    await symlink(outsidePath, processedPath);
  } catch (error) {
    if (error.code === "EPERM" || error.code === "EACCES") {
      t.skip("Creating symlinks is not permitted in this Windows environment.");
      return;
    }
    throw error;
  }

  await assert.rejects(
    loadApprovedSources({ projectRoot }),
    /resolves outside knowledge\/processed/u,
  );
});
