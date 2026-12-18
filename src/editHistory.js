// Простая история состояний textarea. Нужна, чтобы программные правки
// (форматирование, замена, сниппеты, мультикурсор) отменялись одной
// командой Ctrl+Z и не зависели от устаревшего document.execCommand.

function sameSnapshot(a, b) {
    return a.value === b.value
        && a.selectionStart === b.selectionStart
        && a.selectionEnd === b.selectionEnd;
}

export class EditHistory {
    constructor(options = {}) {
        const limit = Number(options.limit);
        this.limit = Number.isFinite(limit) && limit > 0 ? Math.trunc(limit) : 200;
        this.mergeWindow = Number.isFinite(Number(options.mergeWindow))
            ? Number(options.mergeWindow)
            : 700;
        this.entries = [];
        this.index = -1;
        this.lastGroup = null;
        this.lastRecordedAt = 0;
    }

    reset(snapshot) {
        this.entries = [{ ...snapshot }];
        this.index = 0;
        this.lastGroup = null;
        this.lastRecordedAt = 0;
    }

    record(snapshot, options = {}) {
        if (!snapshot) return;
        if (this.entries.length === 0) {
            this.reset(snapshot);
            return;
        }

        const current = this.entries[this.index];
        if (current && sameSnapshot(current, snapshot)) return;

        if (this.index < this.entries.length - 1) {
            this.entries.length = this.index + 1;
        }

        const now = Date.now();
        const group = options.group || null;
        const mergeWindow = Number.isFinite(Number(options.mergeWindow))
            ? Number(options.mergeWindow)
            : this.mergeWindow;

        if (group
            && this.index === this.entries.length - 1
            && this.lastGroup === group
            && now - this.lastRecordedAt <= mergeWindow) {
            this.entries[this.index] = { ...snapshot };
        } else {
            this.entries.push({ ...snapshot });
            this.index = this.entries.length - 1;
        }

        this.lastGroup = group;
        this.lastRecordedAt = now;

        if (this.entries.length > this.limit) {
            const excess = this.entries.length - this.limit;
            this.entries.splice(0, excess);
            this.index = Math.max(0, this.index - excess);
        }
    }

    breakGroup() {
        this.lastGroup = null;
    }

    canUndo() {
        return this.index > 0;
    }

    canRedo() {
        return this.index >= 0 && this.index < this.entries.length - 1;
    }

    undo() {
        if (!this.canUndo()) return null;
        this.index--;
        this.lastGroup = null;
        return { ...this.entries[this.index] };
    }

    redo() {
        if (!this.canRedo()) return null;
        this.index++;
        this.lastGroup = null;
        return { ...this.entries[this.index] };
    }

    clear() {
        this.entries = [];
        this.index = -1;
        this.lastGroup = null;
        this.lastRecordedAt = 0;
    }
}
