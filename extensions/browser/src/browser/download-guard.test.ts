import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  checkDownloadBytes,
  expectedKindsForName,
  isPartialDownloadName,
  sniffKind,
  verifyDownloadedFile,
} from "./download-guard.js";

const htmlPage = Buffer.from(
  "<!DOCTYPE html><html><head><title>Sign in</title></head><body>Please sign in</body></html>",
);
const jsonError = Buffer.from('{"error":"rate limited","status":429}');
const pdfBytes = Buffer.from("%PDF-1.7\n%\u00e2\u00e3\u00cf\u00d3\n1 0 obj\n", "latin1");
const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const mp4Bytes = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);

async function writeTempFile(name: string, body: Buffer): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "download-guard-"));
  onTestFinished(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  const filePath = path.join(dir, name);
  await fs.writeFile(filePath, body);
  return filePath;
}

describe("sniffKind", () => {
  it("recognises the formats a download can legitimately be", () => {
    expect(sniffKind(pdfBytes)).toBe("pdf");
    expect(sniffKind(pngBytes)).toBe("png");
    expect(sniffKind(mp4Bytes)).toBe("mp4");
  });

  it("recognises the bodies that are not the file at all", () => {
    expect(sniffKind(htmlPage)).toBe("html");
    expect(sniffKind(jsonError)).toBe("json");
    expect(sniffKind(Buffer.from("Not Found"))).toBe("text");
    expect(sniffKind(Buffer.alloc(0))).toBe("empty");
  });
});

describe("checkDownloadBytes", () => {
  it("refuses an HTML sign-in page saved as a video", () => {
    const verdict = checkDownloadBytes(htmlPage, htmlPage.length, "clip.mp4");
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toBe("markup");
      expect(verdict.message).toContain("web page");
    }
  });

  it("refuses a JSON error body saved as a zip", () => {
    const verdict = checkDownloadBytes(jsonError, jsonError.length, "bundle.zip");
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toBe("json");
    }
  });

  it("refuses a zero-byte file", () => {
    const verdict = checkDownloadBytes(Buffer.alloc(0), 0, "report.pdf");
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toBe("empty");
    }
  });

  it("refuses a partial download by name", () => {
    const verdict = checkDownloadBytes(pdfBytes, pdfBytes.length, "report.pdf.crdownload");
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toBe("partial");
    }
  });

  it("refuses bytes that do not match the promised extension", () => {
    const verdict = checkDownloadBytes(pdfBytes, pdfBytes.length, "clip.mp4");
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toBe("mismatch");
    }
  });

  it("refuses plain text saved under a binary extension", () => {
    const text = Buffer.from("This file is no longer available");
    const verdict = checkDownloadBytes(text, text.length, "clip.zip");
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toBe("text");
    }
  });

  it("accepts a real PDF and a real PNG", () => {
    expect(checkDownloadBytes(pdfBytes, pdfBytes.length, "report.pdf").ok).toBe(true);
    expect(checkDownloadBytes(pngBytes, pngBytes.length, "shot.png").ok).toBe(true);
  });

  it("accepts unknown binary bytes under a known extension", () => {
    const opaque = Buffer.from([0x00, 0x01, 0x02, 0x03, 0xfe, 0xff, 0x00, 0x10]);
    expect(checkDownloadBytes(opaque, opaque.length, "clip.mp4").ok).toBe(true);
  });
});

describe("file name helpers", () => {
  it("knows the partial-download suffixes", () => {
    expect(isPartialDownloadName("x.mp4.crdownload")).toBe(true);
    expect(isPartialDownloadName("x.zip.part")).toBe(true);
    expect(isPartialDownloadName("x.mp4")).toBe(false);
  });

  it("maps the extensions it polices", () => {
    expect(expectedKindsForName("a.PDF")).toEqual(["pdf"]);
    expect(expectedKindsForName("a.mp4")).toEqual(["mp4"]);
    expect(expectedKindsForName("no-extension")).toBeUndefined();
  });
});

describe("verifyDownloadedFile", () => {
  it("reads the saved bytes and reports the verdict", async () => {
    const good = await writeTempFile("report.pdf", pdfBytes);
    expect((await verifyDownloadedFile(good, "report.pdf")).ok).toBe(true);

    const bad = await writeTempFile("clip.mp4", htmlPage);
    const verdict = await verifyDownloadedFile(bad, "clip.mp4");
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toBe("markup");
    }
  });
});
