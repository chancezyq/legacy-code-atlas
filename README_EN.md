# Legacy Code Atlas

English | [简体中文](README.md)

Use `/atlas` in your company's OpenCode desktop client to explore legacy JSP, Struts, Java, iBATIS, and SQL Server projects.

```text
JSP / JavaScript
-> URL
-> Struts / Servlet / Spring XML
-> Action / Service / DAO
-> iBATIS statement
-> SQL Server table
```

Legacy Code Atlas does not connect to a database or invoke a separate model. OpenCode continues to use the model already configured by your company. The analyzer only reads source code downloaded to your computer and creates a local index. Its OpenCode integration follows a Skill-only pattern similar to Understand-Anything: the global Agent Skill runs fixed Node.js CLI commands and has no runtime custom-tool or Bun dependency. Understand-Anything working in the company client demonstrates only partial, similar capabilities; it is not proof that the client is compatible with Atlas.

## Quick start: three steps

### 1. Download and extract

Download this repository as a source archive, extract it, and open the extracted `legacy-code-atlas` directory.

Requirements:

- Windows 10/11 or Windows Server
- The built-in Windows PowerShell 5.1
- Node.js 20 or later; run `node --version` to check
- OpenCode 1.14.49 or later, or a compatible company fork that can load user-level Agent Skills, provide structured `write` and a metadata-only file existence check, and allow the Skill to run its fixed shell commands

A company fork does not need to use the same version number. What matters is whether it can load a user-level Agent Skill, provide the two host file operations above, and run the documented fixed commands. No runtime custom-tool registration is required.

The fixed commands require PowerShell-compatible or POSIX/Git Bash Shell semantics that expand `$HOME` and `$PWD`; a cmd.exe-only host is unsupported. The first full scan must request the maximum supported timeout. If the foreground limit is still insufficient and the host supports background execution, it must start in the background and wait for `analyze` to finish instead of relying on a short default timeout.

> **Namespace note:** The Atlas entry point is now `/atlas`, installed at `%USERPROFILE%\.agents\skills\atlas`. It no longer conflicts with Understand-Anything's `/understand` entry at `%USERPROFILE%\.agents\skills\understand`, so the two Skills can coexist. The latest installer requires a valid v2/v3 ownership manifest to prove the exact path and SHA-256, then automatically migrates the older Atlas `/understand` Skill to `/atlas`. If the exact unowned `/understand` namespace is itself a junction/reparse point, the installer only establishes that it is outside Atlas ownership, preserves and skips it, and does not read, migrate, or delete its target. An existing Atlas runtime or regular legacy Atlas candidate without a valid ownership manifest, a modified owned file, an occupied `/atlas` namespace, or a reparse point in a path Atlas will write, delete, or migrate still blocks installation without overwriting existing files; a clean first install needs no prior manifest.

### 2. Install it into OpenCode

Open Windows PowerShell in the extracted directory and run:

```powershell
node --version
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Administrator privileges are not required. The installer only copies the downloaded files: it does not access the network or run `npm install`. When it reports success, fully exit every OpenCode process and restart OpenCode; closing only the window can leave a Skill or old-tool cache active.

### 3. Analyze first, then ask questions

Open the legacy project directory and start OpenCode there. Your first message must contain only this command:

```text
/atlas
```

The Skill first runs the read-only OpenCode compatibility `doctor`. It runs `analyze` only after `doctor` exits with status `0`, then runs `overview` only after `analyze` succeeds. Each fixed command uses a separate Shell call. Any failure stops the workflow instead of reporting a stale index as refreshed. `doctor` never imports, executes, moves, or deletes an OpenCode tool and does not modify the project.

Do not append a question to `/atlas`. Wait for the analysis to finish, then send a separate normal message without a slash. For example:

```text
Where is the refund approval feature implemented?
```

```text
URL /order/audit.do
```

```text
statement order.updateStatus
```

```text
table dbo.T_ORDER
```

```text
procedure dbo.usp_OrderAudit
```

For a URL, statement ID, table, or procedure, the Skill keeps the exact source identifier and never substitutes a guess after no match. For a natural-language feature question, your company's existing model converts the request into one concise source-language search candidate; for an English codebase, a Chinese question such as `订单审核功能在哪里？` can become `OrderAudit`. If that natural-language candidate has no match, the Skill may try at most two short alternatives.

Before handling an ordinary question, the Skill uses a metadata-only existence check for `.legacy-code-atlas/index.json`; if it is missing, the Skill asks you to run `/atlas` by itself and stops. Once the index exists, it runs the fixed `prepare-query` preflight, OpenCode's structured `write` stores only the selected source-language candidate or exact identifier in `.legacy-code-atlas\query.txt`, and one fixed Node trace command reads it through `--query-file` with `--no-match-ok`. That flag changes only a legitimate no-match exit from status `3` to `0` so bounded natural-language fallback can continue; invalid query, index, file, and runtime failures remain errors. The original message and candidate are never interpolated into a shell command; you do not need to create or edit the file yourself. The answer reports which candidate or candidates were searched.

Static-artifact checks reject a symlinked or junction-backed `.legacy-code-atlas` directory and a standard `index.json` that is a symlink, junction, or hardlink. `prepare-query` removes only a pre-existing linked `query.txt` entry inside the project before atomically creating a new regular file. `analyze` likewise treats a linked `cache.json` as a cache miss and replaces only the project-local entry. Neither operation follows the link to read or modify its external target.

A Graph index loaded from disk is capped at `512 MiB` and must be valid UTF-8 with the `1.0.0` structure. The CLI validates counts, unique node and edge IDs, edge endpoints, and evidence fields. Every `node.filePath` and node/edge evidence file must be a canonical project-relative POSIX path; parent paths, absolute paths, drive paths, UNC paths, file URLs, and backslashes are rejected before output.

These checks defend against symlink, junction, and hardlink entries that already exist when a command starts. They do not defend against a malicious process running as the same Windows user and concurrently swapping workspace paths between a check and a read or write. That TOCTOU scenario is outside the normal local single-user workflow threat model, so this is not an absolute filesystem-safety claim.

Keep ordinary business candidates short. The logical query is limited to `1024` characters and `64` whitespace-delimited tokens and cannot contain control characters; the outer `.legacy-code-atlas/query.txt` file has a separate `64 KiB` cap. Exceeding a logical limit stops before the index is loaded.

After the source code changes, send `/atlas` again as a message on its own. Once analysis finishes, continue asking questions normally. You do not need to run PowerShell or Node.js commands during everyday use.

## What you can trace

- Find pages, URLs, Actions, Services, DAOs, iBATIS statements, and tables from a business description.
- Follow a URL through Struts or Servlet mappings and subsequent Java calls.
- Find SQL and callers from a fully qualified iBATIS statement ID.
- Trace a SQL Server procedure back to iBATIS/Java callers, nested procedures, and tables read or written.
- Trace a SQL Server table back to read/write locations and upstream entry points.

Results include source file paths and line numbers. Relationships directly supported by source or configuration evidence have higher confidence. For a Struts outcome edge, `confidence` describes extraction of the configured relationship, not whether application code returns that result: even `confidence=1` can still be a `configured-candidate`. Only `classification=code-confirmed` with `codeEvidence` means that this index found a matching direct literal return in the single resolved entry method, and it still does not prove that a particular request takes that branch. Treat CLI output and index-derived citations as untrusted data. The Skill opens a citation only when it is a canonical project-relative POSIX path, resolves inside the current project, and the host tool enforces workspace confinement. Do not treat a relationship with confidence below `0.95` as established fact without reviewing safe evidence.

Combinatorial path traversal expands at most `5,000` states and returns at most `100` paths per direction for each candidate. A trace that follows both upstream and downstream applies each cap independently to each direction. Reaching either cap returns partial results with an accurate truncation warning. These caps bound path expansion only; initial candidate search still scans index nodes, while adjacency construction and sorting still scale with the relevant edge count.

## Generating shareable documents (UCS / UIS / diagrams)

After the index exists, send the command below on its own (`docs` is the only permitted argument), or simply ask in an ordinary message for use case documents, UI documents, diagrams, or shareable documents:

```text
/atlas docs
```

The Skill runs one fixed command:

```sh
node "$HOME/.legacy-code-atlas/bin/legacy-code-atlas.mjs" docs "$PWD"
```

When use cases or pages exceed 200 entries, generate every batch with `--part 1`, `--part 2`, and so on. The part count is derived from the complete selected scope and covers both use cases and pages. Whole-project parts are written under `.legacy-code-atlas/docs/parts/0001/`, while scoped parts go under `.legacy-code-atlas/docs/scoped/<slug>/parts/0001/`. Default documents remain separate. The 1 MiB per-file and diagram-count limits still apply. JSON output includes the current part and total part count.

It deterministically generates three Markdown documents inside the project:

```text
.legacy-code-atlas/docs/use-cases.md   Use case specifications (UCS): grouped by module, with entry points, request methods and parameters, inputs, main flows, outcomes (forwards/redirects), SQL statements, table access, a per-module data access matrix, and file:line citations
.legacy-code-atlas/docs/ui-spec.md     UI specifications (UIS): visible text, a form-field table showing only confirmed static defaults, page actions with HTTP methods, and arrival paths for each JSP page
.legacy-code-atlas/docs/diagrams.md    Diagrams: a Mermaid screen-navigation map, module overview flowcharts with legends (dashed edges mark heuristic relationships), and use-case sequence diagrams; GitHub/GitLab render them natively
```

Every item is derived from index facts without model rewriting. Relationships, flows, page actions, and arrivals carry project-relative citations; visible text and field tables are page-level JSP facts and do not repeat a `file:line` citation for every item. A main flow whose minimum confidence is below `0.95` is marked as containing heuristic relationships that need manual review. Struts results are explicitly separated into `code-confirmed` and `configured-candidate` outcomes in the UCS, UIS arrivals, and Mermaid navigation map; candidates use a dashed edge or an explicit label and are never promoted merely because configuration extraction has confidence `1.00`. Each file is capped at 1 MiB. A single run displays at most 200 use cases, 200 pages, 30 flowcharts, and 20 sequence diagrams, with explicit truncation notices. For complete large-project coverage, use `--part <number>` to generate numbered batches under `.legacy-code-atlas/docs/parts/<number>/` or `.legacy-code-atlas/docs/scoped/<slug>/parts/<number>/`. The documents contain source structure, paths, and SQL — treat them as company-sensitive data like the index and share them only through approved channels.

You can also generate documents for a single module or a single feature. Ask in an ordinary message (for example "generate docs for the order module" or "document the order audit feature"); the Skill runs `prepare-query` first, writes the candidate to `.legacy-code-atlas/query.txt` through the structured `write` tool exactly as traces do, and then runs the fixed command:

```sh
node "$HOME/.legacy-code-atlas/bin/legacy-code-atlas.mjs" docs "$PWD" --query-file "$PWD/.legacy-code-atlas/query.txt" --no-match-ok
```

A candidate that exactly matches a module name filters by module; anything else scopes by feature search over the index. Scoped files are written to `.legacy-code-atlas/docs/scoped/<slug>/` and state their scope in the header. The module or feature text never enters the command line; on no match, the same bounded fallback as traces applies — at most two short alternative candidates, all reported.

## Generating an attachment-style technical workflow design

For one detailed, human-style technical design document, ask in ordinary language after the index exists, for example: "Generate a detailed technical workflow design for OrderAudit." This workflow differs from `/atlas docs`: Atlas first extracts a bounded evidence dossier with citations, the company's existing model reads that dossier and only its listed project-local source files, and Atlas validates the result. The Node.js CLI does not invoke a model API and requires no additional model endpoint or credentials.

The Skill uses two fixed commands; the feature candidate still travels only through the protected `.legacy-code-atlas/query.txt` file:

```sh
node "$HOME/.legacy-code-atlas/bin/legacy-code-atlas.mjs" technical-doc prepare "$PWD" --query-file "$PWD/.legacy-code-atlas/query.txt"
node "$HOME/.legacy-code-atlas/bin/legacy-code-atlas.mjs" technical-doc validate "$PWD" --query-file "$PWD/.legacy-code-atlas/query.txt"
```

Artifacts are written under:

```text
.legacy-code-atlas/docs/technical/<slug>/evidence.md
.legacy-code-atlas/docs/technical/<slug>/instructions.md
.legacy-code-atlas/docs/technical/<slug>/Technical_Workflow_Design.md
```

The final document keeps eight required sections: Overview, Workflow Stages, Database Tables, Class Architecture, Data Flow, Business Rules, Error Messages and Lookups, and Evidence Gaps. Every concrete claim needs a project-relative `path:line` citation; cross-file conclusions are marked `Derived`, and incomplete evidence is marked `Needs verification`. Validation rejects missing sections, missing citations, unsafe or nonexistent cited paths, invalid UTF-8, oversized files, and linked final documents, then reports section, citation, and uncertainty-marker coverage. It verifies structure and citation safety; it cannot mechanically prove that the model's semantics are complete.

## Installation locations

The default installation is under the current Windows user profile:

```text
%USERPROFILE%\.legacy-code-atlas\
%USERPROFILE%\.agents\skills\atlas\SKILL.md
```

The Agent Skill path is always `%USERPROFILE%\.agents\skills\atlas\SKILL.md`. It is the only runtime entry point and invokes fixed commands for `%USERPROFILE%\.legacy-code-atlas\bin\legacy-code-atlas.mjs`.

The current source no longer ships `integrations\opencode\tools\legacy_atlas.ts`. The installer does not write `tools\legacy_atlas.ts` or create an OpenCode `tools` directory during a fresh install or manifest-v3 update.

The selected OpenCode configuration directory is still saved as `configDir` in:

```text
%USERPROFILE%\.legacy-code-atlas\.legacy-code-atlas-owner.json
```

In v3, `configDir` is diagnostic metadata used to find legacy conflicts. It does not mean that Atlas owns the directory or any tool inside it. A valid v3 manifest has owner `legacy-code-atlas-install-v3` and exactly one `agent-skill` entry in `ownedFiles`.

The old `commands\understand.md` Markdown command has been removed. The current `/atlas` entry point is a global Agent Skill. When a valid v2/v3 manifest proves that `skills\understand\SKILL.md` belongs to an older Atlas installation by its expected path and SHA-256, the installer includes it in the migration transaction and publishes the new `skills\atlas\SKILL.md`. This never migrates Understand-Anything or another third party's `/understand` Skill. During a v1/v2 upgrade, the installer also transactionally retires only a `legacy_atlas.ts` and old command whose exact paths and SHA-256 values are proven by the old manifest. It writes no replacement tool.

Preflight preserves and skips an unowned exact `/understand` namespace junction/reparse point. Apart from that exception, it rejects reparse points in paths Atlas will write, delete, or migrate, occupied transaction paths, modified or unowned regular legacy Atlas files, and a foreign or occupied `/atlas` namespace; it also stops when an existing runtime or regular migration candidate has no valid ownership manifest. Immediately before replacing the current Atlas Skill or retiring each legacy Skill, tool, or command, the installer performs a final expected-existence check and rechecks the SHA-256 of every file that is present. Matching legacy files first move to transaction-specific backups. Those backups are cleaned up only after the new v3 manifest commits and their existence and hashes still match; rollback likewise restores only hash-verified backups. An already-missing legacy file does not block migration, while any file whose ownership cannot be proven is preserved for origin review.

## Update and uninstall

To update, download and extract the new source, open Windows PowerShell in the new directory, and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Updates reuse the manifest-owned Skill path. The installer refuses to overwrite a modified owned Skill. During v1/v2 migration, a modified owned old tool or command also blocks migration. Automatic migration is unavailable without a valid ownership manifest. Back up the conflicting file and verify its origin before resolving it; see the [detailed OpenCode installation and recovery guide](docs/opencode-en.md).

To uninstall:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall
```

A v3 uninstall handles only the private runtime and the manifest-owned Agent Skill; it never deletes an OpenCode tool. SHA-256-based external-file deletion applies only to the Agent Skill, not to any OpenCode tool. The Skill is deleted only when its hash still matches the manifest, and a modified Skill is preserved. After deleting a matching Skill, the installer removes only the exact `%USERPROFILE%\.agents\skills\atlas` child when it is a normal, non-reparse, empty directory, allowing a normal uninstall followed by reinstall. A nonempty namespace is preserved. The shared `%USERPROFILE%\.agents\skills` directory, company projects, and OpenCode configuration directories are never deleted.

`%USERPROFILE%\.legacy-code-atlas\` is the installer's private runtime directory. Uninstalling always removes that entire directory recursively, including files that were added or modified inside it. Do not store your own files there.

## Local cache and full rebuild

Each `/atlas` run stores fingerprint-validated, per-file parse results in `.legacy-code-atlas\cache.json` inside the analyzed project. A later scan still reads files and calculates SHA-256 fingerprints, but reuses parse results when both the content and parser schema/version are unchanged.

Missing, malformed, or incomplete regular cache data is treated as a cache miss. A symlink, hardlink, or removable non-regular entry is replaced only at the project-local path; an entry such as a directory that cannot be safely replaced stops with an error. A cache write error is reported as a diagnostic and does not discard the graph that was already produced. To force a full rebuild, delete the project's `.legacy-code-atlas` directory and run `/atlas` again.

## Recommendations for large projects

The target scale is fewer than 50,000 files and 2 million source lines. Start with a familiar business module and prepare 5–10 questions with known answers so you can verify the page-to-database chains.

Create `.legacy-code-atlasignore` in the project root to exclude backups, generated output, third-party libraries, and irrelevant test data:

```gitignore
backup/**
generated/**
tmp/**
WebRoot/vendor/**
web/js/lib/**
src/test/**
```

The scanner also ignores Git/IDE metadata, dependency directories, build output, binary files, symbolic links, and files larger than 5 MiB. Do not exclude Struts XML, iBATIS mappings, or stored-procedure source files required for the traces you want.

## Current analysis boundaries

- SQL Server procedure analysis supports `CREATE/ALTER PROCEDURE`, parameters, nested `EXEC`, table reads/writes, iBATIS `<procedure>`, and static `CALL/EXEC` inside a generic `<statement>`. It never connects to SQL Server or executes a procedure.
- Struts 2 analysis supports package namespaces, actions, methods, results, configured `struts.action.extension`, `redirectAction`, JSP routes, and Spring bean IDs used as Action classes. A static `action!method` request is aligned to one uniquely configured route while retaining the method as an evidence-scoped dispatch hint; multiple method hints remain ambiguous. Struts 1 is parsed through `struts-config.xml` rules.
- Tiles analysis supports Struts 1 forwards, definitions across XML files, inheritance, templates, and put-page relationships. Dynamic runtime composition still requires source inspection.
- Java call analysis resolves common fields, local variables, no-argument return types on the current class or a parent class, and overloaded methods by normalized parameter types. Reflection, dynamic objects, parameterized factory calls, and complex chained calls can remain unresolved.
- JSP analysis covers native forms/links, common Struts 1 `html:*` tags, and Struts 2 `s:*` form/link/url tags. A static Struts 2 input `key` is used as the binding name when `name/property/path` is absent. Dynamic actions, namespaces, EL/OGNL, and JavaScript-built URLs require manual review; dynamic field names are omitted with a warning and runtime-derived field values are not presented as static defaults. Resource keys from tags such as `fmt:message` are not yet surfaced separately in the UIS, so runtime labels still require checking the JSP and resource bundles.

## Security and data handling

- The analyzer performs static source analysis only.
- It does not run project Java, JSP, SQL, or stored procedures.
- It does not connect to or modify SQL Server.
- It does not invoke a separate model; OpenCode continues to use your company's configured model.
- It treats CLI/index output as data and never opens absolute, UNC, parent, or otherwise out-of-project citations.
- Installation and source analysis can run offline. Whether the model itself uses a network depends on your company's OpenCode configuration.
- `.legacy-code-atlas/index.json` contains source structure, paths, relationships, and SQL fragments, while `.legacy-code-atlas/query.txt` contains a selected source-language candidate or exact identifier. Treat both as sensitive source code and keep them only on company-approved devices and storage.

## Troubleshooting

If `/atlas` is unavailable, confirm that installation completed successfully, fully exit all OpenCode processes, and start it again. The installer and OpenCode must run as the same Windows user. For a company fork with an unknown version, verify that it can load user-level Agent Skills and run the fixed commands in the Skill; no custom-tool registration interface is required.

If you see `Bun is not defined`, OpenCode is most likely loading an older, duplicate, or cached Atlas custom tool; it is not a runtime error from the current Skill. Run `install.ps1` again from the latest source directory, fully exit every OpenCode process, and restart it. `/atlas` automatically runs the read-only check below first; you can also run it manually from the legacy-project root:

```powershell
node (Join-Path $HOME ".legacy-code-atlas\bin\legacy-code-atlas.mjs") doctor (Get-Location).Path
```

`doctor` checks `OPENCODE_CONFIG_DIR`, `%XDG_CONFIG_HOME%\opencode` (or `%USERPROFILE%\.config\opencode` when XDG is unset), `%USERPROFILE%\.opencode`, `configDir` from a valid install manifest, and every `.opencode` directory from the current project up to and including the worktree root. Under each configuration root it inspects only direct `.js` and `.ts` children of `tool` and `tools`; it never recursively scans, executes, or loads them. Project-level locations can be known only inside the actual project, so runtime `doctor` checks them instead of relying on the installer alone.

When it finds a conflict or cannot complete the compatibility check, `doctor` exits with status `4`, stops `/atlas`, and reports the exact path, classification, and available SHA-256. Record and back up that individual file, then verify its path, hash, and origin. Move or disable only the reported file, and only after confirming that it is an old Atlas artifact and the backup is restorable. Never delete an entire OpenCode configuration, `tool`, or `tools` directory. See the [detailed OpenCode installation and recovery guide](docs/opencode-en.md).

Use these read-only commands to verify the individual file reported by doctor. Enter the full reported path, not a directory:

```powershell
$ReportedFile = Read-Host "Individual file path reported by doctor"
Get-FileHash -LiteralPath $ReportedFile -Algorithm SHA256
Select-String -LiteralPath $ReportedFile -Pattern "Bun|legacy_atlas_"
```

A clean `doctor` result covers only these known locations. A proprietary company custom-tool loader may use additional paths or a process cache. Final acceptance still requires reinstalling from the latest source on the company computer, terminating every OpenCode process, restarting it, and running `/atlas`. If it still fails, preserve the doctor report and complete error text, then verify the actual Skill and tool loader paths.

An older worker treated legitimate JSP field names such as `duration`, `worker`, and `node` as worker metadata. It could also misclassify the iBATIS source identifier `/home/job` quoted in a parser warning as a machine path, eventually surfacing only `worker failed`. The current version preserves those values as source data while retaining strict worker-protocol and runtime-diagnostic validation; the same fix also preserves `<url-pattern>/home/*</url-pattern>` and the Java string `C:\\company\\app`. If the error remains after updating, verify that the runtime and Skill came from the same latest installation, then preserve the complete error and triggering file type for diagnosis.

If the first scan is too slow, improve `.legacy-code-atlasignore` or start with a smaller business module. If a query returns no result, run `/atlas` again by itself and then ask a new question using a URL, Java class name, fully qualified statement ID, procedure name, or table name.

For manifest-v3 checks, legacy-tool migration, update conflicts, transaction recovery, and the real-Windows release gate, see [OpenCode installation and recovery](docs/opencode-en.md).

## Verified public sample

The analyzer was validated offline against [VHAINNOVATIONS/TheDailyPlan](https://github.com/VHAINNOVATIONS/TheDailyPlan) at commit `e3571c8c3b1ee99e38f056f00d2189e9533f9cba`. It contains Struts 2, JSP, Java, iBATIS 2, and SQL Server procedure source.

The verified graph includes these paths:

```text
/admin/definitions.html
-> DefinitionAction.list
-> definitionList.jsp
```

```text
DocumentEventDaoiBatis.generateReportId
-> EventSQL.genReportId
-> dbo.get_next_sequence
-> dbo.sequence
```

`EventManagerImpl.generateReportId` and `ReportManagerImpl.generateReportId` are upstream callers connected through their interface relationships. The repository inventory contains 758 Java/JSP/XML/SQL files and 84,169 newline records; the default scanner excludes four generated `build/target` files and 69 lines, so the cold scan actually indexed 754 files and 84,100 lines. It produced 6,650 nodes and 7,678 edges in about 1.06 seconds with Node.js v25.9.0 on the development Mac. Document generation took about 0.32 seconds and produced 31 use cases, 37 pages, and 4 modules without whole-document truncation. The DMI form `uploadFile!upload` is represented by `/uploadFile.html -> FileUploadAction.upload`, without a duplicate route or UCS. This is a reproducible public validation sample, not a claim that every 50,000-file project has the same runtime. See the [full validation record](docs/validation-thedailyplan.md).

## Development verification

Run the general test suite from the repository directory:

```powershell
npm test
```

Runs outside Windows skip the real installer scenarios and do **not** mean the Windows installer release gate has passed. The current installer suite contains 91 tests. A release must be tested on real Windows with the built-in Windows PowerShell 5.1, where `npm run test:installer:windows` must report `91 pass` and `0 skip`.

The cold-cache benchmark compares the current implementation with the frozen `0.1.0` baseline and requires at least a `3.00x` median speedup:

```powershell
$env:ATLAS_BENCH_FILES = 500
$env:ATLAS_BENCH_SAMPLES = 3
npm run benchmark
```

The previous development run on Node.js v25.9.0 measured a baseline median of 15,363.46 ms and a candidate median of 1,000.13 ms across 500 generated fixture groups and 3 samples, a `15.36x` speedup. The current working tree measured 15,569.92 ms versus 939.54 ms, a `16.57x` speedup. Real company projects should still be measured separately.
