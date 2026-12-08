import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signLocalLink, verifyLocalLink, type LocalLink } from "./file-links";
import { cleanFileName, contentDisposition, contentTypeFor, formatBytes, isDriveUrl, isFileEntity, nextVersion, previewKind, storageKeyFor } from "./files";

describe("file names", () => {
  it("keeps an ordinary name as it is", () => {
    expect(cleanFileName("Brand guide v2.pdf")).toBe("Brand guide v2.pdf");
    expect(cleanFileName("Größe – final.png")).toBe("Größe – final.png");
  });

  it("drops folders, so a name can never point outside its record", () => {
    expect(cleanFileName("../../etc/passwd")).toBe("passwd");
    expect(cleanFileName("C:\\Users\\omer\\logo.png")).toBe("logo.png");
    expect(cleanFileName("/var/www/.env")).toBe("env");
  });

  it("removes control characters, reserved characters, leading dots and trailing dots", () => {
    expect(cleanFileName("re\u0000po\nrt<1>.pdf")).toBe("report1.pdf");
    expect(cleanFileName("...hidden")).toBe("hidden");
    expect(cleanFileName("report.pdf. . ")).toBe("report.pdf");
    expect(cleanFileName('a:b|c?d*e".txt')).toBe("abcde.txt");
    expect(cleanFileName("  spaced    out  .txt")).toBe("spaced out .txt");
  });

  it("gives an empty name a placeholder", () => {
    for (const empty of ["", "   ", "...", "/", "\u0000"]) expect(cleanFileName(empty)).toBe("file");
  });

  it("shortens a long name but keeps the extension", () => {
    const name = cleanFileName(`${"a".repeat(300)}.pdf`);
    expect(name).toHaveLength(180);
    expect(name.endsWith(".pdf")).toBe(true);
  });
});

describe("file types", () => {
  it("takes the type from the extension, whatever its case", () => {
    expect(contentTypeFor("photo.JPG")).toBe("image/jpeg");
    expect(contentTypeFor("report.final.pdf")).toBe("application/pdf");
    expect(contentTypeFor("sheet.xlsx")).toContain("spreadsheetml");
  });

  it("treats unknown and missing extensions as a plain download", () => {
    expect(contentTypeFor("page.html")).toBe("application/octet-stream");
    expect(contentTypeFor("script.js")).toBe("application/octet-stream");
    expect(contentTypeFor("README")).toBe("application/octet-stream");
  });

  it("previews images and PDF only, never SVG or HTML", () => {
    expect(previewKind("image/png")).toBe("image");
    expect(previewKind("image/webp")).toBe("image");
    expect(previewKind("application/pdf")).toBe("pdf");
    expect(previewKind("image/svg+xml")).toBeNull();
    expect(previewKind("text/html")).toBeNull();
    expect(previewKind("application/octet-stream")).toBeNull();
  });

  it("knows which records can hold files", () => {
    for (const entity of ["task", "project", "client", "deal", "employee", "invoice"]) expect(isFileEntity(entity)).toBe(true);
    expect(isFileEntity("user")).toBe(false);
    expect(isFileEntity("")).toBe(false);
  });
});

describe("storage", () => {
  it("builds a key from the record, the file's id and a plain version of the name", () => {
    expect(storageKeyFor("task", "t-1", "f-9", "Brand guide v2.pdf")).toBe("task/t-1/f-9/Brand-guide-v2.pdf");
    expect(storageKeyFor("client", "c-1", "f-2", "Größe – final.png")).toBe("client/c-1/f-2/Gr-e-final.png");
    expect(storageKeyFor("deal", "d-1", "f-3", "###")).toBe("deal/d-1/f-3/file");
  });

  it("numbers versions from one", () => {
    expect(nextVersion([])).toBe(1);
    expect(nextVersion([1])).toBe(2);
    expect(nextVersion([1, 3, 2])).toBe(4);
  });

  it("shows sizes in readable units", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(15 * 1024 * 1024)).toBe("15 MB");
    expect(formatBytes(100 * 1024 * 1024)).toBe("100 MB");
    expect(formatBytes(3 * 1024 ** 3)).toBe("3 GB");
    expect(formatBytes(5000 * 1024 ** 3)).toBe("5000 GB");
  });

  it("accepts Google Drive and Docs addresses only", () => {
    expect(isDriveUrl("")).toBe(true);
    expect(isDriveUrl("https://drive.google.com/drive/folders/1AbC_dEf-123")).toBe(true);
    expect(isDriveUrl("https://docs.google.com/document/d/abc/edit")).toBe(true);
    for (const bad of ["http://drive.google.com/x", "https://drive.google.com.evil.test/x", "https://evil.test/drive.google.com/", "javascript:alert(1)", "https://drive.google.com/x y", 'https://drive.google.com/"><script>']) {
      expect(isDriveUrl(bad)).toBe(false);
    }
  });

  it("writes a download header that survives accents and quotes", () => {
    expect(contentDisposition("report.pdf", false)).toBe(`attachment; filename="report.pdf"; filename*=UTF-8''report.pdf`);
    expect(contentDisposition("Größe.png", true)).toBe(`inline; filename="Gr_e.png"; filename*=UTF-8''Gr%C3%B6%C3%9Fe.png`);
    expect(contentDisposition('a"b\\c.txt', false)).toBe(`attachment; filename="abc.txt"; filename*=UTF-8''a%22b%5Cc.txt`);
  });
});

describe("signed links for the local store", () => {
  beforeEach(() => {
    vi.stubEnv("APP_SECRET", "unit-test-secret-0123456789abcdef0123456789");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const link: LocalLink = { key: "task/t-1/f-9/Brand-guide-v2.pdf", expires: 1_800_000_300, name: "Brand guide v2.pdf", type: "application/pdf", inline: true };
  const now = 1_800_000_000;

  it("opens with the signature it was given, until it expires", () => {
    const params = new URLSearchParams(signLocalLink(link));
    expect(verifyLocalLink(params, now)).toEqual(link);
    expect(verifyLocalLink(params, link.expires)).toEqual(link);
    expect(verifyLocalLink(params, link.expires + 1)).toBeNull();
  });

  it("refuses a link whose file, expiry, name, type or mode was changed", () => {
    const changes: [string, string][] = [
      ["key", "task/t-2/f-1/other.pdf"],
      ["exp", String(link.expires + 86_400)],
      ["name", "evil.html"],
      ["type", "text/html"],
      ["inline", "0"],
    ];
    for (const [field, value] of changes) {
      const params = new URLSearchParams(signLocalLink(link));
      params.set(field, value);
      expect(verifyLocalLink(params, now)).toBeNull();
    }
  });

  it("refuses a missing or wrong signature", () => {
    const params = new URLSearchParams(signLocalLink(link));
    params.set("sig", "AAAA");
    expect(verifyLocalLink(params, now)).toBeNull();
    params.delete("sig");
    expect(verifyLocalLink(params, now)).toBeNull();
  });

  it("refuses keys that try to leave the storage folder, even when signed", () => {
    for (const key of ["../secrets.txt", "task/../../etc/passwd", "/etc/passwd", ""]) {
      expect(verifyLocalLink(new URLSearchParams(signLocalLink({ ...link, key })), now)).toBeNull();
    }
  });

  it("refuses a link signed with another app secret", () => {
    const query = signLocalLink(link);
    vi.stubEnv("APP_SECRET", "a-completely-different-secret-9876543210zyxw");
    expect(verifyLocalLink(new URLSearchParams(query), now)).toBeNull();
  });
});
