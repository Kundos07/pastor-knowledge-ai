import "server-only";
import { createAskHandler } from "@/lib/ask-handler.mjs";
import { createKnowledgeAnswerService } from "@/lib/knowledge-answer.mjs";
import { loadProductionKnowledgeSources } from "@/lib/supabase/knowledge-sources";

const knowledgeAnswerService = createKnowledgeAnswerService({
  loadSources: loadProductionKnowledgeSources,
});

export const POST = createAskHandler({
  answerQuestion: knowledgeAnswerService.answerQuestion,
  onStage: (event) => {
    console.info("[ask]", JSON.stringify(event));
  },
});
