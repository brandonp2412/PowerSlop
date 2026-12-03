import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { parse } from "acorn";

const write = process.argv.includes("--write");

const files = execFileSync(
  "git",
  [
    "ls-files",
    "-z",
    "--deduplicate",
    "--cached",
    "--others",
    "--exclude-standard",
    "--",
    "*.mjs",
    "*.cjs",
  ],
  { encoding: "utf8" },
)
  .split("\0")
  .filter(Boolean);

const sectionTypes = new Set([
  "BlockStatement",
  "ClassDeclaration",
  "DoWhileStatement",
  "ForInStatement",
  "ForOfStatement",
  "ForStatement",
  "FunctionDeclaration",
  "SwitchStatement",
  "TryStatement",
  "WhileStatement",
]);

function isImport(statement) {
  return (
    statement.type === "ImportDeclaration" ||
    (statement.type === "VariableDeclaration" &&
      statement.declarations.every(
        ({ init }) =>
          init?.type === "CallExpression" &&
          init.callee.type === "Identifier" &&
          init.callee.name === "require",
      ))
  );
}

function directBlocks(statement) {
  if (
    statement.type === "ExportNamedDeclaration" ||
    statement.type === "ExportDefaultDeclaration"
  ) {
    return statement.declaration ? directBlocks(statement.declaration) : [];
  }

  if (
    statement.type === "ExpressionStatement" &&
    statement.expression.type === "AssignmentExpression"
  ) {
    return directBlocks(statement.expression.right);
  }

  if (statement.type === "VariableDeclaration") {
    return statement.declarations
      .map(({ init }) => init)
      .filter(
        (init) =>
          init?.type === "ArrowFunctionExpression" ||
          init?.type === "FunctionExpression",
      )
      .flatMap(directBlocks);
  }

  return [
    statement,
    statement.body,
    statement.block,
    statement.handler?.body,
    statement.finalizer,
    statement.consequent,
    statement.alternate,
  ].filter((node) => node?.type === "BlockStatement");
}

function spacingEdits(statements, comments, needsSpacing, description) {
  const edits = [];
  let commentIndex = 0;

  for (let index = 1; index < statements.length; index++) {
    const previous = statements[index - 1];
    const next = statements[index];
    if (!needsSpacing(previous, next)) {
      continue;
    }

    // Keep trailing comments with the previous statement and leading
    // comments with the next one.
    let left = previous;
    let right = next;
    while (comments[commentIndex]?.start < previous.end) {
      commentIndex++;
    }
    while (comments[commentIndex]?.start < next.start) {
      const comment = comments[commentIndex++];
      if (comment.loc.start.line > left.loc.end.line) {
        right = comment;
        break;
      }
      left = comment;
    }

    if (right.loc.start.line - left.loc.end.line < 2) {
      edits.push({
        start: left.end,
        end: right.start,
        line: right.loc.start.line,
        description,
      });
    }
  }

  return edits;
}

for (const file of files) {
  let source;

  try {
    source = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      // Git still lists tracked files deleted from the working tree.
      continue;
    }
    throw error;
  }

  const comments = [];
  const { body } = parse(source, {
    ecmaVersion: "latest",
    sourceType: file.endsWith(".cjs") ? "commonjs" : "module",
    locations: true,
    onComment: comments,
  });

  const edits = spacingEdits(
    body,
    comments,
    (previous, next) => !isImport(previous) || !isImport(next),
    "between top-level statements",
  );

  for (const block of body.flatMap(directBlocks)) {
    edits.push(
      ...spacingEdits(
        block.body,
        comments,
        (previous, next) =>
          sectionTypes.has(previous.type) || sectionTypes.has(next.type),
        "around a section in an outer block",
      ),
    );
  }

  if (edits.length === 0) {
    continue;
  }

  if (write) {
    const newline = source.includes("\r\n") ? "\r\n" : "\n";
    for (const { start, end } of edits.sort((a, b) => b.start - a.start)) {
      const indentation =
        source.slice(start, end).match(/\n([ \t]*)$/)?.[1] ?? "";
      source =
        source.slice(0, start) +
        newline.repeat(2) +
        indentation +
        source.slice(end);
    }
    writeFileSync(file, source);
  } else {
    for (const { line, description } of edits.sort((a, b) => a.line - b.line)) {
      console.error(`${file}:${line}: Expected a blank line ${description}.`);
    }
    process.exitCode = 1;
  }
}
