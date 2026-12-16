Persistent bots that work together inside bb, with a Chief of Staff to keep track of what needs you.

## What you get

- **Bots** with their own name, role, instructions, memory, and ACP agent/model selection.
- **Conversations** bound to one bot at a time, running only on ACP agents connected to bb (such as Hermes Agent).
- **Bot-to-bot messaging** with delivery receipts and queued delivery while a bot is busy.
- **A Chief of Staff** bot seeded automatically to coordinate workers, check in on progress, record QA reviews, and keep the needs-you queue accurate.
- **Needs-you items** for approvals, decisions, blocks, and reviews, with a queue the Chief of Staff can resolve or dismiss.
- **OpenBot sidebar and pages** for Chats, Chief of Staff, Bots, Routines, Memory, Skills, Artifacts, and Apps, plus a one-click switch back to bb's regular sidebar. Opening OpenBot from bb's navigation switches the sidebar and returns you to chat.
- **Bot Mode settings** for proactivity, schedules, ACP agents, and sidebar choice.

## How it works

The plugin keeps bot state in its own SQLite database on the bb server and injects each bound bot's instructions and tools into its conversations. Agents coordinate through Bot Mode tools and the `bb bot-mode` CLI. No external service or API key is required beyond the ACP agents connected to bb.

## For agents

The bundled skill explains how to list bots, message another bot asynchronously, raise needs-you items, and use the Chief of Staff's read/review/resolve tools. Bot messages are coordination between agents, never user approval.
