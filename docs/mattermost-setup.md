# Mattermost Integration — Local Setup

## 1. Start Mattermost

```bash
just mattermost-up
```

This starts all regular services plus a local Mattermost on http://localhost:8065.

## 2. Configure Mattermost

1. Open http://localhost:8065 and create an admin account
2. Create a team (e.g. "Bouwmeester")
3. Create a bot account:
   - Go to **Integrations > Bot Accounts > Add Bot Account**
   - Username: `bouwmeester`
   - Role: System Admin (so it can DM anyone)
   - Copy the **access token**
4. Create a slash command:
   - Go to **Integrations > Slash Commands > Add Slash Command**
   - Command trigger: `bouwmeester`
   - Request URL: `http://backend:8000/api/mattermost/slash`
   - Request Method: POST
   - Copy the **token**
5. (Optional) Create a channel for broadcast notifications, copy its ID from the channel URL

## 3. Configure Bouwmeester

Add to `.env` in the project root:

```env
MATTERMOST_ENABLED=true
MATTERMOST_URL=http://mattermost:8065
MATTERMOST_BOT_TOKEN=<bot access token from step 3>
MATTERMOST_WEBHOOK_TOKEN=<slash command token from step 4>
MATTERMOST_NOTIFICATION_CHANNEL_ID=<channel ID from step 5>
```

Then add these to `docker-compose.yml` backend env (or they'll be picked up from `.env`):

```yaml
backend:
  environment:
    MATTERMOST_ENABLED: ${MATTERMOST_ENABLED:-false}
    MATTERMOST_URL: ${MATTERMOST_URL:-http://mattermost:8065}
    MATTERMOST_BOT_TOKEN: ${MATTERMOST_BOT_TOKEN:-}
    MATTERMOST_WEBHOOK_TOKEN: ${MATTERMOST_WEBHOOK_TOKEN:-}
    MATTERMOST_NOTIFICATION_CHANNEL_ID: ${MATTERMOST_NOTIFICATION_CHANNEL_ID:-}
```

Restart the backend:

```bash
just restart-backend
```

## 4. Link Your Account

1. Open Bouwmeester → Instellingen
2. In the "Mattermost koppeling" section, click **Genereer koppelcode**
3. Copy the code (e.g. `BM-a7f3x9`)
4. In Mattermost, DM the `@bouwmeester` bot with the code
5. The bot replies confirming the link

## 5. Test

- Assign a task to yourself in Bouwmeester → you should receive a DM in Mattermost
- Type `/bouwmeester taken` in Mattermost → see your open tasks
- Click "Taak afronden" on a notification → task is marked done

## Debate channels

A convocatie for an upcoming committee meeting is posted with a headphones
reaction next to the usual ones. Pressing it creates a public channel for that
debate in the same team: header with time and links, a purpose, and a pinned
message listing the agenda items with links to the documents. The bot answers
in the thread under the convocatie, also when it does nothing (meeting
cancelled, already over, or no permission).

One channel per debate per team. A second press points to the existing channel
and adds whoever pressed.

A debate that never came by as a convocatie can be started from Bouwmeester
itself: **Kamer**, view **Debatten**, lists the public meetings of the coming three
weeks from the agenda of the Tweede Kamer, with a button per meeting. It runs
the same code as the reaction, so the same refusals and the same guard against
a second channel apply. Whoever starts it there is added to the channel if
their Mattermost account is linked.

### Announcing a debate in the channels of an initiatief

Not every debate needs a channel of its own. On the **Signalen** tab of an
initiatief, the card **Debatten** searches the same agenda and announces a
meeting in the channels of that initiatief where "Kamerstuk-alerts" is on: one message with
the subject, the time and the committee. On the morning of the debate (from
07:00) the meeting is read again and the same channels get a reminder, or the
news that it was cancelled or moved. A debate that was moved to a new date is
followed there, and reminded of on the new day.

A channel that is linked for something else, such as news from the press,
gets none of this: the switch says what a channel is for. With no such
channel the debate is still listed, and the page says nothing was posted.
Taking a debate off the list stops the reminder; what was posted stays.

Announcing and taking off need contributor on the initiatief; a viewer sees
the list and nothing to press.

An alert about a meeting that is still to come (a convocatie, or the agenda
of a procedurevergadering) is posted with a megaphone reaction. Pressing it
puts that meeting on the list of the initiatief the channel hangs on. Nothing
new goes into the channel, since the alert already is the announcement: the
bot answers in the thread, and the reminder follows on the morning of the
meeting, in that channel only. Pressed in a second channel of the same
initiatief, or announced on the tab afterwards, the meeting goes to all its
channels. Anyone in the channel may press, like the headphones.

Every alert ends with one line that says what the reactions under it do, and
names only the ones that are there: the cross for "not relevant", the
headphones and the megaphone where they apply.

### Channel creation rights

Mattermost checks one permission for creating the channel,
`create_public_channel`, on the team the channel is created in. Header and
purpose travel with the create call, and pinning a post needs only channel
membership, so nothing else has to be granted.

`create_public_channel` is part of the default role of every team member
("All Members"), bots included. A server refuses only when an administrator
removed it, either system-wide or in a team that has its own permission
scheme, or when the bot is not a member of the team. So check first:

```
GET /api/admin/mattermost-channel-rights
```

That asks Mattermost which permissions the bot holds and answers per team.
How to read the answer:

- **The team is missing from the list, or the list is empty.** The bot is not
  a member of that team. Add it to the team first.
- **`can_create_public_channel` is `false`.** A Mattermost system
  administrator opens **System Console > User Management > Permissions**,
  picks the scheme that applies to the team, and enables **Manage Public
  Channels > Create Channels** under All Members. This gives the right to
  every team member. Making the bot a Team Admin does not help by itself:
  that role holds the permission only if it was ticked there as well.
- **A 503.** The question could not be answered: Mattermost is disabled,
  unreachable or misconfigured. That is not the same as "no".

### Channel archiving rights

A debate channel is archived once the debate is 30 days ago and no person
has said anything in it for 14. Posts of bots, system messages (someone
leaving) and deleted posts do not count. For that Mattermost checks `delete_public_channel` on
the channel. By default every member of a channel holds it: it sits in the
All Members role (`channel_user`), not in Channel Admins.

Many servers untick it there, so that ordinary users cannot archive
channels. The worker then logs `Debatkanaal <id> niet gearchiveerd: de bot
mag dit kanaal niet sluiten` once a day per channel, and says nothing in the
channel. The bot created the debate channels and is their Channel Admin, so
the right can go to that role alone: a system administrator opens **System
Console > User Management > Permissions**, picks the scheme that applies to
the team, and enables **Manage Public Channels > Archive Channels** under
Channel Administrators. All Members can stay as it is. The worker picks the
channel up within a day.

## Architecture

```
Bouwmeester Frontend  →  Bouwmeester API  →  Mattermost API
                                ↑                   ↓
                          Worker (poller)    Bot DMs (link codes)
                                ↑                   ↓
                          Mattermost API  ←  Slash commands/actions
```

- **Notification mirror**: When a notification is created in Bouwmeester, it's also sent as a Mattermost DM (or channel post for broadcasts)
- **Account linking**: Users link via a short-lived code (generated in Bouwmeester, sent as DM to bot)
- **Slash commands**: `/bouwmeester taken|zoek|status|help` — processed by the backend
- **Interactive buttons**: "Bekijken" (deep link) and "Taak afronden" (completes via API)
