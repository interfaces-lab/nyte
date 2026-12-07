import { Link } from "@tanstack/react-router";
import { designRoute } from "~/lib/shared";
import { DesignMain } from "./shell";

export function DesignNotFound() {
  return (
    <DesignMain>
      <div className="design-page">
        <h1 className="design-title">Page not found</h1>
        <hr className="design-rule" />
        <nav className="design-pager" aria-label="Pages">
          <Link to={designRoute} className="design-pager-link" data-dir="previous">
            <span className="design-pager-dir">Back to</span>
            <span className="design-pager-title">Introduction</span>
          </Link>
        </nav>
      </div>
    </DesignMain>
  );
}
