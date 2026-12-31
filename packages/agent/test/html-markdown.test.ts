import { describe, expect, it } from "vitest";
import { htmlToMarkdown, htmlToText } from "../src/extensions/web/html-markdown.ts";

describe("htmlToMarkdown", () => {
  it("keeps visible content and the summaries of closed details", () => {
    const html = [
      "<head><title>Page</title></head><script>ignored()</script>",
      "<div hidden><b>hidden</b></div><p aria-hidden='TRUE'>hidden</p>",
      "<details><summary>more <i>info</i></summary><p>hidden</p></details>",
      "<details open><summary>more</summary><p>shown</p></details>",
    ].join("");

    expect(htmlToMarkdown(html)).toBe("more *info*\n\nmore\n\nshown");
  });

  it("distinguishes markup from literal text", () => {
    expect(
      htmlToMarkdown(
        "<h2>Guide</h2><p>One <b>two</b>&amp; <em>three</em><br>four</p><hr><del>x</del>",
      ),
    ).toBe("## Guide\n\nOne **two**& *three*  \nfour\n\n---\n\n~~x~~");
    expect(htmlToMarkdown("<p>#title +plus -dash 10. *a* _b_ []|~&lt;&gt;</p>")).toBe(
      String.raw`\#title \+plus \-dash 10\. \*a\* \_b\_ \[\]\|\~\<\>`,
    );
    expect(htmlToMarkdown("a<s> </s>b <b><p>paragraph</p></b> c")).toBe("a b\n\nparagraph\n\nc");
  });

  it("restores indentation, numbering and quote prefixes after nested blocks", () => {
    expect(
      htmlToMarkdown(
        '<ol start="4"><li>First<p>next</p></li><li value="8">Last</li><li>more</li></ol>',
      ),
    ).toBe("4. First\n\n   next\n\n8. Last\n\n9. more");
    expect(htmlToMarkdown("<ul><li>one <ul><li>nested</li></ul></li><li>two</li></ul>")).toBe(
      "- one\n\n  - nested\n\n- two",
    );
    expect(
      htmlToMarkdown("<blockquote>one<br>two<blockquote>child</blockquote>three</blockquote>"),
    ).toBe("> one  \n> two\n>\n> > child\n>\n> three");
    expect(htmlToMarkdown("<dl><dt>Title</dt><dd>description</dd></dl>")).toBe(
      "**Title**\n: description",
    );
  });

  it("closes a link around blocks and before another link", () => {
    expect(htmlToMarkdown('<a href="x">one<p>two</p>three</a>')).toBe(
      "[one](x)\n\ntwo\n\n[three](x)",
    );
    expect(htmlToMarkdown('<a href="a">here <a href="b">there</a> after</a>')).toBe(
      "[here](a) [there](b) after",
    );
    expect(
      htmlToMarkdown(
        '<a href="a(b) c" title="hi &quot;quoted&quot;">Label</a><img alt="x]y" src="a b" title="h">',
      ),
    ).toBe(String.raw`[Label](a\(b\)%20c "hi \"quoted\"")![x\]y](a%20b "h")`);
  });

  it("preserves code whitespace, chooses a safe fence and resumes inline code after links", () => {
    expect(htmlToMarkdown('<code>before <a href="x">link</a> after</code>')).toBe(
      "` before  `[`link`](x)`  after `",
    );
    expect(htmlToMarkdown("<code>`a`</code>")).toBe("`` `a` ``");
    expect(
      htmlToMarkdown('<pre><code class="language-ts">x  \n\n\n```\n&lt;y&gt;<br></code></pre>'),
    ).toBe("~~~ts\nx  \n\n\n```\n<y>\n~~~");
    expect(
      htmlToMarkdown('<blockquote><pre><code class="lang-js">a\nb</code></pre></blockquote>'),
    ).toBe("> ```js\n> a\n> b\n> ```");
  });

  it("renders rectangular tables and falls back to rows for spanning cells", () => {
    expect(
      htmlToMarkdown(
        "<table><caption>Names</caption><tr><th>A</th><th>B</th></tr><tr><td>a|b</td><td>b<br>c</td></tr></table>",
      ),
    ).toBe("Names\n\n| A | B |\n| --- | --- |\n| a\\|b | b c |");
    expect(
      htmlToMarkdown(
        '<table><tr><td colspan="2">single</td></tr><tr><td>a</td><td>b</td></tr></table>',
      ),
    ).toBe("single\n\na | b");
    expect(
      htmlToMarkdown(
        "<table><tr><td>foo<table><tr><td>bar</td><td>baz</td></tr></table>end</td></tr></table>",
      ),
    ).toBe("| foo bar baz end |\n| --- |");
  });

  it("falls back to text at extreme depth without revealing suppressed content", () => {
    const nested = `${"<span>".repeat(10_001)}deep${"</span>".repeat(10_001)}`;
    expect(htmlToMarkdown(`<section hidden>${nested}</section><script>hidden</script>shown`)).toBe(
      "shown",
    );
    expect(htmlToMarkdown(nested)).toBe("deep");
  });

  it("clips multibyte code at a character boundary and closes its fence", () => {
    const output = htmlToMarkdown(`<pre>${"界".repeat(1_730_000)}</pre>`);

    expect(Buffer.byteLength(output)).toBeLessThanOrEqual(5 * 1024 * 1024);
    expect(output).toMatch(/^```\n界+\n```$/u);
  });
});

describe("htmlToText", () => {
  it("decodes entities without adding markup or executable content", () => {
    expect(
      htmlToText("<p>one &amp; <b>two</b></p><script>ignored()</script><style>hidden</style>"),
    ).toBe("one & two");
  });
});
