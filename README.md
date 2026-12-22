<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="assets/brand/shingle-logo-on-light.svg">
    <img src="assets/brand/shingle-logo.svg" alt="Shingle" width="260">
  </picture>
</p>

<p align="center"><b>Answer every roofing lead before your competitor does.</b><br>Shingle texts new leads in seconds, asks the questions that matter for a repair, a replacement or an insurance claim, books the inspection and follows up on every estimate until there's a yes or no. It uses your own Twilio number. You host it.</p>

<p align="center">
  <a href="https://amancollective.github.io/shingle/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#lead-sources">Lead sources</a> ·
  <a href="#prices">Prices</a>
</p>

![Shingle's lead page for Jordan Miller, an insurance claim: texts sent at 7:02 PM asking what the job is, whether water is getting in and the address, two inspection times, and the booking for Wednesday at 12 PM, beside the answers, the leak flagged in red and a form to start estimate follow-ups.](docs/example.png)

## What it does

After a storm, a homeowner fills in three forms and books whoever calls back first. Your crew is on a roof, and last week's estimate never got a follow-up. Shingle handles the part in between:

1. **Texts back in seconds.** As soon as someone sends your quote form, or a lead arrives from your ads, Shingle texts them from your number: who you are, and what they need help with (repair, replacement or insurance claim).
2. **Asks the right questions.** Only the ones that fit the job: is water getting in, how old is the roof, have they called their insurer, and the address if the form didn't give it. A leak is flagged in red on the pipeline. You can change every question and add your own.
3. **Books the inspection.** It offers two times from your inspection hours, with travel time between, and books the one they pick. A reminder goes the evening before. Subscribe to the calendar feed to see inspections in Google Calendar or Outlook.
4. **Follows up estimates.** When you mark an estimate as sent, Shingle texts on day 2, 5 and 10 (you choose the days and the words). Any reply stops the follow-ups and puts the lead in front of you. A "yes" or "no" is noted for you to confirm.
5. **Shows where you stand.** A pipeline of New, Inspection booked, Estimate sent, Won and Lost, and a report by lead source: leads, inspections, estimates and won value.

**A person is always one reply away.** Anything Shingle doesn't understand, a question it shouldn't answer (such as a warranty claim), or a reply after booking goes to you under **Needs you**. Text them yourself from the dashboard and Shingle steps back until you hand over. If someone asks whether they're talking to a bot, it says it's automated.

**It's careful in your name.** Shingle texts only people who ticked the box on your form, agreed on a call, or came from a source that sends their consent. STOP ends all texts. Quiet hours (9 PM to 8 AM by default) hold nudges, reminders and follow-ups; only the first reply to a brand-new lead goes at night, because they're waiting for it, and you can turn that off.

**Tested how.** The questions, reading replies, booking, reminders, quiet hours, follow-ups, price answers, the quote page, the webhook and Twilio's signature check are tested in [test/](test/), with texts captured instead of sent. The Twilio request and signature are checked against the shapes in Twilio's documentation. **It hasn't been run against a real Twilio account yet.** Send yourself a lead first, and please [open an issue](https://github.com/amancollective/shingle/issues) with what you find.

[Try the demo](https://amancollective.github.io/shingle/app/). It runs the real code in your browser, with a made-up roofing company the week after a storm. Send the quote form as a homeowner, answer the texts yourself, book an inspection and start the follow-ups. Nothing is sent.

## Prices

Homeowners ask "how much?" Shingle never makes up a number. Under **Follow-ups and prices**:

- **Off (the default):** every price question gets "We give an exact price after the free inspection." You can change the words.
- **On:** for each kind of job, write a range, such as `$350 to $1,200` for repairs. When someone asks, they get that range and the same line about the inspection. A kind of job with no range written gets no number.

Then the question they were on is asked again, so the booking carries on.

## Install it

You need [Node.js](https://nodejs.org) 22 or newer. Shingle has no other dependencies.

**To try it on your own computer:**

```bash
git clone https://github.com/amancollective/shingle.git
cd shingle
npm start
```

Open [http://localhost:8080](http://localhost:8080). Without a password, the dashboard only answers on that computer.

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Set `SHINGLE_PUBLIC_URL` to the address Render gives you (or your own domain). Your leads are kept on a disk, which needs one of Render's paid plans. Sign in with the `SHINGLE_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t shingle .
docker run -d -p 8080:8080 -v shingle-data:/data \
  -e SHINGLE_PASSWORD='choose-a-long-password' \
  -e SHINGLE_PUBLIC_URL='https://leads.yourroofing.com' \
  shingle
```

Put it on `https` behind your usual proxy (set `SHINGLE_TRUST_PROXY=1` if the proxy is on another machine). Twilio and your lead sources need to reach it from the internet; the dashboard is behind your password.

## Texting

Enter your [Twilio](https://www.twilio.com) account SID, auth token and number (or messaging service SID) under **Settings**, then set your number's **A message comes in** webhook to `https://<your Shingle>/twilio/sms` (HTTP POST). Shingle checks Twilio's signature on every reply and turns away anything unsigned, so `SHINGLE_PUBLIC_URL` must match the address Twilio calls.

In the US and Canada, register your number for business texting (A2P 10DLC, or verify a toll-free number) first, or carriers may block your texts. **Check the rules where you are.** Laws on business texting (such as the TCPA in the US and CASL in Canada) depend on who you text and what consent you have. Shingle's consent box and STOP handling help, but they don't make every text allowed.

## Lead sources

| Source | How it connects |
| --- | --- |
| **Your quote page** | `https://<your Shingle>/quote`. A plain form with name, mobile, address, what's happening, and an unticked box to agree to texts. Link to it from your site, ads and yard signs; add `?source=flyer` to see which bring leads. |
| **Anything that can send a webhook** | Facebook lead ads, Google Ads lead forms or your website builder, directly or through [Zapier](https://zapier.com) or [Make](https://www.make.com). POST JSON to the address under **Settings** with `name`, `phone`, and optionally `address`, `message` and `source`. Send `"sms_consent": true` only when that form asked people to agree to texts. Without it, the lead is listed for you to call. |
| **Phone calls** | Add them under **Leads**, and tick the box if they agreed to texts. |

Shingle doesn't read leads from those services' accounts directly, and it doesn't make calls.

## Settings

| Setting | What it does |
| --- | --- |
| `SHINGLE_PASSWORD` | Your dashboard password. Needed on any server. Without it, the dashboard only answers on the computer Shingle runs on. |
| `SHINGLE_PUBLIC_URL` | The `https` address of Shingle, exactly as Twilio calls it. Needed to accept replies. |
| `SHINGLE_SECRET` | Optional. Encrypts the Twilio token and signs sign-ins. Set a long random value; without it Shingle makes one and keeps it in the data folder. |
| `SHINGLE_DATA_DIR` | Where your leads are kept. Default `./data`. |
| `SHINGLE_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

Inspection hours, quiet hours, reminders, questions, texts, follow-ups and price ranges are set in the dashboard.

**What's kept.** In the data folder, `shingle.json` holds your leads, their addresses, answers and texts, with the Twilio token encrypted. It's personal information about other people, so keep the folder private and back it up.

## Making changes

```bash
npm test        # the texts, booking, follow-ups and the public pages
npm run build   # copy src/ into the demo after you change it
```

See [CONTRIBUTING.md](CONTRIBUTING.md). The questions and texts Shingle starts with are in [src/talk.js](src/talk.js), and the follow-ups in [src/store.js](src/store.js).

## Want help?

Shingle is made by **Aman Dudeja**. If you'd like it set up for your company, with questions and follow-ups that fit how you sell, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Shingle is released under the [GNU Affero General Public Licence, version 3](LICENSE). If you offer a changed version to others as a service, you must share your changes under the same licence.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The demo's company, people and texts are made up. Twilio is a trademark of its owner; Shingle isn't made by Twilio or connected with it. The Shingle name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
