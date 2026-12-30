# Device link

A Home Screen app may start without the browser's local storage. On the signed-out HTTPS page, paste a fresh **Sign in another device** link created by you on this Pi. Use the same hostname and port. The form navigates in place to Pi's existing one-time link handler. No changes to authentication, cookies or the app manifest.

To check: open a signed-out direct HTTPS page. A different host or an owner link should stay on the page with a hint. A fresh device link should open Pi. Close and reopen the installed app to verify the session persists.
