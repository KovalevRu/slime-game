/** Safe recursive-descent arithmetic expression parser for student numeric and formula inputs. */

export type ParseFormulaResult =
  | { ok: true; value: number; isFormula: boolean }
  | { ok: false; kind: "empty" | "syntax" | "domain"; message: string };

type Token =
  | { type: "number"; value: number }
  | { type: "ident"; value: string }
  | { type: "op"; value: "+" | "-" | "*" | "/" | "^" }
  | { type: "lparen" }
  | { type: "rparen" };

function tokenize(raw: string): Token[] | string {
  const tokens: Token[] = [];
  let index = 0;

  while (index < raw.length) {
    const ch = raw[index]!;
    if (/\s/.test(ch)) {
      index += 1;
      continue;
    }

    if (/[0-9.]/.test(ch)) {
      let end = index;
      let dotCount = 0;
      while (end < raw.length && /[0-9.]/.test(raw[end]!)) {
        if (raw[end] === ".") dotCount += 1;
        end += 1;
      }
      if (dotCount > 1) return "Неверный формат десятичного числа.";
      const numStr = raw.slice(index, end);
      const value = Number(numStr);
      if (!Number.isFinite(value)) return "Число выходит за допустимые пределы.";
      tokens.push({ type: "number", value });
      index = end;
      continue;
    }

    if (/[a-zA-Zπ_]/.test(ch)) {
      let end = index;
      while (end < raw.length && /[a-zA-Z0-9π_]/.test(raw[end]!)) {
        end += 1;
      }
      tokens.push({ type: "ident", value: raw.slice(index, end).toLowerCase() });
      index = end;
      continue;
    }

    if (ch === "(") {
      tokens.push({ type: "lparen" });
      index += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen" });
      index += 1;
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "^") {
      tokens.push({ type: "op", value: ch });
      index += 1;
      continue;
    }

    return `Неподдерживаемый символ «${ch}» в выражении.`;
  }

  return tokens;
}

export function evaluateFormulaInput(
  rawInput: string,
  variables: Record<string, number> = {},
): ParseFormulaResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, kind: "empty", message: "Поле пустое." };
  }

  // Normalize Russian decimal comma and common math glyphs before tokenizing.
  const normalized = trimmed
    .replace(/,/g, ".")
    .replace(/−/g, "-")
    .replace(/·|×/g, "*")
    .replace(/÷/g, "/")
    .replace(/\*\*/g, "^")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3");

  const direct = Number(normalized);
  if (Number.isFinite(direct) && /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(normalized)) {
    return { ok: true, value: direct, isFormula: false };
  }

  const tokenized = tokenize(normalized);
  if (typeof tokenized === "string") {
    return { ok: false, kind: "syntax", message: tokenized };
  }

  // Insert implicit multiplication like 6pi, 2(x-0.7), 6πx.
  const tokens: Token[] = [];
  for (let i = 0; i < tokenized.length; i += 1) {
    const prev = tokens[tokens.length - 1];
    const curr = tokenized[i]!;
    if (prev) {
      const prevEndsAtom =
        prev.type === "number" ||
        prev.type === "rparen" ||
        (prev.type === "ident" && !(curr.type === "lparen" && isFunctionName(prev.value)));
      const currStartsAtom = curr.type === "ident" || curr.type === "lparen" || curr.type === "number";
      if (prevEndsAtom && currStartsAtom && !(prev.type === "number" && curr.type === "number")) {
        tokens.push({ type: "op", value: "*" });
      }
    }
    tokens.push(curr);
  }

  let cursor = 0;

  function peek(): Token | undefined {
    return tokens[cursor];
  }
  function consume(): Token {
    return tokens[cursor++]!;
  }

  function parseExpression(): number {
    let left = parseTerm();
    while (true) {
      const tok = peek();
      if (tok?.type === "op" && (tok.value === "+" || tok.value === "-")) {
        consume();
        const right = parseTerm();
        left = tok.value === "+" ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (true) {
      const tok = peek();
      if (tok?.type === "op" && (tok.value === "*" || tok.value === "/")) {
        consume();
        const right = parsePower();
        if (tok.value === "/") {
          if (Math.abs(right) < 1e-15) throw new RangeError("Деление на ноль в формуле.");
          left /= right;
        } else {
          left *= right;
        }
      } else {
        break;
      }
    }
    return left;
  }

  function parsePower(): number {
    const base = parseUnary();
    const tok = peek();
    if (tok?.type === "op" && tok.value === "^") {
      consume();
      const exponent = parsePower();
      return base ** exponent;
    }
    return base;
  }

  function parseUnary(): number {
    const tok = peek();
    if (tok?.type === "op" && (tok.value === "+" || tok.value === "-")) {
      consume();
      const val = parseUnary();
      return tok.value === "-" ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) throw new SyntaxError("Неожиданный конец выражения.");
    if (tok.type === "number") {
      consume();
      return tok.value;
    }
    if (tok.type === "lparen") {
      consume();
      const val = parseExpression();
      const close = peek();
      if (close?.type !== "rparen") throw new SyntaxError("Не хватает закрывающей скобки ).");
      consume();
      return val;
    }
    if (tok.type === "ident") {
      consume();
      if (tok.value === "pi" || tok.value === "π") return Math.PI;
      if (tok.value === "e") return Math.E;
      if (tok.value in variables) return variables[tok.value]!;
      if (isFunctionName(tok.value)) {
        const next = peek();
        if (next?.type !== "lparen") {
          throw new SyntaxError(`После функции ${tok.value} ожидаются скобки (...).`);
        }
        consume();
        const arg = parseExpression();
        const close = peek();
        if (close?.type !== "rparen") throw new SyntaxError(`Не хватает скобки после ${tok.value}(...).`);
        consume();
        return applyFunction(tok.value, arg);
      }
      throw new SyntaxError(`Неизвестное имя «${tok.value}» в формуле.`);
    }
    throw new SyntaxError("Синтаксическая ошибка в выражении.");
  }

  try {
    const value = parseExpression();
    if (cursor < tokens.length) {
      return { ok: false, kind: "syntax", message: "Лишние символы в конце выражения." };
    }
    if (!Number.isFinite(value)) {
      return { ok: false, kind: "domain", message: "Результат выражения не является конечным числом." };
    }
    return { ok: true, value, isFormula: true };
  } catch (error) {
    if (error instanceof RangeError) {
      return { ok: false, kind: "domain", message: error.message };
    }
    return {
      ok: false,
      kind: "syntax",
      message: error instanceof Error ? error.message : "Не удалось разобрать выражение.",
    };
  }
}

function isFunctionName(name: string): boolean {
  return ["sin", "cos", "tan", "sqrt", "abs", "ln", "log"].includes(name);
}

function applyFunction(name: string, arg: number): number {
  switch (name) {
    case "sin":
      return Math.sin(arg);
    case "cos":
      return Math.cos(arg);
    case "tan":
      return Math.tan(arg);
    case "sqrt":
      if (arg < 0) throw new RangeError("Нельзя извлечь квадратный корень из отрицательного числа.");
      return Math.sqrt(arg);
    case "abs":
      return Math.abs(arg);
    case "ln":
    case "log":
      if (arg <= 0) throw new RangeError("Логарифм определён только для положительных чисел.");
      return Math.log(arg);
    default:
      throw new SyntaxError(`Неизвестная функция «${name}».`);
  }
}
