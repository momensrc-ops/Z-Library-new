# Z-Library for Kindle (KUAL) — standalone, no KOReader

A KUAL extension in the same shape as **Daily Reads**: a small background daemon (`zlibraryd`, Go) plus a WAF page
that opens from KUAL or from the Home screen. It is a port of the **zlibrary.koplugin 1.0.65** menus, settings and API calls.

> **Status of this first version — please read.** The code was written from the plugin source and the Daily Reads
> package, but it has **not been compiled or run on a Kindle yet** (no Go toolchain or device was available when it
> was written). The ARM daemon binary is therefore **not included**: you build it once (below). Expect to report a few
> small bugs from the first real run; `/mnt/us/zlibrary/var/zlibraryd.log` is the first place to look.

## 1. Build the daemon (once)

Go 1.21 or newer, standard library only.

* **On a PC with Go:** `sh source/build.sh` — it writes `extensions/zlibrary/zlibrary/sbin/zlibraryd`.
* **Without Go:** put this whole folder in a GitHub repository; the workflow in `.github/workflows/build.yml` builds it
  (it also runs `go vet`, which will point at any compile error) and offers `zlibrary-kual.zip` as a download.

## 2. Install on the Kindle

1. Copy `extensions/zlibrary` to `/mnt/us/extensions/zlibrary` (so `menu.json` sits there).
2. KUAL → **Z-Library** → **Setup and maintenance** → **Install Z-Library** (once). Same mechanism as Daily Reads:
   copies daemon, WAF and scripts to `/mnt/us/zlibrary`, registers the WAF, starts the daemon.
3. KUAL → **Z-Library** → **Launch Z-Library**, then Settings → Account → *Set credentials*.

## 3. Where the plugin's functions went

| KOReader plugin | In this app |
| --- | --- |
| Settings → Set base URL / Auto-discover | **Z-Library link** (home, Settings, and automatically offered when a request fails with a dead/blocked server) |
| Settings → Set credentials / Verify | Settings → **Account** (sign in, verify + download quota, or paste `remix_userid`/`remix_userkey`) |
| Clear credentials / Clear user session | Account, and Advanced |
| Downloads → folder, author folders, categories | Settings → **Downloads** (folder, author folders, categories + sub-categories) |
| Ask to open after download | Replaced by **Ask for a category when downloading** (KOReader's "open book" has no meaning here); finished books show their path and appear on the Home screen once the Kindle indexes the folder |
| View settings (covers, items per page) | Settings → **View settings** |
| Search options (languages, formats, order) + Books/Articles | Settings → **Search options**, and shortcuts on the Search screen |
| Timeout settings | Settings → **Timeout settings** (same eight values and defaults) |
| Clear runtime / cover cache, detailed logging | Settings → **Advanced** |
| Search (+ recent searches) | **Search** |
| Recommended / Most popular | Tabs on the search screen; also straight from KUAL |
| My books: Favorites, Downloaded, Booklists | **My books** tabs; booklists open to their books; "Remove from downloaded" on Downloaded |
| Book details: Download, favorite, similar, description, comments, refresh | The book page |
| About | **About** |
| *(not in the plugin)* | **Downloads** screen: queue with progress, cancel, daily quota, files already on the Kindle with delete |

KUAL menu: Launch, Search, Recommended, Most popular, My books, Downloads, Settings open the page directly on that screen;
*Setup and maintenance* has Install, Auto-discover server (background), Home-screen launcher, Restart, Stop, Uninstall, Status.

**Left out on purpose:** "Check for updates / Notify about updates" (it updates a KOReader plugin folder; this app is
updated by replacing the KUAL folder and running Install again) and the KOReader gesture / keyboard shortcuts.

## 4. Notes

* **Default download folder:** `/mnt/us/documents/Z-Library`. Change it in Settings → Downloads. Which formats the
  Kindle can open depends on the firmware; AZW3, MOBI and PDF are the safe choices. Use Search options → formats to filter.
* **Credentials file (optional):** `/mnt/us/zlibrary/var/zlibrary_credentials.json` with any of
  `{"baseUrl":"","email":"","password":"","userId":"","userKey":""}` overrides the settings, like the plugin's `.lua` file.
* **Password storage:** like the plugin, the password is kept in plain text in `/mnt/us/zlibrary/var/settings.json`.
  A session (userid + userkey) can be used instead, so the password never has to be stored.
* **Blocked server / "refusing automated access":** use Z-Library link → Auto-discover. If every server refuses, the
  *User agent* in Advanced can be changed (default `zlibrary-kual/0.1.0 …`).
* **Cookie and download hosts:** the session cookie is sent only to the Z-Library domain (and its subdomains) when
  following a download link; if a mirror serves files from another domain and refuses them, tell me and it can be widened.
* Z-Library uses an **unofficial API** that can change at any time; please respect copyright law.

## 5. How it works (same as Daily Reads)

`zlibraryd` listens on `127.0.0.1:8743`. The page sends commands as image-beacon GETs to `/cmd`, then reads JSON the daemon
writes into `data/` (`status.json`, `settings.json`, `res.json` with the answer to the last command, `covers/…`).
Covers are fetched before a list is shown (at most ~8 s). The Oasis page-turn buttons work as in Daily Reads
(`var/keys.log` lists the codes if one does nothing).
