import { CatalogCompletionStrategy, WORD_AT_CURSOR } from './catalogCompletion.js';
import { MicroPythonUserCodeProvider } from './micropythonUserCodeProvider.js';
import { maskPythonSource } from './micropythonSyntax.js';

const IMPORT_MODULE_LIST = /^\s*import\s+(?:[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\s*,\s*)*([A-Za-z_]\w*)?$/;
const FROM_MODULE_PART = /^\s*from\s+([A-Za-z_]\w*)?$/;
const FROM_IMPORT_MEMBERS = /^\s*from\s+([A-Za-z_]\w*)\s+import\s+(?:[A-Za-z_]\w*\s*,\s*)*([A-Za-z_]\w*)?$/;

// Стратегия MicroPython-подсказок. Общий AutocompleteManager только показывает
// и применяет то, что вернули провайдеры этого профиля.
export class MicroPythonCompletionStrategy extends CatalogCompletionStrategy {
    constructor(options = {}, config = {}) {
        super(options, config);
        const catalog = config.catalog || {};
        this.userProvider = new MicroPythonUserCodeProvider({
            coreProvider: this.catalogProvider,
            knownClasses: Object.keys(catalog.classMembers || {})
        });
        this.providers.splice(1, 0, this.userProvider);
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
                suggestions: this.catalogProvider.getImportMemberSuggestions(moduleName, query)
            };
        }

        const fromModule = currentLine.match(FROM_MODULE_PART);
        if (fromModule) {
            const query = fromModule[1] || '';
            return { query, suggestions: this.catalogProvider.getModuleImportSuggestions(query) };
        }

        const imported = currentLine.match(IMPORT_MODULE_LIST);
        if (imported) {
            const query = imported[1] || '';
            return { query, suggestions: this.catalogProvider.getModuleImportSuggestions(query) };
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

    getMemberSuggestions(objectName, memberPart) {
        const query = String(memberPart ?? '').toLowerCase();
        const suggestions = [
            ...super.getMemberSuggestions(objectName, memberPart),
            ...this.userProvider.getMemberSuggestions(objectName, memberPart)
        ];
        return suggestions.filter((suggestion) =>
            String(suggestion.matchText ?? '').toLowerCase().startsWith(query)
        );
    }

    destroy() {
        super.destroy();
        this.userProvider = null;
    }
}
