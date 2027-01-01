export type Block = {
  kind: "artifact" | "a2ui" | "markdown";
  source: string;
  title?: string;
  partial?: boolean;
};

// Some models emit a tagged document instead of a Markdown fence. Only
// recognize the explicit wrapper. Never pass its attributes to the iframe.
function taggedTitle(attributes: string): string | undefined {
  const pairs = attributes.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g);
  let title = "";
  for (const [, key, double, single] of pairs) {
    const value = double ?? single;
    if (key === "type" && value !== "text/html") return undefined;
    if (key === "title") title = value.trim().slice(0, 120);
  }
  return title;
}

// Scan fences and tags together so examples inside code stay Markdown.
export function splitViews(content: string, streaming: boolean): Block[] {
  const blocks: Block[] = [];
  let start = 0;
  let open: {
    marker: string;
    kind: Block["kind"];
    offset: number;
    body: number;
    title?: string;
  } | null = null;
  function append(offset: number, block: Block, end: number) {
    if (start < offset)
      blocks.push({ kind: "markdown", source: content.slice(start, offset) });
    blocks.push(block);
    start = end;
  }
  const lines =
    /^ {0,3}(?:(\x60{3,}|~{3,})([^\n]*)|<octop-artifact(?:((?:[ \t]+[\w:-]+[ \t]*=[ \t]*(?:"[^"\n]*"|'[^'\n]*'))*)|[ \t]+([^<>=\r\n"']{1,120}))[ \t]*>)/gm;
  let line: RegExpExecArray | null;
  while ((line = lines.exec(content))) {
    const marker = line[1];
    if (!marker) {
      if (open) continue;
      const title = line[4]?.trim() ?? taggedTitle(line[3]);
      if (title === undefined) continue;
      const close = /<\/octop-artifact>/g;
      close.lastIndex = lines.lastIndex;
      const end = close.exec(content);
      if (!end) {
        if (streaming)
          append(
            line.index,
            {
              kind: "artifact",
              title,
              source: content.slice(lines.lastIndex),
              partial: true,
            },
            content.length,
          );
        break;
      }
      append(
        line.index,
        {
          kind: "artifact",
          title,
          source: content.slice(lines.lastIndex, end.index).trim(),
        },
        close.lastIndex,
      );
      lines.lastIndex = close.lastIndex;
      continue;
    }
    const info = line[2].trim();
    if (!open) {
      const [language, ...title] = info.split(/\s+/);
      const lang = language.toLowerCase();
      const kind =
        lang === "octop-artifact"
          ? "artifact"
          : lang === "a2ui"
            ? "a2ui"
            : "markdown";
      open = {
        marker,
        kind,
        offset: line.index,
        body: lines.lastIndex + 1,
        title: title.join(" ").slice(0, 120),
      };
    } else if (!info && marker.startsWith(open.marker)) {
      if (open.kind !== "markdown") {
        append(
          open.offset,
          {
            kind: open.kind,
            source: content.slice(open.body, line.index).trim(),
            title: open.title,
          },
          lines.lastIndex,
        );
      }
      open = null;
    }
  }
  if (streaming && open && open.kind !== "markdown") {
    append(
      open.offset,
      {
        kind: open.kind,
        source: content.slice(open.body),
        title: open.title,
        partial: true,
      },
      content.length,
    );
  } else if (start < content.length)
    blocks.push({ kind: "markdown", source: content.slice(start) });
  return blocks;
}
