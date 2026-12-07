# mailbox-bot CLI

Command-line wrapper around [`@mailbox-bot/sdk`](https://www.npmjs.com/package/@mailbox-bot/sdk) for [mailbox.bot](https://mailbox.bot).

```bash
export MAILBOX_BOT_API_KEY="sk_agent_test_..."
npx mailbox-bot usage
npx mailbox-bot inbound search --q Mojave
npx mailbox-bot mail dry-run --file ./notice.pdf \
  --to-name "Jane Doe" \
  --to-line1 "123 Main St" \
  --to-city "Manhattan Beach" \
  --to-state CA \
  --to-zip 90266 \
  --class certified
```

Docs: https://mailbox.bot/api-docs · MCP: https://mailbox.bot/mcp-install · Agent guide: https://mailbox.bot/llms.txt
