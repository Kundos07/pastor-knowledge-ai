"use client";

import { useCallback, useEffect, useState } from "react";
import TeachingUploadForm from "./upload-form";

type Revision = {
  id: string;
  document_id: string;
  revision_number: number;
  title: string;
  author: string | null;
  teaching_date: string | null;
  original_filename: string;
  processing_status: string;
  approval_status: string;
  processing_error: string | null;
  processing_attempts: number;
  created_at: string;
  approved_at: string | null;
  rejected_at: string | null;
};

type TeachingDocument = {
  id: string;
  active_revision_id: string | null;
  revisions: Revision[];
};

type RevisionReview = {
  id: string;
  title: string;
  revision_number: number;
  original_filename: string;
  extracted_text: string;
  extraction_warnings: string[];
};

const failureMessages: Record<string, string> = {
  original_unavailable: "The private original is unavailable. Upload the file again.",
  invalid_document: "The stored file failed PDF/DOCX validation.",
  unsupported_content: "Only PDF and DOCX files can be processed.",
  document_too_large: "The document exceeds the supported extraction limits.",
  no_extractable_text: "No selectable teaching text was found.",
  extraction_failed: "Processing failed. You can safely retry this revision.",
};

function statusLabel(status: string) {
  return status.replaceAll("_", " ");
}

export default function TeachingDocumentManager() {
  const [documents, setDocuments] = useState<TeachingDocument[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyRevision, setBusyRevision] = useState("");
  const [review, setReview] = useState<RevisionReview | null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);

  const refresh = useCallback(async (requestedOffset = offset) => {
    try {
      const response = await fetch(
        `/api/admin/documents?offset=${requestedOffset}`,
        {
          cache: "no-store",
        },
      );
      const result = (await response.json()) as {
        documents?: TeachingDocument[];
        hasMore?: boolean;
        error?: string;
      };
      if (!response.ok || !Array.isArray(result.documents)) {
        throw new Error(result.error ?? "The teaching library could not be loaded.");
      }
      setDocuments(result.documents);
      setHasMore(result.hasMore === true);
      setLoadError("");
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "The teaching library could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, [offset]);

  useEffect(() => {
    queueMicrotask(() => void refresh());
  }, [refresh]);

  async function processRevision(documentId: string, revision: Revision) {
    const retry =
      revision.processing_status === "failed" ||
      revision.processing_status === "processing";
    setBusyRevision(revision.id);
    setActionError("");
    try {
      const response = await fetch(
        `/api/admin/documents/${documentId}/revisions/${revision.id}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: retry ? "retry" : "process" }),
        },
      );
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error ?? "The document could not be processed.");
      }
      setActionError("");
      await refresh();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "The document could not be processed.",
      );
      await refresh();
    } finally {
      setBusyRevision("");
    }
  }

  async function openReview(documentId: string, revision: Revision) {
    setReviewLoading(true);
    setActionError("");
    try {
      const response = await fetch(
        `/api/admin/documents/${documentId}/revisions/${revision.id}`,
        { cache: "no-store" },
      );
      const result = (await response.json()) as {
        revision?: RevisionReview;
        error?: string;
      };
      if (!response.ok || !result.revision) {
        throw new Error(result.error ?? "The extracted teaching could not be loaded.");
      }
      setReview(result.revision);
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "The extracted teaching could not be loaded.",
      );
    } finally {
      setReviewLoading(false);
    }
  }

  async function submitReview(decision: "approve" | "reject") {
    if (!review) return;
    const document = documents.find((item) =>
      item.revisions.some((revision) => revision.id === review.id),
    );
    if (!document) return;
    setBusyRevision(review.id);
    setActionError("");
    try {
      const response = await fetch(
        `/api/admin/documents/${document.id}/revisions/${review.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision }),
        },
      );
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error ?? "The review decision could not be saved.");
      }
      setReview(null);
      await refresh();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "The review decision could not be saved.",
      );
    } finally {
      setBusyRevision("");
    }
  }

  return (
    <>
      <TeachingUploadForm
        documents={documents}
        onUploaded={() => void refresh()}
      />

      <section aria-labelledby="document-list-title" className="admin-card mt-6 p-5 sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-5">
          <div>
            <p className="admin-kicker">Private document workflow</p>
            <h2 className="mt-1.5 font-serif text-2xl" id="document-list-title">
              Teaching documents
            </h2>
          </div>
          <button
            className="rounded-lg border border-line bg-surface px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-surface-hover"
            disabled={loading}
            onClick={() => void refresh()}
            type="button"
          >
            Refresh list
          </button>
        </div>

        {loadError ? (
          <p className="theme-alert-error mt-5 rounded-lg border px-4 py-3 text-sm" role="alert">
            {loadError}
          </p>
        ) : null}
        {actionError ? (
          <p className="theme-alert-error mt-5 rounded-lg border px-4 py-3 text-sm" role="alert">
            {actionError}
          </p>
        ) : null}
        {loading ? (
          <p className="py-8 text-sm text-muted" role="status">Loading teaching documents…</p>
        ) : null}
        {!loading && !loadError && documents.length === 0 ? (
          <p className="py-8 text-sm leading-6 text-muted">
            No teaching documents have been uploaded. Upload one above to begin.
          </p>
        ) : null}

        <div className="mt-5 space-y-4">
          {documents.map((document) => {
            const latestRevision = document.revisions[0];
            return (
              <article
                className="rounded-xl border border-line bg-surface p-4 sm:p-5"
                key={document.id}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold text-foreground">
                      {latestRevision?.title ?? "Untitled teaching"}
                    </h3>
                    <p className="mt-1 text-xs leading-5 text-muted">
                      {latestRevision?.author || "Pastor Oladosu Kehinde"}
                      {latestRevision?.teaching_date
                        ? ` · ${latestRevision.teaching_date}`
                        : ""}
                      {latestRevision?.original_filename
                        ? ` · ${latestRevision.original_filename}`
                        : ""}
                      {latestRevision
                        ? ` · Revision ${latestRevision.revision_number}`
                        : ""}
                    </p>
                  </div>
                  {latestRevision ? (
                    <span className="rounded-full border border-line bg-surface-subtle px-3 py-1 text-xs font-semibold capitalize text-muted">
                      {statusLabel(latestRevision.processing_status)}
                    </span>
                  ) : null}
                </div>

                {latestRevision?.processing_error ? (
                  <p className="mt-3 text-sm leading-6 text-danger">
                    {failureMessages[latestRevision.processing_error] ??
                      "The document could not be processed."}
                  </p>
                ) : null}
                <p className="mt-2 text-xs text-muted">
                  {document.active_revision_id
                    ? "An approved revision is active for public answers."
                    : "No approved revision is active for public answers."}
                </p>

                <div className="mt-4 flex flex-wrap gap-2">
                  {latestRevision?.processing_status === "uploaded" ? (
                    <button
                      className="admin-primary-button"
                      disabled={busyRevision === latestRevision.id}
                      onClick={() => void processRevision(document.id, latestRevision)}
                      type="button"
                    >
                      {busyRevision === latestRevision.id ? "Processing…" : "Process document"}
                    </button>
                  ) : null}
                  {latestRevision?.processing_status === "failed" &&
                  latestRevision.processing_error === "extraction_failed" ? (
                    <button
                      className="admin-primary-button"
                      disabled={busyRevision === latestRevision.id}
                      onClick={() => void processRevision(document.id, latestRevision)}
                      type="button"
                    >
                      {busyRevision === latestRevision.id ? "Retrying…" : "Retry processing"}
                    </button>
                  ) : null}
                  {latestRevision?.processing_status === "processing" ? (
                    <button
                      className="rounded-lg border border-line bg-surface px-4 py-2.5 text-sm font-semibold text-foreground hover:bg-surface-hover"
                      disabled={busyRevision === latestRevision.id}
                      onClick={() => void processRevision(document.id, latestRevision)}
                      type="button"
                    >
                      {busyRevision === latestRevision.id
                        ? "Checking processing lease…"
                        : "Retry if processing stalled"}
                    </button>
                  ) : null}
                  {latestRevision?.processing_status === "review_required" ? (
                    <button
                      className="admin-primary-button"
                      disabled={reviewLoading}
                      onClick={() => void openReview(document.id, latestRevision)}
                      type="button"
                    >
                      {reviewLoading ? "Loading review…" : "Review extracted text"}
                    </button>
                  ) : null}
                </div>

                {document.revisions.length > 1 ? (
                  <details className="mt-4 border-t border-line pt-3">
                    <summary className="cursor-pointer text-xs font-semibold text-foreground">
                      Revision history ({document.revisions.length})
                    </summary>
                    <ul className="mt-3 space-y-2">
                      {document.revisions.slice(1).map((revision) => (
                        <li
                          className="flex flex-wrap justify-between gap-2 text-xs text-muted"
                          key={revision.id}
                        >
                          <span>
                            Revision {revision.revision_number}: {revision.title}
                            {document.active_revision_id === revision.id ? " · active" : ""}
                          </span>
                          <span className="capitalize">{statusLabel(revision.processing_status)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </article>
            );
          })}
        </div>
        {!loading && documents.length ? (
          <div className="mt-5 flex items-center justify-between border-t border-line pt-4">
            <button
              className="rounded-lg border border-line bg-surface px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
              disabled={offset === 0 || loading}
              onClick={() => setOffset(Math.max(0, offset - 100))}
              type="button"
            >
              Previous
            </button>
            <span className="text-xs text-muted">
              Showing {offset + 1}–{offset + documents.length}
            </span>
            <button
              className="rounded-lg border border-line bg-surface px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!hasMore || loading}
              onClick={() => setOffset(offset + 100)}
              type="button"
            >
              Next
            </button>
          </div>
        ) : null}
      </section>

      {review ? (
        <div
          aria-labelledby="revision-review-title"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-6"
          role="dialog"
        >
          <section className="admin-card flex max-h-[92vh] w-full max-w-4xl flex-col p-5 sm:p-7">
            <div className="flex items-start justify-between gap-4 border-b border-line pb-4">
              <div>
                <p className="admin-kicker">Explicit approval required</p>
                <h2 className="mt-1 text-xl font-semibold" id="revision-review-title">
                  {review.title} · Revision {review.revision_number}
                </h2>
                <p className="mt-1 text-xs text-muted">{review.original_filename}</p>
              </div>
              <button
                aria-label="Close review"
                className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-foreground hover:bg-surface-hover"
                onClick={() => setReview(null)}
                type="button"
              >
                Close
              </button>
            </div>
            {review.extraction_warnings.length ? (
              <ul className="theme-alert-error mt-4 list-disc rounded-lg border px-5 py-3 text-sm">
                {review.extraction_warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
            <pre className="my-4 min-h-0 flex-1 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-surface-subtle p-4 text-xs leading-6 text-body-text">
              {review.extracted_text}
            </pre>
            <p className="text-xs leading-5 text-muted">
              Confirm this extracted text against the original teaching before approving.
              Approval makes this revision available to the public AI assistant.
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-3 border-t border-line pt-4">
              <button
                className="rounded-lg border border-line bg-surface px-4 py-2.5 text-sm font-semibold text-foreground hover:bg-surface-hover"
                disabled={busyRevision === review.id}
                onClick={() => void submitReview("reject")}
                type="button"
              >
                Reject revision
              </button>
              <button
                className="admin-primary-button"
                disabled={busyRevision === review.id}
                onClick={() => void submitReview("approve")}
                type="button"
              >
                {busyRevision === review.id ? "Saving…" : "Approve and publish"}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
