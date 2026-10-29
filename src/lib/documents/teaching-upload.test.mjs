import assert from "node:assert/strict";
import { File } from "node:buffer";
import test from "node:test";
import { createTeachingUploadHandler } from "./teaching-upload.mjs";

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const CREATED = {
  document_id: "22222222-2222-4222-8222-222222222222",
  revision_id: "33333333-3333-4333-8333-333333333333",
};

function makeRequest({
  filename = "teaching.pdf",
  bytes = "%PDF-1.7\nTeaching",
  mimeType = "application/pdf",
  title = "Teaching title",
  teachingDate = "2026-07-12",
  documentId = "",
} = {}) {
  const form = new FormData();
  form.set("title", title);
  form.set("teachingDate", teachingDate);
  if (documentId !== null && documentId !== undefined) {
    form.set("documentId", documentId);
  }
  form.set("file", new File([bytes], filename, { type: mimeType }));
  return new Request("https://example.test/api/admin/documents", {
    method: "POST",
    headers: { origin: "https://example.test" },
    body: form,
  });
}

function mockedClient({
  rpcError = null,
  storageError = null,
  statusError = null,
} = {}) {
  const calls = { rpc: [], uploads: [], updates: [] };
  const client = {
    rpc: async (...args) => {
      calls.rpc.push(args);
      return {
        data: rpcError ? null : [CREATED],
        error: rpcError,
      };
    },
    storage: {
      from: (bucket) => ({
        upload: async (...args) => {
          calls.uploads.push([bucket, ...args]);
          return { error: storageError };
        },
      }),
    },
    from: (table) => ({
      update: (values) => ({
        eq: (column, value) => {
          const conditions = [[column, value]];
          const query = {
            eq: (nextColumn, nextValue) => {
              conditions.push([nextColumn, nextValue]);
              return query;
            },
            then: (resolve, reject) =>
              Promise.resolve().then(() => {
                calls.updates.push({ table, values, conditions });
                return { error: statusError };
              }).then(resolve, reject),
          };
          return query;
        },
      }),
    }),
  };
  return { client, calls };
}

test("requires administrator authorization before parsing or writing an upload", async () => {
  const { client, calls } = mockedClient();
  let clientCalls = 0;
  const handler = createTeachingUploadHandler({
    authorize: async () => ({ status: "forbidden" }),
    createClient: async () => {
      clientCalls += 1;
      return client;
    },
  });

  const response = await handler(makeRequest());
  assert.equal(response.status, 403);
  assert.equal(clientCalls, 0);
  assert.equal(calls.rpc.length, 0);
  assert.equal(calls.uploads.length, 0);
});

test("atomically creates a pending uploaded revision before storing the private original", async () => {
  const { client, calls } = mockedClient();
  const handler = createTeachingUploadHandler({
    authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
    createClient: async () => client,
  });

  const response = await handler(makeRequest());
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.deepEqual(result, {
    documentId: CREATED.document_id,
    revisionId: CREATED.revision_id,
    title: "Teaching title",
    status: "uploaded",
  });
  assert.equal(calls.rpc.length, 1);
  assert.equal(calls.rpc[0][0], "create_teaching_document_upload");
  assert.equal(calls.rpc[0][1].p_author, "Pastor Oladosu Kehinde");
  assert.equal(calls.rpc[0][1].p_document_type, "teaching");
  assert.equal(calls.rpc[0][1].p_original_filename, "teaching.pdf");
  assert.equal(calls.rpc[0][1].p_document_id, null);
  assert.match(
    calls.rpc[0][1].p_original_storage_key,
    /^uploads\/[0-9a-f]{64}-[0-9a-f-]{36}\.pdf$/u,
  );
  assert.deepEqual(calls.uploads[0].slice(0, 2), [
    "teaching-originals",
    calls.rpc[0][1].p_original_storage_key,
  ]);
  assert.equal(calls.uploads[0][3].upsert, false);
  assert.equal(calls.updates.length, 0);
});

test("treats an empty document ID as a request to create a new teaching", async () => {
  const { client, calls } = mockedClient();
  const handler = createTeachingUploadHandler({
    authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
    createClient: async () => client,
  });

  const response = await handler(makeRequest({ documentId: "" }));

  assert.equal(response.status, 201);
  assert.equal(calls.rpc.length, 1);
  assert.equal(calls.rpc[0][1].p_document_id, null);
});

test("associates a new upload with the selected document as a pending revision", async () => {
  const { client, calls } = mockedClient();
  const handler = createTeachingUploadHandler({
    authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
    createClient: async () => client,
  });

  const response = await handler(
    makeRequest({ documentId: "44444444-4444-4444-8444-444444444444" }),
  );
  assert.equal(response.status, 201);
  assert.equal(
    calls.rpc[0][1].p_document_id,
    "44444444-4444-4444-8444-444444444444",
  );
});

test("rejects a non-empty invalid document ID before creating records", async () => {
  const { client, calls } = mockedClient();
  const handler = createTeachingUploadHandler({
    authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
    createClient: async () => client,
  });

  const response = await handler(makeRequest({ documentId: "not-a-uuid" }));
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.equal(body.error, "The selected document is invalid.");
  assert.equal(calls.rpc.length, 0);
  assert.equal(calls.uploads.length, 0);
});

test("rejects invalid files before creating records", async () => {
  const { client, calls } = mockedClient();
  const handler = createTeachingUploadHandler({
    authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
    createClient: async () => client,
  });

  const response = await handler(
    makeRequest({ filename: "teaching.pdf", bytes: "not a pdf" }),
  );
  assert.equal(response.status, 400);
  assert.equal(calls.rpc.length, 0);
  assert.equal(calls.uploads.length, 0);
});

test("does not upload a file when the atomic database record operation fails", async () => {
  const { client, calls } = mockedClient({ rpcError: { code: "23505" } });
  const handler = createTeachingUploadHandler({
    authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
    createClient: async () => client,
  });

  const response = await handler(makeRequest());
  assert.equal(response.status, 409);
  assert.equal(calls.uploads.length, 0);
});

test("marks a linked revision failed when private storage upload fails", async () => {
  const { client, calls } = mockedClient({
    storageError: { message: "provider detail must not be returned" },
  });
  const handler = createTeachingUploadHandler({
    authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
    createClient: async () => client,
  });

  const response = await handler(makeRequest());
  const body = await response.json();
  assert.equal(response.status, 502);
  assert.match(body.error, /marked failed/u);
  assert.doesNotMatch(body.error, /provider detail/u);
  assert.deepEqual(calls.updates, [
    {
      table: "teaching_document_revisions",
      values: {
        processing_status: "failed",
        processing_error: "original_unavailable",
      },
      conditions: [
        ["id", CREATED.revision_id],
        ["document_id", CREATED.document_id],
      ],
    },
  ]);
});

test("reports when a storage failure cannot be reflected in the revision status", async () => {
  const { client } = mockedClient({
    storageError: { message: "storage failure" },
    statusError: { message: "database failure" },
  });
  const handler = createTeachingUploadHandler({
    authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
    createClient: async () => client,
  });

  const response = await handler(makeRequest());
  const body = await response.json();
  assert.equal(response.status, 502);
  assert.match(body.error, /status could not be updated/u);
  assert.doesNotMatch(body.error, /database failure/u);
});
