import { searchApprovedTeachings } from "./knowledge-retrieval.mjs";

const question = process.argv.slice(2).join(" ").trim();

if (question === "--help" || question === "-h") {
  console.log('Usage: node scripts/retrieve-teaching.mjs "your question"');
  process.exit(0);
}

if (!question) {
  console.error('Provide a question, for example: node scripts/retrieve-teaching.mjs "mercy forgives empowers"');
  process.exit(1);
}

try {
  const result = await searchApprovedTeachings(question);

  if (result.abstained) {
    console.log(`Abstained (${result.reason}): ${result.message}`);
    process.exitCode = 0;
  } else {
    console.log(`${result.message}\n`);
    for (const [index, item] of result.results.entries()) {
      const { source } = item;
      const excerpt =
        item.passage.length > 700
          ? `${item.passage.slice(0, 700).trimEnd()}… [excerpt shortened]`
          : item.passage;

      console.log(
        `${index + 1}. ${source.title} — ${source.preacher ?? "Preacher not listed"} (${source.date})`,
      );
      console.log(`   Source ID: ${source.id}; file: ${source.filename}`);
      console.log(
        `   Keyword coverage: ${item.matchedTermCount}/${item.distinctQueryTerms} (${Math.round(item.score * 100)}%)`,
      );
      console.log(`   Passage: ${excerpt}\n`);
    }
  }
} catch (error) {
  console.error(`Retrieval failed: ${error.message}`);
  process.exitCode = 1;
}
