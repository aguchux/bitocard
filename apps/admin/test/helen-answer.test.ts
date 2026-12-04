// Helen's Markdown, parsed into blocks: tables, nested lists, a line of action links, citations, and only safe links.
import { describe, expect, test } from "vitest";
import { parseInline, parseMarkdown, safeHref } from "@/components/helen-answer";

describe("Helen's answers", () => {
  test("a record as a table, then actions", () => {
    const blocks = parseMarkdown("The latest order is complete [1].\n\n| Field | Value |\n| --- | ---: |\n| **Order** | /orders/2d2c [1] |\n| Paid | NGN 9,463.46 |\n\n[Open the order](/orders/2d2c) · [Open the reseller](/resellers/r1)");
    expect(blocks.map(block => block.type)).toEqual(["paragraph", "table", "actions"]);
    const table = blocks[1] as Extract<(typeof blocks)[number], { type: "table" }>;
    expect(table.align).toEqual(["left", "right"]);
    expect(table.rows).toHaveLength(2);
    expect(table.rows[0][1]).toEqual([{ type: "link", href: "/orders/2d2c", children: ["/orders/2d2c"] }, " ", { type: "cite", ns: [1] }]);
    expect(blocks[2]).toEqual({ type: "actions", links: [{ href: "/orders/2d2c", label: "Open the order" }, { href: "/resellers/r1", label: "Open the reseller" }] });
  });

  test("nested and numbered lists, headings, code and quotes", () => {
    const blocks = parseMarkdown("### Steps\n1. Check the bank\n   - match the reference\n2. Credit it\n\n```\nBD-000123\n```\n\n> Finance only");
    expect(blocks.map(block => block.type)).toEqual(["heading", "list", "code", "quote"]);
    const list = blocks[1] as Extract<(typeof blocks)[number], { type: "list" }>;
    expect([list.ordered, list.items.length, list.items[0].children[1]?.type]).toEqual([true, 2, "list"]);
  });

  test("ids with underscores stay words; only admin paths and https links are links", () => {
    expect(parseInline("gift_cards:AR:steam:usd")).toEqual(["gift_cards:AR:steam:usd"]);
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("//evil.test")).toBeNull();
    expect(safeHref("http://plain.test")).toBeNull();
    expect(safeHref("/orders/1")).toBe("/orders/1");
    expect(parseInline("[x](data:text/html,hi)")).toEqual(["x"]);
  });
});
