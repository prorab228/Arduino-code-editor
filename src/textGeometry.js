// Геометрия текста для overlay-слоёв (поиск, дополнительные каретки).
// Редактор моноширинный и не переносит строки, поэтому координаты
// считаются по строкам и измеренной ширине префикса.

let measureCanvas = null;
let measureContext = null;

export function getEditorMetrics(editor) {
    const style = window.getComputedStyle(editor);
    const fontSize = parseFloat(style.fontSize) || 14;
    return {
        style,
        fontSize,
        lineHeight: parseFloat(style.lineHeight) || fontSize * 1.5,
        paddingTop: parseFloat(style.paddingTop) || 0,
        paddingBottom: parseFloat(style.paddingBottom) || 0,
        paddingLeft: parseFloat(style.paddingLeft) || 0,
        paddingRight: parseFloat(style.paddingRight) || 0,
        offsetLeft: editor.offsetLeft || 0
    };
}

export function measureTextWidth(editor, text) {
    const source = String(text ?? '').replace(/\t/g, '    ');

    if (!measureCanvas) {
        if (typeof document === 'undefined') return source.length * 8;
        measureCanvas = document.createElement('canvas');
        measureContext = measureCanvas.getContext('2d');
    }

    const style = window.getComputedStyle(editor);
    if (!measureContext) {
        return source.length * (parseFloat(style.fontSize) || 14) * 0.55;
    }

    measureContext.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return measureContext.measureText(source).width;
}

export function getLineOffsets(text) {
    const offsets = [0];
    for (let i = 0; i < text.length; i++) {
        if (text[i] === '\n') offsets.push(i + 1);
    }
    return offsets;
}

export function offsetToLineColumn(text, offset) {
    const safeOffset = Math.max(0, Math.min(text.length, Number(offset) || 0));
    const before = text.slice(0, safeOffset);
    const lines = before.split('\n');
    return {
        line: lines.length - 1,
        column: lines[lines.length - 1].length
    };
}

export function lineColumnToOffset(text, line, column) {
    const lines = text.split('\n');
    const safeLine = Math.max(0, Math.min(lines.length - 1, Number(line) || 0));
    let offset = 0;
    for (let i = 0; i < safeLine; i++) offset += lines[i].length + 1;
    return offset + Math.max(0, Math.min(lines[safeLine].length, Number(column) || 0));
}

export function getCaretPosition(editor, offset) {
    const metrics = getEditorMetrics(editor);
    const { line, column } = offsetToLineColumn(editor.value, offset);
    const lines = editor.value.split('\n');
    const width = measureTextWidth(editor, (lines[line] || '').slice(0, column));

    return {
        x: metrics.offsetLeft + metrics.paddingLeft + width - editor.scrollLeft,
        y: line * metrics.lineHeight + metrics.paddingTop - editor.scrollTop,
        height: metrics.lineHeight,
        line,
        column
    };
}

export function getRangePosition(editor, start, end) {
    const metrics = getEditorMetrics(editor);
    const { line, column } = offsetToLineColumn(editor.value, start);
    const lines = editor.value.split('\n');
    const lineText = lines[line] || '';
    const length = Math.max(0, Math.min(lineText.length - column, end - start));
    const prefixWidth = measureTextWidth(editor, lineText.slice(0, column));
    const width = measureTextWidth(editor, lineText.slice(column, column + length));

    return {
        x: metrics.offsetLeft + metrics.paddingLeft + prefixWidth - editor.scrollLeft,
        y: line * metrics.lineHeight + metrics.paddingTop - editor.scrollTop,
        width,
        height: metrics.lineHeight,
        line,
        column
    };
}

export function getOffsetFromPoint(editor, clientX, clientY) {
    const metrics = getEditorMetrics(editor);
    const rect = editor.getBoundingClientRect();
    const contentX = clientX - rect.left + editor.scrollLeft - metrics.paddingLeft;
    const contentY = clientY - rect.top + editor.scrollTop - metrics.paddingTop;
    const lines = editor.value.split('\n');
    const lineIndex = Math.max(0, Math.min(lines.length - 1,
        Math.floor(contentY / metrics.lineHeight)));
    const lineText = lines[lineIndex] || '';

    if (contentX <= 0) return lineColumnToOffset(editor.value, lineIndex, 0);

    let width = 0;
    for (let column = 0; column < lineText.length; column++) {
        const char = lineText[column];
        const charWidth = measureTextWidth(editor, char === '\t' ? '    ' : char);
        if (contentX < width + charWidth / 2) {
            return lineColumnToOffset(editor.value, lineIndex, column);
        }
        width += charWidth;
    }

    return lineColumnToOffset(editor.value, lineIndex, lineText.length);
}

export function revealOffset(editor, offset) {
    const metrics = getEditorMetrics(editor);
    const { line, column } = offsetToLineColumn(editor.value, offset);
    const lineTop = line * metrics.lineHeight;
    const visibleHeight = Math.max(
        metrics.lineHeight,
        editor.clientHeight - metrics.paddingTop - metrics.paddingBottom
    );
    const viewTop = editor.scrollTop;

    if (lineTop < viewTop) {
        editor.scrollTop = lineTop;
    } else if (lineTop + metrics.lineHeight > viewTop + visibleHeight) {
        editor.scrollTop = lineTop + metrics.lineHeight - visibleHeight;
    }

    const lineText = editor.value.split('\n')[line] || '';
    const caretX = measureTextWidth(editor, lineText.slice(0, column));
    const visibleWidth = Math.max(
        1,
        editor.clientWidth - metrics.paddingLeft - metrics.paddingRight
    );

    if (caretX < editor.scrollLeft) {
        editor.scrollLeft = caretX;
    } else if (caretX > editor.scrollLeft + visibleWidth) {
        editor.scrollLeft = caretX - visibleWidth + metrics.paddingLeft;
    }
}
