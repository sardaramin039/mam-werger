import { describe, it, expect } from "vitest";
import { isSafeRelativePath, collectAllowedFiles } from "../server/routes/sourceFilesRoutes";
import { buildCodebasePdfHtml } from "../lib/exportCodePdf";

describe("sourceFilesRoutes safety & PDF export", () => {
  it("allows safe app source files and blocks secrets, traversal, and build dirs", () => {
    expect(isSafeRelativePath("App.tsx")).toBe(true);
    expect(isSafeRelativePath("server/routes/healthRoutes.ts")).toBe(true);
    expect(isSafeRelativePath(".env.example")).toBe(true);
    expect(isSafeRelativePath("firestore.rules")).toBe(true);
    expect(isSafeRelativePath("package.json")).toBe(true);

    // Block path traversal & absolute paths
    expect(isSafeRelativePath("../etc/passwd")).toBe(false);
    expect(isSafeRelativePath("server/../../.env")).toBe(false);
    expect(isSafeRelativePath("/etc/passwd")).toBe(false);
    expect(isSafeRelativePath("server\\routes\\healthRoutes.ts")).toBe(false);
    expect(isSafeRelativePath("server/routes\0.ts")).toBe(false);

    // Block secret files, lockfiles, and excluded directories
    expect(isSafeRelativePath(".env")).toBe(false);
    expect(isSafeRelativePath(".env.local")).toBe(false);
    expect(isSafeRelativePath(".env.production")).toBe(false);
    expect(isSafeRelativePath("server/service-account.json")).toBe(false);
    expect(isSafeRelativePath("server/private.key")).toBe(false);
    expect(isSafeRelativePath("server/cert.pem")).toBe(false);
    expect(isSafeRelativePath("server/credentials.json")).toBe(false);
    expect(isSafeRelativePath("package-lock.json")).toBe(false);
    expect(isSafeRelativePath("bun.lock")).toBe(false);
    expect(isSafeRelativePath("node_modules/express/index.js")).toBe(false);
    expect(isSafeRelativePath("dist/assets/index.js")).toBe(false);
    expect(isSafeRelativePath("public/pdfjs/pdf.mjs")).toBe(false);
  });

  it("collects workspace source files without secrets or lockfiles", () => {
    const files = collectAllowedFiles();
    expect(files.length).toBeGreaterThan(20);
    const paths = files.map((f) => f.path);
    expect(paths).toContain("App.tsx");
    expect(paths).toContain("server.ts");
    expect(paths.some((p) => /^\.env(?!\.example$)/.test(p))).toBe(false);
    expect(paths.some((p) => p.includes("node_modules/"))).toBe(false);
    expect(paths.some((p) => p.endsWith("package-lock.json") || p.endsWith("bun.lock"))).toBe(false);
  });

  it("escapes HTML in paths, titles, and code when building codebase PDF HTML", () => {
    const html = buildCodebasePdfHtml({
      title: 'Test <script>alert(1)</script>',
      files: [
        {
          path: 'views/<img src=x onerror=alert(1)>.tsx',
          folder: 'views',
          sizeBytes: 42,
          lineCount: 2,
          content: 'const x = "<script>evil()</script>";\nexport default x;',
        },
      ],
    });

    expect(html).not.toContain("<script>evil()</script>");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
    expect(html).toContain("&lt;script&gt;evil()&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;.tsx");
  });
});
