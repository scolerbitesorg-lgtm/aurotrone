import ast
import operator
import re

_OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
        ast.Div: operator.truediv, ast.Mod: operator.mod, ast.Pow: operator.pow}


def _ev(n):
    if isinstance(n, ast.Expression):
        return _ev(n.body)
    if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)):
        return n.value
    if isinstance(n, ast.BinOp) and type(n.op) in _OPS:
        return _OPS[type(n.op)](_ev(n.left), _ev(n.right))
    if isinstance(n, ast.UnaryOp) and isinstance(n.op, (ast.UAdd, ast.USub)):
        v = _ev(n.operand)
        return v if isinstance(n.op, ast.UAdd) else -v
    raise ValueError("bad")


def _fmt(x):
    if isinstance(x, float):
        if x == int(x):
            return str(int(x))
        return ("%.6f" % x).rstrip("0").rstrip(".")
    return str(x)


def handle_math(text):
    """Simple arithmetic ho to seedha sahi jawab, warna None."""
    t = (text or "").strip()
    if not t or len(t) > 200:
        return None
    e = re.sub(r"[xX×]", "*", t).replace("÷", "/")
    m = re.search(r"-?\d[\d\s.+\-*/%()^]*\d", e)
    if not m:
        return None
    c = m.group(0).strip()
    if not re.search(r"\d\s*[-+*/%]\s*\d", c) and "^" not in c:
        return None
    pure = t.strip(" ?!.।=") == c
    if not pure and not re.search(r"[*/%^]", c) and not re.search(
            r"(kitna|kya|hota|calculate|solve|batao|\?|=)", t, re.I):
        return None
    c = c.replace("^", "**")
    try:
        v = _ev(ast.parse(c, mode="eval"))
    except Exception:
        return None
    return "%s = %s" % (" ".join(c.split()), _fmt(v))
