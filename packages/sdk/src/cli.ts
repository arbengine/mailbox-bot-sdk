#!/usr/bin/env node
import { MailboxBot, MailboxBotError, type MailClass } from "./index.js";

const HELP = `mailbox-bot CLI — postal mail & agent mailboxes from the terminal

Auth:
  Set MAILBOX_BOT_API_KEY in your environment (never passed as a CLI flag).
  Use sk_agent_test_... for zero-charge Sandbox mode, sk_agent_... for Live.
  Optional: MAILBOX_BOT_URL (defaults to https://mailbox.bot/api).

Commands:
  mailbox-bot usage
  mailbox-bot credits
  mailbox-bot instructions [agentId]

  mailbox-bot mail dry-run --file <path> | --text <string> --to-name <name> --to-line1 <street> --to-city <city> --to-state <ST> --to-zip <zip> [--to-company <co>] [--class <mail_class>] [--color] [--duplex]
  mailbox-bot mail send    --file <path> | --text <string> --to-name <name> --to-line1 <street> --to-city <city> --to-state <ST> --to-zip <zip> [--to-company <co>] [--class <mail_class>] [--max-cost-cents <n>] [--requires-approval] [--idempotency-key <key>] [--color] [--duplex]
  mailbox-bot mail list    [--q <query>] [--limit <n>]
  mailbox-bot mail get     <id>
  mailbox-bot mail cancel  <id>

  mailbox-bot inbound search [--q <query>] [--limit <n>]
  mailbox-bot inbound get    <id>
  mailbox-bot inbound pages  <id>
  mailbox-bot inbound quote-forward <id>

  mailbox-bot sandbox create [--to-name <name>] [--class <mail_class>]
  mailbox-bot sandbox advance <id>
  mailbox-bot sandbox test-webhook

Flags:
  --help, -h       Show help
  --json           Pretty-print raw JSON (default output is JSON for agent composability)
`;

function parseFlags(args: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === "--") {
      positional.push(...args.slice(i + 1));
      break;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        const next = args[i + 1];
        if (next && !next.startsWith("-")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (token === "-h") {
      flags.help = true;
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function strFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === "string" ? val : undefined;
}

function numFlag(flags: Record<string, string | boolean>, key: string): number | undefined {
  const raw = strFlag(flags, key);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`Invalid number for --${key}: ${raw}`);
  return n;
}

function requiredFlag(flags: Record<string, string | boolean>, key: string): string {
  const val = strFlag(flags, key);
  if (!val) throw new Error(`Missing required flag --${key}`);
  return val;
}

export async function runCli(argv: string[], clientFactory?: () => MailboxBot): Promise<number> {
  const { positional, flags } = parseFlags(argv);

  if (flags.help || positional.length === 0) {
    process.stdout.write(HELP);
    return 0;
  }

  if ("api-key" in flags || "key" in flags || "token" in flags) {
    process.stderr.write(
      "Refusing API key as a CLI flag. Set MAILBOX_BOT_API_KEY in your environment instead.\n",
    );
    return 2;
  }

  const client = clientFactory ? clientFactory() : new MailboxBot();
  const [group, action, arg] = positional;

  let result: unknown;

  if (group === "usage") {
    result = await client.usage.get();
  } else if (group === "credits") {
    result = await client.credits.get();
  } else if (group === "instructions") {
    result = await client.instructions.get(action ?? "me");
  } else if (group === "mail") {
    if (action === "list") {
      result = await client.mail.list({ q: strFlag(flags, "q"), limit: numFlag(flags, "limit") });
    } else if (action === "get") {
      if (!arg) throw new Error("Usage: mailbox-bot mail get <id>");
      result = await client.mail.get(arg);
    } else if (action === "cancel") {
      if (!arg) throw new Error("Usage: mailbox-bot mail cancel <id>");
      result = await client.mail.cancel(arg);
    } else if (action === "dry-run" || action === "send") {
      const filePath = strFlag(flags, "file");
      const text = strFlag(flags, "text");
      if (!filePath && !text) throw new Error("Provide either --file <path> or --text <string>");
      const toName = strFlag(flags, "to-name");
      const toCompany = strFlag(flags, "to-company");
      if (!toName && !toCompany) throw new Error("Provide --to-name and/or --to-company");

      const mailClass = (strFlag(flags, "class") ?? "first_class") as MailClass;
      const sendOpts = {
        document: filePath ? { path: filePath } : { text: text! },
        to: {
          name: toName,
          company: toCompany,
          line1: requiredFlag(flags, "to-line1"),
          line2: strFlag(flags, "to-line2"),
          city: requiredFlag(flags, "to-city"),
          state: requiredFlag(flags, "to-state"),
          zip: requiredFlag(flags, "to-zip"),
        },
        mailClass,
        color: flags.color === true,
        duplex: flags.duplex === true,
        maxCostCents: numFlag(flags, "max-cost-cents"),
        requiresApproval: flags["requires-approval"] === true,
        idempotencyKey: strFlag(flags, "idempotency-key"),
      };
      result =
        action === "dry-run" ? await client.mail.dryRun(sendOpts) : await client.mail.send(sendOpts);
    } else {
      throw new Error(`Unknown mail subcommand: ${action ?? "(none)"}`);
    }
  } else if (group === "inbound") {
    if (action === "search") {
      result = await client.inboundItems.search({
        q: strFlag(flags, "q"),
        limit: numFlag(flags, "limit"),
      });
    } else if (action === "get") {
      if (!arg) throw new Error("Usage: mailbox-bot inbound get <id>");
      result = await client.inboundItems.get(arg);
    } else if (action === "pages") {
      if (!arg) throw new Error("Usage: mailbox-bot inbound pages <id>");
      result = await client.inboundItems.pages(arg);
    } else if (action === "quote-forward") {
      if (!arg) throw new Error("Usage: mailbox-bot inbound quote-forward <id>");
      result = await client.inboundItems.quoteForward(arg);
    } else {
      throw new Error(`Unknown inbound subcommand: ${action ?? "(none)"}`);
    }
  } else if (group === "sandbox") {
    if (action === "create") {
      result = await client.sandbox.createTestMail({
        recipient_name: strFlag(flags, "to-name") ?? "Ada Lovelace",
        recipient_line1: strFlag(flags, "to-line1") ?? "123 Main St",
        recipient_city: strFlag(flags, "to-city") ?? "Manhattan Beach",
        recipient_state: strFlag(flags, "to-state") ?? "CA",
        recipient_zip: strFlag(flags, "to-zip") ?? "90266",
        mail_class: strFlag(flags, "class") ?? "certified",
      });
    } else if (action === "advance") {
      if (!arg) throw new Error("Usage: mailbox-bot sandbox advance <id>");
      result = await client.sandbox.advanceTestMail(arg);
    } else if (action === "test-webhook") {
      result = await client.sandbox.testWebhook();
    } else {
      throw new Error(`Unknown sandbox subcommand: ${action ?? "(none)"}`);
    }
  } else {
    throw new Error(`Unknown command: ${group}. Run mailbox-bot --help.`);
  }

  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  return 0;
}

const isDirectRun =
  typeof process !== "undefined" &&
  process.argv[1] &&
  (process.argv[1].endsWith("/cli.js") ||
    process.argv[1].endsWith("\\cli.js") ||
    process.argv[1].endsWith("/mailbox-bot"));

if (isDirectRun) {
  runCli(process.argv.slice(2)).then(
    (code) => {
      if (code !== 0) process.exitCode = code;
    },
    (err: unknown) => {
      if (err instanceof MailboxBotError) {
        process.stderr.write(
          JSON.stringify(
            {
              error: err.message,
              status: err.status,
              code: err.code,
              reason: err.reason,
              suggested_action: err.suggestedAction,
              billing_url: err.billingUrl,
            },
            null,
            2,
          ) + "\n",
        );
      } else {
        process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
      }
      process.exitCode = 1;
    },
  );
}
