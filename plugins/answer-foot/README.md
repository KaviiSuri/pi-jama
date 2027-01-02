# Answer actions

Pi keeps only the first replacement for `AnswerFoot`. This plugin owns that replacement. Oddship supplies an optional wrapper that renders cards and calls Pi’s built-in footer. Voice supplies an optional button beside Quote. Neither plugin has to be installed for the other to work.

## Updating an existing Pi

End calls first. From the updated pi-jama checkout, run `bin/oddship` **before** `bin/pi-roam apply`, then reload the page. The third patch moves Oddship off the shared token. If the script reports unexpected changes, stop and preserve them. Applying only pi-jama while the old Oddship replacement is registered can still hide the speaker.

## Regression check

Test with both `oddship.genui` and `badlogic.voice` loaded. Testing Voice in isolation misses a competing footer.

1. Open a completed reply in an older chat. With the pointer outside the reply, expect Copy, Quote (when available), a speaker and the timestamp. At a narrow width the speaker must still be visible. A code-only reply or unavailable speech service leaves the speaker disabled, not missing.
2. Check a reply containing a GenUI card. Expect the card and exactly one footer with the same actions.
3. With simulated speech and a synthetic mic, start Voice. While the agent is speaking, press Read aloud. Expect Pause and Stop reading, one live mic track, and no new turn. Stop reading and confirm the speaker returns. Repeat in Dictate, which must not read automatically.
