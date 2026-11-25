# MIDI performance input

In **Live stage → MIDI controller**, click **Connect MIDI** and choose an input. The browser may show a permission prompt. Prism Stage requests plain MIDI input with System Exclusive disabled. Opening the studio or expanding the panel does not request access.

Each action has a **Learn** button. Choose Learn, then move the hardware control. For **Intensity**, **Scale**, **Motion** and **Hue**, move a continuous controller. Its 7-bit value maps directly from 0–127 to 0–1. For **Next cue**, **Previous cue**, **Blackout** and **Play / pause**, press a note pad or use a CC switch. The learning event assigns the control without performing the action.

A note triggers once on press. Note Off and Note On with velocity zero release it. A CC switch triggers when it crosses from below 64 to 64 or higher. Holding a pad or sending repeated high CC values does not repeat the action. Release the switch before its next press. Channel-mode messages such as All Notes Off clear relevant held notes and cannot become mappings.

Mappings include the selected input's browser device ID, the MIDI channel, message kind and control or note number. Learning an address for a new action transfers that address to the new mapping. **Clear** removes one assignment. Learning can be canceled. Mappings and the selected input are stored in the browser on this origin. An unavailable browser store leaves them active for the current session.

**Disconnect MIDI** releases the input. After reconnecting within a session, the selected device resumes when its original ID reappears. Another device with a different ID needs its own selection and mappings. Reloading the studio always requires a new Connect click. A browser with Web MIDI support and a secure context such as localhost or HTTPS is required. [W3C Web MIDI API](https://www.w3.org/TR/webmidi/)

## Verification

Run `node --test tests/midi.test.mjs`. The tests use synthetic MIDI bytes and simulated browser ports. They cover input and channel isolation, learning, continuous values, press/release behavior, controller reset, reassignment, stored mapping validation, permission denial, hot-plug, late permission grants, stale port opens and disposal. Physical controller drivers, operating-system permission prompts, interactive latency and device-ID stability across OS restarts require an installation check.

A headless Chrome check mounted the Live stage with an emulated MIDI input. Connecting requested access once with `sysex: false`. A learned note changed the stage blackout state, and another Note On while held left that state unchanged. After reload, the page waited for Connect and restored the saved CC mapping and simulated device selection.

## Drive the cue list with a show clock

The selected input also accepts MIDI Time Code quarter frames. In **Cue list → Show clock**, set the show's start address and enable **Follow MIDI timecode**. MIDI Learn and the timecode reader share the port. [Show clock and cue positioning](cue-performance.md)
