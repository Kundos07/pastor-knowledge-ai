import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { authorizeCurrentAdministrator } from "@/lib/supabase/admin";
import ThemeToggle from "../../components/theme-toggle";
import { signOutAdministrator } from "../login/actions";

function Brand() {
  return (
    <Link aria-label="Pastor Knowledge administration" className="flex items-center gap-3" href="/admin">
      <span className="flex size-10 items-center justify-center rounded-xl bg-strong-surface text-strong-text">
        <svg aria-hidden="true" className="size-5" fill="none" viewBox="0 0 24 24">
          <path
            d="M4.5 6.75c2.9-.8 5.4-.2 7.5 1.5v10c-2.1-1.7-4.6-2.3-7.5-1.5v-10Zm15 0c-2.9-.8-5.4-.2-7.5 1.5v10c2.1-1.7 4.6-2.3 7.5-1.5v-10Z"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
      </span>
      <span>
        <span className="block text-sm font-bold tracking-tight text-foreground">Pastor Knowledge</span>
        <span className="mt-0.5 block text-[11px] text-muted">Administration</span>
      </span>
    </Link>
  );
}

function NavItems() {
  return (
    <>
      <Link aria-current="page" className="admin-nav-link" href="/admin">
        <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 20 20">
          <path d="M3.5 10 10 4l6.5 6v6.5h-5v-4h-3v4h-5V10Z" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.4" />
        </svg>
        Overview
      </Link>
      <a className="admin-nav-link" href="#document-list-title">
        <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 20 20">
          <path d="M5 4.5h10v11H5zM7.5 7.5h5m-5 3h5m-5 3h3" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" />
        </svg>
        Teaching library
      </a>
      <a className="admin-nav-link" href="#document-list-title">
        <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 20 20">
          <path d="m4 10 4 4 8-8" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
        </svg>
        Review &amp; approval
      </a>
    </>
  );
}

function AdminNavigation() {
  return (
    <>
      <aside aria-label="Administrator navigation" className="admin-sidebar">
        <Brand />
        <div className="mt-11">
          <p className="mb-3 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
            Workspace
          </p>
          <nav className="grid gap-1">
            <NavItems />
          </nav>
        </div>
        <div className="mt-auto rounded-xl border border-line bg-surface-subtle p-4">
          <p className="text-xs font-semibold text-foreground">Private workspace</p>
          <p className="mt-1.5 text-xs leading-5 text-muted">
            Only approved teaching content will be used to answer visitor questions.
          </p>
        </div>
        <p className="mt-5 px-1 text-[11px] text-muted">Pastor Oladosu Kehinde</p>
      </aside>

      <details className="admin-mobile-nav">
        <summary>
          <span className="flex items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-lg bg-strong-surface text-strong-text">
              <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 24 24">
                <path d="M4.5 6.75c2.9-.8 5.4-.2 7.5 1.5v10c-2.1-1.7-4.6-2.3-7.5-1.5v-10Zm15 0c-2.9-.8-5.4-.2-7.5 1.5v10c2.1-1.7 4.6-2.3 7.5-1.5v-10Z" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
              </svg>
            </span>
            <span>Pastor Knowledge <span className="font-normal text-muted">/ Admin</span></span>
          </span>
          <svg aria-hidden="true" className="size-4 text-muted" fill="none" viewBox="0 0 20 20">
            <path d="m5 7.5 5 5 5-5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
          </svg>
        </summary>
        <nav aria-label="Mobile administrator navigation" className="admin-mobile-links">
          <NavItems />
        </nav>
      </details>
    </>
  );
}

async function AuthenticatedAdminArea({
  children,
}: Readonly<{ children: ReactNode }>) {
  await connection();
  const authorization = await authorizeCurrentAdministrator();
  if (authorization.status === "unauthenticated") {
    redirect("/admin/login");
  }
  if (authorization.status === "forbidden") {
    redirect("/admin/login?error=forbidden");
  }
  if (authorization.status === "unavailable") {
    redirect("/admin/login?error=configuration");
  }

  return (
    <div className="admin-shell">
      <AdminNavigation />
      <div className="admin-main">
        <header className="admin-topbar">
          <div className="flex items-center gap-2 text-xs text-muted">
            <span className="hidden sm:inline">Workspace</span>
            <span aria-hidden="true" className="hidden text-muted sm:inline">/</span>
            <span className="font-semibold text-foreground">Overview</span>
          </div>
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <span className="hidden items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-medium text-muted sm:flex">
              <span className="size-1.5 rounded-full bg-emerald-500" />
              Secure administrator session
            </span>
            <form action={signOutAdministrator}>
              <button className="rounded-lg border border-line bg-surface px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-surface-hover" type="submit">
                Sign out
              </button>
            </form>
          </div>
        </header>
        {children}
      </div>
    </div>
  );
}

export default function AdminLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <Suspense
      fallback={
        <main className="mx-auto max-w-3xl px-6 py-16 text-sm text-muted">
          Checking administrator access…
        </main>
      }
    >
      <AuthenticatedAdminArea>{children}</AuthenticatedAdminArea>
    </Suspense>
  );
}
