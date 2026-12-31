// Небольшой лексер MicroPython для подсказок, проверки и отступов.
// Он не является парсером языка: маскирует комментарии и строки, сохраняя
// позиции символов, и находит только однозначные структурные ошибки.

const STRING_PREFIXES = new Set(['r', 'u', 'b', 'f', 'br', 'rb', 'fr', 'rf']);
const OPEN_BRACKETS = new Set(['(', '[', '{']);
const CLOSE_TO_OPEN = { ')': '(', ']': '[', '}': '{' };
const BLOCK_HEADER = /^(?:async\s+)?(if|elif|else|for|while|def|class|try|except|finally|with)\b/;

function isIdentifierStart(char) {
    return Boolean(char) && /[A-Za-z_]/.test(char);
}

function isIdentifierPart(char) {
    return Boolean(char) && /[A-Za-z0-9_]/.test(char);
}

function maskRange(text) {
    return text.replace(/[^\r\n]/g, ' ');
}

function scanString(source, startIndex, quoteIndex) {
    const quote = source[quoteIndex];
    const triple = source.startsWith(quote.repeat(3), quoteIndex);
    const quoteLength = triple ? 3 : 1;
    const closing = quote.repeat(3);
    let index = quoteIndex + quoteLength;
    let closed = false;

    while (index < source.length) {
        const char = source[index];
        if (char === '\\') {
            index += 2;
            continue;
        }
        if (triple) {
            if (source.startsWith(closing, index)) {
                index += 3;
                closed = true;
                break;
            }
            index++;
            continue;
        }
        if (char === quote) {
            index++;
            closed = true;
            break;
        }
        if (char === '\n' || char === '\r') break;
        index++;
    }

    return { end: Math.min(index, source.length), closed, quote, triple, startIndex };
}

function buildLineStarts(source) {
    const starts = [0];
    for (let i = 0; i < source.length; i++) {
        if (source[i] === '\n') starts.push(i + 1);
    }
    return starts;
}

function positionAt(lineStarts, index) {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (lineStarts[middle] <= index) low = middle;
        else high = middle - 1;
    }
    return { line: low + 1, column: index - lineStarts[low] };
}

function createIssue(lineStarts, index, message) {
    return {
        ...positionAt(lineStarts, index),
        message,
        severity: 'error',
        type: 'syntax'
    };
}

/**
 * Возвращает строку той же длины, где комментарии и строковые литералы
 * заменены пробелами (переводы строк сохранены). Дополнительно возвращает
 * незакрытые строки, чтобы диагностика могла сообщить о них отдельно.
 */
export function maskPythonSource(source) {
    const code = String(source ?? '');
    const lineStarts = buildLineStarts(code);
    const unclosedStrings = [];
    let masked = '';
    let index = 0;

    while (index < code.length) {
        const char = code[index];

        if (char === '#') {
            let end = index;
            while (end < code.length && code[end] !== '\n' && code[end] !== '\r') end++;
            masked += ' '.repeat(end - index);
            index = end;
            continue;
        }

        if (char === '"' || char === "'") {
            const scanned = scanString(code, index, index);
            masked += maskRange(code.slice(index, scanned.end));
            if (!scanned.closed) unclosedStrings.push({ ...scanned, ...positionAt(lineStarts, index) });
            index = scanned.end;
            continue;
        }

        if (isIdentifierStart(char)) {
            let end = index + 1;
            while (end < code.length && isIdentifierPart(code[end])) end++;
            const word = code.slice(index, end);
            const next = code[end];
            if ((next === '"' || next === "'") && STRING_PREFIXES.has(word.toLowerCase())) {
                const scanned = scanString(code, index, end);
                masked += maskRange(code.slice(index, scanned.end));
                if (!scanned.closed) {
                    unclosedStrings.push({ ...scanned, ...positionAt(lineStarts, index) });
                }
                index = scanned.end;
                continue;
            }
            masked += word;
            index = end;
            continue;
        }

        masked += char;
        index++;
    }

    return { masked, unclosedStrings };
}

function collectBracketIssues(masked, lineStarts) {
    const errors = [];
    const stack = [];

    for (let index = 0; index < masked.length; index++) {
        const char = masked[index];
        if (OPEN_BRACKETS.has(char)) {
            stack.push({ char, index });
            continue;
        }
        if (!CLOSE_TO_OPEN[char]) continue;

        if (stack.length === 0) {
            errors.push(createIssue(lineStarts, index, `Лишняя закрывающая скобка «${char}»`));
            continue;
        }

        const opener = stack.pop();
        const expected = { '(': ')', '[': ']', '{': '}' }[opener.char];
        if (expected !== char) {
            errors.push(createIssue(
                lineStarts,
                index,
                `Скобка «${char}» не соответствует открывающей «${opener.char}»`
            ));
        }
    }

    for (const opener of stack) {
        errors.push(createIssue(lineStarts, opener.index, `Незакрытая скобка «${opener.char}»`));
    }

    return errors;
}

function collectMissingColonIssues(masked, lineStarts) {
    const errors = [];
    let depth = 0;

    for (let lineIndex = 0; lineIndex < lineStarts.length; lineIndex++) {
        const start = lineStarts[lineIndex];
        const end = lineIndex + 1 < lineStarts.length
            ? lineStarts[lineIndex + 1] - 1
            : masked.length;
        const rawLine = masked.slice(start, end);
        const trimmed = rawLine.trim();
        if (!trimmed) continue;

        const depthAtStart = depth;
        let currentDepth = depth;
        let hasTopLevelColon = false;

        for (const char of rawLine) {
            if (OPEN_BRACKETS.has(char)) {
                currentDepth++;
            } else if (CLOSE_TO_OPEN[char]) {
                currentDepth = Math.max(0, currentDepth - 1);
            } else if (char === ':' && currentDepth === 0) {
                hasTopLevelColon = true;
            }
        }

        depth = currentDepth;
        const continuesOnNextLine = /\\\s*$/.test(trimmed);
        const startsBlock = BLOCK_HEADER.test(trimmed);
        const blockEndedHere = depth === 0 && depthAtStart === 0;

        if (startsBlock && blockEndedHere && !hasTopLevelColon && !continuesOnNextLine) {
            errors.push(createIssue(
                lineStarts,
                start + rawLine.trimEnd().length,
                'Похоже, после заголовка блока пропущено двоеточие'
            ));
        }
    }

    return errors;
}

/**
 * Возвращает только надёжные структурные замечания MicroPython.
 * Это не полноценная проверка синтаксиса: ошибки, требующие парсера,
 * должны приходить от реального интерпретатора через setExternalErrors.
 */
export function checkMicroPythonSyntax(code) {
    const source = String(code ?? '');
    const { masked, unclosedStrings } = maskPythonSource(source);
    const lineStarts = buildLineStarts(source);
    const errors = [];

    for (const string of unclosedStrings) {
        errors.push({
            line: string.line,
            column: string.column,
            message: string.triple ? 'Незакрытая тройная строка' : 'Незакрытая строка',
            severity: 'error',
            type: 'syntax'
        });
    }

    errors.push(...collectBracketIssues(masked, lineStarts));
    errors.push(...collectMissingColonIssues(masked, lineStarts));
    errors.sort((a, b) => a.line - b.line || a.column - b.column);

    return { errors, warnings: [], infos: [] };
}

/**
 * Нужно ли после Enter добавить отступ: строка перед курсором с учётом
 * комментариев и строк заканчивается двоеточием.
 */
export function shouldIndentAfterPythonLine({ textBeforeCursor }) {
    const { masked } = maskPythonSource(textBeforeCursor);
    const currentLine = masked.slice(masked.lastIndexOf('\n') + 1);
    return /:\s*$/.test(currentLine);
}

export class MicroPythonDiagnostics {
    checkCode(code) {
        return checkMicroPythonSyntax(code);
    }
}
