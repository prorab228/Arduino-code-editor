// --- ES module imports
import { getLanguageProfile } from './languages/index.js';

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export class ErrorHighlighter {
    constructor(options = {}) {
        this.markers = [];
        this.inlineMarkers = [];
        this.tooltip = this.createTooltip();
        // Проверка языка внедряется профилем. Значение по умолчанию сохраняет
        // прежнее поведение при самостоятельном создании ErrorHighlighter.
        this.errorChecker = options.diagnostics
            || options.errorChecker
            || getLanguageProfile('arduino').createDiagnostics();
        this.statusBar = options.statusBar || null;
        this.alert = typeof options.alert === 'function' ? options.alert : null;
        this.showErrors = options.showErrors !== false;
        this.currentEditor = null;
        this.currentIssues = [];
        this.staticIssues = [];
        this.externalIssues = new Map();
        this.scrollHandler = null;
        this.resizeObserver = null;
        this.updateTimeout = null;
        this.measureCanvas = null;
        this.measureContext = null;
    }

    createTooltip() {
        const tooltip = document.createElement('div');
        tooltip.className = 'error-tooltip';
        tooltip.hidden = true;
        document.body.appendChild(tooltip);
        return tooltip;
    }

    setShowErrors(visible) {
        this.showErrors = Boolean(visible);
        this.renderCurrentIssues();
    }

    highlightErrors(code, editorElement) {
        this.currentEditor = editorElement;

        const results = this.errorChecker.checkCode(code);
        this.staticIssues = [
            ...results.errors,
            ...results.warnings,
            ...results.infos
        ];

        this.refreshCombinedIssues({ bind: true });
    }

    normalizeExternalIssues(issues, options = {}) {
        const source = String(options.source || 'external');
        const fallbackType = options.type ? String(options.type) : 'runtime';
        const list = Array.isArray(issues) ? issues : (issues ? [issues] : []);
        const seen = new Set();
        const normalized = [];
        const lineCount = this.currentEditor
            ? this.currentEditor.value.split('\n').length
            : Infinity;

        for (const raw of list) {
            if (!raw || typeof raw !== 'object') continue;

            const line = Math.trunc(Number(raw.line ?? raw.lineNumber));
            if (!Number.isFinite(line) || line < 1 || line > lineCount) continue;

            const rawColumn = Number(raw.column ?? raw.col ?? raw.columnNumber);
            const column = Number.isFinite(rawColumn) && rawColumn >= 0
                ? Math.trunc(rawColumn)
                : 0;

            const rawSeverity = String(raw.severity ?? raw.level ?? 'error').toLowerCase();
            const severity = rawSeverity === 'warning' || rawSeverity === 'warn'
                ? 'warning'
                : (rawSeverity === 'info' ? 'info' : 'error');
            const message = raw.message != null
                ? String(raw.message)
                : (raw.text != null ? String(raw.text) : 'Ошибка');
            const type = raw.type ? String(raw.type) : fallbackType;
            const key = [line, column, severity, type, message].join('\u0000');

            if (seen.has(key)) continue;
            seen.add(key);
            normalized.push({ line, column, severity, type, message, source });
        }

        return normalized;
    }

    setExternalIssues(source = 'external', issues = [], options = {}) {
        const sourceKey = String(source || 'external');
        const normalized = this.normalizeExternalIssues(issues, {
            source: sourceKey,
            type: options.type
        });

        if (normalized.length > 0) this.externalIssues.set(sourceKey, normalized);
        else this.externalIssues.delete(sourceKey);

        this.refreshCombinedIssues({ bind: true });
        return normalized.length;
    }

    clearExternalIssues(source) {
        if (source == null) this.externalIssues.clear();
        else this.externalIssues.delete(String(source));

        this.refreshCombinedIssues();
    }

    combineIssues() {
        const severityOrder = { error: 0, warning: 1, info: 2 };
        const lineCount = this.currentEditor
            ? this.currentEditor.value.split('\n').length
            : Infinity;
        const external = [...this.externalIssues.values()]
            .flat()
            .filter((issue) => issue.line <= lineCount);

        this.currentIssues = [...this.staticIssues, ...external].sort((a, b) => (
            (a.line - b.line)
            || (a.column - b.column)
            || ((severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9))
        ));
    }

    getIssuesBySeverity(severity) {
        return this.currentIssues.filter(issue => issue.severity === severity);
    }

    renderCurrentIssues() {
        this.clearVisualMarkers();
        if (!this.showErrors || !this.currentEditor || this.currentIssues.length === 0) return;
        this.displayIssues(this.currentIssues, this.currentEditor);
        this.updateMarkerPositions(this.currentEditor);
    }

    refreshCombinedIssues({ bind = false } = {}) {
        this.combineIssues();
        if (this.currentEditor) {
            if (bind) {
                this.setupScrollHandler(this.currentEditor);
                this.setupObservers(this.currentEditor);
            }
            this.renderCurrentIssues();
        }
        this.updateStatusBar();
    }

    setupObservers(editorElement) {
        if (this.resizeObserver) {
            this.resizeObserver.disconnect();
        }

        // Только изменение размера. Наблюдение за DOM контейнера приводило
        // к бесконечному пересозданию маркеров: они сами являются его детьми,
        // из-за чего подсказки закрывались каждые ~100 мс.
        this.resizeObserver = new ResizeObserver(() => {
            this.debouncedUpdateMarkers(editorElement);
        });
        this.resizeObserver.observe(editorElement);
    }

    debouncedUpdateMarkers = this.debounce((editorElement) => {
        if (this.currentEditor !== editorElement) return;
        this.renderCurrentIssues();
    }, 100);

    setupScrollHandler(editorElement) {
        if (this.scrollHandler) {
            editorElement.removeEventListener('scroll', this.scrollHandler);
        }

        this.scrollHandler = this.updateMarkerPositions.bind(this, editorElement);
        editorElement.addEventListener('scroll', this.scrollHandler);
    }

    updateMarkerPositions(editorElement) {
        const wrapper = editorElement.parentNode;
        if (!wrapper) return;
        wrapper.style.setProperty('--error-scroll-top', `${editorElement.scrollTop}px`);
        wrapper.style.setProperty('--error-scroll-left', `${editorElement.scrollLeft}px`);
    }

    clearVisualMarkers() {
        this.markers.forEach(marker => {
            if (marker.parentNode) {
                marker.parentNode.removeChild(marker);
            }
        });
        this.markers = [];

        this.inlineMarkers.forEach(marker => {
            if (marker.parentNode) {
                marker.parentNode.removeChild(marker);
            }
        });
        this.inlineMarkers = [];

        this.hideTooltip();
    }

    displayIssues(issues, editorElement) {
        const lines = editorElement.value.split('\n');
        const lineHeight = this.getLineHeight(editorElement);

        const issuesByLine = {};
        issues.forEach(issue => {
            if (!issuesByLine[issue.line]) {
                issuesByLine[issue.line] = [];
            }
            issuesByLine[issue.line].push(issue);
        });

        Object.keys(issuesByLine).forEach(lineNumber => {
            const lineIssues = issuesByLine[lineNumber];
            const lineNum = parseInt(lineNumber);

            if (lineNum >= 1 && lineNum <= lines.length ) {
                this.createLineMarker(lineIssues, editorElement, lineHeight, lineNum);
              //  Для инфы выпиливаем подчеркивание
                if(this.getHighestSeverity(lineIssues)!= 'info') this.createInlineMarkers(lineIssues, editorElement, lineHeight, lineNum, lines[lineNum - 1]);
            }
        });
    }

    createLineMarker(issues, editorElement, lineHeight, lineNumber) {
        const marker = document.createElement('div');
        marker.className = 'error-line-marker';

        const highestSeverity = this.getHighestSeverity(issues);
        const paddingTop = parseInt(window.getComputedStyle(editorElement).paddingTop) || 0;
        const lineTop = (lineNumber - 1) * lineHeight + paddingTop;

        marker.dataset.severity = highestSeverity;
        marker.style.setProperty('--error-marker-left', `${editorElement.offsetLeft}px`);
        marker.style.setProperty('--error-marker-top', `${lineTop}px`);
        marker.style.setProperty('--error-marker-height', `${lineHeight}px`);
        marker.setAttribute('data-line', lineNumber);
        marker.setAttribute('data-original-top', lineTop);

        // Фон маркера лежит под textarea, поэтому отдельная узкая полоса
        // над левым краем перехватывает наведение и клик, не мешая вводу.
        const hitArea = document.createElement('div');
        hitArea.className = 'error-line-hit';
        hitArea.style.setProperty('--error-hit-left', `${editorElement.offsetLeft}px`);
        hitArea.style.setProperty('--error-hit-top', `${lineTop}px`);
        hitArea.style.setProperty('--error-hit-height', `${lineHeight}px`);
        hitArea.setAttribute('data-line', lineNumber);
        hitArea.setAttribute('data-original-top', lineTop);

        const show = (event) => this.showTooltip(event, issues);
        hitArea.addEventListener('mouseenter', show);
        hitArea.addEventListener('mouseleave', () => this.hideTooltip());
        hitArea.addEventListener('click', () => {
            this.navigateToError(editorElement, lineNumber, 0);
        });

        editorElement.parentNode.appendChild(marker);
        editorElement.parentNode.appendChild(hitArea);
        this.markers.push(marker, hitArea);
    }

    createInlineMarkers(issues, editorElement, lineHeight, lineNumber, lineText) {
        const paddingTop = parseInt(window.getComputedStyle(editorElement).paddingTop) || 0;
        const paddingLeft = parseInt(window.getComputedStyle(editorElement).paddingLeft) || 0;
        const lineTop = (lineNumber - 1) * lineHeight + paddingTop;
        const textLeft = editorElement.offsetLeft + paddingLeft;

        issues.forEach(issue => {
            if (issue.column >= 0 && issue.column <= lineText.length) {
                const marker = document.createElement('span');
                marker.className = 'error-inline-marker';

                const column = Math.min(issue.column, lineText.length);
                const columnPosition = textLeft + this.getTextWidth(editorElement, lineText.substring(0, column));
                const columnWidth = this.getColumnWidth(editorElement, column, lineText);

                marker.dataset.severity = issue.severity;
                marker.style.setProperty('--error-inline-left', `${columnPosition}px`);
                marker.style.setProperty('--error-inline-width', `${columnWidth}px`);
                marker.style.setProperty('--error-inline-top', `${lineTop + lineHeight - 4}px`);

                marker.setAttribute('data-line', lineNumber);
                marker.setAttribute('data-column', issue.column);

                marker.addEventListener('mouseenter', (e) => {
                    this.showTooltip(e, [issue]);
                });

                marker.addEventListener('mouseleave', () => {
                    this.hideTooltip();
                });

                marker.addEventListener('click', () => {
                    this.navigateToError(editorElement, issue.line, issue.column);
                });

                editorElement.parentNode.appendChild(marker);
                this.inlineMarkers.push(marker);
            }
        });
    }

    getTextWidth(editorElement, text) {
        if (!this.measureCanvas) {
            this.measureCanvas = document.createElement('canvas');
            this.measureContext = this.measureCanvas.getContext('2d');
        }

        const style = window.getComputedStyle(editorElement);
        if (!this.measureContext) {
            return String(text).length * (parseFloat(style.fontSize) || 14) * 0.55;
        }

        this.measureContext.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        return this.measureContext.measureText(String(text).replace(/\t/g, '    ')).width;
    }

    getColumnWidth(editorElement, column, lineText) {
        const problemText = lineText.substring(column).match(/^\w+/) || [lineText[column] || ' '];
        return this.getTextWidth(editorElement, problemText[0]);
    }

    getHighestSeverity(issues) {
        const severities = { error: 3, warning: 2, info: 1 };
        return issues.reduce((highest, issue) => {
            return severities[issue.severity] > severities[highest] ? issue.severity : highest;
        }, 'info');
    }

    showTooltip(event, issues) {
        if (!this.showErrors || issues.length === 0) return;

        this.tooltip.dataset.severity = this.getHighestSeverity(issues);
        this.tooltip.innerHTML = this.createTooltipContent(issues);
        this.tooltip.hidden = false;

        const tooltipWidth = this.tooltip.offsetWidth;
        const tooltipHeight = this.tooltip.offsetHeight;
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;

        let left = event.clientX + 15;
        let top = event.clientY + 15;

        if (left + tooltipWidth > viewportWidth) {
            left = event.clientX - tooltipWidth - 15;
        }

        if (top + tooltipHeight > viewportHeight) {
            top = event.clientY - tooltipHeight - 15;
        }

        this.tooltip.style.setProperty('--error-tooltip-left', `${left}px`);
        this.tooltip.style.setProperty('--error-tooltip-top', `${top}px`);
    }

    createTooltipContent(issues) {
        const severityIcons = {
            error: '❌',
            warning: '⚠️',
            info: 'ℹ️'
        };

        const typeLabels = {
            syntax: 'Синтаксическая ошибка',
            logic: 'Логическая ошибка',
            style: 'Стилистическая проблема',
            unused: 'Неиспользуемый код',
            arduino: 'Arduino специфика',
            quick: 'Возможная ошибка',
            runtime: 'Ошибка исполнения',
            external: 'Внешняя ошибка'
        };
        const formatType = (issue) => escapeHtml(typeLabels[issue.type] || issue.type || 'Ошибка');
        const formatMessage = (issue) => escapeHtml(issue.message);
        const icon = (issue) => severityIcons[issue.severity] || severityIcons.error;

        if (issues.length === 1) {
            const issue = issues[0];
            return `
                <div class="error-tooltip-single">
                    <span class="error-tooltip-icon">${icon(issue)}</span>
                    <div class="error-tooltip-body">
                        <div class="error-tooltip-title">${formatType(issue)}</div>
                        <div class="error-tooltip-message">${formatMessage(issue)}</div>
                        <div class="error-tooltip-meta">
                            Строка ${issue.line}, позиция ${issue.column + 1}
                        </div>
                    </div>
                </div>
            `;
        } else {
            return `
                <div class="error-tooltip-list">
                    <div class="error-tooltip-list-title">
                        ${issues.length} проблем в строке ${issues[0].line}
                    </div>
                    ${issues.map(issue => `
                        <div class="error-tooltip-list-item">
                            <div class="error-tooltip-list-head">
                                <span class="error-tooltip-list-icon">${icon(issue)}</span>
                                <span class="error-tooltip-list-type">${formatType(issue)}</span>
                            </div>
                            <div class="error-tooltip-list-message">${formatMessage(issue)}</div>
                        </div>
                    `).join('')}
                </div>
            `;
        }
    }

    hideTooltip() {
        this.tooltip.hidden = true;
    }

    navigateToError(editorElement, line, column) {
        const lines = editorElement.value.split('\n');
        let position = 0;

        for (let i = 0; i < line - 1; i++) {
            position += lines[i].length + 1;
        }

        position += Math.max(0, column);

        editorElement.focus();
        editorElement.setSelectionRange(position, position);

        const lineHeight = this.getLineHeight(editorElement);
        const visibleLines = Math.floor(editorElement.clientHeight / lineHeight);
        const targetLine = Math.max(0, line - Math.floor(visibleLines / 2));

        editorElement.scrollTop = targetLine * lineHeight;

        this.highlightLineTemporarily(editorElement, line);
    }

    highlightLineTemporarily(editorElement, lineNumber) {
        const lineHeight = this.getLineHeight(editorElement);
        const paddingTop = parseInt(window.getComputedStyle(editorElement).paddingTop) || 0;
        const lineTop = (lineNumber - 1) * lineHeight + paddingTop - editorElement.scrollTop;

        const highlight = document.createElement('div');
        highlight.className = 'error-highlight-temporary';
        highlight.style.setProperty('--error-temporary-left', `${editorElement.offsetLeft}px`);
        highlight.style.setProperty('--error-temporary-top', `${lineTop}px`);
        highlight.style.setProperty('--error-temporary-height', `${lineHeight}px`);

        editorElement.parentNode.appendChild(highlight);

        setTimeout(() => {
            if (highlight.parentNode) {
                highlight.parentNode.removeChild(highlight);
            }
        }, 2000);
    }

    updateStatusBar() {
        if (!this.statusBar) return;

        const errorCount = this.getIssuesBySeverity('error').length;
        const warningCount = this.getIssuesBySeverity('warning').length;
        const infoCount = this.getIssuesBySeverity('info').length;

        this.statusBar.innerHTML = `
            <div data-tooltip-title='Ошибки' class="status-item ${errorCount > 0 ? 'has-errors' : ''}">
                <span class="status-icon">❌</span>
                <span class="status-count">${errorCount}</span>
            </div>
            <div data-tooltip-title='Предупреждения' class="status-item ${warningCount > 0 ? 'has-warnings' : ''}">
                <span class="status-icon">⚠️</span>
                <span class="status-count">${warningCount}</span>
            </div>
            <div data-tooltip-title='Заметки' class="status-item ${infoCount > 0 ? 'has-info' : ''}">
                <span class="status-icon">ℹ️</span>
                <span class="status-count">${infoCount}</span>
            </div>
            <div class="status-spacer"></div>
            <div data-tooltip-title='Помощь' class="status-help">
                <span class="help-icon">?</span>
            </div>
        `;

        this.addStatusBarEventListeners();
    }

    addStatusBarEventListeners() {
        if (!this.statusBar) return;
        const errorItem = this.statusBar.querySelector('.status-item.has-errors');
        const warningItem = this.statusBar.querySelector('.status-item.has-warnings');
        const infoItem = this.statusBar.querySelector('.status-item.has-info');
        const helpItem = this.statusBar.querySelector('.status-help');

        if (errorItem) {
            errorItem.addEventListener('click', () => {
                if (this.currentEditor) {
                    this.navigateToNextIssue(this.getIssuesBySeverity('error'), this.currentEditor);
                }
            });
        }

        if (warningItem) {
            warningItem.addEventListener('click', () => {
                if (this.currentEditor) {
                    this.navigateToNextIssue(this.getIssuesBySeverity('warning'), this.currentEditor);
                }
            });
        }

        if (infoItem) {
            infoItem.addEventListener('click', () => {
                if (this.currentEditor) {
                    this.navigateToNextIssue(this.getIssuesBySeverity('info'), this.currentEditor);
                }
            });
        }

        if (helpItem) {
            helpItem.addEventListener('click', () => {
                this.showErrorHelp();
            });
        }
    }

    showErrorHelp() {
        const helpMessage = `
❌ Ошибки: Критические проблемы, которые помешают компиляции кода
⚠️ Предупреждения: Потенциальные проблемы, которые стоит исправить
ℹ️ Заметки: Рекомендации по улучшению кода

Горячие клавиши:
• Ctrl+. - Следующая ошибка
• Ctrl+Shift+. - Предыдущая ошибка
• Клик на маркер - Перейти к ошибке
• Наведение на маркер - Показать описание
        `;
        const html = helpMessage.trim().replace(/\n/g, '<br>');
        if (this.alert) {
            this.alert(html, 'Ошибки и предупреждения');
        } else if (typeof globalThis.alert === 'function') {
            globalThis.alert(`Ошибки и предупреждения\n\n${helpMessage.trim()}`);
        }
    }

    getLineHeight(editorElement) {
        const computedStyle = window.getComputedStyle(editorElement);
        const lineHeight = parseFloat(computedStyle.lineHeight);
        if (Number.isFinite(lineHeight) && lineHeight > 0) return lineHeight;
        return (parseFloat(computedStyle.fontSize) || 14) * 1.5;
    }

    clearErrors() {
        if (this.resizeObserver) {
            this.resizeObserver.disconnect();
            this.resizeObserver = null;
        }

        if (this.scrollHandler && this.currentEditor) {
            this.currentEditor.removeEventListener('scroll', this.scrollHandler);
        }

        this.clearVisualMarkers();
        this.staticIssues = [];
        this.externalIssues.clear();
        this.currentIssues = [];
        this.updateStatusBar();
    }

    navigateToNextIssue(issues, editorElement) {
        if (issues.length === 0) return;

        const currentPosition = editorElement.selectionStart;
        const lines = editorElement.value.split('\n');

        let nextIssue = null;
        for (const issue of issues) {
            let issuePosition = 0;
            for (let i = 0; i < issue.line - 1; i++) {
                issuePosition += lines[i].length + 1;
            }
            issuePosition += issue.column;

            if (issuePosition > currentPosition) {
                nextIssue = issue;
                break;
            }
        }

        if (!nextIssue) {
            nextIssue = issues[0];
        }

        this.navigateToError(editorElement, nextIssue.line, nextIssue.column);
    }

    forceUpdateMarkers(editorElement) {
        if (!this.showErrors || !editorElement || !this.currentIssues.length) return;

        this.clearVisualMarkers();

        setTimeout(() => {
            if (!this.showErrors) return;
            this.displayIssues(this.currentIssues, editorElement);
            this.updateMarkerPositions(editorElement);
        }, 10);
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

    debugErrors(code) {
        const results = this.errorChecker.checkCode(code);
        console.group('🔍 Анализ кода');
        console.log('❌ Ошибки:', results.errors);
        console.log('⚠️ Предупреждения:', results.warnings);
        console.log('ℹ️ Информация:', results.infos);
        console.groupEnd();
        return results;
    }

    destroy() {
        this.clearErrors();
        this.tooltip.remove();
        this.measureCanvas = null;
        this.measureContext = null;
    }
}
