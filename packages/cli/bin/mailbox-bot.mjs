#!/usr/bin/env node
import { MailboxBotError } from "@mailbox-bot/sdk";
import { runCli } from "@mailbox-bot/sdk/cli";

runCli(process.argv.slice(2)).then(
  (code) => {
    if (code !== 0) process.exitCode = code;
  },
  (err) => {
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
