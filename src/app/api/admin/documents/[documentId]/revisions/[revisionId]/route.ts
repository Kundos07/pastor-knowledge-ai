import {
  createTeachingDocumentRevisionHandlers,
} from "@/lib/documents/management.mjs";
import { authorizeCurrentAdministrator } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const handlers = createTeachingDocumentRevisionHandlers({
  authorize: authorizeCurrentAdministrator,
  createClient: createSupabaseServerClient,
});

export const GET = handlers.getRevision;
export const POST = handlers.processRevision;
export const PATCH = handlers.reviewRevision;
