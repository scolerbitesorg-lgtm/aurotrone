"""Deterministic chhote file tasks: likhna aur padhna, sach me disk pe."""
from __future__ import annotations

import os
import re

_NAME = r"([A-Za-z0-9][A-Za-z0-9._-]{0,63}\.(?:txt|md|csv|json|log))"
_CREATE = re.compile(r"^" + _NAME + r"\b[^:]*?(?:banao|bana\s*do|bana|banade|create|likho)", re.I)
_READ = re.compile(r"^" + _NAME + r"\s*(?:padho|padh|read|dikhao|kholo)", re.I)

WORKDIR = "/tmp/uny_files"


def _items(body: str) -> list:
    parts = re.split(r"[,;\n]|\s+aur\s+", body)
    out = []
    for p in parts:
        p = p.strip(" .:\t")
        if p:
            out.append(p)
    return out


def _body(text: str) -> str:
    if ":" not in text:
        return ""
    return text.split(":", 1)[1]


def _find(name: str) -> str:
    for base in (WORKDIR, os.getcwd()):
        path = os.path.join(base, name)
        if os.path.isfile(path):
            return path
    return ""


def handle_file_task(text: str) -> str:
    """File banane/padhne ka simple request seedha chalao; warna None."""
    text = (text or "").strip()
    if ".." in text and re.search(r"\b(?:banao|bana\s*do|bana|create|likho|padho|padh|read)\b", text, re.I):
        return "Aisa path allowed nahi hai - simple naam bolo jaise notes.txt"
    text = re.sub(r"^(?:ek\s+)?file\s+(?:banao|bana\s*do|bana|create)\s+", "", text, flags=re.I)
    if not text or len(text) > 1500:
        return None
    m = _CREATE.search(text)
    if m:
        name = m.group(1)
        items = _items(_body(text))
        if not items:
            return None
        try:
            os.makedirs(WORKDIR, exist_ok=True)
            path = os.path.join(WORKDIR, name)
            with open(path, "w", encoding="utf-8") as fh:
                fh.write("\n".join(items) + "\n")
            size = os.path.getsize(path)
        except OSError as exc:
            return f"File nahi ban payi: {exc}"
        return "File ban gayi: {0} ({1} bytes)\n{2}".format(
            path, size, "\n".join(items)
        )
    m = _READ.search(text)
    if m:
        name = m.group(1)
        path = _find(name)
        if not path:
            return "Yeh file nahi mili: {0} (yahan dekha: {1})".format(name, WORKDIR)
        try:
            with open(path, "r", encoding="utf-8", errors="replace") as fh:
                data = fh.read(1500)
        except OSError as exc:
            return f"File nahi khuli: {exc}"
        return "File: {0}\n{1}".format(path, data.rstrip())
    return None
