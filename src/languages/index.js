// Публичная точка входа языковой подсистемы.
// Встроенные Arduino и MicroPython загружаются из JSON-манифестов при импорте
// библиотеки. Дополнительные языки подключаются через loadLanguages/loadLanguage.
import { loadLanguages as preloadBuiltinLanguages } from './loader.js';

export {
    DEFAULT_LANGUAGE,
    registerLanguageProfile,
    hasLanguageProfile,
    getLanguageProfile,
    listLanguageProfiles
} from './registry.js';
export { defineLanguage } from './defineLanguage.js';
export { loadLanguage, loadLanguages } from './loader.js';
export { ENGINES } from './engines.js';

await preloadBuiltinLanguages();
