import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { canonicalRedirect, internalUrl, publicUrl } from "~/lib/hosts";
import { retiredPathTarget } from "~/lib/redirects";

const placement = createMiddleware().server(({ request, next }) => {
  const url = internalUrl(request.url);
  const retired = retiredPathTarget(url.pathname);
  if (retired) {
    url.pathname = retired;
    return Response.redirect(publicUrl(url), 308);
  }
  const target = canonicalRedirect(request.url);
  if (target) return Response.redirect(target, 308);
  return next();
});

export const startInstance = createStart(() => ({
  requestMiddleware: [
    createCsrfMiddleware({ filter: ({ handlerType }) => handlerType === "serverFn" }),
    placement,
  ],
}));
