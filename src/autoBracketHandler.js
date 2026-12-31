// Автозакрытие скобок и кавычек. Не зависит от приложения: после изменения
// текста вызывается переданный refresh, чтобы редактор обновил подсветку.
const DEFAULT_PAIRS = {
    '(': ')',
    '[': ']',
    '{': '}',
    '"': '"',
    "'": "'",
    '`': '`'
};

const DEFAULT_BACKSPACE_PAIRS = {
    '(': ')',
    '[': ']',
    '{': '}',
    '"': '"',
    "'": "'"
};

export class AutoBracketHandler {
    constructor(options = {}) {
        this.refresh = typeof options.refresh === 'function' ? options.refresh : null;
        // Профиль может исключить, например, обратные кавычки, которых нет
        // в Python. Без настроек сохраняется прежний набор Arduino.
        this.pairs = options.pairs ? { ...options.pairs } : { ...DEFAULT_PAIRS };
        this.backspacePairs = options.backspacePairs
            ? { ...options.backspacePairs }
            : { ...DEFAULT_BACKSPACE_PAIRS };
    }

    autoCloseBrackets(e) {
        const editor = e.target;
        const cursorPos = editor.selectionStart;
        const value = editor.value;

        const insertedChar = e.data;

        if (insertedChar && this.pairs[insertedChar]) {
            const closingChar = this.pairs[insertedChar];
            const nextChar = value[cursorPos];

            // Проверяем, что следующий символ не такой же (чтобы не дублировать)
            if (nextChar !== closingChar) {
                // Вставляем закрывающий символ
                editor.value = value.substring(0, cursorPos) +
                              closingChar +
                              value.substring(cursorPos);

                // Возвращаем курсор между скобками
                editor.selectionStart = cursorPos;
                editor.selectionEnd = cursorPos;
            }

            // Вызывается из input-обработчика редактора: после возврата
            // CodeEditor.refresh() обновит подсветку, нумерацию и проверки.
        }
    }

    autoCloseBlocks(editor, blockType) {
        const cursorPos = editor.selectionStart;
        const value = editor.value;

        let openChar, closeChar;

        switch (blockType) {
            case 'curly':
                openChar = '{';
                closeChar = '}';
                break;
            case 'paren':
                openChar = '(';
                closeChar = ')';
                break;
            case 'bracket':
                openChar = '[';
                closeChar = ']';
                break;
            default:
                return;
        }

        // Проверяем, есть ли уже закрывающий символ
        const nextChar = value[cursorPos];
        if (nextChar !== closeChar) {
            editor.value = value.substring(0, cursorPos) +
                          closeChar +
                          value.substring(cursorPos);

            // Возвращаем курсор между скобками
            editor.selectionStart = editor.selectionEnd = cursorPos;
        }

        if (this.refresh) {
            this.refresh();
        }
    }

    handleBackspace(e) {
        const editor = e.target;
        const cursorPos = editor.selectionStart;
        const value = editor.value;

        // Проверяем, удаляем ли мы парную скобку
        if (cursorPos > 0 && cursorPos < value.length) {
            const prevChar = value[cursorPos - 1];
            const nextChar = value[cursorPos];

            if (this.backspacePairs[prevChar] === nextChar) {
                // Удаляем обе скобки
                editor.value = value.substring(0, cursorPos - 1) +
                              value.substring(cursorPos + 1);
                editor.selectionStart = editor.selectionEnd = cursorPos - 1;
                e.preventDefault();
                if (this.refresh) {
                    this.refresh();
                }
            }
        }
    }
}
