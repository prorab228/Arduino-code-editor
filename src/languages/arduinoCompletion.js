// Автодополнение Arduino: Arduino API, пользовательский C++-код,
// JSON-сниппеты и библиотеки, найденные через платформенный адаптер хоста.
// Всё, что знает о C++ и Arduino, остаётся в этом профиле.
import { CoreArduinoProvider } from '../coreArduinoProvider.js';
import { UserCodeProvider } from '../userCodeProvider.js';
import { EnhancedDynamicLibraryProvider } from '../EnhancedDynamicLibraryProvider.js';
import { CompletionProvider, DEFAULT_SNIPPETS_URL } from '../completionProvider.js';

export class ArduinoCompletionStrategy {
    constructor(options = {}, config = {}) {
        this.resolveProjectPath = typeof options.resolveProjectPath === 'function'
            ? options.resolveProjectPath
            : () => '.';
        this.platform = options.platform || null;
        this.capabilities = options.capabilities || null;
        this.libraryProviderInitialized = false;

        this.completionProvider = new CompletionProvider({
            includeDefaultSnippets: options.includeDefaultSnippets,
            defaultSnippetFiles: [config.snippets || DEFAULT_SNIPPETS_URL],
            completionFiles: options.completionFiles,
            customCompletions: options.customCompletions
        });

        this.providers = [
            new CoreArduinoProvider(),
            new UserCodeProvider(),
            this.completionProvider
        ];
        this.libraryProvider = null;

        this.initLibraryProvider();
    }

    async initLibraryProvider() {
        try {
            this.libraryProvider = new EnhancedDynamicLibraryProvider({
                platform: this.platform,
                capabilities: this.capabilities
            });
            this.providers.push(this.libraryProvider);

            await this.libraryProvider.init(this.resolveProjectPath());
            this.libraryProviderInitialized = true;
        } catch (error) {
            console.warn('CodeEditor: не удалось инициализировать библиотеки Arduino:', error);
            this.libraryProviderInitialized = true;
        }
    }

    updateFromCode(code) {
        this.providers.forEach((provider) => provider.updateFromCode?.(code));
    }

    getCurrentWord(textBeforeCursor) {
        const matches = String(textBeforeCursor ?? '').match(/([\w.]+\.\w*|\w*)$/);
        return matches ? matches[0] : '';
    }

    getSuggestionsAtCursor(textBeforeCursor, editor) {
        const includeMatch = textBeforeCursor.match(/#include\s*[<"]?([^<">]*)$/);
        if (includeMatch) {
            const query = includeMatch[1] || '';
            return { query, suggestions: this.getIncludeSuggestions(query) };
        }

        const matches = textBeforeCursor.match(/([\w.]+\.\w*|\w+)$/);
        if (!matches) return null;

        const currentWord = matches[0];
        return { query: currentWord, suggestions: this.getWordSuggestions(currentWord) };
    }

    getIncludeSuggestions(currentInclude) {
        const query = String(currentInclude ?? '').toLowerCase();
        const suggestions = [];

        this.providers.forEach((provider) => {
            const providerSuggestions = provider.getSuggestions(`#include ${currentInclude}`) || [];
            suggestions.push(...providerSuggestions.filter((suggestion) =>
                suggestion.type === 'include'
                && String(suggestion.matchText ?? '').toLowerCase().includes(query)
            ));
        });

        return suggestions;
    }

    getWordSuggestions(currentWord, editor) {
        if (String(currentWord).includes('.')) {
            const parts = currentWord.split('.');
            return parts.length === 2
                ? this.getMemberSuggestions(parts[0], parts[1])
                : [];
        }

        const query = String(currentWord ?? '').toLowerCase();
        const suggestions = [];
        this.providers.forEach((provider) => {
            const providerSuggestions = provider.getSuggestions(currentWord) || [];
            suggestions.push(...providerSuggestions.filter((suggestion) =>
                !String(suggestion.type ?? '').includes('include')
                && String(suggestion.matchText ?? '').toLowerCase().startsWith(query)
            ));
        });
        return suggestions;
    }

    getMemberSuggestions(objectName, methodPart) {
        const suggestions = [];

        const coreProvider = this.providers.find((provider) => provider instanceof CoreArduinoProvider);
        if (coreProvider?.isBuiltInObject?.(objectName)) {
            suggestions.push(...coreProvider.getMethodSuggestions(objectName, methodPart));
        }

        const userProvider = this.providers.find((provider) => provider instanceof UserCodeProvider);
        const variableType = userProvider?.getVariableType(objectName);
        if (variableType) {
            if (variableType === 'String') {
                suggestions.push(...(coreProvider?.getMethodSuggestions('String', methodPart) || []));
            } else {
                const dynamicProvider = this.providers.find(
                    (provider) => provider instanceof EnhancedDynamicLibraryProvider
                );
                suggestions.push(...(dynamicProvider?.getMethodSuggestions(variableType, methodPart) || []));
            }
        }

        const dynamicProvider = this.providers.find(
            (provider) => provider instanceof EnhancedDynamicLibraryProvider
        );
        if (dynamicProvider?.isLibraryClass?.(objectName)) {
            suggestions.push(...dynamicProvider.getMethodSuggestions(objectName, methodPart));
        }

        return suggestions;
    }

    getSnippetByPrefix(prefix) {
        return this.completionProvider.getSnippetByPrefix(prefix);
    }

    getSuggestionForSnippet(snippet) {
        return this.completionProvider.getSuggestionForSnippet(snippet);
    }

    applySuggestion({ suggestion, editor }) {
        if (suggestion.type !== 'include') return false;

        const cursorPos = editor.selectionStart;
        const textBeforeCursor = editor.value.substring(0, cursorPos);
        const textAfterCursor = editor.value.substring(cursorPos);
        const includeMatch = textBeforeCursor.match(/(#include\s*[<"][^<">]*)$/);

        if (includeMatch) {
            const includeStart = cursorPos - includeMatch[1].length;
            editor.value = textBeforeCursor.substring(0, includeStart)
                + suggestion.insertText
                + textAfterCursor;
            editor.selectionStart = editor.selectionEnd = includeStart + suggestion.insertText.length;
        } else {
            const hashIncludeMatch = textBeforeCursor.match(/(#include\s*)$/);
            if (hashIncludeMatch) {
                const includeStart = cursorPos - hashIncludeMatch[1].length;
                editor.value = textBeforeCursor.substring(0, includeStart)
                    + suggestion.insertText
                    + textAfterCursor;
                editor.selectionStart = editor.selectionEnd = includeStart + suggestion.insertText.length;
            } else {
                editor.value = textBeforeCursor + suggestion.insertText + textAfterCursor;
                editor.selectionStart = editor.selectionEnd = cursorPos + suggestion.insertText.length;
            }
        }

        return true;
    }

    destroy() {
        this.providers.forEach((provider) => provider.destroy?.());
        this.providers = [];
        this.libraryProvider = null;
        this.completionProvider = null;
    }
}
