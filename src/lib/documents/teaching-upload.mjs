import {
  createAdminApiHandler,
} from "../supabase/admin-auth.mjs";
import {
  MAX_TEACHING_UPLOAD_BYTES,
  TEACHING_ORIGINALS_BUCKET,
  TeachingUploadValidationError,
  validateTeachingUpload,
} from "./upload-validation.mjs";

const AUTHOR = "Pastor Oladosu Kehinde";
const DOCUMENT_TYPE = "teaching";
const MAX_MULTIPART_OVERHEAD_BYTES = 128 * 1024;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function jsonError(message, status) {
  return Response.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export function createTeachingUploadHandler({ authorize, createClient }) {
  return createAdminApiHandler(
    async (request) => {
      const contentLength = Number(request.headers.get("content-length") ?? 0);
      if (
        Number.isFinite(contentLength) &&
        contentLength > MAX_TEACHING_UPLOAD_BYTES + MAX_MULTIPART_OVERHEAD_BYTES
      ) {
        return jsonError("Choose a file smaller than 4 MiB.", 413);
      }

      let upload;
      let documentId;
      try {
        const formData = await request.formData();
        const file = formData.get("file");
        const selectedDocumentId = formData.get("documentId");
        if (
          selectedDocumentId !== null &&
          selectedDocumentId !== undefined &&
          selectedDocumentId !== "" &&
          (typeof selectedDocumentId !== "string" ||
            !UUID_PATTERN.test(selectedDocumentId))
        ) {
          return jsonError("The selected document is invalid.", 400);
        }
        documentId = selectedDocumentId || null;
        upload = await validateTeachingUpload({
          file: typeof file === "string" ? null : file,
          title: formData.get("title"),
          teachingDate: formData.get("teachingDate"),
        });
      } catch (error) {
        if (error instanceof TeachingUploadValidationError) {
          return jsonError(error.message, 400);
        }
        if (error instanceof TypeError || error instanceof RangeError) {
          return jsonError("The upload form is invalid or too large.", 400);
        }
        return jsonError("The upload could not be read. Try again.", 400);
      }

      const supabase = await createClient();
      const { data: createdRows, error: createError } = await supabase.rpc(
        "create_teaching_document_upload",
        {
          p_title: upload.title,
          p_author: AUTHOR,
          p_teaching_date: upload.teachingDate,
          p_document_type: DOCUMENT_TYPE,
          p_original_filename: upload.filename,
          p_original_storage_key: upload.storageKey,
          p_document_id: documentId,
        },
      );

      if (createError) {
        if (createError.code === "23505") {
          return jsonError("This document has already been uploaded.", 409);
        }
        return jsonError("The document record could not be created.", 500);
      }

      const created = Array.isArray(createdRows) ? createdRows[0] : createdRows;
      if (!created?.document_id || !created?.revision_id) {
        return jsonError("The document record could not be confirmed.", 500);
      }

      let storageError;
      try {
        ({ error: storageError } = await supabase.storage
          .from(TEACHING_ORIGINALS_BUCKET)
          .upload(upload.storageKey, upload.bytes, {
            contentType: upload.contentType,
            upsert: false,
          }));
      } catch {
        storageError = true;
      }

      if (storageError) {
        const { error: statusError } = await supabase
          .from("teaching_document_revisions")
          .update({
            processing_status: "failed",
            processing_error: "original_unavailable",
          })
          .eq("id", created.revision_id)
          .eq("document_id", created.document_id);

        if (statusError) {
          return jsonError(
            `Storage upload failed and the record status could not be updated. Contact the administrator with document ID ${created.document_id}.`,
            502,
          );
        }
        return jsonError(
          `Storage upload failed. The revision was marked failed (document ID ${created.document_id}). Upload the file again to create a new revision.`,
          502,
        );
      }

      return Response.json(
        {
          documentId: created.document_id,
          revisionId: created.revision_id,
          title: upload.title,
          status: "uploaded",
        },
        { status: 201, headers: { "Cache-Control": "no-store" } },
      );
    },
    { authorize },
  );
}
