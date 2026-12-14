# Security policy

This is a development preview. Security fixes, if available, target the
current `main` branch. This is not a provider-approved integration or a promise
of commercial support.

## Report privately

Use **Report a vulnerability** on the
[GitHub Security tab](https://github.com/RalbagI/cibus-telegram-bot/security)
if private reporting is enabled. If the option is not available, ask for a
private reporting channel in a public issue without including the defect,
account data, or steps that would expose a user. Please do not open a public
issue or pull request containing a sensitive vulnerability.

Use synthetic data to describe impact, affected revision and context. Do not
send Telegram tokens, Cubit keys, Cibus credentials, verification codes,
voucher codes, SQLite state or keys, or real account screenshots. Revoke an
exposed Telegram bot token through BotFather and rotate an exposed Cubit API
token locally.

## Deployment boundary

Use a dedicated Telegram bot for a single owner, a loopback-only Cubit service,
and a separate, private key file. Telegram bot chats are not end-to-end
encrypted. [Privacy details](docs/privacy.md) and the
[live-use authorization boundary](README.md#cibus-telegram-bot) apply.
