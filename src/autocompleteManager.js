// Общий менеджер окна подсказок. Поиск подсказок и правила их применения
// делегируются стратегии выбранного языкового профиля.
import { expandSnippetBody } from './completionProvider.js';
import { getLanguageProfile } from './languages/index.js';

export class AutocompleteManager {
    constructor(options = {}) {
        this.editor = options.editor || null;
        this.onRefresh = typeof options.onRefresh === 'function' ? options.onRefresh : null;
        this.onChange = typeof options.onChange === 'function' ? options.onChange : null;
        this.resolveProjectPath = typeof options.resolveProjectPath === 'function'
            ? options.resolveProjectPath
            : () => '.';
        this.platform = options.platform || null;
        this.capabilities = options.capabilities || null;
        this.container = this.createContainer();
        this.isVisible = false;
        this.selectedIndex = 0;
        this.currentSuggestions = [];
        this.profile = options.profile || getLanguageProfile(options.language || 'arduino');
        this.completion = this.profile.createCompletion({
            ...options,
            profile: this.profile
        });
        // Открыто для диагностики и обратной совместимости. Сам менеджер
        // не зависит от конкретных классов провайдеров.
        this.providers = this.completion.providers || [];

        document.body.appendChild(this.container);
    }

   check(code, editor) {
        const cursorPos = editor.selectionStart;
        const textBeforeCursor = code.substring(0, cursorPos);

        this.updateFromCode(code);
        const result = this.completion.getSuggestionsAtCursor?.(textBeforeCursor, editor) || null;
        const suggestions = Array.isArray(result?.suggestions) ? result.suggestions : [];
        if (suggestions.length === 0) {
            this.hide();
            return;
        }

        const query = String(result.query ?? '');
        this.currentSuggestions = this.removeDuplicateSuggestions(suggestions.slice());
        this.sortSuggestions(query);
        this.renderSuggestions(query);
        this.container.hidden = false;
        this.isVisible = true;
        this.positionContainer(editor);
    }

    updateFromCode(code) {
        this.completion.updateFromCode?.(code);
    }

    show(currentWord, editor) {
        const suggestions = this.completion.getWordSuggestions?.(currentWord, editor) || [];
        this.currentSuggestions = this.removeDuplicateSuggestions(suggestions.slice());
        this.sortSuggestions(currentWord);

        if (this.currentSuggestions.length === 0) {
            this.hide();
            return;
        }

        this.renderSuggestions(currentWord);
        this.container.hidden = false;
        this.isVisible = true;
        this.positionContainer(editor);
    }

    getMethodSuggestions(objectName, methodPart) {
        return this.completion.getMemberSuggestions?.(objectName, methodPart) || [];
    }

    removeDuplicateSuggestions(suggestions) {
        const seen = new Set();
        return suggestions.filter(suggestion => {
            const key = `${suggestion.matchText}-${suggestion.displayText}-${suggestion.insertText}`;
            if (seen.has(key)) {
                return false;
            }
            seen.add(key);
            return true;
        });
    }

    sortSuggestions(currentWord) {
        const query = String(currentWord ?? '').toLowerCase();
        const rank = (suggestion) => {
            const exact = suggestion.matchText.toLowerCase() === query;
            if (suggestion.type === 'snippet') return exact ? 0 : 1;
            if (suggestion.type === 'custom') return exact ? 2 : 3;
            return 4;
        };

        this.currentSuggestions.sort((a, b) => rank(a) - rank(b));
    }

    tryExpandSnippet(editor) {
        const word = this.getCurrentWord();
        if (!word || word.includes('.')) return false;
        const snippet = this.completion.getSnippetByPrefix?.(word);
        if (!snippet) return false;
        const suggestion = this.completion.getSuggestionForSnippet?.(snippet);
        if (!suggestion) return false;
        this.applySuggestion(suggestion, word);
        return true;
    }

    renderSuggestions(currentWord) {
        this.container.innerHTML = '';
        this.selectedIndex = 0;

        this.currentSuggestions.forEach((suggestion, index) => {
            const item = this.createSuggestionItem(suggestion, index, currentWord);
            this.container.appendChild(item);
        });

        this.scrollToSelected();
    }

    createSuggestionItem(suggestion, index, currentWord) {
        const item = document.createElement('div');
        item.className = 'autocomplete-item';
        if (index === this.selectedIndex) item.classList.add('is-selected');
        item.dataset.type = suggestion.type;
        item.dataset.index = index;

        const content = document.createElement('div');
        content.className = 'suggestion-content';
        const main = document.createElement('div');
        main.className = 'suggestion-main';
        const text = document.createElement('span');
        text.className = 'suggestion-text';
        text.textContent = suggestion.displayText;
        main.appendChild(text);

        if (suggestion.detail) {
            const detail = document.createElement('span');
            detail.className = 'suggestion-detail';
            detail.textContent = suggestion.detail;
            detail.title = suggestion.detail;
            main.appendChild(detail);
        }

        const typeLabel = document.createElement('span');
        typeLabel.className = 'autocomplete-type';
        typeLabel.textContent = suggestion.typeLabel;
        content.append(main, typeLabel);
        item.appendChild(content);

        item.addEventListener('mouseenter', () => {
            this.selectIndex(index);
        });

        item.addEventListener('click', () => {
            this.applySuggestion(suggestion, currentWord);
        });

        return item;
    }

        applySuggestion(suggestion, currentWord) {
            const editor = this.editor;
            if (!editor) return;

            const cursorPos = editor.selectionStart;
            const textBeforeCursor = editor.value.substring(0, cursorPos);
            const textAfterCursor = editor.value.substring(cursorPos);

            // Языковой профиль может сам применить нестандартную подстановку:
            // например, Arduino заменяет директиву #include целиком.
            if (this.completion.applySuggestion?.({
                suggestion,
                currentWord,
                editor,
                textBeforeCursor,
                textAfterCursor,
                cursorPos
            })) {
                this.refreshEditor();
                this.hide();
                editor.focus();
                return;
            }

            let insertText = suggestion.insertText;
            let snippetCursor = null;
            if (suggestion.isSnippet) {
                const expanded = expandSnippetBody(insertText);
                insertText = expanded.text;
                snippetCursor = expanded.cursor;
            }

            const cursorAfterInsert = (offset) => snippetCursor !== null
                ? offset + snippetCursor
                : offset + insertText.length + (suggestion.cursorOffset || 0);

            if (currentWord.includes('.')) {
                const dotPos = textBeforeCursor.lastIndexOf('.');
                if (dotPos !== -1) {
                    editor.value = textBeforeCursor.substring(0, dotPos + 1) +
                                   insertText +
                                   textAfterCursor;
                    const newCursorPos = cursorAfterInsert(dotPos + 1);
                    editor.selectionStart = editor.selectionEnd = newCursorPos;

                    this.refreshEditor();
                    this.hide();
                    editor.focus();
                    return;
                }
            }

            const wordStart = textBeforeCursor.search(
                new RegExp('\\b' + this.escapeRegExp(currentWord) + '\\b$')
            );
            const insertionStart = wordStart !== -1 ? wordStart : cursorPos;

            if (suggestion.isSnippet) {
                const lineStart = textBeforeCursor.lastIndexOf('\n') + 1;
                const baseIndent = (textBeforeCursor.slice(lineStart).match(/^[ \t]*/) || [''])[0];
                const indented = this.indentSnippetText(insertText, snippetCursor, baseIndent);
                insertText = indented.text;
                snippetCursor = indented.cursor;
            }

            editor.value = textBeforeCursor.substring(0, insertionStart) +
                           insertText +
                           textAfterCursor;

            const newCursorPos = snippetCursor !== null
                ? insertionStart + snippetCursor
                : insertionStart + insertText.length + (suggestion.cursorOffset || 0);
            editor.selectionStart = editor.selectionEnd = newCursorPos;

            this.refreshEditor();
            this.hide();
            editor.focus();
        }

        indentSnippetText(text, cursor, baseIndent) {
            if (!baseIndent || !text.includes('\n')) return { text, cursor };
            const newlinesBeforeCursor = (text.slice(0, cursor).match(/\n/g) || []).length;
            return {
                text: text.replace(/\n/g, `\n${baseIndent}`),
                cursor: cursor + newlinesBeforeCursor * baseIndent.length
            };
        }

    refreshEditor() {
        // onChange — современный путь: уведомляет хост и историю редактора.
        // onRefresh оставлен для автономного использования менеджера.
        if (this.onChange) this.onChange();
        else if (this.onRefresh) this.onRefresh();
    }

    getTextWidth(editor, text) {
        if (!this.measureCanvas) {
            this.measureCanvas = document.createElement('canvas');
            this.measureContext = this.measureCanvas.getContext('2d');
        }

        const style = window.getComputedStyle(editor);
        if (!this.measureContext) {
            return (parseFloat(style.fontSize) || 14) * 0.55 * text.length;
        }

        this.measureContext.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        return this.measureContext.measureText(String(text).replace(/\t/g, '    ')).width;
    }

    positionContainer(editor) {
        if (!editor) return;

        const cursorPos = editor.selectionStart;
        const textBeforeCursor = editor.value.substring(0, cursorPos);
        const lines = textBeforeCursor.split('\n');
        const currentLine = lines[lines.length - 1] || '';

        const editorRect = editor.getBoundingClientRect();
        const style = window.getComputedStyle(editor);

        // Ширина моноширинного символа зависит от шрифта и масштаба,
        // поэтому измеряем её, а не подставляем константу.
        const cursorX = this.getTextWidth(editor, currentLine) - editor.scrollLeft;
        const lineHeight = parseFloat(style.lineHeight) || 20;

        const cursorY = (lines.length - 1) * lineHeight - editor.scrollTop;

        let left = editorRect.left + cursorX + (parseFloat(style.paddingLeft) || 0);
        let top = editorRect.top + cursorY + (parseFloat(style.paddingTop) || 0) + lineHeight;

        this.container.hidden = false;
        const containerRect = this.container.getBoundingClientRect();
        const containerWidth = containerRect.width || 280;
        const containerHeight = containerRect.height || 300;

        const windowWidth = window.innerWidth;
        const windowHeight = window.innerHeight;

        if (left + containerWidth > windowWidth) {
            left = Math.max(10, windowWidth - containerWidth - 10);
        }

        if (top + containerHeight > windowHeight) {
            const aboveCursor = top - containerHeight - lineHeight;
            if (aboveCursor >= 10) {
                top = aboveCursor;
            } else {
                top = windowHeight - containerHeight - 10;
            }
        }

        if (left < 10) left = 10;
        if (top < 10) top = 10;

        this.container.style.setProperty('--autocomplete-left', `${left}px`);
        this.container.style.setProperty('--autocomplete-top', `${top}px`);
    }

    selectNext() {
        if (this.currentSuggestions.length === 0) return;
        this.selectedIndex = (this.selectedIndex + 1) % this.currentSuggestions.length;
        this.updateSelection();
        this.scrollToSelected();
    }

    selectPrevious() {
        if (this.currentSuggestions.length === 0) return;
        this.selectedIndex = this.selectedIndex > 0
            ? this.selectedIndex - 1
            : this.currentSuggestions.length - 1;
        this.updateSelection();
        this.scrollToSelected();
    }

    selectIndex(index) {
        if (index >= 0 && index < this.currentSuggestions.length) {
            this.selectedIndex = index;
            this.updateSelection();
        }
    }

    updateSelection() {
        const items = this.container.querySelectorAll('.autocomplete-item');
        items.forEach((item, index) => {
            item.classList.toggle('is-selected', index === this.selectedIndex);
        });
    }

    scrollToSelected() {
        const items = this.container.querySelectorAll('.autocomplete-item');
        if (items[this.selectedIndex]) {
            items[this.selectedIndex].scrollIntoView({
                block: 'nearest',
                behavior: 'smooth'
            });
        }
    }

    applySelected() {
        if (!this.isVisible || this.currentSuggestions.length === 0) return;

        if (this.selectedIndex >= this.currentSuggestions.length) {
            this.selectedIndex = this.currentSuggestions.length - 1;
        }

        if (this.selectedIndex < 0) {
            this.selectedIndex = 0;
        }

        const suggestion = this.currentSuggestions[this.selectedIndex];
        const currentWord = this.getCurrentWord();
        this.applySuggestion(suggestion, currentWord);
    }

    getCurrentWord() {
        const editor = this.editor;
        if (!editor) return '';

        const cursorPos = editor.selectionStart;
        const textBeforeCursor = editor.value.substring(0, cursorPos);
        if (this.completion.getCurrentWord) {
            return this.completion.getCurrentWord(textBeforeCursor);
        }
        const matches = textBeforeCursor.match(/([\w.]+\.\w*|\w*)$/);
        return matches ? matches[0] : '';
    }

    escapeRegExp(string) {
        return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    hide() {
        this.container.hidden = true;
        this.isVisible = false;
        this.currentSuggestions = [];
        this.selectedIndex = 0;
    }

    createContainer() {
        const container = document.createElement('div');
        container.className = 'autocomplete-container';
        container.hidden = true;
        return container;
    }

    destroy() {
        this.hide();
        this.container.remove();
        this.completion?.destroy?.();
        this.providers = [];
        this.completion = null;
    }
}
