import assert from "node:assert/strict";
import test from "node:test";
import { getSupabaseRetrievalConfig } from "./config.mjs";
import { createSupabaseRetrievalClient } from "./retrieval-client.mjs";

test("reads injected retrieval environment and initializes a client without exposing credentials", () => {
  const environment = {
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-only-placeholder-not-a-credential",
  };
  const calls = [];
  const client = { rpc: () => {} };
  const config = getSupabaseRetrievalConfig(environment);
  const result = createSupabaseRetrievalClient({
    createClient: (...args) => {
      calls.push(args);
      return client;
    },
    ...config,
  });

  assert.equal(result, client);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], environment.NEXT_PUBLIC_SUPABASE_URL);
  assert.equal(calls[0][1], environment.SUPABASE_SERVICE_ROLE_KEY);
  assert.deepEqual(calls[0][2], {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
});

test("creates a non-persistent retrieval client without visitor session options", () => {
  const calls = [];
  const client = { rpc: () => {} };
  const result = createSupabaseRetrievalClient({
    createClient: (...args) => {
      calls.push(args);
      return client;
    },
    url: "https://example.supabase.co",
    serviceRoleKey: "non-production-test-placeholder",
  });

  assert.equal(result, client);
  assert.deepEqual(calls, [
    [
      "https://example.supabase.co",
      "non-production-test-placeholder",
      {
        auth: {
          autoRefreshToken: false,
          detectSessionInUrl: false,
          persistSession: false,
        },
      },
    ],
  ]);
});

test("rejects incomplete retrieval client configuration", () => {
  assert.throws(
    () =>
      createSupabaseRetrievalClient({
        createClient: () => ({}),
        url: "https://example.supabase.co",
        serviceRoleKey: "",
      }),
    /Valid server-side Supabase retrieval configuration/u,
  );
});
