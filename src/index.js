export { CodeEditor } from './codeEditor.js';
export { AutoBracketHandler } from './autoBracketHandler.js';
export { AutocompleteManager } from './autocompleteManager.js';
export { ErrorChecker } from './ErrorChecker.js';
export { ErrorHighlighter } from './ErrorHighlighter.js';
export { CodeFormatter, formatArduinoCode, mapOffsetThroughFormat } from './codeFormatter.js';
export { CompletionProvider, expandSnippetBody } from './completionProvider.js';
export { SearchReplacePanel } from './searchReplace.js';
export { MultiCursorManager } from './multiCursor.js';
export {
    DEFAULT_LANGUAGE,
    getLanguageProfile,
    hasLanguageProfile,
    registerLanguageProfile,
    listLanguageProfiles,
    defineLanguage,
    loadLanguage,
    loadLanguages,
    ENGINES
} from './languages/index.js';
