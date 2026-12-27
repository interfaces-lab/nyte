const posts = [
  { href: "/writing/tools", title: "Tools that stay out of the way" },
  { href: "/writing/speed", title: "Speed is a feature you can feel" },
];

export function Writing() {
  return (
    <main className="min-h-dvh bg-stage text-ink">
      <div className="mx-auto w-full wide:w-[min(1264px,100%-176px)] bg-paper text-type">
        <h1 className="mx-auto max-w-[38rem] pt-24 text-4xl">Writing</h1>
        <ul className="mx-auto max-w-[38rem] divide-y divide-rule py-8">
          {posts.map((post) => (
            <li key={post.href}>
              <a
                href={post.href}
                className="block py-4 transition-colors duration-150 ease-[cubic-bezier(0.33,1,0.68,1)] hover:bg-paper-sunk"
              >
                {post.title}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
