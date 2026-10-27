import "server-only";
import { createAskHandler } from "@/lib/ask-handler.mjs";
import { createKnowledgeAnswerService } from "@/lib/knowledge-answer.mjs";

const knowledgeAnswerService = createKnowledgeAnswerService();

export const POST = createAskHandler({
  answerQuestion: knowledgeAnswerService.answerQuestion,
  onStage: (event) => {
    console.info("[ask]", JSON.stringify(event));
  },
});
