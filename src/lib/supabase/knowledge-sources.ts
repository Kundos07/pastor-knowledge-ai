import "server-only";
import { loadApprovedSources } from "../../../scripts/knowledge-retrieval.mjs";
import {
  createKnowledgeSourceLoader,
  createSupabaseTeachingSourceLoader,
} from "../source-repository.mjs";
import { createSupabaseKnowledgeRetrievalClient } from "./retrieval";

const loadSupabaseSources = createSupabaseTeachingSourceLoader({
  createClient: createSupabaseKnowledgeRetrievalClient,
});

export const loadProductionKnowledgeSources = createKnowledgeSourceLoader({
  loadLocal: loadApprovedSources,
  loadSupabase: loadSupabaseSources,
});
