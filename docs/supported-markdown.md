# Markdown and editing

Markdown is the canonical document. Opening, searching, selecting, scrolling, folding, changing settings and switching modes do not rewrite it. WYSIWYG edits preserve untouched source blocks and their original wraps, indentation, hard breaks, blank lines and line endings. MarkWriter also preserves source within an edited block when it can map the change precisely. If that mapping is uncertain, it can regenerate the changed block in its current context. Use source mode to control its exact Markdown syntax.

When MarkWriter cannot verify a change within the affected source blocks, it keeps the rendered edit open for review. **Apply edit and formatting changes** accepts a broader Markdown rewrite. **Discard rendered edit** restores the prior view and Undo history. Resolve the review before saving, exporting, closing or moving the document. The open editor holds unresolved edits. Local recovery records the last accepted Markdown.

MarkWriter supports common Markdown and GFM tables, tasks, fenced code, Mermaid and offline [DOT](dot-security.md) and [DBML](dbml-2.7.md) diagrams, plus explicit math fences. Use **Help → User Guide** for editing instructions and feature limits. Diagram and math rendering is bounded; unsupported or oversized input remains readable as source. HTML export is self-contained and contains static diagram output.

When a Mermaid or DOT fence fails to render, Preview, Split, WYSIWYG and HTML export show a diagnostic and the original fence content. Other fences can still render within the applicable limits.
Mermaid source is limited to 50,000 UTF-16 code units per fence in the app and HTML export. Finder uses its separate limit of 8,192 UTF-16 code units per diagram. When a diagram fails to render, Finder marks the original source with a dashed outline so the explanation stays out of copied PDF text. Diagram size and shared budget limits still have a separate notice.

Find and Replace is scoped to the current document. Source mode searches Markdown, including folded content; rendered mode searches editable text and excludes opaque diagram interiors. See [regular-expression search](regex-search.md) for syntax, limits and replacement behavior. The source and rendered editor fonts are independent display settings.

### Offline PlantUML sequence, class and component diagrams

Put one diagram between `@startuml` and `@enduml` in a fenced `plantuml` block. Edit the source in Markdown. WYSIWYG and Preview render supported diagrams locally, and HTML export saves their static SVGs. If a diagram uses unsupported syntax or the renderer cannot validate its output within budget, its source stays readable.

````markdown
```plantuml
@startuml
actor Alice
participant Bob
Alice -> Bob: Request
Bob --> Alice: Response
@enduml
```

```plantuml
@startuml
class User {
 -id: int
}
class Order {
 +id: int
}
User "1" -- "*" Order: owns
@enduml
```

```plantuml
@startuml
component Client
component Gateway
component Store
Client --> Gateway: Requests
Gateway --> Store: Reads
@enduml
```
````

A sequence diagram needs at least one labeled message. Use `->` for a solid arrow and `-->` for a dashed arrow between two different declared actors or participants. Class diagrams accept named classes with optional public (`+`) or private (`-`) typed fields. Use a labeled `--` association between two different classes. Each end can have a quoted multiplicity of up to eight characters drawn from digits and `*`, such as `"1"` or `"*"`. A self-message, a self-association or a range such as `"0..*"` leaves the entire fence as readable source.

A component diagram uses flat `component Name` declarations. Declare both components before linking them with a labeled `-->` dependency. The arrow points from the first name to the second, and the two names must differ. Aliases, interfaces, groups, deployment nodes and C4 libraries leave the fence as readable source.

Names and field types start with an ASCII letter or underscore and can contain letters, digits and underscores, up to 32 characters. Labels start with an ASCII letter or digit and can also contain spaces, periods, commas, parentheses, underscores and hyphens, up to 80 characters. Themes, includes, images, macros, other diagram families and mixed diagram types retain their source.

Each PlantUML fence has an 8 KiB UTF-8 input limit and a 200-line limit. The app and HTML export render at most four PlantUML blocks totaling 16 KiB per document. The app checks the queue, render and SVG validation against a five-second job deadline. Finder shares its four diagram slots with Mermaid, DOT and DBML. Its native enrichment deadline is eight seconds, and its existing whole-file limits apply.

### Highlighting unlabeled code fences

Enable **Detect language in unlabeled code fences** in Settings to color confident guesses in Source, WYSIWYG, Preview and offline HTML export. The setting is enabled by default, including when an older profile has no value. **View → Syntax highlighting** controls all code highlighting. Detection can guess a different language than the one intended. Use a recognized label for a specific language or `text` for plain text. Unknown labels also keep their code plain.

Each pass tries up to eight eligible unlabeled fences in document order, with 2 KiB of UTF-8 code per fence and 8 KiB total. Blank fences use no detection attempt. Cache hits count toward these limits. Weak, close or over-budget guesses stay plain. The shared 64-code-block pass limit applies. Unlabeled fences and indented code retain the legacy four-slot accounting for highlighting indented code and for the ordinary explicit-code budget. Each automatic span covers at least one source code unit, so the fenced byte budget also bounds the total styled spans. The shared highlight cache is capped at 128 entries and 512 Ki UTF-16 key units. Detection runs synchronously within each pass and updates presentation only.

### Explicit Java, Perl, AWK and CMake fences

Use `java`, `perl` (or `pl`), `awk` or `cmake` as the fence label to highlight these languages in both editors, Preview and offline HTML export. Labels are case-insensitive. The standard limit is 4,096 UTF-16 code units per fence and 2,048 per line, with a shared 16,384-unit budget for ordinary fences. Fences that exceed these limits remain readable as plain text.

### Explicit sed and RPM spec fences

Use `sed` or `rpmspec` in Markdown. Labels are case-insensitive. Neither language participates in automatic detection. Both editors, Preview and offline HTML export share the standard limits above, with at most 4,096 styled spans per fence and 64 code blocks considered per pass.

- **sed** colors whole-line `#` comments and one complete substitution per line, such as `2,$ s/example/replacement/g`. Use zero, one or two comma-separated addresses (line numbers, `$` or `/pattern/`). The substitution delimiters are `/`, `#`, `|`, `:`, `@` and `%`. Escape a delimiter with a backslash. Flags may contain digits or `g p I i M m` without spaces. An unescaped `[` in a pattern or address leaves that line plain, including bracket expressions. Incomplete substitutions and other commands stay plain.
- **RPM spec** colors the preamble fields `Name:`, `Version:` and `Release:` and the standalone headings `%description` and `%build` after optional indentation. In the preamble and description it also colors whole-line `#` comments and simple references like `%{name}`. Escaped percent pairs, incomplete references, URL lines and build scripts stay literal. Nested expressions beginning with `%{`, `%[` or `%(` stay plain, including across lines. If an opening delimiter has no match, the remaining text in that fence stays plain. Other percent directives starting with a letter suspend highlighting until a supported heading, except that `%global` and `%define` lines are skipped. The label `spec` stays plain.

These colors are reading aids. MarkWriter does not validate or execute commands, expand macros or fetch URLs from code. [Finder Markdown previews](shell-preview-matrix.md) use the same lexical rules within their own rendering limits. [Standalone RPM spec previews in Finder](shell-preview-matrix.md#rpm-spec-files) also require a recognizable preamble.

### Large explicit SQL fences

Both editors, Preview and HTML export can highlight one explicitly labeled SQL fence up to 131,072 UTF-16 code units. Explicit SQL shares that budget across the document. Each line can contain up to 2,048 UTF-16 code units and each fence can produce up to 24,576 styled spans. The highlighter considers at most 64 code blocks per document pass. If a bound is exceeded, the affected SQL remains readable as literal source with a highlighting notice. Source bytes and edit history stay with the document.

Finder uses a separate bounded renderer. The per-fence and span limits above also apply there, with up to 262,144 UTF-16 units of ordinary highlighted code in aggregate, 16,384 UTF-16 units per line and 65,536 aggregate spans. The whole-file read, WebKit enrichment and deadline limits also apply. SQL import uses a separate [128 KiB UTF-8 file limit](sql-import-preview.md).

### Large explicit TOML fences

Both editors, Preview and self-contained HTML export highlight explicit TOML fences up to 131,072 UTF-16 code units across a document pass. Each fence can have up to 4,096 lines, with up to 2,048 UTF-16 code units per line. Before tokenizing, the highlighter budgets up to 8,192 syntax markers per document pass, including punctuation, numbers and boolean keywords even inside strings and comments. Both live editors apply up to 4,096 styled spans per pass. Preview and HTML export apply up to 12,288. The highlighter considers at most 64 code blocks per pass. Fences that exceed the limits keep their full text and show a highlighting notice. UTF-8 byte sizes vary with the characters used.

Highlighting runs locally. Large TOML fences in Markdown refresh after a short pause. Preview coalesces source edits for large documents and drops pending work when the active tab changes. HTML export renders the captured document revision. Finder uses a separate highlighting budget.
