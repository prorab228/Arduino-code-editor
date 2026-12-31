// Встроенные движки, из которых общая фабрика собирает языковые профили.
// JSON-манифест ссылается на них по коротким именам. Свой движок можно
// положить рядом с манифестом и указать в поле { module, export }.
import { ArduinoCompletionStrategy } from './arduinoCompletion.js';
import { MicroPythonCompletionStrategy } from './micropythonCompletion.js';
import { CatalogCompletionStrategy } from './catalogCompletion.js';
import { MicroPythonDiagnostics, shouldIndentAfterPythonLine } from './micropythonSyntax.js';
import { IndentationEditingStrategy } from '../indentationEditing.js';
import { ErrorChecker } from '../ErrorChecker.js';
import { CodeFormatter } from '../codeFormatter.js';
import { TabManager } from '../tabManager.js';

const EMPTY_DIAGNOSTICS = Object.freeze({
    checkCode: () => ({ errors: [], warnings: [], infos: [] })
});

export const ENGINES = Object.freeze({
    completion: Object.freeze({
        arduino: (options, config) => new ArduinoCompletionStrategy(options, config),
        python: (options, config) => new MicroPythonCompletionStrategy(options, config),
        catalog: (options, config) => new CatalogCompletionStrategy(options, config)
    }),
    diagnostics: Object.freeze({
        arduino: () => new ErrorChecker(),
        pythonStructural: () => new MicroPythonDiagnostics(),
        none: () => EMPTY_DIAGNOSTICS
    }),
    formatter: Object.freeze({
        arduinoCpp: ({ indentSize }) => new CodeFormatter({ indentSize }),
        none: () => null
    }),
    editing: Object.freeze({
        brace: ({ indentSize }) => new TabManager({ indentSize }),
        pythonIndent: ({ indentSize }) => new IndentationEditingStrategy({
            indentSize,
            defaultIndentSize: 4,
            shouldIndentAfterLine: shouldIndentAfterPythonLine
        }),
        indent: ({ indentSize }) => new IndentationEditingStrategy({
            indentSize,
            defaultIndentSize: 4
        })
    })
});

export function getEngine(kind, name) {
    const group = ENGINES[kind];
    if (!group) throw new Error(`CodeEditor: неизвестный вид движка «${kind}»`);
    if (!Object.prototype.hasOwnProperty.call(group, name)) {
        const available = Object.keys(group).join(', ');
        throw new Error(`CodeEditor: неизвестный движок ${kind}.${name}. Доступны: ${available}`);
    }
    return group[name];
}

export { EMPTY_DIAGNOSTICS };
