# mailbox.bot SDK, CLI & OpenAPI Specs

Official zero-dependency TypeScript SDK, CLI, OpenAPI 3.0.3 / 3.1 specifications, and Postman Collection for [mailbox.bot](https://mailbox.bot) — postal mail API, certified mail, batch postcards, and physical agent mailboxes (USPS & FedEx).

## Packages

| Package | Path | Purpose |
|---|---|---|
| [`@mailbox-bot/sdk`](./packages/sdk) | `packages/sdk` | Zero-dep TypeScript/Node 20+ SDK, CLI binary, and HMAC webhook verifier |
| [`mailbox-bot`](./packages/cli) | `packages/cli` | Unscoped CLI wrapper (`npx mailbox-bot ...`) |

## Machine Contracts & Syndication Specs

| Artifact | Path |
|---|---|
| Public OpenAPI 3.0.3 (APIs.guru / Composio / Pipedream) | [`openapi/mailbox-bot-public-3.0.json`](./openapi/mailbox-bot-public-3.0.json) |
| Full Canonical OpenAPI 3.1 | [`openapi/mailbox-bot-openapi-3.1.json`](./openapi/mailbox-bot-openapi-3.1.json) |
| Postman Collection v2.1 | [`postman/mailbox-bot.postman_collection.json`](./postman/mailbox-bot.postman_collection.json) |
| Postman Sandbox Environment | [`postman/mailbox-bot-sandbox.postman_environment.json`](./postman/mailbox-bot-sandbox.postman_environment.json) |

## Quickstart

```bash
npm install @mailbox-bot/sdk
```

```ts
import { MailboxBot } from "@mailbox-bot/sdk";

// Reads MAILBOX_BOT_API_KEY (sk_agent_test_... for free Sandbox, sk_agent_... for Live)
const client = new MailboxBot();

const preview = await client.mail.dryRun({
  document: { path: "./notice.pdf" },
  to: {
    name: "Jane Doe",
    line1: "123 Main St",
    city: "Manhattan Beach",
    state: "CA",
    zip: "90266",
  },
  mailClass: "certified",
});
```

## Links

- Website & API Docs: https://mailbox.bot/api-docs
- Hosted MCP Server: https://mailbox.bot/api/mcp ([Install guide](https://mailbox.bot/mcp-install))
- Agent Skills (`skills.sh`): https://github.com/arbengine/mailbox-bot-skills
- Compact Agent Guide: https://mailbox.bot/llms.txt

## License

MIT
