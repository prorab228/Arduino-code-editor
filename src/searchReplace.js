// --- ES module imports
import { getRangePosition, revealOffset } from './textGeometry.js';

function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isWordChar(char) {
    return Boolean(char) && /[A-Za-z0-9_]/.test(char);
}

export class SearchReplacePanel {
    constructor(options = {}) {
        this.editor = options.editor || null;
        this.container = options.container || null;
        this.onChange = typeof options.onChange === 'function' ? options.onChange : null;

        this.isOpen = false;
        this.query = '';
        this.matches = [];
        this.currentIndex = -1;
        this.caseSensitive = false;
        this.wholeWord = false;
        this._abort = new AbortController();

        this.panel = this.createPanel();
        this.layer = this.createLayer();
        this.container.append(this.layer, this.panel);

        this.cacheElements();
        this.bindEvents();
    }

    createPanel() {
        const panel = document.createElement('div');
        panel.className = 'code-editor-search-panel';
        panel.hidden = true;
        panel.setAttribute('role', 'search');
        panel.innerHTML = `
            <div class="search-row">
                <input class="search-input" type="text" placeholder="Найти"
                       aria-label="Что найти" spellcheck="false" autocomplete="off">
                <span class="search-count" aria-live="polite"></span>
                <button class="search-option" type="button" data-action="case"
                        title="Учитывать регистр" aria-label="Учитывать регистр"
                        aria-pressed="false">Aa</button>
                <button class="search-option" type="button" data-action="word"
                        title="Только слово целиком" aria-label="Только слово целиком"
                        aria-pressed="false">ab</button>
                <button class="search-toggle" type="button" data-action="toggle-replace"
                        title="Показать замену (Ctrl+H)" aria-label="Показать замену">⇄</button>
                <button class="search-nav" type="button" data-action="prev"
                        title="Предыдущее совпадение (Shift+F3)" aria-label="Предыдущее совпадение">↑</button>
                <button class="search-nav" type="button" data-action="next"
                        title="Следующее совпадение (F3)" aria-label="Следующее совпадение">↓</button>
                <button class="search-close" type="button" data-action="close"
                        title="Закрыть (Esc)" aria-label="Закрыть поиск">×</button>
            </div>
            <div class="search-row replace-row" hidden>
                <input class="replace-input" type="text" placeholder="Заменить"
                       aria-label="Чем заменить" spellcheck="false" autocomplete="off">
                <button class="search-button" type="button" data-action="replace">Заменить</button>
                <button class="search-button" type="button" data-action="replace-all"
                        title="Заменить все совпадения" aria-label="Заменить все совпадения">Все</button>
            </div>
        `;
        return panel;
    }

    createLayer() {
        const layer = document.createElement('div');
        layer.className = 'code-editor-search-layer';
        layer.hidden = true;
        layer.setAttribute('aria-hidden', 'true');
        return layer;
    }

    cacheElements() {
        this.findInput = this.panel.querySelector('.search-input');
        this.countElement = this.panel.querySelector('.search-count');
        this.findRow = this.panel.querySelector('.search-row');
        this.replaceRow = this.panel.querySelector('.replace-row');
        this.replaceInput = this.panel.querySelector('.replace-input');
        this.caseButton = this.panel.querySelector('[data-action="case"]');
        this.wordButton = this.panel.querySelector('[data-action="word"]');
        this.toggleReplaceButton = this.panel.querySelector('[data-action="toggle-replace"]');
        this.prevButton = this.panel.querySelector('[data-action="prev"]');
        this.nextButton = this.panel.querySelector('[data-action="next"]');
    }

    bindEvents() {
        const signal = this._abort.signal;

        this.findInput.addEventListener('input', () => {
            this.query = this.findInput.value;
            this._searchFromSelection();
        }, { signal });

        this.findInput.addEventListener('keydown', (event) => this.handleInputKeyDown(event), { signal });
        this.replaceInput.addEventListener('keydown', (event) => this.handleInputKeyDown(event), { signal });
        this.panel.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                this.close();
                return;
            }
            if (event.key === 'F3') {
                event.preventDefault();
                if (event.shiftKey) this.findPrevious();
                else this.findNext();
                return;
            }
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
                event.preventDefault();
                this.findInput.focus();
                this.findInput.select();
            } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'h') {
                event.preventDefault();
                this.setReplaceVisible(true);
                this.findInput.focus();
                this.findInput.select();
            }
        }, { signal });

        this.panel.addEventListener('click', (event) => {
            const button = event.target.closest('button[data-action]');
            if (!button) return;
            this.handleAction(button.dataset.action);
        }, { signal });

        if (this.editor) {
            this.editor.addEventListener('scroll', () => this.updateGeometry(), { signal });
        }
        window.addEventListener('resize', () => {
            if (this.isOpen) this.renderOverlay();
        }, { signal });
    }

    handleInputKeyDown(event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            this.close();
            return;
        }
        if (event.key === 'F3') {
            event.preventDefault();
            event.stopPropagation();
            if (event.shiftKey) this.findPrevious();
            else this.findNext();
            return;
        }
        if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            if (event.target === this.replaceInput) {
                this.replaceCurrent();
            } else if (event.shiftKey) {
                this.findPrevious();
            } else {
                this.findNext();
            }
        }
    }

    handleAction(action) {
        switch (action) {
            case 'case':
                this.caseSensitive = !this.caseSensitive;
                this.caseButton.classList.toggle('is-active', this.caseSensitive);
                this.caseButton.setAttribute('aria-pressed', String(this.caseSensitive));
                this._searchFromSelection();
                break;
            case 'word':
                this.wholeWord = !this.wholeWord;
                this.wordButton.classList.toggle('is-active', this.wholeWord);
                this.wordButton.setAttribute('aria-pressed', String(this.wholeWord));
                this._searchFromSelection();
                break;
            case 'toggle-replace':
                this.setReplaceVisible(this.replaceRow.hidden);
                break;
            case 'prev':
                this.findPrevious();
                break;
            case 'next':
                this.findNext();
                break;
            case 'replace':
                this.replaceCurrent();
                break;
            case 'replace-all':
                this.replaceAll();
                break;
            case 'close':
                this.close();
                break;
        }
    }

    open(options = {}) {
        const replace = options.replace === true;
        const selection = this.editor.value.slice(this.editor.selectionStart, this.editor.selectionEnd);
        const wasOpen = this.isOpen;

        if (selection && !selection.includes('\n')) {
            this.findInput.value = selection;
            this.query = selection;
        }

        this.panel.hidden = false;
        this.layer.hidden = false;
        this.container.classList.add('is-searching');
        this.isOpen = true;

        if (replace || !wasOpen) {
            this.setReplaceVisible(replace);
        }

        this.findInput.focus();
        this.findInput.select();
        this._searchFromSelection();
    }

    close() {
        if (!this.isOpen && this.panel.hidden) return;
        this.isOpen = false;
        this.panel.hidden = true;
        this.layer.hidden = true;
        this.container.classList.remove('is-searching');
        this.editor?.focus();
    }

    setReplaceVisible(visible) {
        this.replaceRow.hidden = !visible;
        this.findRow.classList.toggle('replace-visible', visible);
        this.toggleReplaceButton.classList.toggle('is-active', visible);
        this.toggleReplaceButton.title = visible
            ? 'Скрыть замену (Ctrl+H)'
            : 'Показать замену (Ctrl+H)';
        this.toggleReplaceButton.setAttribute(
            'aria-label',
            visible ? 'Скрыть замену' : 'Показать замену'
        );
    }

    refresh() {
        if (!this.isOpen) return;
        const anchor = this.matches[this.currentIndex]?.start ?? this.editor.selectionStart;
        this.matches = this.findMatches();
        this._updateButtons();

        if (this.matches.length === 0) {
            this.currentIndex = -1;
            this._updateCount();
            this.renderOverlay();
            return;
        }

        let index = this.matches.findIndex((match) => match.start >= anchor);
        if (index === -1) index = 0;
        const exact = this.matches.findIndex((match) => match.start === anchor);
        this.currentIndex = exact !== -1 ? exact : index;
        this._updateCount();
        this.renderOverlay();
    }

    _searchFromSelection() {
        this.matches = this.findMatches();
        this._updateButtons();
        if (this.matches.length === 0) {
            this.currentIndex = -1;
            this._updateCount();
            this.renderOverlay();
            return;
        }

        const anchor = this.editor.selectionStart;
        let index = this.matches.findIndex((match) => match.start >= anchor);
        if (index === -1) index = 0;
        this._selectMatch(index);
    }

    findMatches() {
        if (!this.query) return [];
        const flags = this.caseSensitive ? 'g' : 'gi';
        const regex = new RegExp(escapeRegExp(this.query), flags);
        const value = this.editor.value;
        const matches = [];
        let match;

        while ((match = regex.exec(value)) !== null) {
            const start = match.index;
            const end = start + match[0].length;
            if (match[0].length === 0) {
                regex.lastIndex++;
                continue;
            }

            if (this.wholeWord) {
                const before = value[start - 1];
                const after = value[end];
                if ((isWordChar(this.query[0]) && isWordChar(before))
                    || (isWordChar(this.query[this.query.length - 1]) && isWordChar(after))) {
                    continue;
                }
            }

            matches.push({ start, end });
        }

        return matches;
    }

    _selectMatch(index) {
        if (this.matches.length === 0) {
            this.currentIndex = -1;
            this.renderOverlay();
            this._updateCount();
            return;
        }

        const length = this.matches.length;
        this.currentIndex = ((index % length) + length) % length;
        const match = this.matches[this.currentIndex];
        this.editor.setSelectionRange(match.start, match.end);
        revealOffset(this.editor, match.start);
        this._updateCount();
        this.renderOverlay();
    }

    findNext() {
        if (!this.query) return;
        if (this.matches.length === 0) {
            this.refresh();
            if (this.matches.length === 0) return;
            this._selectMatch(0);
            return;
        }
        this._selectMatch(this.currentIndex >= 0 ? this.currentIndex + 1 : 0);
    }

    findPrevious() {
        if (!this.query) return;
        if (this.matches.length === 0) {
            this.refresh();
            if (this.matches.length === 0) return;
            this._selectMatch(this.matches.length - 1);
            return;
        }
        this._selectMatch(this.currentIndex >= 0
            ? this.currentIndex - 1
            : this.matches.length - 1);
    }

    _canEdit() {
        return Boolean(this.editor) && !this.editor.readOnly && !this.editor.disabled;
    }

    replaceCurrent() {
        if (!this._canEdit()) return;
        if (this.matches.length === 0) this.refresh();
        if (this.matches.length === 0 || this.currentIndex < 0) return;

        const match = this.matches[this.currentIndex];
        const value = this.editor.value;
        const replacement = this.replaceInput.value;
        const nextValue = value.slice(0, match.start) + replacement + value.slice(match.end);
        if (nextValue === value) {
            this.findNext();
            return;
        }

        this.editor.value = nextValue;
        const nextCaret = match.start + replacement.length;
        this.editor.setSelectionRange(nextCaret, nextCaret);
        this.onChange?.({ source: 'replace' });

        // После замены ищем следующее совпадение уже в новом тексте.
        this.matches = this.findMatches();
        this._updateButtons();
        this.currentIndex = -1;
        const nextIndex = this.matches.findIndex((item) => item.start >= nextCaret);
        if (this.matches.length > 0) {
            this._selectMatch(nextIndex === -1 ? 0 : nextIndex);
        } else {
            this._updateCount();
            this.renderOverlay();
        }
    }

    replaceAll() {
        if (!this._canEdit()) return;
        if (this.matches.length === 0) this.refresh();
        if (this.matches.length === 0) return;

        const replacement = this.replaceInput.value;
        const value = this.editor.value;
        let result = value;

        for (let i = this.matches.length - 1; i >= 0; i--) {
            const match = this.matches[i];
            result = result.slice(0, match.start) + replacement + result.slice(match.end);
        }

        if (result === value) return;

        const firstStart = this.matches[0].start;
        this.editor.value = result;
        this.editor.setSelectionRange(firstStart, firstStart);
        this.onChange?.({ source: 'replace-all' });

        this.matches = this.findMatches();
        this.currentIndex = -1;
        this._updateButtons();
        const nextIndex = this.matches.findIndex((item) => item.start >= firstStart);
        if (this.matches.length > 0) {
            this._selectMatch(nextIndex === -1 ? 0 : nextIndex);
        } else {
            this._updateCount();
            this.renderOverlay();
        }
    }

    _updateButtons() {
        const hasMatches = this.matches.length > 0;
        const canEdit = this._canEdit();
        const focused = this.panel.contains(document.activeElement)
            ? document.activeElement
            : null;

        this.prevButton.disabled = !hasMatches;
        this.nextButton.disabled = !hasMatches;
        this.panel.querySelectorAll('[data-action="replace"], [data-action="replace-all"]')
            .forEach((button) => {
                button.disabled = !hasMatches || !canEdit;
            });

        // Если кнопка под фокусом стала disabled, браузер переносит фокус
        // на body, и панель перестаёт реагировать на Esc/Enter.
        if (focused && focused.disabled) {
            const target = focused.dataset.action?.startsWith('replace')
                ? this.replaceInput
                : this.findInput;
            target.focus();
        }
    }

    _updateCount() {
        if (!this.query) {
            this.countElement.textContent = '';
            return;
        }
        if (this.matches.length === 0) {
            this.countElement.textContent = 'нет';
            return;
        }
        this.countElement.textContent = `${this.currentIndex + 1} из ${this.matches.length}`;
    }

    renderOverlay() {
        if (!this.layer) return;
        this.layer.replaceChildren();

        if (!this.query || this.matches.length === 0) {
            this.layer.hidden = true;
            return;
        }

        this.layer.hidden = false;
        const limit = Math.min(this.matches.length, 1000);
        const indices = new Set();
        for (let i = 0; i < limit; i++) indices.add(i);
        if (this.currentIndex >= 0) indices.add(this.currentIndex);

        for (const index of indices) {
            const match = this.matches[index];
            if (!match) continue;
            const position = getRangePosition(this.editor, match.start, match.end);
            const marker = document.createElement('span');
            marker.className = 'code-editor-search-match'
                + (index === this.currentIndex ? ' is-current' : '');
            marker.style.width = `${Math.max(1, position.width)}px`;
            marker.style.height = `${position.height}px`;
            marker.style.transform = `translate(${position.x + this.editor.scrollLeft}px, ${position.y + this.editor.scrollTop}px)`;
            this.layer.appendChild(marker);
        }

        this.updateGeometry();
    }

    updateGeometry() {
        if (!this.layer) return;
        this.layer.style.transform = `translate(${-this.editor.scrollLeft}px, ${-this.editor.scrollTop}px)`;
    }

    destroy() {
        this._abort.abort();
        this.container?.classList.remove('is-searching');
        this.panel.remove();
        this.layer.remove();
        this.matches = [];
        this.editor = null;
    }
}
