import { SuggestionProvider } from '../suggestionProviders.js';
import { maskPythonSource } from './micropythonSyntax.js';

// Подсказки по именам, объявленным в самом MicroPython-коде.
// Разбор лёгкий и намеренно консервативный: комментарии и строки
// маскируются, поэтому слова из них не становятся «объявлениями».
export class MicroPythonUserCodeProvider extends SuggestionProvider {
    constructor(options = {}) {
        super();
        this.coreProvider = options.coreProvider || null;
        this.knownClasses = new Set(options.knownClasses || []);
        this.functions = new Map();
        this.classes = new Map();
        this.variables = new Map();
        this.lastCodeHash = null;
    }

    simpleHash(value) {
        let hash = 0;
        for (let i = 0; i < value.length; i++) {
            hash = ((hash << 5) - hash) + value.charCodeAt(i);
            hash |= 0;
        }
        return hash;
    }

    updateFromCode(code) {
        const source = String(code ?? '');
        const hash = this.simpleHash(source);
        if (hash === this.lastCodeHash) return;
        this.lastCodeHash = hash;

        this.functions.clear();
        this.classes.clear();
        this.variables.clear();
        this.suggestions = [];

        const { masked } = maskPythonSource(source);
        const lines = masked.split('\n');

        for (const line of lines) {
            const classMatch = line.match(/^\s*class\s+([A-Za-z_]\w*)\b/);
            if (classMatch && !classMatch[1].startsWith('__')) {
                this.classes.set(classMatch[1], { name: classMatch[1] });
            }

            const functionMatch = line.match(
                /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/
            );
            if (functionMatch && !functionMatch[1].startsWith('__')) {
                const parameters = functionMatch[2]
                    .split(',')
                    .map((part) => part.trim().match(/^\*{0,2}\s*([A-Za-z_]\w*)/)?.[1])
                    .filter(Boolean);
                this.functions.set(functionMatch[1], {
                    name: functionMatch[1],
                    parameters
                });
            }
        }

        for (const line of lines) {
            const assignment = line.match(/^\s*([A-Za-z_]\w*)\s*=(?!=)\s*([A-Za-z_][\w.]*)\s*\(/);
            if (assignment) {
                const [, variableName, callee] = assignment;
                const className = callee.split('.').pop();
                const knownClass = this.classes.has(className)
                    || this.knownClasses.has(className);
                if (knownClass && !this.classes.has(variableName) && !this.functions.has(variableName)) {
                    this.variables.set(variableName, { name: variableName, type: className });
                    continue;
                }
            }

            const simpleAssignment = line.match(/^\s*([A-Za-z_]\w*)\s*=(?!=)/);
            if (simpleAssignment) {
                const variableName = simpleAssignment[1];
                if (!this.variables.has(variableName)
                    && !this.classes.has(variableName)
                    && !this.functions.has(variableName)) {
                    this.variables.set(variableName, { name: variableName, type: null });
                }
            }
        }

        for (const fn of this.functions.values()) {
            const signature = `${fn.name}(${fn.parameters.join(', ')})`;
            this.addSuggestion(
                fn.name,
                signature,
                `${fn.name}()`,
                'user_function',
                'функция пользователя',
                -1
            );
        }

        for (const cls of this.classes.values()) {
            this.addSuggestion(
                cls.name,
                `${cls.name} — класс`,
                `${cls.name}()`,
                'user_class',
                'класс пользователя',
                -1
            );
        }

        for (const variable of this.variables.values()) {
            this.addSuggestion(
                variable.name,
                variable.type ? `${variable.name}: ${variable.type}` : variable.name,
                variable.name,
                'user_variable',
                variable.type ? 'объект' : 'переменная',
                0,
                variable.type ? `Экземпляр ${variable.type}` : ''
            );
        }
    }

    getSuggestions(currentWord) {
        const query = String(currentWord ?? '').toLowerCase();
        return this.suggestions
            .filter((suggestion) => suggestion.matchText.toLowerCase().startsWith(query))
            .slice(0, 50);
    }

    getMemberSuggestions(objectName, memberPart) {
        const variable = this.variables.get(objectName);
        if (!variable?.type || !this.coreProvider) return [];
        return this.coreProvider.getMemberSuggestions(variable.type, memberPart);
    }
}
