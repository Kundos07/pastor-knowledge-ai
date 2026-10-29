import { createTeachingUploadHandler } from "@/lib/documents/teaching-upload.mjs";
import { createTeachingDocumentListHandler } from "@/lib/documents/management.mjs";
import { authorizeCurrentAdministrator } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const handleList = createTeachingDocumentListHandler({
  authorize: authorizeCurrentAdministrator,
  createClient: createSupabaseServerClient,
});
const handleUpload = createTeachingUploadHandler({
  authorize: authorizeCurrentAdministrator,
  createClient: createSupabaseServerClient,
});

export function GET(request: Request) {
  return handleList(request);
}

export function POST(request: Request) {
  return handleUpload(request);
}
