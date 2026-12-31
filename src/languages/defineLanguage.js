import { EMPTY_DIAGNOSTICS, getEngine } from './engines.js';

const SECTION_NAMES = ['completion', 'diagnostics', 'formatter', 'editing'];

function normalizeSection(value, name) {
    if (value == null) return null;
    if (typeof value === 'string') return { engine: value };
    if (typeof value === 'object' && !Array.isArray(value)) return { ...value };
    throw new TypeError(`CodeEditor: поле «${name}» должно быть строкой, объектом или null`);
}

function resolveFactory(kind, config, plugin) {
    if (typeof plugin === 'function') return plugin;

    if (kind === 'completion') {
        if (!config) return getEngine('completion', 'catalog');
        if (typeof config.engine === 'string') return getEngine(kind, config.engine);
        // JSON может не писать engine: наличие catalog уже выбирает движок.
        return getEngine(kind, 'catalog');
    }
    if (kind === 'editing') {
        return getEngine(kind, config?.engine || 'indent');
    }
    if (!config) return null;
    if (typeof config.engine !== 'string') {
        throw new TypeError(`CodeEditor: для «${kind}» не указан engine или module`);
    }
    return getEngine(kind, config.engine);
}

/**
 * Общая фабрика: превращает JSON-совместимое описание языка и (при
 * необходимости) модульные плагины в объект профиля для CodeEditor.
 * Она не выполняет fetch/import — это делает loader, поэтому defineLanguage
 * можно использовать синхронно и в тестах.
 */
export function defineLanguage(definition, plugins = {}) {
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
        throw new TypeError('CodeEditor: описание языка должно быть объектом');
    }
    const id = typeof definition.id === 'string' ? definition.id.trim() : '';
    if (!id || id.length > 100 || /\s/.test(id)) {
        throw new TypeError('CodeEditor: id языка должен быть непустой строкой без пробелов');
    }
    if (typeof definition.highlightLanguage !== 'string' || !definition.highlightLanguage.trim()) {
        throw new TypeError(`CodeEditor: для языка «${id}» не указан highlightLanguage`);
    }

    const indentSize = Number(definition.indent?.size ?? 2);
    if (!Number.isFinite(indentSize) || indentSize <= 0) {
        throw new TypeError(`CodeEditor: indent.size языка «${id}» должен быть положительным числом`);
    }
    const defaultIndentSize = Math.min(8, Math.trunc(indentSize));
    const sections = Object.fromEntries(
        SECTION_NAMES.map((name) => [name, normalizeSection(definition[name], name)])
    );
    const factories = Object.fromEntries(
        SECTION_NAMES.map((name) => [
            name,
            resolveFactory(name, sections[name], plugins?.[name])
        ])
    );

    const autoBrackets = definition.autoBrackets && typeof definition.autoBrackets === 'object'
        ? definition.autoBrackets
        : {};
    const completionConfig = sections.completion || {};
    const diagnosticsConfig = sections.diagnostics || {};
    const formatterConfig = sections.formatter || {};
    const editingConfig = sections.editing || {};

    return Object.freeze({
        id,
        displayName: typeof definition.displayName === 'string' && definition.displayName.trim()
            ? definition.displayName.trim()
            : id,
        highlightLanguage: definition.highlightLanguage.trim(),
        highlightOnly: definition.highlightOnly === true,
        defaultIndentSize,
        createCompletion: (options = {}) => {
            if (!factories.completion) return null;
            return factories.completion(options, completionConfig);
        },
        createDiagnostics: (context = {}) => {
            if (!factories.diagnostics) return EMPTY_DIAGNOSTICS;
            return factories.diagnostics(context, diagnosticsConfig);
        },
        createFormatter: (context = {}) => {
            if (!factories.formatter) return null;
            return factories.formatter(context, formatterConfig);
        },
        createEditing: (context = {}) => {
            return factories.editing(context, editingConfig);
        },
        getAutoBracketOptions: () => autoBrackets
    });
}
