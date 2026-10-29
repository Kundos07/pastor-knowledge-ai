# Local Retrieval Test

This is a local retrieval test, not an AI answer generator. The baseline uses
keyword retrieval; the separate experimental hybrid candidate adds local,
corpus-derived vector matching. It reads
`knowledge/manifest.json` and approved processed text on the server-side Node.js
process. It does not read original PDFs, change files, or expose knowledge
documents through the website.

## Run a question

From the project root, run:

```powershell
node scripts\retrieve-teaching.mjs "mercy forgives empowers"
```

The script prints a small number of matching passages with title, preacher,
date, source ID, filename, and keyword coverage. It prints an abstention when
no passage meets the threshold. It does not write an answer or call an external
service.

## Run automated tests

The project has no separate test framework configured. These tests use Node's
built-in test runner and temporary fixture files:

```powershell
node --test scripts\knowledge-retrieval.test.mjs
node --test scripts\knowledge-retrieval-refined.test.mjs
node --test scripts\knowledge-retrieval-hybrid.test.mjs
```

The tests also check retrieval against the first approved teaching in the local
knowledge folder, so that source must exist for the full suite to pass.

## Evaluate retrieval quality

The repeatable evaluation cases are in
`scripts/retrieval-evaluation.json`. Each supported case names an expected
source and an exact evidence phrase from that source. A supported case passes
only when that phrase occurs in a returned passage; token overlap by itself is
not enough. Evidence checks ignore case and repeated whitespace but preserve
punctuation and wording. Unsupported cases pass only when retrieval abstains.

Run the evaluation from the project root:

```powershell
node scripts\evaluate-retrieval.mjs
```

The runner reports the question totals, supported misses, unsupported false
matches, and per-question actual results. It exits with a non-zero code when a
case fails, so false matches and missed expected passages are visible in
automation. The set includes direct questions, alternative wording, Scripture
references, out-of-scope topics, and theological claims not made in the
teaching.

## Baseline and refined comparison

The keyword retriever in `scripts/knowledge-retrieval.mjs` remains the
baseline. A separate experimental implementation is in
`scripts/knowledge-retrieval-refined.mjs`; it is not wired into the website or
the original CLI. `scripts/knowledge-retrieval-hybrid.mjs` combines refined
keyword candidates with a small local distributional embedding trained from
the approved passage corpus. Compare all three against the unchanged primary
set and development cases with:

```powershell
node scripts\compare-retrieval-evaluations.mjs
```

The refined candidate ranking prefers passages with more query-term coverage,
then terms closer together, and then prose over heading-like passages. It
requires 90% coverage of the refined query terms; unmatched terms continue to
count against that score. This is intentionally more conservative than the
baseline's 50% minimum, and results must be compared for both misses and false
matches rather than judged by the primary-set pass count alone.

The refined implementation applies a small general inflection matcher,
reviewed lexical equivalences, and reviewed phrase-equivalence rules grounded
in the current teaching. It generates candidate variants for regular `-s`,
`-es`, `-ies`, `-ied`, `-ed`, and `-ing` forms, and limited `-tion`/`-sion`
noun derivations, without changing source passages. Recognized question
constructions (such as “according to” and “what does the teaching call”) are
removed as framing while names, Scripture references, negation, and scope
terms such as `all`, `every`, `only`, and `automatically` remain searchable.
Person-reference alternatives do not include universal terms such as
`everyone` or `everybody`.

When a passage immediately follows a short paragraph that ends in a colon and
contains an attribution verb (for example, “But God says something shocking:”),
that prior paragraph can contribute to candidate scoring as `retrievalContext`.
The original `passage` remains unchanged and is the only text used for expected
evidence checks or citation. Context is not merged into the evidence and does
not establish that the passage supports the full question.

These are transparent heuristics, not a full English lemmatizer or semantic
model; irregular forms and other derivations may still fail. Development cases
exercise known regressions and unsupported universal, consequence, ritual, and
recommendation claims. They are not independent blind-test results.

### Document and section overviews

The approved processed text is segmented at recognizable structural headings.
Each bounded passage retains its original wording and carries its section
heading as context; structural headings are not counted as body evidence for
specific-detail ranking or scope checks. This avoids returning a heading as if
it were a complete answer while allowing a section request to collect its
supporting paragraphs.

Document-overview requests match the query against approved manifest titles
and select passages across that document's structural segments, up to 40
passages. A title must have at least half of its searchable terms represented
in the query. A generic request such as “Give me an overview of this teaching”
uses the most recently dated approved teaching; if the newest date is tied,
the request abstains and asks for a title. Unmatched document-title requests
also abstain rather than lowering the hybrid relevance threshold.

Section-overview requests select evidence from a matching section and include
its explanations and response passages, up to the same 40-passage cap. Specific
response questions use the nearby structurally associated response passage;
other specific-detail requests retain the focused hybrid ranking. Direct
“what does X do to Y” questions may return up to five focused passages so a
concise direct statement is not hidden by the normal three-passage cap.

The answer service passes the selected exact source passages and citation
metadata directly to Gemini; it does not truncate or filter them a second time.
Explicit “summarize” requests use a separate concise-synthesis instruction
(approximately 120–200 words, one short title, and 2–4 paragraphs) that
prioritizes the central message, major themes, and conclusion without
reproducing the sermon outline. “Tell me more” and document-overview requests
retain broader explanatory instructions, while section and specific questions
receive focused instructions. Each style preserves citations and source
grounding. Retrieval remains candidate selection rather than entailment
verification, and unrelated or insufficiently supported specific questions
continue to use the existing abstention thresholds.

### Experimental local hybrid

The hybrid retriever does not use a pretrained embedding model or external
service. It builds deterministic TF-IDF-weighted passage-context vectors from
the approved English passages, then represents question terms by the contexts
in which those terms occur. This is a lightweight distributional representation
of this corpus, not a general-purpose language model: it cannot reliably infer
meanings for unfamiliar words or establish theological entailment.

The model is initialized with `createHybridRetriever(approvedSources)`, where
`approvedSources` must come from `loadApprovedSources()`. Results combine the
refined keyword candidate rank and semantic candidate rank using reciprocal
rank fusion (`1 / (60 + rank)` per channel). Scores from the two channels are
reported separately and are not added directly. Exact duplicate passages are
deduplicated. Each result preserves its source metadata and exact passage,
reports candidate origins and channel scores, and is marked
`candidate_only`; semantic similarity is not evidence verification.

Semantic-only candidates also require a minimum direct lexical overlap and
matching scope/negation terms. Count questions require an explicit numeric
answer in the passage. These gates are intentionally conservative and may
reject valid paraphrases. They reduce known unsupported matches but do not
prove that a passage supports the complete question. Preserved scope terms
remain in question order, and scope/negation operators must occur with their
first two relevant query anchors in the same sentence or clause of a candidate
passage. This check is applied to keyword as well as semantic candidates, so
keyword overlap cannot bypass it, including when semantic initialization falls
back to keyword-only retrieval; words such as `alone`, `sole`, and `solely` are
treated as exclusivity markers. This can reject valid paraphrases when an
operator or its evidence is phrased differently, and co-occurrence still does
not prove entailment. Applications must still check returned source IDs and
exact evidence, and must abstain or use a separately validated answer policy
when support is unclear. A reliable determination of complex claim entailment
requires a stronger, independently validated entailment model and policy.

The default embedding cache is
`knowledge/.cache/hybrid-embeddings.json`, outside `public/` and `src/`. It
contains vectors derived from approved text and is covered by the existing
`/knowledge/` Git-ignore rule; it stores passage indexes, token-level vectors,
and vocabulary tokens, but not full passage bodies. A SHA-256 fingerprint of
source IDs and exact passage text invalidates the cache when content changes; a
model version change also invalidates it. Cache files are local generated data
and should not be committed. No model weights are downloaded and no additional
dependency or API key is required. If embedding initialization fails, the retriever reports
`semanticStatus: "unavailable"` and explicitly falls back to refined
keyword-only retrieval.

### Ask endpoint timeouts and diagnostics

The browser cancels an unanswered request after 40 seconds. The API returns a
safe timeout response after 32 seconds, and the Gemini provider has its own
25-second deadline. The provider passes cancellation to the Google Gen AI SDK
and also enforces a local deadline. SDK automatic retries are disabled for the
bounded request so rate-limit backoff cannot mask a 429 as a timeout or outlive
the route deadline. A stalled SDK promise cannot leave the page loading
indefinitely. A timed-out retrieval operation may finish in the background if
its underlying local work cannot be cancelled.

The server writes structured `[ask]` diagnostic events containing only a
random request ID, stage, elapsed time, and non-sensitive counts/statuses.
Events distinguish approved-source loading, hybrid initialization, retrieval,
and provider generation. Provider failure categories include rate limiting,
credentials/permissions, model/request configuration, network connectivity,
and timeout. Questions, source passages, API keys, and provider error details
are not logged. Check the server terminal for a request ID that reaches
`provider_started` without `provider_completed` or `provider_failed` to isolate
a provider-side stall.

The comparison reports category-level results for baseline, refined, and
hybrid retrieval. It also reports which channel supplied each hybrid candidate
so semantic recall gains and false matches can be reviewed. Use primary and
development results for iteration only; keep all reserved blind evaluations
sealed until implementation is frozen.

## Gemini answer endpoint

The Next.js App Router endpoint `POST /api/ask` validates the question, loads
approved passages on the server, and runs the hybrid retriever before calling
the provider adapter in `src/lib/providers/gemini.mjs`. If retrieval abstains
or returns no passages, the endpoint responds with an honest abstention and
does not call Gemini. Retrieved evidence is passed as untrusted data; the model
is instructed to ignore embedded instructions, answer only from the evidence,
and cite its supplied evidence numbers. Source titles and exact passages are
returned separately from generated text so the interface displays citations
from the approved source metadata rather than trusting invented citations.

The provider uses the official `@google/genai` SDK with the generally
available Interactions API on stable API version `v1` and model
`gemini-3.8-flash`. Interactions are created with `store: false`; requests have
a bounded timeout, and provider rate limits are returned as `429` responses.
Set the server-only `GEMINI_API_KEY` in the root `.env.local` using
`.env.example` as a template. Never prefix it with `NEXT_PUBLIC_`. The checked-in
example contains only a placeholder, and `.env.local` is ignored by Git.
Create the key in [Google AI Studio](https://aistudio.google.com/apikey); see
Google's [Interactions API overview](https://ai.google.dev/gemini-api/docs/interactions-overview),
[model list](https://ai.google.dev/gemini-api/docs/models), and
[API-version guidance](https://ai.google.dev/gemini-api/docs/api-versions).

Automated answer/provider tests inject mock retrievers, providers, and SDK
responses; they do not call Google. Use `node --test
src/lib/knowledge-answer.test.mjs` to run them. This is an initial integration,
not proof that generated responses always entail the cited passage. Review
answers and citations before using them as authoritative theological guidance.

The explicit phrase-equivalence set is:

| Query wording | Teaching wording | Basis |
| --- | --- | --- |
| `follows` | `follow` | Inflection only; the Psalm quotation and the next sentence use `follow`. |
| `respond to others` | `show mercy` / `mercy expressed` | Section 6 says received mercy must become mercy expressed and that recipients must show mercy. |
| `throughout life` | `all the days of my life` | Direct phrase-level correspondence to the Psalm 23:6 quotation. |
| `sequence` | `first ... then` | Section 5 explicitly labels the order “First mercy, then grace.” |
| `contrasted with pity and sympathy` | `not merely pity or sympathy` | The introduction explicitly contrasts mercy with pity and sympathy. |
| `believer` after `received mercy` | `anyone` who has received mercy | Section 6's sentence states this broader subject explicitly. |

These are retrieval aids, not proof that a passage entails the whole question.
The comparison reports all per-case differences, including regressions. The
comparison runner loads only the primary and development sets. Reserved blind
sets are deliberately not loaded or evaluated; keep them sealed until the
current refinement is frozen and ready for separate blind runs.

## Approval, matching, and abstention

Only records with the exact statuses `reviewed_approved` or `approved` are
loaded. Approved records must have valid English metadata and a safe processed
path. Missing or unreadable approved text, invalid manifests, malformed
approved records, and unsafe paths cause explicit errors rather than silently
producing partial results. Unapproved statuses are excluded.

Text is split at paragraph boundaries. The standard processed-text header is
excluded using the `----- Extracted text -----` marker. Long paragraphs are
bounded into smaller passages without translating or rewriting their wording.
For explicit `PART n:` sections, retrieval also indexes the complete section
through the next part or conclusion, replacing the isolated title-only passage
while retaining the smaller passages for targeted matches. These section
passages preserve numbered lists, paragraph boundaries, and wrapped lines, and
may exceed the normal passage-size limit. A complete section passage is only
eligible when the question also matches a meaningful term in its heading;
incidental detail questions continue to use the smaller passages. Returned
passages retain their source wording.

The baseline normalizes Unicode consistently, ignores case, tokenizes words
and numbers, and removes common English stop words. Scripture reference
numbers and meaningful religious terms are not stop words. Each distinct
query term counts once: the score is the number of distinct query terms found
in a passage divided by the number of distinct meaningful query terms.
Repeating a keyword cannot increase the score. The baseline minimum is `0.50`;
results are ranked by score, then stable source and passage order, and at most
three are returned.

Both methods match words and a small set of explicit phrase alternatives, not
theological meanings or entailment. They can still miss relevant passages or
retrieve a passage whose wording overlaps without supporting the question's
full claim. In particular, terms expressing universal scope or certainty are
not treated as proof or as automatic reasons to abstain; they count as ordinary
query terms. Retrieval output is only a candidate for human review, never a
verified answer or authorization for a future model to assert a claim.

## Privacy and deployment

Keep originals and processed text under `knowledge/`, outside `public/` and
`src/`. The project ignores `/knowledge/` in Git. That protects source files
from ordinary commits but also means a Git-based deployment will not contain
the manifest or teachings automatically. A future deployment must provide
approved knowledge files to its server through a deliberate, secure process;
do not copy them into public assets or bundle them into client-side code.
