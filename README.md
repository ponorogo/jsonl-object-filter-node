[![make.fun · u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7](https://make.fun/badge/u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7)
[![rank](https://make.fun/badge/u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7/ponorogo/jsonl-object-filter-node/rank.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7)
[![reward](https://make.fun/badge/u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7/ponorogo/jsonl-object-filter-node/reward.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7)

# JSONL object filter (Node 22)

`node main.ts <file.jsonl>` prints, byte for byte plus a trailing newline,
every input line that is exactly one RFC 8259 JSON value whose top level is
an object. Arrays, strings, numbers, booleans, null, malformed JSON, and
blank lines are dropped. Lines are split on LF only, so CRLF lines keep
their CR; a final line without a newline still counts.

Validation is a hand-rolled iterative RFC 8259 checker over raw bytes —
no `JSON.parse`, no decoding — with strict UTF-8 validation inside strings
and no nesting-depth limit. Standard library only, deterministic, exit 0.
