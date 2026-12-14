# Cibus Telegram Bot

A small, independent Telegram bot for an existing [Cubit](https://github.com/t0mer/cubit) installation. It reads the Cibus/Pluxee balance, tells you when it falls below a threshold you set, can send a once-a-day balance summary in Hebrew, and can warn when it is time to start using a monthly balance for vouchers. One installation serves one owner, in one private chat.

**Development preview, not an official integration.** This independent project is not affiliated with, endorsed by, or approved by Pluxee, Telegram, or the Cubit maintainers. Product names identify compatible services; their names and marks belong to their respective owners. No provider logos or assets are included. Tests use a local HTTP server built from [Cubit’s documented API](https://github.com/t0mer/cubit/blob/main/internal/apidocs/openapi.yaml), not a live Cibus account.

**Verify permission before connecting a live account.** [Pluxee’s terms, §10.1(c)](https://cibus.pluxee.co.il/terms-of-use-of-pluxee-services) restrict automatic retrieval of content from its services. Cubit's public local API is not an official Pluxee API. A valid login, a Cubit API token, or using only read requests does not establish that Pluxee permits that upstream usage. Obtain or verify authorization covering the upstream data access, automation, and sending balance data to Telegram, under the applicable Pluxee and employer policies. If you do not have that authorization, use the mock tests or the [official Cibus site](https://consumers.pluxee.co.il/) directly, not this bot against a live account. The Apache license applies to this repository’s code; it does not grant rights to access third-party services or use their marks.

- Read-only: the bot calls only `GET /api/v1/balance` and `GET /api/v1/auth/status` on Cubit. It does not send login requests, request SMS codes, handle CAPTCHA, create payment codes, make purchases, or read transactions. Cubit's documented API does not expose a transaction list.
- If appropriately authorized, use a protected local Cubit instance with its API token enabled and its port bound to loopback only. The bot never receives Cibus credentials or OTP and does not automate login or challenge handling. Do not share any credentials in Telegram.
- **Month-end voucher reminder:** opt in with `/monthend on` (₪100/day) or `/monthend 75` for a different cap. From 10:00 Jerusalem time it checks once per day and sends at most one start reminder per calendar month. It compares the days needed at the cap with the days left, including today; for ₪450 at ₪100/day, that is five days, so for a 31-day month the reminder is due on the 27th. The check assumes each remaining calendar day is usable and that the Cubit balance represents a monthly budget available for vouchers; Cubit does not distinguish budgets with different expiration dates or tell the bot the current employer allowance. Disable with `/monthend off`. Buying still happens manually in Cibus.
- Telegram notifications contain balance data only for the paired owner. Bot messages are not end-to-end encrypted. Settings and tokens are encrypted locally with a separate key. The bot does not keep a balance history. See [what is stored and sent](docs/privacy.md).
- Scheduled reads are off until you opt in. Below-threshold alerts check at most every 15 minutes on the normal low-balance schedule, send once per crossing, and re-arm when the amount recovers. A due daily summary can trigger an extra read. Overnight scheduled reads are paused from 23:00 to 06:00 Israel time. A once-daily summary and a coincident low alert share one message. The bot honors a Cubit rate limit across both manual commands and scheduled reads, including after a restart.

## Setup

[הוראות התקנה בעברית](docs/setup.he.md)

Before using a live instance, verify the authorization described above. You need Node.js 24+ and the util-linux `flock` command (for native use), one dedicated Telegram bot token, and Cubit with an API token on the same host. The default source is `http://127.0.0.1:8080`. If Cubit runs in Docker, bind its API to `127.0.0.1:8080` on the host, not a publicly reachable port. Disable overlapping Telegram notifications in Cubit if you only want this bot to send alerts.

**Linux, native:**

```sh
bash scripts/install-native.sh
npm run setup
npm run doctor
systemctl --user enable --now cibus-telegram-bot.service
```

**Linux, Docker Compose:** this deployment uses host networking solely to reach a loopback-only Cubit; the bot does not listen on a port.

```sh
docker compose build
docker compose run --rm bot setup
docker compose run --rm bot doctor
docker compose up -d
```

Use the expiring pairing code printed during setup after starting the service. Repeat local setup to get another code if it expires before pairing. Stop the running service before rerunning setup or doctor. All supported entry points share one lock for the state directory; exit code 73 means another process holds it. Keep the state and key locations backed up separately. If the key is lost, restore the original backup rather than generating a new key for an existing database. Use a persistent user session or arrange systemd lingering if needed on your host.

## Telegram commands

| Command | Action |
|---|---|
| `/balance` | Get the timestamped balance. |
| `/status` | Check whether Cubit reports a usable session. |
| `/low 50` | Alert once when the balance is below ₪50; `/low off` to disable. |
| `/daily 12:00` | One daily balance message, Jerusalem time; `/daily off` to disable. |
| `/monthend on` | Start-of-voucher-spending reminder at ₪100/day; `/monthend <amount>` for another cap or `/monthend off` to stop. |
| `/help` | List commands. |

The bot discards stale or malformed balances. If Cubit reports a signed-out session while alerts are enabled, the bot sends one notice and waits for the operator to restore the session locally. Repeated provider errors back off across restarts; automatic reads pause for at least 15 minutes on session expiration and honor a supplied rate-limit delay. The bot never retries an uncertain Telegram send just to get an acknowledgment.

## Development

`npm test` runs the test suite without production credentials. The source has no npm runtime dependencies. Docker and native install definitions are provided; verify the chosen installation on your own host before depending on scheduled alerts.

See [contribution guidelines](CONTRIBUTING.md) and the [security policy](SECURITY.md).

[Apache-2.0](LICENSE). Cubit is a separate project and is not bundled here. See [NOTICE](NOTICE).
