// Package code answers questions about code for agents, the CLI and the
// editor alike: where a symbol is, what refers to it, what a file holds. It
// asks the language servers, and has no code for any one language. Every
// answer ends by saying how much of the question was checked.
package code

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/agentenv"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

type Code struct {
	files    *workspace.Workspace
	language *language.Language
	after    func(time.Duration) <-chan time.Time
	// A command a folder declares as a checker is in trees, so that it ends
	// with the call and with the server, and gets env, as a chat's shell
	// command does. declares answers with what a folder declares.
	trees    *tree.Ledger
	env      agentenv.Env
	declares func(ctx context.Context, folder string) (Declared, error)
	// kept has the moves code.relocate planned, for an expect.
	kept keptMoves
}

// New makes the engine. after is how it waits; time.After when nil. declares
// answers with what a folder declares for it, as its owner lets it, and
// checkers has what a command among that is started with.
func New(files *workspace.Workspace, servers *language.Language, after func(time.Duration) <-chan time.Time, checkers Commands, declares func(ctx context.Context, folder string) (Declared, error)) *Code {
	if after == nil {
		after = time.After
	}
	return &Code{files: files, language: servers, after: after, trees: checkers.Trees, env: checkers.Env, declares: declares}
}

type State string

const (
	Complete    State = "complete"
	Partial     State = "partial"
	Unavailable State = "unavailable"
)

func (State) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{Complete, Partial, Unavailable}}
}

// Answer ends every result of the engine. It says how much of the question
// was checked, so that an empty list never stands for checked and clean.
type Answer struct {
	State     State       `json:"state" jsonschema:"complete: everything checked says was checked. partial: so was it, except for what unchecked lists. unavailable: nothing was, for the reason given"`
	Provider  string      `json:"provider,omitzero" jsonschema:"the language server that answered, or that serves the file and could not; absent when none serves it or several answered"`
	Checked   string      `json:"checked,omitzero" jsonschema:"a count of what was checked, where the method gives one; the method's description says what complete means"`
	Unchecked []Unchecked `json:"unchecked,omitzero" jsonschema:"what a partial answer did not check, sorted"`
	Reason    string      `json:"reason,omitzero" jsonschema:"why an answer is unavailable: the provider does not offer the operation, or it is not installed, with what to install, or it failed, or it is not started because it would run what is in a folder that is not trusted"`
	Declared  string      `json:"declared,omitzero" jsonschema:"what the folder's .nyte/code.json declares for the provider that it was started without, and why: the folder is not trusted, or the file can't be read. Absent when it declares nothing for it, or it was used"`
	Untrusted string      `json:"untrusted,omitzero" jsonschema:"what of the folder's the provider ran without, such as the folder's own TypeScript, because the folder is not trusted. Only its owner can trust it, as workspace.trust says. Absent when nothing was left out"`
}

type Unchecked struct {
	What  string   `json:"what" jsonschema:"what was not checked: files, by the first in path order and how many more, a package, or what the method's description names, such as a call"`
	Why   string   `json:"why"`
	Files []string `json:"files,omitzero" jsonschema:"every file what stands for, relative to folder, in path order, however many there are; absent when what is the one file, or names no file"`
}

// Compare orders what answers left unchecked, by what it is and then why.
func (u Unchecked) Compare(v Unchecked) int {
	return cmp.Or(cmp.Compare(u.What, v.What), cmp.Compare(u.Why, v.Why), slices.Compare(u.Files, v.Files))
}

// Same says two answers left the same thing unchecked.
func (u Unchecked) Same(v Unchecked) bool { return u.Compare(v) == 0 }

type Location struct {
	Path   string `json:"path" jsonschema:"relative to folder, with slashes; absolute when the file is outside it"`
	Line   int    `json:"line" jsonschema:"counted from 1"`
	Column int    `json:"column" jsonschema:"counted from 1, in UTF-16 units as LSP counts characters"`
	Text   string `json:"text" jsonschema:"that line, without the space around it, cut at 400 bytes; empty when the file can't be read"`
}

type Reference struct {
	Location
	Declaration bool `json:"declaration,omitzero" jsonschema:"this is where the symbol is declared"`
	Twin        bool `json:"twin,omitzero" jsonschema:"this declares the symbol again for another build of the code, where places that use the symbol use this"`
}

type Symbol struct {
	Location
	Name      string `json:"name" jsonschema:"the symbol's own name; with container before it and a dot, its name path"`
	Kind      string `json:"kind" jsonschema:"what LSP calls its kind, in lower case, such as function, method, class, struct, interface, field, variable or constant"`
	Container string `json:"container,omitzero" jsonschema:"the names of what it is inside, outermost first, joined by dots; absent at the top of a file"`
	EndLine   int    `json:"end_line,omitzero" jsonschema:"from code.symbols: the line all of the symbol ends on, its body included, counted from 1"`
	EndColumn int    `json:"end_column,omitzero" jsonschema:"from code.symbols: the column just after the symbol's last character, counted from 1, in UTF-16 units"`
	Detail    string `json:"detail,omitzero" jsonschema:"from code.symbols: what the provider says of the symbol beside its name, such as a signature; absent when it says nothing"`
}

type Provider struct {
	Name    string         `json:"name"`
	State   language.State `json:"state" jsonschema:"ready, failed, missing, or untrusted for one that is not started because it would run what is in a folder that is not trusted; never starting, since the call waits"`
	Root    string         `json:"root,omitzero" jsonschema:"the absolute folder it runs for; absent when it isn't running"`
	Message string         `json:"message,omitzero" jsonschema:"why it failed or is not started, what to install, or what it runs without because the folder is not trusted"`
	Files   int            `json:"files,omitzero" jsonschema:"how many files it serves under the folder asked about; absent when one file was"`
	Offers  []string       `json:"offers,omitzero" jsonschema:"the engine's operations it offers, among definition, references, symbols, check, rename, relocate, implementations, callers, callees, supertypes, subtypes, actions, extract, inline, move, signature, fix, format, imports, implement, generate, deps, upgrade and tidy"`
	Lacks   []string       `json:"lacks,omitzero" jsonschema:"the engine's operations it does not offer"`
}

// Declares is a checker a folder declares, as code.status lists it.
type Declares struct {
	Name   string `json:"name"`
	Files  int    `json:"files" jsonschema:"how many of the files asked about it covers"`
	NotRun string `json:"not_run,omitzero" jsonschema:"why code.check does not run it, such as that the folder is not trusted"`
}

type (
	symbolParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Symbol string   `json:"symbol,omitzero" jsonschema:"a name path, [path:]Name.Name"`
		Path   string   `json:"path,omitzero" jsonschema:"with line and column, the file a name is written in"`
		Line   int      `json:"line,omitzero" jsonschema:"counted from 1"`
		Column int      `json:"column,omitzero" jsonschema:"counted from 1, in UTF-16 units; anywhere in the name, or just after it"`
	}
	symbolsParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Path   string   `json:"path,omitzero" jsonschema:"the file to outline"`
		Query  string   `json:"query,omitzero" jsonschema:"text a symbol's name path has in it, in any case"`
	}
	statusParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Path   string   `json:"path,omitzero" jsonschema:"a file, or a folder; the whole folder when absent"`
	}
	definitionResult struct {
		api.Object
		Definitions []Location `json:"definitions"`
		Answer      Answer     `json:"answer"`
	}
	referencesResult struct {
		api.Object
		References []Reference `json:"references"`
		Answer     Answer      `json:"answer"`
	}
	symbolsResult struct {
		api.Object
		Symbols []Symbol `json:"symbols"`
		Answer  Answer   `json:"answer"`
	}
	statusResult struct {
		api.Object
		Providers []Provider `json:"providers"`
		Checkers  []Declares `json:"checkers"`
		Answer    Answer     `json:"answer"`
	}
)

func (c *Code) Methods() []api.Method {
	const (
		answered  = " answer ends the result and says how much of the question was checked. Its state is complete when all that the method says it checks was checked; partial when unchecked lists what was not, each with why; and unavailable, with no rows, when reason says the file's provider lacks the operation, is not installed, with what to install, or failed to start. Partial and unavailable are results, not errors. provider is the language server that answered. declared, where it is there, says that the folder's .nyte/code.json declares how the provider is started and that it was started without that, with why: the owner has not trusted the folder, as workspace.trust says, or the file can't be read. The provider then answers as it does in a folder without the file. checked, where a method gives it, counts what was checked, in a few words. The same call on the same files, open documents included, gives the same answer."
		addressed = " The symbol is addressed by symbol, a name path, or by path, line and column, a place its name is written; not by both. A name path is [path:]Name.Name: the symbol's name after the names of what it is inside, outermost first, joined by dots, such as Language.Request for a method, whether its server nests it under Language or names it (*Language).Request or Language::Request. With a path before the colon, relative to folder, the symbol is looked for in that file's outline. Without one, it is looked for in the outline of every file under folder that has each of its names in its text as a whole word, among everything git doesn't ignore and the open documents, each read by its own provider. Files whose provider can't outline them, files over 512 KiB, and files past the limit are named in unchecked; when no file could be read, for one reason, the answer is unavailable. Names match in full and in their case. Symbols with one name path that their provider says are one, where the definition of one leads to another as from a re-export to what it exports, count once. Several are a bad_request that lists up to 50 as path:line:column, kind and name path, one to a line, and none is picked: address one with its path, or by line and column. A name path no outline has is read as it is written at a use, which is how a symbol declared outside folder is named, such as io.Closer or fmt.Errorf, and one named with more than its outline has, such as its package. The files under folder that have the names joined by dots are found, and at the first place in each of the first 24, in path order, the provider is asked what the last name is. When every one that leads anywhere leads to the same thing, that is the symbol: addressed at its declaration when that is in a file of the folder's own, and else at the first place it is written. When they lead to several things, the call is a bad_request that lists each with a place it is written at. When it is written nowhere that leads anywhere, the providers of the files that have the first of its names are asked for it with workspace/symbol, where they answer that, and a symbol named as the address is, or whose name ends the address and whose container has the rest, is the symbol. Last, it may name a member a type has from another type, as testing.T.Fatalf does a method of a type it embeds. The names before the last are then addressed as a name path of their own, and where the last is written after a dot, the provider is asked for the type of the name before the dot (textDocument/typeDefinition), at the first place a file has each such name, in the first 24 files, those that have the type's name first; where that is the type, what the last name leads to is the symbol. No match is not_found, says when not every such place was asked about, and lists the symbols that have the name inside something else."
		rows      = " A path is relative to folder, with slashes, or absolute for a file outside it. line and column count from 1, column in UTF-16 units as LSP counts characters. text is the line, without the space around it. Text an editor has not saved counts: a provider is shown each open document as it is, and the line is read from there. Rows are sorted by path, line and column, each once."
		placed    = " The place is path, line and column, and a range runs from there to end_line and end_column, the place just after its last character: line 8, column 2 to line 14, column 3 is what a command line writes as path:8:2-14:3. Lines and columns count from 1, columns in UTF-16 units as LSP counts characters. A place past the end of the file's text, as the provider is shown it, is a bad_request."
		provided  = " The provider is asked textDocument/codeAction for the kinds given. An action's edit is the one it carries, or the one codeAction/resolve answers for it, or the one that comes of running its command with workspace/executeCommand, as the command's result or as a workspace/applyEdit the provider sends meanwhile. Such an edit is collected and not applied: the provider is told it was not, since nothing is changed until the whole edit is planned. Before a command runs, a provider that says what a command needs to know (command/resolve, as gopls has it) is asked, and is answered from the call, every answer again each round. When it asks for what the call did not give, or refuses what it gave, the answer is unavailable and inputs lists each such thing: the name of the param that answers it, the provider's words for it, its kind, what the provider suggests, and what is wrong. A file is given as a path relative to folder. A name the provider looks up (lazyEnum) may be given short: when the provider refuses it as given, it is asked what the name could be (interactive/listEnum), and the one name that ends in what was given, after a character no name has, is taken; several are listed in options and none is taken. A param the provider did not ask for is listed too, and nothing is changed. When more than one action matches, the answer is unavailable and actions lists them, none taken: name one by kind, and by title where several have the kind. So it is when kind or title names none of those there. An action the provider lists as disabled is not taken: the answer is unavailable with its reason."
		edited    = " What the engine knows to follow an action of that kind is then done to the text the edit leaves, which the provider is shown in place of the files while it is asked, with nothing changed on disk or in a document: what the action made is renamed, for a method that takes a name for it (textDocument/rename where the provider wrote its own name), and each file changed is formatted whole (textDocument/formatting) where the provider is known to leave text it would format otherwise, as gopls does when it inlines, moves, or extracts to a file. The edits become one edit of the text as it is. A step the provider refuses, such as a name already taken, makes the answer unavailable with what it said, and nothing changes. leaves says what the provider is known to leave undone, such as the doc comment gopls leaves behind when it moves a declaration: a diff shows it only as a line that stays, and an applied edit not at all. changes has one row for each file the edit changes, sorted by path, with how many spans of its text it replaces; a file it makes has operation create, and one it removes delete. With plan nothing is changed: each row has diff, what the edit does to the file as git writes a diff, with paths relative to folder so that git apply takes it there, a file made as a new file, and id names the edit by what it does. Without plan the edit is applied as language.apply applies one, and applied says so: a file a document holds changes in the document and stays unsaved, and any other changes on disk. With expect, the id a plan answered, it is applied only if it is still that edit; otherwise the call is a conflict and nothing changes. A file that changed between the planning and the applying is a conflict too, found before anything is changed. A partial answer is not applied unless partial says to. Whatever the provider refuses makes the answer unavailable, with its words as reason where it gave any. So does an edit that changes nothing, or an action with no edit, since the provider may have passed over what was asked. Where the code is known to be as asked already, the answer is complete, with no changes: parameters in the order they have, a declaration moved to the file it is in, and a command whose row says that no edit from it means that, as gopls has for code.upgrade and code.tidy. Nothing is checked after the edit: code.check says what it broke. The same call on the same files gives the same edit and the same id."
		spreads   = " The provider changes the uses it knows from the view of the code the symbol's file is in. So the uses are found first as code.references finds them, which brings the provider to load every file that could use the symbol, and complete, checked and unchecked say of them what they say there."
		swept     = " paths are files and folders relative to folder, and the whole folder when there are none; one that is not there is not_found. A folder is every file in it git doesn't ignore and every open document. Each file goes to the provider that serves it and is shown to it. A file whose provider does not offer the operation is left out, and is named in unchecked only when it was given itself; when no file is left, for one provider's reason, the answer is unavailable and names the provider. The edits for all the files are one edit, with one id, planned and applied as one: changes has a row for each file it changes, unchanged counts the files a provider was asked about and leaves as they are, and checked says both. A file the provider refuses is named in unchecked with what it said, and the answer is then partial. With plan nothing is changed and each row has diff, as git writes one; without it the edit is applied, a file a document holds in the document, which stays unsaved; expect and partial are as for code.rename. Nothing is checked afterwards. The same call on the same files gives the same edit."
		reaching  = " The provider's command runs its language's own tools, for gopls the go command, with the environment the server was started in, and reaches the network: the module proxy, and for vulnerabilities the vulnerability database. It may fill the machine's module cache. It has 2 minutes: a command that has not answered by then is told to stop, and the answer says so and what it reaches. With the network out of reach the provider says so in its own time and words, which are the reason. The manifest is path when that is one, and else the nearest file above path, up to folder, that its provider reads as a manifest, go.mod for gopls. A provider the engine knows no such command of, as the TypeScript servers, answers unavailable, and so does a path no language server serves, as package.json."
		within    = " folder is an absolute path. The provider for a file is the language server language.request finds for it, running for the same root. A provider answers for the projects of the files it is shown, so it is shown each file it is asked about, up to 400 in one call. gopls loads every project under its root when it starts and reads the disk, so it is asked without being shown a file, about up to 1000 files in one call, and is shown a file only when an editor has it open or when it refuses to answer about it."
	)
	return []api.Method{
		api.Define("code.status", "Say which language servers serve a file or a folder, and what the engine can ask each. With a path to a file, providers has the one that serves it: its name, its state, the root it runs for, and which of the engine's operations it offers and lacks, definition, references, symbols, check, rename, relocate, implementations, callers, callees, supertypes, subtypes and actions, read from the capabilities it answered initialize with and the requests it registered since, relocate where it says what a move of some file or folder changes, which code.relocate says of a move, and extract, inline, move, signature, fix, format, imports, implement, generate, deps, upgrade and tidy, which it offers when the engine knows an action or a command of it that does the operation and it lists code actions or runs commands; format, when it formats and the engine knows which options it takes by default. With a path to a folder, or none, providers has one for each language server that serves a file there, among the files git doesn't ignore, sorted by name, with how many it serves; it is started for the first of them in path order, and root is the root for that file. checked then counts the files matched. The call starts a provider that isn't running and waits until it is ready or has failed. One that isn't installed is missing, with what to install in message. providers is empty when no language server serves the file, or any file in the folder. checkers has each checker the folder's .nyte/code.json declares that covers the file, or a file there, sorted by name, with how many it covers and, where code.check would not run it, why. answer is partial when the folder holds more files than one listing reads."+answered+within, c.status, api.Repeatable),
		api.Define("code.symbols", "List symbols. With path, the outline of that file: every symbol its provider reports for it, at any depth. With query, the symbols under folder whose name path has query in it, in any case, reaching into the symbol's own name: request and Language.Req both find Language.Request, and Language alone finds the type and not its members. For a query, the outline is read of every file that has each name in query in its text, among everything git doesn't ignore and the open documents, each by its own provider, and checked counts the files read. Files whose provider can't outline them, files over 512 KiB, and files past the limit are named in unchecked. Give one of path and query. Each symbol has its name, its kind, the container it is inside, and where its name is written. It also has where all of it ends, its body included, as end_line and end_column, the place just after its last character, so that a symbol is inside another when its name is written after the other's and before where the other ends; and detail, what the provider says of it beside its name, such as a signature, where it says anything. container, a dot and name make the name path that code.definition and code.references take. A symbol a server names without an identifier, such as a callback, keeps the server's name and can't be addressed by a name path."+rows+answered+within, c.symbols, api.Repeatable),
		api.Define("code.definition", "Say where a symbol is defined. definitions has each place the provider answers textDocument/definition with for the addressed name, and is empty when the provider knows none. For a symbol addressed by a name path that is where the name path was found, or, for a re-export, what it exports."+addressed+rows+answered+within, c.definition, api.Repeatable),
		api.Define("code.show", "Read the code of a symbol, and with uses the code that uses it. declarations has each declaration the address stands for: the whole of it, body included, with what is written right above it, as a doc comment. The symbol is addressed as for code.definition, with one difference: a name path that no symbol has in full stands for every symbol whose name path ends in it, so Request finds Language.Request, and one that several have stands for all of them, the outermost first and then in path order. With uses that is at most 12: more are a bad_request that lists them. users has the uses of all of them, each with which it is of, found as code.references finds them, with checked and unchecked as there, each with the code it is in: the outermost declaration around it that is not only a container of others, so a use in a method comes with the method and not with its class. Several uses in one declaration are one row, with the place of each. What was not checked of one declaration is in its unchecked, so that it is not taken for another's. A use outside any declaration, as in an import, is a row with that line alone. A use in one of the declarations is not among them."+rows+answered+within, c.show, api.Repeatable),
		api.Define("code.references", "List every place a symbol is used, with its declaration, which is marked. A use can only be in a file that has the symbol's name in its text as a whole word: the files the provider serves under its root, among everything git doesn't ignore and the open documents. checked counts them. A name that gopls or a TypeScript server says is local to a function is looked for in its own file alone. complete means each of those files is one the provider's answer to textDocument/references has a row in, or one the provider had loaded when it gave that answer, or one where it was asked with textDocument/definition what the name is at each place it is written. A provider that answers for the projects of the files it is shown is shown every one of the files first, so it has loaded each. A provider that loads its root when it starts, as gopls does, is not shown them. It is asked for the uses of whatever the name is in the first file it listed nothing in, then in the next file that answer has no row in, and so on: a file it answers about, or lists a row in, is one it has loaded. It is then asked about the symbol again, and checked says how many files it had loaded and listed nothing in. That holds while its views of the code are the ones it started with, which it is asked for before and after. A file an editor has open that those views have leaves them as they were. One built for another system, one in a project the root leaves out, or unsaved text that makes a file one of those has it take another view, and answer some questions from there: it is then asked about each mention instead, which takes longer. A provider that can't list its views is asked about each mention whenever it is shown a file. The files it refuses to answer about, such as a Go file built for another system or one in a module outside the workspace, are shown to it, and it is asked about each mention there. A mention that leads to the symbol is a use the answer left out, and is added with the references asked from there. A mention may lead to the symbol's twin instead: a declaration with the same name path in a file of another build, as a Go function has in a file for another system, which places that use the symbol here use there. What a mention leads to is a twin when its file's outline gives it the symbol's name path and its uses have a place in common with the symbol's. A twin's row has declaration and twin, the uses it has in its build are listed with the symbol's, and checked names where it is. Two declarations of one name path that share no use are two symbols, and the other one's mentions are only asked about. A symbol declared in a file that is not the folder's own, outside it or one git ignores in it as a dependency's is, has its uses under folder listed and counted in checked: nothing outside is searched. A call lists the first 1000 uses, in path order, and names the rest in unchecked. unchecked names each package that has the name outside the provider's root, where the provider can't be shown a file, a package being the nearest folder that marks a project for the provider, such as go.mod or package.json; the files past the limit; the files the provider listed nothing in, when it offers no textDocument/definition; and the files it refused to answer about once shown them. Complete is about the name. A use written under another name can be in a file that never has the symbol's name, as after importing a renaming re-export or a default export. A TypeScript server is shown such files too. Where a use it lists gives the symbol another name in an import or an export, as in OLD as NEW, they are the files that have that name, and where the line of one exports it as its module's default, the files that have the module's name, the file's or for an index its folder's, which a file that imports the module has in the import's path. The server is then asked again, and so on until no use brings another name. checked says which names were followed, into how many files, and unchecked names what of those files is outside the provider's root or past the limit. A use under a name that no listed use shows, as of a CommonJS module that exports the symbol whole, and any use under another name with another provider, is listed only when the provider had that file's project loaded anyway, and the answer doesn't say whether it had. The files a provider was shown for a call stay shown to it until the next call that asks it, two minutes at most, where it has the folder watched for changes and does not load its root: the call made again is then answered from the projects the provider has loaded, and a file that changes on disk meanwhile is shown again as it is. A use no provider resolves, such as a name built from strings, is never listed. A provider that refuses the question, as gopls does for a name Go itself declares, makes the answer unavailable, with what it said as reason."+addressed+rows+answered+within, language.Again(c.references), api.Repeatable),
		api.Define("code.check", "Say what is wrong in files, as their providers find it. Nothing is checked unless this is called. paths are files and folders relative to folder, and the whole folder when there are none; one that is not there is not_found. A folder is checked by checking every file in it that a provider checks, among everything git doesn't ignore and the open documents. So an error that an edit to one file causes in another is found when both are checked, and not when only the edited file is. A provider says all it finds in a file in one of two ways. One that answers textDocument/diagnostic is asked it for the file: gopls answers for a Go file with its type errors and its analyzers' findings, and TypeScript with what the compiler says of the file in its project. One that publishes all it finds in a file once each time the file is opened in it, as clangd does, has the file opened, or closed and opened again when an editor has it open, and what it publishes for the version opened is read. The wait for that ends with the call or after 30 s, whichever is first. A provider that only publishes, and does so in stages or without the version, is not asked, since nothing says which of its sets is the last. diagnostics has the findings as severe as severity or worse, error when absent, sorted by path, line and column: each has its severity, the provider's code and source for it, and its message. counts counts every finding in what was checked, whatever was listed. checkers names each provider that was asked, with how many files it answered for. complete means every file in the paths that a provider checks was asked about and answered for. A provider answers for the build it knows, which need not be the repository's own. gopls is first asked which package each file is in. It answers about a file in none as if the file were all there is, with errors the file doesn't have where it is built. So a file in none is shown to it, which is when it loads a module outside the workspace, and asked again. A file still in none, as one behind a build tag gopls isn't told of, is not checked: nothing gopls says of it is listed or counted. clangd builds a file by guess when no compile_commands.json or compile_flags.txt is above it. It is believed when it finds nothing wrong in such a file. When it finds errors there they may be the guess's, and the file is not checked: nothing clangd says of it is listed or counted. unchecked counts the files of both kinds by folder. It names a file given that no language server serves; a folder given with no file that one serves; the files of a provider that is not installed, failed or says nothing it finds in either way; the files a provider refused; the files a provider published nothing for in time; and the files past the 1500 a provider is asked about in one call. gopls checks Go files and not go.mod or go.work: those are left out, and named only when given themselves. When nothing could be checked, for one reason a provider gave, the answer is unavailable. A finding's related places are left out."+declaredChecks+rows+answered+within, c.check, api.Repeatable),
		api.Define("code.rename", "Rename a symbol everywhere it is used. new_name is taken as given: a provider may accept a name its language doesn't allow, or one already taken, and the edit then breaks the code. The uses are found first as code.references finds them, which brings the provider to load every file that could use the symbol; complete, partial, unchecked and checked say of the rename what they say there. The provider is then asked textDocument/prepareRename, where it offers it, and textDocument/rename, and its edit is planned on the text the provider is shown, unsaved text included. A use the edit leaves as it was, where the provider answers for the file from another view of the code as gopls does for a file built for another system, is renamed by asking again from that use and joining the two edits; a use still left as it was is named in unchecked. A twin, as code.references finds one, is renamed with the symbol in the same way, with the uses it has in its build, and checked says so; one the edit could not reach is named in unchecked. A TypeScript server ends a rename with an alias where a file imports or exports the name. The rename goes on from there to each file under folder that has the symbol under that name, and an alias stays where the other name is something else's, as in an object's shorthand property. Its edit is also tried: the provider is shown the files as the edit leaves them, and each file that has an error it did not have, or where the new name leads to something else, is named in unchecked. For a member, those are also the files that import the one that declares it, and those that have the old or the new name for something else. No other file is looked at, so one that hands on an object of the same shape and does none of that can be wrong after a complete rename. gopls looks for errors itself, in the build it has loaded, but not for all of them. Named in unchecked are a file of another build that declares the new name beside the old one, or a method that goes with this one through an interface; a file of a package that imports the old name with a dot and declares the new one; and, for a member of a struct or interface without a name, a file that writes the same struct again, or an interface with a method of the old name. A field of a struct with a name is not looked for in a struct written without one, which a conversion can still join to it. When the provider dies of the question, another is started and asked once more. A symbol declared in a file that is not the folder's own is not renamed: the answer is unavailable and says where it is declared. changes has one row for each file the edit changes, sorted by path, with how many spans of its text it replaces. With plan nothing is changed: each row has diff, what the edit does to the file as git writes a diff, with paths relative to folder so that git apply takes it there, and id names the edit by what it does. Without plan the edit is applied as language.apply applies one, and applied says so: a file a document holds changes in the document and stays unsaved, and any other changes on disk. With expect, the id a plan answered, it is applied only if it is still that edit; otherwise the call is a conflict and nothing changes. A file that changed between the planning and the applying is a conflict too, found before anything is changed. A partial answer is not applied unless partial says to: it has the rows, applied false, and what the rename could not reach. A provider that refuses the place or the name makes the answer unavailable, with what it said as reason, and nothing changes."+addressed+answered+within, c.rename),
		api.Define("code.actions", "List what the provider offers to do to the code at a place or over a range: actions has each code action it answers textDocument/codeAction with, sorted by kind and title, with the provider's kind and title for it, why it is disabled when the provider lists it so, and inputs, what it asks before it does it, each under the name code.act takes it by. Without kinds the provider is asked twice, with no kind and with the empty kind, which is over every kind, since one provider lists nothing unless a kind is asked for and another leaves kinds out when asked for all it declares; the answers are joined. With kinds it is asked for those and the kinds under them. The provider is told of no finding at the place, so a fix it offers only for a finding it is told of is not listed. checked counts the actions. complete means the provider answered for the place."+placed+answered+within, c.actions, api.Repeatable),
		api.Define("code.act", "Do one thing the provider offers at a place or over a range, or plan it: the action code.actions lists there with the kind given, or a kind under it, and with title where several have the kind. inputs answers what the action asks, by the names code.actions lists. An action whose command answers with something that is not an edit has that as result, and changes nothing. A command is run to learn its edit, also for a plan: what else it does, it does. The other methods that change code take this same path for the kinds the engine knows, and an action taken here is followed by the same steps."+provided+edited+placed+answered+within, c.act),
		api.Define("code.extract", "Extract the code in a range to something new that the rest then uses: to names what, among what the engine knows the provider's kinds for, which for gopls is function, method, variable, constant and file. Without to, every such kind is asked for, and the one action the range offers is taken. A range may offer several, as gopls offers an expression that occurs twice as a variable for the one and for all of them, or statements in a method as a function and a method: they are listed and none is taken. The provider names what it makes itself, newFunction for gopls: name renames it, and is refused, with nothing changed, for a file, which gopls names after the first declaration in it. What can be extracted is the provider's to say: gopls takes whole statements, or an expression, and whole declarations for a file, and offers nothing, or refuses in its words, for less. A provider the engine knows no such action of, as tsc --lsp, answers unavailable."+provided+edited+placed+answered+within, c.extract),
		api.Define("code.inline", "Replace a use of a symbol by what the symbol stands for: the provider's inline action at the addressed place is taken. gopls inlines the call the place is in, by the function's body, and the one use of a variable the place is on, by the variable's value, and leaves the declaration. A symbol addressed by a name path is addressed where it is declared, and a provider that inlines every use from there and removes the declaration does that as its one action; gopls offers none there, so with gopls a call or a use is addressed by path, line and column. The engine does not inline uses one by one. gopls refuses a call whose body it cannot write at the call, in its words. A provider the engine knows no such action of, as tsc --lsp, answers unavailable."+provided+edited+addressed+answered+within, c.inline),
		api.Define("code.move", "Move a declaration to another file: to is the file, relative to folder, and one that is not there is made, as a row with operation create. The provider says what moves with the declaration and what changes where it is used: gopls takes the methods of a type with it, and what the declaration needs that nothing else uses, and for a file in another package writes the uses and their imports again. A move changes the uses or none of them. So when the edit changes some use, a use the provider knows only from another view of the code, in a place the edit leaves as it is, is named in unchecked, and the answer is partial. gopls moves a declaration and leaves its doc comment, which leaves says with every answer. Its move of a type on its own takes no destination, so the kind for it, refactor.move.moveType, answers unavailable with that as reason: a type is moved as a declaration. A provider the engine knows no such action of, as tsc --lsp, answers unavailable."+spreads+provided+edited+addressed+answered+within, c.move),
		api.Define("code.relocate", "Move a file or a folder, and update what refers to it, such as the imports of other files. path is what moves and to where it goes, both relative to folder; the folders on the way to it are made. The language server for each file it moves is started, and it and every one running for a project the move is in are asked with workspace/willRenameFiles what the move changes, where they say they take such a move: typescript-language-server takes a file and a folder, tsc --lsp only a file, and gopls neither. What they answer is one edit. changes has a row for each file moved, with operation move, from its old path and path its new one, and a row for each other file the edit changes, sorted by path, each with how many spans of its text the edit replaces; a folder's rows are its files that git doesn't ignore, and the rest moves with it. answer ends the result. It is complete when each language server that serves a file moved said what the move changes, said it takes no such move, or is not installed, and checked says which: one that takes no such move, or is not installed, updates nothing, and a file no language server serves has nothing to update. It is partial when one failed to start, is not started because the folder is not trusted, or could not answer: unchecked names what refers to path, with why. It is never unavailable, and provider is the server named when one is. With plan nothing is changed: each row has diff, as git writes one, a move as a rename with the lines the edit changes in the file, so that git apply takes it in folder, and id names the move by what it changes. Without plan the file or folder is moved and the edit applied as language.apply applies one, and applied says so: a file a document holds changes in the document and stays unsaved, and any other changes on disk. A moved file's document goes with it, its unsaved text too, as files.move moves one, and a language server is asked about the text it was shown, unsaved text included. With expect, the id a plan answered, it is made only if it is still that move; otherwise the call is a conflict and nothing changes. A file that changed between the planning and the applying is a conflict too, and the move is undone with the edit. A partial answer is not applied unless partial says to: it has the rows, applied false, and what could not be asked; with partial the file moves and what the servers that answered said is updated. The servers are then told with workspace/didRenameFiles. A path that is not there is not_found; a to that is there is a conflict; a path that leads out of folder is a bad_request; and nothing changes. A path moved to where it is is complete with no changes. code.move moves a declaration to another file.", c.relocate),
		api.Define("code.signature", "Change the parameters of a function, and every call of it: remove names the parameters to drop and order every parameter that stays, in its new order. Without order the ones that stay keep theirs. A parameter is named by its number, counted from 1, or by its name. The provider takes the parameters by where they are, so which they are is read first: the provider is asked textDocument/signatureHelp at the first call of the function, in path order, that it lists a use at, and a name is the parameter whose label there starts with it. A function no call of is written can only be changed with order giving every parameter that stays, by number, and remove the rest by number. The provider's command for it is then run, for gopls gopls.change_signature, and its edit taken. gopls removes a parameter only when the function still builds without it, and says what fails to otherwise; it refuses a package with errors. add names parameters to add, as the provider writes one, at the end or where order has them, and results the results in their new order, by number, or new ones: both are passed on, and gopls refuses the first and ignores the second, which answers unavailable, as does any call the edit of which changes nothing. A parameter is renamed with code.rename. With unused, the place addressed by path, line and column is a parameter the function never uses, and the provider's action for that removes it. Every call changes with the parameters: a use of the function the edit leaves as it is, such as one the provider knows only from another view of the code or one that passes the function as a value, is named in unchecked, and the answer is partial. A provider the engine knows no such command of, as tsc --lsp, answers unavailable."+spreads+provided+edited+addressed+answered+within, c.signature),
		api.Define("code.fix", "Fix what a provider finds wrong. With line and column, the fix is for the finding code.check lists at that place of path: a finding that starts there, or else one the place is in, and with code only one that has that code, or that source: gopls names the analyzer that found a thing as its source. Without them, everything the provider fixes in one go is fixed in path, a file or a folder, or in all of folder. For a finding, the provider is shown the file, is brought to finish checking it where the engine knows how, since gopls has a fix for what an analyzer finds only once gopls.diagnose_files has run, is asked what it finds as code.check asks, and is then asked for its fixes (textDocument/codeAction, kind quickfix) with the finding told, which is the only way it offers one. One fix is taken: it is the one thing the call can mean, and plan shows it first. Several are listed in actions, each with its title and, in fixes, the message of the finding it is for, and none is taken, since no provider here says which it prefers: name one by title. No fix is an answer too: unavailable, with the finding and that the provider offers nothing for it, as tsc --lsp offers nothing for a call with too many arguments. So is a place with no finding. For all of a path, the provider's one action for a file is taken, source.fixAll for gopls and source.fixAll.ts for the TypeScript servers, asked for with all it finds in the file; what is in it is the provider's to say, and gopls puts few of its fixes there. The provider that answers what it finds is the one asked to fix: a finding only another checker has is not fixed here. Nothing is checked after a fix: code.check says what is left."+provided+edited+swept+answered+within, c.fix),
		api.Define("code.format", "Format files as their providers format them, each whole (textDocument/formatting): one call formats a package or a tree, and says how many files were formatted already. The options a provider is asked with are the text's own indentation: tabs when more of its lines begin with a tab than with a space, and else as many spaces as its lines most often go in by from the line before. A text with no indented line is formatted with the provider's own defaults, as the engine has them: 4 spaces for the TypeScript servers. gopls formats as gofmt does, takes no options, and sorts imports without adding or removing any, which code.imports does. No formatter configuration of the repository is read, nor an .editorconfig: a repository formatted by another tool is formatted by that tool, and this may undo it. gopls refuses a file it cannot parse, which is then named in unchecked with what it said."+swept+answered+within, c.format),
		api.Define("code.imports", "Put the imports of files in order as their providers do, by the action each has for a whole file: source.organizeImports for gopls, which adds the imports the code needs and it can find, removes those nothing uses, and sorts them; source.organizeImports.ts for the TypeScript servers, which removes those nothing uses and sorts the rest. A provider's other actions on imports, as source.sortImports.ts, are taken with code.act. A file with nothing to put in order is counted in unchanged."+swept+answered+within, c.imports),
		api.Define("code.implement", "Make a type implement an interface, by the way its provider offers that. gopls asks which interface: interface names it, in full as gopls writes one, such as example.com/shapes.Shape or io.Reader, or short, when only one interface it knows ends in the name; several are listed in inputs under options and none is taken. For a generic interface it asks for each type parameter in turn, which type_arguments answer in order. It then adds a method for each the type lacks, with a body that panics. The TypeScript servers offer it as the fix for the finding at a class that says it implements an interface and lacks a member (2420): the class is addressed, the interface is the one the class names, and interface is not asked for, so giving it is answered as an input the provider did not ask for. A class with no such finding answers unavailable."+provided+edited+addressed+answered+within, c.implement),
		api.Define("code.generate", "Have the provider write code it can derive: what names it, among the kinds the engine knows the provider's actions for. For gopls, test writes a test for the addressed function into the package's test file, which it makes when there is none, and fill writes every field a struct literal leaves out, with its zero value, for a literal addressed by its type's name where it is written. gopls writes a test whether or not one of that name is there, and two of one name do not build: leaves says so with every answer, and the plan's diff shows the second. A kind the provider has no action for answers unavailable with the kinds it has."+provided+edited+addressed+answered+within, c.generate),
		api.Define("code.deps", "List what can be said of a project's dependencies from its manifest: upgrades, the dependencies a newer version of is to be had, each with where the manifest names it, the version it asks for and the newest the provider found; and vulnerabilities, the known weaknesses in the versions in use, each with its id, its other names, the module and version, the first version without it, and reach: called, with the weak function and where this code makes the call that leads to it, imported, or required. what chooses one of the two; both are listed when it is absent. Nothing is changed: an edit the provider's command sends is dropped, and the provider is shown the files it would otherwise write itself, as gopls writes go.sum. gopls says upgrades as findings on go.mod, which it publishes when it likes; they are read once it has checked a file of the module, by which time it has published them, and when no such file is there, upgrades are named in unchecked. gopls says nothing when it cannot reach the proxy: it then finds no upgrade, as it does for a module that needs none. So an answer with no upgrade names upgrades in unchecked, with that as why, and one with some means only that those were found. It says vulnerabilities as govulncheck's result, and refuses while a file of the module is unsaved. What one of the two could not say, as with no network, is in unchecked with the provider's words, and the answer is partial. checked counts the rows."+reaching+rows+answered+within, c.deps, api.Repeatable),
		api.Define("code.upgrade", "Ask for another version of a dependency in a project's manifest, as an edit of the manifest and of what goes with it, go.mod and go.sum for gopls, which runs go get for it. module and version are given as code.deps lists them; no version is looked up, so that the same call is the same edit. The provider is shown each file the edit is in first: one it is not shown it writes itself, so a manifest without its go.sum beside it answers unavailable, and nothing is run. A version the provider cannot get is its refusal, in its words."+reaching+edited+answered+within, c.upgrade),
		api.Define("code.tidy", "Make a project's manifest say what its code needs, as an edit of the manifest and of what goes with it: for gopls what go mod tidy does to go.mod and go.sum, which drops what nothing uses and adds what is missing. The provider is shown each file the edit is in first, as for code.upgrade. A manifest that needs no change is a complete answer with no changes."+reaching+edited+answered+within, c.tidy),
		api.Define("code.implementations", "List what implements a symbol: implementations has each place the provider answers textDocument/implementation with for the addressed name. For an interface that is the types that implement it, and for a method of one the methods that do. A provider may answer for other symbols in its own way: gopls lists the interfaces a type satisfies, and tsc --lsp lists a class with the classes that extend it."+related+titles+addressed+rows+local+answered+within, c.implementations, api.Repeatable),
		api.Define("code.callers", "List every call of a function or a method. callers has one row for each call the provider's call hierarchy lists for the addressed symbol (textDocument/prepareCallHierarchy, then callHierarchy/incomingCalls): path, line and column are where the call writes the symbol's name, and text is that line, so the rows are every call site. name, kind and container are those of the function the call is in, as its file's outline names it: container, a dot and name are its name path in path, and the distinct ones are the functions that call the symbol. For a call outside any function they are what the provider names instead: tsc --lsp names the file, as a module, and gopls the variable the call initialises, or the package. What counts as a call is the provider's to say. gopls lists every use of the function inside a function, also where it is passed as a value. tsc --lsp lists calls, new, tagged templates, decorators and JSX tags, and the name after a dot whether it is called or not. A call names the symbol, so the provider is brought to load the files that have the name as code.references brings it to, and complete, checked and unchecked say of the calls what they say there of the uses: complete means no file that has the name holds a call the answer lacks. A provider lists the calls from the view of the code the symbol's file is in. A use it knows from another view, as gopls knows a Go file built for another system, is checked by asking what the function around the use calls (callHierarchy/outgoingCalls): it is a row when the symbol, or a twin of it, is called at that place. unchecked names the files with such a use outside any function the provider lists calls for. A twin, as code.references finds one, is the same function declared again for another build of the code, and what calls it there calls the same API: the provider is asked for the twin's callers too, from the twin, and they are rows with the symbol's own, each call once. checked names the twin, and unchecked a twin the provider has no callers for, with what it said. The provider must also offer references. For a symbol the provider has no call hierarchy for, such as a variable, the answer is unavailable with what the provider said."+addressed+rows+local+answered+within, c.callers, api.Repeatable),
		api.Define("code.callees", "List what a function or a method calls. callees has one row for each function, method or class the provider's call hierarchy lists as called in the addressed symbol's body (textDocument/prepareCallHierarchy, then callHierarchy/outgoingCalls): where it is declared, once however often it is called. path is absolute for one declared outside folder, as in a standard library. A provider names a callee only for a call to what is declared as a function. A call through a value is in no row: a parameter, variable or field that holds a function, or in TypeScript a value with a call signature such as String. Nor is a Go built-in or a conversion. gopls counts the calls inside a function literal as the body's. tsc --lsp counts those of a callback written inline, and leaves the calls inside a named function declared in the body to that function. checked counts the calls the provider named a function for. complete means the provider answered for the body, which it has loaded with the symbol's file; nothing else is loaded. An answer with no row is checked further, so that it never stands for a body that calls through values: the provider is asked textDocument/signatureHelp after each character it says begins a call (signatureHelpProvider.triggerCharacters), through the text its file's outline gives the symbol, up to 1000 of them. When it says a call is being written at one, the answer is partial and unchecked names that call. When it says none is, checked says no call is written. A provider without signature help answers partial then. For a symbol the provider has no call hierarchy for, such as a variable, the answer is unavailable with what the provider said."+titles+addressed+rows+wide+answered+within, c.callees, api.Repeatable),
		api.Define("code.supertypes", "List the types a type is a kind of: supertypes has each type the provider's type hierarchy puts directly above the addressed one (textDocument/prepareTypeHierarchy, then typeHierarchy/supertypes), such as the interfaces it satisfies and the class it extends. A provider without a type hierarchy, as tsc --lsp is, answers unavailable. So does one that has no type at the addressed place, with what it said."+related+titles+addressed+rows+wide+answered+within, c.supertypes, api.Repeatable),
		api.Define("code.subtypes", "List the types that are a kind of a type: subtypes has each type the provider's type hierarchy puts directly below the addressed one (textDocument/prepareTypeHierarchy, then typeHierarchy/subtypes), such as the types that satisfy an interface and the classes that extend a class. A provider without a type hierarchy, as tsc --lsp is, answers unavailable. So does one that has no type at the addressed place, with what it said."+related+titles+addressed+rows+local+answered+within, c.subtypes, api.Repeatable),
	}
}

func (c *Code) definition(ctx context.Context, _ api.Owner, p symbolParams) (definitionResult, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	t, err := q.target(p)
	if because, ok := unavailableAnswer(err); ok {
		return definitionResult{Answer: because}, nil
	}
	switch {
	case err != nil:
		return definitionResult{}, err
	case !defines.offeredBy(t.server):
		return definitionResult{Answer: q.lacks(t.server, defines)}, nil
	}
	var found []place
	err = q.askShowingOnRefusal(t.server, t.file, func() (err error) {
		found, err = q.places(t.server, defines.method, t.place, nil)
		return err
	})
	if refused(err) {
		return definitionResult{Answer: q.unavailable(t.server.Name(), firstLine(err.Error()))}, nil
	}
	if err != nil {
		return definitionResult{}, err
	}
	if t.declared && len(found) == 0 {
		found = []place{t.place}
	}
	slices.SortFunc(found, comparePlaces)
	found = slices.Compact(found)
	result := definitionResult{Definitions: make([]Location, len(found))}
	for i, at := range found {
		result.Definitions[i] = q.location(t.server, at)
	}
	result.Answer = q.answer(t.server.Name(), "")
	return result, nil
}

func (c *Code) references(ctx context.Context, _ api.Owner, p symbolParams) (referencesResult, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.keep()
	t, err := q.target(p)
	if because, ok := unavailableAnswer(err); ok {
		return referencesResult{Answer: because}, nil
	}
	switch {
	case err != nil:
		return referencesResult{}, err
	case !refers.offeredBy(t.server):
		return referencesResult{Answer: q.lacks(t.server, refers)}, nil
	}
	found, err := q.uses(t)
	if refused(err) {
		return referencesResult{Answer: q.unavailable(t.server.Name(), firstLine(err.Error()))}, nil
	}
	if err != nil {
		return referencesResult{}, err
	}
	listed := found.places
	if more := len(listed) - referencesLimit; more > 0 {
		var in []string
		for _, use := range listed[referencesLimit:] {
			in = append(in, use.file)
		}
		q.gap(fmt.Sprintf("%s after %s:%d", count(more, "use"), q.rel(listed[referencesLimit-1].file), listed[referencesLimit-1].at.Line+1), fmt.Sprintf("over the %d a call lists", referencesLimit), in...)
		listed = listed[:referencesLimit]
	}
	result := referencesResult{References: make([]Reference, len(listed))}
	for i, use := range listed {
		twin := slices.Contains(found.twins, use)
		result.References[i] = Reference{Location: q.location(t.server, use), Declaration: twin || slices.Contains(found.declared, use), Twin: twin}
	}
	result.Answer = q.answer(t.server.Name(), found.checked)
	return result, nil
}

func (c *Code) symbols(ctx context.Context, _ api.Owner, p symbolsParams) (symbolsResult, error) {
	if (p.Path == "") == (p.Query == "") || p.Path != "" && !filepath.IsLocal(p.Path) {
		return symbolsResult{}, &api.Error{Code: api.CodeBadRequest, Message: "give a path inside the folder to outline a file, or a query to find symbols by name, and not both"}
	}
	q := c.ask(ctx, string(p.Folder))
	defer q.done()

	if p.Path != "" {
		file := filepath.Join(q.folder, p.Path)
		server, err := q.serve(file)
		if because, ok := unavailableAnswer(err); ok {
			return symbolsResult{Answer: because}, nil
		}
		if err != nil {
			return symbolsResult{}, err
		}
		if !outlines.offeredBy(server) {
			return symbolsResult{Answer: q.lacks(server, outlines)}, nil
		}
		if err := q.present(file); err != nil {
			return symbolsResult{}, err
		}
		var found []symbol
		err = q.askShowingOnRefusal(server, file, func() (err error) {
			found, err = q.outline(server, file)
			return err
		})
		if refused(err) {
			return symbolsResult{Answer: q.unavailable(server.Name(), firstLine(err.Error()))}, nil
		}
		if err != nil {
			return symbolsResult{}, err
		}
		result := symbolsResult{Symbols: make([]Symbol, len(found))}
		for i, s := range found {
			result.Symbols[i] = q.outlineRow(server, s)
		}
		result.Answer = q.answer(server.Name(), "")
		return result, nil
	}

	query := strings.ToLower(p.Query)
	var looked []workspace.Mention
	for word := range strings.SplitSeq(query, ".") {
		if word == "" {
			return symbolsResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the query %q has a dot with no name beside it; write part of a name path", p.Query)}
		}
		looked = append(looked, workspace.Mention{Text: word})
	}
	// A symbol is found by its own name, not by what it is inside: the query
	// has to reach into the last name of its path.
	read, err := q.scan(looked, func(s symbol) bool {
		if len(s.path) == 0 {
			return false
		}
		full := strings.ToLower(strings.Join(s.path, "."))
		at := strings.LastIndex(full, query)
		return at >= 0 && at+len(query) > len(full)-len(s.path[len(s.path)-1])
	})
	if err != nil {
		return symbolsResult{}, err
	}
	if read.none != nil {
		return symbolsResult{Answer: *read.none}, nil
	}
	result := symbolsResult{Symbols: make([]Symbol, len(read.symbols))}
	for i, s := range read.symbols {
		result.Symbols[i] = q.outlineRow(read.by[s.file], s)
	}
	result.Answer = q.answer("", count(read.files, "file")+" read")
	return result, nil
}

func (c *Code) status(ctx context.Context, _ api.Owner, p statusParams) (statusResult, error) {
	if p.Path != "" && !filepath.IsLocal(p.Path) {
		return statusResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("path is %q; give a path inside the folder", p.Path)}
	}
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	asked := filepath.Join(q.folder, p.Path)
	if err := q.present(asked); err != nil {
		return statusResult{}, err
	}
	declared, err := c.declares(ctx, q.folder)
	if err != nil {
		return statusResult{}, err
	}
	own := q.checking(declared)
	q.noteUnreadableDeclared(declared)

	var result statusResult
	if info, err := os.Stat(asked); p.Path != "" && (err != nil || !info.IsDir()) {
		result.Checkers = own.covering([]string{asked})
		if c.language.Named(asked) == "" {
			result.Answer = q.answer("", "")
			return result, nil
		}
		found, err := q.providerStatus(asked)
		if err != nil {
			return statusResult{}, err
		}
		result.Providers = append(result.Providers, found)
		result.Answer = q.answer(found.Name, "")
		return result, nil
	}

	listed, truncated, err := c.files.Listed(ctx, asked)
	if err != nil {
		return statusResult{}, err
	}
	var (
		names  []string
		first  = map[string]string{}
		serves = map[string]int{}
		all    []string
	)
	for _, rel := range listed {
		name := c.language.Named(filepath.Join(asked, rel))
		if strings.HasSuffix(rel, "/") {
			continue
		}
		all = append(all, filepath.Join(asked, rel))
		if name == "" {
			continue
		}
		if serves[name]++; serves[name] == 1 {
			names, first[name] = append(names, name), filepath.Join(asked, rel)
		}
	}
	slices.Sort(names)
	for _, name := range names {
		found, err := q.providerStatus(first[name])
		if err != nil {
			return statusResult{}, err
		}
		found.Files = serves[name]
		result.Providers = append(result.Providers, found)
	}
	result.Checkers = own.covering(all)
	if truncated {
		q.gap(fmt.Sprintf("files past the first %d paths", len(listed)), "more than one listing reads")
	}
	result.Answer = q.answer("", count(len(all), "file"))
	return result, nil
}

func (q *query) providerStatus(file string) (Provider, error) {
	server, err := q.serve(file)
	if unavail, ok := errors.AsType[*unavailableError](err); ok {
		state := language.StateMissing
		if unavail.state == language.StateFailed || unavail.state == language.StateUntrusted {
			state = unavail.state
		}
		return Provider{Name: unavail.answer.Provider, State: state, Message: unavail.answer.Reason}, nil
	}
	if err != nil {
		return Provider{}, err
	}
	found := Provider{Name: server.Name(), State: language.StateReady, Root: server.Root(), Message: server.Without()}
	for _, op := range operations {
		if op.offeredBy(server) || op == checks && server.Checks() {
			found.Offers = append(found.Offers, op.name)
		} else {
			found.Lacks = append(found.Lacks, op.name)
		}
	}
	for _, name := range changing {
		if able(server, name) {
			found.Offers = append(found.Offers, name)
		} else {
			found.Lacks = append(found.Lacks, name)
		}
	}
	return found, nil
}
