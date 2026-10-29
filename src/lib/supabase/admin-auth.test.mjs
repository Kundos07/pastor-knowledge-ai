import assert from "node:assert/strict";
import test from "node:test";
import {
  authorizeAdministrator,
  createAdminApiHandler,
  isAdminMutationRequest,
  isSameOriginMutationRequest,
} from "./admin-auth.mjs";

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";

function authClient(user, error = null) {
  return {
    auth: {
      getUser: async () => ({ data: { user }, error }),
    },
  };
}

test("authorizes only the explicitly configured authenticated administrator", async () => {
  const result = await authorizeAdministrator({
    createClient: async () => authClient({ id: ADMIN_ID }),
    adminUserId: ADMIN_ID,
  });

  assert.deepEqual(result, { status: "authorized", userId: ADMIN_ID });
});

test("rejects missing sessions and authenticated non-admin users", async () => {
  assert.deepEqual(
    await authorizeAdministrator({
      createClient: async () => authClient(null),
      adminUserId: ADMIN_ID,
    }),
    { status: "unauthenticated" },
  );
  assert.deepEqual(
    await authorizeAdministrator({
      createClient: async () =>
        authClient({ id: "22222222-2222-4222-8222-222222222222" }),
      adminUserId: ADMIN_ID,
    }),
    { status: "forbidden" },
  );
});

test("fails closed when Supabase auth is unavailable or not configured", async () => {
  assert.deepEqual(
    await authorizeAdministrator({
      createClient: async () => authClient(null, new Error("service unavailable")),
      adminUserId: ADMIN_ID,
    }),
    { status: "unavailable" },
  );
  assert.deepEqual(
    await authorizeAdministrator({
      createClient: async () => authClient({ id: ADMIN_ID }),
      adminUserId: "",
    }),
    { status: "unavailable" },
  );
});

test("admin API wrapper blocks unauthorized calls before invoking handlers", async () => {
  for (const [authorization, expectedStatus] of [
    [{ status: "unauthenticated" }, 401],
    [{ status: "forbidden" }, 403],
    [{ status: "unavailable" }, 503],
  ]) {
    let handlerCalls = 0;
    const handle = createAdminApiHandler(
      async () => {
        handlerCalls += 1;
        return Response.json({ ok: true });
      },
      { authorize: async () => authorization },
    );
    const response = await handle(new Request("https://example.test/api/admin"));

    assert.equal(response.status, expectedStatus);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(handlerCalls, 0);
  }
});

test("admin API wrapper supplies the authorized identity to the handler", async () => {
  const handle = createAdminApiHandler(
    async (_request, userId) => Response.json({ userId }),
    {
      authorize: async () => ({ status: "authorized", userId: ADMIN_ID }),
    },
  );
  const response = await handle(new Request("https://example.test/api/admin"));

  assert.deepEqual(await response.json(), { userId: ADMIN_ID });
});

test("requires same-origin browser requests for admin API mutations", () => {
  assert.equal(
    isSameOriginMutationRequest(
      new Request("https://example.test/api/admin/documents", {
        method: "POST",
        headers: { origin: "https://example.test" },
      }),
    ),
    true,
  );
  assert.equal(
    isSameOriginMutationRequest(
      new Request("https://example.test/api/admin/documents", {
        method: "POST",
        headers: { origin: "https://attacker.test" },
      }),
    ),
    false,
  );
  assert.equal(
    isSameOriginMutationRequest(
      new Request("https://example.test/api/admin/documents", {
        method: "POST",
      }),
    ),
    false,
  );
  assert.equal(
    isSameOriginMutationRequest(
      new Request("https://example.test/api/admin/documents", {
        method: "GET",
      }),
    ),
    false,
  );
  assert.equal(
    isAdminMutationRequest(
      new Request("https://example.test/api/admin/documents", { method: "POST" }),
    ),
    true,
  );
  assert.equal(
    isAdminMutationRequest(
      new Request("https://example.test/api/admin/documents", { method: "GET" }),
    ),
    false,
  );
});
