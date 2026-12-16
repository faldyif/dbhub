/**
 * Read-only check for StarRocks, which is reached through the MySQL connector
 * but does not read SQL the way MySQL does.
 *
 * The shared classifier uses MySQL's lexical rules. StarRocks differs: `--`
 * always starts a comment and ends at a carriage return too, `/*!` is an
 * ordinary comment, `/*+` is a hint that can run a subquery, and a character its
 * lexer does not know (`#`, an unclosed quote) is skipped. Where the two
 * disagree, SQL that the classifier sees as one SELECT can hold further statements for StarRocks, including a COMMIT that
 * ends the rolled-back transaction. So SQL that the two would read differently
 * is refused, rather than interpreted.
 *
 * Rules follow StarRocksLex.g4 (StarRocks 3.4 to 4.2).
 *
 * Like assertNoReadOnlyEscapes for SQL Server, this runs in the connector, because
 * only the connector has the exact text that it sends.
 */

import { isReadOnlySQL } from "./allowed-keywords.js";
import { ToolError } from "./tool-error.js";
import { splitSQLStatements, stripCommentsAndStrings } from "./sql-parser.js";

/** ASCII that can appear outside quotes and comments in a StarRocks token. */
const PLAIN_ASCII = /[\w$ \t\r\n=!<>+\-*/%&|^~:,.()[\]{}@?]/;

/** Stands for a quoted name in the text of a statement; a name can be a function's. */
const QUOTED_NAME = "``";

/**
 * Split `sql` as StarRocks does, with each comment and string replaced by a
 * space. Returns null for anything its lexer has no token for, and for optimizer
 * hints: `SET_USER_VARIABLE` evaluates any expression, subqueries included.
 * `backslashEscapes` is false for its Trino parser (`sql_dialect = trino`).
 */
function readStatements(sql: string, backslashEscapes: boolean): string[] | null {
  const statements: string[] = [];
  let current = "";
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === ";") {
      statements.push(current);
      current = "";
      i++;
    } else if (ch === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n" && sql[i] !== "\r") {
        i++;
      }
      current += " ";
    } else if (ch === "/" && sql[i + 1] === "*") {
      const close = sql.indexOf("*/", i + 2);
      if (close === -1 || sql[i + 2] === "+") {
        return null;
      }
      i = close + 2;
      current += " ";
    } else if (ch === "'" || ch === '"' || ch === "`") {
      const end = quoteEnd(sql, i, backslashEscapes && ch !== "`");
      if (end === -1) {
        return null;
      }
      i = end;
      // "..." is a string, but a name for the Trino parser.
      current += ch === "'" ? " " : ` ${QUOTED_NAME} `;
    } else if (isPlain(ch) && !(ch === "$" && sql[i + 1] === "$")) {
      current += ch;
      i++;
    } else {
      return null;
    }
  }
  statements.push(current);
  return statements.map(normalize).filter((statement) => statement.length > 0);
}

/** Position after the quoted block that opens at `start`, or -1 if it is not closed. */
function quoteEnd(sql: string, start: number, backslashEscapes: boolean): number {
  const quote = sql[start];
  let i = start + 1;
  while (i < sql.length) {
    if (backslashEscapes && sql[i] === "\\") {
      i += 2;
    } else if (sql[i] !== quote) {
      i++;
    } else if (sql[i + 1] === quote) {
      i += 2;
    } else {
      return i + 1;
    }
  }
  return -1;
}

/** Identifiers may hold U+0080-U+FFFF, but not Unicode whitespace or surrogates. */
function isPlain(ch: string): boolean {
  return ch.charCodeAt(0) < 0x80
    ? PLAIN_ASCII.test(ch)
    : !/[\s\u0080-\u00a0\ud800-\udfff]/.test(ch);
}

/**
 * StarRocks matches keywords on the upper-cased character, so `ınto` (dotless
 * i) is INTO. Upper-casing first makes such a spelling visible here as well.
 */
function normalize(text: string): string {
  return text.toUpperCase().toLowerCase().replace(/\s+/g, " ").trim();
}

/** EXPLAIN, DESC and DESCRIBE all take ANALYZE, which runs the statement. */
const explainAnalyze = /^(?:explain|desc|describe) analyze\b/;

/**
 * What a SELECT can use to reach storage, URLs or AI providers outside the
 * server, and functions that drop cached optimizer state. No rollback undoes
 * these. The list is best effort: StarRocks can add functions.
 */
const outsideReach =
  /\boutfile\b|\b(?:files|(?:try_)?to_file|get_presigned_\w+|http_request|ai_\w+|invalidate_\w+) ?\(/;

/** A call by quoted name, which the pattern above cannot see. */
const quotedCall = /`` ?\(/;

function isRead(text: string): boolean {
  // StarRocks ends a number at the first letter, so keep the two apart.
  const statement = text.replace(/(\d)(?=[a-z_])/g, "$1 ");
  if (outsideReach.test(statement) || quotedCall.test(statement)) {
    return false;
  }
  const target = statement.replace(explainAnalyze, "").trim();
  if (target !== statement && !/^(?:select|with)\b/.test(target)) {
    return false;
  }
  return isReadOnlySQL(target, "mysql");
}

/**
 * Throws unless every statement StarRocks would run from `sql` is a read.
 * `sql` must be the exact text to be sent, parameters included.
 */
export function assertStarRocksReadOnly(sql: string): void {
  const statements = readStatements(sql, true);
  const asMySQL = splitSQLStatements(sql, "mysql")
    .map((statement) => normalize(stripCommentsAndStrings(statement, "mysql")))
    .filter((statement) => statement.length > 0);
  const unquoted = statements?.map((statement) => normalize(statement.replace(/``/g, " ")));
  if (
    !statements ||
    !unquoted?.some(Boolean) ||
    unquoted.filter(Boolean).join(";") !== asMySQL.join(";")
  ) {
    throw new ToolError(
      "Read-only mode: StarRocks may read this SQL differently from how it was checked, " +
        "so it was not run. Start comments with `-- ` (not `#` or `/*!`), leave out optimizer hints (`/*+`), close " +
        "every quote, and quote identifiers that contain special characters.",
      "READONLY_VIOLATION"
    );
  }

  // The Trino parser is in effect only if the server is set to it. When this
  // reading fails, so does that parser, and StarRocks falls back to its own.
  const asTrino = readStatements(sql, false) ?? [];
  if (![...statements, ...asTrino].every(isRead)) {
    throw new ToolError(
      "Read-only mode: this SQL is not a read on StarRocks, so it was not run.",
      "READONLY_VIOLATION"
    );
  }
}
