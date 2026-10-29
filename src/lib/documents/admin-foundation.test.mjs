import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("admin proxy covers the future admin page and API namespaces", async () => {
  const proxy = await readFile(new URL("../../../proxy.ts", import.meta.url), "utf8");
  const layout = await readFile(
    new URL("../../app/admin/(protected)/layout.tsx", import.meta.url),
    "utf8",
  );
  const dashboard = await readFile(
    new URL("../../app/admin/(protected)/page.tsx", import.meta.url),
    "utf8",
  );
  const login = await readFile(
    new URL("../../app/admin/login/page.tsx", import.meta.url),
    "utf8",
  );
  assert.match(proxy, /matcher:\s*\["\/admin\/:path\*",\s*"\/api\/admin\/:path\*"\]/u);
  assert.match(proxy, /path === "\/admin\/login"/u);
  assert.match(proxy, /userId !== config\.adminUserId/u);
  assert.match(proxy, /auth\.getClaims\(\)/u);
  assert.match(proxy, /!isSameOriginMutationRequest\(request\)/u);
  assert.match(layout, /await connection\(\)/u);
  assert.match(layout, /<Suspense/u);
  assert.match(layout, /authorizeCurrentAdministrator\(\)/u);
  assert.match(layout, /signOutAdministrator/u);
  assert.doesNotMatch(dashboard, /signOutAdministrator/u);
  assert.doesNotMatch(login, /authorizeCurrentAdministrator/u);
  assert.match(login, /<Suspense/u);
});

test("privileged Supabase keys are absent from example configuration and browser modules", async () => {
  const environment = await readFile(
    new URL("../../../.env.example", import.meta.url),
    "utf8",
  );
  const client = await readFile(
    new URL("../supabase/server.ts", import.meta.url),
    "utf8",
  );
  assert.match(environment, /NEXT_PUBLIC_SUPABASE_URL=/u);
  assert.match(environment, /NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=/u);
  assert.match(environment, /SUPABASE_ADMIN_USER_ID=/u);
  assert.doesNotMatch(environment, /SERVICE_ROLE|SECRET_KEY/iu);
  assert.doesNotMatch(client, /SERVICE_ROLE|SECRET_KEY/iu);
});

test("database migration keeps document records and original storage private", async () => {
  const migration = await readFile(
    new URL("../../../supabase/migrations/202610280001_admin_document_foundation.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /enable row level security/iu);
  assert.match(migration, /public\.is_document_admin\(\)/u);
  assert.match(migration, /values \('teaching-originals', 'teaching-originals', false\)/u);
  assert.match(migration, /processing_status in \('uploaded', 'processing', 'needs_review', 'failed'\)/u);
  assert.match(migration, /approval_status in \('pending', 'approved', 'rejected'\)/u);
  assert.match(migration, /invalid document lifecycle transition/iu);
  assert.match(migration, /Only an approved revision can be active/iu);
  assert.match(migration, /content hash before approval/iu);
  assert.match(migration, /New document revisions must begin in uploaded state/iu);
  assert.doesNotMatch(migration, /for all to anon/iu);
  assert.doesNotMatch(
    migration,
    /create policy teaching_originals_admin_(?:update|delete)/iu,
  );
});

test("upload record RPC uses the existing RLS-protected schema and pending lifecycle", async () => {
  const migration = await readFile(
    new URL("../../../supabase/migrations/202610280002_atomic_teaching_upload.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /security invoker/iu);
  assert.match(migration, /insert into public\.teaching_documents default values/iu);
  assert.match(migration, /insert into public\.teaching_document_revisions/iu);
  assert.match(migration, /'uploaded',\s*'pending',\s*null/iu);
  assert.match(migration, /grant execute on function public\.create_teaching_document_upload/iu);
  assert.doesNotMatch(migration, /security definer/iu);
  assert.doesNotMatch(migration, /grant .*service_role/iu);
});

test("processing migration enforces versioned review and active-only public passages", async () => {
  const migration = await readFile(
    new URL("../../../supabase/migrations/202610280003_document_processing_pipeline.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /'review_required'/u);
  assert.match(migration, /unique \(revision_id, passage_index\)/iu);
  assert.match(migration, /claim_teaching_document_processing/iu);
  assert.match(migration, /processing_status = 'failed'[\s\S]*processing_error = 'extraction_failed'/u);
  assert.match(migration, /processing_started_at < now\(\) - interval '5 minutes'/u);
  assert.match(migration, /revision\.revision_number = \([\s\S]*max\(latest\.revision_number\)/u);
  assert.match(migration, /Only the latest approved revision can be active/iu);
  assert.match(migration, /revision\.processing_status = 'approved'[\s\S]*revision\.approval_status = 'approved'/u);
  assert.match(migration, /document\.active_revision_id[\s\S]*where revision\.processing_status = 'approved'/u);
  assert.match(migration, /security definer[\s\S]*get_active_teaching_passages/iu);
  assert.match(migration, /grant execute on function public\.get_active_teaching_passages[\s\S]*to anon, authenticated/iu);
  assert.match(migration, /enable row level security[\s\S]*teaching_document_passages/iu);
  assert.doesNotMatch(migration, /grant .*service_role/iu);
});
