// --- ES module imports
import { AutocompleteManager } from './autocompleteManager.js';
import { ErrorHighlighter } from './ErrorHighlighter.js';
import { AutoBracketHandler } from './autoBracketHandler.js';
import { mapOffsetThroughFormat } from './codeFormatter.js';
import { EditHistory } from './editHistory.js';
import { SearchReplacePanel } from './searchReplace.js';
import { MultiCursorManager } from './multiCursor.js';
import { getLanguageProfile, loadLanguage } from './languages/index.js';

const resolveElement = (target, fallbackSelector) => {
    if (target === null || target === false) return null;
    if (target) {
        return typeof target === 'string' ? document.querySelector(target) : target;
    }
    return fallbackSelector ? document.querySelector(fallbackSelector) : null;
};

const normalizeIndentSize = (value, fallback) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0
        ? Math.min(8, Math.trunc(parsed))
        : fallback;
};

// Встроенные иконки панели действий. SVG, а не шрифтовые иконки: библиотека
// остаётся автономной и не зависит от Font Awesome у хоста.
const TOOLBAR_ICONS = {
    format: `<svg class="code-editor-action-icon" viewBox="0 0 16 16"
        aria-hidden="true" focusable="false">
        <path d="M2 3.5h12M5 6h9M2 8.5h12M5 11h9M2 13.5h7.5"
            fill="none" stroke="currentColor" stroke-width="1.5"
            stroke-linecap="round"/>
    </svg>`,
    find: `<svg class="code-editor-action-icon" viewBox="0 0 16 16"
        aria-hidden="true" focusable="false">
        <circle cx="7" cy="7" r="4.25" fill="none" stroke="currentColor"
            stroke-width="1.5"/>
        <path d="M10.25 10.25 14 14" fill="none" stroke="currentColor"
            stroke-width="1.5" stroke-linecap="round"/>
    </svg>`,
    copy: `<svg class="code-editor-action-icon" viewBox="0 0 16 16"
        aria-hidden="true" focusable="false">
        <rect x="5.5" y="5.5" width="8" height="8" rx="1.2"
            fill="none" stroke="currentColor" stroke-width="1.5"/>
        <path d="M3.5 10.5h-1a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v1"
            fill="none" stroke="currentColor" stroke-width="1.5"
            stroke-linecap="round"/>
    </svg>`,
    check: `<svg class="code-editor-action-icon" viewBox="0 0 16 16"
        aria-hidden="true" focusable="false">
        <path d="m3 8.5 3.2 3.2L13 4.5" fill="none" stroke="currentColor"
            stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`
};

// Редактор кода с подключаемыми языковыми профилями.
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

        this.languageProfile = getLanguageProfile(options.language || 'arduino');
        this.language = this.languageProfile.id;
        this.highlightLanguage = this.languageProfile.highlightLanguage || this.language;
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
        this.showToolbar = options.toolbar !== false;
        this.completionFiles = options.completionFiles;
        this.customCompletions = options.customCompletions;
        this.includeDefaultSnippets = options.includeDefaultSnippets;
        this.highlightedLine = null;
        this.breakpointsEnabled = options.breakpoints !== false;
        this.onBreakpointsChange = typeof options.onBreakpointsChange === 'function'
            ? options.onBreakpointsChange
            : null;
        this.onCopyResult = typeof options.onCopyResult === 'function'
            ? options.onCopyResult
            : null;

        this._initialized = false;
        this._abortController = null;
        this._ignoreInputEvents = false;
        this._mountNodes = [];
        this._activeLineOverlay = null;
        this._toolbar = null;
        this._copyButton = null;
        this._copyFeedbackTimer = null;
        this._pendingExternalErrors = new Map();
        this._breakpoints = new Set();
        this.wrapper = null;
        this.indentSize = normalizeIndentSize(
            options.indentSize,
            this.languageProfile.defaultIndentSize || 2
        );
        this.formatter = this.languageProfile.createFormatter?.({
            indentSize: this.indentSize,
            language: this.language
        }) || null;
        this.history = new EditHistory();
        this.searchPanel = null;
        this.multiCursor = null;
    }

    init() {
        if (this._initialized) return this;

        this.ensurePreview();
        this.autoBracket = this.useAutoBrackets
            ? new AutoBracketHandler({
                refresh: () => this.refresh(),
                ...(this.languageProfile.getAutoBracketOptions?.() || {})
            })
            : null;
        this.autocomplete = new AutocompleteManager({
            editor: this.editor,
            profile: this.languageProfile,
            language: this.language,
            onChange: () => this.commitProgrammaticEdit({ source: 'completion' }),
            resolveProjectPath: this.resolveProjectPath,
            platform: this.platform,
            capabilities: this.capabilities,
            completionFiles: this.completionFiles,
            customCompletions: this.customCompletions,
            includeDefaultSnippets: this.includeDefaultSnippets
        });
        this.tabManager = this.languageProfile.createEditing({
            indentSize: this.indentSize,
            language: this.language
        });
        this.errorHighlighter = new ErrorHighlighter({
            statusBar: this.statusBar,
            alert: this.alert,
            showErrors: this.showErrors,
            diagnostics: this.languageProfile.createDiagnostics({
                indentSize: this.indentSize,
                language: this.language
            })
        });
        this.currentErrorIndex = 0;
        this.lineNumbers = this.createLineNumbers();
        this._abortController = new AbortController();

        this.setupEditor();
        this.setupToolbar();
        this.searchPanel = new SearchReplacePanel({
            editor: this.editor,
            container: this.wrapper,
            onChange: ({ source } = {}) => this.commitProgrammaticEdit({
                source: source || 'search'
            })
        });
        this.multiCursor = new MultiCursorManager({
            editor: this.editor,
            container: this.wrapper,
            indentSize: this.indentSize,
            getExtraIndent: typeof this.tabManager.getExtraIndent === 'function'
                ? this.tabManager.getExtraIndent.bind(this.tabManager)
                : () => '',
            onChange: ({ source, group } = {}) => this.commitProgrammaticEdit({
                source: source || 'multi-cursor',
                group: group || null
            }),
            onCursorsChange: (count) => {
                if (count > 0) this.autocomplete?.hide();
            }
        });

        this.setupEventListeners();
        this.setupErrorHighlighting();
        this.applyStatusBarVisibility();

        if (this.initialValue !== null) {
            this.editor.value = this.initialValue;
        }
        this.refresh();
        if (this._pendingExternalErrors.size > 0) {
            for (const [source, issues] of this._pendingExternalErrors) {
                this.errorHighlighter.setExternalIssues(source, issues);
            }
            this._pendingExternalErrors.clear();
            this.forceErrorCheck();
            this.highlightErrorLines();
        }
        this.history.reset(this.getSnapshot());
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
        this.wrapper = wrapper;
        this.wrapper.classList.toggle('breakpoints-enabled', this.breakpointsEnabled);
        this.editor.classList.add('code-editor-input');
        this.preview.classList.add('code-editor-preview');

        if (!wrapper.querySelector('.line-numbers')) {
            wrapper.insertBefore(this.lineNumbers, this.editor);
        }

        this.updateLineNumbers();
    }

    setupToolbar() {
        if (!this.showToolbar || !this.wrapper) return;
        const toolbar = document.createElement('div');
        toolbar.className = 'code-editor-actions';
        toolbar.setAttribute('role', 'toolbar');
        toolbar.setAttribute('aria-label', 'Действия редактора кода');

        const formatButton = document.createElement('button');
        formatButton.type = 'button';
        formatButton.className = 'code-editor-action';
        formatButton.dataset.action = 'format';
        formatButton.innerHTML = TOOLBAR_ICONS.format;
        formatButton.title = 'Форматировать код (Shift+Alt+F)';
        formatButton.setAttribute('aria-label', 'Форматировать код');
        formatButton.setAttribute('aria-keyshortcuts', 'Shift+Alt+F');
        if (typeof this.formatter?.format !== 'function') {
            formatButton.disabled = true;
            formatButton.title = `Форматирование недоступно для ${this.languageProfile.displayName || this.language}`;
            formatButton.setAttribute('aria-label', formatButton.title);
            formatButton.removeAttribute('aria-keyshortcuts');
        }

        const findButton = document.createElement('button');
        findButton.type = 'button';
        findButton.className = 'code-editor-action';
        findButton.dataset.action = 'find';
        findButton.innerHTML = TOOLBAR_ICONS.find;
        findButton.title = 'Найти и заменить (Ctrl+F)';
        findButton.setAttribute('aria-label', 'Найти и заменить');
        findButton.setAttribute('aria-keyshortcuts', 'Control+F');

        const copyButton = document.createElement('button');
        copyButton.type = 'button';
        copyButton.className = 'code-editor-action';
        copyButton.dataset.action = 'copy';
        copyButton.innerHTML = TOOLBAR_ICONS.copy;
        copyButton.title = 'Копировать код';
        copyButton.setAttribute('aria-label', 'Копировать код');

        toolbar.append(formatButton, findButton, copyButton);
        this.wrapper.appendChild(toolbar);
        this._toolbar = toolbar;
        this._copyButton = copyButton;
        this._mountNodes.push(toolbar);

        const signal = this._abortController.signal;
        formatButton.addEventListener('click', () => {
            this.format();
            this.editor.focus();
        }, { signal });
        findButton.addEventListener('click', () => {
            this.openFind();
        }, { signal });
        copyButton.addEventListener('click', () => {
            this.copyCode();
            this.editor.focus();
        }, { signal });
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
        const breakpointsChanged = this.pruneBreakpoints(lineCount);

        let numbersHTML = '';
        for (let i = 1; i <= lineCount; i++) {
            numbersHTML += `<div class="line-number" data-line="${i}">`
                + `<button type="button" class="line-breakpoint" tabindex="-1"`
                + ` data-breakpoint-line="${i}" aria-label="Точка останова на строке ${i}"`
                + ` aria-pressed="false"></button>`
                + `<span class="line-number-text">${i}</span></div>`;
        }

        this.lineNumbers.innerHTML = numbersHTML;
        this.syncBreakpointMarkers();
        this.syncLineNumbersScroll();
        this.scheduleLineNumbersSync();
        this.updateActiveLine();
        if (breakpointsChanged) this.notifyBreakpointsChange();
    }

    scheduleLineNumbersSync() {
        clearTimeout(this._lineSyncTimer);
        // Пересчитываем после отрисовки: полоса прокрутки textarea
        // может появиться уже после обновления текста.
        this._lineSyncTimer = setTimeout(() => this.syncScrollFromEditor(), 0);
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

    syncPreviewViewport() {
        if (!this.preview || !this.editor) return;
        const width = this.editor.clientWidth;
        const height = this.editor.clientHeight;
        if (width <= 0 || height <= 0) return;

        // clientWidth/clientHeight textarea уже исключают её полосы прокрутки.
        // Preview их не показывает (overflow: hidden), поэтому использовать
        // offsetWidth/offsetHeight нельзя: его viewport стал бы больше,
        // а scrollTop на нижнем крае — меньше, чем у textarea.
        this.preview.style.width = `${width}px`;
        this.preview.style.height = `${height}px`;
    }

    syncScrollFromEditor() {
        if (!this.editor || !this.preview) return;
        this.syncPreviewViewport();
        // Textarea — единственный источник позиции прокрутки. Preview только
        // повторяет её и не должен возвращать scrollTop обратно в textarea.
        this.preview.scrollTop = this.editor.scrollTop;
        this.preview.scrollLeft = this.editor.scrollLeft;
        this.syncLineNumbersScroll();
        this.syncActiveLineScroll();
    }

    setupEventListeners() {
        const signal = this._abortController.signal;

        // Обработка ввода
        this.editor.addEventListener('input', (e) => {
            if (this._ignoreInputEvents) return;

            // Если браузер всё же изменил текст в обход обработчиков
            // мультикурсора (например, drag&drop), дополнительные каретки
            // больше не соответствуют тексту.
            if (this.multiCursor?.hasCursors) this.multiCursor.clear();

            // Автозакрытие меняет значение редактора и не порождает новый input,
            // поэтому проверки и нумерация должны видеть уже итоговый текст.
            if (this.autoBracket) {
                this.autoBracket.autoCloseBrackets(e);
            }
            // Фиксируем состояние до того, как поиск/ошибки могут изменить
            // выделение через собственные refresh-хуки.
            this.recordNativeHistory(e);
            this.handleInput(this.editor.value);
        }, { signal });

        // Нативные Undo/Redo из контекстного меню тоже ведём через историю
        // редактора, чтобы она не расходилась с браузерной.
        this.editor.addEventListener('beforeinput', (e) => {
            if (e.inputType === 'historyUndo') {
                e.preventDefault();
                this.handleUndo();
            } else if (e.inputType === 'historyRedo') {
                e.preventDefault();
                this.handleRedo();
            }
        }, { signal });

        this.editor.addEventListener('mousedown', () => {
            this.history?.breakGroup();
        }, { signal });

        // Синхронизация скролла
        this.editor.addEventListener('scroll', () => {
            this.syncScrollFromEditor();
        }, { signal });

        // Обработка клавиш
        this.editor.addEventListener('keydown', (e) => {
            this.handleKeyDown(e);
        }, { signal });

        // Обновление номеров строк при изменении размера
        window.addEventListener('resize', () => {
            this.updateLineNumbers();
            this.syncScrollFromEditor();
        }, { signal });

        // Подсказка закрывается при любом указателе вне её окна — в том числе
        // при клике в другое место textarea. Capture-фаза нужна, чтобы
        // обработчики внутри редактора со stopPropagation не мешали закрытию.
        document.addEventListener('pointerdown', (e) => {
            const container = this.autocomplete?.container;
            if (container && !container.contains(e.target)) {
                this.autocomplete.hide();
            }
        }, { signal, capture: true });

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

        // Клик по точке слева от номера переключает breakpoint, клик по самому
        // номеру — переходит к строке.
        this.lineNumbers.addEventListener('click', (e) => {
            const breakpointButton = e.target.closest('.line-breakpoint');
            if (breakpointButton) {
                e.preventDefault();
                e.stopPropagation();
                if (!this.breakpointsEnabled) return;
                this.toggleBreakpoint(Number(breakpointButton.dataset.breakpointLine));
                this.editor.focus();
                return;
            }

            const lineElement = e.target.closest('.line-number');
            if (lineElement) {
                const lineNumber = parseInt(lineElement.dataset.line, 10);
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
        this.autocomplete.check(code, this.editor);
        this.updateLineNumbers();
        this.syncScrollFromEditor();
        this.debouncedErrorCheck(code);
        this.searchPanel?.refresh();
        this.multiCursor?.update();

        // Принудительно обновляем маркеры ошибок
        if (this.errorHighlighter) {
            setTimeout(() => {
                this.errorHighlighter.updateMarkerPositions(this.editor);
            }, 50);
        }
    }

    handleKeyDown(e) {
        const ctrl = e.ctrlKey || e.metaKey;
        const key = e.key.toLowerCase();

        if (ctrl && !e.altKey && key === 'f') {
            e.preventDefault();
            this.openFind();
            return;
        }
        if (ctrl && !e.altKey && key === 'h') {
            e.preventDefault();
            this.openReplace();
            return;
        }
        if (e.altKey && e.shiftKey && !ctrl && (e.code === 'KeyF' || key === 'f')) {
            e.preventDefault();
            this.format();
            return;
        }
        if (e.key === 'F3') {
            e.preventDefault();
            if (e.shiftKey) this.findPrevious();
            else this.findNext();
            return;
        }
        if (ctrl && !e.altKey && key === 'z') {
            e.preventDefault();
            if (e.shiftKey) this.handleRedo();
            else this.handleUndo();
            return;
        }
        if (ctrl && !e.altKey && key === 'y') {
            e.preventDefault();
            this.handleRedo();
            return;
        }

        if (this.multiCursor?.hasCursors) {
            if (this.multiCursor.handleKeyDown(e)) return;
        }

        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']
            .includes(e.key)) {
            this.history?.breakGroup();
        }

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
                    if (!e.shiftKey && this.autocomplete.tryExpandSnippet?.(this.editor)) {
                        break;
                    }
                    const before = this.editor.value;
                    this.tabManager.handleSelectionTab(this.editor, e.shiftKey);
                    if (this.editor.value !== before) {
                        this.commitProgrammaticEdit({ source: 'indent', group: 'indent' });
                    }
                }
                break;

            case 'Enter':
                if (this.autocomplete.isVisible) {
                    this.autocomplete.applySelected();
                } else {
                    e.preventDefault();
                    const before = this.editor.value;
                    if (this.tabManager.handleEnterKey(this.editor)
                        && this.editor.value !== before) {
                        this.commitProgrammaticEdit({ source: 'newline' });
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
                } else if (this.searchPanel?.isOpen) {
                    this.searchPanel.close();
                    e.preventDefault();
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
                    if (this.multiCursor?.hasCursors) this.multiCursor.clear();
                    const currentWord = this.autocomplete.getCurrentWord();
                    this.autocomplete.show(currentWord || '', this.editor);
                }
                break;
        }

        if (e.key === 'Backspace'
            && !e.defaultPrevented
            && !e.ctrlKey
            && !e.metaKey
            && this.autoBracket) {
            const before = this.editor.value;
            this.autoBracket.handleBackspace(e);
            if (this.editor.value !== before) {
                this.commitProgrammaticEdit({ source: 'auto-bracket', group: 'delete' });
            }
        }
    }

    getIssuesBySeverity(severity) {
        return this.errorHighlighter?.getIssuesBySeverity(severity) || [];
    }

    navigateToNextError() {
        if (!this.editor || !this.errorHighlighter) return;
        this.errorHighlighter.navigateToNextIssue(this.getIssuesBySeverity('error'), this.editor);
    }

    navigateToPreviousError() {
        if (!this.editor || !this.errorHighlighter) return;
        this.navigateToPreviousIssue(this.getIssuesBySeverity('error'), this.editor);
    }

    navigateToNextWarning() {
        if (!this.editor || !this.errorHighlighter) return;
        this.errorHighlighter.navigateToNextIssue(this.getIssuesBySeverity('warning'), this.editor);
    }

    navigateToNextInfo() {
        if (!this.editor || !this.errorHighlighter) return;
        this.errorHighlighter.navigateToNextIssue(this.getIssuesBySeverity('info'), this.editor);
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
                highlighted = this.highlighter(code, this.highlightLanguage);
            } else if (globalThis.hljs) {
                highlighted = globalThis.hljs.highlight(code, {
                    language: this.highlightLanguage,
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
        this.syncScrollFromEditor();
        if (this.debouncedErrorCheck) {
            this.debouncedErrorCheck(code);
        }
        this.searchPanel?.refresh();
        this.multiCursor?.update();
    }

    setValue(code) {
        if (!this.editor) return;
        this.clearHighlightedLine();
        this.autocomplete?.hide();
        this.multiCursor?.clear();

        this._pendingExternalErrors.clear();
        this.errorHighlighter?.clearExternalIssues();

        const hadBreakpoints = this._breakpoints.size > 0;
        this._breakpoints.clear();
        this.syncBreakpointMarkers();
        if (hadBreakpoints) this.notifyBreakpointsChange();

        this.editor.value = code;
        this.refresh();
        this.history.reset(this.getSnapshot());
    }

    focus() {
        if (this.editor) {
            this.editor.focus();
        }
    }

    clearErrors() {
        this._pendingExternalErrors.clear();
        if (this.errorHighlighter) {
            this.errorHighlighter.clearErrors();
        }
        this.highlightErrorLines();
    }

    /**
     * Показать ошибки, полученные извне (например, от интерпретатора).
     * Группы по source можно обновлять и снимать независимо от встроенной
     * проверки кода. Формат: { line, column?, message, severity?, type? }.
     * Номера строк — с 1, column — с 0.
     */
    setExternalErrors(errors, options = {}) {
        const source = options.source == null ? 'external' : String(options.source);
        const list = Array.isArray(errors) ? errors : (errors ? [errors] : []);

        if (!this.errorHighlighter) {
            if (list.length > 0) this._pendingExternalErrors.set(source, list);
            else this._pendingExternalErrors.delete(source);
            return list.length;
        }

        const accepted = this.errorHighlighter.setExternalIssues(source, list, {
            type: options.type
        });
        if (!this.errorHighlighter.currentEditor) {
            this.forceErrorCheck();
        }
        this.highlightErrorLines();
        return accepted;
    }

    clearExternalErrors(source) {
        if (source == null) this._pendingExternalErrors.clear();
        else this._pendingExternalErrors.delete(String(source));

        if (this.errorHighlighter) {
            this.errorHighlighter.clearExternalIssues(source);
            this.highlightErrorLines();
        }
        return this;
    }

    forceErrorCheck() {
        if (this.editor && this.errorHighlighter) {
            this.errorHighlighter.highlightErrors(this.editor.value, this.editor);
        }
    }

    getBreakpoints() {
        return [...this._breakpoints].sort((a, b) => a - b);
    }

    setBreakpoints(lines) {
        const lineCount = this.editor ? this.editor.value.split('\n').length : 0;
        const next = new Set();
        for (const value of Array.isArray(lines) ? lines : []) {
            const line = Math.trunc(Number(value));
            if (Number.isFinite(line) && line >= 1 && line <= lineCount) next.add(line);
        }

        if (next.size === this._breakpoints.size
            && [...next].every((line) => this._breakpoints.has(line))) {
            return this;
        }

        this._breakpoints = next;
        this.syncBreakpointMarkers();
        this.notifyBreakpointsChange();
        return this;
    }

    addBreakpoint(line) {
        const value = Math.trunc(Number(line));
        const lineCount = this.editor ? this.editor.value.split('\n').length : 0;
        if (!Number.isFinite(value) || value < 1 || value > lineCount) return false;
        if (this._breakpoints.has(value)) return false;

        this._breakpoints.add(value);
        this.syncBreakpointMarkers();
        this.notifyBreakpointsChange();
        return true;
    }

    removeBreakpoint(line) {
        const value = Math.trunc(Number(line));
        if (!Number.isFinite(value) || !this._breakpoints.has(value)) return false;

        this._breakpoints.delete(value);
        this.syncBreakpointMarkers();
        this.notifyBreakpointsChange();
        return true;
    }

    toggleBreakpoint(line) {
        const value = Math.trunc(Number(line));
        if (!Number.isFinite(value)) return false;
        if (this._breakpoints.has(value)) {
            this.removeBreakpoint(value);
            return false;
        }
        this.addBreakpoint(value);
        return this._breakpoints.has(value);
    }

    clearBreakpoints() {
        if (this._breakpoints.size === 0) return this;
        this._breakpoints.clear();
        this.syncBreakpointMarkers();
        this.notifyBreakpointsChange();
        return this;
    }

    setBreakpointsEnabled(enabled) {
        const next = Boolean(enabled);
        if (this.breakpointsEnabled === next) return this;
        this.breakpointsEnabled = next;
        this.wrapper?.classList.toggle('breakpoints-enabled', next);
        this.syncBreakpointMarkers();
        return this;
    }

    isBreakpointsEnabled() {
        return this.breakpointsEnabled;
    }

    pruneBreakpoints(lineCount) {
        let changed = false;
        for (const line of [...this._breakpoints]) {
            if (!Number.isInteger(line) || line < 1 || line > lineCount) {
                this._breakpoints.delete(line);
                changed = true;
            }
        }
        return changed;
    }

    syncBreakpointMarkers() {
        if (!this.lineNumbers) return;
        const buttons = this.lineNumbers.querySelectorAll('.line-breakpoint');
        buttons.forEach((button) => {
            const line = Number(button.dataset.breakpointLine);
            const active = this._breakpoints.has(line);
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-pressed', String(active));
            button.title = active
                ? `Снять точку останова со строки ${line}`
                : `Поставить точку останова на строке ${line}`;
            const lineNumber = button.closest('.line-number');
            if (lineNumber) lineNumber.classList.toggle('has-breakpoint', active);
        });
    }

    notifyBreakpointsChange() {
        const breakpoints = this.getBreakpoints();
        try {
            this.onBreakpointsChange?.(breakpoints, this);
        } catch (error) {
            console.warn('CodeEditor: onBreakpointsChange callback failed:', error);
        }
    }


    getSnapshot() {
        if (!this.editor) return null;
        return {
            value: this.editor.value,
            selectionStart: this.editor.selectionStart,
            selectionEnd: this.editor.selectionEnd
        };
    }

    recordNativeHistory(event) {
        if (!this.history) return;
        const inputType = event?.inputType || '';
        let group = null;
        if (['insertText', 'insertLineBreak', 'insertCompositionText'].includes(inputType)) {
            group = 'type';
        } else if (String(inputType).startsWith('delete')) {
            group = 'delete';
        }
        this.history.record(this.getSnapshot(), { group });
    }

    commitProgrammaticEdit(options = {}) {
        if (!this.editor) return;
        const { source = 'edit', group = null } = options;
        const snapshot = this.getSnapshot();

        this.autocomplete?.hide();
        this.history?.record(snapshot, { group });
        this.refresh();
        this.dispatchProgrammaticInput();
        return { source };
    }

    dispatchProgrammaticInput() {
        if (!this.editor) return;
        const previous = this._ignoreInputEvents;
        this._ignoreInputEvents = true;
        try {
            try {
                if (typeof InputEvent === 'function') {
                    this.editor.dispatchEvent(new InputEvent('input', {
                        bubbles: true,
                        composed: true,
                        inputType: 'insertReplacementText',
                        data: null
                    }));
                } else {
                    this.editor.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
                }
            } catch (_error) {
                this.editor.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
            }
        } finally {
            this._ignoreInputEvents = previous;
        }
    }

    applyHistorySnapshot(snapshot) {
        if (!this.editor || !snapshot) return;
        this.autocomplete?.hide();
        this.multiCursor?.clear();
        this.editor.value = snapshot.value;
        this.editor.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd);
        this.refresh();
        this.dispatchProgrammaticInput();
    }

    handleUndo() {
        const snapshot = this.history?.undo();
        if (!snapshot) return false;
        this.applyHistorySnapshot(snapshot);
        return true;
    }

    handleRedo() {
        const snapshot = this.history?.redo();
        if (!snapshot) return false;
        this.applyHistorySnapshot(snapshot);
        return true;
    }

    format() {
        if (!this.editor || this.editor.readOnly || this.editor.disabled
            || typeof this.formatter?.format !== 'function') {
            return false;
        }
        const before = this.editor.value;
        const formatted = this.formatter.format(before);
        if (formatted === before) return false;

        const start = mapOffsetThroughFormat(before, formatted, this.editor.selectionStart);
        const end = mapOffsetThroughFormat(before, formatted, this.editor.selectionEnd);

        this.multiCursor?.clear();
        this.autocomplete?.hide();
        this.editor.value = formatted;
        this.editor.setSelectionRange(start, end);
        this.commitProgrammaticEdit({ source: 'format' });
        return true;
    }

    formatCode() {
        return this.format();
    }

    async copyCode() {
        const code = this.getValue();
        if (!code.trim()) {
            this.notifyCopyResult({ copied: false, reason: 'empty' });
            this.showCopyFeedback('empty');
            return false;
        }

        try {
            await navigator.clipboard.writeText(code);
            this.notifyCopyResult({ copied: true });
            this.showCopyFeedback('success');
            return true;
        } catch (error) {
            this.notifyCopyResult({ copied: false, reason: 'error', error });
            this.showCopyFeedback('error');
            return false;
        }
    }

    notifyCopyResult(result) {
        try {
            this.onCopyResult?.(result);
        } catch (error) {
            console.warn('CodeEditor: onCopyResult callback failed:', error);
        }
    }

    showCopyFeedback(state) {
        if (!this._copyButton) return;
        const labels = {
            success: 'Скопировано',
            empty: 'Нет кода для копирования',
            error: 'Не удалось скопировать код'
        };

        clearTimeout(this._copyFeedbackTimer);
        this._copyButton.innerHTML = state === 'success' ? TOOLBAR_ICONS.check : TOOLBAR_ICONS.copy;
        this._copyButton.classList.toggle('is-copy-success', state === 'success');
        this._copyButton.classList.toggle('is-copy-error', state !== 'success');
        this._copyButton.title = labels[state] || 'Копировать код';
        this._copyButton.setAttribute('aria-label', labels[state] || 'Копировать код');
        this._copyFeedbackTimer = setTimeout(() => {
            if (!this._copyButton) return;
            this._copyButton.innerHTML = TOOLBAR_ICONS.copy;
            this._copyButton.classList.remove('is-copy-success', 'is-copy-error');
            this._copyButton.title = 'Копировать код';
            this._copyButton.setAttribute('aria-label', 'Копировать код');
        }, 1500);
    }

    openFind() {
        if (!this.searchPanel) return;
        if (this.multiCursor?.hasCursors) this.multiCursor.clear();
        this.autocomplete?.hide();
        this.searchPanel.open({ replace: false });
    }

    openReplace() {
        if (!this.searchPanel) return;
        if (this.multiCursor?.hasCursors) this.multiCursor.clear();
        this.autocomplete?.hide();
        this.searchPanel.open({ replace: true });
    }

    closeFind() {
        this.searchPanel?.close();
    }

    findNext() {
        if (!this.searchPanel) return;
        if (!this.searchPanel.isOpen) {
            this.openFind();
            return;
        }
        this.searchPanel.findNext();
    }

    findPrevious() {
        if (!this.searchPanel) return;
        if (!this.searchPanel.isOpen) {
            this.openFind();
            return;
        }
        this.searchPanel.findPrevious();
    }

    destroy() {
        if (this._abortController) {
            this._abortController.abort();
            this._abortController = null;
        }
        clearTimeout(this._lineSyncTimer);
        clearTimeout(this._copyFeedbackTimer);
        this._copyButton = null;
        this._copyFeedbackTimer = null;
        this.searchPanel?.destroy();
        this.multiCursor?.destroy();
        this.searchPanel = null;
        this.multiCursor = null;
        this.errorHighlighter?.destroy();
        this.autocomplete?.destroy();
        this.history?.clear();
        this._pendingExternalErrors?.clear();
        this._breakpoints?.clear();
        this.lineNumbers?.remove();
        this._activeLineOverlay?.remove();
        this._activeLineOverlay = null;
        this._toolbar = null;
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

    /**
     * Удобный вариант для языка, манифест которого известен хосту:
     * загружает его и сразу монтирует редактор. Если язык уже загружен
     * через loadLanguages(), достаточно синхронного mount().
     */
    static async mountAsync(container, options = {}) {
        if (!options.languageUrl) return this.mount(container, options);
        const profile = await loadLanguage(options.languageUrl);
        if (options.language && options.language.toLowerCase() !== profile.id.toLowerCase()) {
            throw new Error(
                `CodeEditor: language «${options.language}» не совпадает с id «${profile.id}» из ${options.languageUrl}`
            );
        }
        return this.mount(container, { ...options, language: profile.id });
    }
}
