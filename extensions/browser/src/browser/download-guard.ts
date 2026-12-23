// Downloaded bytes are checked before they are trusted as a file.
//
// A download that "succeeds" with HTTP 200 can still be an HTML error page, a login wall, a JSON
// error body or a zero-byte stub. Saving that as video.mp4 and handing the path to the next tool is
// how a turn ends up "sending" a 4 KB web page as a video. Everything here is a pure function over
// the first bytes plus the file name, so it is cheap to call on every download.

import { open, rm, stat } from "node:fs/promises";

export type DownloadByteKind =
  | "empty"
  | "html"
  | "xml"
  | "json"
  | "text"
  | "mp4"
  | "mkv"
  | "avi"
  | "mp3"
  | "flac"
  | "ogg"
  | "png"
  | "jpeg"
  | "gif"
  | "webp"
  | "pdf"
  | "zip"
  | "binary";

export type DownloadRejectReason = "empty" | "partial" | "markup" | "json" | "text" | "mismatch";

export type DownloadGuardVerdict =
  | { ok: true; kind: DownloadByteKind; bytes: number }
  | {
      ok: false;
      reason: DownloadRejectReason;
      message: string;
      kind: DownloadByteKind;
      bytes: number;
    };

const HTML_HEAD = /^\s*(<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>])/i;
const XML_HEAD = /^\s*<\?xml[\s>]/i;
const PARTIAL_SUFFIXES = [".crdownload", ".part", ".partial", ".download", ".tmp"];

// Magic numbers that identify the formats this hub actually hands to other tools.
const MAGIC: { kind: DownloadByteKind; bytes: number[] }[] = [
  { kind: "pdf", bytes: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  { kind: "zip", bytes: [0x50, 0x4b, 0x03, 0x04] }, // PK..
  { kind: "png", bytes: [0x89, 0x50, 0x4e, 0x47] },
  { kind: "jpeg", bytes: [0xff, 0xd8, 0xff] },
  { kind: "gif", bytes: [0x47, 0x49, 0x46, 0x38] },
  { kind: "webp", bytes: [0x52, 0x49, 0x46, 0x46] }, // RIFF (webp and wav share it)
  { kind: "mp3", bytes: [0x49, 0x44, 0x33] }, // ID3
  { kind: "flac", bytes: [0x66, 0x4c, 0x61, 0x43] }, // fLaC
  { kind: "ogg", bytes: [0x4f, 0x67, 0x67, 0x53] }, // OggS
  { kind: "avi", bytes: [0x52, 0x49, 0x46, 0x46] },
];

const EXT_KINDS: Record<string, DownloadByteKind[]> = {
  ".mp4": ["mp4"],
  ".m4v": ["mp4"],
  ".mov": ["mp4"],
  ".mkv": ["mkv"],
  ".webm": ["mkv"],
  ".avi": ["avi"],
  ".mp3": ["mp3"],
  ".m4a": ["mp3", "mp4"],
  ".wav": ["webp"],
  ".ogg": ["ogg"],
  ".opus": ["ogg"],
  ".flac": ["flac"],
  ".png": ["png"],
  ".jpg": ["jpeg"],
  ".jpeg": ["jpeg"],
  ".gif": ["gif"],
  ".webp": ["webp"],
  ".pdf": ["pdf"],
  ".zip": ["zip"],
  ".apk": ["zip"],
  ".docx": ["zip"],
  ".xlsx": ["zip"],
  ".pptx": ["zip"],
};

/** Identify what a buffer starts with. Never throws; unknown bytes are "binary". */
export function sniffKind(buf: Buffer): DownloadByteKind {
  if (!buf || buf.length === 0) {
    return "empty";
  }
  const head = buf.subarray(0, 64);
  const text = head.toString("latin1");
  if (HTML_HEAD.test(text)) {
    return "html";
  }
  if (XML_HEAD.test(text)) {
    return "xml";
  }
  const jsonHead = buf.subarray(0, 256).toString("utf8").trim();
  if (jsonHead.startsWith("{") || jsonHead.startsWith("[")) {
    return "json";
  }
  // ISO base media (mp4/m4v/mov): "ftyp" at offset 4.
  if (head.length >= 12 && head.subarray(4, 8).toString("latin1") === "ftyp") {
    return "mp4";
  }
  // Matroska / WebM: EBML magic.
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return "mkv";
  }
  for (const magic of MAGIC) {
    if (head.length < magic.bytes.length) {
      continue;
    }
    if (magic.bytes.every((byte, index) => head[index] === byte)) {
      return magic.kind;
    }
  }
  // Plain text that is not markup: an error string or a redirect notice, not a binary file.
  const printable = [...head].filter(
    (byte) => byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte < 127),
  ).length;
  if (printable / head.length > 0.95) {
    return "text";
  }
  return "binary";
}

export function isPartialDownloadName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return PARTIAL_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

/** The byte kinds a file name promises, or undefined when the name promises nothing. */
export function expectedKindsForName(fileName: string): DownloadByteKind[] | undefined {
  const dot = fileName.lastIndexOf(".");
  if (dot < 0) {
    return undefined;
  }
  return EXT_KINDS[fileName.slice(dot).toLowerCase()];
}

function reject(
  reason: DownloadRejectReason,
  message: string,
  kind: DownloadByteKind,
  bytes: number,
): DownloadGuardVerdict {
  return { ok: false, reason, message, kind, bytes };
}

/**
 * Decide whether downloaded bytes may be handed on as `fileName`.
 *
 * Refused: a partial file, an empty file, an HTML/XML page, a JSON body, plain text where the name
 * promises a binary format, and bytes that plainly do not match the extension. Unknown binary
 * content with a known extension is allowed through, because a container this table does not know
 * is not evidence of a bad download.
 */
export function checkDownloadBytes(head: Buffer, size: number, fileName: string): DownloadGuardVerdict {
  const kind = sniffKind(head);
  if (isPartialDownloadName(fileName)) {
    return reject("partial", `${fileName} is a partial download, not the finished file`, kind, size);
  }
  if (size <= 0 || kind === "empty") {
    return reject("empty", `${fileName} is empty (0 bytes)`, kind, size);
  }
  if (kind === "html" || kind === "xml") {
    return reject("markup", `${fileName} is a web page (${kind}), not the file`, kind, size);
  }
  if (kind === "json") {
    return reject("json", `${fileName} is a JSON response, not the file`, kind, size);
  }
  const expected = expectedKindsForName(fileName);
  if (!expected) {
    return { ok: true, kind, bytes: size };
  }
  if (kind === "text") {
    return reject("text", `${fileName} holds plain text, not the promised file`, kind, size);
  }
  if (kind === "binary") {
    return { ok: true, kind, bytes: size };
  }
  if (!expected.includes(kind)) {
    return reject(
      "mismatch",
      `${fileName} holds ${kind} bytes, not ${expected.join(" or ")}`,
      kind,
      size,
    );
  }
  return { ok: true, kind, bytes: size };
}

/** Read the head of a saved file and check it. A read failure is the caller's to handle. */
export async function verifyDownloadedFile(
  filePath: string,
  fileName: string,
): Promise<DownloadGuardVerdict> {
  const info = await stat(filePath);
  const size = info.size;
  const length = Math.min(64, size);
  const head = Buffer.alloc(length);
  if (length > 0) {
    const handle = await open(filePath, "r");
    try {
      await handle.read(head, 0, length, 0);
    } finally {
      await handle.close();
    }
  }
  return checkDownloadBytes(head, size, fileName);
}

/** Remove a file a download guard refused, so a bad file is never left on disk. */
export async function discardRejectedDownload(filePath: string): Promise<void> {
  await rm(filePath, { force: true }).catch(() => {});
}
