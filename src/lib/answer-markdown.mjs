export function normalizeAnswerMarkdown(answer) {
  return answer.replace(/^( {0,3})\\(#{1,6})(?=[\t ]+\S)/gm, "$1$2");
}
