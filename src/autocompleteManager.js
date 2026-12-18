// --- ES module imports
import { CoreArduinoProvider } from './coreArduinoProvider.js';
import { UserCodeProvider } from './userCodeProvider.js';
import { EnhancedDynamicLibraryProvider } from './EnhancedDynamicLibraryProvider.js';
import { CompletionProvider, expandSnippetBody } from './completionProvider.js';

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
        this.libraryProviderInitialized = false;

        this.completionProvider = new CompletionProvider({
            includeDefaultSnippets: options.includeDefaultSnippets,
            completionFiles: options.completionFiles,
            customCompletions: options.customCompletions
        });

        this.providers = [
            new CoreArduinoProvider(),
            new UserCodeProvider(),
            this.completionProvider
        ];

        this.libraryProvider = null;

        document.body.appendChild(this.container);

        this.initLibraryProvider();
    }

    async initLibraryProvider() {
        try {
            this.libraryProvider = new EnhancedDynamicLibraryProvider({
                platform: this.platform,
                capabilities: this.capabilities
            });
            this.providers.push(this.libraryProvider);

            await this.libraryProvider.init(this.resolveProjectPath());

            this.libraryProviderInitialized = true;
            console.log('Library provider initialized successfully');
        } catch (error) {
            console.warn('Failed to initialize library provider:', error);
            this.libraryProviderInitialized = true;
        }
    }

   check(code, editor) {
        const cursorPos = editor.selectionStart;
        const textBeforeCursor = code.substring(0, cursorPos);

        this.updateFromCode(code);

        // УЛУЧШЕННАЯ обработка для include
        const includeMatch = textBeforeCursor.match(/#include\s*[<"]?([^<">]*)$/);
        if (includeMatch) {
            console.log('Include directive detected');
            this.handleIncludeAutocomplete(textBeforeCursor, editor);
            return;
        }

        // Обычная обработка для методов и переменных
        const matches = textBeforeCursor.match(/([\w.]+\.\w*|\w+)$/);

        if (matches) {
            const currentWord = matches[0];
            console.log(`Current word: "${currentWord}"`);

            // ПОКАЗЫВАТЬ АВТОДОПОЛНЕНИЕ ВСЕГДА
            if (currentWord.length > 0) {
                this.show(currentWord, editor);
            } else {
                this.hide();
            }
        } else {
            this.hide();
        }
    }

handleIncludeAutocomplete(textBeforeCursor, editor) {
    const includeMatch = textBeforeCursor.match(/#include\s*[<"]?([^<">]*)$/);
    if (includeMatch) {
        const currentInclude = includeMatch[1] || '';
        console.log(`Include autocomplete for: "${currentInclude}"`);

        this.currentSuggestions = [];

        // Получаем подсказки от всех провайдеров
        this.providers.forEach(provider => {
            const suggestions = provider.getSuggestions(`#include ${currentInclude}`);
            console.log(`Provider ${provider.constructor.name} returned ${suggestions.length} suggestions`);

            // Фильтруем include подсказки
            const includeSuggestions = suggestions.filter(s =>
                s.type === 'include' &&
                s.matchText.toLowerCase().includes(currentInclude.toLowerCase())
            );

            console.log(`Filtered include suggestions:`, includeSuggestions);
            this.currentSuggestions.push(...includeSuggestions);
        });

        // Убираем дубликаты
        this.currentSuggestions = this.removeDuplicateSuggestions(this.currentSuggestions);
        console.log(`Final include suggestions: ${this.currentSuggestions.length}`);

        if (this.currentSuggestions.length > 0) {
            this.renderSuggestions(currentInclude);
            this.container.hidden = false;
            this.isVisible = true;
            this.positionContainer(editor);
        } else {
            console.log('No include suggestions found');
            this.hide();
        }
    } else {
        console.log('No include match found');
        this.hide();
    }
}

    updateFromCode(code) {
        this.providers.forEach(provider => {
            if (provider.updateFromCode) {
                provider.updateFromCode(code);
            }
        });
    }

    show(currentWord, editor) {
        this.currentSuggestions = [];
        console.log(`Showing suggestions for: "${currentWord}"`);

        if (currentWord.includes('.')) {
            const parts = currentWord.split('.');
            if (parts.length === 2) {
                const [objectName, methodPart] = parts;
                console.log(`Object: "${objectName}", Method part: "${methodPart}"`);
                this.currentSuggestions = this.getMethodSuggestions(objectName, methodPart);
            }
        } else {
            // Подсказки для переменных и функций
            this.providers.forEach(provider => {
                const suggestions = provider.getSuggestions(currentWord);
                // Фильтруем ненужные подсказки
                const filteredSuggestions = suggestions.filter(s =>
                    !s.type.includes('include') &&
                    s.matchText.toLowerCase().startsWith(currentWord.toLowerCase())
                );
                this.currentSuggestions.push(...filteredSuggestions);
            });
        }

        // Убираем дубликаты
        this.currentSuggestions = this.removeDuplicateSuggestions(this.currentSuggestions);
        this.sortSuggestions(currentWord);

        console.log(`Found ${this.currentSuggestions.length} suggestions`);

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
    console.log(`=== AUTCOMPLETE DEBUG ===`);
    console.log(`Searching methods for: ${objectName}.${methodPart}`);
    console.log(`Object name: "${objectName}", Method part: "${methodPart}"`);

    const suggestions = [];

    // 1. Проверяем встроенные объекты
    const coreProvider = this.providers.find(p => p instanceof CoreArduinoProvider);
    if (coreProvider && coreProvider.isBuiltInObject) {
        if (coreProvider.isBuiltInObject(objectName)) {
            const methods = coreProvider.getMethodSuggestions(objectName, methodPart);
            console.log(`Found ${methods.length} core methods for ${objectName}`);
            suggestions.push(...methods);
        }
    }

    // 2. Проверяем пользовательские переменные
    const userProvider = this.providers.find(p => p instanceof UserCodeProvider);
    if (userProvider) {
        const variableType = userProvider.getVariableType(objectName);
        console.log(`Variable ${objectName} type: ${variableType}`);

        if (variableType) {
            if (variableType === 'String') {
                const stringMethods = coreProvider.getMethodSuggestions('String', methodPart);
                suggestions.push(...stringMethods);
                console.log(`Found ${stringMethods.length} String methods`);
            } else {
                console.log(`Variable ${objectName} is of type: ${variableType}`);

                // Ищем методы в библиотечном провайдере для конкретного типа
                const dynamicProvider = this.providers.find(p => p instanceof EnhancedDynamicLibraryProvider);
                if (dynamicProvider) {
                    const methods = dynamicProvider.getMethodSuggestions(variableType, methodPart);
                    console.log(`Found ${methods.length} library methods for class ${variableType}`);
                    suggestions.push(...methods);
                }
            }
        }
    }

    // 3. Проверяем библиотечные классы напрямую
    const dynamicProvider = this.providers.find(p => p instanceof EnhancedDynamicLibraryProvider);
    if (dynamicProvider && dynamicProvider.isLibraryClass) {
        if (dynamicProvider.isLibraryClass(objectName)) {
            const libraryName = dynamicProvider.getClassLibrary(objectName);
            console.log(`Class ${objectName} belongs to library: ${libraryName}`);

            const methods = dynamicProvider.getMethodSuggestions(objectName, methodPart);
            console.log(`Found ${methods.length} direct library methods for ${objectName}`);
            suggestions.push(...methods);
        }
    }

    console.log(`Total suggestions for ${objectName}.${methodPart}: ${suggestions.length}`);
    console.log(`=== END DEBUG ===`);

    return suggestions;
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
        const snippet = this.completionProvider.getSnippetByPrefix(word);
        if (!snippet) return false;
        const suggestion = this.completionProvider.getSuggestionForSnippet(snippet);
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

            console.log(`Applying suggestion: ${suggestion.insertText} for word: ${currentWord}`);

            // ОСОБАЯ ОБРАБОТКА ДЛЯ INCLUDE
            if (suggestion.type === 'include') {
                this.applyIncludeSuggestion(editor, suggestion, textBeforeCursor, textAfterCursor, cursorPos);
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

        // НОВЫЙ МЕТОД для обработки include подсказок
        applyIncludeSuggestion(editor, suggestion, textBeforeCursor, textAfterCursor, cursorPos) {
            console.log('Applying include suggestion:', suggestion);

            // Ищем начало директивы include
            const includeMatch = textBeforeCursor.match(/(#include\s*[<"][^<">]*)$/);

            if (includeMatch) {
                // Заменяем всю директиву include
                const includeStart = cursorPos - includeMatch[1].length;
                editor.value = textBeforeCursor.substring(0, includeStart) +
                              suggestion.insertText +
                              textAfterCursor;

                editor.selectionStart = editor.selectionEnd = includeStart + suggestion.insertText.length;
            } else {
                // Если не нашли полную директиву, ищем только #include
                const hashIncludeMatch = textBeforeCursor.match(/(#include\s*)$/);
                if (hashIncludeMatch) {
                    const includeStart = cursorPos - hashIncludeMatch[1].length;
                    editor.value = textBeforeCursor.substring(0, includeStart) +
                                  suggestion.insertText +
                                  textAfterCursor;

                    editor.selectionStart = editor.selectionEnd = includeStart + suggestion.insertText.length;
                } else {
                    // Fallback: вставляем в текущую позицию
                    editor.value = textBeforeCursor + suggestion.insertText + textAfterCursor;
                    editor.selectionStart = editor.selectionEnd = cursorPos + suggestion.insertText.length;
                }
            }

            this.refreshEditor();
            this.hide();
            editor.focus();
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
        this.providers.forEach((provider) => provider.destroy?.());
        this.providers = [];
        this.libraryProvider = null;
        this.completionProvider = null;
    }
}

