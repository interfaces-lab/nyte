export function Home() {
  return (
    <main className="min-h-dvh bg-stage text-ink">
      <div className="mx-auto w-full wide:w-[min(1264px,100%-176px)] bg-paper text-type">
        <h1 className="mx-auto max-w-[38rem] pt-24 text-4xl">Selected work</h1>
        <nav className="mx-auto flex max-w-[38rem] gap-4 border-t border-rule py-8">
          <a
            href="/writing"
            className="text-type-muted transition-colors duration-150 ease-[cubic-bezier(0.33,1,0.68,1)] hover:text-type"
          >
            Writing
          </a>
          <a
            href="/about"
            className="text-type-muted transition-colors duration-150 ease-[cubic-bezier(0.33,1,0.68,1)] hover:text-type"
          >
            About
          </a>
        </nav>
      </div>
    </main>
  );
}
