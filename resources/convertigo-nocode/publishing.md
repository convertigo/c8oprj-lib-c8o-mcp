# Publishing and the installed application

Read it before calling `nocode-form-publish` or `nocode-form-pwa-update`. Summary: `SKILL.md`, in this folder.

---

- Publish the revision the user checked: pass `rev` from `nocode-form-get` (`form._rev`) or from your last create, edit or update, with `confirm:true`. `conflict` means the form changed since that read: read it again and tell the user what changed before publishing. `invalid` lists blocking issues: fix them only if the user asked for fixes, else report them.
- Leave `access` out unless the user said who may answer. Use `anonymous` (anyone with the link answers without signing in) only when the user asked for such a link. It applies to the first publication only: on a republication, `access_change_not_supported` means the user changes access in No Code Studio (Share the application).
- `unauthorized`: C8Oforms publishes only for the owner of the form or an editor with the publication right; say so and do not retry. `error`: the form may be partly published; tell the user to check it in No Code Studio and do not retry.
- On success, give the published `version`, who may answer (`access`) and the `link`; a `newer_revision_published` warning means a save during the publication was published, so tell the user. Sharing with respondents is managed in No Code Studio; the installed application with `nocode-form-pwa-update` (below).

`nocode-form-pwa-update` changes the installed application of a published form (the progressive web app a user adds to a phone or a computer), as No Code Studio's screen to update the progressive web app does, with the same rights: the owner of the form or an editor with the publication right. Like publishing, it runs only on the user's request.

- Give only what the user asked to change, the rest keeps its value: `name` (45 characters at most), `shortName` (30, the name under the icon of a phone; about 12 show), `themeColor` (the bar of the application) and `backgroundColor` (the screen shown while it opens), colors as `#RRGGBB`.
- `icon` is a PNG or JPEG image in base64 or a data URL: the tool checks that it is one, under 2 MB, 48 to 4096 pixels a side; 512 x 512 is best, and a smaller or not square image answers a warning to tell the user. `iconColor` instead draws a plain square of that color. Send the image the user gave or one made as the user asked, never one they did not ask for.
- It republishes nothing: the published version, its answers and who may answer stay as they are. `not_published`: the form has no installed application before its first publication. `unauthorized`: say so and do not retry. `theme_color_of_application`: the application's main color (its settings, Styles) is the theme color it shows; tell the user.
- On success, tell the user what changed, with the `link` of the published application.
