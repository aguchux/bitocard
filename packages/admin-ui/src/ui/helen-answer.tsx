import { Fragment, type ReactNode } from "react";
import { ArrowUpRight, ExternalLink } from "lucide-react";
import { AppLink } from "../shell/session";

/**
 * Helen's answers (admin Helen > Ask Helen, and Helen in SHQ): the Markdown she writes, drawn as rich text. Headings, paragraphs, bold,
 * italics, code, lists (nested), tables, quotes, rules, links, her [n] citations and a line of action links (drawn as
 * buttons). Parsed here into React elements, never set as HTML, so anything else (a tag, a script) shows as words, and
 * only the apps' own paths and https:// addresses become links.
 */

export type Inline = string | { type: "code" | "strong" | "em"; children: Inline[] | string } | { type: "link"; href: string; children: Inline[] } | { type: "cite"; ns: number[] };
type ListItem = { children: Block[] };
export type Block =
  | { type: "heading"; level: number; children: Inline[] }
  | { type: "paragraph"; children: Inline[] }
  | { type: "actions"; links: Array<{ href: string; label: string }> }
  | { type: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { type: "table"; align: Array<"left" | "right" | "center">; head: Inline[][]; rows: Inline[][][] }
  | { type: "quote"; children: Block[] }
  | { type: "code"; text: string }
  | { type: "rule" };

/** Bare paths written in an answer that become links: the admin app's and SHQ's sections. */
const adminPaths = "orders|resellers|support|storefront|catalog|catalogue|settings|verifications|activity|reports|classifieds|notifications|developers|wallet|store|disputes|guides|team|integrations|helen";
const inlinePattern = new RegExp(
  [
    "(`[^`\\n]+`)",
    "(\\*\\*[^\\n]+?\\*\\*|__[^_\\n]+?__)",
    "(\\[[^\\]\\n]+\\]\\([^)\\s]+\\))",
    "(\\[\\d+(?:\\s*,\\s*\\d+)*\\])",
    "(\\*[^*\\s][^*\\n]*?\\*)",
    "(https:\\/\\/[^\\s<>()\\[\\]]*[^\\s<>()\\[\\].,;:!?'\"])",
    `((?<![\\w/.])\\/(?:${adminPaths})(?:\\/[^\\s),;\\]]*[^\\s),;.:!?\\]])?)`,
  ].join("|"),
  "g",
);

/** Only BitoCard's own admin paths and https:// addresses are links; anything else (javascript:, data:, //host) is not. */
export function safeHref(href: string): string | null {
  if (/^\/(?!\/)[^\s"'<>\\]*$/.test(href)) return href;
  if (/^https:\/\/[^\s"'<>\\]+$/i.test(href)) return href;
  return null;
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const match of text.matchAll(inlinePattern)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const [whole, code, strong, link, cite, em, url, path] = match;
    if (code) out.push({ type: "code", children: code.slice(1, -1) });
    else if (strong) out.push({ type: "strong", children: parseInline(strong.slice(2, -2)) });
    else if (link) {
      const split = link.lastIndexOf("](");
      const label = link.slice(1, split);
      const href = safeHref(link.slice(split + 2, -1));
      out.push(href ? { type: "link", href, children: parseInline(label) } : label);
    } else if (cite) out.push({ type: "cite", ns: cite.slice(1, -1).split(",").map(n => Number(n.trim())) });
    else if (em) out.push({ type: "em", children: parseInline(em.slice(1, -1)) });
    else if (url) out.push({ type: "link", href: url, children: [url] });
    else if (path) out.push({ type: "link", href: path, children: [path] });
    else out.push(whole);
    last = at + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** A paragraph that is only links (separated by spaces, ·, | or commas) is a line of actions. */
function actionsOf(inline: Inline[]): Array<{ href: string; label: string }> | null {
  const links: Array<{ href: string; label: string }> = [];
  for (const part of inline) {
    if (typeof part === "string") {
      if (!/^[\s·|,•–-]*$/.test(part)) return null;
    } else if (part.type === "link" && part.children.every(child => typeof child === "string") && part.children.join("") !== part.href) {
      links.push({ href: part.href, label: part.children.join("") });
    } else return null;
  }
  return links.length ? links : null;
}

const listLine = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const tableRule = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map(cell => cell.trim().replace(/\\\|/g, "|"));
const startsBlock = (line: string, next?: string) => /^\s*(#{1,4}\s|```|>|(-{3,}|\*{3,}|_{3,})\s*$)/.test(line) || listLine.test(line) || (line.includes("|") && next !== undefined && tableRule.test(next));

function parseList(lines: string[]): Block {
  type Raw = { indent: number; ordered: boolean; marker: string; text: string[] };
  const raw: Raw[] = [];
  for (const line of lines) {
    const match = listLine.exec(line);
    if (match) raw.push({ indent: (match[1] ?? "").replace(/\t/g, "  ").length, ordered: /\d/.test(match[2] ?? ""), marker: match[2] ?? "", text: [match[3] ?? ""] });
    else if (raw.length) raw.at(-1)!.text.push(line.trim());
  }
  const build = (from: number, indent: number): [Block & { type: "list" }, number] => {
    const first = raw[from]!;
    const list: Block & { type: "list" } = { type: "list", ordered: first.ordered, start: first.ordered ? parseInt(first.marker, 10) || 1 : 1, items: [] };
    let i = from;
    while (i < raw.length && raw[i]!.indent >= indent) {
      const item = raw[i]!;
      if (item.indent > indent && list.items.length) {
        const [child, next] = build(i, item.indent);
        list.items.at(-1)!.children.push(child);
        i = next;
        continue;
      }
      list.items.push({ children: [{ type: "paragraph", children: parseInline(item.text.join(" ")) }] });
      i += 1;
    }
    return [list, i];
  };
  return build(0, raw[0]?.indent ?? 0)[0];
}

export function parseMarkdown(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i += 1;
      continue;
    }
    if (/^\s*```/.test(line)) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i]!)) body.push(lines[i++]!);
      i += 1;
      blocks.push({ type: "code", text: body.join("\n") });
      continue;
    }
    const heading = /^\s*(#{1,4})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1]!.length, children: parseInline(heading[2] ?? "") });
      i += 1;
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      blocks.push({ type: "rule" });
      i += 1;
      continue;
    }
    if (line.includes("|") && lines[i + 1] !== undefined && tableRule.test(lines[i + 1]!)) {
      const head = cells(line);
      const align = cells(lines[i + 1]!).map(cell => (cell.endsWith(":") ? (cell.startsWith(":") ? "center" : "right") : "left") as "left" | "right" | "center");
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim()) rows.push(cells(lines[i++]!).map(parseInline));
      blocks.push({ type: "table", align, head: head.map(parseInline), rows });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]!)) body.push(lines[i++]!.replace(/^\s*>\s?/, ""));
      blocks.push({ type: "quote", children: parseMarkdown(body.join("\n")) });
      continue;
    }
    if (listLine.test(line)) {
      const body: string[] = [];
      while (i < lines.length && lines[i]!.trim() && (listLine.test(lines[i]!) || !startsBlock(lines[i]!, lines[i + 1]))) body.push(lines[i++]!);
      // A blank line between items keeps the same list.
      while (i < lines.length && !lines[i]!.trim() && lines[i + 1] !== undefined && listLine.test(lines[i + 1]!)) {
        i += 1;
        while (i < lines.length && lines[i]!.trim() && (listLine.test(lines[i]!) || !startsBlock(lines[i]!, lines[i + 1]))) body.push(lines[i++]!);
      }
      blocks.push(parseList(body));
      continue;
    }
    const body: string[] = [];
    while (i < lines.length && lines[i]!.trim() && (body.length === 0 || !startsBlock(lines[i]!, lines[i + 1]))) body.push(lines[i++]!.trim());
    const inline = parseInline(body.join(" "));
    const actions = actionsOf(inline);
    blocks.push(actions ? { type: "actions", links: actions } : { type: "paragraph", children: inline });
  }
  return blocks;
}

export type AnswerSource = { n: number; title: string; link: string | null };

function LinkTo({ href, className, children }: { href: string; className: string; children: ReactNode }) {
  return href.startsWith("/") ? (
    <AppLink href={href} className={className}>
      {children}
    </AppLink>
  ) : (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {children}
    </a>
  );
}

function InlineView({ parts, sources }: { parts: Inline[]; sources: Map<number, AnswerSource> }) {
  return (
    <>
      {parts.map((part, index) => {
        if (typeof part === "string") return <Fragment key={index}>{part}</Fragment>;
        if (part.type === "code") return <code key={index} className="rounded bg-white/80 px-1 py-0.5 font-mono text-[12px] text-ink ring-1 ring-violet-100">{part.children as string}</code>;
        if (part.type === "strong")
          return (
            <strong key={index} className="font-semibold text-ink">
              <InlineView parts={part.children as Inline[]} sources={sources} />
            </strong>
          );
        if (part.type === "em")
          return (
            <em key={index}>
              <InlineView parts={part.children as Inline[]} sources={sources} />
            </em>
          );
        if (part.type === "link")
          return (
            <LinkTo key={index} href={part.href} className="break-all font-semibold text-brand-600 hover:underline">
              <InlineView parts={part.children} sources={sources} />
              {part.href.startsWith("/") ? null : <ExternalLink className="ml-0.5 inline size-3" aria-hidden />}
            </LinkTo>
          );
        if (part.type !== "cite") return null;
        return (
          <sup key={index} className="ml-0.5 whitespace-nowrap">
            {part.ns.map(n => {
              const source = sources.get(n);
              const chip = "inline-grid min-w-4 place-items-center rounded bg-violet-200/70 px-1 text-[10px] font-semibold leading-4 text-violet-900";
              return source?.link ? (
                <AppLink key={n} href={source.link} className={`${chip} mr-0.5 hover:bg-violet-300`} title={source.title}>
                  {n}
                </AppLink>
              ) : (
                <span key={n} className={`${chip} mr-0.5`} title={source?.title}>
                  {n}
                </span>
              );
            })}
          </sup>
        );
      })}
    </>
  );
}

function BlockView({ block, sources }: { block: Block; sources: Map<number, AnswerSource> }) {
  switch (block.type) {
    case "heading": {
      const Tag = (["h3", "h3", "h4", "h5"] as const)[block.level - 1] ?? "h5";
      return (
        <Tag className={block.level <= 2 ? "pt-1 text-base font-bold text-ink" : "pt-1 text-sm font-bold text-ink"}>
          <InlineView parts={block.children} sources={sources} />
        </Tag>
      );
    }
    case "paragraph":
      return (
        <p className="break-words">
          <InlineView parts={block.children} sources={sources} />
        </p>
      );
    case "actions":
      return (
        <div className="flex flex-wrap gap-2 pt-1">
          {block.links.map(link => (
            <LinkTo
              key={`${link.href}-${link.label}`}
              href={link.href}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-sm font-semibold text-brand-700 shadow-sm ring-1 ring-brand-200 hover:bg-brand-50"
            >
              {link.label}
              {link.href.startsWith("/") ? <ArrowUpRight className="size-4" aria-hidden /> : <ExternalLink className="size-3.5" aria-hidden />}
            </LinkTo>
          ))}
        </div>
      );
    case "list": {
      const items = block.items.map((item, index) => (
        <li key={index} className="pl-1">
          {item.children.map((child, at) =>
            child.type === "paragraph" ? (
              <span key={at} className="break-words">
                <InlineView parts={child.children} sources={sources} />
              </span>
            ) : (
              <BlockView key={at} block={child} sources={sources} />
            ),
          )}
        </li>
      ));
      return block.ordered ? (
        <ol start={block.start} className="list-decimal space-y-1 pl-5 marker:font-semibold marker:text-violet-700">
          {items}
        </ol>
      ) : (
        <ul className="list-disc space-y-1 pl-5 marker:text-violet-500">{items}</ul>
      );
    }
    case "table":
      return (
        <div className="overflow-x-auto rounded-xl bg-white ring-1 ring-violet-100">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="bg-violet-100/60 text-xs font-semibold text-ink">
              <tr>
                {block.head.map((cell, index) => (
                  <th key={index} scope="col" className="px-3 py-2" style={{ textAlign: block.align[index] ?? "left" }}>
                    <InlineView parts={cell} sources={sources} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, at) => (
                <tr key={at} className="border-t border-violet-50 align-top">
                  {row.map((cell, index) => (
                    <td key={index} className="px-3 py-2" style={{ textAlign: block.align[index] ?? "left" }}>
                      <InlineView parts={cell} sources={sources} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "quote":
      return (
        <blockquote className="space-y-2 border-l-4 border-violet-300 pl-3 text-muted">
          {block.children.map((child, index) => (
            <BlockView key={index} block={child} sources={sources} />
          ))}
        </blockquote>
      );
    case "code":
      return <pre className="overflow-x-auto rounded-xl bg-slate-900 px-3 py-2 font-mono text-[12px] leading-relaxed text-white">{block.text}</pre>;
    case "rule":
      return <hr className="border-violet-200" />;
  }
}

/** One of Helen's answers, drawn from her Markdown, with her citations linked to what she read. */
export function HelenAnswer({ text, sources = [] }: { text: string; sources?: AnswerSource[] }) {
  const bySource = new Map(sources.map(source => [source.n, source]));
  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-ink">
      {parseMarkdown(text).map((block, index) => (
        <BlockView key={index} block={block} sources={bySource} />
      ))}
    </div>
  );
}
