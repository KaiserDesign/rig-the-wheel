# How every screen is built

The short rules this site's pages follow, so a new part looks like the rest without anyone deciding it again. The values live at the top of `public/style.css`; if the two ever differ, the stylesheet is right.

## Space

| Between | Gap |
|---|---|
| Things that belong together (a box and the line under it) | 8 px |
| Parts of one group | 14 px |
| Groups in a form (words · tags · sending) | 24 px |
| Sections of a page | 34 px |

- The same kind of gap has the same size, everywhere on a page. If one looks off, fix the group it is in, not that one gap.
- The page keeps some room at both sides, more on a wider screen (`--edges`).
- A thin line (`--hair`) separates sections and list items. A box is only for something that stands apart, like the settings or the chat.
- Every page keeps its width whatever is in it, and filtering a list never moves what is above it.

## Choices

- **On or off:** a switch, with its words to the right.
- **One of two:** two buttons side by side, both in sight.
- **One of three or more:** a menu.
- **Several at once:** checkboxes, or a menu of checkboxes when there are many.
- A setting that only matters because of another one sits under it, indented, and goes away with it.

## Buttons and links

- One orange (light look: gold) button per screen: the next step. Everything else is plain.
- 44 px high for a finger, 40 px with a mouse (`--key`); a box to type in is a little higher. Only the small tools on the desk and the small icons in a list are lower.
- A button that is off says why ("Host will spin"), in gray.
- Leaving the site, or a wheel someone is on, asks first.
- What belongs to one thing (a person, an item) opens at that thing, not in a box in the middle.

## Lists

- A line has two levels at most: the name with who it's from beside it, and one short line under it.
- A longer text shows one line and opens in place. Links and pictures are small icons.
- What is out of play folds away under the list, with the reason.
- A button says what it does ("Spin before everyone's ready"), not what it is.
- After it worked, the button can say so itself, instead of a message somewhere else.
- Links to other sites are green, or bold gold on blue. Links within the site are underlined.
- Deleting asks once more, in the same place.

## Words

- Short and plain. A light joke is welcome where nothing can go wrong, never in a warning.
- Gray (`--muted`) is for what can be skipped. What someone has to know isn't gray.
- What is private, and who can read it, is said right where it is chosen.
- The pixel face is only for numbers.

## Before it is called done

It fits 320 px wide, works on a phone and a computer, in both looks, and with the keyboard alone.
