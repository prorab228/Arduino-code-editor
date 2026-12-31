// --- ES module imports
import { getCaretPosition, getOffsetFromPoint } from './textGeometry.js';

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

export class MultiCursorManager {
    constructor(options = {}) {
        this.editor = options.editor || null;
        this.container = options.container || null;
        this.onChange = typeof options.onChange === 'function' ? options.onChange : null;
        this.onCursorsChange = typeof options.onCursorsChange === 'function'
            ? options.onCursorsChange
            : null;

        const indentSize = Number(options.indentSize);
        this.indentSize = Number.isFinite(indentSize) && indentSize > 0
            ? Math.min(8, Math.trunc(indentSize))
            : 2;
        this.indentString = ' '.repeat(this.indentSize);
        // Языковой профиль решает, нужен ли дополнительный отступ после Enter.
        // Без переданного обработчика сохраняется прежнее поведение Arduino.
        this.getExtraIndent = typeof options.getExtraIndent === 'function'
            ? options.getExtraIndent
            : ({ linePrefix, indentString }) => (
                linePrefix.trimEnd().endsWith('{') ? indentString : ''
            );
        this.positions = [];
        this._abort = new AbortController();
        this._applying = false;

        this.layer = document.createElement('div');
        this.layer.className = 'code-editor-cursor-layer';
        this.layer.hidden = true;
        this.layer.setAttribute('aria-hidden', 'true');
        this.container.appendChild(this.layer);

        this.bindEvents();
    }

    get hasCursors() {
        return this.positions.length > 0;
    }

    bindEvents() {
        const signal = this._abort.signal;

        this.editor.addEventListener('mousedown', (event) => {
            if (!this.editor || this.editor.readOnly || this.editor.disabled) return;
            if (event.altKey) {
                event.preventDefault();
                const offset = getOffsetFromPoint(this.editor, event.clientX, event.clientY);
                this.addCursor(offset);
                this.editor.focus();
                return;
            }
            if (this.positions.length > 0) this.clear();
        }, { signal });

        this.editor.addEventListener('paste', (event) => {
            if (this.positions.length === 0 || this.editor.readOnly || this.editor.disabled) return;
            const text = event.clipboardData?.getData('text/plain');
            if (!text) return;
            event.preventDefault();
            this.insertTextAtCursors(text, 'paste');
        }, { signal });

        this.editor.addEventListener('compositionstart', () => {
            if (this.positions.length > 0) this.clear();
        }, { signal });

        this.editor.addEventListener('scroll', () => this.update(), { signal });
        this.editor.addEventListener('focus', () => this.update(), { signal });
        this.editor.addEventListener('blur', () => this.update(), { signal });
        window.addEventListener('resize', () => this.update(), { signal });
    }

    addCursor(offset) {
        const primaryStart = this.editor.selectionStart;
        const primaryEnd = this.editor.selectionEnd;

        if (primaryStart !== primaryEnd && offset >= primaryStart && offset <= primaryEnd) {
            return;
        }
        if (offset === primaryStart) return;
        if (this.positions.includes(offset)) return;

        this.positions.push(offset);
        this.positions.sort((a, b) => a - b);
        this.onCursorsChange?.(this.positions.length);
        this.update();
    }

    clear() {
        if (this.positions.length === 0) return;
        this.positions = [];
        this.layer.hidden = true;
        this.layer.replaceChildren();
        this.onCursorsChange?.(0);
    }

    update() {
        if (!this.editor || !this.layer) return;
        this.layer.replaceChildren();

        if (this.positions.length === 0 || document.activeElement !== this.editor) {
            this.layer.hidden = true;
            return;
        }

        const length = this.editor.value.length;
        const unique = [...new Set(this.positions)]
            .map((position) => clamp(position, 0, length))
            .sort((a, b) => a - b);
        this.positions = unique;

        if (unique.length === 0) {
            this.layer.hidden = true;
            return;
        }

        this.layer.hidden = false;
        for (const position of unique) {
            const rect = getCaretPosition(this.editor, position);
            const caret = document.createElement('div');
            caret.className = 'code-editor-cursor';
            caret.style.height = `${rect.height}px`;
            caret.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
            this.layer.appendChild(caret);
        }
    }

    handleKeyDown(event) {
        if (!this.editor || this.positions.length === 0) return false;
        if (this.editor.readOnly || this.editor.disabled) {
            this.clear();
            return false;
        }

        if (event.key === 'Escape') {
            event.preventDefault();
            this.clear();
            return true;
        }

        if (event.key === 'Tab') {
            if (event.shiftKey) {
                // Отступ назад — операция над строками; отдаём её менеджеру
                // отступов выбранного языкового профиля.
                this.clear();
                return false;
            }
            event.preventDefault();
            this.insertTextAtCursors(this.indentString, 'indent');
            return true;
        }

        if (event.key === 'Enter') {
            event.preventDefault();
            this.insertEnterAtCursors();
            return true;
        }

        if (event.key === 'Backspace' || event.key === 'Delete') {
            event.preventDefault();
            this.deleteAtCursors(event.key === 'Backspace');
            return true;
        }

        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
            // Дополнительные каретки не умеют независимо перемещаться; чтобы
            // не оставлять «зависшие» позиции, при навигации сворачиваем их.
            this.clear();
            return false;
        }

        if (event.key.length === 1
            && !event.ctrlKey
            && !event.metaKey
            && !event.isComposing) {
            event.preventDefault();
            this.insertTextAtCursors(event.key, 'type');
            return true;
        }

        return false;
    }

    _cursorStates() {
        const primary = {
            start: this.editor.selectionStart,
            end: this.editor.selectionEnd,
            primary: true
        };
        const selected = primary.start !== primary.end;
        const extras = [];
        const seen = new Set();

        for (const position of this.positions) {
            if (position === primary.start || position === primary.end) continue;
            if (selected && position > primary.start && position < primary.end) continue;
            if (seen.has(position)) continue;
            seen.add(position);
            extras.push({ start: position, end: position, primary: false });
        }

        return [primary, ...extras];
    }

    insertTextAtCursors(text, source = 'type') {
        const states = this._cursorStates();
        const edits = states.map((state) => ({
            owner: state.primary ? 'primary' : 'extra',
            start: state.start,
            end: state.end,
            text,
            caretOffset: text.length
        }));
        this._applyEdits(edits, source);
    }

    insertEnterAtCursors() {
        const states = this._cursorStates();
        const edits = states.map((state) => {
            const enterText = this._enterText(state.start);
            return {
                owner: state.primary ? 'primary' : 'extra',
                start: state.start,
                end: state.end,
                text: enterText,
                caretOffset: enterText.length
            };
        });
        this._applyEdits(edits, 'enter');
    }

    deleteAtCursors(backward) {
        const states = this._cursorStates();
        const value = this.editor.value;
        const edits = states.map((state) => {
            if (state.end > state.start) {
                return {
                    owner: state.primary ? 'primary' : 'extra',
                    start: state.start,
                    end: state.end,
                    text: '',
                    caretOffset: 0
                };
            }

            if (backward) {
                const start = Math.max(0, state.start - 1);
                return {
                    owner: state.primary ? 'primary' : 'extra',
                    start,
                    end: state.start,
                    text: '',
                    caretOffset: 0
                };
            }

            return {
                owner: state.primary ? 'primary' : 'extra',
                start: state.start,
                end: Math.min(value.length, state.start + 1),
                text: '',
                caretOffset: 0
            };
        });
        this._applyEdits(edits, backward ? 'backspace' : 'delete');
    }

    _enterText(position) {
        const value = this.editor.value;
        const lineStart = position === 0 ? 0 : value.lastIndexOf('\n', position - 1) + 1;
        const linePrefix = value.slice(lineStart, position);
        const line = value.slice(lineStart);
        const baseIndent = (line.match(/^[ \t]*/) || [''])[0];
        const extraIndent = this.getExtraIndent({
            value,
            position,
            lineStart,
            linePrefix,
            baseIndent,
            textBeforeCursor: value.slice(0, position),
            indentString: this.indentString
        }) || '';
        return `\n${baseIndent}${extraIndent}`;
    }

    _applyEdits(edits, source) {
        if (!edits.length) return false;

        const value = this.editor.value;
        const sorted = edits
            .map((edit) => ({
                ...edit,
                start: clamp(edit.start, 0, value.length),
                end: clamp(edit.end, edit.start, value.length)
            }))
            .sort((a, b) => a.start - b.start || a.end - b.end);

        const filtered = [];
        let previousEnd = -1;
        for (const edit of sorted) {
            if (filtered.length > 0 && edit.start < previousEnd) {
                continue;
            }
            filtered.push(edit);
            previousEnd = Math.max(previousEnd, edit.end);
        }

        let result = '';
        let last = 0;
        let delta = 0;
        let primaryCaret = null;
        const extras = [];

        for (const edit of filtered) {
            result += value.slice(last, edit.start);
            const newStart = edit.start + delta;
            result += edit.text;
            const caret = newStart + (edit.caretOffset ?? edit.text.length);

            if (edit.owner === 'primary') {
                primaryCaret = caret;
            } else {
                extras.push(caret);
            }

            delta += edit.text.length - (edit.end - edit.start);
            last = edit.end;
        }

        result += value.slice(last);
        if (result === value) return false;

        if (primaryCaret === null) {
            primaryCaret = clamp(this.editor.selectionStart, 0, result.length);
        }

        const length = result.length;
        const primary = clamp(primaryCaret, 0, length);
        const positions = [...new Set(extras
            .map((position) => clamp(position, 0, length))
            .filter((position) => position !== primary))];

        this.editor.value = result;
        this.editor.setSelectionRange(primary, primary);
        this.positions = positions;
        this.onChange?.({ source: 'multi-cursor', group: source });
        this.update();
        this.onCursorsChange?.(this.positions.length);
        return true;
    }

    destroy() {
        this._abort.abort();
        this.layer.remove();
        this.positions = [];
        this.editor = null;
    }
}
