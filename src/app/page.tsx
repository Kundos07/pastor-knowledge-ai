import Link from "next/link";
import QuestionInterface from "./components/question-interface";
import ThemeToggle from "./components/theme-toggle";

function BrandMark() {
  return (
    <span className="flex size-10 items-center justify-center rounded-xl bg-strong-surface text-strong-text shadow-sm">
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
  );
}

export default function Home() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-[1320px] items-center justify-between px-5 py-4 sm:px-8 lg:px-12">
          <Link aria-label="Pastor Knowledge home" className="flex items-center gap-3" href="/">
            <BrandMark />
            <span>
              <span className="block text-sm font-bold tracking-tight">Pastor Knowledge</span>
              <span className="mt-0.5 block text-[11px] text-muted">Teachings, thoughtfully explored</span>
            </span>
          </Link>
          <nav aria-label="Main navigation" className="flex items-center gap-3 sm:gap-6">
            <a className="hidden text-sm font-medium text-muted transition hover:text-foreground sm:inline" href="#ask">
              Explore teachings
            </a>
            <ThemeToggle />
            <Link
              className="rounded-lg border border-line px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-surface-hover sm:px-4 sm:text-sm"
              href="/admin/login"
            >
              Administrator
            </Link>
          </nav>
        </div>
      </header>

      <div className="mx-auto max-w-[1320px] px-5 pb-12 pt-7 sm:px-8 sm:pb-16 sm:pt-10 lg:px-12">
        <section className="public-hero grid overflow-hidden lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,0.65fr)]">
          <div className="px-6 py-10 sm:px-10 sm:py-14 lg:px-14 lg:py-[4.5rem]">
            <p className="admin-kicker">Explore with clarity and context</p>
            <h1 className="mt-4 max-w-3xl font-serif text-[2.4rem] leading-[1.13] tracking-tight sm:text-5xl lg:text-[3.55rem]">
              Wisdom for the questions that matter.
            </h1>
            <p className="mt-5 max-w-2xl text-sm leading-7 text-muted sm:text-base sm:leading-8">
              Discover the teachings of Pastor Oladosu Kehinde through thoughtful
              answers grounded in approved source material—with citations you can
              explore for yourself.
            </p>
            <a
              className="mt-7 inline-flex min-h-11 items-center gap-2 rounded-lg bg-strong-surface px-4 py-2.5 text-sm font-semibold text-strong-text transition hover:bg-strong-surface-hover"
              href="#ask"
            >
              Ask about a teaching
              <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 20 20">
                <path d="M10 4.5v11m0 0 4.5-4.5M10 15.5 5.5 11" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
              </svg>
            </a>
          </div>
          <aside className="flex flex-col justify-between border-t border-line bg-surface-subtle px-6 py-7 sm:px-10 sm:py-9 lg:border-l lg:border-t-0 lg:px-9">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted">
                A considered approach
              </p>
              <div className="mt-6 space-y-5">
                <div className="flex gap-3">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-surface text-xs font-semibold text-gold-deep shadow-sm">01</span>
                  <div>
                    <h2 className="text-sm font-semibold">Ask naturally</h2>
                    <p className="mt-1 text-xs leading-5 text-muted">Bring a question about a teaching, theme, or practical application.</p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-surface text-xs font-semibold text-gold-deep shadow-sm">02</span>
                  <div>
                    <h2 className="text-sm font-semibold">Explore grounded answers</h2>
                    <p className="mt-1 text-xs leading-5 text-muted">Responses are based on approved teaching passages, not guesswork.</p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-surface text-xs font-semibold text-gold-deep shadow-sm">03</span>
                  <div>
                    <h2 className="text-sm font-semibold">Verify the sources</h2>
                    <p className="mt-1 text-xs leading-5 text-muted">Open cited passages to read the supporting context.</p>
                  </div>
                </div>
              </div>
            </div>
            <p className="mt-7 border-t border-line pt-5 text-xs leading-5 text-muted">
              When the approved teachings do not support an answer, the assistant
              will say so.
            </p>
          </aside>
        </section>

        <section className="mb-5 mt-10 flex flex-wrap items-end justify-between gap-3 sm:mt-14" id="ask">
          <div>
            <p className="admin-kicker">The teaching library</p>
            <h2 className="mt-1.5 font-serif text-2xl tracking-tight sm:text-3xl">
              What would you like to explore?
            </h2>
          </div>
          <p className="max-w-sm text-xs leading-5 text-muted sm:text-right">
            Your question is matched to approved teachings. Supporting sources
            remain available alongside the answer.
          </p>
        </section>

        <QuestionInterface />

        <footer className="mt-9 flex flex-col gap-2 border-t border-line pt-5 text-xs leading-5 text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>Pastor Knowledge · A thoughtful space for learning and reflection.</p>
        </footer>
      </div>
    </main>
  );
}
