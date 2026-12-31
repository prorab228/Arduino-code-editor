import { SuggestionProvider } from '../suggestionProviders.js';

const TYPE_LABELS = {
    keyword: 'ключ. слово',
    builtin: 'встроенная функция',
    module: 'модуль',
    class: 'класс',
    function: 'функция',
    method: 'метод',
    constant: 'константа'
};

const EMPTY_CATALOG = Object.freeze({
    keywords: [],
    builtins: [],
    modules: {},
    classMembers: {}
});

// Универсальный провайдер по данным каталога. Его формат одинаков для
// MicroPython и для простых языков, которые добавляются только файлами JSON.
export class CatalogCompletionProvider extends SuggestionProvider {
    constructor(catalog = {}) {
        super();
        const source = catalog && typeof catalog === 'object' ? catalog : {};
        this.catalog = {
            keywords: Array.isArray(source.keywords) ? source.keywords : EMPTY_CATALOG.keywords,
            builtins: Array.isArray(source.builtins) ? source.builtins : EMPTY_CATALOG.builtins,
            modules: source.modules && typeof source.modules === 'object'
                ? source.modules
                : EMPTY_CATALOG.modules,
            classMembers: source.classMembers && typeof source.classMembers === 'object'
                ? source.classMembers
                : EMPTY_CATALOG.classMembers
        };
        this.buildSuggestions();
    }

    buildSuggestions() {
        for (const keyword of this.catalog.keywords) {
            if (!keyword?.name) continue;
            this.addSuggestion(
                keyword.name,
                keyword.name,
                keyword.insertText ?? `${keyword.name} `,
                'keyword',
                TYPE_LABELS.keyword,
                0,
                keyword.detail || ''
            );
        }

        for (const builtin of this.catalog.builtins) {
            if (!builtin?.name) continue;
            const call = builtin.call !== false;
            const kind = builtin.kind || 'builtin';
            this.addSuggestion(
                builtin.name,
                builtin.signature || builtin.name,
                call ? `${builtin.name}()` : builtin.name,
                kind,
                kind === 'class' ? 'встроенный класс' : TYPE_LABELS[kind] || TYPE_LABELS.builtin,
                call ? -1 : 0,
                builtin.detail || ''
            );
        }

        for (const [name, info] of Object.entries(this.catalog.modules)) {
            this.addSuggestion(name, name, name, 'module', TYPE_LABELS.module, 0, info?.detail || '');
        }
    }

    getSuggestions(currentWord) {
        const query = String(currentWord ?? '').toLowerCase();
        return this.suggestions
            .filter((suggestion) => suggestion.matchText.toLowerCase().startsWith(query))
            .slice(0, 60);
    }

    memberToSuggestion(member, { importContext = false } = {}) {
        if (!member?.name) return null;
        const insertCall = Boolean(member.call) && !importContext;
        const kind = member.kind || 'constant';
        return {
            matchText: member.name,
            displayText: member.signature || member.name,
            insertText: insertCall ? `${member.name}()` : member.name,
            type: kind,
            typeLabel: TYPE_LABELS[kind] || kind,
            cursorOffset: insertCall ? -1 : 0,
            detail: member.detail || ''
        };
    }

    filterMembers(members, memberPart, options = {}) {
        const query = String(memberPart ?? '').toLowerCase();
        return (members || [])
            .filter((member) => String(member?.name ?? '').toLowerCase().startsWith(query))
            .map((member) => this.memberToSuggestion(member, options))
            .filter(Boolean);
    }

    getMemberSuggestions(receiver, memberPart) {
        let members = null;
        if (Object.prototype.hasOwnProperty.call(this.catalog.modules, receiver)) {
            members = this.catalog.modules[receiver]?.members;
        } else {
            const className = String(receiver ?? '').split('.').pop();
            members = this.catalog.classMembers[className] || null;
        }
        return this.filterMembers(members, memberPart);
    }

    getImportMemberSuggestions(moduleName, memberPart) {
        const members = this.catalog.modules[moduleName]?.members;
        return this.filterMembers(members, memberPart, { importContext: true });
    }

    getModuleImportSuggestions(modulePart) {
        const query = String(modulePart ?? '').toLowerCase();
        return Object.entries(this.catalog.modules)
            .filter(([name]) => name.toLowerCase().startsWith(query))
            .map(([name, info]) => ({
                matchText: name,
                displayText: name,
                insertText: name,
                type: 'module',
                typeLabel: TYPE_LABELS.module,
                cursorOffset: 0,
                detail: info?.detail || ''
            }));
    }
}
