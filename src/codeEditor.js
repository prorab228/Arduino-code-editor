// --- ES module imports
import { AutocompleteManager } from './autocompleteManager.js';
import { TabManager } from './tabManager.js';
import { ErrorHighlighter } from './ErrorHighlighter.js';
import { AutoBracketHandler } from './autoBracketHandler.js';

const resolveElement = (target, fallbackSelector) => {
    if (target === null || target === false) return null;
    if (target) {
        return typeof target === 'string' ? document.querySelector(target) : target;
    }
    return fallbackSelector ? document.querySelector(fallbackSelector) : null;
};

// Редактор кода Arduino: подсветка, номера строк, автодополнение и проверки.
// Хост передаёт DOM-элементы и (при необходимости) платформенный адаптер.
export class CodeEditor {
    constructor(options = {}) {
        this.options = options;
        this.editor = resolveElement(options.editor, '#codeEditor');
        this.preview = resolveElement(options.preview, '#codeEditorPreview');
        this.statusBar = options.statusBar === null || options.statusBar === false
            ? null
            : resolveElement(options.statusBar, '#error-status-bar');

        if (!this.editor) {
            throw new Error('CodeEditor: textarea element is required');
        }

        this.language = options.language || 'arduino';
        this.highlighter = typeof options.highlight === 'function' ? options.highlight : null;
        this.alert = typeof options.alert === 'function' ? options.alert : null;
        this.platform = options.platform || null;
        this.capabilities = options.capabilities || null;
        this.resolveProjectPath = typeof options.resolveProjectPath === 'function'
            ? options.resolveProjectPath
            : () => '.';
        this.useAutoBrackets = options.autoBrackets !== false;
        this.initialValue = options.initialValue ?? options.value ?? null;
        this.showErrors = options.showErrors !== false;
        this.showStatusBar = options.showStatusBar !== false;
        this.highlightedLine = null;

        this._initialized = false;
        this._abortController = null;
        this._mountNodes = [];
        this._activeLineOverlay = null;
    }

    init() {
        if (this._initialized) return this;

        this.ensurePreview();
        this.autoBracket = this.useAutoBrackets
            ? new AutoBracketHandler({ refresh: () => this.refresh() })
            : null;
        this.autocomplete = new AutocompleteManager({
            editor: this.editor,
            onRefresh: () => this.refresh(),
            resolveProjectPath: this.resolveProjectPath,
            platform: this.platform,
            capabilities: this.capabilities
        });
        this.tabManager = new TabManager();
        this.errorHighlighter = new ErrorHighlighter({
            statusBar: this.statusBar,
            alert: this.alert,
            showErrors: this.showErrors
        });
        this.currentErrorIndex = 0;
        this.lineNumbers = this.createLineNumbers();
        this._abortController = new AbortController();

        this.setupEditor();
        this.setupEventListeners();
        this.setupErrorHighlighting();
        this.applyStatusBarVisibility();

        if (this.initialValue !== null) {
            this.editor.value = this.initialValue;
        }
        this.refresh();
        this._initialized = true;
        console.log('CodeEditor initialized');
        return this;
    }

    ensurePreview() {
        if (this.preview) return;
        const host = this.editor.parentNode;
        if (!host) {
            throw new Error('CodeEditor: editor must be inside a container');
        }
        this.preview = document.createElement('pre');
        this.preview.className = 'code-editor-preview';
        host.appendChild(this.preview);
    }

    setupEditor() {
        const wrapper = this.editor.parentNode;
        if (wrapper && !wrapper.classList.contains('code-editor-wrapper')) {
            wrapper.classList.add('code-editor-wrapper');
        }
        this.editor.classList.add('code-editor-input');
        this.preview.classList.add('code-editor-preview');

        if (!wrapper.querySelector('.line-numbers')) {
            wrapper.insertBefore(this.lineNumbers, this.editor);
        }

        this.updateLineNumbers();
    }


    createLineNumbers() {
        const lineNumbers = document.createElement('div');
        lineNumbers.className = 'line-numbers';
        return lineNumbers;
    }

    updateLineNumbers() {
        if (!this.editor || !this.lineNumbers) return;

        // Номера строк должны иметь ровно те же метрики, что и текст редактора.
        // Иначе строки расходятся по вертикали тем сильнее, чем ниже строка.
        const editorStyle = window.getComputedStyle(this.editor);
        this.lineNumbers.style.fontSize = editorStyle.fontSize;
        this.lineNumbers.style.lineHeight = editorStyle.lineHeight;

        const lines = this.editor.value.split('\n');
        const lineCount = lines.length;

        let numbersHTML = '';
        for (let i = 1; i <= lineCount; i++) {
            numbersHTML += `<div class="line-number" data-line="${i}">${i}</div>`;
        }

        this.lineNumbers.innerHTML = numbersHTML;
        this.syncLineNumbersScroll();
        this.scheduleLineNumbersSync();
        this.updateActiveLine();
    }

    scheduleLineNumbersSync() {
        clearTimeout(this._lineSyncTimer);
        // Пересчитываем после отрисовки: полоса прокрутки textarea
        // может появиться уже после обновления текста.
        this._lineSyncTimer = setTimeout(() => this.syncLineNumbersScroll(), 0);
    }

    syncLineNumbersScroll() {
        if (!this.lineNumbers || !this.editor) return;

        // Горизонтальная полоса прокрутки textarea уменьшает его clientHeight;
        // подгоняем высоту колонки, чтобы пределы прокрутки совпадали.
        if (this.editor.clientHeight > 0) {
            this.lineNumbers.style.height = `${this.editor.clientHeight}px`;
        }
        this.lineNumbers.scrollTop = this.editor.scrollTop;
    }

    setupEventListeners() {
        const signal = this._abortController.signal;

        // Обработка ввода
        this.editor.addEventListener('input', (e) => {
            // Автозакрытие меняет значение редактора и не порождает новый input,
            // поэтому проверки и нумерация должны видеть уже итоговый текст.
            if (this.autoBracket) {
                this.autoBracket.autoCloseBrackets(e);
            }
            this.handleInput(this.editor.value);
        }, { signal });

        // Синхронизация скролла
        this.editor.addEventListener('scroll', () => {
            this.preview.scrollTop = this.editor.scrollTop;
            this.preview.scrollLeft = this.editor.scrollLeft;
            this.preview.style.height = this.editor.offsetHeight + 'px';
            this.preview.style.width = this.editor.offsetWidth + 'px';
            this.syncLineNumbersScroll();
            this.syncActiveLineScroll();
        }, { signal });

        // Также синхронизируем в обратную сторону (на всякий случай)
        this.preview.addEventListener('scroll', () => {
            this.editor.scrollTop = this.preview.scrollTop;
            this.editor.scrollLeft = this.preview.scrollLeft;
        }, { signal });

        // Обработка клавиш
        this.editor.addEventListener('keydown', (e) => {
            this.handleKeyDown(e);
        }, { signal });

        // Обновление номеров строк при изменении размера
        window.addEventListener('resize', () => {
            this.updateLineNumbers();
        }, { signal });

        document.addEventListener('click', (e) => {
            if (!this.editor.contains(e.target) &&
                this.autocomplete.container &&
                !this.autocomplete.container.contains(e.target)) {
                this.autocomplete.hide();
            }
        }, { signal });

        // Обработка Backspace для авто-закрытия
        this.editor.addEventListener('keydown', (e) => {
            if (e.key === 'Backspace' && this.autoBracket) {
                this.autoBracket.handleBackspace(e);
            }
        }, { signal });

        // Горячие клавиши для навигации по ошибкам
        document.addEventListener('keydown', (e) => {
            if (e.ctrlKey && e.key === '.') {
                e.preventDefault();
                if (e.shiftKey) {
                    this.navigateToPreviousError();
                } else {
                    this.navigateToNextError();
                }
            }

            // Дебаггинг ошибок
            if (e.ctrlKey && e.shiftKey && e.key === 'D') {
                e.preventDefault();
                this.errorHighlighter.debugErrors(this.editor.value);
            }
        }, { signal });

        // Клик по номеру строки для навигации
        this.lineNumbers.addEventListener('click', (e) => {
            if (e.target.classList.contains('line-number')) {
                const lineNumber = parseInt(e.target.dataset.line);
                this.navigateToLine(lineNumber);
            }
        }, { signal });
    }

    navigateToLine(lineNumber) {
        const lines = this.editor.value.split('\n');
        let position = 0;

        for (let i = 0; i < lineNumber - 1; i++) {
            position += lines[i].length + 1;
        }

        this.editor.focus();
        this.editor.setSelectionRange(position, position);

        // Прокручиваем к строке
        const lineHeight = this.getLineHeight();
        const visibleLines = Math.floor(this.editor.clientHeight / lineHeight);
        const targetLine = Math.max(0, lineNumber - Math.floor(visibleLines / 2));

        this.editor.scrollTop = targetLine * lineHeight;
    }

    setupErrorHighlighting() {
        this.debouncedErrorCheck = this.debounce((code) => {
            if (!this._initialized) return;
            if (this.editor) {
                this.errorHighlighter.highlightErrors(code, this.editor);
                this.highlightErrorLines();
            }
        }, 500);

        this.editor.addEventListener('input', () => {
            this.debouncedErrorCheck(this.editor.value);
        }, { signal: this._abortController.signal });

        // Первоначальная проверка
        setTimeout(() => {
            if (this._initialized) this.debouncedErrorCheck(this.editor.value);
        }, 1000);
    }

    highlightErrorLines() {
        if (!this.lineNumbers) return;
        const lineNumbers = this.lineNumbers.querySelectorAll('.line-number');
        lineNumbers.forEach(lineNumber => {
            lineNumber.classList.remove('error-line', 'warning-line', 'info-line');
        });

        if (!this.showErrors) return;

        const issues = this.errorHighlighter.currentIssues || [];
        const issuesByLine = {};

        issues.forEach(issue => {
            if (!issuesByLine[issue.line]) {
                issuesByLine[issue.line] = [];
            }
            issuesByLine[issue.line].push(issue);
        });

        Object.keys(issuesByLine).forEach(lineNumber => {
            const lineIssues = issuesByLine[lineNumber];
            const highestSeverity = this.getHighestSeverity(lineIssues);
            const lineElement = this.lineNumbers.querySelector(`.line-number[data-line="${lineNumber}"]`);

            if (lineElement) {
                lineElement.classList.add(`${highestSeverity}-line`);
            }
        });
    }

    getHighestSeverity(issues) {
        const severities = { error: 3, warning: 2, info: 1 };
        return issues.reduce((highest, issue) => {
            return severities[issue.severity] > severities[highest] ? issue.severity : highest;
        }, 'info');
    }

    handleInput(code) {
        this.highlightCode(code);
        console.log('Checking autocomplete...', code);
        this.autocomplete.check(code, this.editor);
        this.updateLineNumbers();
        this.debouncedErrorCheck(code);

        // Принудительно обновляем маркеры ошибок
        if (this.errorHighlighter) {
            setTimeout(() => {
                this.errorHighlighter.updateMarkerPositions(this.editor);
            }, 50);
        }
    }

    handleKeyDown(e) {
        const handledKeys = ['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab'];

        if (this.autocomplete.isVisible && handledKeys.includes(e.key)) {
            e.preventDefault();
            e.stopPropagation();
        }

        switch (e.key) {
            case 'Tab':
                if (this.autocomplete.isVisible) {
                    this.autocomplete.applySelected();
                } else {
                    e.preventDefault();
                    this.tabManager.handleSelectionTab(this.editor, e.shiftKey);

                    this.highlightCode(this.editor.value);
                    this.updateLineNumbers();
                    this.debouncedErrorCheck(this.editor.value);
                }
                break;

            case 'z':
                if (e.ctrlKey) {
                    e.preventDefault();
                    this.handleUndo();
                }
                break;

            case 'y':
                if (e.ctrlKey) {
                    e.preventDefault();
                    this.handleRedo();
                }
                break;

            case 'Enter':
                if (this.autocomplete.isVisible) {
                    this.autocomplete.applySelected();
                } else {
                    e.preventDefault();
                    if (this.tabManager.handleEnterKey(this.editor)) {
                        this.highlightCode(this.editor.value);
                        this.updateLineNumbers();
                        this.debouncedErrorCheck(this.editor.value);
                    }
                }
                break;

            case 'ArrowDown':
                if (this.autocomplete.isVisible) {
                    this.autocomplete.selectNext();
                }
                break;

            case 'ArrowUp':
                if (this.autocomplete.isVisible) {
                    this.autocomplete.selectPrevious();
                }
                break;

            case 'Escape':
                if (this.autocomplete.isVisible) {
                    this.autocomplete.hide();
                } else {
                    // Снимаем выделение
                    const cursorPos = this.editor.selectionEnd;
                    this.editor.selectionStart = cursorPos;
                    this.editor.selectionEnd = cursorPos;
                    e.preventDefault();
                }
                break;

            case ' ':
                if (e.ctrlKey && !this.autocomplete.isVisible) {
                    e.preventDefault();
                    const currentWord = this.autocomplete.getCurrentWord();
                    if (currentWord) {
                        this.autocomplete.show(currentWord, this.editor);
                    } else {
                        this.autocomplete.show('', this.editor);
                    }
                }
                break;
        }
    }

    navigateToNextError() {
        if (!this.editor) return;
        const results = this.errorHighlighter.errorChecker.checkCode(this.editor.value);
        this.errorHighlighter.navigateToNextIssue(results.errors, this.editor);
    }

    navigateToPreviousError() {
        if (!this.editor) return;
        const results = this.errorHighlighter.errorChecker.checkCode(this.editor.value);
        this.navigateToPreviousIssue(results.errors, this.editor);
    }

    navigateToNextWarning() {
        if (!this.editor) return;
        const results = this.errorHighlighter.errorChecker.checkCode(this.editor.value);
        this.errorHighlighter.navigateToNextIssue(results.warnings, this.editor);
    }

    navigateToNextInfo() {
        if (!this.editor) return;
        const results = this.errorHighlighter.errorChecker.checkCode(this.editor.value);
        this.errorHighlighter.navigateToNextIssue(results.infos, this.editor);
    }

    navigateToPreviousIssue(issues, editorElement) {
        if (issues.length === 0) return;

        const currentPosition = editorElement.selectionStart;
        const lines = editorElement.value.split('\n');

        let previousIssue = null;
        for (let i = issues.length - 1; i >= 0; i--) {
            const issue = issues[i];
            let issuePosition = 0;
            for (let j = 0; j < issue.line - 1; j++) {
                issuePosition += lines[j].length + 1;
            }
            issuePosition += issue.column;

            if (issuePosition < currentPosition) {
                previousIssue = issue;
                break;
            }
        }

        if (!previousIssue) {
            previousIssue = issues[issues.length - 1];
        }

        this.errorHighlighter.navigateToError(editorElement, previousIssue.line, previousIssue.column);
    }

    showErrorHelp() {
        this.errorHighlighter?.showErrorHelp();
    }

    highlightCode(code) {
        const hasTrailingNewline = code.endsWith('\n');
        let highlighted = null;

        try {
            if (this.highlighter) {
                highlighted = this.highlighter(code, this.language);
            } else if (globalThis.hljs) {
                highlighted = globalThis.hljs.highlight(code, {
                    language: this.language,
                    ignoreIllegals: true
                }).value;
            }
        } catch (error) {
            console.warn('Highlighting error:', error);
        }

        if (highlighted == null) {
            this.preview.textContent = code + (hasTrailingNewline ? '\n' : '');
            return;
        }

        this.preview.innerHTML = String(highlighted) + (hasTrailingNewline ? '\n' : '');
    }

    getLineHeight() {
        const computedStyle = window.getComputedStyle(this.editor);
        const lineHeight = parseFloat(computedStyle.lineHeight) || 20;
        return lineHeight;
    }

    debounce(func, wait) {
        let timeout;
        return function executedFunction(...args) {
            const later = () => {
                clearTimeout(timeout);
                func(...args);
            };
            clearTimeout(timeout);
            timeout = setTimeout(later, wait);
        };
    }

    getValue() {
        return this.editor ? this.editor.value : '';
    }

    setShowErrors(visible) {
        this.showErrors = Boolean(visible);
        if (this.errorHighlighter) {
            this.errorHighlighter.setShowErrors(this.showErrors);
        }
        this.highlightErrorLines();
        return this;
    }

    setShowStatusBar(visible) {
        this.showStatusBar = Boolean(visible);
        this.applyStatusBarVisibility();
        return this;
    }

    applyStatusBarVisibility() {
        if (!this.statusBar) return;
        this.statusBar.hidden = !this.showStatusBar;
    }

    getHighlightedLine() {
        return this.highlightedLine;
    }

    setHighlightedLine(line, options = {}) {
        const value = Math.trunc(Number(line));
        if (!Number.isFinite(value) || value < 1) {
            this.clearHighlightedLine();
            return false;
        }

        const lineCount = this.editor ? this.editor.value.split('\n').length : 0;
        if (value > lineCount) {
            this.clearHighlightedLine();
            return false;
        }

        this.highlightedLine = value;
        this.updateActiveLine({ reveal: options.reveal !== false });
        return true;
    }

    clearHighlightedLine() {
        this.highlightedLine = null;
        if (this._activeLineOverlay) this._activeLineOverlay.hidden = true;
        this.lineNumbers?.querySelectorAll('.line-number.active-line')
            .forEach((lineNumber) => lineNumber.classList.remove('active-line'));
        return this;
    }

    ensureActiveLineOverlay() {
        if (this._activeLineOverlay) return this._activeLineOverlay;
        const wrapper = this.editor?.parentNode;
        if (!wrapper) return null;

        const overlay = document.createElement('div');
        overlay.className = 'code-editor-active-line';
        overlay.hidden = true;
        overlay.setAttribute('aria-hidden', 'true');
        const errorLayer = wrapper.querySelector(
            '.error-line-marker, .error-inline-marker, .error-line-hit, .error-highlight-temporary'
        );
        if (errorLayer) wrapper.insertBefore(overlay, errorLayer);
        else wrapper.appendChild(overlay);
        this._activeLineOverlay = overlay;
        return overlay;
    }

    updateActiveLine(options = {}) {
        if (!this.editor) return;
        if (!this.highlightedLine) {
            if (this._activeLineOverlay) this._activeLineOverlay.hidden = true;
            return;
        }
        if (this.highlightedLine > this.editor.value.split('\n').length) {
            this.clearHighlightedLine();
            return;
        }

        const overlay = this.ensureActiveLineOverlay();
        if (!overlay) return;

        const style = window.getComputedStyle(this.editor);
        const fontSize = parseFloat(style.fontSize) || 14;
        const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.5;
        const paddingTop = parseFloat(style.paddingTop) || 0;
        const paddingBottom = parseFloat(style.paddingBottom) || 0;
        const lineTop = (this.highlightedLine - 1) * lineHeight + paddingTop;

        if (options.reveal === true && this.editor.clientHeight > 0) {
            const visibleHeight = Math.max(1, this.editor.clientHeight - paddingTop - paddingBottom);
            const viewTop = this.editor.scrollTop;
            if (lineTop < viewTop || lineTop + lineHeight > viewTop + visibleHeight) {
                this.editor.scrollTop = Math.max(
                    0,
                    lineTop - Math.max(0, (visibleHeight - lineHeight) / 2)
                );
            }
        }

        overlay.hidden = false;
        overlay.style.setProperty('--active-line-left', `${this.editor.offsetLeft}px`);
        overlay.style.setProperty('--active-line-top', `${lineTop}px`);
        overlay.style.setProperty('--active-line-height', `${lineHeight}px`);
        overlay.style.setProperty('--active-line-scroll-top', `${this.editor.scrollTop}px`);

        this.lineNumbers?.querySelectorAll('.line-number.active-line')
            .forEach((lineNumber) => lineNumber.classList.remove('active-line'));
        const lineNumber = this.lineNumbers?.querySelector(`.line-number[data-line="${this.highlightedLine}"]`);
        if (lineNumber) lineNumber.classList.add('active-line');
    }

    syncActiveLineScroll() {
        if (!this._activeLineOverlay || !this.editor) return;
        this._activeLineOverlay.style.setProperty('--active-line-scroll-top', `${this.editor.scrollTop}px`);
    }

    // Единая точка обновления после программного изменения значения редактора:
    // автозакрытие скобок, применение подсказки, undo/redo и т.п.
    refresh() {
        if (!this.editor) return;

        const code = this.editor.value;
        this.highlightCode(code);
        this.updateLineNumbers();
        if (this.debouncedErrorCheck) {
            this.debouncedErrorCheck(code);
        }
    }

    setValue(code) {
        if (this.editor) {
            this.clearHighlightedLine();
            this.editor.value = code;
            this.refresh();
        }
    }

    focus() {
        if (this.editor) {
            this.editor.focus();
        }
    }

    clearErrors() {
        if (this.errorHighlighter) {
            this.errorHighlighter.clearErrors();
        }
    }

    forceErrorCheck() {
        if (this.editor && this.errorHighlighter) {
            this.errorHighlighter.highlightErrors(this.editor.value, this.editor);
        }
    }


    handleUndo() {
        // Используем команду execCommand для отмены
        document.execCommand('undo');

        // После отмены обновляем состояние редактора
        setTimeout(() => {
            this.highlightCode(this.editor.value);
            this.updateLineNumbers();
            this.debouncedErrorCheck(this.editor.value);
        }, 0);
    }

    handleRedo() {
        // Используем команду execCommand для повтора
        document.execCommand('redo');

        // После повтора обновляем состояние редактора
        setTimeout(() => {
            this.highlightCode(this.editor.value);
            this.updateLineNumbers();
            this.debouncedErrorCheck(this.editor.value);
        }, 0);
    }

    destroy() {
        if (this._abortController) {
            this._abortController.abort();
            this._abortController = null;
        }
        clearTimeout(this._lineSyncTimer);
        this.errorHighlighter?.destroy();
        this.autocomplete?.destroy();
        this.lineNumbers?.remove();
        this._activeLineOverlay?.remove();
        this._activeLineOverlay = null;
        for (const node of this._mountNodes) node.remove();
        this._mountNodes = [];
        this._initialized = false;
    }

    /**
     * Создаёт разметку редактора внутри host и сразу инициализирует его.
     * Возвращает экземпляр CodeEditor.
     */
    static mount(container, options = {}) {
        const host = typeof container === 'string' ? document.querySelector(container) : container;
        if (!host) throw new Error('CodeEditor.mount: container not found');

        const wrapper = document.createElement('div');
        wrapper.className = 'code-editor-wrapper';
        const textarea = document.createElement('textarea');
        textarea.className = 'code-editor-input';
        textarea.spellcheck = false;
        if (options.id) textarea.id = options.id;
        if (options.placeholder) textarea.placeholder = options.placeholder;
        const preview = document.createElement('pre');
        preview.className = 'code-editor-preview';
        wrapper.append(textarea, preview);

        let statusBar = null;
        if (options.statusBar !== false) {
            statusBar = document.createElement('div');
            statusBar.className = 'error-status-bar';
        }

        host.classList.add('code-editor-host');
        host.append(wrapper);
        if (statusBar) host.append(statusBar);

        const editor = new CodeEditor({
            ...options,
            editor: textarea,
            preview,
            statusBar
        });
        editor._mountNodes = [wrapper, ...(statusBar ? [statusBar] : [])];
        return editor.init();
    }
}


