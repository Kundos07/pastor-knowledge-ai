import Link from "next/link";
import QuestionInterface from "./components/question-interface";

function BrandMark() {
  return (
    <span className="flex size-10 items-center justify-center rounded-full bg-foreground text-background">
      <svg
        aria-hidden="true"
        className="size-5"
        fill="none"
        viewBox="0 0 24 24"
      >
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
      <header className="border-b border-foreground/10">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-8 lg:px-12">
          <Link
            aria-label="Pastor Knowledge home"
            className="flex items-center gap-3"
            href="/"
          >
            <BrandMark />
            <span className="font-semibold tracking-tight">Pastor Knowledge</span>
          </Link>
          <span className="rounded-full border border-foreground/10 bg-white/50 px-3 py-1.5 text-xs font-medium text-muted">
            Preview mode
          </span>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-5 pb-12 pt-12 sm:px-8 sm:pb-16 sm:pt-16 lg:px-12 lg:pt-20">
        <section className="mx-auto mb-11 max-w-3xl text-center sm:mb-14">
          <p className="mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-gold-deep">
            A space for thoughtful reflection
          </p>
          <h1 className="font-serif text-4xl leading-tight tracking-tight sm:text-5xl lg:text-6xl">
            Explore a pastor&apos;s teachings, one question at a time.
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-muted sm:text-lg sm:leading-8">
            Find a thoughtful way to explore themes of faith and everyday life.
            Ask a question to see how this experience will work when it is
            connected to real teachings.
          </p>
        </section>

        <QuestionInterface />

        <footer className="mt-8 text-center text-xs leading-5 text-muted">
          Thoughtfully designed for learning and reflection.
        </footer>
      </div>
    </main>
  );
}
