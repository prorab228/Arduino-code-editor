import { CompletionProvider } from '../completionProvider.js';
import { CatalogCompletionProvider } from './catalogProvider.js';

export const WORD_AT_CURSOR = /([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\.?|[A-Za-z_]\w*)$/;

// Стратегия для языков, которым достаточно JSON-каталога и сниппетов:
// без разбора пользовательского кода, импортов и других специальных правил.
export class CatalogCompletionStrategy {
    constructor(options = {}, config = {}) {
        this.catalogProvider = new CatalogCompletionProvider(config.catalog || {});
        this.completionProvider = new CompletionProvider({
            includeDefaultSnippets: options.includeDefaultSnippets,
            defaultSnippetFiles: config.snippets ? [config.snippets] : [],
            completionFiles: options.completionFiles,
            customCompletions: options.customCompletions
        });
        this.providers = [this.catalogProvider, this.completionProvider];
    }

    updateFromCode(code) {
        this.providers.forEach((provider) => provider.updateFromCode?.(code));
    }

    getCurrentWord(textBeforeCursor) {
        const matches = String(textBeforeCursor ?? '').match(WORD_AT_CURSOR);
        return matches ? matches[0] : '';
    }

    getSuggestionsAtCursor(textBeforeCursor) {
        const matches = String(textBeforeCursor ?? '').match(WORD_AT_CURSOR);
        if (!matches) return null;
        const query = matches[0];
        return { query, suggestions: this.getWordSuggestions(query) };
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
            const found = provider.getSuggestions(word) || [];
            suggestions.push(...found.filter((suggestion) =>
                !String(suggestion.type ?? '').includes('include')
                && String(suggestion.matchText ?? '').toLowerCase().startsWith(query)
            ));
        });
        return suggestions;
    }

    getMemberSuggestions(objectName, memberPart) {
        const query = String(memberPart ?? '').toLowerCase();
        return this.catalogProvider.getMemberSuggestions(objectName, memberPart)
            .filter((suggestion) =>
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
        this.catalogProvider = null;
    }
}
