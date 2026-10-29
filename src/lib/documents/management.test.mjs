import assert from "node:assert/strict";
import test from "node:test";
import {
  createTeachingDocumentListHandler,
  createTeachingDocumentRevisionHandlers,
  groupAdminDocumentRows,
} from "./management.mjs";

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const REVISION_ID = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "33333333-3333-4333-8333-333333333333";

function createPdf(text) {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let document = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(document));
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(document);
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    document += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(document);
}

function routeContext() {
  return {
    params: Promise.resolve({
      documentId: DOCUMENT_ID,
      revisionId: REVISION_ID,
    }),
  };
}

function postRequest(body) {
  return new Request(
    `https://example.test/api/admin/documents/${DOCUMENT_ID}/revisions/${REVISION_ID}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://example.test" },
      body: JSON.stringify(body),
    },
  );
}

test("groups every revision beneath its document without discarding history", () => {
  const grouped = groupAdminDocumentRows(
    [{ id: DOCUMENT_ID, active_revision_id: REVISION_ID }],
    [
      { id: REVISION_ID, document_id: DOCUMENT_ID, revision_number: 2 },
      { id: "44444444-4444-4444-8444-444444444444", document_id: DOCUMENT_ID, revision_number: 1 },
    ],
  );
  assert.equal(grouped[0].revisions.length, 2);
});

test("paginates the protected admin document list and rejects invalid offsets", async () => {
  let clientCalls = 0;
  const handler = createTeachingDocumentListHandler({
    authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
    createClient: async () => {
      clientCalls += 1;
      return {
        from: (table) => ({
          select: () => table === "teaching_documents"
            ? {
                order: () => ({
                  range: async (start, end) => {
                    assert.deepEqual([start, end], [100, 200]);
                    return {
                      data: [{ id: DOCUMENT_ID, active_revision_id: REVISION_ID }],
                      error: null,
                    };
                  },
                }),
              }
            : {
                in: () => ({
                  order: async () => ({
                    data: [
                      {
                        id: REVISION_ID,
                        document_id: DOCUMENT_ID,
                        revision_number: 1,
                        original_filename: "teaching.pdf",
                      },
                    ],
                    error: null,
                  }),
                }),
              },
        }),
      };
    },
  });
  const response = await handler(
    new Request("https://example.test/api/admin/documents?offset=100"),
  );
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.offset, 100);
  assert.equal(result.documents[0].revisions[0].original_filename, "teaching.pdf");

  const invalid = await handler(
    new Request("https://example.test/api/admin/documents?offset=-1"),
  );
  assert.equal(invalid.status, 400);
  assert.equal(clientCalls, 1);
});

test("requires administrator authorization before processing or review actions", async () => {
  let clientCalls = 0;
  const handlers = createTeachingDocumentRevisionHandlers({
    authorize: async () => ({ status: "forbidden" }),
    createClient: async () => {
      clientCalls += 1;
      return {};
    },
  });

  const response = await handlers.processRevision(
    postRequest({ action: "process" }),
    routeContext(),
  );
  assert.equal(response.status, 403);
  const reviewResponse = await handlers.reviewRevision(
    new Request("https://example.test/api/review", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: "approve" }),
    }),
    routeContext(),
  );
  assert.equal(reviewResponse.status, 403);
  assert.equal(clientCalls, 0);
});

test("uses a database claim to prevent concurrent duplicate processing", async () => {
  const calls = [];
  let storageCalls = 0;
  const handlers = createTeachingDocumentRevisionHandlers({
    authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
    createClient: async () => ({
      rpc: async (name, args) => {
        calls.push([name, args]);
        return { data: false, error: null };
      },
      storage: {
        from: () => ({
          download: async () => {
            storageCalls += 1;
            return { data: null, error: null };
          },
        }),
      },
    }),
  });

  const response = await handlers.processRevision(
    postRequest({ action: "process" }),
    routeContext(),
  );
  assert.equal(response.status, 409);
  assert.equal(calls[0][0], "claim_teaching_document_processing");
  assert.equal(calls[0][1].p_retry, false);
  assert.equal(storageCalls, 0);
});

test("processes a claimed stored original and saves page-aware passages atomically", async () => {
  const calls = [];
  const original = createPdf("Grace and mercy are central to this teaching");
  const handlers = createTeachingDocumentRevisionHandlers({
    authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
    createClient: async () => ({
      rpc: async (name, args) => {
        calls.push([name, args]);
        return { data: true, error: null };
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              single: async () => ({
                data: {
                  id: REVISION_ID,
                  document_id: DOCUMENT_ID,
                  original_filename: "teaching.pdf",
                  original_storage_key: "uploads/original.pdf",
                  title: "Test teaching",
                  teaching_date: "2026-10-28",
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
      storage: {
        from: () => ({
          download: async () => ({
            data: new Blob([original]),
            error: null,
          }),
        }),
      },
    }),
  });

  const response = await handlers.processRevision(
    postRequest({ action: "process" }),
    routeContext(),
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "review_required");
  assert.equal(calls[0][0], "claim_teaching_document_processing");
  assert.equal(calls[1][0], "complete_teaching_document_processing");
  assert.match(calls[1][1].p_extracted_text, /Grace and mercy/u);
  assert.equal(calls[1][1].p_passages[0].pageStart, 1);
  assert.equal(calls[1][1].p_passages[0].passageIndex, 0);
});

test("reports safe failure categories and makes only transient extraction failures retryable", async () => {
  const calls = [];
  const handlers = createTeachingDocumentRevisionHandlers({
    authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
    createClient: async () => ({
      rpc: async (name, args) => {
        calls.push([name, args]);
        return name === "claim_teaching_document_processing"
          ? { data: true, error: null }
          : { data: true, error: null };
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              single: async () => ({ data: null, error: { message: "private details" } }),
            }),
          }),
        }),
      }),
    }),
  });
  const response = await handlers.processRevision(
    postRequest({ action: "retry" }),
    routeContext(),
  );
  const body = await response.json();
  assert.equal(response.status, 422);
  assert.equal(body.code, "original_unavailable");
  assert.doesNotMatch(JSON.stringify(body), /private details/u);
  assert.equal(calls[0][1].p_retry, true);
  assert.equal(calls[1][0], "fail_teaching_document_processing");
  assert.equal(calls[1][1].p_error, "original_unavailable");
});

test("logs only the safe processing stage and category in development", async () => {
  const calls = [];
  const originalNodeEnv = process.env.NODE_ENV;
  const originalConsoleError = console.error;
  process.env.NODE_ENV = "development";
  console.error = (...args) => calls.push(args);

  try {
    const handlers = createTeachingDocumentRevisionHandlers({
      authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
      createClient: async () => ({
        rpc: async (name) =>
          name === "claim_teaching_document_processing"
            ? { data: true, error: null }
            : name === "complete_teaching_document_processing"
              ? {
                  data: null,
                  error: {
                    message: "private teaching text and secret diagnostic",
                  },
                }
              : { data: true, error: null },
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    id: REVISION_ID,
                    document_id: DOCUMENT_ID,
                    original_filename: "private-filename.pdf",
                    original_storage_key: "private-storage-key",
                    title: "Private teaching title",
                    teaching_date: null,
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
        storage: {
          from: () => ({
            download: async () => ({
              data: new Blob([createPdf("Private teaching contents")]),
              error: null,
            }),
          }),
        },
      }),
    });

    const response = await handlers.processRevision(
      postRequest({ action: "process" }),
      routeContext(),
    );
    const responseBody = await response.text();

    assert.equal(response.status, 422);
    assert.doesNotMatch(
      responseBody,
      /private teaching|secret diagnostic|private-filename|private-storage/u,
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "Document processing failed");
    assert.deepEqual(calls[0][1], {
      stage: "database_completion",
      category: "extraction_failed",
    });
    assert.doesNotMatch(JSON.stringify(calls), /private teaching|secret diagnostic/u);

    process.env.NODE_ENV = "production";
    const productionResponse = await handlers.processRevision(
      postRequest({ action: "process" }),
      routeContext(),
    );
    assert.equal(productionResponse.status, 422);
    assert.equal(calls.length, 1);
  } finally {
    console.error = originalConsoleError;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }
});

test("review decisions are explicit and use the guarded database transition", async () => {
  const calls = [];
  const handlers = createTeachingDocumentRevisionHandlers({
    authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
    createClient: async () => ({
      rpc: async (name, args) => {
        calls.push([name, args]);
        return { data: true, error: null };
      },
    }),
  });
  const response = await handlers.reviewRevision(
    new Request("https://example.test/api/review", {
      method: "PATCH",
      headers: { "content-type": "application/json", origin: "https://example.test" },
      body: JSON.stringify({ decision: "approve" }),
    }),
    routeContext(),
  );
  assert.equal(response.status, 200);
  assert.equal(calls[0][0], "review_teaching_document_revision");
  assert.equal(calls[0][1].p_decision, "approve");
});
