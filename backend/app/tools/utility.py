"""Small always-safe tools."""
import ast
import math
import operator
from datetime import datetime, UTC

from .base import ToolError, register, schema

_BIN = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
        ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod, ast.Pow: operator.pow}
_UNARY = {ast.UAdd: operator.pos, ast.USub: operator.neg}
_FUNCS = {name: getattr(math, name) for name in
          ("sqrt", "log", "log10", "log2", "exp", "sin", "cos", "tan", "floor", "ceil", "factorial")}
_FUNCS.update({"abs": abs, "round": round, "min": min, "max": max})
_CONSTS = {"pi": math.pi, "e": math.e}


def safe_eval(expression: str) -> float | int:
    def ev(node):
        if isinstance(node, ast.Expression):
            return ev(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return node.value
        if isinstance(node, ast.BinOp) and type(node.op) in _BIN:
            left, right = ev(node.left), ev(node.right)
            if isinstance(node.op, ast.Pow) and abs(right) > 1000:
                raise ToolError("Exponent too large.")
            return _BIN[type(node.op)](left, right)
        if isinstance(node, ast.UnaryOp) and type(node.op) in _UNARY:
            return _UNARY[type(node.op)](ev(node.operand))
        if isinstance(node, ast.Name) and node.id in _CONSTS:
            return _CONSTS[node.id]
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _FUNCS and not node.keywords:
            return _FUNCS[node.func.id](*[ev(a) for a in node.args])
        raise ToolError("Unsupported expression. Use numbers, + - * / // % **, and math functions.")

    if len(expression) > 300:
        raise ToolError("Expression too long.")
    try:
        return ev(ast.parse(expression, mode="eval"))
    except (SyntaxError, ZeroDivisionError, ValueError, OverflowError) as exc:
        raise ToolError(f"Could not evaluate: {exc}") from exc


@register("calculator", "Evaluate a math expression exactly (e.g. '(42*1.18)/3', 'sqrt(2)').",
          schema({"expression": {"type": "string", "description": "Arithmetic expression"}}, ["expression"]),
          category="utility")
def calculator(ctx, expression: str) -> str:
    return f"{expression} = {safe_eval(expression)}"


@register("get_datetime", "Get the current date and time (UTC and server local).", schema({}), category="utility")
def get_datetime(ctx) -> str:
    now = datetime.now(UTC)
    return f"UTC: {now.isoformat(timespec='seconds')}\nServer local: {datetime.now().astimezone().isoformat(timespec='seconds')}"
