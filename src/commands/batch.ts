import { readFile } from "node:fs/promises";
import { defineCommand } from "citty";
import { type AuditInput, auditMany, rankOutcomes } from "../core/run.js";
import {
  auditArgs,
  exitCodeFor,
  fail,
  invalid,
  parsePlatform,
  parsePositive,
  parseRunArgs,
  printOutcomes,
} from "./shared.js";

/** Split one CSV line, honouring double quotes. */
export function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      cells.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

const CREATOR_COLUMNS = ["creator", "handle", "url", "channel", "username", "profile"];

/**
 * Read creators from a TXT (one per line) or CSV file. A CSV with a header may name the columns
 * creator|handle|url, platform and quote|quote_usd|price. `#` starts a comment line.
 */
export function parseCreatorList(text: string): AuditInput[] {
  const lines = text
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"));
  if (lines.length === 0) return [];
  const first = splitCsvLine(lines[0] as string).map((c) => c.toLowerCase());
  const creatorCol = first.findIndex((c) => CREATOR_COLUMNS.includes(c));
  if (creatorCol === -1) {
    return lines.map((line) => ({ input: splitCsvLine(line)[0] ?? line })).filter((i) => i.input);
  }
  const platformCol = first.indexOf("platform");
  const quoteCol = first.findIndex((c) => c === "quote" || c === "quote_usd" || c === "price");
  const out: AuditInput[] = [];
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line);
    const input = cells[creatorCol];
    if (!input) continue;
    const item: AuditInput = { input };
    const platform = platformCol >= 0 ? cells[platformCol] : undefined;
    if (platform) item.platform = parsePlatform(platform);
    const quote = quoteCol >= 0 ? cells[quoteCol] : undefined;
    if (quote) item.quoteUsd = parsePositive(quote, `quote for ${input}`);
    out.push(item);
  }
  return out;
}

export const batchCommand = defineCommand({
  meta: {
    name: "batch",
    description: "Audit a CSV or TXT list of creators and print a ranked shortlist",
  },
  args: {
    file: {
      type: "positional",
      description:
        "CSV (creator,platform,quote) or TXT file with one creator per line; - for stdin",
      required: true,
    },
    ...auditArgs,
  },
  async run({ args }) {
    try {
      const file = typeof args.file === "string" ? args.file : "";
      const text = file === "-" ? await readStdin() : await readFile(file, "utf8");
      const items = parseCreatorList(text);
      if (items.length === 0) throw invalid(`No creators found in ${file}.`);
      if (items.length > 500) throw invalid("batch takes at most 500 creators per run.");
      const parsed = parseRunArgs(args);
      const outcomes = rankOutcomes(await auditMany(items, parsed.options));
      printOutcomes(outcomes, parsed);
      process.exitCode = exitCodeFor(outcomes);
    } catch (error) {
      fail(error);
    }
  },
});

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}
