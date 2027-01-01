# DSH context budget

This Host plugin reduces repeated tool documentation in DeepSeek Harness. It changes the generated `run_code` reference, not the tools, their arguments, or their permissions.

## What changes

The first request includes the full current tool reference. After that, adding or editing a tool sends only its definition. Removing a tool sends a short notice. An unchanged list contributes nothing new. A change to the common preamble, such as the Bash usage example, updates that part separately.

The plugin gives each binding a stable name and keeps its order independent of list position. DSH compares these sections with the committed `systemSections` state. There is no separate cache or conversation log. An existing unsplit reference serves as the baseline until DSH rebuilds the prompt. Normal compaction restores the current set, not a sequence of past changes.

Four schedule results share one `DshScheduleTask` type when their common fields match. The plugin never reads or changes scheduled tasks.

## Compatibility and fallback

Tested with DSH 0.4.1-alpha.1. Complete prompts take precedence. An unsupported SDK layout or missing session state falls back to a single reference. The plugin does not shorten past messages, native tool schemas, or other prompt sections.

Install the local directory with Plugin Manager and follow its activation instructions. To revert, disable the plugin and start a new session. Run `npm test` to check incremental updates, legacy sessions, fallback behavior, and schedule type expansion. Tests use generated examples.
