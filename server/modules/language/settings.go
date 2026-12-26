package language

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"strings"
)

// moveDeclaration has gopls offer to move a declaration to another file.
const goplsSettings = `{
	"moveDeclaration": true,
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

// Neither TypeScript server is let fetch types for the packages a project
// has none for: tsserver, and tsc --lsp after it, would run npm install into
// a cache of its own by itself. typescript-language-server is started with
// that off, and tsc --lsp and tsgo read it from the js/ts settings.
//
// Asked to rename, they are to keep the other name where one word names two
// things, as in { width }, and where a file imports or exports a name: without
// that they rename both, in an installed package too.
const typescriptOptions = `{
	"disableAutomaticTypingAcquisition": true,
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

// tsc --lsp asks for js/ts, typescript, javascript and editor.
// typescript-language-server reads completions from the settings pushed to it.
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
		"autoClosingTags": {"enabled": true},
		"tsserver": {"automaticTypeAcquisition": {"enabled": false}}
	}
}`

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
