#!/usr/bin/env node

import { lstat, mkdir, open, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";

import { analyzeProjectDetailed } from "../src/analyzer.mjs";
import { writeFileAtomic } from "../src/atomic-write.mjs";
import { cacheEntriesFromResults, loadFileCache, saveFileCache } from "../src/cache.mjs";
import { serializeGraph } from "../src/graph.mjs";
import {
  MAX_GRAPH_INDEX_BYTES,
  parseAndValidateGraphIndex,
  validateGraphIndex,
} from "../src/index-validation.mjs";
import { searchGraph, traceFeature, traceProcedure, traceStatement, traceTable, traceUrl } from "../src/query.mjs";
import { buildDocumentModel, scopeSlug } from "../src/doc-model.mjs";
import { renderDiagrams, renderUiSpec, renderUseCases } from "../src/doc-render.mjs";
import { renderInlineText, renderTraceMarkdown } from "../src/render.mjs";
import {
  buildTechnicalEvidence,
  readTechnicalEvidenceManifest,
  renderTechnicalEvidence,
  renderTechnicalEvidenceManifest,
  renderTechnicalInstructions,
  validateTechnicalDocument,
} from "../src/technical-doc.mjs";
import { inspectOpenCodeCompatibility, renderOpenCodeDoctor } from "../src/opencode-doctor.mjs";
import { containsUnsafeTextControl, replaceUnsafeTextControls } from "../src/text-safety.mjs";

const HELP = `Legacy Code Atlas

Usage:
  legacy-code-atlas doctor <project> [--json]
  legacy-code-atlas analyze <project> [--output <index.json>] [--main-thread] [--json]
  legacy-code-atlas docs <project> [--json]
  legacy-code-atlas docs <project> [--part <number>] [--json]
  legacy-code-atlas docs <project> --query-file <path> [--no-match-ok] [--part <number>] [--json]
  legacy-code-atlas prepare-query <project>
  legacy-code-atlas technical-doc prepare <project> --query-file <path> [--no-match-ok] [--json]
  legacy-code-atlas technical-doc validate <project> --query-file <path> [--json]
  legacy-code-atlas overview <project-or-index> [--json]
  legacy-code-atlas search <project-or-index> <term> [--json]
  legacy-code-atlas trace-feature <project-or-index> <term> [--json]
  legacy-code-atlas trace-feature <project-or-standard-index> --query-file <path> [--no-match-ok] [--json]
  legacy-code-atlas trace-url <project-or-index> <url> [--json]
  legacy-code-atlas trace-url <project-or-standard-index> --query-file <path> [--no-match-ok] [--json]
  legacy-code-atlas trace-statement <project-or-index> <statement-id> [--json]
  legacy-code-atlas trace-statement <project-or-standard-index> --query-file <path> [--no-match-ok] [--json]
  legacy-code-atlas trace-procedure <project-or-index> <procedure> [--json]
  legacy-code-atlas trace-procedure <project-or-standard-index> --query-file <path> [--no-match-ok] [--json]
  legacy-code-atlas trace-table <project-or-index> <table> [--json]
  legacy-code-atlas trace-table <project-or-standard-index> --query-file <path> [--no-match-ok] [--json]

Query limits:
  At most 1024 characters and 64 tokens; query files must also be at most 64 KiB.
`;

const MAX_QUERY_FILE_BYTES = 64 * 1024;
const MAX_QUERY_CHARACTERS = 1024;
const MAX_QUERY_TOKENS = 64;
const MAX_DIAGNOSTIC_CHARACTERS = 4096;
const ATLAS_DIRECTORY_NAME = ".legacy-code-atlas";

const TRACE_HANDLERS = {
  "trace-feature": traceFeature,
  "trace-url": traceUrl,
  "trace-statement": traceStatement,
  "trace-procedure": traceProcedure,
  "trace-table": traceTable,
};

function parseArguments(argv) {
  const positional = [];
  let json = false;
  let output = "";
  let queryFile = null;
  let noMatchOk = false;
  let mainThread = false;
  let part = null;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--json") json = true;
    else if (argv[index] === "--output") {
      output = argv[index + 1] ?? "";
      if (!output || output.startsWith("--")) throw new Error("--output 缺少输出路径");
      index += 1;
    } else if (argv[index] === "--query-file") {
      if (queryFile !== null) throw new Error("--query-file 不能重复使用");
      queryFile = argv[index + 1] ?? "";
      if (!queryFile || queryFile.startsWith("--")) throw new Error("--query-file 缺少文件路径");
      index += 1;
    } else if (argv[index] === "--no-match-ok") {
      if (noMatchOk) throw new Error("--no-match-ok 不能重复使用");
      noMatchOk = true;
    } else if (argv[index] === "--main-thread") {
      if (mainThread) throw new Error("--main-thread 不能重复使用");
      mainThread = true;
    } else if (argv[index] === "--part") {
      if (part !== null) throw new Error("--part 不能重复使用");
      const value = argv[index + 1] ?? "";
      if (!/^\d+$/u.test(value)) throw new Error("--part 需要正整数");
      part = Number(value);
      if (!Number.isSafeInteger(part) || part < 1) throw new Error("--part 需要正整数");
      index += 1;
    } else if (argv[index].startsWith("--") && argv[index] !== "--help") {
      throw new Error("未知选项：" + argv[index]);
    } else positional.push(argv[index]);
  }
  return { positional, json, output, queryFile, noMatchOk, mainThread, part };
}

async function writeIndex(graph, outputPath, { pretty = false } = {}) {
  validateGraphIndex(graph);
  if (graph.summary.nodes === 0) {
    throw new Error("未生成任何可分析节点，请确认项目目录包含受支持的源码文件且当前用户可以读取");
  }
  // The index file itself is written compactly: it is a machine file and
  // the loader parses any valid JSON, so pretty-printing only buys
  // whitespace (and a larger file to write on every run). serializeGraph
  // itself stays pretty-printed on purpose: the benchmark and equivalence
  // checks deliberately compare its output byte-for-byte against the frozen
  // baseline, so changing it would silently weaken that determinism gate.
  // The pretty form is computed only when a caller actually needs it
  // (--json stdout); in text mode it used to be built and discarded on
  // every run, which for a large graph means a second full serialization
  // of tens of megabytes for nothing.
  const compact = `${JSON.stringify(graph)}\n`;
  const compactBytes = Buffer.byteLength(compact);
  if (compactBytes > MAX_GRAPH_INDEX_BYTES) {
    throw new Error("项目索引不能超过 512 MiB");
  }
  await writeFileAtomic(outputPath, Buffer.from(compact));
  return pretty ? serializeGraph(graph) : compact;
}

function safeDiagnosticMessage(error) {
  let message;
  try {
    message = replaceUnsafeTextControls(error?.message ?? error);
  } catch {
    message = "未知错误";
  }
  if (message.length <= MAX_DIAGNOSTIC_CHARACTERS) return message;
  return `${message.slice(0, MAX_DIAGNOSTIC_CHARACTERS - 3)}...`;
}

async function readGraphIndex(indexPath) {
  const handle = await open(indexPath, "r");
  let bytes;
  try {
    const metadata = await handle.stat();
    if (!metadata.isFile()) throw new Error("项目索引必须是普通文件");
    if (metadata.size > MAX_GRAPH_INDEX_BYTES) throw new Error("项目索引不能超过 512 MiB");

    const buffer = Buffer.allocUnsafe(metadata.size);
    let bytesRead = 0;
    while (bytesRead < buffer.length) {
      const result = await handle.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead);
      if (result.bytesRead === 0) break;
      bytesRead += result.bytesRead;
    }
    const overflow = Buffer.allocUnsafe(1);
    const extra = await handle.read(overflow, 0, 1, bytesRead);
    if (extra.bytesRead > 0) throw new Error("项目索引在读取期间发生变化，请重试");
    bytes = buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }

  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("项目索引必须是有效的 UTF-8");
  }
  const graph = parseAndValidateGraphIndex(text);
  if (graph.summary.nodes === 0) {
    throw new Error("未生成任何可分析节点，请确认项目目录包含受支持的源码文件且当前用户可以读取");
  }
  return graph;
}

async function loadProjectCache(cachePath) {
  let entry;
  try {
    entry = await lstat(cachePath);
  } catch (error) {
    if (error?.code === "ENOENT") return new Map();
    throw error;
  }
  if (entry.isSymbolicLink() || !entry.isFile() || hasMultipleLinks(entry)) {
    await rm(cachePath, { force: true });
    return new Map();
  }
  return loadFileCache(cachePath);
}

async function loadGraph(input) {
  const absolute = path.resolve(input);
  const metadata = await stat(absolute);
  if (metadata.isFile()) {
    if (isStandardIndexPath(absolute)) {
      const projectRoot = path.dirname(path.dirname(absolute));
      const indexPath = await inspectStandardIndex(projectRoot);
      return readGraphIndex(indexPath);
    }
    return readGraphIndex(absolute);
  }
  const existingIndexPath = await inspectStandardIndex(absolute, { allowMissing: true });
  if (existingIndexPath) return readGraphIndex(existingIndexPath);
  const indexPath = path.join(absolute, ATLAS_DIRECTORY_NAME, "index.json");
  const cachePath = path.join(absolute, ATLAS_DIRECTORY_NAME, "cache.json");
  const cached = await loadProjectCache(cachePath);
  const detailed = await analyzeProjectDetailed(absolute, {
    cached,
    cacheWriter: (results, { signal }) => saveFileCache(
      cachePath,
      cacheEntriesFromResults(results),
      { signal },
    ),
  });
  const graph = detailed.graph;
  await writeIndex(graph, indexPath);
  return graph;
}

function isSameOrDescendant(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === ""
    || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function samePathName(left, right) {
  return process.platform === "win32"
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

function hasMultipleLinks(entry) {
  return Number(entry.nlink) > 1;
}

function isStandardIndexPath(filePath) {
  return samePathName(path.basename(filePath), "index.json")
    && samePathName(path.basename(path.dirname(filePath)), ATLAS_DIRECTORY_NAME);
}

function validateLogicalQuery(query, rawQuery = query) {
  if (rawQuery.includes("\0")) throw new Error("问题内容不能包含 NUL");
  if (containsUnsafeTextControl(rawQuery)) throw new Error("问题内容不能包含控制字符");
  if (Array.from(query).length > MAX_QUERY_CHARACTERS) {
    throw new Error(`问题内容不能超过 ${MAX_QUERY_CHARACTERS} 个字符`);
  }
  if (query.split(/\s+/u).filter(Boolean).length > MAX_QUERY_TOKENS) {
    throw new Error(`问题内容不能超过 ${MAX_QUERY_TOKENS} 个词`);
  }
}

async function inspectAtlasDirectory(projectRoot, { allowMissing = false } = {}) {
  const absoluteProjectRoot = path.resolve(projectRoot);
  const canonicalProjectRoot = await realpath(absoluteProjectRoot);
  const atlasDirectory = path.join(absoluteProjectRoot, ATLAS_DIRECTORY_NAME);
  let entry;
  try {
    entry = await lstat(atlasDirectory);
  } catch (error) {
    if (allowMissing && error?.code === "ENOENT") {
      return { atlasDirectory, canonicalProjectRoot, canonicalAtlasDirectory: null };
    }
    if (error?.code === "ENOENT") {
      throw new Error("项目缺少 .legacy-code-atlas 目录，请先运行 /atlas");
    }
    throw error;
  }
  if (!entry.isDirectory() || entry.isSymbolicLink()) {
    throw new Error("项目的 .legacy-code-atlas 必须是真实目录，不能是符号链接或 junction");
  }

  const canonicalAtlasDirectory = await realpath(atlasDirectory);
  const expectedAtlasDirectory = path.join(canonicalProjectRoot, ATLAS_DIRECTORY_NAME);
  if (!samePathName(canonicalAtlasDirectory, expectedAtlasDirectory)) {
    throw new Error("项目的 .legacy-code-atlas 必须是真实目录，不能是符号链接或 junction");
  }
  return { atlasDirectory, canonicalProjectRoot, canonicalAtlasDirectory };
}

async function inspectStandardIndex(projectRoot, { allowMissing = false } = {}) {
  const { atlasDirectory } = await inspectAtlasDirectory(projectRoot, { allowMissing });
  const indexPath = path.join(atlasDirectory, "index.json");
  let entry;
  try {
    entry = await lstat(indexPath);
  } catch (error) {
    if (allowMissing && error?.code === "ENOENT") return null;
    if (error?.code === "ENOENT") throw new Error("项目索引不存在，请先运行 /atlas");
    throw error;
  }
  if (!entry.isFile() || entry.isSymbolicLink()) {
    throw new Error("项目索引必须是 .legacy-code-atlas/index.json 普通文件，不能是符号链接或 junction");
  }
  if (hasMultipleLinks(entry)) throw new Error("项目索引必须只有一个链接，不能使用硬链接");
  return indexPath;
}

async function ensureRealAtlasSubdirectories(atlasDirectory, segments, { create = true } = {}) {
  let current = atlasDirectory;
  let canonicalParent = await realpath(atlasDirectory);
  for (const segment of segments) {
    current = path.join(current, segment);
    if (create) {
      try {
        await mkdir(current);
      } catch (error) {
        if (error?.code !== "EEXIST") throw error;
      }
    }
    const entry = await lstat(current);
    if (!entry.isDirectory() || entry.isSymbolicLink()) {
      throw new Error(`文档输出目录 ${segment} 必须是真实目录，不能是符号链接或 junction`);
    }
    const canonicalCurrent = await realpath(current);
    if (!samePathName(canonicalCurrent, path.join(canonicalParent, segment))) {
      throw new Error(`文档输出目录 ${segment} 必须是真实目录，不能是符号链接或 junction`);
    }
    canonicalParent = canonicalCurrent;
  }
  return current;
}

async function prepareQueryFile(projectRoot) {
  const absoluteProjectRoot = path.resolve(projectRoot);
  const projectMetadata = await stat(absoluteProjectRoot);
  if (!projectMetadata.isDirectory()) throw new Error("prepare-query 需要项目目录");

  const indexPath = await inspectStandardIndex(absoluteProjectRoot);
  const atlasDirectory = path.dirname(indexPath);

  const queryPath = path.join(atlasDirectory, "query.txt");
  try {
    const queryEntry = await lstat(queryPath);
    if (queryEntry.isSymbolicLink() || !queryEntry.isFile() || hasMultipleLinks(queryEntry)) {
      await rm(queryPath, { force: true });
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await writeFileAtomic(queryPath, "", { mode: 0o600 });
  return queryPath;
}

async function prepareTechnicalDocumentFile(documentPath) {
  try {
    const entry = await lstat(documentPath);
    if (!entry.isSymbolicLink() && !entry.isFile()) {
      throw new Error("技术文档最终输出必须是可替换的普通文件，不能是目录或特殊文件");
    }
    if (entry.isSymbolicLink() || hasMultipleLinks(entry)) {
      await rm(documentPath, { force: true });
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await writeFileAtomic(documentPath, "", { mode: 0o600 });
}

async function projectRootForQuery(input) {
  const absoluteInput = path.resolve(input);
  const inputMetadata = await stat(absoluteInput);
  if (inputMetadata.isDirectory()) return absoluteInput;
  const inputEntry = await lstat(absoluteInput);
  const atlasDirectory = path.dirname(absoluteInput);
  if (inputMetadata.isFile()
    && !inputEntry.isSymbolicLink()
    && !hasMultipleLinks(inputEntry)
    && samePathName(path.basename(absoluteInput), "index.json")
    && samePathName(path.basename(atlasDirectory), ".legacy-code-atlas")) {
    const projectRoot = path.dirname(atlasDirectory);
    await inspectStandardIndex(projectRoot);
    return projectRoot;
  }
  throw new Error("使用 --query-file 时，索引路径必须是 <project>/.legacy-code-atlas/index.json");
}

async function readQueryFile(queryFile, projectRoot) {
  const indexPath = await inspectStandardIndex(projectRoot);
  const atlasDirectory = path.dirname(indexPath);
  const canonicalAtlasDirectory = await realpath(atlasDirectory);

  const absoluteQueryFile = path.resolve(projectRoot, queryFile);
  const queryEntry = await lstat(absoluteQueryFile);
  if (!queryEntry.isFile() || queryEntry.isSymbolicLink()) {
    throw new Error("问题文件必须是普通文件，不能是符号链接或 junction");
  }
  if (hasMultipleLinks(queryEntry)) throw new Error("问题文件必须只有一个链接，不能使用硬链接");
  const canonicalQueryFile = await realpath(absoluteQueryFile);
  if (!isSameOrDescendant(canonicalAtlasDirectory, canonicalQueryFile)) {
    throw new Error("问题文件必须位于项目的 .legacy-code-atlas 目录内");
  }

  const pathMetadata = await stat(canonicalQueryFile);
  if (!pathMetadata.isFile()) throw new Error("问题文件必须是普通文件");

  const handle = await open(canonicalQueryFile, "r");
  let queryBytes;
  try {
    const metadata = await handle.stat();
    if (!metadata.isFile()) throw new Error("问题文件必须是普通文件");
    if (metadata.size > MAX_QUERY_FILE_BYTES) throw new Error("问题文件不能超过 64 KiB");

    const buffer = Buffer.alloc(MAX_QUERY_FILE_BYTES + 1);
    let bytesRead = 0;
    while (bytesRead < buffer.length) {
      const result = await handle.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead);
      if (result.bytesRead === 0) break;
      bytesRead += result.bytesRead;
    }
    if (bytesRead > MAX_QUERY_FILE_BYTES) throw new Error("问题文件不能超过 64 KiB");
    queryBytes = buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }

  let query;
  try {
    query = new TextDecoder("utf-8", { fatal: true }).decode(queryBytes);
  } catch {
    throw new Error("问题文件必须是有效的 UTF-8");
  }
  if (query.includes("\0")) throw new Error("问题文件不能包含 NUL");
  const logicalQuery = query.trim();
  if (!logicalQuery) throw new Error("问题文件不能为空");
  if (containsUnsafeTextControl(query)) throw new Error("问题内容不能包含控制字符");
  return logicalQuery;
}

function renderOverview(graph) {
  const lines = [
    "# 项目概览",
    "",
    `- 根目录：${renderInlineText(graph.project.root)}`,
    `- 节点：${graph.summary.nodes}`,
    `- 关系：${graph.summary.edges}`,
    "",
    "## 节点类型",
    "",
    ...Object.entries(graph.summary.nodeTypes).map(([type, count]) => `- ${renderInlineText(type)}: ${count}`),
    "",
    "## 关系类型",
    "",
    ...Object.entries(graph.summary.edgeTypes).map(([type, count]) => `- ${renderInlineText(type)}: ${count}`),
  ];
  return `${lines.join("\n")}\n`;
}

function renderSearch(results, query) {
  const lines = [`# 搜索：${renderInlineText(query)}`, ""];
  if (results.length === 0) lines.push("未找到匹配节点。");
  else for (const result of results) {
    const evidence = result.evidence?.[0];
    lines.push(`- ${renderInlineText(result.id)}（score ${result.score}）${evidence ? `；${renderInlineText(evidence.file)}:${evidence.line}` : ""}`);
  }
  return `${lines.join("\n")}\n`;
}

async function main() {
  const { positional, json, output, queryFile, noMatchOk, mainThread, part } = parseArguments(process.argv.slice(2));
  let [command, input, ...queryParts] = positional;
  if (!command || command === "help" || command === "--help" || command === "-h") {
    process.stdout.write(HELP);
    return;
  }
  if (command === "technical-doc") {
    const action = input;
    if (!new Set(["prepare", "validate"]).has(action)) {
      throw new Error("technical-doc 需要 prepare 或 validate 子命令");
    }
    [input, ...queryParts] = queryParts;
    command = `technical-doc-${action}`;
  }
  if (!input) throw new Error(`命令 ${command} 缺少项目或索引路径`);
  if (output && command !== "analyze") {
    throw new Error(`命令 ${command} 不支持 --output`);
  }

  const rawPositionalQuery = queryParts.join(" ");
  const positionalQuery = rawPositionalQuery.trim();
  if (queryFile !== null && queryParts.length > 0) {
    throw new Error("不能同时使用查询参数和 --query-file");
  }
  if (queryFile !== null
    && !TRACE_HANDLERS[command]
    && command !== "docs"
    && !new Set(["technical-doc-prepare", "technical-doc-validate"]).has(command)) {
    throw new Error(`命令 ${command} 不支持 --query-file`);
  }
  if (noMatchOk
    && !TRACE_HANDLERS[command]
    && command !== "docs"
    && command !== "technical-doc-prepare") {
    throw new Error(`命令 ${command} 不支持 --no-match-ok`);
  }
  if (noMatchOk && queryFile === null) {
    throw new Error("--no-match-ok 只能与 --query-file 一起使用");
  }
  if (mainThread && command !== "analyze") {
    throw new Error(`命令 ${command} 不支持 --main-thread`);
  }
  if (part !== null && command !== "docs") {
    throw new Error(`命令 ${command} 不支持 --part`);
  }

  if (command === "doctor") {
    if (queryParts.length > 0 || output || queryFile !== null || noMatchOk) {
      throw new Error("doctor 不接受额外参数");
    }
    const report = await inspectOpenCodeCompatibility(input);
    process.stdout.write(json
      ? `${JSON.stringify(report, null, 2)}\n`
      : renderOpenCodeDoctor(report));
    if (!report.ok) process.exitCode = 4;
    return;
  }

  if (command === "prepare-query") {
    if (queryParts.length > 0 || json || output) throw new Error("prepare-query 不接受额外参数");
    const queryPath = await prepareQueryFile(input);
    process.stdout.write(`问题文件已安全准备：${queryPath}\n`);
    return;
  }

  if (command === "technical-doc-prepare") {
    if (queryParts.length > 0 || output || queryFile === null) {
      throw new Error("technical-doc prepare 只接受项目路径和 --query-file");
    }
    const project = path.resolve(input);
    const projectMetadata = await stat(project);
    if (!projectMetadata.isDirectory()) throw new Error("technical-doc prepare 需要项目目录");
    const scopeQuery = await readQueryFile(queryFile, project);
    validateLogicalQuery(scopeQuery);
    const graph = await loadGraph(project);
    const evidence = buildTechnicalEvidence(graph, scopeQuery);
    if (!evidence.matched && !noMatchOk) {
      process.stdout.write(json
        ? `${JSON.stringify({ scope: { query: scopeQuery, matched: false }, files: [] }, null, 2)}\n`
        : `未找到技术文档范围：${renderInlineText(scopeQuery)}\n`);
      process.exitCode = 3;
      return;
    }
    const indexPath = await inspectStandardIndex(project);
    const docsDirectory = await ensureRealAtlasSubdirectories(
      path.dirname(indexPath),
      ["docs", "technical", scopeSlug(scopeQuery)],
    );
    const renderedEvidence = renderTechnicalEvidence(evidence);
    const documents = [
      ["evidence.md", renderedEvidence],
      ["instructions.md", renderTechnicalInstructions(evidence)],
    ];
    await writeFileAtomic(
      path.join(docsDirectory, ".evidence-manifest.json"),
      renderTechnicalEvidenceManifest(evidence, renderedEvidence),
      { mode: 0o600 },
    );
    await prepareTechnicalDocumentFile(path.join(docsDirectory, "Technical_Workflow_Design.md"));
    const files = [];
    for (const [fileName, contents] of documents) {
      const target = path.join(docsDirectory, fileName);
      await writeFileAtomic(target, contents);
      files.push(path.relative(project, target).replaceAll("\\", "/"));
    }
    const result = { files, scope: { query: scopeQuery, matched: evidence.matched }, truncated: evidence.truncated };
    process.stdout.write(json
      ? `${JSON.stringify(result, null, 2)}\n`
      : [`技术文档证据准备完成：${scopeQuery}`, ...files.map((file) => `- ${file}`), ""].join("\n"));
    return;
  }

  if (command === "technical-doc-validate") {
    if (queryParts.length > 0 || output || queryFile === null || noMatchOk) {
      throw new Error("technical-doc validate 只接受项目路径和 --query-file");
    }
    const project = path.resolve(input);
    const projectMetadata = await stat(project);
    if (!projectMetadata.isDirectory()) throw new Error("technical-doc validate 需要项目目录");
    const scopeQuery = await readQueryFile(queryFile, project);
    validateLogicalQuery(scopeQuery);
    const indexPath = await inspectStandardIndex(project);
    const docsDirectory = await ensureRealAtlasSubdirectories(
      path.dirname(indexPath),
      ["docs", "technical", scopeSlug(scopeQuery)],
      { create: false },
    );
    const documentPath = path.join(docsDirectory, "Technical_Workflow_Design.md");
    const allowedFiles = await readTechnicalEvidenceManifest(
      project,
      path.join(docsDirectory, ".evidence-manifest.json"),
      path.join(docsDirectory, "evidence.md"),
      scopeQuery,
    );
    const report = await validateTechnicalDocument(project, documentPath, {
      allowedFiles,
    });
    process.stdout.write(json
      ? `${JSON.stringify(report, null, 2)}\n`
      : [
        report.ok ? "技术文档校验通过" : "技术文档校验失败",
        `章节：${report.sections.present}/${report.sections.required}`,
        `引用：${report.citations.total} 处，${report.citations.files} 个文件`,
        `Derived：${report.markers.derived}；Needs verification：${report.markers.needsVerification}`,
        ...report.errors.map((error) => `- ${error}`),
        "",
      ].join("\n"));
    if (!report.ok) process.exitCode = 4;
    return;
  }

  if (command === "analyze") {
    const project = path.resolve(input);
    await inspectStandardIndex(project, { allowMissing: true });
    const outputPath = path.resolve(output || path.join(project, ATLAS_DIRECTORY_NAME, "index.json"));
    const cachePath = path.join(project, ATLAS_DIRECTORY_NAME, "cache.json");
    const cached = await loadProjectCache(cachePath);
    const detailed = await analyzeProjectDetailed(project, {
      ...(mainThread ? { mainThread: true } : {}),
      cached,
      cacheWriter: (results, { signal }) => saveFileCache(
        cachePath,
        cacheEntriesFromResults(results),
        { signal },
      ),
    });
    const graph = detailed.graph;
    const serialized = await writeIndex(graph, outputPath, { pretty: json });
    if (json) process.stdout.write(serialized);
    else {
      const { timings, stats } = detailed;
      const statuses = Object.entries(stats.statuses)
        .sort(([left], [right]) => left.localeCompare(right, "en"))
        .map(([status, count]) => `${status} ${count}`)
        .join("，");
      // Graph warnings are the top-level signal for unresolved targets and
      // skipped files; previously they were only visible inside index.json.
      const warnings = graph.warnings ?? [];
      const unresolved = warnings.filter((warning) => String(warning).startsWith("unresolved")).length;
      process.stdout.write([
        `分析完成：${graph.summary.nodes} 个节点，${graph.summary.edges} 条关系`,
        `文件：扫描 ${stats.scanned} 个，跳过 ${stats.skipped} 个，缓存复用 ${stats.reused} 个；状态：${statuses}`,
        `用时：${timings.totalMs.toFixed(1)}ms（扫描 ${timings.scanMs.toFixed(1)}ms / 分批 ${timings.batchMs.toFixed(1)}ms / 处理 ${timings.processMs.toFixed(1)}ms / 物化 ${timings.materializeMs.toFixed(1)}ms）`,
        detailed.diagnostics.length ? `诊断：${detailed.diagnostics.length} 条` : "诊断：0 条",
        `警告：${warnings.length} 条，其中未解析 ${unresolved} 条`,
        `索引：${outputPath}`,
        "",
      ].join("\n"));
    }
    return;
  }

  if (command === "docs") {
    if (queryParts.length > 0 || output) throw new Error("docs 不接受额外参数");
    const project = path.resolve(input);
    const projectMetadata = await stat(project);
    if (!projectMetadata.isDirectory()) throw new Error("docs 需要项目目录");
    let scopeQuery;
    if (queryFile !== null) {
      scopeQuery = await readQueryFile(queryFile, project);
      validateLogicalQuery(scopeQuery);
    }
    const graph = await loadGraph(project);
    const modelOptions = { ...(scopeQuery === undefined ? {} : { scopeQuery }) };
    if (part !== null) modelOptions.part = part;
    const model = buildDocumentModel(graph, modelOptions);
    const indexPath = await inspectStandardIndex(project);
    const docsSegments = scopeQuery === undefined ? ["docs"] : ["docs", "scoped", scopeSlug(scopeQuery)];
    if (part !== null) docsSegments.push("parts", String(part).padStart(4, "0"));
    const docsDir = await ensureRealAtlasSubdirectories(path.dirname(indexPath), docsSegments);
    const documents = [
      ["use-cases.md", renderUseCases(model)],
      ["ui-spec.md", renderUiSpec(model)],
      ["diagrams.md", renderDiagrams(model)],
    ];
    const files = [];
    for (const [fileName, content] of documents) {
      const target = path.join(docsDir, fileName);
      await writeFileAtomic(target, content);
      files.push(path.relative(project, target).replaceAll("\\", "/"));
    }
    const scope = model.scope
      ? { kind: model.scope.kind, query: model.scope.query, matched: model.scope.matched }
      : null;
    if (json) {
      process.stdout.write(`${JSON.stringify({ files, scope, part: model.part, stats: model.stats, truncated: model.truncated }, null, 2)}\n`);
    } else {
      const scopeSummary = scope
        ? [`范围：${scope.kind === "module" ? "模块" : "功能"} ${scope.query}${scope.matched ? "" : "（no match，未找到匹配，文档为空）"}`]
        : [];
      const partSummary = model.part
        ? [`分批：第 ${model.part.number}/${model.part.total} 批，用例 ${model.stats.useCases}/${model.part.useCasesTotal}，页面 ${model.stats.pages}/${model.part.pagesTotal}`]
        : [];
      // The generated documents themselves carry a truncation note, but a
      // user skimming CLI output would otherwise miss that the docs are
      // incomplete, so surface the totals here too.
      const truncationSummary = model.truncated
        ? [`注意：文档已截断，用例 ${model.stats.useCases}/${model.stats.useCaseRoutesTotal}，页面 ${model.stats.pages}/${model.stats.pagesTotal}${model.detailsTruncated ? "；部分用例/页面详情也已截断" : ""}`]
        : [];
      process.stdout.write([
        `文档生成完成：${model.stats.useCases} 个用例，${model.stats.pages} 个页面，${model.stats.modules} 个模块`,
        ...scopeSummary,
        ...partSummary,
        ...truncationSummary,
        ...files.map((file) => `- ${file}`),
        "",
      ].join("\n"));
    }
    if (scope && !scope.matched && !noMatchOk) process.exitCode = 3;
    return;
  }

  const query = queryFile === null
    ? positionalQuery
    : await readQueryFile(queryFile, await projectRootForQuery(input));
  if (command !== "overview") {
    if (!query) throw new Error(`命令 ${command} 缺少查询内容`);
    validateLogicalQuery(query, queryFile === null ? rawPositionalQuery : query);
  }
  const graph = await loadGraph(input);
  if (command === "overview") {
    process.stdout.write(json ? serializeGraph(graph.summary) : renderOverview(graph));
    return;
  }

  if (command === "search") {
    const results = searchGraph(graph, query);
    process.stdout.write(json ? `${JSON.stringify(results, null, 2)}\n` : renderSearch(results, query));
    if (results.length === 0) process.exitCode = 3;
    return;
  }

  const handler = TRACE_HANDLERS[command];
  if (!handler) throw new Error(`未知命令：${command}`);
  const trace = handler(graph, query);
  process.stdout.write(json ? `${JSON.stringify(trace, null, 2)}\n` : renderTraceMarkdown(trace, { title: `${command}: ${query}` }));
  if (trace.matches.length === 0 && !noMatchOk) process.exitCode = 3;
}

main().catch((error) => {
  process.stderr.write(`Legacy Code Atlas 错误：${safeDiagnosticMessage(error)}\n`);
  process.exitCode = 2;
});
