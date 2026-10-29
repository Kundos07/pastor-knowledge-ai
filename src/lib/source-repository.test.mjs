import assert from "node:assert/strict";
import test from "node:test";
import {
  createKnowledgeSourceLoader,
  createSupabaseTeachingSourceLoader,
  KnowledgeSourceError,
} from "./source-repository.mjs";
import { retrievePassages } from "../../scripts/knowledge-retrieval.mjs";
import { createKnowledgeAnswerService } from "./knowledge-answer.mjs";

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const REVISION_ID = "22222222-2222-4222-8222-222222222222";

function passage(overrides = {}) {
  return {
    document_id: DOCUMENT_ID,
    revision_id: REVISION_ID,
    active_revision_id: REVISION_ID,
    revision_number: 1,
    title: "Teaching title",
    author: "Pastor",
    teaching_date: "2026-10-28",
    passage_index: 0,
    passage: "Grace and mercy are supported here.",
    page_start: 4,
    page_end: 4,
    section: "The Promise of Mercy",
    structure: { sectionId: 1 },
    processing_status: "approved",
    approval_status: "approved",
    ...overrides,
  };
}

test("maps only active approved Supabase passages into the existing retriever source shape", async () => {
  const rows = [
    passage(),
    passage({
      passage_index: 1,
      passage: "A second supported passage.",
      page_start: 5,
      page_end: 5,
    }),
    passage({ processing_status: "review_required" }),
    passage({ processing_status: "uploaded" }),
    passage({
      processing_status: "processing",
      approval_status: "pending",
    }),
    passage({ approval_status: "rejected", processing_status: "rejected" }),
    passage({ processing_status: "failed" }),
    passage({ active_revision_id: "33333333-3333-4333-8333-333333333333" }),
  ];
  const loader = createSupabaseTeachingSourceLoader({
    createClient: async () => ({
      rpc: async () => ({ data: rows, error: null }),
    }),
  });

  const [source] = await loader();
  assert.deepEqual(source.metadata, {
    id: DOCUMENT_ID,
    revisionId: REVISION_ID,
    revisionNumber: 1,
    title: "Teaching title",
    preacher: "Pastor",
    date: "2026-10-28",
  });
  assert.deepEqual(source.passages, [
    "Grace and mercy are supported here.",
    "A second supported passage.",
  ]);
  assert.equal(source.passageStructure[0].pageStart, 4);
  assert.equal(source.passageStructure[0].sectionHeading, "The Promise of Mercy");
});

test("fails closed when the published passage RPC fails or has no active approved rows", async () => {
  for (const result of [
    { data: null, error: { message: "private database detail" } },
    { data: [passage({ processing_status: "failed" })], error: null },
  ]) {
    const loader = createSupabaseTeachingSourceLoader({
      createClient: async () => ({ rpc: async () => result }),
    });
    await assert.rejects(loader, (error) => {
      assert.ok(error instanceof KnowledgeSourceError);
      assert.doesNotMatch(error.message, /private database detail/u);
      return true;
    });
  }
});

test("paginates the approved passage repository", async () => {
  const calls = [];
  const loader = createSupabaseTeachingSourceLoader({
    createClient: async () => ({
      rpc: async (_name, args) => {
        calls.push(args);
        if (args.p_offset === 0) {
          return {
            data: Array.from({ length: 500 }, (_, index) =>
              passage({ passage_index: index }),
            ),
            error: null,
          };
        }
        return { data: [passage({ passage_index: 500 })], error: null };
      },
    }),
  });

  const sources = await loader();
  assert.deepEqual(calls, [
    { p_offset: 0, p_limit: 500 },
    { p_offset: 500, p_limit: 500 },
  ]);
  assert.equal(sources[0].passages.length, 501);
});

test("production always selects Supabase; development keeps local sources by default", async () => {
  const calls = [];
  const makeLoader = (environment) =>
    createKnowledgeSourceLoader({
      environment,
      loadLocal: async () => {
        calls.push("local");
        return [];
      },
      loadSupabase: async () => {
        calls.push("supabase");
        return [];
      },
    });

  await makeLoader({ NODE_ENV: "production", KNOWLEDGE_SOURCE: "local" })();
  await makeLoader({ NODE_ENV: "development" })();
  await makeLoader({ NODE_ENV: "development", KNOWLEDGE_SOURCE: "supabase" })();
  assert.deepEqual(calls, ["supabase", "local", "supabase"]);
});

test("Supabase-backed evidence keeps exact citations and abstains when unsupported", async () => {
  const loadSources = createSupabaseTeachingSourceLoader({
    createClient: async () => ({
      rpc: async () => ({
        data: [passage()],
        error: null,
      }),
    }),
  });
  let generationCount = 0;
  const service = createKnowledgeAnswerService({
    loadSources,
    createRetriever: async (sources) => ({
      retrieve: (question) => retrievePassages(sources, question),
    }),
    generateAnswer: async () => {
      generationCount += 1;
      return "The approved teaching connects grace and mercy [1].";
    },
  });

  const supported = await service.answerQuestion("grace and mercy");
  assert.equal(supported.status, "answered");
  assert.equal(supported.citations[0].title, "Teaching title");
  assert.equal(supported.citations[0].sourceId, DOCUMENT_ID);
  assert.match(supported.citations[0].passage, /Grace and mercy/u);

  const unsupported = await service.answerQuestion("weather forecast");
  assert.equal(unsupported.status, "abstained");
  assert.deepEqual(unsupported.citations, []);
  assert.equal(generationCount, 1);
});
