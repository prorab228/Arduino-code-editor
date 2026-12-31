// --- ES module imports
import { SuggestionProvider } from './suggestionProviders.js';

// JSON-файлы сниппетов и пользовательских подсказок. Путь по умолчанию
// считается от самой библиотеки, а языковые манифесты передают свой URL
// явно, поэтому копии в kontrLibs/ и vendor/ находят свои данные.
export const DEFAULT_SNIPPETS_URL = new URL('../languages/arduino/snippets.json', import.meta.url).href;

const documentCache = new Map();

function resolveFileUrl(file) {
    if (file instanceof URL) return file.href;
    if (typeof file !== 'string' || !file.trim()) return null;
    try {
        return new URL(file, document.baseURI).href;
    } catch (_error) {
        return null;
    }
}

async function loadDocument(url) {
    if (documentCache.has(url)) return documentCache.get(url);

    const promise = fetch(url)
        .then((response) => {
            if (!response.ok) {
                throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
            }
            return response.json();
        })
        .catch((error) => {
            // Неудачная загрузка не должна «залипать» в кеше: файл могут
            // положить на место позже и перезагрузить редактор.
            documentCache.delete(url);
            throw error;
        });

    documentCache.set(url, promise);
    return promise;
}

function isSnippetEntry(entry) {
    return Boolean(entry && typeof entry === 'object' && !Array.isArray(entry)
        && (entry.prefix || entry.body));
}

function normalizeDocument(data) {
    const snippets = [];
    const completions = [];

    const collect = (list, fallbackType) => {
        if (!Array.isArray(list)) return;
        for (const entry of list) {
            if (!entry || typeof entry !== 'object') continue;
            if (fallbackType === 'snippet' || (fallbackType == null && isSnippetEntry(entry))) {
                snippets.push(entry);
            } else {
                completions.push(entry);
            }
        }
    };

    if (Array.isArray(data)) {
        collect(data, null);
    } else if (data && typeof data === 'object') {
        collect(data.snippets, 'snippet');
        collect(data.completions, 'completion');
    }

    return { snippets, completions };
}

// Разворачивает $0 / ${0} и ${N:значение}. Навигацию по нескольким
// placeholder'ам не делаем: после вставки курсор встаёт в $0 (или в конец).
export function expandSnippetBody(body) {
    const source = String(body ?? '');
    const pattern = /\$\{(\d+)(?::([^}]*))?\}|\$(\d+)/g;
    let output = '';
    let cursor = null;
    let lastIndex = 0;
    let match;

    while ((match = pattern.exec(source)) !== null) {
        output += source.slice(lastIndex, match.index);
        const index = Number(match[1] ?? match[3]);
        const fallback = match[2] ?? '';

        if (index === 0) {
            if (cursor === null) cursor = output.length;
        } else {
            output += fallback;
        }

        lastIndex = match.index + match[0].length;
    }

    output += source.slice(lastIndex);
    if (cursor === null) cursor = output.length;

    return { text: output, cursor };
}

export class CompletionProvider extends SuggestionProvider {
    constructor(options = {}) {
        super();

        this.useDefaultSnippets = options.includeDefaultSnippets !== false;
        this.defaultSnippetFiles = options.defaultSnippetFiles === undefined
            ? [DEFAULT_SNIPPETS_URL]
            : (Array.isArray(options.defaultSnippetFiles)
                ? options.defaultSnippetFiles
                : (options.defaultSnippetFiles ? [options.defaultSnippetFiles] : []));
        this.completionFiles = Array.isArray(options.completionFiles)
            ? options.completionFiles
            : (options.completionFiles ? [options.completionFiles] : []);
        this.customCompletions = Array.isArray(options.customCompletions)
            ? options.customCompletions
            : [];

        this.snippets = [];
        this.fileCompletions = [];
        this.suggestionById = new Map();
        this.isReady = false;
        this._destroyed = false;
        this._loadPromise = null;

        this.rebuildSuggestions();
        this.loadPromise = this.load();
    }

    async load() {
        const files = [];
        if (this.useDefaultSnippets) files.push(...this.defaultSnippetFiles);
        for (const file of this.completionFiles) {
            const url = resolveFileUrl(file);
            if (url) files.push(url);
        }
        if (files.length === 0) {
            this.isReady = true;
            return;
        }

        const results = await Promise.allSettled(
            [...new Set(files)].map(async (url) => ({
                url,
                data: normalizeDocument(await loadDocument(url))
            }))
        );

        if (this._destroyed) return;

        for (const result of results) {
            if (result.status === 'rejected') {
                console.warn('CodeEditor: не удалось загрузить файл подсказок:', result.reason);
                continue;
            }
            const { url, data } = result.value;
            this.addSnippets(data.snippets);
            this.fileCompletions.push(...data.completions);
            if (data.completions.length === 0 && data.snippets.length === 0) {
                console.warn(`CodeEditor: файл подсказок пуст: ${url}`);
            }
        }

        this.isReady = true;
        this.rebuildSuggestions();
    }

    addSnippets(list) {
        for (const entry of list) {
            const prefix = String(entry.prefix ?? entry.label ?? '').trim();
            const body = String(entry.body ?? '');
            if (!prefix || !body.trim()) continue;
            this.snippets.push({
                prefix,
                label: String(entry.label ?? prefix),
                detail: entry.detail ? String(entry.detail) : 'сниппет',
                body
            });
        }
    }

    rebuildSuggestions() {
        const suggestions = [];
        const byId = new Map();

        for (const snippet of this.snippets) {
            const suggestion = {
                id: `snippet:${snippet.prefix}`,
                matchText: snippet.prefix,
                displayText: snippet.label,
                insertText: snippet.body,
                type: 'snippet',
                typeLabel: 'сниппет',
                cursorOffset: 0,
                detail: snippet.detail,
                isSnippet: true,
                snippet
            };
            suggestions.push(suggestion);
            byId.set(suggestion.id, suggestion);
        }

        const addCompletion = (entry) => {
            if (!entry || typeof entry !== 'object') return;
            const label = String(entry.label ?? entry.matchText ?? '').trim();
            if (!label) return;
            const insertText = String(entry.insertText ?? label);
            const suggestion = {
                id: `completion:${label}`,
                matchText: label,
                displayText: entry.displayText ? String(entry.displayText) : label,
                insertText,
                type: entry.type ? String(entry.type) : 'custom',
                typeLabel: entry.typeLabel ? String(entry.typeLabel) : 'пользовательская',
                cursorOffset: Number(entry.cursorOffset) || 0,
                detail: entry.detail ? String(entry.detail) : '',
                isCustom: true
            };
            suggestions.push(suggestion);
            byId.set(suggestion.id, suggestion);
        };

        this.fileCompletions.forEach(addCompletion);
        this.customCompletions.forEach(addCompletion);

        this.suggestions = suggestions;
        this.suggestionById = byId;
    }

    getSuggestions(currentWord) {
        const query = String(currentWord ?? '').toLowerCase();
        if (!query) return [];

        return this.suggestions
            .filter((suggestion) => suggestion.matchText.toLowerCase().startsWith(query))
            .sort((a, b) => {
                const aExact = a.matchText.toLowerCase() === query ? 0 : 1;
                const bExact = b.matchText.toLowerCase() === query ? 0 : 1;
                if (aExact !== bExact) return aExact - bExact;
                if (a.type === 'snippet' && b.type !== 'snippet') return -1;
                if (a.type !== 'snippet' && b.type === 'snippet') return 1;
                return 0;
            })
            .slice(0, 50);
    }

    getSnippetByPrefix(prefix) {
        const query = String(prefix ?? '').toLowerCase();
        if (!query) return null;
        return this.snippets.find((snippet) => snippet.prefix.toLowerCase() === query) || null;
    }

    getSuggestionForSnippet(snippet) {
        return this.suggestionById.get(`snippet:${snippet.prefix}`) || null;
    }

    destroy() {
        this._destroyed = true;
        this.suggestions = [];
        this.suggestionById.clear();
    }
}

export function normalizeCompletionFiles(files) {
    if (files == null) return [];
    return Array.isArray(files) ? files : [files];
}
