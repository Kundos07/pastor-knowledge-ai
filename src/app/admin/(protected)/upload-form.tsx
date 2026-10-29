"use client";

import { useState, type FormEvent } from "react";

type UploadState =
  | { kind: "success"; message: string }
  | { kind: "error"; message: string }
  | null;

type ExistingDocument = {
  id: string;
  revisions: Array<{ id: string; title: string; revision_number: number }>;
};

export default function TeachingUploadForm({
  documents,
  onUploaded,
}: {
  documents: ExistingDocument[];
  onUploaded: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [state, setState] = useState<UploadState>(null);

  async function submitUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setPending(true);
    setState(null);

    try {
      const response = await fetch("/api/admin/documents", {
        method: "POST",
        body: new FormData(form),
      });
      const result = (await response.json()) as {
        error?: string;
        title?: string;
        documentId?: string;
        revisionId?: string;
      };

      if (!response.ok) {
        setState({
          kind: "error",
          message: result.error ?? "The document could not be uploaded.",
        });
        return;
      }

      setState({
        kind: "success",
        message: `“${result.title}” uploaded as a private pending revision. Process it below before review.`,
      });
      form.reset();
      onUploaded();
    } catch {
      setState({
        kind: "error",
        message: "The upload request failed. Check your connection and try again.",
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="admin-card mt-6 p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
        <div>
          <p className="admin-kicker">Add to your library</p>
          <h2 className="mt-1.5 font-serif text-2xl">Upload a teaching</h2>
        </div>
        <span className="rounded-md border border-line bg-surface-subtle px-2.5 py-1.5 text-[11px] font-semibold text-muted">
          PDF or DOCX · up to 4 MiB
        </span>
      </div>
      <p className="mt-4 max-w-3xl text-sm leading-6 text-muted">
        Upload a PDF or DOCX file up to 4 MiB. Files remain private and cannot
        be searched until processing and explicit administrator approval.
      </p>
      <form className="mt-6 grid gap-5 md:grid-cols-2" onSubmit={submitUpload}>
        <label className="admin-label md:col-span-2">
          Add as a new teaching or a revision
          <select className="admin-input mt-2" defaultValue="" name="documentId">
            <option value="">Create a new teaching</option>
            {documents.map((document) => {
              const latest = document.revisions[0];
              return (
                <option key={document.id} value={document.id}>
                  {latest?.title ?? "Untitled teaching"} · revision{" "}
                  {latest?.revision_number ?? 0}
                </option>
              );
            })}
          </select>
        </label>
        <label className="admin-label">
          Teaching title
          <input
            autoComplete="off"
            className="admin-input mt-2"
            maxLength={200}
            name="title"
            required
          />
        </label>
        <label className="admin-label">
          Teaching date (optional)
          <input
            className="admin-input mt-2"
            name="teachingDate"
            type="date"
          />
        </label>
        <label className="admin-label md:col-span-2">
          Original document file
          <input
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            className="admin-input mt-2 cursor-pointer file:mr-3 file:rounded-md file:border-0 file:bg-navy-soft file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-foreground"
            name="file"
            required
            type="file"
          />
        </label>
        {state ? (
          <p
            aria-live="polite"
            className={`theme-alert-${state.kind} rounded-lg border px-4 py-3 text-sm leading-6 md:col-span-2`}
            role={state.kind === "error" ? "alert" : "status"}
          >
            {state.message}
          </p>
        ) : null}
        <button
          className="admin-primary-button md:col-span-2 md:justify-self-start"
          disabled={pending}
          type="submit"
        >
          {pending ? "Uploading…" : "Upload teaching"}
        </button>
      </form>
    </section>
  );
}
