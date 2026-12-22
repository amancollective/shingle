# Contributing to Shingle

Thanks for helping. Shingle is for roofing and home-service companies who lose jobs to whoever calls back first. It texts homeowners in the company's name, so changes that keep it polite, honest about being automated and careful about prices are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Shingle uses only what comes with Node.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # the texts, booking, follow-ups and the public pages
npm run build   # after changing src/, copy it into the demo
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the dashboard, the quote page, the lead webhook, Twilio replies and the calendar feed. |
| `src/talk.js` | The questions it asks, and how it reads a homeowner's reply: numbers, yes or no, words, times and price questions. |
| `src/core.js` | Leads, texts, booking, reminders, estimate follow-ups, reports and the dashboard's routes. |
| `src/slots.js` | Free inspection times from your hours, and the iCal feed. |
| `src/pages.js` | The public quote page. Plain HTML that works without JavaScript. |
| `src/send.js` | Sending texts through Twilio, and checking that replies really came from Twilio. |
| `src/sim.js` | A made-up roofing company the week after a storm, for the demo and the tests. |
| `site/app/` | The dashboard. Also the demo. |
| `test/` | Tests using Node's built-in test runner. |

## Guidelines

- **Consent first.** Shingle texts only people who ticked the box or agreed on a call, and STOP ends it.
- **No made-up prices.** It quotes only ranges the owner wrote, and only when they turned that on.
- **A person is always one reply away.** Anything it doesn't understand goes to the owner.
- **No dependencies.** Shingle uses only Node.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
