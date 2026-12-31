import { CompletionProvider } from '../completionProvider.js';
import { CatalogCompletionProvider } from './catalogProvider.js';
import { MicroPythonUserCodeProvider } from './micropythonUserCodeProvider.js';
import { maskPythonSource } from './micropythonSyntax.js';

const WORD_AT_CURSOR = /([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\.?|[A-Za-z_]\w*)$/;
const IMPORT_MODULE_LIST = /^\s*import\s+(?:[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\s*,\s*)*([A-Za-z_]\w*)?$/;
const FROM_MODULE_PART = /^\s*from\s+([A-Za-z_]\w*)?$/;
const FROM_IMPORT_MEMBERS = /^\s*from\s+([A-Za-z_]\w*)\s+import\s+(?:[A-Za-z_]\w*\s*,\s*)*([A-Za-z_]\w*)?$/;

// Стратегия MicroPython-подсказок. Общий AutocompleteManager только показывает
// и применяет то, что вернули провайдеры этого профиля.
export class MicroPythonCompletionStrategy {
    constructor(options = {}, config = {}) {
        const catalog = config.catalog || {};
        this.completionProvider = new CompletionProvider({
            includeDefaultSnippets: options.includeDefaultSnippets,
            defaultSnippetFiles: config.snippets ? [config.snippets] : [],
            completionFiles: options.completionFiles,
            customCompletions: options.customCompletions
        });
        this.coreProvider = new CatalogCompletionProvider(catalog);
        this.userProvider = new MicroPythonUserCodeProvider({
            coreProvider: this.coreProvider,
            knownClasses: Object.keys(catalog.classMembers || {})
        });
        this.providers = [
            this.coreProvider,
            this.userProvider,
            this.completionProvider
        ];
    }

    updateFromCode(code) {
        this.providers.forEach((provider) => provider.updateFromCode?.(code));
    }

    getCurrentWord(textBeforeCursor) {
        const { masked } = maskPythonSource(textBeforeCursor);
        const matches = masked.match(WORD_AT_CURSOR);
        return matches ? matches[0] : '';
    }

    getImportContext(currentLine) {
        const fromImport = currentLine.match(FROM_IMPORT_MEMBERS);
        if (fromImport) {
            const moduleName = fromImport[1];
            const query = fromImport[2] || '';
            return {
                query,
                suggestions: this.coreProvider.getImportMemberSuggestions(moduleName, query)
            };
        }

        const fromModule = currentLine.match(FROM_MODULE_PART);
        if (fromModule) {
            const query = fromModule[1] || '';
            return { query, suggestions: this.coreProvider.getModuleImportSuggestions(query) };
        }

        const imported = currentLine.match(IMPORT_MODULE_LIST);
        if (imported) {
            const query = imported[1] || '';
            return { query, suggestions: this.coreProvider.getModuleImportSuggestions(query) };
        }

        if (/^\s*(?:import|from)\b/.test(currentLine)) {
            return { query: '', suggestions: [] };
        }
        return null;
    }

    getSuggestionsAtCursor(textBeforeCursor) {
        const { masked } = maskPythonSource(textBeforeCursor);
        const currentLine = masked.slice(masked.lastIndexOf('\n') + 1);
        const importContext = this.getImportContext(currentLine);
        if (importContext) return importContext;

        const matches = masked.match(WORD_AT_CURSOR);
        if (!matches) return null;
        const currentWord = matches[0];
        return { query: currentWord, suggestions: this.getWordSuggestions(currentWord) };
    }

    getWordSuggestions(currentWord) {
        const word = String(currentWord ?? '');
        if (word.includes('.')) {
            const dot = word.lastIndexOf('.');
            return this.getMemberSuggestions(word.slice(0, dot), word.slice(dot + 1));
        }

        const query = word.toLowerCase();
        const suggestions = [];
        this.providers.forEach((provider) => {
            const providerSuggestions = provider.getSuggestions(word) || [];
            suggestions.push(...providerSuggestions.filter((suggestion) =>
                !String(suggestion.type ?? '').includes('include')
                && String(suggestion.matchText ?? '').toLowerCase().startsWith(query)
            ));
        });
        return suggestions;
    }

    getMemberSuggestions(objectName, memberPart) {
        const query = String(memberPart ?? '').toLowerCase();
        const suggestions = [
            ...this.coreProvider.getMemberSuggestions(objectName, memberPart),
            ...this.userProvider.getMemberSuggestions(objectName, memberPart)
        ];
        return suggestions.filter((suggestion) =>
            String(suggestion.matchText ?? '').toLowerCase().startsWith(query)
        );
    }

    getSnippetByPrefix(prefix) {
        return this.completionProvider.getSnippetByPrefix(prefix);
    }

    getSuggestionForSnippet(snippet) {
        return this.completionProvider.getSuggestionForSnippet(snippet);
    }

    destroy() {
        this.providers.forEach((provider) => provider.destroy?.());
        this.providers = [];
        this.completionProvider = null;
        this.coreProvider = null;
        this.userProvider = null;
    }
}
