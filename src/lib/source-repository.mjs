const SUPABASE_PASSAGE_PAGE_SIZE = 500;
const MAX_SOURCE_PAGES = 60;

export class KnowledgeSourceError extends Error {
  constructor(message) {
    super(message);
    this.name = "KnowledgeSourceError";
  }
}

function isActiveApprovedPassage(row) {
  return (
    row &&
    row.processing_status === "approved" &&
    row.approval_status === "approved" &&
    row.active_revision_id === row.revision_id &&
    typeof row.document_id === "string" &&
    typeof row.revision_id === "string" &&
    typeof row.title === "string" &&
    typeof row.passage === "string" &&
    row.passage.trim().length > 0
  );
}

export function createSupabaseTeachingSourceLoader({ createClient }) {
  if (typeof createClient !== "function") {
    throw new TypeError("A Supabase client factory is required.");
  }

  return async function loadSupabaseTeachingSources() {
    const client = await createClient();
    const rows = [];
    for (let page = 0; page < MAX_SOURCE_PAGES; page += 1) {
      const { data, error } = await client.rpc("get_active_teaching_passages", {
        p_offset: page * SUPABASE_PASSAGE_PAGE_SIZE,
        p_limit: SUPABASE_PASSAGE_PAGE_SIZE,
      });
      if (error || !Array.isArray(data)) {
        throw new KnowledgeSourceError(
          "Approved teaching sources are temporarily unavailable.",
        );
      }
      rows.push(...data.filter(isActiveApprovedPassage));
      if (data.length < SUPABASE_PASSAGE_PAGE_SIZE) break;
      if (page === MAX_SOURCE_PAGES - 1) {
        throw new KnowledgeSourceError(
          "The approved teaching library exceeds the supported retrieval limit.",
        );
      }
    }

    const sourcesByRevision = new Map();
    for (const row of rows) {
      const key = `${row.document_id}\0${row.revision_id}`;
      let source = sourcesByRevision.get(key);
      if (!source) {
        source = {
          metadata: {
            id: row.document_id,
            revisionId: row.revision_id,
            revisionNumber: row.revision_number,
            title: row.title,
            preacher: row.author || undefined,
            date: row.teaching_date || undefined,
          },
          passages: [],
          passageStructure: [],
        };
        sourcesByRevision.set(key, source);
      }
      source.passages.push(row.passage);
      source.passageStructure.push({
        ...(row.structure && typeof row.structure === "object"
          ? row.structure
          : {}),
        pageStart: row.page_start ?? undefined,
        pageEnd: row.page_end ?? undefined,
        sectionHeading: row.section || undefined,
      });
    }

    if (sourcesByRevision.size === 0) {
      throw new KnowledgeSourceError(
        "No active approved teaching passages are available.",
      );
    }
    return [...sourcesByRevision.values()];
  };
}

export function createKnowledgeSourceLoader({
  environment = process.env,
  loadLocal,
  loadSupabase,
}) {
  if (typeof loadLocal !== "function" || typeof loadSupabase !== "function") {
    throw new TypeError("Local and Supabase source loaders are required.");
  }

  return function loadKnowledgeSources() {
    const strategy =
      environment.NODE_ENV === "production"
        ? "supabase"
        : environment.KNOWLEDGE_SOURCE || "local";
    if (strategy === "local") return loadLocal();
    if (strategy === "supabase") return loadSupabase();
    throw new KnowledgeSourceError("The configured teaching source is invalid.");
  };
}
