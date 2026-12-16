# bb-plugin-bot-mode

OpenBot.run-style persistent bots for bb: bot personas, bound conversations, bot-to-bot messaging, a Chief of Staff, needs-you queues, review tracking, and ACP-only agent execution.

## Layout

- `server.ts` — backend wiring: SQLite store, service, tools, CLI, RPC contract, lifecycle hooks, install-time sidebar selection.
- `contract.ts` — Zod wire schemas and RPC contract.
- `app.tsx` — frontend slots: OpenBot nav panel, sidebar strip, thread-list panel, and Bot Mode settings section.
- `components/` — OpenBot pages, panels, rail, bot orbs, dialogs, settings forms, and vendored UI primitives.
- `hooks/` — shared snapshot, needs-you, ACP agent, and thread queries.
- `lib/` — store, service, bot instructions/framing, tools, CLI, new-thread request schema, sidebar preference switch.
- `skills/bot-mode/SKILL.md` — bundled agent skill for Bot Mode tools and CLI.
- `docs/BACKEND.md` — backend reference (schemas, RPCs, CLI, ACP agent resolution, sidebar switching, limitations).
- `tests/` — Vitest fake-host backend tests and fake-browser UI tests.

## Commands

```bash
npm test            # vitest run
npm run typecheck   # tsc --noEmit
npm run build       # bb plugin build -> dist/
```

## Behaviour highlights

- All Bot conversations start on an ACP agent. A Bot can pin an ACP provider/model; otherwise the first enabled available ACP agent and its default model are used. ACP agents are listed and enabled from Bot Mode settings.
- Bot Mode owns the OpenBot sidebar slots when installed. The rail's **Use bb sidebar** button and Bot Mode settings switch between OpenBot's sidebar and bb's regular sidebar at runtime. Opening the OpenBot entry in bb's own sidebar switches to OpenBot automatically and returns to the conversation surface. The OpenBot rail keeps **Use bb sidebar** pinned at the bottom, directly above bb's Settings action.
- Bot state is private plugin storage; unbound threads receive no Bot Mode instructions, skills, or tools.
