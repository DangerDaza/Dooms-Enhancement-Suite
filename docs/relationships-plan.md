# Relationships (branch Long-Shot-For-Love)

Dazia, 23 Dec 2026: "we need to implement a full on relationship tracker
feature to DES, it needs to be robust, and actually shape how characters
interact with eachother over time", and "if we need to change what is tracked
to make it work then we should". 24 Dec 2026: "relationship tracker can go on a
new branch copied from long shot called long shot for love".

On screen the word is **Relationships**. The code says `bonds`, because
`relationship` is already the tracker's one word toward the player.

## What a relationship is

- **One-way.** Mara toward Jack is one record, Jack toward Mara another.
- **Made of reasons.** Each reason is something that happened in a reply: who,
  toward whom, which feelings moved, and why. The feelings are the reasons
  added up on top of where the two started.
- **Six feelings.** Trust, affection and respect run from -10 to +10; attraction,
  fear and resentment from 0 to 10. Attraction starts switched off.
- **Slow.** A reply moves a feeling one step, two for "a moment that changes
  everything" (`| big`). From 6 upward a small moment in the same direction
  counts half. A reason marked `| passing` stops counting after 20 replies.
- **Never the player's own feelings.** Those are the player's to decide.
- **Only people DES knows**: the roster and whoever the tracker lists, found
  by name or alias (or a first or last name only one of them carries).

## How a change is recorded

No extra request. While relationships are on, the game master is asked to end
a reply with a hidden HTML comment when something truly changed:

```
<!--bonds
Mara -> Jack: trust -1, resentment +1 | he lied to her about the ledger
-->
```

A line with no reason is nothing. A tag (`<bonds>…</bonds>`) and square
brackets (`[BONDS: …]`) are read too. SillyTavern's chat and Doom Scroll both
leave an HTML comment out of what is shown.

## Where it is kept, and how a swipe undoes it

Nothing of the sum is stored. `getBonds()` reads the chat as it stands (each
reply's text as the version shown has it) and adds up. So another version of a
reply, an edit, a deleted message or a branch changes the relationships by
itself, and there is nothing to roll back or to drift.

Where a pair started is the one thing kept: `chat_metadata.dooms_bonds.start`.
With nothing kept there, a character's start toward the player is the
Workshop's relationship word for whoever is played (Lover, Friend, Ally, Enemy;
D234).

## What the game master is told

Two slots in the tracker's own message (`refreshDiceInjection`):

- `dooms-bonds-line`: one line for each one-way pair whose two people are both
  in the scene, in words with up to three reasons, never numbers. Toward the
  player first. Capped at 2,400 characters (about 600 tokens).
- `dooms-bonds-rules`: how to record a change. Most replies change nothing;
  feelings fall as readily as they rise.

## Where it shows

- The shelf's **Relationships** page, and the same page as a Doom Scroll side
  panel (new installs get it last on the right; an existing setup adds it in
  Settings › Mobile).
- In Doom Scroll, a small line under a reply that changed something.
- Settings › Stats › Relationships: the switch (off to start), what the AI is
  told and asked, which feelings.

## By hand (step 2)

The Workshop has a **Relationships** tab for each character: a slider for each
feeling toward each person, with its word and the story's reasons, someone to
add, and how the others feel about them (read only). It is not part of the
Workshop's draft: a relationship belongs to the open chat, so a feeling set
there is kept at once.

A feeling set by hand is kept as "this value, as of this message"
(`start[pair].values[feeling]` with `at[feeling]`): replies up to there no
longer move it, later ones do. Letting go (the round arrow) brings the story's
own sum back. Settings › Stats › Relationships also sets how fast feelings move
and when a passing thing fades.

## The read-back (step 3)

Off until switched on (Settings › Stats › Relationships, "Read back every few
replies"), because it costs a request. Every 12 replies, a moment after the
reply lands, one quiet request outside the chat reads the last 24 messages and
the pairs with something new, and writes one sentence for how each of those
pairs stands now (`start[pair].now`, with `nowAt`, the message it was written
after). The Relationships page has "Read back now" as well.

- The narrator is told the sentence with the feelings, and after it only the
  reasons that came since. That is the guard against drift in a long story.
- Feelings are not touched: they stay the sum of the story's own reasons.
- Nothing is written when the chat moved while it was read, or when the answer
  can't be read. A sentence written after messages that are gone again is left out.
- It shares DES's one line for background requests (`withBackgroundProfile`),
  so it never runs inside the tracker's or Canon's request; busy, it tries
  again a little later, three times at most.

## Into the next chapter (step 4)

Since the Atlas rework (D238) a scene is called a chapter on screen, and each
story keeps its own campaign and its own memory. Relationships ride that
memory, so they carry from chapter to chapter within one story and no further.
Below, "scene" is the code's word for a chapter.

Long Shot's scenes are chats of their own, and a fresh chat holds none of the
replies the sum was made from. So `dooms_bonds` is one of the stores a scene
carries (`HUB_KEYS`), and End scene (and "Before the scenes", the chat a world
began from) puts the chat's sum into the snapshot folded (`foldBonds`): each
pair's feelings as they stand become where the pair starts, with the sentence
for how they stand and up to four reasons in words (the moments that changed
everything and the newest that last; never a passing one). The next scene's
chat opens on that, the narrator is still told why, and the pages show
"From earlier chapters".

- A carried start is marked `carried`, so the Workshop's word is not laid over
  it a second time.
- Undo of End needs nothing: the chat that was ended is not changed.
- A relationship is kept by name, so one toward a player character stays
  theirs when another character is played; whoever is played now starts from
  the Workshop's word for them (D234).
- With relationships off at End, the snapshot keeps what it already had.

## Files

| File | What it holds |
| --- | --- |
| `src/utils/bonds.js` | Pure: the rules, the feelings and their words, the note and its reading, the adding up, the two prompt texts. |
| `src/systems/features/bonds.js` | Who is tracked, reading the chat, where pairs started, the slot builders. |
| `src/systems/ui/shelfPages.js` | `bondsPageHtml`. |
| `src/systems/ui/bondsPane.js` | The Workshop's Relationships tab. |
| `tools/bonds-test.mjs`, `tools/bonds-flow-test.mjs` | The checks; `tools/doom-scroll-e2e.mjs` has the step in a real SillyTavern. |

## Steps

1. The core: the note, the adding up, the two slots, the page, the line under a reply, the switch. Done.
2. The Workshop tab and feelings set by hand, pace settings. Done.
3. The read-back. Done.
4. Into the next scene. Done.
5. Later, not built: ties to the dice (a roll at a moment that could change everything) and to thresholds (something that unlocks when trust is deep).

## Chosen without Dazia's answer

Six feelings with attraction off; words and small bars, no numbers shown;
the player's own feelings not tracked; only characters DES knows; one step a
reply and two for a big moment; the old one-word relationship stays and the
portrait's emoji still uses it; off until switched on.

## Known gaps

- With Doom Scroll up on a wide screen there are no side panels: the Workshop's
  tab is the way to see a character's relationships there.
- A reply's old notes go out with the chat history, a few dozen tokens each.
- A group chat's other cards are tracked only when DES's roster knows them.
- End scene into a new scene was not played through in a real SillyTavern: the
  folding, the snapshot and the new chat's header are each tested apart.
- Not yet tried with a real model: whether a given model writes the note
  when it should, and only then.
