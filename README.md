# Toluwalase-XMD

**Toluwalase-XMD** is a modular WhatsApp bot by **Toluwalase Studios**, built with the
official WhiskeySockets Baileys package.

## Requirements

- Node.js 20.9.0 or newer
- A WhatsApp account to link to the bot
- A hosting environment that supports persistent files and long-running Node.js processes

## Setup

1. Upload/extract this project to your host.
2. Install dependencies with `npm install`.
3. Copy `.env.example` to `.env`.
4. Set `OWNER_NUMBER` to the WhatsApp number that owns the bot, using country code and digits only.
5. Keep `BOT_MODE=public` initially. Set `BOT_MODE=private` if only the owner should be able to run commands.
6. For all media downloads, set `TOLUWALASE_API_URL=https://toluwalase-api.onrender.com` and `TOLUWALASE_API_KEY` to the same private key configured as `API_KEY` on the Toluwalase API's Render service.
7. Start the bot with `npm start` and complete the pairing flow shown by the terminal/host logs.

## Commands

- `!menu` — show the command menu.
- `!mode` — show the current public/private mode (owner only).
- `!mode private` — allow commands only from the configured owner.
- `!mode public` — allow all users to use available commands.
- `!setprefix <prefix>` — change the command prefix (owner only).

The prefix defaults to `!`. If you change it, use the new prefix for subsequent commands.

`!song <title or artist>` and `!play <search phrase>` try Toluwalase API first. `!song <public media URL>` downloads audio, while `!fb`, `!instagram`, `!twitter`, `!tiktok`, `!ytmp4`, `!ytvideo`, and `!aio` try the same API first for supported public media links. If it fails, the bot attempts its configured legacy fallbacks (Zuko and OmegaTech for supported video links; Apple Music, OmegaTech Play, Audiomack and Ceenaija for song searches). `!ytaudio` also uses the backup search providers if the primary API fails. Backup providers are independent services and may also be unavailable. All commands require the Toluwalase API key for the primary attempt and remain subject to each provider's source restrictions and file-size limits. Keep `TOLUWALASE_API_KEY` private; do not post it in chats or commit it to the repository.

## Disappearing messages

All controls are owner-only and are run from the owner's private DM with Toluwalase XMD. The control command is not forwarded to the target chat.

```text
!disappear <number|group-JID> <duration> <message>
!disappear 2348012345678 5s Temporary message
!disappear 120363000000000000@g.us 2s Group message

!disappearchat <number|group-JID> <duration|off>
!disappearchat 2348012345678 30s
!disappearchat 120363000000000000@g.us 50m
!disappearchat 120363000000000000@g.us off

!disappearmedia <number|group-JID> <duration> [caption]
```

- `!disappear` sends one text message using Baileys' per-message `ephemeralExpiration` option.
- `!disappearchat` saves a private bot-side rule. Every later ordinary message sent by Toluwalase XMD to that specific chat receives its own per-message expiration. Other group participants' messages are not affected, and WhatsApp's native chat timer is not changed.
- `!disappearmedia` re-sends the media you replied to in the private control DM with a per-message expiry. The original media must still be available to the bot.
- Durations accept seconds (`s`), minutes (`m`), hours (`h`) and days (`d`), including combinations such as `1h30m` and `1d2h`. The parser accepts 1 second through 365 days.
- The countdown is measured from message-send time, not from when the recipient opens it. Read receipts are not used by this timer.
- Baileys serializes the requested seconds into `contextInfo.expiration`. WhatsApp's public help pages document the standard chat timers as 24 hours, 7 days and 90 days; they do not guarantee that every WhatsApp client accepts every custom per-message duration. The message expiry has been verified at the Baileys serialization layer, but still needs a live recipient-device test for each client/version.
- This is not WhatsApp's limited beta "After reading" timer and does not trigger on reactions. A recipient may still preserve content by copying it, taking a screenshot, forwarding it, or backing it up.

Find a group JID privately with `!groupjid <part-of-group-name>`. No command needs to be posted in the group.

## Persistent storage

The bot stores settings in `data/bot-settings.json` by default. The host must preserve the
configured data directory across restarts and redeployments, or mode/prefix settings may reset.
The preferred storage variables are `TOLUWALASE_DATA_DIR` and `TOLUWALASE_SESSION_DIR`. The older
`FEI_DATA_DIR` and `FEI_SESSION_DIR` names remain supported as fallbacks for existing deployments.

## KataBump deployment notes

Use Node.js 20 or newer, install dependencies, set the environment variables from `.env.example`
in the hosting panel, and start with `npm start`. Set `OWNER_NUMBER` before pairing. Do not
delete the WhatsApp authentication/session directory when restarting or redeploying.

## Project identity

Bot name: **Toluwalase-XMD**
Publisher: **Toluwalase Studios**

### Group ID lookup

Find a group JID privately with `!groupjid <part of group name>`. Use it as the target for `!disappear`, `!disappearchat` or `!disappearmedia`. The custom chat rule applies to messages sent by Toluwalase XMD only; it does not turn on WhatsApp's chat-wide disappearing setting.
