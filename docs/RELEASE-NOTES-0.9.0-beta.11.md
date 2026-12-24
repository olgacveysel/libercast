LiberCast 0.9.0-beta.11 is about finishing what was started: recordings that
are not cut short, channels that come back, and a promise about passwords that
is now kept. The programme guide is matched to channels in a new way.

## Fixed

- **Your Xtream password was in the local database in readable form.** Every
  channel row and the stream cache held the full address, which includes it.
  Playing never used what was stored. It is no longer written, and the first
  start after updating removes it from the existing file. That start can take a
  few seconds longer on a large catalogue. The file was readable only by your
  own user account.
- **The computer no longer goes to sleep during a recording or a download**, or
  in the 24 hours before a scheduled recording, as long as LiberCast is open. Closing a laptop's lid or choosing Sleep still works.
- **A live channel that the provider ends is opened again.** It used to stay on
  its last frame.
- **Channels no longer get another channel's programme guide.** Matching by name
  accepted names that were only similar. Now the name and the country have to
  agree, so some channels that showed a wrong guide will show none.
- **Programmes are no longer listed twice** when two sources have the same
  provider.
- **LiberCast no longer freezes after a guide refresh** on very large lists.
- **Channels are identified once.** This was announced in beta.8 and did not
  work. On accounts set to spend as few connections as possible, a channel now
  starts correctly from its second play.

## Improved

- **Sources without a guide use the guides of your other sources**, for the same
  channel in the same country. You can also pick such an entry by hand under
  Guide, Fix matching.
- A channel that has to be re-encoded is remembered for a month, so it no
  longer fails once every time LiberCast is started.
- Re-encoded channels no longer show stripes on movement when the broadcast is
  interlaced.

---

Windows, Linux AppImage and .deb. The files are not signed, so Windows will show
a SmartScreen warning. With the AppImage, install ffmpeg yourself.

Checksums are in `SHA256SUMS.txt`.
