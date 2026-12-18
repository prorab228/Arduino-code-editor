// Автономный форматтер Arduino/C++ без внешних зависимостей.
// Он не переносит строки и не переставляет токены: меняет отступы,
// нормализует переводы строк, хвостовые пробелы и безопасные пробелы
// после , ; и перед {. Строки, символы и комментарии не изменяются.

function scanLine(line, inBlockComment, normalizeSpacing) {
    let output = '';
    let mask = '';
    let blockComment = inBlockComment;
    let stringQuote = null;
    let escaped = false;
    let lastCodeChar = '';
    let index = 0;

    while (index < line.length) {
        const char = line[index];

        if (blockComment) {
            if (char === '*' && line[index + 1] === '/') {
                output += '*/';
                mask += '  ';
                index += 2;
                blockComment = false;
            } else {
                output += char;
                mask += ' ';
                index++;
            }
            continue;
        }

        if (stringQuote) {
            output += char;
            mask += ' ';
            if (escaped) {
                escaped = false;
            } else if (char === '\\') {
                escaped = true;
            } else if (char === stringQuote) {
                stringQuote = null;
            }
            index++;
            continue;
        }

        if (char === '/' && line[index + 1] === '/') {
            output += line.slice(index);
            mask += ' '.repeat(line.length - index);
            break;
        }

        if (char === '/' && line[index + 1] === '*') {
            output += '/*';
            mask += '  ';
            index += 2;
            blockComment = true;
            continue;
        }

        if (char === '"' || char === "'") {
            stringQuote = char;
            output += char;
            mask += ' ';
            index++;
            continue;
        }

        if (normalizeSpacing && char === '{') {
            if (lastCodeChar && /[\w)\]]/.test(lastCodeChar)) {
                output += ' ';
                mask += ' ';
            }
            output += char;
            mask += char;
            lastCodeChar = char;
            index++;
            continue;
        }

        if (normalizeSpacing && char === '}') {
            output += char;
            mask += char;
            lastCodeChar = char;
            const next = line[index + 1];
            if (next && /[A-Za-z_]/.test(next)) {
                output += ' ';
                mask += ' ';
            }
            index++;
            continue;
        }

        if (normalizeSpacing && (char === ',' || char === ';')) {
            output += char;
            mask += char;
            lastCodeChar = char;
            const next = line[index + 1];
            if (next && !/\s/.test(next) && !/[;,)\]}]/.test(next)) {
                output += ' ';
                mask += ' ';
            }
            index++;
            continue;
        }

        output += char;
        mask += char;
        lastCodeChar = char;
        index++;
    }

    return { text: output, mask, blockComment };
}

function leadingClosers(mask) {
    let braces = 0;
    let parens = 0;
    let brackets = 0;
    let index = 0;

    while (index < mask.length) {
        const char = mask[index];
        if (/\s/.test(char)) {
            index++;
            continue;
        }
        if (char === '}') braces++;
        else if (char === ')') parens++;
        else if (char === ']') brackets++;
        else break;
        index++;
    }

    return { braces, parens, brackets };
}

function countChar(mask, target) {
    let count = 0;
    for (let i = 0; i < mask.length; i++) {
        if (mask[i] === target) count++;
    }
    return count;
}

export class CodeFormatter {
    constructor(options = {}) {
        const indentSize = Number(options.indentSize);
        this.indentSize = Number.isFinite(indentSize) && indentSize > 0
            ? Math.min(8, Math.trunc(indentSize))
            : 2;
        this.indentString = ' '.repeat(this.indentSize);
    }

    format(code) {
        const source = String(code ?? '');
        if (!source.trim()) return source;

        const lines = source.replace(/\r\n?/g, '\n').split('\n');
        const result = [];
        let blockComment = false;
        let braceDepth = 0;
        let parenDepth = 0;
        let bracketDepth = 0;
        const caseBases = [];

        for (const rawLine of lines) {
            const wasInBlockComment = blockComment;
            const line = rawLine.replace(/[ \t]+$/g, '');
            const trimmed = line.replace(/^[ \t]+/g, '');

            if (!trimmed) {
                result.push('');
                continue;
            }

            const isPreprocessor = !wasInBlockComment && /^#/.test(trimmed);

            if (isPreprocessor) {
                const scan = scanLine(trimmed, blockComment, false);
                blockComment = scan.blockComment;
                result.push(scan.text);
                continue;
            }

            const scan = scanLine(trimmed, blockComment, true);
            blockComment = scan.blockComment;

            const closers = leadingClosers(scan.mask);
            const effectiveBrace = Math.max(0, braceDepth - closers.braces);
            const effectiveParen = Math.max(0, parenDepth - closers.parens);
            const effectiveBracket = Math.max(0, bracketDepth - closers.brackets);

            while (caseBases.length > 0 && effectiveBrace < caseBases[caseBases.length - 1]) {
                caseBases.pop();
            }

            const trimmedCode = scan.mask.trimStart();
            const startsCase = /^(case\b|default\b)/.test(trimmedCode);
            let indentLevel = effectiveBrace;

            if (startsCase) {
                if (caseBases.length === 0 || caseBases[caseBases.length - 1] < effectiveBrace) {
                    caseBases.push(effectiveBrace);
                }
            } else {
                if (caseBases.length > 0 && effectiveBrace >= caseBases[caseBases.length - 1]) {
                    indentLevel++;
                }
                if (effectiveParen > 0 || effectiveBracket > 0) {
                    indentLevel++;
                }
            }

            let prefix = this.indentString.repeat(Math.max(0, indentLevel));
            if (wasInBlockComment && trimmed.startsWith('*') && !trimmed.startsWith('*/')) {
                prefix += ' ';
            }
            result.push(prefix + scan.text);

            braceDepth = Math.max(0, braceDepth
                + countChar(scan.mask, '{') - countChar(scan.mask, '}'));
            parenDepth = Math.max(0, parenDepth
                + countChar(scan.mask, '(') - countChar(scan.mask, ')'));
            bracketDepth = Math.max(0, bracketDepth
                + countChar(scan.mask, '[') - countChar(scan.mask, ']'));
        }

        return result.join('\n');
    }
}

export function formatArduinoCode(code, options = {}) {
    return new CodeFormatter(options).format(code);
}

function mapColumn(oldLine, newLine, column) {
    const safeColumn = Math.max(0, Math.min(oldLine.length, column));
    const n = oldLine.length;
    const m = newLine.length;

    if (n === 0 || m === 0) return Math.min(safeColumn, m);
    // Обычные строки кода короткие. Для гигантских строк не тратим
    // мегабайты на матрицу и используем консервативную оценку.
    if ((n + 1) * (m + 1) > 4_000_000) {
        return Math.max(0, Math.min(m, safeColumn));
    }

    const width = m + 1;
    const dp = new Uint16Array((n + 1) * (m + 1));
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            dp[i * width + j] = oldLine[i] === newLine[j]
                ? dp[(i + 1) * width + j + 1] + 1
                : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
        }
    }

    const mapping = new Uint16Array(n + 1);
    let i = 0;
    let j = 0;
    mapping[0] = 0;

    while (i < n && j < m) {
        if (oldLine[i] === newLine[j]) {
            i++;
            j++;
            mapping[i] = j;
        } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
            i++;
            mapping[i] = j;
        } else {
            j++;
        }
    }

    while (i < n) {
        i++;
        mapping[i] = j;
    }

    return mapping[safeColumn];
}

// Переводит позицию курсора/выделения из исходного текста в отформатированный.
// Форматтер сохраняет число строк, поэтому отображение строится по строкам.
export function mapOffsetThroughFormat(before, after, offset) {
    const safeOffset = Math.max(0, Math.min(before.length, Number(offset) || 0));
    const beforeLines = before.split('\n');
    const afterLines = after.split('\n');
    if (beforeLines.length !== afterLines.length) {
        return Math.max(0, Math.min(after.length, safeOffset));
    }

    const lineIndex = before.slice(0, safeOffset).split('\n').length - 1;
    const lineStart = lineIndex === 0 ? 0 : before.lastIndexOf('\n', safeOffset - 1) + 1;
    const column = safeOffset - lineStart;
    const mappedColumn = mapColumn(beforeLines[lineIndex], afterLines[lineIndex], column);

    let result = 0;
    for (let i = 0; i < lineIndex; i++) result += afterLines[i].length + 1;
    return result + mappedColumn;
}
