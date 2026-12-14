# Privacy and data handling

This is a self-hosted bot. Its maintainers do not run a backend for your
installation or collect telemetry through the bot itself. The software
communicates with the configured local Cubit instance and Telegram. Review
their own privacy terms and configuration separately.

| Data | Handling |
| --- | --- |
| Telegram bot token and Cubit service token | Entered in the local terminal. Stored in encrypted SQLite state; sent only to the respective Telegram API and configured Cubit origin for authentication. |
| Telegram pairing and settings | The single approved user/chat ID, pairing state, alert settings and delivery/polling markers are stored locally in encrypted SQLite. Update bodies are not kept in the database. |
| Balance and connection status | A balance and its check time may be sent to the paired Telegram chat when requested or when an enabled alert is due. Account identifiers, OTP details and voucher codes are not relayed. The bot does not store a balance history. |
| Cibus credentials and session | Managed separately from the bot. The bot does not request, store or forward Cibus credentials, session cookies, or verification codes. Cubit has its own storage, activity and configuration. |

A Telegram private bot chat is **not end-to-end encrypted**. Telegram can
retain, sync and display messages on linked devices. Recipients may be able
to forward them. Protect the Telegram account and device notifications, and
enable optional alerts only if you accept that disclosure. This is not a
promise about third-party data handling.

Back up the state database and its separate key securely, and do not upload
either to a public repository. To stop using the bot, stop the local service,
revoke or rotate its tokens where applicable, and remove local state including
any Docker volumes or backups you no longer need. Removing local data does not
delete messages already delivered to Telegram or data stored by Cubit.
