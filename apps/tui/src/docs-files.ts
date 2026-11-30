import { checkoutDocsPath } from "./service/docs.ts";
import type { DocsSource } from "./service/docs.ts";

export default { kind: "folder", path: checkoutDocsPath() } satisfies DocsSource;
