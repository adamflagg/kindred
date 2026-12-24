"""Which tracked files does a Python test file open by path?

`test_ci_path_filters.py` asks this to prove the `python` paths-filter can fire on
each of them. A small static evaluator over the test's syntax tree, not a regex
over its literals: this suite is full of path strings that are only data
(`tmp_path / "frontend/package.json"`), and only a path rooted at `__file__`, or
handed to `open()` / `Path()` and so relative to the repo root pytest runs from,
is a read.

It follows constants, loop variables, `parametrize` values, fixtures, the arguments,
defaults and return values of helpers and methods, dicts, `self` attributes,
`os.path`, and names imported from another test module. Names are matched by
spelling alone, so two helpers that share one are both followed.

Static limits, deliberately accepted:
  * a scan driven by `git ls-files` or another subprocess, or over the whole
    repo root, is not seen;
  * a read made by the code under test is not seen;
  * a list or dict imported from another test module is not looped over;
  * a path joined to a value it cannot follow counts as a read of the directory
    before it, and as nothing when that is the repo root.
"""

import ast
import posixpath
import re
from collections.abc import Callable, Iterable, Iterator
from pathlib import PurePosixPath
from typing import Literal

_ROOT = "."
_SAME_PATH = {"resolve", "absolute"}
_SAME_OS_PATH = {"abspath", "realpath", "normpath"}
# Where a path can start; or at a *ROOT constant imported from another test module.
_PATH_START = re.compile(r"""\b__file__\b|\bopen\(\s*f?["']|\bPath\(\s*f?["'\w]""")

_Function = ast.FunctionDef | ast.AsyncFunctionDef


def may_read(source: str) -> bool:
    """Cheap test for "worth parsing": most of the suite opens no file at all."""
    return bool(_PATH_START.search(source)) or ("from tests" in source and "ROOT" in source)


def _call_name(call: ast.Call) -> str:
    return call.func.attr if isinstance(call.func, ast.Attribute) else getattr(call.func, "id", "")


def _on_self(node: ast.expr) -> bool:
    """`self.x` or `cls.x`."""
    return isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id in {"self", "cls"}


def _on_os_path(node: ast.expr) -> bool:
    return isinstance(node, ast.Attribute) and ast.unparse(node.value) == "os.path"


def _parameters(function: _Function) -> list[ast.arg]:
    """The ones a caller fills by position."""
    return [a for a in (*function.args.posonlyargs, *function.args.args) if a.arg not in {"self", "cls"}]


def _pairs(target: ast.expr, value: ast.expr) -> Iterator[tuple[str, ast.expr]]:
    """`a, b = 1, 2` gives a the 1 and b the 2."""
    if isinstance(target, ast.Name):
        yield target.id, value
    elif isinstance(target, ast.Tuple | ast.List) and isinstance(value, ast.Tuple | ast.List):
        for t, v in zip(target.elts, value.elts, strict=False):
            yield from _pairs(t, v)


def _parent(paths: Iterable[str]) -> set[str]:
    return {posixpath.dirname(p) or _ROOT for p in paths}


class _Scope:
    """The names one function (or the module) binds, each with every value it is given."""

    def __init__(self, outer: _Scope | None) -> None:
        self.outer = outer
        self.values: dict[str, list[ast.expr]] = {}
        # The same, but bound to each ELEMENT: loop variables and parametrize arguments.
        self.elements: dict[str, list[tuple[ast.expr, ast.expr]]] = {}
        self.known: dict[tuple[str, str], set[str]] = {}

    def bind(self, target: ast.expr, value: ast.expr) -> None:
        for name, bound in _pairs(target, value):
            self.values.setdefault(name, []).append(bound)

    def bind_each(self, target: ast.expr, iterable: ast.expr) -> None:
        for node in ast.walk(target):
            if isinstance(node, ast.Name):
                self.elements.setdefault(node.id, []).append((target, iterable))

    def holding(self, name: str) -> _Scope | None:
        scope: _Scope | None = self
        while scope is not None and name not in scope.values and name not in scope.elements:
            scope = scope.outer
        return scope


class TestModule:
    """One test file: what its names may hold, and the paths its expressions denote."""

    __test__ = False

    def __init__(self, path: str, source: str, load: Callable[[str], TestModule | None]) -> None:
        self.path = path
        self._load = load
        self._module = _Scope(None)
        self._scopes: dict[ast.Name, _Scope] = {}
        self._imports: dict[str, tuple[str, str]] = {}
        self._functions: dict[str, list[tuple[_Function, _Scope]]] = {}
        self._nodes: list[ast.AST] = []
        self._visit(ast.parse(source), self._module)
        for node in self._nodes:
            if isinstance(node, ast.Call) and (isinstance(node.func, ast.Name) or _on_self(node.func)):
                for function, scope in self._functions.get(_call_name(node), []):
                    self._bind_arguments(node, function, scope)

    # --- Collecting what each name is given -----------------------------------

    def _visit(self, node: ast.AST, scope: _Scope) -> None:
        self._nodes.append(node)
        inner = scope
        if isinstance(node, ast.Name):
            self._scopes[node] = scope
        elif isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Attribute) and _on_self(target):
                    self._module.bind(ast.Name(target.attr), node.value)
                scope.bind(target, node.value)
        elif isinstance(node, ast.AnnAssign | ast.NamedExpr) and node.value:
            scope.bind(node.target, node.value)
        elif isinstance(node, ast.For | ast.comprehension):
            scope.bind_each(node.target, node.iter)
        elif isinstance(node, ast.ImportFrom) and (node.module or "").startswith("tests"):
            for alias in node.names:
                self._imports[alias.asname or alias.name] = (node.module or "", alias.name)
        elif isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef):
            inner = _Scope(scope)
            self._functions.setdefault(node.name, []).append((node, inner))
            self._bind_defaults(node, inner)
            for decorator in node.decorator_list:
                self._bind_parametrize(decorator, inner)
        for child in ast.iter_child_nodes(node):
            self._visit(child, inner)

    @staticmethod
    def _bind_parametrize(decorator: ast.expr, scope: _Scope) -> None:
        if not (isinstance(decorator, ast.Call) and _call_name(decorator) == "parametrize" and len(decorator.args) > 1):
            return
        spec, cases = decorator.args[:2]
        if isinstance(spec, ast.Constant) and isinstance(spec.value, str):
            names: list[ast.expr] = [ast.Name(n.strip()) for n in spec.value.split(",")]
        elif isinstance(spec, ast.Tuple | ast.List):
            names = [ast.Name(str(n.value)) for n in spec.elts if isinstance(n, ast.Constant)]
        else:
            return
        scope.bind_each(names[0] if len(names) == 1 else ast.Tuple(names), cases)

    @staticmethod
    def _bind_defaults(function: _Function, scope: _Scope) -> None:
        for parameter, default in zip(reversed(_parameters(function)), reversed(function.args.defaults), strict=False):
            scope.bind(ast.Name(parameter.arg), default)
        for parameter, given in zip(function.args.kwonlyargs, function.args.kw_defaults, strict=True):
            if given:
                scope.bind(ast.Name(parameter.arg), given)

    @staticmethod
    def _bind_arguments(call: ast.Call, function: _Function, scope: _Scope) -> None:
        for parameter, argument in zip(_parameters(function), call.args, strict=False):
            scope.bind(ast.Name(parameter.arg), argument)
        for keyword in call.keywords:
            if keyword.arg:
                scope.bind(ast.Name(keyword.arg), keyword.value)

    # --- Working out what an expression may be --------------------------------

    def _items(self, iterable: ast.expr, followed: tuple[str, ...] = ()) -> Iterator[ast.expr]:
        """The elements of a literal collection, through the names that hold one."""
        if isinstance(iterable, ast.Tuple | ast.List | ast.Set):
            for element in iterable.elts:
                if isinstance(element, ast.Starred):
                    yield from self._items(element.value, followed)
                elif isinstance(element, ast.Call) and _call_name(element) == "param":
                    yield element.args[0] if len(element.args) == 1 else ast.Tuple(element.args)
                else:
                    yield element
        elif isinstance(iterable, ast.Dict):
            yield from (key for key in iterable.keys if key)
        elif isinstance(iterable, ast.Name) and iterable.id not in followed:
            scope = self._scopes[iterable].holding(iterable.id)
            for value in scope.values.get(iterable.id, []) if scope else []:
                yield from self._items(value, (*followed, iterable.id))
        elif isinstance(iterable, ast.Call) and _call_name(iterable) in {"sorted", "list", "tuple", "set"}:
            for argument in iterable.args[:1]:
                yield from self._items(argument, followed)
        elif isinstance(iterable, ast.Call) and isinstance(iterable.func, ast.Attribute):
            for key, value in self._entries(iterable.func.value):
                if iterable.func.attr == "items":
                    yield ast.Tuple([key, value])
                elif iterable.func.attr in {"keys", "values"}:
                    yield key if iterable.func.attr == "keys" else value

    def _entries(self, node: ast.expr, followed: tuple[str, ...] = ()) -> Iterator[tuple[ast.expr, ast.expr]]:
        """The keys and values of a literal dict, through the names that hold one."""
        if isinstance(node, ast.Dict):
            yield from ((key, value) for key, value in zip(node.keys, node.values, strict=True) if key)
        elif isinstance(node, ast.Name) and node.id not in followed:
            scope = self._scopes[node].holding(node.id)
            for value in scope.values.get(node.id, []) if scope else []:
                yield from self._entries(value, (*followed, node.id))

    def _either(self, kind: Literal["strings", "paths"], node: ast.expr) -> set[str]:
        """What `a if x else b`, `A_DICT[key]` and `self.a` may be."""
        found: set[str] = set()
        if isinstance(node, ast.IfExp):
            found = self._evaluate(kind, node.body) | self._evaluate(kind, node.orelse)
        elif isinstance(node, ast.Subscript):
            for _, value in self._entries(node.value):
                found |= self._evaluate(kind, value)
        elif isinstance(node, ast.Attribute) and _on_self(node):
            found = self._held(kind, node.attr, self._module)
        return found

    def _evaluate(self, kind: Literal["strings", "paths"], node: ast.expr) -> set[str]:
        return self.strings(node) if kind == "strings" else self.paths(node)

    def _held(self, kind: Literal["strings", "paths"], name: str, start: _Scope) -> set[str]:
        """What a name may hold: a binding in scope, a fixture's value, or an import's."""
        scope = start.holding(name)
        home = scope or self._module
        key = (kind, name)
        if key in home.known:
            return home.known[key]
        # Set before it is worked out, so `path = path / "x"` ends instead of recursing.
        home.known[key] = set()
        found: set[str] = set()
        if scope is not None:
            for value in scope.values.get(name, []):
                found |= self._evaluate(kind, value)
            for target, iterable in scope.elements.get(name, []):
                for element in self._items(iterable):
                    for bound, value in _pairs(target, element):
                        if bound == name:
                            found |= self._evaluate(kind, value)
        elif name in self._functions:
            found = self._returned(kind, name)
        elif name in self._imports:
            module, original = self._imports[name]
            other = self._load(module)
            if other is not None:
                found = other._held(kind, original, other._module)
        home.known[key] = found
        return found

    def _returned(self, kind: Literal["strings", "paths"], name: str) -> set[str]:
        found: set[str] = set()
        for function, _ in self._functions[name]:
            for node in ast.walk(function):
                if isinstance(node, ast.Return | ast.Yield) and node.value:
                    found |= self._evaluate(kind, node.value)
        return found

    def strings(self, node: ast.expr) -> set[str]:
        """Every literal string an expression may be; empty when it cannot be followed."""
        if isinstance(node, ast.Constant):
            return {node.value} if isinstance(node.value, str) else set()
        if isinstance(node, ast.Name):
            return self._held("strings", node.id, self._scopes[node])
        if isinstance(node, ast.JoinedStr):
            built = {""}
            for part in node.values:
                value = part.value if isinstance(part, ast.FormattedValue) else part
                built = {head + tail for head in built for tail in self.strings(value)}
            return built
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
            return {head + tail for head in self.strings(node.left) for tail in self.strings(node.right)}
        return self._either("strings", node)

    def paths(self, node: ast.expr) -> set[str]:
        """Every repo-relative path an expression may denote. A trailing `/` marks a
        directory joined to something this cannot follow."""
        if isinstance(node, ast.Name):
            return {self.path} if node.id == "__file__" else self._held("paths", node.id, self._scopes[node])
        if isinstance(node, ast.Attribute):
            return _parent(self.paths(node.value)) if node.attr == "parent" else self._either("paths", node)
        if isinstance(node, ast.Subscript):
            if (
                isinstance(node.value, ast.Attribute)
                and node.value.attr == "parents"
                and isinstance(node.slice, ast.Constant)
                and isinstance(node.slice.value, int)
            ):
                found = self.paths(node.value.value)
                for _ in range(node.slice.value + 1):
                    found = _parent(found)
                return found
            return self._either("paths", node)
        if isinstance(node, ast.BinOp):
            return self._join(self.paths(node.left), [node.right]) if isinstance(node.op, ast.Div) else set()
        if isinstance(node, ast.Call):
            name = _call_name(node)
            if isinstance(node.func, ast.Attribute):
                return self._method(node, node.func)
            if name == "Path" and len(node.args) == 1:
                return self.paths(node.args[0]) | self._from_repo_root(node.args[0])
            if name == "str" and len(node.args) == 1:
                return self.paths(node.args[0])
            if name in self._functions or name in self._imports:
                return self._held("paths", name, self._module)
        return self._either("paths", node)

    def _method(self, call: ast.Call, func: ast.Attribute) -> set[str]:
        """The paths a call spelled `something.name(...)` may return."""
        name, args = func.attr, call.args
        if _on_self(func):
            return self._held("paths", name, self._module)
        if _on_os_path(func) and args:
            if name == "join":
                return self._join(self.paths(args[0]) | self._from_repo_root(args[0]), args[1:])
            if name == "dirname":
                return _parent(self.paths(args[0]))
            return self.paths(args[0]) if name in _SAME_OS_PATH else set()
        if name in _SAME_PATH:
            return self.paths(func.value)
        if name == "joinpath":
            return self._join(self.paths(func.value), args)
        if name == "with_name":
            return self._join(_parent(self.paths(func.value)), args)
        if name == "with_suffix" and args:
            return {posixpath.splitext(p)[0] + s for p in self.paths(func.value) for s in self.strings(args[0])}
        return set()

    def _from_repo_root(self, node: ast.expr) -> set[str]:
        return {posixpath.normpath(s) for s in self.strings(node) if s and not s.startswith("/")}

    def _join(self, bases: set[str], parts: list[ast.expr]) -> set[str]:
        for part in parts if bases else []:
            tails = self.strings(part)
            if not tails:
                return {b.rstrip("/") + "/" for b in bases}
            bases = {posixpath.normpath(posixpath.join(b, t)) for b in bases for t in tails}
        return bases

    # --- The answer -------------------------------------------------------------

    def reads(self, tracked: Iterable[str]) -> dict[str, set[str]]:
        """{what this file names -- a file, a directory or a glob: the tracked files that is}."""
        files = tracked if isinstance(tracked, set) else set(tracked)
        named: set[str] = set()  # any path expression: a read only if it is a file, or a join we lost
        walked: set[str] = set()  # handed to a call or globbed: a directory here is walked
        for node in self._nodes:
            if isinstance(node, ast.Call):
                name = _call_name(node)
                if name in {"glob", "rglob"} and isinstance(node.func, ast.Attribute) and node.args:
                    prefix = "**/" if name == "rglob" else ""
                    for base in self.paths(node.func.value):
                        for pattern in self.strings(node.args[0]):
                            walked.add(posixpath.normpath(posixpath.join(base, prefix + pattern)))
                elif name == "iterdir" and isinstance(node.func, ast.Attribute):
                    walked |= self.paths(node.func.value)
                elif name == "open" and isinstance(node.func, ast.Name) and node.args:
                    named |= self._from_repo_root(node.args[0])
                # `os.path.exists(folder)` looks at the folder, not at what is in it.
                if not _on_os_path(node.func):
                    for argument in node.args:
                        walked |= self.paths(argument)
            if isinstance(node, ast.expr):
                named |= self.paths(node)
        walked |= {p for p in named if p.endswith("/")}
        found: dict[str, set[str]] = {}
        for path in {p.rstrip("/") for p in named | walked} - {"", _ROOT}:
            if path in files:
                found[path] = {path}
            elif path in walked or path + "/" in walked:
                hits = _under(path, files)
                if hits:
                    found[path] = hits
        return found


def _under(path: str, files: set[str]) -> set[str]:
    if any(c in path for c in "*?["):
        fixed = re.split(r"[*?\[]", path, maxsplit=1)[0]
        return {f for f in files if f.startswith(fixed) and PurePosixPath(f).full_match(path)}
    return {f for f in files if f.startswith(path + "/")}
