import { defineLanguage } from './defineLanguage.js';

export const DEFAULT_LANGUAGE = 'arduino';

const profiles = new Map();
const highlightOnlyProfiles = new Map();

export function registerLanguageProfile(profile) {
    if (!profile || typeof profile !== 'object') {
        throw new TypeError('CodeEditor: языковой профиль должен быть объектом');
    }
    if (typeof profile.id !== 'string' || !profile.id.trim()) {
        throw new TypeError('CodeEditor: у языкового профиля должен быть непустой id');
    }
    if (typeof profile.highlightLanguage !== 'string' || !profile.highlightLanguage) {
        throw new TypeError('CodeEditor: у профиля должен быть highlightLanguage');
    }
    for (const method of ['createCompletion', 'createDiagnostics', 'createEditing']) {
        if (typeof profile[method] !== 'function') {
            throw new TypeError(`CodeEditor: профиль ${profile.id} должен реализовать ${method}()`);
        }
    }

    profiles.set(profile.id.trim().toLowerCase(), profile);
    return profile;
}

export function hasLanguageProfile(language) {
    return typeof language === 'string' && profiles.has(language.trim().toLowerCase());
}

export function getLanguageProfile(language = DEFAULT_LANGUAGE) {
    const requested = typeof language === 'string' && language.trim()
        ? language.trim()
        : DEFAULT_LANGUAGE;
    const registered = profiles.get(requested.toLowerCase());
    if (registered) return registered;

    if (globalThis.hljs?.getLanguage && !globalThis.hljs.getLanguage(requested)) {
        throw new Error(
            `CodeEditor: языковой профиль «${requested}» не загружен, а грамматика highlight.js для него не найдена. `
            + 'Загрузите language.json через await loadLanguage()/loadLanguages() до CodeEditor.mount().'
        );
    }

    // Идентификатор highlight.js без языкового пакета: только подсветка,
    // пустой каталог подсказок и обычный ввод. Профиль создаётся той же
    // фабрикой, что и языки из JSON, но без загрузки с сервера.
    if (!highlightOnlyProfiles.has(requested)) {
        highlightOnlyProfiles.set(requested, defineLanguage({
            id: requested,
            highlightLanguage: requested,
            highlightOnly: true
        }));
    }
    return highlightOnlyProfiles.get(requested);
}

export function listLanguageProfiles() {
    return Array.from(profiles.values()).map((profile) => ({
        id: profile.id,
        displayName: profile.displayName || profile.id,
        highlightLanguage: profile.highlightLanguage
    }));
}
