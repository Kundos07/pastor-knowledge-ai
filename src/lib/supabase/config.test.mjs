import assert from "node:assert/strict";
import test from "node:test";
import {
  getSupabaseAdminConfig,
  getSupabaseAdminUserId,
  getSupabasePublicConfig,
  getSupabaseRetrievalConfig,
  SupabaseConfigurationError,
} from "./config.mjs";

const publicEnvironment = {
  NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_placeholder",
};

test("requires Supabase public configuration without revealing values", () => {
  assert.throws(
    () => getSupabasePublicConfig({}),
    (error) => {
      assert.ok(error instanceof SupabaseConfigurationError);
      assert.deepEqual(error.missingVariables, [
        "NEXT_PUBLIC_SUPABASE_URL",
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      ]);
      assert.doesNotMatch(error.message, /secret|key_value/iu);
      return true;
    },
  );
});

test("rejects malformed or insecure Supabase URLs", () => {
  assert.throws(
    () =>
      getSupabasePublicConfig({
        ...publicEnvironment,
        NEXT_PUBLIC_SUPABASE_URL: "http://example.supabase.co",
      }),
    /NEXT_PUBLIC_SUPABASE_URL/u,
  );
  assert.doesNotThrow(() =>
    getSupabasePublicConfig({
      ...publicEnvironment,
      NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321",
    }),
  );
});

test("requires a valid explicitly configured administrator UUID", () => {
  assert.throws(
    () => getSupabaseAdminUserId({}),
    (error) => {
      assert.deepEqual(error.missingVariables, ["SUPABASE_ADMIN_USER_ID"]);
      return true;
    },
  );
  assert.throws(
    () => getSupabaseAdminUserId({ SUPABASE_ADMIN_USER_ID: "not-an-id" }),
    SupabaseConfigurationError,
  );
});

test("returns only public configuration plus the separately server-side admin ID", () => {
  const result = getSupabaseAdminConfig({
    ...publicEnvironment,
    SUPABASE_ADMIN_USER_ID: "11111111-1111-4111-8111-111111111111",
    SUPABASE_SERVICE_ROLE_KEY: "must-not-be-read",
  });

  assert.deepEqual(result, {
    url: publicEnvironment.NEXT_PUBLIC_SUPABASE_URL,
    publishableKey: publicEnvironment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    adminUserId: "11111111-1111-4111-8111-111111111111",
  });
  assert.equal(Object.hasOwn(result, "serviceRoleKey"), false);
});

test("requires a server-only service role key for retrieval without exposing its value", () => {
  assert.throws(
    () =>
      getSupabaseRetrievalConfig({
        NEXT_PUBLIC_SUPABASE_URL: publicEnvironment.NEXT_PUBLIC_SUPABASE_URL,
      }),
    (error) => {
      assert.ok(error instanceof SupabaseConfigurationError);
      assert.deepEqual(error.missingVariables, ["SUPABASE_SERVICE_ROLE_KEY"]);
      assert.doesNotMatch(error.message, /placeholder-secret-value/u);
      return true;
    },
  );
});

test("returns only the endpoint and configured server-side retrieval credential", () => {
  const result = getSupabaseRetrievalConfig({
    NEXT_PUBLIC_SUPABASE_URL: publicEnvironment.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: "placeholder-secret-value",
  });

  assert.deepEqual(result, {
    url: publicEnvironment.NEXT_PUBLIC_SUPABASE_URL,
    serviceRoleKey: "placeholder-secret-value",
  });
});
