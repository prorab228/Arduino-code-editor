import { defineLanguage } from './defineLanguage.js';
import { registerLanguageProfile } from './registry.js';

const BUILTIN_INDEX_URL = new URL('../../languages/index.json', import.meta.url).href;
const PLUGIN_KINDS = ['completion', 'diagnostics', 'formatter', 'editing'];

const manifestCache = new Map();
const indexCache = new Map();
const scriptCache = new Map();

function publicUrl(path) {
    if (path instanceof URL) return path.href;
    const base = globalThis.document?.baseURI || import.meta.url;
    try {
        return new URL(String(path), base).href;
    } catch (cause) {
        throw new Error(`CodeEditor: некорректный URL «${path}»`, { cause });
    }
}

async function fetchJson(url, description) {
    // Node-тесты хостов импортируют библиотеку напрямую с file://, где fetch
    // недоступен. В браузере и Electron (app://, http://) эта ветка не
    // выполняется, поэтому штатное ограничение загрузки не меняется.
    if (url.startsWith('file:') && typeof process !== 'undefined' && process.versions?.node) {
        let text;
        try {
            const { readFile } = await import('node:fs/promises');
            text = await readFile(new URL(url), 'utf8');
        } catch (cause) {
            throw new Error(`CodeEditor: не удалось загрузить ${description} ${url}`, { cause });
        }
        try {
            return JSON.parse(text);
        } catch (cause) {
            throw new Error(`CodeEditor: ${description} ${url} не является корректным JSON`, { cause });
        }
    }

    let response;
    try {
        response = await fetch(url);
    } catch (cause) {
        throw new Error(`CodeEditor: не удалось загрузить ${description} ${url}`, { cause });
    }
    if (!response.ok) {
        throw new Error(`CodeEditor: ${description} ${url} вернул HTTP ${response.status}`);
    }
    try {
        return await response.json();
    } catch (cause) {
        throw new Error(`CodeEditor: ${description} ${url} не является корректным JSON`, { cause });
    }
}

function isObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isModuleReference(value) {
    return isObject(value) && typeof value.module === 'string';
}

function resolveRelative(value, manifestUrl) {
    return typeof value === 'string' ? new URL(value, manifestUrl).href : value;
}

async function importPlugin(reference, manifestUrl, kind) {
    const moduleUrl = new URL(reference.module, manifestUrl).href;
    let namespace;
    try {
        namespace = await import(moduleUrl);
    } catch (cause) {
        throw new Error(`CodeEditor: не удалось загрузить плагин ${kind} из ${moduleUrl}`, { cause });
    }
    const exportName = reference.export || 'default';
    const factory = namespace[exportName];
    if (typeof factory !== 'function') {
        throw new Error(
            `CodeEditor: плагин ${kind} ${moduleUrl} не экспортирует функцию «${exportName}»`
        );
    }
    return factory;
}

function loadScript(url) {
    if (scriptCache.has(url)) return scriptCache.get(url);
    const promise = new Promise((resolve, reject) => {
        if (typeof document === 'undefined') {
            reject(new Error('CodeEditor: для загрузки грамматики нужен DOM/document'));
            return;
        }
        const script = document.createElement('script');
        script.src = url;
        script.async = true;
        script.dataset.codeEditorGrammar = 'true';
        script.addEventListener('load', () => {
            script.remove();
            resolve();
        }, { once: true });
        script.addEventListener('error', () => {
            script.remove();
            scriptCache.delete(url);
            reject(new Error(`CodeEditor: не удалось загрузить грамматику ${url}`));
        }, { once: true });
        document.head.appendChild(script);
    });
    scriptCache.set(url, promise);
    return promise;
}

async function ensureHighlightGrammar(definition) {
    if (!globalThis.hljs?.getLanguage) return;
    const language = definition.highlightLanguage;
    if (globalThis.hljs.getLanguage(language)) return;

    const scripts = Array.isArray(definition.highlightScripts)
        ? definition.highlightScripts
        : [];
    for (const script of scripts) await loadScript(script);

    if (!globalThis.hljs.getLanguage(language)) {
        throw new Error(
            `CodeEditor: грамматика highlight.js «${language}» для языка «${definition.id}» не зарегистрирована. `
            + 'Добавьте highlightScripts в манифест или подключите грамматику на странице.'
        );
    }
}

async function prepareDefinition(raw, manifestUrl) {
    if (!isObject(raw)) {
        throw new TypeError(`CodeEditor: манифест ${manifestUrl} должен содержать JSON-объект`);
    }
    const definition = { ...raw };

    if (typeof raw.highlightScripts === 'string') {
        definition.highlightScripts = [resolveRelative(raw.highlightScripts, manifestUrl)];
    } else if (Array.isArray(raw.highlightScripts)) {
        definition.highlightScripts = raw.highlightScripts.map(
            (script) => resolveRelative(script, manifestUrl)
        );
    }

    const plugins = {};
    for (const kind of PLUGIN_KINDS) {
        if (isModuleReference(definition[kind])) {
            plugins[kind] = await importPlugin(definition[kind], manifestUrl, kind);
        }
    }

    if (isObject(raw.completion)) {
        const completion = { ...raw.completion };
        if (typeof completion.snippets === 'string') {
            completion.snippets = resolveRelative(completion.snippets, manifestUrl);
        }
        if (typeof completion.catalog === 'string') {
            const catalogUrl = resolveRelative(completion.catalog, manifestUrl);
            const catalog = await fetchJson(catalogUrl, 'каталог подсказок');
            if (!isObject(catalog)) {
                throw new TypeError(`CodeEditor: каталог подсказок ${catalogUrl} должен быть JSON-объектом`);
            }
            completion.catalog = catalog;
        }
        definition.completion = completion;
    }

    return { definition, plugins };
}

async function loadManifest(manifestUrl) {
    const raw = await fetchJson(manifestUrl, 'манифест языка');
    const { definition, plugins } = await prepareDefinition(raw, manifestUrl);
    const profile = defineLanguage(definition, plugins);
    await ensureHighlightGrammar(definition);
    registerLanguageProfile(profile);
    return profile;
}

/**
 * Загружает один language.json (и связанные с ним каталоги и плагины),
 * компилирует профиль общей фабрикой и регистрирует его для CodeEditor.
 */
export function loadLanguage(manifest, options = {}) {
    const manifestUrl = publicUrl(manifest);
    if (!options.force && manifestCache.has(manifestUrl)) {
        return manifestCache.get(manifestUrl);
    }
    if (options.force) manifestCache.delete(manifestUrl);

    const promise = loadManifest(manifestUrl).catch((error) => {
        manifestCache.delete(manifestUrl);
        throw error;
    });
    manifestCache.set(manifestUrl, promise);
    return promise;
}

/**
 * Загружает индекс { "languages": ["./arduino/language.json", ...] }.
 * Без аргумента загружает встроенный индекс языков.
 */
export function loadLanguages(index = BUILTIN_INDEX_URL, options = {}) {
    const indexUrl = publicUrl(index);
    if (!options.force && indexCache.has(indexUrl)) return indexCache.get(indexUrl);
    if (options.force) indexCache.delete(indexUrl);

    const promise = (async () => {
        const data = await fetchJson(indexUrl, 'индекс языков');
        const entries = Array.isArray(data) ? data : data?.languages;
        if (!Array.isArray(entries)) {
            throw new TypeError(
                `CodeEditor: индекс языков ${indexUrl} должен содержать массив languages`
            );
        }
        const profiles = [];
        for (let index = 0; index < entries.length; index++) {
            const entry = entries[index];
            if (typeof entry !== 'string' || !entry.trim()) {
                throw new TypeError(
                    `CodeEditor: элемент languages[${index}] в ${indexUrl} должен быть строкой с URL манифеста`
                );
            }
            profiles.push(await loadLanguage(new URL(entry, indexUrl).href, options));
        }
        return profiles;
    })().catch((error) => {
        indexCache.delete(indexUrl);
        throw error;
    });
    indexCache.set(indexUrl, promise);
    return promise;
}
