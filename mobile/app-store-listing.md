# App Store listing (draft)

Copy these into App Store Connect. Read them through first: they are your statements to Apple.

## App information
- **Name:** ThruThePages
- **Subtitle:** Track your card collection
- **Primary category:** Reference
- **Secondary category:** Utilities
- **Support URL:** https://www.thruthepages.com/support
- **Privacy policy URL:** https://www.thruthepages.com/privacy
- **Copyright:** 2027 followed by your name or company

## Promotional text
Mark the cards you own, scan new ones with your camera and watch what your collection is worth.

## Keywords
tcg,trading cards,collector,binder,scanner,card value,prices,checklist,master set,psa,graded

## Description
ThruThePages keeps track of your trading card collection, set by set.

- Browse every era and set on a timeline
- Mark the cards you own, including extra copies
- Scan a card with your camera to find it and add it
- See raw prices by condition and recent PSA graded sale prices
- Follow the total value of your collection
- Filter any set to the cards you still need, and copy the list
- Sign in to see the same collection on your phone and on the web

Scanning needs an account and sends your photo to an AI service to identify the card. Prices are estimates and not every card has one.

ThruThePages is an unofficial fan app for Pokémon card collectors. It is not affiliated with, endorsed or sponsored by Nintendo, Creatures, GAME FREAK or The Pokémon Company.

## App Privacy answers
**Do you collect data?** Yes. **Is any of it used to track you?** No.

For every type below, answer **linked to the user** and **not used for tracking**.

| Data type | What it is here | Purpose |
|---|---|---|
| Identifiers → User ID | Username | App Functionality |
| User Content → Photos or Videos | Card photos sent to Anthropic to be read; not saved by the app | App Functionality |
| User Content → Other User Content | Collection, copies, conditions, starred sets | App Functionality |
| Usage Data → Product Interaction | Time in the app, last seen, scans and price lookups | Analytics, App Functionality |

Not collected: name, email, phone, location, contacts, purchases, browsing history, diagnostics, advertising data.

Declaring photos is the cautious answer, because Anthropic handles them under its own retention rules.

## Age rating
Answer **None** or **No** to every content question: no violence, mature themes, gambling, contests, messaging, user-posted content, ads or open web browsing. This should give the lowest rating.

## Export compliance
The app uses only standard encryption (HTTPS). `Info.plist` already says so.

## Notes for the reviewer
Put the test account's username and password in the sign-in fields, not in the notes.

> ThruThePages is an unofficial collection tracker. Sign in with the test account to collect cards. To try scanning, tap the camera button on the home screen and photograph any Pokémon card, or choose a photo of one. The app asks permission before the first photo is sent to Anthropic for identification. Account deletion is under Profile, then Delete account.

Attach a photo of a card to the notes, so the reviewer can test scanning without owning one.

## Screenshots
Apple asks for large iPhone screenshots. Suggested: the era timeline, a set with some cards collected, a price sheet, a scan result and the profile with a collection value.

## Still to do before submitting
- [ ] Set `CONTACT_EMAIL` on the server, so the support page has a way to reach you
- [ ] Create the reviewer's test account and give it a few cards
- [ ] Supply a sharp 1024×1024 icon
- [ ] Take the screenshots
