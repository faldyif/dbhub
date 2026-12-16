import { describe, it, expect } from "vitest";
import {
  isBareVersionComment,
  isDorisVersionComment,
  isStarRocks,
  isTiDBVersion,
} from "../server-flavor.js";

describe("isTiDBVersion", () => {
  it("detects TiDB version strings", () => {
    expect(isTiDBVersion("8.0.11-TiDB-v7.5.0")).toBe(true);
    expect(isTiDBVersion("5.7.25-TiDB-v6.1.0-serverless")).toBe(true);
    expect(isTiDBVersion("8.0.11-tidb-v7.5.0")).toBe(true);
  });

  it("treats stock MySQL and MariaDB as supporting READ ONLY transactions", () => {
    expect(isTiDBVersion("8.0.36")).toBe(false);
    expect(isTiDBVersion("5.7.44-log")).toBe(false);
    expect(isTiDBVersion("11.4.2-MariaDB-ubu2404")).toBe(false);
  });

  it("is safe when the version is missing or not a string", () => {
    expect(isTiDBVersion(undefined)).toBe(false);
    expect(isTiDBVersion(null)).toBe(false);
    expect(isTiDBVersion(80036)).toBe(false);
  });
});

describe("isDorisVersionComment", () => {
  it("detects Apache Doris from @@version_comment", () => {
    expect(isDorisVersionComment("Doris version doris-4.0.8-rc01-1234abcd")).toBe(true);
    expect(isDorisVersionComment("Doris version 2.1.7")).toBe(true);
    expect(isDorisVersionComment("doris version doris-3.0.3")).toBe(true);
  });

  it("does not match other MySQL-protocol servers", () => {
    expect(isDorisVersionComment("MySQL Community Server - GPL")).toBe(false);
    expect(isDorisVersionComment("mariadb.org binary distribution")).toBe(false);
    expect(isDorisVersionComment("TiDB Server (Apache License 2.0) Community Edition")).toBe(false);
    // A mention is not a match: only a comment that leads with the product name.
    expect(isDorisVersionComment("Not Doris, a build named after it")).toBe(false);
    expect(isDorisVersionComment("Dorisoft Server")).toBe(false);
  });

  it("is safe when the comment is missing or not a string", () => {
    expect(isDorisVersionComment(undefined)).toBe(false);
    expect(isDorisVersionComment(null)).toBe(false);
    expect(isDorisVersionComment("")).toBe(false);
    expect(isDorisVersionComment(42)).toBe(false);
  });
});

describe("isStarRocks", () => {
  // Strings reported by the official images.
  it.each(["3.4.10-965be75", "3.5.21-85fccf8", "4.2.1-fa60c05"])(
    "detects %s when current_version() answers with a version too",
    (reported) => {
      expect(isBareVersionComment(reported)).toBe(true);
      expect(isStarRocks(reported, reported)).toBe(true);
    }
  );

  it("detects releases before 3.1, whose comment names the product", () => {
    expect(isStarRocks("StarRocks version 2.5.22")).toBe(true);
    expect(isStarRocks("StarRocks version 3.0.9")).toBe(true);
    expect(isStarRocks("Not StarRocks version 1")).toBe(false);
  });

  it("detects a cluster in a rolling upgrade, where the two versions differ", () => {
    expect(isStarRocks("3.5.21-85fccf8", "4.2.1-fa60c05")).toBe(true);
  });

  it("needs both values, version-shaped", () => {
    expect(isStarRocks("3.5.21-85fccf8", undefined)).toBe(false);
    expect(isStarRocks("3.5.21-85fccf8", "")).toBe(false);
    expect(isStarRocks("3.5.21-85fccf8", "custom")).toBe(false);
    expect(isStarRocks(undefined, undefined)).toBe(false);
    expect(isStarRocks("", "")).toBe(false);
    expect(isStarRocks(3.5, 3.5)).toBe(false);
    expect(isStarRocks("custom", "custom")).toBe(false);
  });

  it.each([
    "MySQL Community Server - GPL",
    "mariadb.org binary distribution",
    "TiDB Server (Apache License 2.0) Community Edition, MySQL 8.0 compatible",
    "Doris version doris-4.0.8-rc01-1234abcd",
    "",
    undefined,
    null,
    42,
  ])("neither matches nor asks for current_version() when the comment is %j", (comment) => {
    expect(isBareVersionComment(comment)).toBe(false);
    expect(isStarRocks(comment)).toBe(false);
  });
});
