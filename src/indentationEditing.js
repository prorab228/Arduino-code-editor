// Общие правила отступов и работы Tab/Shift+Tab. Конкретный язык сообщает
// через shouldIndentAfterLine, когда после Enter нужно добавить ещё один
// уровень. Алгоритм не зависит от Arduino-разбора и работает с пробельными
// отступами; его также использует TabManager для C++-подобных языков.
export class IndentationEditingStrategy {
    constructor(options = {}) {
        const indentSize = Number(options.indentSize);
        const fallback = Number(options.defaultIndentSize) || 4;
        this.indentSize = Number.isFinite(indentSize) && indentSize > 0
            ? Math.min(8, Math.trunc(indentSize))
            : Math.min(8, Math.trunc(fallback));
        this.indentString = ' '.repeat(this.indentSize);
        this.shouldIndentAfterLine = typeof options.shouldIndentAfterLine === 'function'
            ? options.shouldIndentAfterLine
            : () => false;
    }

    handleEnterKey(editor) {
        const value = editor.value;
        const start = editor.selectionStart;
        const end = editor.selectionEnd;
        const before = value.slice(0, start);
        const after = value.slice(end);
        const lineStart = before.lastIndexOf('\n') + 1;
        const currentLine = before.slice(lineStart);
        const baseIndent = (currentLine.match(/^[ \t]*/) || [''])[0];
        const extraIndent = this.shouldIndentAfterLine({
            textBeforeCursor: before,
            currentLine,
            baseIndent
        }) ? this.indentString : '';
        const insertion = '\n' + baseIndent + extraIndent;

        editor.value = before + insertion + after;
        editor.selectionStart = editor.selectionEnd = start + insertion.length;
        return true;
    }

    getExtraIndent(context = {}) {
        return this.shouldIndentAfterLine({
            textBeforeCursor: context.textBeforeCursor || '',
            currentLine: context.currentLine || '',
            baseIndent: context.baseIndent || ''
        }) ? this.indentString : '';
    }

    handleSelectionTab(editor, isShiftTab = false) {
        const value = editor.value;
        const start = editor.selectionStart;
        const end = editor.selectionEnd;
        const lines = value.split('\n');

        if (start === end && !isShiftTab) {
            editor.value = value.slice(0, start) + this.indentString + value.slice(end);
            editor.selectionStart = editor.selectionEnd = start + this.indentString.length;
            return true;
        }

        const lineIndexAt = (offset) => value.slice(0, offset).split('\n').length - 1;
        const lineStartOffset = (lineIndex) => {
            let offset = 0;
            for (let i = 0; i < lineIndex; i++) offset += lines[i].length + 1;
            return offset;
        };
        const startLine = lineIndexAt(start);

        if (start === end && isShiftTab) {
            const line = lines[startLine];
            const prefix = (line.match(/^[ \t]*/) || [''])[0];
            if (!prefix) return false;

            const removeCount = line.startsWith(this.indentString)
                ? this.indentString.length
                : Math.min(this.indentSize, prefix.length);
            lines[startLine] = line.slice(removeCount);
            editor.value = lines.join('\n');
            editor.selectionStart = editor.selectionEnd = Math.max(
                lineStartOffset(startLine),
                start - removeCount
            );
            return true;
        }

        let endLine = lineIndexAt(end);
        // Выделение, закончившееся в начале следующей строки, не должно
        // менять отступ у этой следующей строки.
        if (end > start && endLine > startLine && end === lineStartOffset(endLine)) {
            endLine--;
        }

        let deltaAtStart = 0;
        let totalDelta = 0;
        let changed = false;

        for (let i = startLine; i <= endLine; i++) {
            const line = lines[i];
            let delta = 0;

            if (isShiftTab) {
                if (!line.trim()) continue;
                let removeCount = 0;
                if (line.startsWith(this.indentString)) {
                    removeCount = this.indentString.length;
                } else {
                    const prefix = (line.match(/^[ \t]*/) || [''])[0];
                    removeCount = Math.min(this.indentSize, prefix.length);
                }
                if (removeCount > 0) {
                    lines[i] = line.slice(removeCount);
                    delta = -removeCount;
                }
            } else if (line.length > 0) {
                lines[i] = this.indentString + line;
                delta = this.indentString.length;
            }

            if (delta !== 0) {
                changed = true;
                totalDelta += delta;
                if (i === startLine) deltaAtStart = delta;
            }
        }

        if (!changed) return false;

        editor.value = lines.join('\n');
        const newStart = Math.max(0, start + deltaAtStart);
        editor.selectionStart = newStart;
        editor.selectionEnd = Math.max(newStart, end + totalDelta);
        return true;
    }
}
