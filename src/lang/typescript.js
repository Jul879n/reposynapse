// LanguageConfig de TypeScript (.ts/.mts/.cts). Portado de Graphify 0.9.29
// (Apache-2.0), graphify/extract.py:_TS_CONFIG. Ver NOTICE.
export default Object.freeze({
  lang: 'typescript',
  family: 'typescript', // equivale a ts_module == "tree_sitter_typescript"
  classTypes: new Set([
    'class_declaration',
    'abstract_class_declaration',
    'interface_declaration',
    'enum_declaration',
    'type_alias_declaration',
  ]),
  functionTypes: new Set(['function_declaration', 'generator_function_declaration', 'method_definition', 'method_signature']),
  importTypes: new Set(['import_statement', 'export_statement']),
  callTypes: new Set(['call_expression', 'new_expression']),
  staticPropTypes: new Set(),
  helperFnNames: new Set(),
  containerBindMethods: new Set(),
  eventListenerProperties: new Set(),
  nameField: 'name',
  nameFallbackChildTypes: [],
  bodyField: 'body',
  bodyFallbackChildTypes: [],
  callFunctionField: 'function',
  callAccessorNodeTypes: new Set(['member_expression']),
  callAccessorField: 'property',
  callAccessorObjectField: 'object',
  functionBoundaryTypes: new Set(['function_declaration', 'generator_function_declaration', 'arrow_function', 'method_definition']),
  importHandler: 'js',
});
