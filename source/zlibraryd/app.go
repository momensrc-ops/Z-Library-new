package main

import (
	"context"
	"encoding/json"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const version = "0.1.0"

const defaultUA = "zlibrary-kual/" + version + " (Kindle KUAL port of zlibrary.koplugin 1.0.65)"

type Category struct {
	Name string   `json:"name"`
	Subs []string `json:"subs"`
}

type Settings struct {
	BaseURL       string            `json:"base_url"`
	Email         string            `json:"email"`
	Password      string            `json:"password,omitempty"`
	UserID        string            `json:"user_id"`
	UserKey       string            `json:"user_key,omitempty"`
	Languages     []string          `json:"languages"`
	Extensions    []string          `json:"extensions"`
	Order         string            `json:"order"`
	ContentType   string            `json:"content_type"`
	CoverSearch   bool              `json:"cover_search"`
	CoverBrowse   bool              `json:"cover_browse"`
	SearchPerPage int               `json:"search_per_page"`
	BrowsePerPage int               `json:"browse_per_page"`
	DownloadDir   string            `json:"download_dir"`
	AskCategory   bool              `json:"ask_category"`
	AuthorFolders bool              `json:"author_folders"`
	Categories    []Category        `json:"categories"`
	Timeouts      map[string][2]int `json:"timeouts"`
	DetailedLog   bool              `json:"detailed_log"`
	FontSize      int               `json:"font_size"`
	UserAgent     string            `json:"user_agent"`
	InsecureTLS   bool              `json:"insecure_tls"`
	History       []string          `json:"history"`
	HasPassword   bool              `json:"has_password,omitempty"`
	HasSession    bool              `json:"has_session,omitempty"`
}

func defaultSettings() Settings {
	return Settings{ContentType: "book", CoverSearch: true, CoverBrowse: true, SearchPerPage: 6, BrowsePerPage: 6,
		DownloadDir: "/mnt/us/documents/Z-Library", FontSize: 3, Timeouts: map[string][2]int{}}
}

// Same defaults as the plugin (block timeout, total timeout in seconds; -1 = no total limit).
var defaultTimeouts = map[string][2]int{
	"login": {10, 15}, "search": {15, 15}, "details": {15, 15}, "recommended": {15, 30},
	"popular": {15, 30}, "download": {15, -1}, "cover": {5, 15}, "comments": {10, 15},
}

var seedURLs = []string{"https://z-lib.fo/", "https://library-oceania.sk/", "https://library-latin.sk/", "https://z-lib.fm/",
	"https://library-asia.sk/", "https://lib-africa.sk/", "https://z-library.do/", "https://z-lib.gd/", "https://1lib.sk/",
	"https://z-lib.gl/", "https://z-library.rs/", "https://z-lib.do/", "https://z-lib.gs/"}

// Override is the optional var/zlibrary_credentials.json (same fields as the plugin's .lua file).
type Override struct {
	BaseURL  string `json:"baseUrl"`
	Email    string `json:"email"`
	Password string `json:"password"`
	UserID   string `json:"userId"`
	UserKey  string `json:"userKey"`
}

type Status struct {
	Version    string `json:"version"`
	Base       string `json:"base"`
	LoggedIn   bool   `json:"logged_in"`
	Email      string `json:"email"`
	UserID     string `json:"user_id"`
	FromFile   bool   `json:"from_file"`
	Busy       bool   `json:"busy"`
	BusyMsg    string `json:"busy_msg"`
	Prog       string `json:"prog"`
	QuotaToday int    `json:"quota_today"`
	QuotaLimit int    `json:"quota_limit"`
	Downloads  []DL   `json:"downloads"`
	Now        int64  `json:"now"`
	Seq        int64  `json:"seq"`
}

type App struct {
	root, data string
	mu         sync.Mutex
	set        Settings
	ovr        Override
	httpc      httpClientHolder
	realBase   string
	blocked    map[string]bool
	loginMu    sync.Mutex
	jobMu      sync.Mutex
	cancelMu   sync.Mutex
	cancelFn   context.CancelFunc
	favIDs     map[string]bool
	favAt      time.Time
	quotaToday int
	quotaLimit int
	busy       bool
	busyMsg    string
	prog       string
	seq        int64
	dls        []*DL
	dlCh       chan *DL
	dlCancel   context.CancelFunc
}

func (a *App) path(parts ...string) string {
	return filepath.Join(append([]string{a.root}, parts...)...)
}

func (a *App) writeJSON(p string, v any) {
	b, err := json.Marshal(v)
	if err == nil {
		err = writeFileAtomic(p, b)
	}
	if err != nil {
		log.Printf("write %s: %v", p, err)
	}
}

func newApp(root string) *App {
	a := &App{root: root, data: filepath.Join(root, "data"), set: defaultSettings(),
		blocked: map[string]bool{}, dlCh: make(chan *DL, 64), quotaLimit: -1, quotaToday: -1}
	os.MkdirAll(filepath.Join(a.data, "covers"), 0o755)
	os.MkdirAll(a.path("var"), 0o755)
	readJSON(a.path("var", "settings.json"), &a.set)
	if a.set.Timeouts == nil {
		a.set.Timeouts = map[string][2]int{}
	}
	a.loadOverride()
	a.httpc.set(newClient(a.path("cacert.pem"), a.set.InsecureTLS))
	go a.dlWorker()
	return a
}

func (a *App) loadOverride() {
	var o Override
	a.mu.Lock()
	defer a.mu.Unlock()
	a.ovr = Override{}
	if readJSON(a.path("var", "zlibrary_credentials.json"), &o) {
		a.ovr = o
	}
}

// effective is the settings with the credentials file laid over them.
func (a *App) effective() Settings {
	a.mu.Lock()
	defer a.mu.Unlock()
	s := a.set
	if a.ovr.BaseURL != "" {
		s.BaseURL = a.ovr.BaseURL
	}
	if a.ovr.Email != "" {
		s.Email = a.ovr.Email
	}
	if a.ovr.Password != "" {
		s.Password = a.ovr.Password
	}
	if a.ovr.UserID != "" && a.ovr.UserKey != "" {
		s.UserID, s.UserKey = a.ovr.UserID, a.ovr.UserKey
	}
	return s
}

func (a *App) baseURL() string {
	a.mu.Lock()
	rb := a.realBase
	a.mu.Unlock()
	if rb != "" {
		return rb
	}
	b := strings.TrimRight(a.effective().BaseURL, "/")
	if b == "" {
		b = strings.TrimRight(seedURLs[0], "/")
	}
	return b
}

func (a *App) setRealBase(b string) { a.mu.Lock(); a.realBase = b; a.mu.Unlock(); a.touch() }
func (a *App) markBlocked(b string) { a.mu.Lock(); a.blocked[b] = true; a.mu.Unlock() }

func (a *App) userAgent() string {
	if ua := a.effective().UserAgent; ua != "" {
		return ua
	}
	return defaultUA
}

func (a *App) timeout(key string) (time.Duration, time.Duration) {
	a.mu.Lock()
	t, ok := a.set.Timeouts[key]
	a.mu.Unlock()
	if !ok {
		t = defaultTimeouts[key]
	}
	blk, tot := time.Duration(t[0])*time.Second, time.Duration(t[1])*time.Second
	if t[1] <= 0 {
		tot = 0
	}
	return blk, tot
}

func (a *App) saveSettings() {
	a.mu.Lock()
	s := a.set
	a.mu.Unlock()
	a.writeJSON(a.path("var", "settings.json"), s)
	a.publishSettings()
	a.touch()
}

func (a *App) publishSettings() {
	s := a.effective()
	s.HasPassword = s.Password != ""
	s.HasSession = s.UserID != "" && s.UserKey != ""
	s.Password, s.UserKey = "", ""
	// The page also needs the timeouts as they stand, defaults filled in.
	t := map[string][2]int{}
	for k, v := range defaultTimeouts {
		t[k] = v
	}
	for k, v := range s.Timeouts {
		t[k] = v
	}
	s.Timeouts = t
	s.BaseURL = a.baseURL()
	a.writeJSON(filepath.Join(a.data, "settings.json"), s)
}

func (a *App) status() Status {
	eff := a.effective()
	a.mu.Lock()
	defer a.mu.Unlock()
	a.seq++
	st := Status{Version: version, Base: "", LoggedIn: eff.UserID != "" && eff.UserKey != "", Email: eff.Email,
		UserID: eff.UserID, FromFile: a.ovr.Email != "" || a.ovr.UserID != "" || a.ovr.BaseURL != "",
		Busy: a.busy, BusyMsg: a.busyMsg, Prog: a.prog, QuotaToday: a.quotaToday, QuotaLimit: a.quotaLimit,
		Now: time.Now().Unix(), Seq: a.seq}
	for _, d := range a.dls {
		st.Downloads = append(st.Downloads, *d)
	}
	if len(st.Downloads) > 12 {
		st.Downloads = st.Downloads[len(st.Downloads)-12:]
	}
	return st
}

func (a *App) touch() {
	st := a.status()
	st.Base = a.baseURL()
	a.writeJSON(filepath.Join(a.data, "status.json"), st)
}

func (a *App) publishAll() { a.publishSettings(); a.touch() }

func (a *App) setProg(s string) { a.mu.Lock(); a.prog = s; a.mu.Unlock(); a.touch() }

// ------------------------------------------------------------------ jobs

func (a *App) cancelCurrent() {
	a.cancelMu.Lock()
	if a.cancelFn != nil {
		a.cancelFn()
	}
	a.cancelMu.Unlock()
}

// job runs fn in the background and writes its result to data/res.json tagged with rid.
// supersede: a newer page navigation cancels the one still loading.
func (a *App) job(rid, op, msg string, supersede bool, fn func(ctx context.Context) R) string {
	if supersede {
		a.cancelCurrent()
	}
	go func() {
		a.jobMu.Lock()
		defer a.jobMu.Unlock()
		ctx, cancel := context.WithCancel(context.Background())
		a.cancelMu.Lock()
		a.cancelFn = cancel
		a.cancelMu.Unlock()
		a.mu.Lock()
		a.busy, a.busyMsg, a.prog = true, msg, ""
		a.mu.Unlock()
		a.touch()
		res := fn(ctx)
		cancel()
		a.mu.Lock()
		a.busy, a.busyMsg, a.prog = false, "", ""
		a.mu.Unlock()
		res["rid"], res["op"] = rid, op
		if _, ok := res["ok"]; !ok {
			res["ok"] = res["error"] == nil
		}
		a.writeJSON(filepath.Join(a.data, "res.json"), res)
		a.touch()
	}()
	return "started"
}

func fail(e *apiErr) R {
	if e.Code == "cancelled" {
		return R{"ok": false, "cancelled": true, "error": e.Msg, "code": e.Code}
	}
	return R{"ok": false, "error": e.Msg, "code": e.Code}
}

func merge(res R, e *apiErr) R {
	if e != nil {
		return fail(e)
	}
	res["ok"] = true
	return res
}

func (a *App) withCovers(ctx context.Context, res R, on bool) R {
	if on {
		if bs, ok := res["books"].([]Book); ok && ctx.Err() == nil {
			a.prefetchCovers(ctx, bs)
		}
	}
	return res
}

func (a *App) addHistory(q string) {
	q = strings.TrimSpace(q)
	if q == "" {
		return
	}
	a.mu.Lock()
	h := []string{q}
	for _, e := range a.set.History {
		if !strings.EqualFold(e, q) && len(h) < 10 {
			h = append(h, e)
		}
	}
	a.set.History = h
	a.mu.Unlock()
	a.saveSettings()
}

// ------------------------------------------------------------------ commands

func splitList(s string) []string {
	var out []string
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func (a *App) Handle(op string, q func(string) string) string {
	rid := q("rid")
	page := atoi(q("page"), 1)
	if page < 1 {
		page = 1
	}
	switch op {
	case "ping":
		return "pong"
	case "touch":
		a.publishAll()
		return "ok"
	case "cancel":
		a.cancelCurrent()
		return "ok"
	case "set":
		return a.setSetting(q("key"), q("value"))
	case "set_list":
		return a.setList(q("key"), q("value"))
	case "set_timeout":
		k := q("key")
		if _, ok := defaultTimeouts[k]; !ok {
			return "bad key"
		}
		a.mu.Lock()
		a.set.Timeouts[k] = [2]int{clamp(atoi(q("block"), 15), 3, 120), clampTotal(atoi(q("total"), 15))}
		a.mu.Unlock()
		a.saveSettings()
		return "ok"
	case "reset_timeouts":
		a.mu.Lock()
		a.set.Timeouts = map[string][2]int{}
		a.mu.Unlock()
		a.saveSettings()
		return "ok"
	case "set_base":
		u := strings.TrimRight(strings.TrimSpace(q("url")), "/")
		if u != "" && !strings.HasPrefix(u, "http") {
			u = "https://" + u
		}
		a.mu.Lock()
		a.set.BaseURL, a.realBase = u, ""
		a.mu.Unlock()
		a.saveSettings()
		return "ok"
	case "set_session":
		uid, key := strings.TrimSpace(q("userid")), strings.TrimSpace(q("userkey"))
		a.mu.Lock()
		a.set.UserID, a.set.UserKey = uid, key
		a.mu.Unlock()
		a.saveSettings()
		return "ok"
	case "clear_credentials":
		a.mu.Lock()
		a.set.Email, a.set.Password = "", ""
		a.mu.Unlock()
		a.saveSettings()
		return "ok"
	case "clear_session":
		a.mu.Lock()
		a.set.UserID, a.set.UserKey = "", ""
		a.mu.Unlock()
		a.saveSettings()
		return "ok"
	case "clear_cache":
		a.mu.Lock()
		a.realBase, a.favIDs, a.blocked = "", nil, map[string]bool{}
		a.mu.Unlock()
		os.Remove(a.path("var", "mirrors.json"))
		a.touch()
		return "ok"
	case "clear_covers":
		n, bytes := clearDir(filepath.Join(a.data, "covers"))
		a.writeJSON(filepath.Join(a.data, "res.json"), R{"rid": rid, "op": op, "ok": true, "count": n, "bytes": bytes})
		return "ok"
	case "cat_add", "cat_del", "sub_add", "sub_del":
		return a.editCategory(op, strings.TrimSpace(q("name")), strings.TrimSpace(q("sub")))
	case "history_del":
		a.mu.Lock()
		var h []string
		for _, e := range a.set.History {
			if !strings.EqualFold(e, q("q")) {
				h = append(h, e)
			}
		}
		a.set.History = h
		a.mu.Unlock()
		a.saveSettings()
		return "ok"
	case "history_clear":
		a.mu.Lock()
		a.set.History = nil
		a.mu.Unlock()
		a.saveSettings()
		return "ok"

	case "login":
		email, pass := strings.TrimSpace(q("email")), q("password")
		return a.job(rid, op, "Signing in...", false, func(ctx context.Context) R {
			if email == "" || pass == "" {
				return fail(newErr("auth", "Enter your email and password."))
			}
			if b := strings.TrimSpace(q("url")); b != "" {
				a.Handle("set_base", func(k string) string { return map[string]string{"url": b}[k] })
			}
			uid, key, e := a.login(ctx, email, pass)
			if e != nil {
				return fail(e)
			}
			a.mu.Lock()
			a.set.Email, a.set.Password, a.set.UserID, a.set.UserKey = email, pass, uid, key
			a.mu.Unlock()
			a.saveSettings()
			if t, l, e2 := a.quota(ctx); e2 == nil {
				return R{"ok": true, "user_id": uid, "quota_today": t, "quota_limit": l}
			}
			return R{"ok": true, "user_id": uid}
		})
	case "discover":
		apply := q("apply") == "1"
		return a.job(rid, op, "Looking for a working server...", false, func(ctx context.Context) R {
			return a.discover(ctx, apply)
		})
	case "verify":
		return a.job(rid, op, "Checking your account...", false, func(ctx context.Context) R {
			t, l, e := a.quota(ctx)
			if e != nil {
				return fail(e)
			}
			return R{"ok": true, "quota_today": t, "quota_limit": l}
		})
	case "quota":
		return a.job(rid, op, "Reading download quota...", false, func(ctx context.Context) R {
			t, l, e := a.quota(ctx)
			if e != nil {
				return fail(e)
			}
			return R{"ok": true, "quota_today": t, "quota_limit": l}
		})

	case "search":
		query := strings.TrimSpace(q("q"))
		return a.job(rid, op, "Searching...", true, func(ctx context.Context) R {
			if query == "" {
				return fail(newErr("api", "Type something to search for."))
			}
			if page == 1 {
				a.addHistory(query)
			}
			s := a.effective()
			ct := q("ctype")
			if ct == "" {
				ct = s.ContentType
			}
			res, e := a.search(ctx, query, page, ct, s.Languages, s.Extensions, s.Order)
			if e != nil {
				return fail(e)
			}
			res["ok"] = true
			return a.withCovers(ctx, res, s.CoverSearch)
		})
	case "popular":
		return a.job(rid, op, "Loading most popular...", true, func(ctx context.Context) R {
			s := a.effective()
			res, e := a.popular(ctx, page, s.Languages, s.Extensions)
			if e != nil {
				return fail(e)
			}
			res["ok"] = true
			return a.withCovers(ctx, res, s.CoverBrowse)
		})
	case "recommended":
		return a.job(rid, op, "Loading recommended...", true, func(ctx context.Context) R {
			res, e := a.recommended(ctx)
			if e != nil {
				return fail(e)
			}
			res["ok"] = true
			return a.withCovers(ctx, res, a.effective().CoverBrowse)
		})
	case "favorites":
		return a.job(rid, op, "Loading favorites...", true, func(ctx context.Context) R {
			res, e := a.favorites(ctx, page)
			if e != nil {
				return fail(e)
			}
			res["ok"] = true
			return a.withCovers(ctx, res, a.effective().CoverBrowse)
		})
	case "downloaded":
		return a.job(rid, op, "Loading downloads...", true, func(ctx context.Context) R {
			res, e := a.downloaded(ctx, page)
			if e != nil {
				return fail(e)
			}
			res["ok"] = true
			return a.withCovers(ctx, res, a.effective().CoverBrowse)
		})
	case "booklists":
		return a.job(rid, op, "Loading booklists...", true, func(ctx context.Context) R {
			return merge(a.booklists(ctx))
		})
	case "booklist":
		id := atoi(q("id"), 0)
		return a.job(rid, op, "Loading booklist...", true, func(ctx context.Context) R {
			res, e := a.booklistBooks(ctx, id, page)
			if e != nil {
				return fail(e)
			}
			res["ok"] = true
			return a.withCovers(ctx, res, a.effective().CoverBrowse)
		})
	case "details":
		id, hash := q("id"), q("hash")
		return a.job(rid, op, "Fetching book details...", true, func(ctx context.Context) R {
			res, e := a.details(ctx, id, hash)
			if e != nil {
				return fail(e)
			}
			b := res["book"].(Book)
			one := []Book{b}
			a.prefetchCovers(ctx, one)
			res["book"] = one[0]
			if ids, e2 := a.favIDSet(ctx, false); e2 == nil {
				res["fav"] = ids[id]
			}
			res["ok"] = true
			return res
		})
	case "similar":
		id, hash := q("id"), q("hash")
		return a.job(rid, op, "Finding similar books...", true, func(ctx context.Context) R {
			res, e := a.similar(ctx, id, hash)
			if e != nil {
				return fail(e)
			}
			res["ok"] = true
			return a.withCovers(ctx, res, a.effective().CoverBrowse)
		})
	case "comments":
		id := q("id")
		return a.job(rid, op, "Loading comments...", true, func(ctx context.Context) R {
			return merge(a.comments(ctx, id))
		})
	case "fav_add", "fav_del":
		id := q("id")
		return a.job(rid, op, "Updating favorites...", false, func(ctx context.Context) R {
			verb, def := "save", "Failed to add book to favorites"
			if op == "fav_del" {
				verb, def = "unsave", "Failed to remove book from favorites"
			}
			if e := a.favMutate(ctx, id, verb, def); e != nil {
				return fail(e)
			}
			a.mu.Lock()
			if a.favIDs != nil {
				if op == "fav_add" {
					a.favIDs[id] = true
				} else {
					delete(a.favIDs, id)
				}
			}
			a.mu.Unlock()
			return R{"ok": true, "id": id, "fav": op == "fav_add"}
		})
	case "dl_del":
		id := q("id")
		return a.job(rid, op, "Removing from downloaded...", false, func(ctx context.Context) R {
			if e := a.favMutate(ctx, id, "delete", "Failed to remove book from downloaded"); e != nil {
				return fail(e)
			}
			return R{"ok": true, "id": id}
		})

	case "download":
		a.enqueue(&DL{ID: q("id"), Hash: q("hash"), Title: q("title"), Author: q("author"), Format: q("format"),
			Cat: q("cat"), Sub: q("sub"), State: "queued"})
		return "queued"
	case "dl_cancel":
		a.cancelDownload(q("id"))
		return "ok"
	case "dl_clear":
		a.clearFinished()
		return "ok"
	case "local_scan":
		return a.job(rid, op, "Reading download folder...", false, func(ctx context.Context) R {
			return a.localScan()
		})
	case "local_delete":
		return a.localDelete(q("path"), rid)
	}
	return "unknown op"
}

func clampTotal(v int) int {
	if v < 0 {
		return -1
	}
	return clamp(v, 5, 600)
}

func truthy(s string) bool { return s == "1" || s == "true" || s == "on" }

func (a *App) setSetting(key, v string) string {
	a.mu.Lock()
	switch key {
	case "cover_search":
		a.set.CoverSearch = truthy(v)
	case "cover_browse":
		a.set.CoverBrowse = truthy(v)
	case "ask_category":
		a.set.AskCategory = truthy(v)
	case "author_folders":
		a.set.AuthorFolders = truthy(v)
	case "detailed_log":
		a.set.DetailedLog = truthy(v)
	case "insecure_tls":
		a.set.InsecureTLS = truthy(v)
		a.httpc.set(newClient(a.path("cacert.pem"), a.set.InsecureTLS))
	case "search_per_page":
		a.set.SearchPerPage = clamp(atoi(v, 6), 3, 12)
	case "browse_per_page":
		a.set.BrowsePerPage = clamp(atoi(v, 6), 3, 12)
	case "font_size":
		a.set.FontSize = clamp(atoi(v, 3), 1, 7)
	case "download_dir":
		v = strings.TrimRight(strings.TrimSpace(v), "/")
		if !strings.HasPrefix(v, "/") {
			a.mu.Unlock()
			return "folder must be an absolute path"
		}
		a.set.DownloadDir = v
	case "order":
		if v != "" && v != "titleA" && v != "filesizeA" {
			a.mu.Unlock()
			return "bad order"
		}
		a.set.Order = v
	case "content_type":
		if v == "article" {
			a.set.ContentType = "article"
		} else {
			a.set.ContentType = "book"
		}
	case "user_agent":
		a.set.UserAgent = strings.TrimSpace(v)
	default:
		a.mu.Unlock()
		return "unknown setting"
	}
	a.mu.Unlock()
	a.saveSettings()
	return "ok"
}

func (a *App) setList(key, v string) string {
	l := splitList(v)
	a.mu.Lock()
	switch key {
	case "languages":
		a.set.Languages = l
	case "extensions":
		a.set.Extensions = l
	default:
		a.mu.Unlock()
		return "unknown list"
	}
	a.mu.Unlock()
	a.saveSettings()
	return "ok"
}

func (a *App) editCategory(op, name, sub string) string {
	if name == "" {
		return "name needed"
	}
	a.mu.Lock()
	defer func() { a.mu.Unlock(); a.saveSettings() }()
	idx := -1
	for i, c := range a.set.Categories {
		if strings.EqualFold(c.Name, name) {
			idx = i
		}
	}
	switch op {
	case "cat_add":
		if idx < 0 {
			a.set.Categories = append(a.set.Categories, Category{Name: name})
		}
	case "cat_del":
		if idx >= 0 {
			a.set.Categories = append(a.set.Categories[:idx], a.set.Categories[idx+1:]...)
		}
	case "sub_add":
		if idx >= 0 && sub != "" {
			c := &a.set.Categories[idx]
			for _, s := range c.Subs {
				if strings.EqualFold(s, sub) {
					return "ok"
				}
			}
			c.Subs = append(c.Subs, sub)
		}
	case "sub_del":
		if idx >= 0 {
			c := &a.set.Categories[idx]
			var keep []string
			for _, s := range c.Subs {
				if !strings.EqualFold(s, sub) {
					keep = append(keep, s)
				}
			}
			c.Subs = keep
		}
	}
	return "ok"
}

func clearDir(dir string) (int, int64) {
	ents, _ := os.ReadDir(dir)
	n, total := 0, int64(0)
	for _, e := range ents {
		if e.IsDir() {
			continue
		}
		if info, err := e.Info(); err == nil {
			total += info.Size()
		}
		if os.Remove(filepath.Join(dir, e.Name())) == nil {
			n++
		}
	}
	return n, total
}

// ------------------------------------------------------------------ files on the Kindle

func (a *App) localScan() R {
	dir := a.effective().DownloadDir
	type f struct {
		Name  string `json:"name"`
		Path  string `json:"path"`
		Size  string `json:"size"`
		MTime int64  `json:"mtime"`
	}
	var files []f
	filepath.Walk(dir, func(p string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() || strings.HasSuffix(p, ".downloading") {
			return nil
		}
		rel, _ := filepath.Rel(dir, p)
		files = append(files, f{Name: info.Name(), Path: rel, Size: humanSize(info.Size()), MTime: info.ModTime().Unix()})
		return nil
	})
	sort.Slice(files, func(i, j int) bool { return files[i].MTime > files[j].MTime })
	if len(files) > 150 {
		files = files[:150]
	}
	return R{"ok": true, "files": files, "dir": dir}
}

func (a *App) localDelete(rel, rid string) string {
	dir := a.effective().DownloadDir
	p := filepath.Join(dir, filepath.Clean("/"+rel))
	if !strings.HasPrefix(p, dir+"/") {
		return "bad path"
	}
	res := R{"rid": rid, "op": "local_delete", "ok": true}
	if err := os.Remove(p); err != nil {
		res["ok"], res["error"] = false, err.Error()
	}
	a.writeJSON(filepath.Join(a.data, "res.json"), res)
	return "ok"
}
