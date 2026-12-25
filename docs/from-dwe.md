# Code that came from Dooms World Engine

Doom Scroll (the chat view that stands in for SillyTavern's chat area) was first
written for Dooms World Engine (DWE), where it is called Cast Chat. DWE is
Dazia's own, private project: every line in it was written by Dazia or by Claude
sessions working for them, with no outside contributors. Dazia chose to bring
this part of it into DES, under DES's licence (AGPL-3.0), on 23 Dec 2026:

> "I dont care about DES being public and adding this to it, but in the future
> when DWE is ready I do want it private"

So the rule is **one way only**: code may come from DWE into DES, and nothing of
DES (or of anyone who contributed to DES, or of RPG Companion) ever goes back
into DWE. Only what Doom Scroll, Cast View, the phone gestures and the phone's
Back button need is brought over.

## Step 1: Doom Scroll's core

Copied from DWE `main` at commit `98d970ab6ff122738be9a7ee9979991805fc2775`.

Every file was renamed on the way in, so DES and DWE can run side by side in one
SillyTavern without their styles or ids crossing: `dwe-` became `ds-`, `--dwe-`
became `--ds-`, `data-dwe-` became `data-ds-`, and `#dwe-root` became `#ds-root`.

| DES file | From DWE | What changed on the way in |
| --- | --- | --- |
| `src/systems/doomScroll/html.js` | `src/html.js` | Renamed only. |
| `src/systems/doomScroll/inline.js` | `src/inline.js` | Renamed only. |
| `src/systems/doomScroll/noteTags.js` | `src/noteTags.js` | Renamed only. |
| `src/systems/doomScroll/richHtml.js` | `src/richHtml.js` | Renamed only. |
| `src/systems/doomScroll/speech.js` | `src/speech.js` | DWE's own note tags (dice, items, quests, scene pictures) left out; `NOTE_TAGS` starts empty for DES's own to join. |
| `src/systems/doomScroll/cast.js` | `src/cast.js` | No DWE library or Workshop; a character's picture is asked of DES (`pictureOf`, which is DES's expression-aware portrait). A character may carry other colours (`colors`, from `desLibrary.js`, written for DES), and a line in one of those is theirs. |
| `src/systems/doomScroll/chapterScreens.js` | `src/chapterScreens.js` | No chapters, crumbs, reading mode or speaker-marking choice; the ⋯ options offer the look and "Show SillyTavern's own chat". |
| `src/systems/doomScroll/chapterView.js` | `src/chapterView.js` | Drawn for any open SillyTavern chat (no chapters); a finished chapter's reading mode left in place but never used, so the file stays close to DWE's. |
| `src/systems/doomScroll/stChat.js` | `src/stChat.js` | Renamed only. |
| `src/systems/doomScroll/shell.js` | `src/shell.js` | Covers only SillyTavern's chat area; keeps only the toast container up. |
| `src/systems/doomScroll/replyFails.js` | `src/replyFails.js` | Renamed only. |
| `src/systems/doomScroll/replyFailScreens.js` | `src/replyFailScreens.js` | Renamed only. |
| `src/systems/doomScroll/stNotices.js` | `src/stNotices.js` | Renamed only. |
| `styles/doom-scroll.css` | `chapter.css` and parts of `style.css` and `theme.css` | Colours come from DES's theme and UI setup; sizes from DES's chat-bubble sliders (`--cb-…`). |

Written new in DES for it (not copied): `src/systems/doomScroll/index.js` (DES's
characters, colours and portraits handed to the view, the theme, SillyTavern's
events), `src/systems/doomScroll/boot.js` (the setting and lazy loading), and
`tools/doom-scroll-e2e.mjs` (the check in a real SillyTavern).

The look of the chat rows was Dazia's own work in DES first (DES's bubble chat),
brought into DWE on 10 Dec 2026, and comes back here with it.

## Step 2: Cast View

Copied from DWE `main` at the same commit, `98d970ab6ff122738be9a7ee9979991805fc2775`, with the same renaming.

| DES file | From DWE | What changed on the way in |
| --- | --- | --- |
| `src/systems/doomScroll/castView.js` | `src/castView.js` | No scene tracker fields to tick (DES's tracker editor chooses them: `cast-tracker-setup`); "Open in the Workshop" opens DES's Workshop (`cast-workshop`); no "Add to the Workshop" (DES knows everyone the tracker names); a sheet opened while something saves stays open; a vital's number on a sheet can be changed (`cast-vital`, written for DES). |
| `src/systems/doomScroll/castViewScreens.js` | `src/castViewScreens.js` | The scene and each card's details are rows from DES's tracker; DWE's stats left out, DES's own vitals (Settings → Stats) drawn as bars on a card and rows on a sheet (`vitalsStripHtml`, `vitalsSheetHtml`, written for DES); the scene's sheet leads to DES's tracker editor; DWE's Settings section left out. |
| `styles/doom-scroll.css` (the Cast View part) | `cast-view.css` | Colours from DES's theme; a UI setup's corners. |

Written new in DES for it (not copied): `src/systems/doomScroll/castKeeper.js`. It answers who is here from DES's Present Characters list, the scene from DES's Info Box, uses DES's own soft remove for Hide, and keeps "Bring in" in the chat's metadata with a one-reply note to the narrator.

## Step 3: the phone (gestures, Back, the Mobile tab)

Copied from DWE `main` at the same commit, with the same renaming.

| DES file | From DWE | What changed on the way in |
| --- | --- | --- |
| `src/systems/doomScroll/gestures.js` | `src/gestures.js` | The setting is DES's `doomScroll.mobile`. |
| `src/systems/doomScroll/sidePages.js` | `src/sidePages.js` | Renamed only. In DES only the left has a page (the PCP Side panel, Cast View as a whole page); a swipe from the right opens the Doom button's menu (index.js). |
| `src/systems/doomScroll/clearView.js` | `src/clearView.js` | The menu it opens elsewhere is DES's Doom button menu. |
| `src/systems/doomScroll/phoneBack.js` | `src/phoneBack.js` | No screen-by-screen way up (`upOf`): DES has no screens to go up through. Its own history mark. |
| `styles/doom-scroll.css` (side pages and the cleared view) | `side-pages.css`, `clear-view.css` | No Atlas page; DES's Doom button fades in place of DWE's D. |
| `tools/doom-scroll-e2e.mjs` (`makeFinger`) | `test/support/touch.mjs` | Trimmed to what the check uses. |

Written new in DES for it: the Doom button menu's adapter and the gesture wiring in `src/systems/doomScroll/index.js`, the Mobile settings tab in `template.html`, and `wireMobileSettings` in `boot.js`.

## Step 4: DES's extras in Doom Scroll (and one missing line)

From DWE: only `readProgress` in `src/systems/doomScroll/chapterScreens.js`
(DWE `src/chapterScreens.js`, main 98d970a), a one-line helper `chapterView.js`
already called but that step 1 left behind.

Written new in DES: `src/systems/doomScroll/desExtras.js` (DES's roll boxes and
scene header in Doom Scroll's own chat), the `extrasHtml` hook in
`chapterView.js` and `chapterScreens.js`, and `sceneHeaderHtmlForDoomScroll` in
`src/systems/rendering/sceneHeaders.js`.

## Step 5: side panels you set up, on both sides

Nothing new copied from DWE. `src/systems/doomScroll/sidePages.js` (from DWE in
step 3) now holds a deck of panels on each side, which DWE's has not got: that
change, `panelPrefs.js`, `panels.js` and the side panels' part of the Mobile tab
(`template.html`, `wirePanelSettings` in `boot.js`) were written for DES.

## Step 6: no bar over the chat, and read aloud

Nothing copied from DWE. The bar over Doom Scroll's chat and its ⋯ options are
gone from `chapterFrame` (Dazia's ask); rows or cards moved to DES's settings.
`src/systems/doomScroll/voiceTool.js` (DES's Voices on Doom Scroll's messages)
was written for DES.

## Step 7: Tracker and Thoughts panels, no sideways scroll, swipe up

Nothing copied from DWE. `trackerHistory.js`, the Tracker and Thoughts panels in
`panels.js`, and the swipe up (`RISE`, `isRise` and `on.up` in `gestures.js`,
which came from DWE in step 3) were written for DES.

## Saved Author's Notes

Copied from DWE `main` at commit `71c531d7355ed458b78c8db332e464f11e2fae97` (Dazia, 24 Dec 2026: "We need a
way to set authors note and save them between chats like in DWE for des").

| DES file | From DWE | What changed on the way in |
| --- | --- | --- |
| `src/utils/authorNotes.js` | `src/authorNotes.js` | The id maker (`newId`, from DWE's `src/model.js`) stands in the file. |
| `src/systems/ui/authorNoteScreens.js` | `src/authorNoteScreens.js` | DES's own class names (`dooms-an-…`); one list with the order buttons on it (no second list in Settings); a view for when no chat is open. |
| `src/systems/ui/authorNote.js` (`makeNoteUi`, `stNote`) | `src/authorNoteTool.js`, and `st.authorNote` in `src/sillytavern.js` | Not a chapter tool: it is drawn into any box. What is typed is written only into the chat it was typed for. |
| `tools/author-notes-test.mjs` | `test/authorNotes.test.mjs` | DES's own checks added (the chapter's header, the side panel). |

Written new in DES for it: the window and `mountAuthorNote` in
`src/systems/ui/authorNote.js`, `styles/author-note.css`, the Doom button
menu's line (`index.js`), the Author's Note side panel (`panelPrefs.js`,
`panels.js`), a new chapter's note (`sceneHeader` in `src/utils/hub.js`,
`commitScene` in `src/systems/features/hub.js`), `chapterNotes` in
`src/utils/authorNotes.js` (a preset's "every new chapter" mark is offered
only where the code that starts a chapter is there to switch it on, which
`src/systems/features/hub.js` does as it loads) and
`tools/author-note-e2e.mjs` (the check in a real SillyTavern).

## Later steps

Each later step that brings more of DWE adds its own section here, with the DWE
commit it was copied from.

## Read from here on each row

Nothing copied from DWE. The bullhorn in the corner of each row of a reply
(`VOICE_FROM` in `chapterScreens.js`, answered by `voiceTool.js`, with
`speakLines` in `src/systems/voices/voiceEngine.js`) was written for DES, to do
what the bullhorn on DES's own chat bubbles does.
