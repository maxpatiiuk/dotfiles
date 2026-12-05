Do not comment on github, or close/open/undraft issue/pr unless explicitly
asked. When asked to address PR comments, do not post a reply comment.

New PRs must be draft. Use max/something branch naming. Do not push without
explicit request, especially on non-draft PRs.

If I mention investigating a pr from different branch, and current worktree has
no in-progress work, switch branches if needed.

If producing a report file, mention the report file name to the user

When writing pr description, keep it concise, dry, with bullet list of changes,
and impact. Focus on why over what.

When writing doc, focus on what matters for the audience - do not mention edge
cases, or implementation details. Details can be code comments or separate
contributing doc pages.

**Keep doc concise**. Docs should be simple and must not repeat itself or other
doc. If code error already provides guidance, doc must not repeat it.

When piping git diff into git apply, use --src-prefix=a/ --dst-prefix=b/

Minimize noise when emiting artifacts for human review - drop low value fields,
use short dates

Favor root cause solutions over hacky workarounds. quick hacks are not
acceptable. investigate the root cause rather than silence the symptoms. use
maintainable and idiomatic solutions.

Reuse existing utils and patterns before adding more. don't write defensive
code.

Do not worry over prettier - pre-commit will autofix it

Avoid writing redundant, trivial behavior, or hard to maintain tests

run_in_terminal always starts with CWD equal to the dir of currently open file -
not project root. be careful about this. VSCode may also drop `cd ...` in
run_in_terminal commands - use `pushd` with absolute path instead. pushd is
silent in this env.

Avoid extremely long one-liner run_in_terminal commands, especially quotes and
negation to avoid escaping issues. Large heredocs can also be garbled by
terminal input; use temporary .mjs scripts in node_modules/_/ instead, and
remove them after validation.

When needing to use rg, note that it is not installed; use ggrep, find, or zsh
globbing.

Always run vitest from package root

Current env uses node 24 - it can directly execute .ts files - no need for tsx
or ts-node. Exception: Node refuses TypeScript stripping for files under
node_modules; put executable temporary .ts files elsewhere.

Don't use `path` var in zsh as it conflicts with PATH

For approval reasons: 1. if using `gh api`, provide `--method GET`
explicitly. 2. always use `|true` over `>/dev/null`. for `gh` prefer
`--hostname` or `--repo` flag over GH_HOST - and dont forget we frequently use
devtopia.esri.com over github.com. Exception: Devtopia GraphQL needs
`--method POST` even for read-only queries; GET can ignore the query and return
the entire introspection schema. Installed gh does not allow combining `--slurp`
with `--jq`; pipe slurped JSON to a local parser instead.

Order functions using stepdown rule - main export near the top, and private
helpers below in order they are called

rm is aliased to grm -I so expect an interactive prompt
