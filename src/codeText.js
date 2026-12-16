// Общая обработка строк кода для разборщиков редактора.

/**
 * Снимает с начала строки многострочный комментарий и возвращает
 * обрезанный текст. Если строка целиком внутри комментария — null.
 * Состояние `{ inMultiLineComment }` передаётся между вызовами.
 */
export function stripMultilineCommentPrefix(rawLine, state) {
    let line = rawLine.trim();

    if (state.inMultiLineComment) {
        if (line.includes('*/')) {
            state.inMultiLineComment = false;
            line = line.substring(line.indexOf('*/') + 2).trim();
        } else {
            return null;
        }
    }

    if (line.startsWith('/*')) {
        state.inMultiLineComment = true;
        if (line.includes('*/')) {
            state.inMultiLineComment = false;
            line = line.substring(line.indexOf('*/') + 2).trim();
        } else {
            return null;
        }
    }

    return line;
}

/**
 * Заменяет комментарии в строке пробелами, сохраняя длину и позиции символов.
 * Строковые литералы и escape-последовательности не затрагиваются.
 * Состояние `{ inMultiLineComment }` передаётся между вызовами.
 */
export function maskCommentsInLine(rawLine, state) {
    let result = '';
    let inString = false;
    let quoteChar = null;
    let escaped = false;

    for (let i = 0; i < rawLine.length; i++) {
        const char = rawLine[i];
        const nextChar = rawLine[i + 1];

        if (state.inMultiLineComment) {
            if (char === '*' && nextChar === '/') {
                state.inMultiLineComment = false;
                result += '  ';
                i++;
            } else {
                result += char === '\t' ? '\t' : ' ';
            }
            continue;
        }

        if (inString) {
            result += char;
            if (escaped) {
                escaped = false;
            } else if (char === '\\') {
                escaped = true;
            } else if (char === quoteChar) {
                inString = false;
                quoteChar = null;
            }
            continue;
        }

        if (char === '"' || char === "'") {
            inString = true;
            quoteChar = char;
            result += char;
            continue;
        }

        if (char === '/' && nextChar === '/') {
            result += ' '.repeat(rawLine.length - i);
            break;
        }

        if (char === '/' && nextChar === '*') {
            state.inMultiLineComment = true;
            result += '  ';
            i++;
            continue;
        }

        result += char;
    }

    return result;
}
