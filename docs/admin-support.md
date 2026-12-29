# Private support through Telegram

A signed-in student can open **Contact admin** in StudyPlanner chat or visit
`/support`. Typing `/admin` followed by text opens a draft for confirmation.
The website sends the student's display name, a short stable reference and
their support text to the admin. The student does not need a Telegram account.

## Deployment

1. Install `supabase/admin_support.sql` in the StudyPlanner Supabase project before
   enabling traffic. The manual **Install private admin support tables** GitHub
   Actions workflow can apply it from main using the existing Supabase management
   secret. The existing notification schema is required for bell alerts.
2. Keep the existing Telegram webhook at
   `/api/notifications/telegram/webhook` with its matching secret. Verify that
   `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` are set on the backend.
3. The first positive private chat ID in `TELEGRAM_ADMIN_CHAT_IDS` receives support
   messages. Confirm it belongs to the intended admin and that the admin has started
   the bot. Group IDs and additional admins do not receive copies.
4. Deploy the API and web changes together. The bot can create a topic per
   student when private chat topics are enabled. Otherwise it uses the normal
   private chat with a name and student reference on every message.

## Replying

Use Telegram's **Reply** on the original support message. A plain text reply
of up to 3,000 characters is saved to the corresponding website account.
A thumbs-up reaction, when supported, acknowledges the saved reply. Unquoted
messages, forwarded replies, files and commands are not delivered to students.
The support panel refreshes while visible. The notification bell links to
the full conversation. Notifications omit message content.

## Data and checks

Only the service role can access the tables. Deleting the profile removes
the website records, but Telegram has its own retention. Support messages
are separate from AI prompts and local chat history. Never request passwords,
OTPs, PINs or card details.

Before opening support to students, verify two test accounts with the same
display name. Reply in reverse order and check that each sees only its own
messages. Test duplicate webhook delivery and confirm existing bot commands
still work. If the bot changes, use new support messages for replies.
