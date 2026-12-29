# Editor chat activity

The editor renders the saved timeline in sequence during streaming and after a reload. Adjacent tool events are shown as a compact disclosure. A call and its result share one row when they occur in the same activity run. Results that arrive after a message or approval remain at their recorded position. Expanding a row reveals the available input, changes, output and file link. Failed actions remain visible in the collapsed summary.

Assistant and user messages support CommonMark and GitHub-flavored Markdown, including headings, emphasis, lists, task lists, tables, links, block quotes, and fenced code. Code blocks have a language label and copy control. Raw HTML is not executed. Tool input, JSON output, and diffs use the same copyable block presentation. Older histories without ordered parts retain their available tool details in expandable rows.

## Source review

The following upstream revisions informed the design. Orbin retains its own event types and renderer.

- [OpenCode inline tool rows](https://github.com/anomalyco/opencode/blob/12b55fa5d915a67d3e8ce7c638f588ab671e1df6/packages/cli-rs/crates/tui/src/routes/session/tools/inline.rs) show tool-specific summaries and pending states.
- [OpenHands event grouping](https://github.com/OpenHands/OpenHands/blob/0451ea0a9d616bdd23297fc439e4b4eed999dc8a/src/components/conversation-events/chat/group-events.ts) folds consecutive actions and observations while leaving messages and other significant events separate. Its [group disclosure](https://github.com/OpenHands/OpenHands/blob/0451ea0a9d616bdd23297fc439e4b4eed999dc8a/src/components/conversation-events/chat/event-message-components/event-group.tsx) provides a compact summary.
- [DeepSeek Harness tool-call tree](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/client/ui-chat/src/client/model/tool-call-tree.ts) and [tool model](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/client/ui-tool/src/client/tool/models/tool-call-model.ts) show how call identities and lifecycle information can be projected for display.
- [DSH superagent thread](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/src/client/thread.tsx) is a business-event timeline with disclosures. It provides a related interaction reference.

The presentation layer does not execute tools, change persisted events or infer success from a missing result. Approvals and requests for user input remain separate and actionable.
