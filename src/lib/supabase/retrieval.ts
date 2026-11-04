import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getSupabaseRetrievalConfig } from "./config.mjs";
import { createSupabaseRetrievalClient } from "./retrieval-client.mjs";

export function createSupabaseKnowledgeRetrievalClient() {
  const config = getSupabaseRetrievalConfig();
  return createSupabaseRetrievalClient({
    createClient,
    ...config,
  });
}