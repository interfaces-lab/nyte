export function About() {
  return (
    <main className="min-h-dvh bg-stage text-ink">
      <div className="mx-auto w-full wide:w-[min(1264px,100%-176px)] bg-paper text-type">
        <h1 className="mx-auto max-w-[38rem] pt-24 text-4xl">About</h1>
        <p className="mx-auto max-w-[38rem] py-8 leading-relaxed">
          I design and build interfaces. This is where I keep notes on both.
        </p>
        <footer className="bg-night px-8 py-6 text-ink">
          <a
            href="mailto:hello@example.com"
            className="transition-colors duration-150 ease-[cubic-bezier(0.33,1,0.68,1)] hover:text-paper"
          >
            Say hello
          </a>
        </footer>
      </div>
    </main>
  );
}
