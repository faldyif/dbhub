import { describe, it, expect } from "vitest";
import {
  detectReadOnlyBackstop,
  detectStarRocksBackstop,
  noBackstopWarning,
  readOnlyFlagQuery,
  readOnlyClose,
  READ_ONLY_OPEN,
  STARROCKS_TRIAL_READS,
  TIDB_CLOSE,
  TIDB_OPEN,
} from "../readonly-transaction.js";

describe("detectReadOnlyBackstop", () => {
  it.each([
    ["8.0.36", "transaction_read_only"],
    ["8.4.0", "transaction_read_only"],
    ["5.7.44-log", "transaction_read_only"],
    ["5.7.20", "transaction_read_only"],
    // transaction_read_only arrived in 5.7.20; older servers only have tx_read_only.
    ["5.7.19-log", "tx_read_only"],
    ["5.6.51", "tx_read_only"],
    // MariaDB kept tx_read_only (11.1 only added the new name as an alias).
    ["10.11.8-MariaDB-ubu2204", "tx_read_only"],
    ["11.4.2-MariaDB-ubu2404", "tx_read_only"],
  ])("picks the session variable for %s", (version, variable) => {
    expect(detectReadOnlyBackstop(version)).toEqual({ kind: "session", variable });
  });

  it("falls back to a rolled-back plain transaction on TiDB", () => {
    expect(detectReadOnlyBackstop("8.0.11-TiDB-v7.5.0")).toEqual({ kind: "rollback" });
  });

  it("drops the backstop only on a positive Apache Doris match", () => {
    // Doris reports a stock-looking VERSION(); @@version_comment identifies it.
    expect(detectReadOnlyBackstop("5.7.99", "Doris version doris-4.0.8-rc01")).toEqual({
      kind: "none",
    });
  });

  it.each([undefined, null, "", "MySQL Community Server - GPL", 42])(
    "keeps the transactional backstop when @@version_comment is %j",
    (comment) => {
      expect(detectReadOnlyBackstop("5.7.99", comment)).toEqual({
        kind: "session",
        variable: "transaction_read_only",
      });
    }
  );

  it("assumes a current MySQL when the version is unreadable", () => {
    expect(detectReadOnlyBackstop(undefined)).toEqual({
      kind: "session",
      variable: "transaction_read_only",
    });
  });
});

describe("detectStarRocksBackstop", () => {
  // The OK packet's info on a server that opens a transaction (3.5.21).
  const OPENED = [{ info: "R{'label':'9454c050', 'status':'PREPARE', 'txnId':'6'}" }, undefined];
  const REFUSED = new Error("Explicit transaction only support insert statement.");
  const server = (opened: unknown, rejects?: string, error = REFUSED) => {
    const sent: string[] = [];
    return {
      sent,
      query: async (sql: string) => {
        sent.push(sql);
        if (sql === rejects) throw error;
        return sql === TIDB_OPEN ? opened : [[], []];
      },
    };
  };

  it("uses the rollback form when a transaction opens and accepts reads", async () => {
    const conn = server(OPENED);
    expect(await detectStarRocksBackstop(conn)).toEqual({ kind: "rollback" });
    expect(conn.sent).toEqual([TIDB_OPEN, "SELECT 1", "SHOW VARIABLES LIKE 'version'", TIDB_CLOSE]);
  });

  it.each([[{ info: "" }], [{}], [undefined]])(
    "has no backstop when START TRANSACTION is accepted but opens nothing (%j)",
    async (header) => {
      expect(await detectStarRocksBackstop(server([header, undefined]))).toEqual({ kind: "none" });
    }
  );

  it.each([TIDB_OPEN, ...STARROCKS_TRIAL_READS])("has no backstop when %s fails", async (sql) => {
    const conn = server(OPENED, sql);
    expect(await detectStarRocksBackstop(conn)).toEqual({ kind: "none" });
    expect(conn.sent[conn.sent.length - 1]).toBe(TIDB_CLOSE);
  });

  it("gives no answer for an error that StarRocks is not known to give", async () => {
    const odd = new Error("Access denied; you need the SELECT privilege");
    const conn = server(OPENED, "SELECT 1", odd);
    expect(await detectStarRocksBackstop(conn)).toBeUndefined();
    expect(conn.sent[conn.sent.length - 1]).toBe(TIDB_CLOSE);
  });

  it("does not read a lost connection as a missing backstop", async () => {
    const lost = Object.assign(new Error("Connection lost"), { fatal: true });
    await expect(detectStarRocksBackstop(server(OPENED, "SELECT 1", lost))).rejects.toBe(lost);
  });

  it("keeps its answer when the closing ROLLBACK fails", async () => {
    expect(await detectStarRocksBackstop(server(OPENED, TIDB_CLOSE))).toEqual({ kind: "rollback" });
  });
});

describe("noBackstopWarning", () => {
  it("names the MySQL source, the only connector that detects Doris", () => {
    expect(noBackstopWarning("analytics")).toContain(
      'MySQL source "analytics": Apache Doris detected'
    );
  });

  it("names StarRocks and asks for a least-privilege account", () => {
    const warning = noBackstopWarning("analytics", "StarRocks");
    expect(warning).toContain('MySQL source "analytics": StarRocks detected');
    expect(warning).toContain("enforced by SQL validation alone");
    expect(warning).toContain("least-privilege");
    expect(warning).not.toContain("Doris");
  });
});

describe("read-only guard statements", () => {
  it("reads the flag, raises it with the transaction, and restores it as a literal", () => {
    expect(readOnlyFlagQuery("tx_read_only")).toBe("SELECT @@session.tx_read_only AS ro");
    expect(READ_ONLY_OPEN).toBe("SET SESSION TRANSACTION READ ONLY; START TRANSACTION READ ONLY");
    // The restore carries the value DBHub read, not a server-side variable the
    // executed SQL could have overwritten.
    expect(readOnlyClose("tx_read_only", "ROLLBACK", 1)).toBe(
      "ROLLBACK; SET SESSION tx_read_only = 1"
    );
    expect(readOnlyClose("transaction_read_only", "COMMIT", 0)).toBe(
      "COMMIT; SET SESSION transaction_read_only = 0"
    );
  });
});
