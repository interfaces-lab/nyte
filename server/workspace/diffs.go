package workspace

import (
	"container/list"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	maxAlignmentComparisons = 4096
	minImprovementPerPair   = 0.5
	diffCacheLimit          = 256
	diffCacheBudget         = 32 << 20
	changesCacheLimit       = 128
	changesCacheBudget      = 8 << 20
)

type DiffMode string

const (
	DiffModePatch DiffMode = "patch"
	DiffModeFull  DiffMode = "full"
)

func (DiffMode) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{DiffModePatch, DiffModeFull}}
}

type DiffChangeType string

const (
	DiffChange        DiffChangeType = "change"
	DiffRenamePure    DiffChangeType = "rename-pure"
	DiffRenameChanged DiffChangeType = "rename-changed"
	DiffNew           DiffChangeType = "new"
	DiffDeleted       DiffChangeType = "deleted"
)

func (DiffChangeType) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{
		Type: "string",
		Enum: []any{DiffChange, DiffRenamePure, DiffRenameChanged, DiffNew, DiffDeleted},
	}
}

type HunkContentType string

const (
	HunkContentContext HunkContentType = "context"
	HunkContentChange  HunkContentType = "change"
)

func (HunkContentType) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{HunkContentContext, HunkContentChange}}
}

type diffsParams struct {
	api.Object

	Folder           string   `json:"folder"`
	Old              string   `json:"old"`
	New              string   `json:"new"`
	Paths            []string `json:"paths,omitzero"`
	IgnoreWhitespace bool     `json:"ignore_whitespace,omitzero"`
	Mode             DiffMode `json:"mode,omitzero"`
}

type diffsResult struct {
	api.Object

	Files []FileDiff `json:"files"`
}

type FileDiff struct {
	Path      string        `json:"path"`
	From      string        `json:"from,omitzero"`
	Status    string        `json:"status"`
	Untracked bool          `json:"untracked,omitzero"`
	ID        string        `json:"id"`
	Binary    bool          `json:"binary,omitzero"`
	Added     int           `json:"added"`
	Removed   int           `json:"removed"`
	Limit     int           `json:"limit,omitzero"`
	Diff      *DiffMetadata `json:"diff,omitzero"`
}

type DiffMetadata struct {
	Name                   string         `json:"name"`
	PrevName               string         `json:"prevName,omitzero"`
	NewObjectID            string         `json:"newObjectId,omitzero"`
	PrevObjectID           string         `json:"prevObjectId,omitzero"`
	Mode                   string         `json:"mode,omitzero"`
	PrevMode               string         `json:"prevMode,omitzero"`
	Type                   DiffChangeType `json:"type"`
	Hunks                  []DiffHunk     `json:"hunks"`
	SplitLineCount         int            `json:"splitLineCount"`
	UnifiedLineCount       int            `json:"unifiedLineCount"`
	IsPartial              bool           `json:"isPartial"`
	DeletionLines          []string       `json:"deletionLines"`
	AdditionLines          []string       `json:"additionLines"`
	DeletionCharacterCount int            `json:"deletionCharacterCount"`
	AdditionCharacterCount int            `json:"additionCharacterCount"`
	CacheKey               string         `json:"cacheKey,omitzero"`
}

type DiffHunk struct {
	CollapsedBefore   int           `json:"collapsedBefore"`
	AdditionStart     int           `json:"additionStart"`
	AdditionCount     int           `json:"additionCount"`
	AdditionLines     int           `json:"additionLines"`
	AdditionLineIndex int           `json:"additionLineIndex"`
	DeletionStart     int           `json:"deletionStart"`
	DeletionCount     int           `json:"deletionCount"`
	DeletionLines     int           `json:"deletionLines"`
	DeletionLineIndex int           `json:"deletionLineIndex"`
	HunkContent       []HunkContent `json:"hunkContent"`
	HunkContext       string        `json:"hunkContext,omitzero"`
	HunkSpecs         string        `json:"hunkSpecs,omitzero"`
	SplitLineStart    int           `json:"splitLineStart"`
	SplitLineCount    int           `json:"splitLineCount"`
	UnifiedLineStart  int           `json:"unifiedLineStart"`
	UnifiedLineCount  int           `json:"unifiedLineCount"`
	NoEOFCRDeletions  bool          `json:"noEOFCRDeletions"`
	NoEOFCRAdditions  bool          `json:"noEOFCRAdditions"`
}

type HunkContent struct {
	Type              HunkContentType `json:"type"`
	Lines             *int            `json:"lines,omitzero"`
	Deletions         *int            `json:"deletions,omitzero"`
	Additions         *int            `json:"additions,omitzero"`
	AdditionLineIndex int             `json:"additionLineIndex"`
	DeletionLineIndex int             `json:"deletionLineIndex"`
}

type fullSides struct {
	oldText string
	newText string
}

type hunkHeader struct {
	deletionStart int
	deletionCount int
	additionStart int
	additionCount int
	hunkContext   string
}

type hunkLineKind uint8

const (
	hunkLineNone hunkLineKind = iota
	hunkLineContext
	hunkLineAddition
	hunkLineDeletion
)

type lruEntry[K comparable, V any] struct {
	key  K
	val  V
	size int
}

// lruCache keeps the values used last, at most limit of them and at most
// budget bytes as size counts them.
type lruCache[K comparable, V any] struct {
	mu     sync.Mutex
	order  *list.List
	items  map[K]*list.Element
	limit  int
	budget int
	bytes  int
	size   func(V) int
}

func newLRUCache[K comparable, V any](limit, budget int, size func(V) int) *lruCache[K, V] {
	return &lruCache[K, V]{
		order:  list.New(),
		items:  make(map[K]*list.Element, limit),
		limit:  limit,
		budget: budget,
		size:   size,
	}
}

func (c *lruCache[K, V]) get(key K) (V, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.getLocked(key)
}

func (c *lruCache[K, V]) put(key K, val V) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.putLocked(key, val)
}

func (c *lruCache[K, V]) getLocked(key K) (V, bool) {
	elem, ok := c.items[key]
	if !ok {
		var zero V

		return zero, false
	}

	c.order.MoveToFront(elem)

	return elem.Value.(*lruEntry[K, V]).val, true
}

// putLocked keeps val under key, letting the values used longest ago go to
// make room. A value bigger than the whole budget isn't kept.
func (c *lruCache[K, V]) putLocked(key K, val V) {
	if elem, ok := c.items[key]; ok {
		c.removeLocked(elem)
	}

	size := c.size(val)
	if size > c.budget {
		return
	}

	for c.order.Len() >= c.limit || c.bytes+size > c.budget {
		c.removeLocked(c.order.Back())
	}

	c.items[key] = c.order.PushFront(&lruEntry[K, V]{key: key, val: val, size: size})
	c.bytes += size
}

func (c *lruCache[K, V]) removeLocked(elem *list.Element) {
	entry := c.order.Remove(elem).(*lruEntry[K, V])
	delete(c.items, entry.key)
	c.bytes -= entry.size
}

// diffBytes counts the memory a parsed diff holds: its lines, its hunks and their contents.
func diffBytes(files []FileDiff) int {
	const header, hunk, content = 16, 160, 48
	size := 0
	for _, file := range files {
		size += len(file.Path) + len(file.From) + len(file.ID) + 4*header
		if file.Diff == nil {
			continue
		}
		for _, lines := range [][]string{file.Diff.DeletionLines, file.Diff.AdditionLines} {
			for _, line := range lines {
				size += header + len(line)
			}
		}
		for _, h := range file.Diff.Hunks {
			size += hunk + len(h.HunkContext) + len(h.HunkSpecs) + content*len(h.HunkContent)
		}
	}
	return size
}

// changesBytes counts the memory a listing of changed files holds.
func changesBytes(listed []Changed) int {
	const header = 16
	size := 0
	for _, c := range listed {
		size += len(c.Path) + len(c.From) + len(c.Status) + len(c.ID) + len(c.Patch) + 5*header
	}
	return size
}

type diffCacheKey struct {
	repoRoot         string
	id               string
	path             string
	from             string
	status           string
	untracked        bool
	mode             DiffMode
	ignoreWhitespace bool
}

type changesCacheKey struct {
	repoRoot         string
	old              string
	new              string
	ignoreWhitespace bool
}

var (
	parsedDiffs      = newLRUCache[diffCacheKey](diffCacheLimit, diffCacheBudget, diffBytes)
	immutableChanges = newLRUCache[changesCacheKey](changesCacheLimit, changesCacheBudget, changesBytes)
)

func isObjectHash(rev string) bool {
	if len(rev) != 40 && len(rev) != 64 {
		return false
	}

	for i := range len(rev) {
		c := rev[i]
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}

	return true
}

func (w *Workspace) DiffMethods() []api.Method {
	return []api.Method{
		api.Define(
			"git.diffs",
			"Read precomputed diff hunks for files that differ between two states, in @pierre/diffs FileDiffMetadata shape. When paths is omitted or empty, all changed files are returned. mode is patch (default, hunk lines only) or full (complete old and new file lines for client-side hunk expansion). Binary, conflicted, and over-limit files omit diff. old and new each name worktree, index, or a revision (including A...B merge-base or a snapshot tree hash). folder is an absolute path anywhere inside a work tree.",
			w.diffs,
			api.Repeatable,
		),
	}
}

func (w *Workspace) diffs(ctx context.Context, owner api.Owner, p diffsParams) (diffsResult, error) {
	return withCompared(ctx, w, compareParams{
		Folder:           p.Folder,
		Old:              p.Old,
		New:              p.New,
		IgnoreWhitespace: p.IgnoreWhitespace,
	}, func(repo *repository, c comparison) (diffsResult, error) {
		var (
			listed []Changed
			err    error
		)

		immutable := isObjectHash(c.old) && isObjectHash(c.new)
		changesKey := changesCacheKey{
			repoRoot:         repo.root,
			old:              c.old,
			new:              c.new,
			ignoreWhitespace: c.ignoreWhitespace,
		}

		if immutable {
			if cached, ok := immutableChanges.get(changesKey); ok {
				listed = cached
			}
		}

		if listed == nil {
			listed, err = repo.changes(ctx, c)
			if err != nil {
				return diffsResult{}, err
			}

			if immutable {
				immutableChanges.put(changesKey, listed)
			}
		}

		wanted := listed
		if len(p.Paths) > 0 {
			wanted = make([]Changed, 0, len(p.Paths))
			for _, file := range listed {
				if slices.Contains(p.Paths, file.Path) || (file.From != "" && slices.Contains(p.Paths, file.From)) {
					wanted = append(wanted, file)
				}
			}
		}

		if len(wanted) == 0 {
			return diffsResult{Files: []FileDiff{}}, nil
		}

		mode := p.Mode
		if mode == "" {
			mode = DiffModePatch
		}

		type pendingDiff struct {
			slot int
			file Changed
			key  diffCacheKey
		}

		files := make([]FileDiff, 0, len(wanted))
		firstMiss := -1
		var (
			tailSlots  [][]FileDiff
			misses     []pendingDiff
			patchPaths []string
		)

		parsedDiffs.mu.Lock()
		for i, file := range wanted {
			if file.Binary || file.Status == "conflicted" || file.Limit > 0 {
				entry := fileDiffFromChanged(file)
				if firstMiss < 0 {
					files = append(files, entry)
				} else {
					tailSlots[i-firstMiss] = []FileDiff{entry}
				}

				continue
			}

			key := diffCacheKey{
				repoRoot:         repo.root,
				id:               file.ID,
				path:             file.Path,
				from:             file.From,
				status:           file.Status,
				untracked:        file.Untracked,
				mode:             mode,
				ignoreWhitespace: p.IgnoreWhitespace,
			}

			if cached, ok := parsedDiffs.getLocked(key); ok {
				if firstMiss < 0 {
					files = append(files, cached...)
				} else {
					tailSlots[i-firstMiss] = cached
				}

				continue
			}

			if firstMiss < 0 {
				firstMiss = i
				tailSlots = make([][]FileDiff, len(wanted)-firstMiss)
			}

			misses = append(misses, pendingDiff{slot: i - firstMiss, file: file, key: key})
			patchPaths = append(patchPaths, file.Path)
		}
		parsedDiffs.mu.Unlock()

		if len(misses) == 0 {
			return diffsResult{Files: files}, nil
		}

		patched, patchErr := w.patches(ctx, owner, patchesParams{
			Folder:           p.Folder,
			Old:              p.Old,
			New:              p.New,
			Paths:            patchPaths,
			IgnoreWhitespace: p.IgnoreWhitespace,
		})
		if patchErr != nil {
			return diffsResult{}, patchErr
		}

		byPath := make(map[string]Changed, len(patched.Patches))
		for _, pf := range patched.Patches {
			byPath[pf.Path] = pf
		}

		for i := range misses {
			if pf, ok := byPath[misses[i].file.Path]; ok {
				misses[i].file.Patch = pf.Patch
				misses[i].file.Limit = pf.Limit
			}
		}

		var (
			fullList   []*fullSides
			fullBinary []bool
		)

		if mode == DiffModeFull {
			missFiles := make([]Changed, len(misses))
			for i := range misses {
				missFiles[i] = misses[i].file
			}

			fullList, fullBinary, err = repo.readFullSides(ctx, c, missFiles)
			if err != nil {
				return diffsResult{}, err
			}
		}

		computed := make([][]FileDiff, len(misses))
		for i, miss := range misses {
			out := fileDiffFromChanged(miss.file)
			if len(fullBinary) > 0 && fullBinary[i] {
				out.Binary = true
			}

			if out.Binary || out.Status == "conflicted" || out.Limit > 0 {
				computed[i] = []FileDiff{out}
				tailSlots[miss.slot] = computed[i]

				continue
			}

			var full *fullSides
			if len(fullList) > 0 {
				full = fullList[i]
			}

			computed[i] = parseChangedDiffs(miss.file, full, out)
			tailSlots[miss.slot] = computed[i]
		}

		parsedDiffs.mu.Lock()
		for i, miss := range misses {
			parsedDiffs.putLocked(miss.key, computed[i])
		}
		parsedDiffs.mu.Unlock()

		for _, slot := range tailSlots {
			files = append(files, slot...)
		}

		return diffsResult{Files: files}, nil
	})
}

func fileDiffFromChanged(file Changed) FileDiff {
	return FileDiff{
		Path:      file.Path,
		From:      file.From,
		Status:    file.Status,
		Untracked: file.Untracked,
		ID:        file.ID,
		Binary:    file.Binary,
		Added:     file.Added,
		Removed:   file.Removed,
		Limit:     file.Limit,
	}
}

func parseChangedDiffs(file Changed, full *fullSides, out FileDiff) []FileDiff {
	parts := splitDiffSections(file.Patch)
	if len(parts) > 1 {
		entries := make([]FileDiff, 0, len(parts))
		for idx, part := range parts {
			partID := fmt.Sprintf("%s:%d", file.ID, idx)
			entry := out
			entry.ID = partID
			partFile := file
			partFile.Patch = part
			partFile.ID = partID

			meta, isBinary := parseFileDiff(partFile, nil)
			if isBinary {
				entry.Binary = true
				entry.Added = 0
				entry.Removed = 0
			} else {
				entry.Diff = meta
				entry.Added, entry.Removed = 0, 0
				for _, h := range meta.Hunks {
					entry.Added += h.AdditionLines
					entry.Removed += h.DeletionLines
				}
			}
			entries = append(entries, entry)
		}
		return entries
	}

	meta, isBinary := parseFileDiff(file, full)
	if isBinary {
		out.Binary = true
	} else {
		out.Diff = meta
	}
	return []FileDiff{out}
}

func (r *repository) readFullSides(ctx context.Context, c comparison, files []Changed) ([]*fullSides, []bool, error) {
	oldRev, err := r.base(ctx, c.old)
	if err != nil {
		return nil, nil, err
	}

	sides := make([]*fullSides, len(files))
	binaries := make([]bool, len(files))
	failed := make([]error, len(files))
	slots := make(chan struct{}, untrackedPatches)

	var group sync.WaitGroup

	for i, file := range files {
		if file.Binary || file.Status == "conflicted" || file.Status == "type_changed" || file.Limit > 0 {
			continue
		}

		slots <- struct{}{}

		group.Go(func() {
			defer func() { <-slots }()

			var oldSide, newSide *Side

			if file.Status != "added" {
				fromPath := file.Path
				if file.From != "" {
					fromPath = file.From
				}

				var readErr error
				if oldSide, readErr = r.read(ctx, oldRev, fromPath); readErr != nil {
					failed[i] = readErr

					return
				}
			}

			if file.Status != "deleted" {
				var readErr error
				if newSide, readErr = r.read(ctx, c.new, file.Path); readErr != nil {
					failed[i] = readErr

					return
				}
			}

			if (oldSide != nil && oldSide.Binary) || (newSide != nil && newSide.Binary) {
				binaries[i] = true

				return
			}

			if (oldSide != nil && oldSide.Truncated) || (newSide != nil && newSide.Truncated) {
				return
			}

			resolved := &fullSides{}
			if oldSide != nil {
				resolved.oldText = oldSide.Text
			}

			if newSide != nil {
				resolved.newText = newSide.Text
			}

			sides[i] = resolved
		})
	}

	group.Wait()

	return sides, binaries, errors.Join(failed...)
}

type intPool struct {
	buf  []int
	used int
}

func (p *intPool) next(v int) *int {
	if p.used == len(p.buf) {
		size := max(len(p.buf), 64)
		p.buf = make([]int, size)
		p.used = 0
	}

	ptr := &p.buf[p.used]
	*ptr = v
	p.used++

	return ptr
}

func (p *intPool) change(deletions, additions, deletionLineIndex, additionLineIndex int) HunkContent {
	return HunkContent{
		Type:              HunkContentChange,
		Deletions:         p.next(deletions),
		Additions:         p.next(additions),
		DeletionLineIndex: deletionLineIndex,
		AdditionLineIndex: additionLineIndex,
	}
}

func (p *intPool) context(lines, deletionLineIndex, additionLineIndex int) HunkContent {
	return HunkContent{
		Type:              HunkContentContext,
		Lines:             p.next(lines),
		DeletionLineIndex: deletionLineIndex,
		AdditionLineIndex: additionLineIndex,
	}
}

type alignScratch struct {
	bufInit   [512]byte
	spansInit [16][2]int
	buf       []byte
	spans     [][2]int
}

func parseFileDiff(file Changed, full *fullSides) (*DiffMetadata, bool) {
	isPartial := full == nil

	cacheKey := file.ID
	if !isPartial {
		cacheKey += ":full"
	}

	estHunks := strings.Count(file.Patch, "\n@@ ")
	if strings.HasPrefix(file.Patch, "@@ ") {
		estHunks++
	}

	meta := &DiffMetadata{
		Type:          DiffChange,
		Hunks:         make([]DiffHunk, 0, estHunks),
		IsPartial:     isPartial,
		DeletionLines: []string{},
		AdditionLines: []string{},
		CacheKey:      cacheKey,
	}

	if !isPartial {
		meta.DeletionLines = splitLines(full.oldText)
		meta.AdditionLines = splitLines(full.newText)
		meta.DeletionCharacterCount = utf16Units(full.oldText)
		meta.AdditionCharacterCount = utf16Units(full.newText)
	} else if estHunks > 0 {
		estLines := strings.Count(file.Patch, "\n")
		meta.DeletionLines = make([]string, 0, estLines)
		meta.AdditionLines = make([]string, 0, estLines)
	}

	var (
		ints              intPool
		scratch           alignScratch
		hunkBlocksBuf     [8]HunkContent
		allContent        = make([]HunkContent, 0, estHunks*4)
		hunkBlocks        = hunkBlocksBuf[:0]
		inHeader          = true
		inHunk            bool
		skipToNextHunk    bool
		hunk              DiffHunk
		lastHunkEnd       int
		deletionLineIndex int
		additionLineIndex int
		parsedAdditions   int
		parsedDeletions   int
		additionLines     int
		deletionLines     int
		lastKind          hunkLineKind
	)

	if estHunks > 0 {
		ints.buf = make([]int, max(estHunks*8, 64))
	}

	scratch.buf = scratch.bufInit[:0]
	scratch.spans = scratch.spansInit[:0]

	finishHunk := func() {
		if !inHunk {
			return
		}

		hunk.AdditionLines = additionLines
		hunk.DeletionLines = deletionLines

		addStartBoundary := hunkSideStartBoundary(hunk.AdditionStart, hunk.AdditionCount)
		hunk.CollapsedBefore = max(addStartBoundary-lastHunkEnd, 0)
		lastHunkEnd = addStartBoundary + hunk.AdditionCount

		blockStart := len(allContent)
		for _, content := range hunkBlocks {
			if content.Type == HunkContentContext {
				hunk.SplitLineCount += *content.Lines
				hunk.UnifiedLineCount += *content.Lines
				allContent = append(allContent, content)
			} else {
				hunk.SplitLineCount += max(*content.Additions, *content.Deletions)
				hunk.UnifiedLineCount += *content.Deletions + *content.Additions

				if repl, n := realignChangeBlock(meta, content, &ints, &scratch); n > 0 {
					allContent = append(allContent, repl[:n]...)
				} else {
					allContent = append(allContent, content)
				}
			}
		}

		if len(allContent) == blockStart {
			hunk.HunkContent = []HunkContent{}
		} else {
			hunk.HunkContent = allContent[blockStart:len(allContent):len(allContent)]
		}

		hunk.SplitLineStart = meta.SplitLineCount + hunk.CollapsedBefore
		hunk.UnifiedLineStart = meta.UnifiedLineCount + hunk.CollapsedBefore
		meta.SplitLineCount += hunk.CollapsedBefore + hunk.SplitLineCount
		meta.UnifiedLineCount += hunk.CollapsedBefore + hunk.UnifiedLineCount
		meta.Hunks = append(meta.Hunks, hunk)
		inHunk = false
	}

	for rest := file.Patch; len(rest) > 0; {
		var rawLine string
		if nl := strings.IndexByte(rest, '\n'); nl >= 0 {
			rawLine = rest[:nl+1]
			rest = rest[nl+1:]
		} else {
			rawLine = rest
			rest = ""
		}

		if strings.HasPrefix(rawLine, "@@ ") {
			header, ok := parseHunkHeader(rawLine)
			if !ok {
				if inHeader {
					if parsePatchHeaderLine(rawLine, meta) {
						return nil, true
					}
				} else {
					finishHunk()
					skipToNextHunk = true
				}

				continue
			}

			finishHunk()
			inHeader = false
			inHunk = true
			skipToNextHunk = false
			hunkBlocks = hunkBlocks[:0]

			if !isPartial {
				deletionLineIndex = header.deletionStart - 1
				additionLineIndex = header.additionStart - 1
			}

			hunk = DiffHunk{
				AdditionStart:     header.additionStart,
				AdditionCount:     header.additionCount,
				AdditionLineIndex: additionLineIndex,
				DeletionStart:     header.deletionStart,
				DeletionCount:     header.deletionCount,
				DeletionLineIndex: deletionLineIndex,
				HunkContext:       header.hunkContext,
				HunkSpecs:         rawLine,
			}

			parsedAdditions = 0
			parsedDeletions = 0
			additionLines = 0
			deletionLines = 0
			lastKind = hunkLineNone

			continue
		}

		if inHeader {
			if parsePatchHeaderLine(rawLine, meta) {
				return nil, true
			}

			continue
		}

		if !inHunk || skipToNextHunk {
			continue
		}

		firstChar := rawLine[0]

		if parsedAdditions >= hunk.AdditionCount && parsedDeletions >= hunk.DeletionCount && firstChar != '\\' {
			if firstChar != '+' && firstChar != '-' && firstChar != ' ' {
				skipToNextHunk = true

				continue
			}
		}

		switch firstChar {
		case '+':
			line := parsedLineContent(rawLine)

			if len(hunkBlocks) == 0 || hunkBlocks[len(hunkBlocks)-1].Type != HunkContentChange {
				hunkBlocks = append(hunkBlocks, ints.change(0, 0, deletionLineIndex, additionLineIndex))
			}

			additionLineIndex++
			parsedAdditions++

			if isPartial {
				meta.AdditionLines = append(meta.AdditionLines, line)
				meta.AdditionCharacterCount += utf16Units(line)
			}

			*hunkBlocks[len(hunkBlocks)-1].Additions++
			additionLines++
			lastKind = hunkLineAddition

		case '-':
			line := parsedLineContent(rawLine)

			if len(hunkBlocks) == 0 || hunkBlocks[len(hunkBlocks)-1].Type != HunkContentChange {
				hunkBlocks = append(hunkBlocks, ints.change(0, 0, deletionLineIndex, additionLineIndex))
			}

			deletionLineIndex++
			parsedDeletions++

			if isPartial {
				meta.DeletionLines = append(meta.DeletionLines, line)
				meta.DeletionCharacterCount += utf16Units(line)
			}

			*hunkBlocks[len(hunkBlocks)-1].Deletions++
			deletionLines++
			lastKind = hunkLineDeletion

		case ' ':
			line := parsedLineContent(rawLine)

			if len(hunkBlocks) == 0 || hunkBlocks[len(hunkBlocks)-1].Type != HunkContentContext {
				hunkBlocks = append(hunkBlocks, ints.context(0, deletionLineIndex, additionLineIndex))
			}

			additionLineIndex++
			deletionLineIndex++
			parsedAdditions++
			parsedDeletions++

			if isPartial {
				meta.DeletionLines = append(meta.DeletionLines, line)
				meta.AdditionLines = append(meta.AdditionLines, line)
				n := utf16Units(line)
				meta.DeletionCharacterCount += n
				meta.AdditionCharacterCount += n
			}

			*hunkBlocks[len(hunkBlocks)-1].Lines++
			lastKind = hunkLineContext

		case '\\':
			if len(hunkBlocks) == 0 {
				continue
			}

			switch {
			case hunkBlocks[len(hunkBlocks)-1].Type == HunkContentContext:
				hunk.NoEOFCRAdditions = true
				hunk.NoEOFCRDeletions = true
			case lastKind == hunkLineDeletion:
				hunk.NoEOFCRDeletions = true
			case lastKind == hunkLineAddition:
				hunk.NoEOFCRAdditions = true
			}

			if isPartial && (lastKind == hunkLineAddition || lastKind == hunkLineContext) {
				if lastIdx := len(meta.AdditionLines) - 1; lastIdx >= 0 {
					oldLine := meta.AdditionLines[lastIdx]
					cleaned := cleanLastNewline(oldLine)
					meta.AdditionLines[lastIdx] = cleaned
					meta.AdditionCharacterCount += len(cleaned) - len(oldLine)
				}
			}

			if isPartial && (lastKind == hunkLineDeletion || lastKind == hunkLineContext) {
				if lastIdx := len(meta.DeletionLines) - 1; lastIdx >= 0 {
					oldLine := meta.DeletionLines[lastIdx]
					cleaned := cleanLastNewline(oldLine)
					meta.DeletionLines[lastIdx] = cleaned
					meta.DeletionCharacterCount += len(cleaned) - len(oldLine)
				}
			}
		}
	}

	finishHunk()

	if len(meta.Hunks) > 0 && !isPartial && len(meta.AdditionLines) > 0 && len(meta.DeletionLines) > 0 {
		lastHunk := meta.Hunks[len(meta.Hunks)-1]
		end := hunkSideStartBoundary(lastHunk.AdditionStart, lastHunk.AdditionCount) + lastHunk.AdditionCount
		collapsedAfter := max(len(meta.AdditionLines)-end, 0)
		meta.SplitLineCount += collapsedAfter
		meta.UnifiedLineCount += collapsedAfter
	}

	if file.Untracked {
		meta.Type = DiffNew
		meta.Name = file.Path
		meta.PrevName = ""
	} else {
		if meta.Name == "" {
			meta.Name = file.Path
		}

		if meta.Type != DiffRenamePure && meta.Type != DiffRenameChanged {
			meta.PrevName = ""
		}
	}

	return meta, false
}

func parsePatchHeaderLine(line string, meta *DiffMetadata) bool {
	switch {
	case strings.HasPrefix(line, "diff --git "):
		aRaw, bRaw, ok := splitGitDiffHeaderPaths(strings.TrimSpace(strings.TrimPrefix(line, "diff --git ")))
		if ok {
			prevName := stripGitPrefix(decodeDiffPath(aRaw))
			name := stripGitPrefix(decodeDiffPath(bRaw))
			meta.Name = name

			if prevName != name {
				meta.PrevName = prevName
			}
		}

	case strings.HasPrefix(line, "--- ") || strings.HasPrefix(line, "---\t"):
		raw := extractHeaderFilename(line[3:])
		if raw != "" {
			name := stripGitPrefix(decodeDiffPath(raw))
			if name != "/dev/null" {
				meta.PrevName = name
				meta.Name = name
			}
		}

	case strings.HasPrefix(line, "+++ ") || strings.HasPrefix(line, "+++\t"):
		raw := extractHeaderFilename(line[3:])
		if raw != "" {
			name := stripGitPrefix(decodeDiffPath(raw))
			if name != "/dev/null" {
				meta.Name = name
			}
		}

	case strings.HasPrefix(line, "new mode "):
		meta.Mode = strings.TrimSpace(line[len("new mode "):])

	case strings.HasPrefix(line, "old mode "):
		meta.PrevMode = strings.TrimSpace(line[len("old mode "):])

	case strings.HasPrefix(line, "new file mode"):
		meta.Type = DiffNew
		meta.Mode = strings.TrimSpace(line[len("new file mode"):])

	case strings.HasPrefix(line, "deleted file mode"):
		meta.Type = DiffDeleted
		meta.Mode = strings.TrimSpace(line[len("deleted file mode"):])

	case strings.HasPrefix(line, "similarity index"):
		if strings.HasPrefix(line, "similarity index 100%") {
			meta.Type = DiffRenamePure
		} else {
			meta.Type = DiffRenameChanged
		}

	case strings.HasPrefix(line, "index "):
		rest := strings.TrimSpace(line[len("index "):])
		hashes, mode, _ := strings.Cut(rest, " ")

		prevObj, newObj, ok := strings.Cut(hashes, "..")
		if ok && prevObj != "" && newObj != "" && strings.Trim(prevObj, "0123456789abcdefABCDEF") == "" && strings.Trim(newObj, "0123456789abcdefABCDEF") == "" {
			meta.PrevObjectID = prevObj
			meta.NewObjectID = newObj

			if mode != "" && strings.Trim(mode, "0123456789") == "" {
				meta.Mode = mode
			}
		}

	case strings.HasPrefix(line, "rename from "):
		meta.PrevName = decodeDiffPath(line[len("rename from "):])

	case strings.HasPrefix(line, "rename to "):
		meta.Name = decodeDiffPath(line[len("rename to "):])

	case strings.HasPrefix(line, "Binary files ") || strings.TrimRight(line, "\r\n") == "GIT binary patch":
		return true
	}

	return false
}

func splitGitDiffHeaderPaths(rest string) (string, string, bool) {
	if strings.HasPrefix(rest, "\"") {
		_, end, ok := parseQuotedDiffPath(rest)
		if !ok || end >= len(rest) || rest[end] != ' ' {
			return "", "", false
		}

		return rest[:end], rest[end+1:], true
	}

	if !strings.HasPrefix(rest, "a/") {
		return "", "", false
	}

	if len(rest)%2 == 1 {
		mid := len(rest) / 2
		if rest[mid] == ' ' && strings.HasPrefix(rest[mid+1:], "b/") && rest[2:mid] == rest[mid+3:] {
			return rest[:mid], rest[mid+1:], true
		}
	}

	if at := strings.Index(rest, " \"b/"); at > 0 {
		return rest[:at], rest[at+1:], true
	}

	if at := strings.Index(rest, " b/"); at > 0 {
		return rest[:at], rest[at+1:], true
	}

	return "", "", false
}

func extractHeaderFilename(rest string) string {
	rest = strings.TrimLeft(rest, " \t")
	if i := strings.IndexAny(rest, "\t\r\n"); i >= 0 {
		return rest[:i]
	}

	return rest
}

func decodeDiffPath(raw string) string {
	name := strings.TrimSpace(raw)
	if strings.HasPrefix(name, "\"") {
		if decoded, _, ok := parseQuotedDiffPath(name); ok {
			return decoded
		}
	}

	return name
}

func stripGitPrefix(name string) string {
	if strings.HasPrefix(name, "a/") || strings.HasPrefix(name, "b/") {
		return name[2:]
	}

	return name
}

func parseQuotedDiffPath(input string) (string, int, bool) {
	if len(input) == 0 || input[0] != '"' {
		return "", 0, false
	}

	out := make([]byte, 0, len(input))
	i := 1

	for i < len(input) {
		ch := input[i]
		if ch == '"' {
			return string(out), i + 1, true
		}

		if ch != '\\' {
			out = append(out, ch)
			i++

			continue
		}

		if i+1 >= len(input) {
			return "", 0, false
		}

		switch input[i+1] {
		case '"', '\\':
			out = append(out, input[i+1])
			i += 2
		case 'a':
			out = append(out, '\a')
			i += 2
		case 'b':
			out = append(out, '\b')
			i += 2
		case 't':
			out = append(out, '\t')
			i += 2
		case 'n':
			out = append(out, '\n')
			i += 2
		case 'v':
			out = append(out, '\v')
			i += 2
		case 'f':
			out = append(out, '\f')
			i += 2
		case 'r':
			out = append(out, '\r')
			i += 2
		default:
			if i+3 >= len(input) {
				return "", 0, false
			}

			b0, b1, b2 := input[i+1]-'0', input[i+2]-'0', input[i+3]-'0'
			if b0 > 3 || b1 > 7 || b2 > 7 {
				return "", 0, false
			}

			out = append(out, b0*64+b1*8+b2)
			i += 4
		}
	}

	return "", 0, false
}

func parseHunkHeader(line string) (hunkHeader, bool) {
	if !strings.HasPrefix(line, "@@ -") {
		return hunkHeader{}, false
	}

	i := 4

	delStart, next, ok := readNonNegativeInt(line, i)
	if !ok {
		return hunkHeader{}, false
	}

	i = next
	delCount := 1

	if i < len(line) && line[i] == ',' {
		delCount, next, ok = readNonNegativeInt(line, i+1)
		if !ok {
			return hunkHeader{}, false
		}

		i = next
	}

	if i+1 >= len(line) || line[i] != ' ' || line[i+1] != '+' {
		return hunkHeader{}, false
	}

	i += 2

	addStart, next, ok := readNonNegativeInt(line, i)
	if !ok {
		return hunkHeader{}, false
	}

	i = next
	addCount := 1

	if i < len(line) && line[i] == ',' {
		addCount, next, ok = readNonNegativeInt(line, i+1)
		if !ok {
			return hunkHeader{}, false
		}

		i = next
	}

	if i+2 >= len(line) || line[i] != ' ' || line[i+1] != '@' || line[i+2] != '@' {
		return hunkHeader{}, false
	}

	var hunkContext string

	ctxStart := i + 3
	if ctxStart < len(line) && line[ctxStart] == ' ' {
		hunkContext = cleanLastNewline(line[ctxStart+1:])
	}

	return hunkHeader{
		deletionStart: delStart,
		deletionCount: delCount,
		additionStart: addStart,
		additionCount: addCount,
		hunkContext:   hunkContext,
	}, true
}

func readNonNegativeInt(s string, start int) (int, int, bool) {
	i := start
	val := 0

	for i < len(s) {
		d := s[i] - '0'
		if d > 9 {
			break
		}

		val = val*10 + int(d)
		i++
	}

	return val, i, i > start
}

func splitDiffSections(patch string) []string {
	if patch == "" {
		return nil
	}

	const (
		prefix        = "diff --git "
		newlinePrefix = "\ndiff --git "
	)

	first := -1
	if strings.HasPrefix(patch, prefix) {
		first = 0
	} else if idx := strings.Index(patch, newlinePrefix); idx >= 0 {
		first = idx + 1
	}

	if first < 0 {
		return []string{patch}
	}

	rel := strings.Index(patch[first+1:], newlinePrefix)
	if rel < 0 {
		return []string{patch[first:]}
	}

	var sections []string
	start := first

	for {
		next := start + 1 + rel + 1
		sections = append(sections, patch[start:next])
		start = next

		rel = strings.Index(patch[start+1:], newlinePrefix)
		if rel < 0 {
			break
		}
	}

	return append(sections, patch[start:])
}

func splitLines(contents string) []string {
	if contents == "" {
		return []string{}
	}

	lines := make([]string, 0, strings.Count(contents, "\n")+1)
	for rest := contents; len(rest) > 0; {
		if nl := strings.IndexByte(rest, '\n'); nl >= 0 {
			lines = append(lines, rest[:nl+1])
			rest = rest[nl+1:]
		} else {
			lines = append(lines, rest)

			break
		}
	}

	return lines
}

func utf16Units(s string) int {
	for i := range len(s) {
		if s[i] >= utf8.RuneSelf {
			count := i
			for _, r := range s[i:] {
				count++
				if r > 0xFFFF {
					count++
				}
			}

			return count
		}
	}

	return len(s)
}

func parsedLineContent(rawLine string) string {
	rest := rawLine[1:]
	if rest == "" {
		return "\n"
	}

	return rest
}

func cleanLastNewline(s string) string {
	if strings.HasSuffix(s, "\r\n") {
		return s[:len(s)-2]
	}

	return strings.TrimSuffix(s, "\n")
}

func hunkSideStartBoundary(start, count int) int {
	if count == 0 {
		return start
	}

	return start - 1
}

func realignChangeBlock(meta *DiffMetadata, content HunkContent, ints *intPool, scratch *alignScratch) ([3]HunkContent, int) {
	var blocks [3]HunkContent

	deletions, additions := *content.Deletions, *content.Additions
	pairCount := min(deletions, additions)
	surplus := max(deletions, additions) - pairCount

	if pairCount == 0 || surplus == 0 || pairCount*(surplus+1) > maxAlignmentComparisons {
		return blocks, 0
	}

	scratch.buf = scratch.buf[:0]
	scratch.spans = scratch.spans[:0]

	for i := range deletions {
		start := len(scratch.buf)
		if idx := content.DeletionLineIndex + i; idx >= 0 && idx < len(meta.DeletionLines) {
			scratch.buf = appendStrippedWhitespace(scratch.buf, meta.DeletionLines[idx])
		}

		scratch.spans = append(scratch.spans, [2]int{start, len(scratch.buf)})
	}

	for i := range additions {
		start := len(scratch.buf)
		if idx := content.AdditionLineIndex + i; idx >= 0 && idx < len(meta.AdditionLines) {
			scratch.buf = appendStrippedWhitespace(scratch.buf, meta.AdditionLines[idx])
		}

		scratch.spans = append(scratch.spans, [2]int{start, len(scratch.buf)})
	}

	delSpans := scratch.spans[:deletions]
	addSpans := scratch.spans[deletions:]
	buf := scratch.buf

	additionsLonger := additions > deletions
	bestOffset := 0
	bestScore := -1.0

	for offset := range surplus + 1 {
		score := 0.0

		for pair := range pairCount {
			var aSpan, bSpan [2]int
			if additionsLonger {
				aSpan, bSpan = delSpans[pair], addSpans[pair+offset]
			} else {
				aSpan, bSpan = delSpans[pair+offset], addSpans[pair]
			}

			score += lineSimilarityBytes(buf[aSpan[0]:aSpan[1]], buf[bSpan[0]:bSpan[1]])
		}

		if offset == 0 {
			bestScore = score + float64(pairCount)*minImprovementPerPair
		} else if score > bestScore {
			bestScore = score
			bestOffset = offset
		}
	}

	if bestOffset == 0 {
		return blocks, 0
	}

	n := 0
	appendBlock := func(del, add, delIdx, addIdx int) {
		if del > 0 || add > 0 {
			blocks[n] = ints.change(del, add, delIdx, addIdx)
			n++
		}
	}

	delIdx, addIdx := content.DeletionLineIndex, content.AdditionLineIndex
	if additionsLonger {
		appendBlock(0, bestOffset, delIdx, addIdx)
		appendBlock(pairCount, pairCount, delIdx, addIdx+bestOffset)
		appendBlock(0, additions-pairCount-bestOffset, delIdx+pairCount, addIdx+bestOffset+pairCount)
	} else {
		appendBlock(bestOffset, 0, delIdx, addIdx)
		appendBlock(pairCount, pairCount, delIdx+bestOffset, addIdx)
		appendBlock(deletions-pairCount-bestOffset, 0, delIdx+bestOffset+pairCount, addIdx+pairCount)
	}

	return blocks, n
}

func appendStrippedWhitespace(dst []byte, s string) []byte {
	for i := 0; i < len(s); {
		b := s[i]
		if b < utf8.RuneSelf {
			if b != ' ' && b != '\t' && b != '\n' && b != '\r' && b != '\v' && b != '\f' {
				dst = append(dst, b)
			}

			i++

			continue
		}

		r, size := utf8.DecodeRuneInString(s[i:])
		if !unicode.IsSpace(r) {
			dst = append(dst, s[i:i+size]...)
		}

		i += size
	}

	return dst
}

func isASCIIBytes(b []byte) bool {
	for _, c := range b {
		if c >= utf8.RuneSelf {
			return false
		}
	}

	return true
}

func appendUTF16Bytes(dst []uint16, b []byte) []uint16 {
	for i := 0; i < len(b); {
		if b[i] < utf8.RuneSelf {
			dst = append(dst, uint16(b[i]))
			i++
			continue
		}
		r, size := utf8.DecodeRune(b[i:])
		if r > 0xFFFF {
			r1, r2 := utf16.EncodeRune(r)
			dst = append(dst, uint16(r1&0xFFFF), uint16(r2&0xFFFF))
		} else if r >= 0 {
			dst = append(dst, uint16(r&0xFFFF))
		}
		i += size
	}
	return dst
}

func sliceSimilarity[T comparable](a, b []T) float64 {
	maxLen, minLen := max(len(a), len(b)), min(len(a), len(b))
	prefix := 0
	for prefix < minLen && a[prefix] == b[prefix] {
		prefix++
	}
	suffix := 0
	for suffix < minLen-prefix && a[len(a)-1-suffix] == b[len(b)-1-suffix] {
		suffix++
	}
	return float64(prefix+suffix) / float64(maxLen)
}

func lineSimilarityBytes(a, b []byte) float64 {
	if string(a) == string(b) {
		return 1
	}
	if len(a) == 0 || len(b) == 0 {
		return 0
	}
	if isASCIIBytes(a) && isASCIIBytes(b) {
		return sliceSimilarity(a, b)
	}
	var stackA, stackB [128]uint16
	return sliceSimilarity(appendUTF16Bytes(stackA[:0], a), appendUTF16Bytes(stackB[:0], b))
}
