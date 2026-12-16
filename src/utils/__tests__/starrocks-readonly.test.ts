import { describe, it, expect } from "vitest";
import { assertStarRocksReadOnly } from "../starrocks-readonly.js";

const DIFFERS = "may read this SQL differently";
const NOT_A_READ = "is not a read on StarRocks";

describe("assertStarRocksReadOnly", () => {
  it.each([
    "SELECT 1",
    "SELECT 1; SELECT COUNT(*) FROM t;",
    "SELECT a.id, b.`odd;name` FROM t a JOIN u b ON a.id = b.id WHERE a.v <> 'x;y' LIMIT 5",
    "WITH x AS (SELECT * FROM t) SELECT * FROM x",
    "SHOW TABLES",
    "DESC t",
    "DESCRIBE db.t",
    "EXPLAIN SELECT * FROM t",
    "EXPLAIN INSERT INTO t VALUES (1)",
    "EXPLAIN ANALYZE SELECT * FROM t",
    "DESC ANALYZE WITH x AS (SELECT 1) SELECT * FROM x",
    "SELECT 1 -- note\r\n, 2 /* more */",
    'SELECT `a` FROM `db`.`t` WHERE `a` IN (1, 2) AND ("x" = `b`)',
    "SELECT ai_score, to_files, http_requests FROM t",
    "SELECT 'it\\'s', 'it''s', \"#\", '/*! -- */'",
    "SELECT 城市, arr[1], m->'$.k', a || b, {'k': 1} FROM 表 WHERE NOT a <=> b",
    "SELECT files, invalidated FROM t",
    "SELECT @@version, @x, ?",
    "SELECT `a\\` FROM t",
    "SELECT t1.col2name, 1e5, 0x1F, 1.5 FROM db1.t1 WHERE md5(a) = 'b'",
  ])("allows %j", (sql) => {
    expect(() => assertStarRocksReadOnly(sql)).not.toThrow();
  });

  // One SELECT by MySQL's rules; several statements by StarRocks'.
  it.each([
    "SELECT 1 # x; COMMIT; DROP TABLE t; SELECT 1",
    "SELECT 1 -- x\r; COMMIT; DROP TABLE t; SELECT 1",
    "SELECT 1 --1 '\n; COMMIT; DROP TABLE t; SELECT 1 -- '",
    "SELECT 1 /*!99999 ' */ ; COMMIT; DROP TABLE t; -- '",
    // Characters StarRocks' lexer skips, and blocks that are never closed.
    "SELECT 1 \\ ",
    "SELECT 1 \f",
    "SELECT 1  ",
    "SELECT 1 😀",
    "SELECT 1 $$ x $$",
    "SELECT 1 '",
    "SELECT 1 `a",
    "SELECT 1 /* x",
    // Hints run: this one reads a file on the server.
    "SELECT /*+ SET_USER_VARIABLE(@x = (SELECT 1 FROM FILES('path' = 'file:///etc/passwd'))) */ @x",
    "SELECT /*+ SET_VAR(query_timeout = 5) */ 1",
    // A row limit appended after this would land inside StarRocks' comment.
    "SELECT * FROM t --1",
    "",
    " ; ",
  ])("refuses %j, which the two dialects may read differently", (sql) => {
    expect(() => assertStarRocksReadOnly(sql)).toThrow(DIFFERS);
  });

  it.each([
    "DROP TABLE t",
    "SELECT 1; COMMIT; DROP TABLE t",
    "DESC ANALYZE INSERT OVERWRITE t SELECT 1",
    "describe /**/ analyze\ninsert into t values (1)",
    "EXPLAIN ANALYZE DELETE FROM t",
    "DESC ANALYZE SELECT 1 INTO OUTFILE 's3://b/k'",
    "SELECT 1 INTO OUTFILE 's3://b/k'",
    // A number running straight into a keyword.
    "SELECT 1.0INTO OUTFILE 's3://b/k'",
    "SELECT 1.5e3INTO OUTFILE 's3://b/k'",
    "WITH x AS (SELECT 1) SELECT .5into outfile 's3://b/k'",
    "EXPLAIN ANALYZE SELECT 1.0INTO OUTFILE 's3://b/k'",
    "SELECT 1.0FROM x JOIN files('path' = 's3://b/k')",
    "WITH x AS (SELECT 1.0) DELETE FROM t",
    // Dotless i and long s: StarRocks upper-cases them into INTO and FILES.
    "SELECT 1 ınto outfile 's3://b/k'",
    "SELECT * FROM fileſ('path' = 's3://b/k')",
    "DESC FILES ('path' = 's3://b/k')",
    "SELECT `invalidate_global_dict`('t', 'c')",
    "SELECT INVALIDATE_MINMAX('t', 'c')",
    "SELECT http_request('http://internal/')",
    "SELECT HTTP_REQUEST /* x */ ('http://internal/')",
    "SELECT `http_request`('http://internal/')",
    "SELECT `http_request` /* x */\n('http://internal/')",
    "SELECT 1.0, try_to_file('s3://b/k'), to_file('s3://b/k')",
    "SELECT get_presigned_url('s3://b/k')",
    "SELECT ai_complete('p', a) FROM t",
    "SELECT \"http_request\"('http://internal/')",
    // sql_dialect = trino: a backslash does not escape the quote.
    "SELECT '\\'; DROP TABLE t -- '",
  ])("refuses %j, which is not a read", (sql) => {
    expect(() => assertStarRocksReadOnly(sql)).toThrow(NOT_A_READ);
  });

  // The code the host returns to the client, as the first-layer classifier does.
  it("refuses with a READONLY_VIOLATION code", () => {
    expect(() => assertStarRocksReadOnly("DROP TABLE t")).toThrow(
      expect.objectContaining({ code: "READONLY_VIOLATION" })
    );
    expect(() => assertStarRocksReadOnly("SELECT 1 #x; DROP TABLE t")).toThrow(
      expect.objectContaining({ code: "READONLY_VIOLATION" })
    );
  });
});
