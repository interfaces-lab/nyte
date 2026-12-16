import { Link } from "@tanstack/react-router";
import { useNav } from "~/lib/pages";

export function DesignNav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Design" className="design-nav">
      {useNav().design.map((section) =>
        section.label ? (
          <div key={section.label}>
            <h2 className="design-nav-label">{section.label}</h2>
            <ul>
              {section.items.map((item) => (
                <li key={item.href}>
                  <NavLink href={item.href} title={item.title} onNavigate={onNavigate} />
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ul key="home">
            {section.items.map((item) => (
              <li key={item.href}>
                <NavLink href={item.href} title="Introduction" onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        ),
      )}
    </nav>
  );
}

function NavLink({
  href,
  title,
  onNavigate,
}: {
  href: string;
  title: string;
  onNavigate?: () => void;
}) {
  return (
    <Link
      to={href}
      className="design-nav-link"
      activeOptions={{ exact: true }}
      onClick={onNavigate}
    >
      {title}
    </Link>
  );
}
