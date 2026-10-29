import { createAdminApiHandler } from "../supabase/admin-auth.mjs";
import {
  MAX_TEACHING_UPLOAD_BYTES,
  TEACHING_ORIGINALS_BUCKET,
  TeachingUploadValidationError,
  validateTeachingUpload,
} from "./upload-validation.mjs";
import {
  extractTeachingContent,
  safePdfErrorName,
  TeachingProcessingError,
} from "./processing.mjs";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MAX_DOCUMENT_LIST_SIZE = 100;
const MAX_DOCUMENT_LIST_OFFSET = 100_000;
const SAFE_PROCESSING_CATEGORIES = new Set([
  "original_unavailable",
  "invalid_document",
  "unsupported_content",
  "document_too_large",
  "no_extractable_text",
  "extraction_failed",
]);

function jsonResponse(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function isValidIdentifier(value) {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function processingErrorCode(error) {
  if (error instanceof TeachingProcessingError) return error.code;
  if (error instanceof TeachingUploadValidationError) return "invalid_document";
  return "extraction_failed";
}

export function groupAdminDocumentRows(documents, revisions) {
  const revisionsByDocument = new Map();
  for (const revision of revisions) {
    const revisionsForDocument = revisionsByDocument.get(revision.document_id) ?? [];
    revisionsForDocument.push(revision);
    revisionsByDocument.set(revision.document_id, revisionsForDocument);
  }
  return documents.map((document) => ({
    ...document,
    revisions: revisionsByDocument.get(document.id) ?? [],
  }));
}

export function createTeachingDocumentListHandler({ authorize, createClient }) {
  return createAdminApiHandler(
    async (request) => {
      const requestedOffset = Number(
        new URL(request.url).searchParams.get("offset") ?? 0,
      );
      if (
        !Number.isSafeInteger(requestedOffset) ||
        requestedOffset < 0 ||
        requestedOffset > MAX_DOCUMENT_LIST_OFFSET
      ) {
        return jsonResponse({ error: "The document list page is invalid." }, 400);
      }

      const supabase = await createClient();
      const { data: documents, error: documentError } = await supabase
        .from("teaching_documents")
        .select("id,active_revision_id,created_at,updated_at")
        .order("updated_at", { ascending: false })
        .range(requestedOffset, requestedOffset + MAX_DOCUMENT_LIST_SIZE);
      if (documentError || !Array.isArray(documents)) {
        return jsonResponse({ error: "The teaching library could not be loaded." }, 500);
      }
      const pageDocuments = documents.slice(0, MAX_DOCUMENT_LIST_SIZE);
      if (!pageDocuments.length) {
        return jsonResponse({ documents: [], hasMore: false, offset: requestedOffset });
      }

      const { data: revisions, error: revisionError } = await supabase
        .from("teaching_document_revisions")
        .select(
          "id,document_id,revision_number,title,author,teaching_date,original_filename,processing_status,approval_status,processing_error,processing_attempts,created_at,updated_at,approved_at,rejected_at",
        )
        .in(
          "document_id",
          pageDocuments.map((document) => document.id),
        )
        .order("revision_number", { ascending: false });
      if (revisionError || !Array.isArray(revisions)) {
        return jsonResponse({ error: "Document revision details could not be loaded." }, 500);
      }
      return jsonResponse({
        documents: groupAdminDocumentRows(pageDocuments, revisions),
        hasMore: documents.length > MAX_DOCUMENT_LIST_SIZE,
        offset: requestedOffset,
      });
    },
    { authorize },
  );
}

export function createTeachingDocumentRevisionHandlers({
  authorize,
  createClient,
}) {
  const getRevision = createAdminApiHandler(
    async (_request, _userId, context) => {
      const { documentId, revisionId } = await context.params;
      if (!isValidIdentifier(documentId) || !isValidIdentifier(revisionId)) {
        return jsonResponse({ error: "The document revision is invalid." }, 400);
      }
      const supabase = await createClient();
      const { data, error } = await supabase
        .from("teaching_document_revisions")
        .select(
          "id,document_id,revision_number,title,author,teaching_date,original_filename,processing_status,approval_status,processing_error,processing_attempts,extraction_warnings,extracted_text,created_at,updated_at",
        )
        .eq("id", revisionId)
        .eq("document_id", documentId)
        .maybeSingle();
      if (error) {
        return jsonResponse({ error: "The revision could not be loaded." }, 500);
      }
      if (!data) return jsonResponse({ error: "The revision was not found." }, 404);
      if (data.processing_status !== "review_required") {
        return jsonResponse({ error: "This revision is not awaiting review." }, 409);
      }
      return jsonResponse({ revision: data });
    },
    { authorize },
  );

  const processRevision = createAdminApiHandler(
    async (request, _userId, context) => {
      const { documentId, revisionId } = await context.params;
      if (!isValidIdentifier(documentId) || !isValidIdentifier(revisionId)) {
        return jsonResponse({ error: "The document revision is invalid." }, 400);
      }

      let action;
      try {
        const body = await request.json();
        action = body?.action;
      } catch {
        return jsonResponse({ error: "A valid processing action is required." }, 400);
      }
      if (action !== "process" && action !== "retry") {
        return jsonResponse({ error: "A valid processing action is required." }, 400);
      }

      const supabase = await createClient();
      const { data: claimed, error: claimError } = await supabase.rpc(
        "claim_teaching_document_processing",
        {
          p_document_id: documentId,
          p_revision_id: revisionId,
          p_retry: action === "retry",
        },
      );
      if (claimError) {
        return jsonResponse({ error: "The revision could not be claimed for processing." }, 500);
      }
      if (claimed !== true) {
        return jsonResponse(
          { error: "This revision is no longer eligible for processing." },
          409,
        );
      }

      const failRevision = async (code) => {
        try {
          const { data, error } = await supabase.rpc(
            "fail_teaching_document_processing",
            {
              p_document_id: documentId,
              p_revision_id: revisionId,
              p_error: code,
            },
          );
          return !error && data === true;
        } catch {
          return false;
        }
      };

      let failureCode = "extraction_failed";
      let processingStage = "revision_lookup";
      try {
        const { data: revision, error: revisionError } = await supabase
          .from("teaching_document_revisions")
          .select(
            "id,document_id,original_filename,original_storage_key,title,teaching_date",
          )
          .eq("id", revisionId)
          .eq("document_id", documentId)
          .single();
        if (revisionError || !revision) {
          throw new TeachingProcessingError(
            "original_unavailable",
            "The original file could not be loaded.",
          );
        }

        processingStage = "storage_download";
        const { data: file, error: storageError } = await supabase.storage
          .from(TEACHING_ORIGINALS_BUCKET)
          .download(revision.original_storage_key);
        if (storageError || !file || typeof file.arrayBuffer !== "function") {
          throw new TeachingProcessingError(
            "original_unavailable",
            "The original file could not be loaded.",
          );
        }
        if (
          !Number.isSafeInteger(file.size) ||
          file.size <= 0 ||
          file.size > MAX_TEACHING_UPLOAD_BYTES
        ) {
          throw new TeachingProcessingError(
            "document_too_large",
            "The original file exceeds the supported size.",
          );
        }

        const bytes = Buffer.from(await file.arrayBuffer());
        processingStage = "file_validation";
        const validated = await validateTeachingUpload({
          file: {
            name: revision.original_filename,
            size: bytes.length,
            type: "",
            arrayBuffer: async () =>
              bytes.buffer.slice(
                bytes.byteOffset,
                bytes.byteOffset + bytes.byteLength,
              ),
          },
          title: revision.title,
          teachingDate: revision.teaching_date ?? "",
        });
        const extension = revision.original_filename.split(".").at(-1)?.toLowerCase();
        processingStage =
          extension === "pdf"
            ? "pdf_extraction"
            : extension === "docx"
              ? "docx_extraction"
              : "document_extraction";
        const extracted = await extractTeachingContent({
          bytes: validated.bytes,
          filename: revision.original_filename,
          revisionId,
        });
        processingStage = "database_completion";
        const { data: completed, error: completionError } = await supabase.rpc(
          "complete_teaching_document_processing",
          {
            p_document_id: documentId,
            p_revision_id: revisionId,
            p_content_hash: validated.contentHash,
            p_extracted_text: extracted.extractedText,
            p_warnings: extracted.warnings,
            p_passages: extracted.passages.map((passage) => ({
              passageIndex: passage.passageIndex,
              passage: passage.passage,
              pageStart: passage.pageStart,
              pageEnd: passage.pageEnd,
              section: passage.section,
              structure: passage.structure,
            })),
          },
        );
        if (completionError || completed !== true) {
          throw new TeachingProcessingError(
            "extraction_failed",
            "The processed revision could not be saved.",
            completionError ? { cause: completionError } : undefined,
          );
        }
        return jsonResponse({
          revisionId,
          status: "review_required",
          passageCount: extracted.passages.length,
          warnings: extracted.warnings,
        });
      } catch (error) {
        failureCode = processingErrorCode(error);
        if (process.env.NODE_ENV === "development") {
          const category = SAFE_PROCESSING_CATEGORIES.has(failureCode)
            ? failureCode
            : "extraction_failed";
          const diagnostic = {
            stage: processingStage,
            category,
          };
          if (processingStage === "pdf_extraction") {
            diagnostic.pdfErrorName =
              error instanceof TeachingProcessingError
                ? safePdfErrorName(error.cause)
                : "unknown";
          }
          console.error("Document processing failed", diagnostic);
        }
      }

      const markedFailed = await failRevision(failureCode);
      if (!markedFailed) {
        return jsonResponse(
          {
            error: "Processing failed and the revision status could not be updated.",
            revisionId,
          },
          502,
        );
      }
      return jsonResponse(
        {
          error: "The teaching document could not be processed.",
          code: failureCode,
          revisionId,
        },
        422,
      );
    },
    { authorize },
  );

  const reviewRevision = createAdminApiHandler(
    async (request, _userId, context) => {
      const { documentId, revisionId } = await context.params;
      if (!isValidIdentifier(documentId) || !isValidIdentifier(revisionId)) {
        return jsonResponse({ error: "The document revision is invalid." }, 400);
      }

      let decision;
      try {
        decision = (await request.json())?.decision;
      } catch {
        return jsonResponse({ error: "A valid review decision is required." }, 400);
      }
      if (decision !== "approve" && decision !== "reject") {
        return jsonResponse({ error: "A valid review decision is required." }, 400);
      }

      const supabase = await createClient();
      const { data, error } = await supabase.rpc(
        "review_teaching_document_revision",
        {
          p_document_id: documentId,
          p_revision_id: revisionId,
          p_decision: decision,
        },
      );
      if (error) {
        return jsonResponse({ error: "The review decision could not be saved." }, 500);
      }
      if (data !== true) {
        return jsonResponse(
          { error: "This revision is no longer eligible for review." },
          409,
        );
      }
      return jsonResponse({
        revisionId,
        status: decision === "approve" ? "approved" : "rejected",
      });
    },
    { authorize },
  );

  return {
    getRevision,
    processRevision,
    reviewRevision,
  };
}
