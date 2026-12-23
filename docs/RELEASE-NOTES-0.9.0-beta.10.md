LiberCast 0.9.0-beta.10 is about the connections your account allows, and about
an app that finally counts them.

## Channels that played everywhere else and not here

"That stream could not be opened", on a channel another player opened happily.
Broadcast video is often sent so that each group of pictures leans on the one
before it, and tuning in partway means the first group leans on pictures you
never received. Other players carry on past that. The engine LiberCast is built
on stops dead, so those channels failed on most attempts and played on a lucky
one.

**When the player cannot decode a channel as sent, LiberCast now re-encodes it
and carries on.** You lose about two seconds the first time, and it uses more
processor while that channel plays.

Three faults around it made it worse, and are fixed too:

- A channel that stopped twice was struck off, even with no other source to
  try. The message appeared without anything having been attempted.
- Stops were counted over the whole sitting, so two hiccups an hour apart
  looked like a channel that had failed twice running.
- One hiccup could be counted as two.

When a channel really is refused, you now see the provider's reason.

## Linux: live channels play

The ffmpeg shipped in the Linux packages crashes on current distributions,
including Ubuntu 24.04, as soon as it is given a provider's address. LiberCast
now notices, and uses the ffmpeg your distribution provides. The `.deb`
installs it for you. **With the AppImage, install it yourself**, for example
`sudo apt install ffmpeg`.

On desktops running Wayland, now the default on Ubuntu, LiberCast could start
without ever showing its window. It shows it now, and it has its icon in the
menu.

## Recording no longer quietly costs you the picture

An IPTV account is sold by the connection, and most allow one or two. Playing a
channel spends one. Starting a recording spends another — and until now the two
had never heard of each other. On a tight account the app put itself over its
own limit, the provider dropped one of them, and what you saw was **the picture
freezing, or the sound sliding a minute behind**, two minutes after a recording
began, with nothing anywhere to connect the two.

Three things changed.

A recording no longer spends a connection on identifying the stream when there
is none to spare. It uses what an earlier play already found out; failing that,
it records into MPEG-TS, which carries any codec and survives being cut off, and
asks no questions. **On a two-connection account that is the difference between
three connections and two, which is the difference between working and not.**

What is open is now counted — playback, recordings and downloads together, per
source — and the number the provider reports is kept when your sources sync,
instead of being read once in Settings and thrown away.

And when a recording is going to contend anyway, it says so, on the recording
itself while it runs:

> This source allows one connection at a time, and the app is already using
> playback. Live playback may freeze or drift out of sync while this records.

Nothing is refused. A recording that declined to run because something was
playing would be a worse failure than a degraded picture, and the count only
covers this app — the same account open on a phone is a connection nothing here
can see. The warning says "may" and means it.

Settings → Account shows what your provider reports, if you want to know which
side of this you are on.

## Recordings keep every language

A recording took whatever audio track the provider happened to put first. On the
many channels carrying two or three languages that is routinely not the one you
were listening to: the player said English, the recording came back in the
original, and nothing joined the two. **Every audio track is now recorded**, and
the choice of language belongs to whoever plays it back. It costs under two
percent of the file.

## Cancelling a download cancels it

Cancelling used to delete the partial file, zero the byte count, and leave the
row behind at "cancelled" — a dead line with nothing to resume from and no
button but the one that deletes it. Every cancel left something to tidy up.
Pausing is what keeps a row and a file; cancelling now removes both.

## Under the floor

The diagnostics report lists what each source currently has open, so a frozen
picture and the recording that caused it appear on the same page.

---

Windows, Linux AppImage and .deb, all built by CI from the tag. Unsigned on
every platform: Windows will show SmartScreen, and Linux needs the AppImage
made executable.

Checksums are in `SHA256SUMS.txt` beside the downloads.
