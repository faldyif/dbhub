/**
 * Helpers for detecting MySQL-protocol server flavors that need behavior tweaks.
 */

/**
 * TiDB reports a MySQL-compatible version string that embeds its own version,
 * e.g. `8.0.11-TiDB-v7.5.0`. It matters because TiDB treats the `READ ONLY`
 * transaction modifier as a noop function and rejects it unless
 * `tidb_enable_noop_functions` is enabled, so the engine-level read-only
 * backstop has to take a different form there.
 */
export function isTiDBVersion(version: unknown): boolean {
  return typeof version === "string" && /tidb/i.test(version);
}

/**
 * Apache Doris speaks the MySQL protocol and reports a stock-looking version
 * (`5.7.99`), so `VERSION()` cannot identify it. `@@version_comment` can, e.g.
 * `Doris version doris-4.0.8-rc01-1234abcd`. It matters because Doris rejects
 * `START TRANSACTION READ ONLY` and does not run queries inside an explicit
 * transaction at all, so no transaction-based read-only backstop applies there.
 */
export function isDorisVersionComment(versionComment: unknown): boolean {
  return typeof versionComment === "string" && /^\s*doris\b/i.test(versionComment);
}

/**
 * Whether `@@version_comment` is only a version number, with no product name.
 * StarRocks reports it that way from 3.1 (`3.5.21-85fccf8`), so this says when
 * it is worth asking for `current_version()`. It does not identify StarRocks.
 */
export function isBareVersionComment(versionComment: unknown): versionComment is string {
  return typeof versionComment === "string" && /^\d+\.\d+\.\d+/.test(versionComment);
}

/**
 * StarRocks speaks the MySQL protocol and reports a stock-looking `VERSION()`
 * (`8.0.33`). Before 3.1 its `@@version_comment` names it (`StarRocks version
 * 3.0.9`). From 3.1 the comment is a bare version number, and what sets
 * StarRocks apart is the function `current_version()`, which returns another;
 * MySQL, MariaDB and TiDB have no such function. The two are the versions of a
 * frontend and a backend node, so they differ during a rolling upgrade.
 */
export function isStarRocks(versionComment: unknown, currentVersion?: unknown): boolean {
  if (typeof versionComment === "string" && /^starrocks version\b/i.test(versionComment)) {
    return true;
  }
  return isBareVersionComment(versionComment) && isBareVersionComment(currentVersion);
}
