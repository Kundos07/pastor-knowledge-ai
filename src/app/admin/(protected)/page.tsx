import type { ReactNode } from "react";
import TeachingDocumentManager from "./document-manager";

function StatusCard({
  eyebrow,
  title,
  detail,
  icon,
  badge,
}: {
  eyebrow: string;
  title: string;
  detail: string;
  icon: ReactNode;
  badge: string;
}) {
  return (
    <article className="admin-card p-5 sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex size-10 items-center justify-center rounded-xl bg-navy-soft text-foreground">
          {icon}
        </div>
        <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">
          {badge}
        </span>
      </div>
      <p className="admin-kicker mt-5">{eyebrow}</p>
      <h2 className="mt-1.5 text-base font-semibold tracking-tight">{title}</h2>
      <p className="mt-2 text-sm leading-6 text-muted">{detail}</p>
    </article>
  );
}

export default function AdminHomePage() {
  return (
    <main className="admin-content">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="admin-kicker">Teaching management</p>
          <h1 className="mt-2 font-serif text-3xl tracking-tight sm:text-[2.1rem]">
            Good day, Pastor
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
            Manage the teaching library that will support clear, evidence-based
            answers for your visitors.
          </p>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-2 text-xs font-medium text-muted">
          <span className="size-1.5 rounded-full bg-emerald-500" />
          Knowledge workspace ready
        </span>
      </div>

      <section aria-label="Teaching management areas" className="grid gap-4 md:grid-cols-2">
        <StatusCard
          eyebrow="Library"
          title="Teaching documents"
          detail="Upload originals, track revisions, and keep each version private until approval."
          badge="Managed"
          icon={
            <svg aria-hidden="true" className="size-5" fill="none" viewBox="0 0 20 20">
              <path d="M10 13V4m0 0L6.5 7.5M10 4l3.5 3.5M4.5 12.5v3h11v-3" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
            </svg>
          }
        />
        <StatusCard
          eyebrow="Review"
          title="Review & approval"
          detail="Review extracted text and explicitly approve or reject each latest revision."
          badge="Administrator"
          icon={
            <svg aria-hidden="true" className="size-5" fill="none" viewBox="0 0 20 20">
              <path d="M5 3.5h7l3 3v10H5v-13Zm7 0v3h3m-7 4h4m-4 3h4" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" />
            </svg>
          }
        />
      </section>

      <TeachingDocumentManager />
    </main>
  );
}
