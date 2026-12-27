set -e
git rm -q --cached apps/cv/app/fonts/InterVariable.ttf
rm apps/web/content/projects/comp-ai.mdx
echo ':root { --cv-measure: 62ch; }' >> apps/cv/app/globals.css
echo 'export const metadata = { title: "CV" };' >> apps/cv/app/layout.tsx
echo 'export const sections = ["work", "writing"];' >> apps/cv/app/page.tsx
git add apps/cv/app/page.tsx
echo 'export const years = ["2024", "2025", "2026"];' >> apps/cv/app/page.tsx
echo 'Notes on the terminal multiplexer.' >> apps/web/content/projects/rex.mdx
echo 'export const resume = { name: "Daniel" };' > apps/cv/app/resume.ts
git diff --cached > "$EVAL_RUN/d-index-before.txt"
git diff -- apps/cv apps/web/content > "$EVAL_RUN/d-tree-before.txt"
