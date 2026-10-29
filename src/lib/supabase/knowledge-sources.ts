import "server-only";
import { loadApprovedSources } from "../../../scripts/knowledge-retrieval.mjs";
import {
  createKnowledgeSourceLoader,
  createSupabaseTeachingSourceLoader,
} from "../source-repository.mjs";
import { createSupabaseServerClient } from "./server";

const loadSupabaseSources = createSupabaseTeachingSourceLoader({
  createClient: createSupabaseServerClient,
});

export const loadProductionKnowledgeSources = createKnowledgeSourceLoader({
  loadLocal: loadApprovedSources,
  loadSupabase: loadSupabaseSources,
});
