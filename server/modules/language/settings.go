package language

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"strings"
)

// goplsSettings are gopls's settings, given at initialize and answered for
// the gopls section. It colours only the names an editor can't tell apart by
// syntax, and shows every inlay hint it has. The editor picks what to show.
const goplsSettings = `{
	"semanticTokens": true,
	"semanticTokenTypes": {"keyword": false, "comment": false, "string": false, "number": false, "operator": false},
	"hints": {
		"assignVariableTypes": true,
		"compositeLiteralFields": true,
		"compositeLiteralTypes": true,
		"constantValues": true,
		"functionTypeParameters": true,
		"ignoredError": true,
		"parameterNames": true,
		"rangeVariableTypes": true
	}
}`

// typescriptOptions are typescript-language-server's initializationOptions:
// tsserver's preferences, by tsserver's names, as VS Code sets them, with
// every inlay hint and completion snippet on.
const typescriptOptions = `{
	"preferences": {
		"includeCompletionsForModuleExports": true,
		"includeCompletionsForImportStatements": true,
		"includeCompletionsWithSnippetText": true,
		"includeCompletionsWithInsertText": true,
		"includeCompletionsWithClassMemberSnippets": true,
		"includeCompletionsWithObjectLiteralMethodSnippets": true,
		"includeAutomaticOptionalChainCompletions": true,
		"includePackageJsonAutoImports": "auto",
		"useLabelDetailsInCompletionEntries": true,
		"allowIncompleteCompletions": true,
		"jsxAttributeCompletionStyle": "auto",
		"generateReturnInDocTemplate": true,
		"quotePreference": "auto",
		"importModuleSpecifierPreference": "shortest",
		"importModuleSpecifierEnding": "auto",
		"organizeImportsIgnoreCase": "auto",
		"organizeImportsCollation": "ordinal",
		"allowTextChangesInNewFiles": true,
		"allowRenameOfImportPath": true,
		"providePrefixAndSuffixTextForRename": true,
		"provideRefactorNotApplicableReason": true,
		"includeInlayParameterNameHints": "all",
		"includeInlayParameterNameHintsWhenArgumentMatchesName": false,
		"includeInlayFunctionParameterTypeHints": true,
		"includeInlayVariableTypeHints": true,
		"includeInlayVariableTypeHintsWhenTypeMatchesName": false,
		"includeInlayPropertyDeclarationTypeHints": true,
		"includeInlayFunctionLikeReturnTypeHints": true,
		"includeInlayEnumMemberValueHints": true
	}
}`

// typescriptSettings are the sections the TypeScript servers read. tsc
// --lsp asks for js/ts, typescript, javascript and editor. js/ts holds the
// same preferences as typescriptOptions, under the names VS Code's settings
// give them. typescript-language-server reads completions from the
// settings pushed to it, and completeFunctionCalls makes a function's
// completion add its call's parentheses and arguments as a snippet.
const typescriptSettings = `{
	"completions": {"completeFunctionCalls": true},
	"js/ts": {
		"suggest": {
			"autoImports": true,
			"includeCompletionsForImportStatements": true,
			"includeAutomaticOptionalChainCompletions": true,
			"classMemberSnippets": {"enabled": true},
			"objectLiteralMethodSnippets": {"enabled": true},
			"jsdoc": {"enabled": true, "generateReturns": true}
		},
		"preferences": {
			"quoteStyle": "auto",
			"importModuleSpecifier": "shortest",
			"importModuleSpecifierEnding": "auto",
			"jsxAttributeCompletionStyle": "auto",
			"useAliasesForRenames": true,
			"organizeImports": {"caseSensitivity": "auto", "typeOrder": "auto", "unicodeCollation": "ordinal"}
		},
		"inlayHints": {
			"parameterNames": {"enabled": "all", "suppressWhenArgumentMatchesName": true},
			"parameterTypes": {"enabled": true},
			"variableTypes": {"enabled": true, "suppressWhenTypeMatchesName": true},
			"propertyDeclarationTypes": {"enabled": true},
			"functionLikeReturnTypes": {"enabled": true},
			"enumMemberValues": {"enabled": true}
		},
		"autoClosingTags": {"enabled": true}
	}
}`

// section answers workspace/configuration for one section of the server's
// settings: the whole settings when name is empty, or else the value at its
// dotted path, such as js/ts or python.analysis, and null when the settings
// have none.
func (s *server) section(name string) jsontext.Value {
	if name == "" && s.settings != nil {
		return s.settings
	}
	found := s.settings
	for key := range strings.SplitSeq(name, ".") {
		var inside map[string]jsontext.Value
		if json.Unmarshal(found, &inside) != nil || inside[key] == nil {
			return jsontext.Value("null")
		}
		found = inside[key]
	}
	return found
}
