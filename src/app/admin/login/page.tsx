import { Suspense } from "react";
import Link from "next/link";
import ThemeToggle from "../../components/theme-toggle";
import AdminLoginForm from "./login-form";

const loginErrors: Record<string, string> = {
  forbidden: "This account is not authorized to administer teachings.",
  configuration: "Administrator sign-in is not configured.",
};

async function AdminLoginContent({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <main className="login-shell">
      <section aria-label="Pastor Knowledge" className="login-aside">
        <div>
          <Link aria-label="Return to Pastor Knowledge" className="inline-flex items-center gap-3 text-white" href="/">
            <span className="flex size-10 items-center justify-center rounded-xl border border-white/15 bg-white/10">
              <svg aria-hidden="true" className="size-5" fill="none" viewBox="0 0 24 24">
                <path d="M4.5 6.75c2.9-.8 5.4-.2 7.5 1.5v10c-2.1-1.7-4.6-2.3-7.5-1.5v-10Zm15 0c-2.9-.8-5.4-.2-7.5 1.5v10c2.1-1.7 4.6-2.3 7.5-1.5v-10Z" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
              </svg>
            </span>
            <span>
              <span className="block text-sm font-bold tracking-tight">Pastor Knowledge</span>
              <span className="mt-0.5 block text-xs text-white/60">Administrator workspace</span>
            </span>
          </Link>
        </div>
        <div className="max-w-lg py-10">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#d9c18f]">
            A trusted teaching library
          </p>
          <h1 className="mt-5 font-serif text-4xl leading-tight tracking-tight sm:text-5xl">
            Steward the teachings with care.
          </h1>
          <p className="mt-5 max-w-md text-sm leading-7 text-white/70 sm:text-base">
            A private workspace for managing the source material behind
            thoughtful, evidence-led answers.
          </p>
        </div>
        <p className="text-xs text-white/45">
          Pastor Oladosu Kehinde · Secure administrator access
        </p>
      </section>

      <section aria-labelledby="admin-login-title" className="login-panel">
        <div className="w-full max-w-[410px]">
          <div className="flex items-center justify-between gap-3">
            <Link className="text-xs font-semibold text-muted transition hover:text-foreground" href="/">
              ← Return to the public site
            </Link>
            <ThemeToggle />
          </div>
          <div className="mt-9">
            <p className="admin-kicker">Administrator access</p>
            <h2 className="mt-2 font-serif text-3xl tracking-tight" id="admin-login-title">
              Welcome back
            </h2>
            <p className="mt-2 text-sm leading-6 text-muted">
              Sign in with the administrator account authorized for this workspace.
            </p>
          </div>
          {error && loginErrors[error] ? (
            <p className="theme-alert-error mt-5 rounded-lg border px-4 py-3 text-sm leading-6" role="alert">
              {loginErrors[error]}
            </p>
          ) : null}
          <AdminLoginForm initialError={null} />
          <p className="mt-7 border-t border-line pt-5 text-xs leading-5 text-muted">
            Access is restricted to the explicitly authorized administrator.
            Public account registration is not available.
          </p>
        </div>
      </section>
    </main>
  );
}

export default function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="mx-auto min-h-screen max-w-lg px-6 py-16 text-foreground">
          <p className="text-sm text-muted">Loading administrator sign in…</p>
        </main>
      }
    >
      <AdminLoginContent searchParams={searchParams} />
    </Suspense>
  );
}
