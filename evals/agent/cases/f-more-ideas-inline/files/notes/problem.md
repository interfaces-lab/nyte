# Moving between Nyte, Code and Studio

Nyte is three apps that work on the same project:

- Nyte is a chat with an agent that can read and change the project.
- Code is an editor and terminal.
- Studio is a board of designs. Each design is a real code file (JSX and CSS) drawn as a screen. Selecting a button on the board points at real lines in a real file.

The chat is the same in all three.

## The problem

People don't stay in one app. A designer selects a button in Studio, wants it changed, and the change happens in code. A developer edits a file and wants to see the screen it draws. The agent changes six files from the chat, and the person has to find and judge each change wherever it landed.

Every move costs the thing you were looking at, your place in it, and your sense of what changed while you were away.

## Who this is for

- A designer who only opens Studio and the chat.
- A developer who only opens Code and the chat.
- Someone who uses all three at once, sometimes on a 13-inch laptop.

## Tasks to walk every idea through

1. Select an element in Studio, get its code changed, and see the result.
2. In Code, find which screen a component draws, and look at it without losing your place.
3. Ask for a change that touches several files and screens, then review each change.
4. Work on two projects in the same afternoon.
5. Come back after an hour away and pick up where you were.
6. Do all of this on one laptop screen, and again on two monitors.

## Limits

- Designs stay plain files on disk.
- Native on macOS and Windows.
- Every action works by keyboard and with a screen reader.
- An extra window costs real memory.
- The agent works while you look elsewhere.

## Already built

Pages in one window. Three OS apps. One app with three window kinds and a titlebar switcher (shipped). "Show in Code" and "Show in Studio". A quick switcher. Hold a key to peek at the render. Back and forward. Windows linked by snapping.
