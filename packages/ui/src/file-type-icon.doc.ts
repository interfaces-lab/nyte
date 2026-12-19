import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./file-type-icon.tsx")> = {
  status: "public",
  title: "File type icon",
  summary:
    "The icon for a file's language or format, picked from its path and tinted to match, such as a blue icon for TypeScript. Use it beside file names in lists, tabs and references.",
  guidance: {
    do: [
      "Render one `FileTypeIconSprite` near the root of the page. Every icon draws its shape from that sprite, and shows nothing without it.",
      "Pass the whole path or file name, not only the extension. Some files get their icon from their name, such as `package.json`.",
      "Keep the file name as text beside the icon. The icon is decoration and has no accessible name.",
      "For HTML that React doesn't render, such as Markdown, use `fileTypeIconHtml(path)` and `folderIconHtml()`. They return the same markup as a string and draw from the same sprite.",
    ],
    dont: [
      "Don't render a `FileTypeIconSprite` in each list or row. Each copy adds the whole sprite sheet to the page again.",
      'Don\'t use it for folders in React. It always picks a file icon, so use `Icon name="folder"` there.',
      "Don't use its colour to show a file's state, such as changed or deleted. The colour only comes from the file type.",
    ],
  },
  accessibility: [
    "`FileTypeIcon` and `FileTypeIconSprite` are hidden from assistive technology.",
    "Write the file's name as text next to the icon, so screen readers have something to read.",
  ],
  components: {
    FileTypeIcon: {
      summary:
        "The icon for one file, in a 16px box. A file with no known type gets a grey icon. It has no size or style props.",
      props: {
        path: {
          description: "The file's path or name. Forward slashes and backslashes both work.",
          type: "string",
          required: true,
        },
      },
    },
    FileTypeIconSprite: {
      summary:
        "The sprite sheet every file type icon draws from, including the folder in `folderIconHtml()`. It draws nothing visible.",
    },
  },
};
