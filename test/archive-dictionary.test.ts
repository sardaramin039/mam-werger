import { describe, it, expect } from "vitest";
import {
  ArchiveValidationError,
  analyzeAndParseOcrDictionaryText,
  isAllowedArchiveHost,
  normalizeSoraniCandidate,
  validateArchiveFileName,
  validateArchiveIdentifier,
} from "../server/archiveDictionary";

describe("Archive.org Kurdish Dictionary security & OCR quality gate", () => {
  it("validates Archive.org identifiers and rejects path traversal", () => {
    expect(validateArchiveIdentifier("20200115_20200115_1922")).toBe("20200115_20200115_1922");
    expect(validateArchiveIdentifier("pdf4kurd_farhang")).toBe("pdf4kurd_farhang");
    expect(() => validateArchiveIdentifier("../secret")).toThrow(ArchiveValidationError);
    expect(() => validateArchiveIdentifier("foo/bar")).toThrow(ArchiveValidationError);
    expect(() => validateArchiveIdentifier("http://evil.com")).toThrow(ArchiveValidationError);
    expect(() => validateArchiveIdentifier("")).toThrow(ArchiveValidationError);
  });

  it("validates file names and allows only Archive.org hosts", () => {
    expect(validateArchiveFileName("فەرهەنگی زەویناسی_djvu.txt")).toBe("فەرهەنگی زەویناسی_djvu.txt");
    expect(() => validateArchiveFileName("/etc/passwd")).toThrow(ArchiveValidationError);
    expect(() => validateArchiveFileName("a/../b.txt")).toThrow(ArchiveValidationError);
    expect(() => validateArchiveFileName("a\\b.txt")).toThrow(ArchiveValidationError);

    expect(isAllowedArchiveHost("archive.org")).toBe(true);
    expect(isAllowedArchiveHost("ia801502.us.archive.org")).toBe(true);
    expect(isAllowedArchiveHost("evil-archive.org")).toBe(false);
    expect(isAllowedArchiveHost("169.254.169.254")).toBe(false);
    expect(isAllowedArchiveHost("localhost")).toBe(false);
  });

  it("rejects font-encoding mojibake OCR samples from Archive.org PDFs", () => {
    const mojibakeSample = `
      Amyuni PDF Creator 5.5.1.8 rev 5815M ActiveX - Copyright (c) 2001-2017, AMYUNI Technologies Inc.
      l_>L> ^ri*j<U fcmi tjdjşdmI :jLw»wl hWM :j<M$£ij<M * * * PDF4Kurd
      aaJL : LjLy j j U ‘i>0*ih L^‘J^ i^ljU ^sjAJijUX j ol> ^lSjsi
      jj jL>U*u j oj<Lûjj«L jLuijj-S"i^jU ûj-ol jJ—û<l
    `;
    const result = analyzeAndParseOcrDictionaryText(mojibakeSample);
    expect(result.quality).toBe("UNUSABLE_MOJIBAKE");
    expect(result.entries).toHaveLength(0);
  });

  it("parses usable Kurdish/Arabic dictionary lines and normalizes Sorani characters", () => {
    const realSample = [
      "شبه قارة: نیوچه ده‌شته‌ک",
      "شجرة: دار، دره‌خت",
      "شخصية: كه‌سايه‌تي",
      "شحن: بار",
      "شحنة: بارگه",
      "شراء: كڕين",
    ].join("\n");

    const result = analyzeAndParseOcrDictionaryText(realSample);
    expect(result.quality).toBe("USABLE_OCR");
    expect(result.entries.length).toBeGreaterThanOrEqual(5);

    const person = result.entries.find((e) => e.source === "شخصية");
    expect(person).toBeDefined();
    expect(person?.target).toContain("ک");
    expect(person?.target).toContain("ی");
    expect(person?.normalized).toBe(true);
  });

  it("flags front-matter/preface chunks as LOW_QUALITY_OCR instead of failing or inventing", () => {
    const preface = `
      ناوی کتیب: فه‌رهه‌نگی سایکولوژی
      نووسینی: سابیر به‌کر بوکانی
      چاپی: یه‌که‌م 2004
      پێشه‌کی: لە گۆشەنیگای بیست ساڵەی ئاشنابوونم بە سایکۆلۆژی و لە ئەزموونی دە ساڵەی وانەوتنەوەم.
    `;
    const result = analyzeAndParseOcrDictionaryText(preface);
    expect(result.quality).toBe("LOW_QUALITY_OCR");
  });

  it("normalizes Arabic Kaf/Yeh and heh+ZWNJ cleanly in Sorani candidates", () => {
    const norm = normalizeSoraniCandidate("  كوردى ه‌  ");
    expect(norm.changed).toBe(true);
    expect(norm.value).toContain("ک");
    expect(norm.value).toContain("ی");
  });
});
