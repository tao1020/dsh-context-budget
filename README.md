# DSH context budget

A small Host plugin for DeepSeek Harness that reduces repeated tool documentation without changing tool behavior.

## What changes

The Host rewrites only the generated TypeScript reference in `tools:sdk`. Four schedule results share one `DshScheduleTask` type. Its common fields appear once, followed by the seven timing variants. Arguments, error results, descriptions and other tools stay intact. No tool is added.

The plugin leaves unfamiliar layouts and incomplete tool sets alone. It neither reads nor changes tasks. It cannot reclaim text already present in an existing conversation. Disable the bundle and start a new session to return to the original reference.

## Use and test

Install the local directory as a bundle with Plugin Manager. Follow its activation instructions, then start a new session. Run `npm test` to check the rewrite and its fallback behavior. The tests use generated examples, not a live scheduler.
