# Cibus Telegram Bot

A small, independent Telegram bot for an existing [Cubit](https://github.com/t0mer/cubit) installation. It reads the Cibus/Pluxee balance, tells you when it falls below a threshold you set, can send a once-a-day balance summary in Hebrew, and can warn when it is time to start using a monthly balance for vouchers. One installation serves one owner, in one private chat.

**Development preview.** Validated against Cubit's [documented API](https://github.com/t0mer/cubit/blob/main/internal/apidocs/openapi.yaml), including tests with a local HTTP server. Not yet tested with a live Cibus account. No association with Pluxee or with the Cubit maintainers.

- Read-only: the bot calls only `GET /api/v1/balance` and `GET /api/v1/auth/status` on Cubit. It does not send login requests, request SMS codes, handle CAPTCHA, create payment codes, make purchases, or read transactions. Cubit's documented API does not expose a transaction list.
- Requires an existing, authorized Cubit session and a protected local Cubit instance. Keep its API token enabled, bind the published port to loopback only, and use login methods permitted by [Cibus/Pluxee](https://cibus.pluxee.co.il/terms-of-use-of-pluxee-services). The bot never receives your Cibus credentials or OTP. Do not share those in Telegram.
- **Month-end voucher reminder:** opt in with `/monthend on` (₪100/day) or `/monthend 75` for a different cap. From 10:00 Jerusalem time it checks once per day and sends at most one start reminder per calendar month. It compares the days needed at the cap with the days left, including today; for ₪450 at ₪100/day, that is five days, so for a 31-day month the reminder is due on the 27th. The check assumes each remaining calendar day is usable and that the Cubit balance represents a monthly budget available for vouchers; Cubit does not distinguish budgets with different expiration dates or tell the bot the current employer allowance. Disable with `/monthend off`. Buying still happens manually in Cibus.
- Telegram notifications contain balance data only for the paired owner. Bot messages are not end-to-end encrypted. Settings and tokens are encrypted locally with a separate key. The bot does not keep a balance history.
- Scheduled reads are off until you opt in. Below-threshold alerts check at most every 15 minutes on the normal low-balance schedule, send once per crossing, and re-arm when the amount recovers. A due daily summary can trigger an extra read. Overnight scheduled reads are paused from 23:00 to 06:00 Israel time. A once-daily summary and a coincident low alert share one message.

## Setup

[הוראות התקנה בעברית](docs/setup.he.md)

You need Node.js 24+ and the util-linux `flock` command (for native use), one dedicated Telegram bot token, and Cubit with an API token on the same host. The default source is `http://127.0.0.1:8080`. If Cubit runs in Docker, bind its API to `127.0.0.1:8080` on the host, not a publicly reachable port. Disable overlapping Telegram notifications in Cubit if you only want this bot to send alerts.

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

[Apache-2.0](LICENSE). Cubit is a separate project and is not bundled here. See [NOTICE](NOTICE).
