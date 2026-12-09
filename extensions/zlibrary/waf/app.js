/* Z-Library WAF - ES5 for Mesquite (old WebKit). Talks to zlibraryd over image beacons + JSON files. */
var APP_ID = "dev.zlibrary.app";
var BASE = "http://127.0.0.1:8743";
var FONT_SCALE = [0.8, 0.9, 1.0, 1.15, 1.3, 1.5, 1.75];
var LANG_PAGE = 8;

var S = {
    settings: { font_size: 3, search_per_page: 6, browse_per_page: 6, languages: [], extensions: [], categories: [], timeouts: {} },
    status: null,
    view: "home", stack: [],
    L: null,              // list context
    B: null,              // book context
    T: null,              // text context (description / comments)
    ov: null, ovStack: [],
    rid: 0, wait: null, beacon: 0,
    openTs: -1, navSeq: -1,
    rpage: 0, rpages: 1, rh: 100,
    toast: "", localFiles: null, localDir: "", lastDlSig: ""
};

var SEARCH_TABS = [["search", "Search"], ["popular", "Most popular"], ["recommended", "Recommended"]];
var BOOK_TABS = [["favorites", "Favorites"], ["downloaded", "Downloaded"], ["booklists", "Booklists"]];
var TAB_OP = { popular: "popular", recommended: "recommended", favorites: "favorites", downloaded: "downloaded", booklists: "booklists", booklist: "booklist", search: "search" };

/* ------------------------------------------------------------------ transport */

function cmd(op, params) {
    var q = "op=" + encodeURIComponent(op), k;
    if (params) {
        for (k in params) {
            if (params.hasOwnProperty(k)) { q += "&" + k + "=" + encodeURIComponent(params[k]); }
        }
    }
    S.beacon++;
    var img = new Image();
    img.src = BASE + "/cmd?" + q + "&n=" + new Date().getTime() + "_" + S.beacon;
    return true;
}

function xhrGet(url, cb) {
    var xhr = new XMLHttpRequest();
    try { xhr.open("GET", url, true); } catch (e) { cb(e); return; }
    xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) { return; }
        if ((xhr.status === 0 || xhr.status === 200) && xhr.responseText) { cb(null, xhr.responseText); }
        else { cb("HTTP " + xhr.status); }
    };
    try { xhr.send(null); } catch (e2) { cb(e2); }
}

function getJSON(path, cb) {
    var t = "?t=" + new Date().getTime();
    function parse(err, text) {
        if (err) { return false; }
        var v;
        try { v = JSON.parse(text); } catch (e) { return false; }
        cb(null, v);
        return true;
    }
    xhrGet("data/" + path + t, function (err, text) {
        if (parse(err, text)) { return; }
        xhrGet(BASE + "/data/" + path + t, function (err2, text2) {
            if (!parse(err2, text2)) { cb(err2 || "bad json"); }
        });
    });
}

function tapOn(el, fn) {
    if (!el) { return; }
    var locked = false;
    el.addEventListener("mousedown", function (ev) {
        if (locked) { return; }
        locked = true;
        if (ev && ev.preventDefault) { ev.preventDefault(); }
        setTimeout(function () { locked = false; }, 350);
        fn(ev);
    });
}

function tapDelegate(el, fn) {
    var locked = false;
    el.addEventListener("mousedown", function (ev) {
        var n = ev.target || ev.srcElement;
        while (n && n !== el) {
            if (n.getAttribute && n.getAttribute("data-act")) { break; }
            n = n.parentNode;
        }
        if (!n || n === el) { return; }
        var tag = n.tagName ? String(n.tagName).toLowerCase() : "";
        if (n.disabled || locked) { return; }
        locked = true;
        setTimeout(function () { locked = false; }, 350);
        if (tag !== "input" && tag !== "textarea" && ev.preventDefault) { ev.preventDefault(); }
        fn(n.getAttribute("data-act"), n);
    });
}

/* A request that produces a result: send, then poll res.json until it carries our rid. */
function request(op, params, cb) {
    var p = params || {}, rid = "r" + (++S.rid) + "_" + new Date().getTime();
    p.rid = rid;
    S.wait = { rid: rid, cb: cb, op: op, t0: new Date().getTime(), tries: 0 };
    setBusy(true);
    cmd(op, p);
    setTimeout(pollRes, 450);
}

function pollRes() {
    var w = S.wait;
    if (!w) { return; }
    getJSON("res.json", function (err, v) {
        if (S.wait !== w) { return; }
        if (!err && v && v.rid === w.rid) {
            S.wait = null;
            setBusy(false);
            if (v.cancelled) { return; }
            w.cb(v);
            return;
        }
        if (new Date().getTime() - w.t0 > 180000) {
            S.wait = null;
            setBusy(false);
            showError("No answer from the daemon. KUAL > Z-Library > Restart daemon.");
            return;
        }
        setTimeout(pollRes, 600);
    });
}

function setBusy(on) {
    var b = byId("busy");
    if (!on) { b.style.display = "none"; return; }
    var st = S.status, msg = (st && st.busy_msg) || "Working...";
    if (st && st.prog) { msg += " " + st.prog; }
    b.innerHTML = esc(msg) + ' <span class="mini">(tap to cancel)</span>';
    b.style.display = "block";
}

function showError(t) { setError(t ? esc(t) : ""); }

/* ------------------------------------------------------------------ helpers */

function setting(k) { return S.settings[k]; }
function inList(arr, v) { var i; for (i = 0; i < (arr || []).length; i++) { if (arr[i] === v) { return i; } } return -1; }
function fmtBytes(n) {
    if (!n || n < 0) { return "0 B"; }
    if (n < 1024) { return n + " B"; }
    if (n < 1048576) { return (n / 1024).toFixed(0) + " KB"; }
    return (n / 1048576).toFixed(1) + " MB";
}
function getDl(id) {
    var d = (S.status && S.status.downloads) || [], i, hit = null;
    for (i = 0; i < d.length; i++) { if (d[i].id === id) { hit = d[i]; } }
    return hit;
}
function isRTL(s) { return /[\u0590-\u08FF]/.test(s || ""); }
function perPage() { return S.L && S.L.group === "search" ? (setting("search_per_page") || 6) : (setting("browse_per_page") || 6); }
function coversOn() { return S.L && S.L.group === "search" ? setting("cover_search") : setting("cover_browse"); }

/* ------------------------------------------------------------------ navigation */

var TITLES = { home: "Z-Library", search: "Search", popular: "Most popular", recommended: "Recommended", favorites: "My books",
    downloaded: "My books", booklists: "My books", booklist: "Booklist", book: "Book", text: "", downloads: "Downloads" };

function go(view, ctx, noPush) {
    if (!noPush && S.view !== view) { S.stack.push({ view: S.view, L: S.L, B: S.B }); }
    S.view = view;
    render();
}

function goBack() {
    if (S.ov) { return; }
    if (S.view === "text") { showText(false); }
    var prev = S.stack.pop();
    if (!prev) { S.view = "home"; render(); return; }
    S.view = prev.view; S.L = prev.L; S.B = prev.B;
    render();
}

function goHome() {
    if (S.ov) { closeOverlay(); }
    showText(false);
    S.stack = []; S.view = "home"; render();
}

function showText(on) {
    byId("view-text").style.display = on ? "" : "none";
    byId("screen").style.display = on ? "none" : "";
    byId("pager").style.display = on ? "none" : "";
    byId("tabs").style.display = on ? "none" : "";
}

function render() {
    showError("");
    var v = S.view, t = TITLES[v] || "Z-Library";
    if (v === "search" || v === "popular" || v === "recommended" || v === "favorites" || v === "downloaded" || v === "booklists" || v === "booklist") {
        renderTabs();
        renderListScreen();
    } else {
        byId("tabs").innerHTML = "";
        byId("pager").innerHTML = "";
        if (v === "home") { renderHome(); }
        else if (v === "book") { renderBook(); }
        else if (v === "downloads") { renderDownloads(); }
        else if (v === "text") { renderText(); }
    }
    if (v === "booklist" && S.L && S.L.booklist) { t = S.L.booklist.name; }
    if (v === "search" && S.L && S.L.noSearchBox) { t = "Similar books"; }
    if (v !== "text") { showText(false); }
    byId("title").innerHTML = esc(t);
    byId("btn-back").style.visibility = v === "home" ? "hidden" : "visible";
    byId("btn-home").style.visibility = v === "home" ? "hidden" : "visible";
}

/* ------------------------------------------------------------------ home */

function accountLine() {
    var st = S.status;
    if (!st) { return "Starting..."; }
    var s = "Server: " + esc(st.base || "?") + "<br>";
    if (st.logged_in) {
        s += "Signed in" + (st.email ? " as " + esc(st.email) : "") + ".";
        if (st.quota_limit >= 0) { s += " Downloads today: " + st.quota_today + " / " + st.quota_limit + "."; }
    } else { s += "Not signed in - open Settings &gt; Account."; }
    return s;
}

function menuBtn(act, ic, label) {
    return '<button type="button" class="menu-btn" data-act="' + act + '"><span class="ic">' + ic + '</span>' + label + '</button>';
}

function renderHome() {
    byId("screen").innerHTML =
        menuBtn("m-search", "&#xF002;", "Search") +
        menuBtn("m-recommended", "&#xF005;", "Recommended") +
        menuBtn("m-popular", "&#xF091;", "Most popular") +
        menuBtn("m-mybooks", "&#xF02D;", "My books (favorites, downloaded, booklists)") +
        menuBtn("m-downloads", "&#xF019;", "Downloads") +
        menuBtn("m-link", "&#xF0C1;", "Z-Library link (server)") +
        menuBtn("m-settings", "&#xF013;", "Settings") +
        menuBtn("m-about", "&#xF05A;", "About") +
        '<div class="status-line" id="home-status">' + accountLine() + '</div>';
}

function homeAct(act) {
    if (act === "m-search") { openTab("search"); }
    else if (act === "m-recommended") { openTab("recommended"); }
    else if (act === "m-popular") { openTab("popular"); }
    else if (act === "m-mybooks") { openTab("favorites"); }
    else if (act === "m-downloads") { openDownloads(); }
    else if (act === "m-link") { openOverlay({ kind: "link", title: "Z-Library link" }); }
    else if (act === "m-settings") { openOverlay({ kind: "settings", title: "Settings" }); }
    else if (act === "m-about") { openOverlay({ kind: "about", title: "About" }); }
}

/* ------------------------------------------------------------------ lists */

function newList(tab) {
    var group = (tab === "favorites" || tab === "downloaded" || tab === "booklists" || tab === "booklist") ? "mybooks" : "search";
    return { tab: tab, group: group, books: [], page: 0, apiPage: 0, has_more: false, total: 0, q: "", loaded: false,
        ctype: setting("content_type") || "book", lists: [], booklist: null, note: "" };
}

function openTab(tab) {
    var keep = S.L && S.L.tab === tab ? S.L : null;
    var L = keep || newList(tab);
    S.L = L;
    if (S.view !== tab) { S.stack.push({ view: S.view, L: null, B: S.B }); }
    S.view = tab;
    render();
    if (!L.loaded && tab !== "search") { loadList(L, 1, false); }
}

function switchTab(tab) {
    if (S.L && S.L.tab === tab) { return; }
    var fresh = newList(tab);
    S.L = fresh;
    S.view = tab;
    render();
    if (tab !== "search") { loadList(fresh, 1, false); }
}

function renderTabs() {
    if (S.L && S.L.noSearchBox) { byId("tabs").innerHTML = ""; return; }
    var group = S.L && S.L.group === "mybooks" ? BOOK_TABS : SEARCH_TABS, h = "", i, cur = S.L ? S.L.tab : "";
    if (cur === "booklist") { cur = "booklists"; }
    for (i = 0; i < group.length; i++) {
        h += '<button type="button" data-act="tab:' + group[i][0] + '"' + (group[i][0] === cur ? ' class="on"' : '') + '>' + group[i][1] + '</button>';
    }
    byId("tabs").innerHTML = h;
}

function loadList(L, apiPage, append) {
    var op = TAB_OP[L.tab], params = { page: apiPage };
    if (L.tab === "search") { params.q = L.q; params.ctype = L.ctype; }
    if (L.tab === "booklist") { params.id = L.booklist.id; }
    showError("");
    request(op, params, function (v) {
        if (S.L !== L) { return; }
        if (!v.ok) { failDialog(v, function () { loadList(L, apiPage, append); }); return; }
        L.loaded = true;
        L.apiPage = apiPage;
        L.has_more = !!v.has_more;
        L.total = v.total || 0;
        L.note = v.filters_ignored ? "The server refused the filtered list; showing the unfiltered one." : "";
        if (L.tab === "booklists") { L.lists = v.lists || []; }
        else if (append) { L.books = L.books.concat(v.books || []); }
        else { L.books = v.books || []; L.page = 0; }
        if (append) { L.page++; }
        renderListScreen();
    });
}

function renderListScreen() {
    var L = S.L, h = "", i, pp, start, end, rows, b;
    if (!L) { return; }
    if (L.tab === "search" && !L.noSearchBox) {
        h += '<div class="searchbox"><input type="text" id="q" value="' + esc(L.q) + '"> <button type="button" data-act="do-search">Search</button></div>';
        h += '<div>' +
            '<button type="button" data-act="ctype">' + (L.ctype === "article" ? "Articles" : "Books") + '</button>' +
            '<button type="button" data-act="pick-langs">Languages (' + (S.settings.languages || []).length + ')</button>' +
            '<button type="button" data-act="pick-exts">Formats (' + (S.settings.extensions || []).length + ')</button>' +
            '<button type="button" data-act="pick-order">Order</button></div>';
    }
    if (L.note) { h += '<div class="hint">' + esc(L.note) + '</div>'; }
    if (L.tab === "booklists") {
        rows = L.lists;
        if (!L.loaded) { h += '<div class="empty">Loading...</div>'; }
        else if (!rows.length) { h += '<div class="empty">You have no booklists.</div>'; }
        for (i = 0; i < rows.length; i++) {
            h += '<div class="row" data-act="open-list" data-i="' + i + '"><div class="row-text"><div class="row-title">' + esc(rows[i].name) +
                '</div><div class="row-meta">' + (rows[i].count || 0) + ' books</div></div></div>';
        }
        byId("screen").innerHTML = h;
        byId("pager").innerHTML = "";
        return;
    }
    pp = perPage();
    start = L.page * pp;
    end = Math.min(L.books.length, start + pp);
    if (L.tab === "search" && !L.loaded && !L.books.length && !L.noSearchBox) {
        h += renderHistory();
    } else if (!L.books.length) {
        h += '<div class="empty">' + (L.loaded ? "Nothing found." : "Loading...") + '</div>';
    }
    for (i = start; i < end; i++) {
        b = L.books[i];
        h += bookRow(b, i);
    }
    byId("screen").innerHTML = h;
    var more = (end < L.books.length) || L.has_more;
    var pages = Math.max(1, Math.ceil(L.books.length / pp)) + (L.has_more ? "+" : "");
    byId("pager").innerHTML = L.books.length ?
        '<button type="button" data-act="lprev"' + (L.page <= 0 ? ' disabled' : '') + '><span class="ic">&#xF053;</span></button> ' +
        (L.page + 1) + ' / ' + pages + (L.total ? ' (' + L.total + ')' : '') +
        ' <button type="button" data-act="lnext"' + (more ? '' : ' disabled') + '><span class="ic">&#xF054;</span></button>' : "";
}

function renderHistory() {
    var h = setting("history") || [], i, s = "";
    if (!h.length) { return '<div class="empty">Type a title, author or ISBN and tap Search.</div>'; }
    s += '<div class="section-title">Recent searches</div>';
    for (i = 0; i < h.length; i++) {
        s += '<div class="hist" data-act="hist" data-i="' + i + '"><span class="x" data-act="hist-del" data-i="' + i + '">&#xF00D;</span>' + esc(h[i]) + '</div>';
    }
    s += '<button type="button" data-act="hist-clear">Clear history</button>';
    return s;
}

function bookRow(b, i) {
    var thumb = "";
    var rtl = isRTL(b.title);
    if (coversOn()) {
        thumb = '<div class="row-thumb">' + (b.cover_file ? '<img src="data/' + esc(b.cover_file) + '">' : '<span class="ph ic">&#xF02D;</span>') + '</div>';
    }
    var meta = [];
    if (b.format) { meta.push(b.format.toUpperCase()); } else if (b.ctype === "article") { meta.push("ARTICLE"); }
    if (b.size) { meta.push(b.size); }
    if (b.lang) { meta.push(b.lang); }
    if (b.year) { meta.push(b.year); }
    return '<div class="row' + (rtl ? ' row-rtl' : '') + '" data-act="open-book" data-i="' + i + '">' + thumb +
        '<div class="row-text"><div class="row-title">' + esc(b.title) + '</div><div class="row-meta">' + esc(b.author) +
        '</div><div class="row-meta">' + esc(meta.join(" \u00B7 ")) + '</div></div></div>';
}

function listPage(d) {
    var L = S.L, pp = perPage();
    if (!L || L.tab === "booklists") { return; }
    if (d < 0) { if (L.page > 0) { L.page--; renderListScreen(); } return; }
    if ((L.page + 1) * pp < L.books.length) { L.page++; renderListScreen(); return; }
    if (L.has_more) { loadList(L, L.apiPage + 1, true); }
}

function doSearch() {
    var L = S.L, el = byId("q");
    if (!L || L.tab !== "search") { return; }
    var q = el ? el.value.replace(/^\s+|\s+$/g, "") : L.q;
    if (!q) { showError("Type something to search for."); return; }
    L.q = q; L.books = []; L.page = 0; L.loaded = false; L.has_more = false; L.total = 0;
    if (el && el.blur) { el.blur(); }
    request("search", { q: q, page: 1, ctype: L.ctype }, function (v) {
        if (S.L !== L) { return; }
        if (!v.ok) { renderListScreen(); failDialog(v, doSearch); return; }
        L.loaded = true; L.apiPage = 1; L.books = v.books || []; L.has_more = !!v.has_more; L.total = v.total || 0;
        renderListScreen();
        loadSettingsFile();
    });
}

function listAct(act, n) {
    var i = parseInt(n.getAttribute("data-i"), 10), L = S.L;
    if (act.indexOf("tab:") === 0) { switchTab(act.substring(4)); }
    else if (act === "do-search") { doSearch(); }
    else if (act === "ctype") {
        L.ctype = L.ctype === "article" ? "book" : "article";
        cmd("set", { key: "content_type", value: L.ctype });
        S.settings.content_type = L.ctype;
        renderListScreen();
    }
    else if (act === "pick-langs") { openOverlay({ kind: "langs", title: "Search languages", page: 0 }); }
    else if (act === "pick-exts") { openOverlay({ kind: "exts", title: "Search formats" }); }
    else if (act === "pick-order") { openOverlay({ kind: "order", title: "Search order" }); }
    else if (act === "hist") { var h = setting("history") || []; if (h[i]) { L.q = h[i]; doSearch(); } }
    else if (act === "hist-del") { var hh = setting("history") || []; cmd("history_del", { q: hh[i] }); hh.splice(i, 1); renderListScreen(); }
    else if (act === "hist-clear") { cmd("history_clear"); S.settings.history = []; renderListScreen(); }
    else if (act === "lprev") { listPage(-1); }
    else if (act === "lnext") { listPage(1); }
    else if (act === "open-list") {
        var nl = newList("booklist");
        nl.booklist = L.lists[i];
        S.stack.push({ view: "booklists", L: L, B: S.B });
        S.L = nl; S.view = "booklist"; render();
        loadList(nl, 1, false);
    }
    else if (act === "open-book") { openBook(L.books[i]); }
}

/* ------------------------------------------------------------------ book */

function openBook(stub) {
    if (!stub) { return; }
    S.stack.push({ view: S.view, L: S.L, B: S.B });
    S.B = { stub: stub, book: stub, fav: null, full: false };
    S.view = "book";
    render();
    fetchBook();
}

function fetchBook() {
    var B = S.B;
    request("details", { id: B.stub.id, hash: B.stub.hash }, function (v) {
        if (S.B !== B) { return; }
        if (!v.ok) { failDialog(v, fetchBook); return; }
        B.book = v.book; B.full = true; B.fav = (v.fav === undefined ? null : v.fav);
        renderBook();
    });
}

function fact(label, val) { return val ? esc(label) + ': ' + esc(val) + '<br>' : ''; }

function renderBook() {
    var B = S.B, b, h, dl, fmt, label, from;
    if (!B) { return; }
    b = B.book;
    fmt = (b.format || B.stub.format || "").toUpperCase();
    h = '<div class="bk-top"><div class="bk-cover">' + (b.cover_file ? '<img src="data/' + esc(b.cover_file) + '">' : '<span class="ph">&#xF02D;</span>') + '</div>' +
        '<div class="bk-title"' + (isRTL(b.title) ? ' style="direction:rtl;text-align:right"' : '') + '>' + esc(b.title) + '</div>' +
        '<div class="bk-author">' + esc(b.author) + '</div><div class="bk-facts">' +
        fact("Year", b.year) + fact("Publisher", b.publisher) + fact("Series", b.series) + fact("Pages", b.pages) +
        fact("Language", b.lang) + fact("Format", fmt) + fact("Size", b.size) + fact("Rating", b.rating) + fact("ID", b.identifier) +
        '</div></div>';
    dl = getDl(b.id);
    if (dl && (dl.state === "queued" || dl.state === "link" || dl.state === "downloading")) {
        label = dl.state === "downloading" ? "Downloading... " + fmtBytes(dl.bytes) + (dl.total > 0 ? " / " + fmtBytes(dl.total) : "") : "Preparing download...";
        h += '<div class="bk-actions"><button type="button" data-act="b-dlcancel">' + label + ' (tap to cancel)</button>';
    } else if (dl && dl.state === "done") {
        h += '<div class="bk-actions"><button type="button" disabled>Saved: ' + esc(dl.path) + '</button>';
    } else {
        h += '<div class="bk-actions"><button type="button" data-act="b-download"><span class="ic">&#xF019;</span> ' + (fmt ? "Download (" + fmt + ")" : "Download book") + '</button>';
        if (dl && dl.state === "error") { h += '<div class="hint">' + esc(dl.error || "Download failed") + '</div>'; }
    }
    if (B.fav !== null) {
        h += '<button type="button" data-act="b-fav"><span class="ic">' + (B.fav ? "&#xF004;" : "&#xF08A;") + '</span> ' + (B.fav ? "Remove from favorites" : "Add to favorites") + '</button>';
    }
    h += '<button type="button" data-act="b-similar"><span class="ic">&#xF002;</span> More similar books</button>' +
        '<button type="button" data-act="b-desc"><span class="ic">&#xF02D;</span> Description</button>' +
        '<button type="button" data-act="b-comments"><span class="ic">&#xF0E5;</span> Comments</button>' +
        '<button type="button" data-act="b-refresh"><span class="ic">&#xF021;</span> Refresh</button>';
    from = S.stack.length ? S.stack[S.stack.length - 1] : null;
    if (from && from.L && from.L.tab === "downloaded") {
        h += '<button type="button" data-act="b-undl"><span class="ic">&#xF1F8;</span> Remove from downloaded list</button>';
    }
    h += '</div>';
    byId("screen").innerHTML = h;
}

function startDownload(cat, sub) {
    var b = S.B.book;
    cmd("download", { id: b.id, hash: b.hash || S.B.stub.hash, title: b.title, author: b.author, format: b.format || S.B.stub.format || "", cat: cat || "", sub: sub || "" });
    setTimeout(pollStatus, 800);
}

function bookAct(act) {
    var B = S.B, b = B.book;
    if (act === "b-download") {
        if (setting("ask_category") && (setting("categories") || []).length) { openOverlay({ kind: "catpick", title: "File into category" }); }
        else { startDownload("", ""); }
    }
    else if (act === "b-dlcancel") { cmd("dl_cancel", { id: b.id }); setTimeout(pollStatus, 600); }
    else if (act === "b-fav") {
        request(B.fav ? "fav_del" : "fav_add", { id: b.id }, function (v) {
            if (!v.ok) { failDialog(v, null); return; }
            B.fav = !!v.fav; renderBook();
        });
    }
    else if (act === "b-similar") {
        var L = newList("search");
        L.tab = "similar"; L.q = "";
        request("similar", { id: b.id, hash: b.hash || B.stub.hash }, function (v) {
            if (!v.ok) { failDialog(v, null); return; }
            L.tab = "search"; L.loaded = true; L.books = v.books || []; L.q = "";
            L.noSearchBox = true;
            S.stack.push({ view: "book", L: S.L, B: B });
            S.L = L; S.view = "search"; render();
            byId("title").innerHTML = "Similar books";
        });
    }
    else if (act === "b-desc") {
        showTextScreen("Description", b.description ? "<div>" + b.description + "</div>" : "<div>No description available</div>");
    }
    else if (act === "b-comments") {
        request("comments", { id: b.id }, function (v) {
            if (!v.ok) { failDialog(v, null); return; }
            var c = v.comments || [], i, s = "";
            if (!c.length) { s = "<div>No comments to display</div>"; }
            for (i = 0; i < c.length; i++) {
                s += '<div class="cm" style="margin-left:' + (c[i].depth * 1.2) + 'em"><b>' + esc(c[i].name) + (c[i].premium ? " \u2605" : "") + '</b><span class="d">' + esc(c[i].date) + '</span><div>' + esc(c[i].text) + '</div></div>';
            }
            showTextScreen("Comments", s);
        });
    }
    else if (act === "b-refresh") { B.full = false; fetchBook(); }
    else if (act === "b-undl") {
        request("dl_del", { id: b.id }, function (v) {
            if (!v.ok) { failDialog(v, null); return; }
            showError("");
            goBack();
            if (S.L && S.L.tab === "downloaded") { S.L.books = removeById(S.L.books, b.id); renderListScreen(); }
        });
    }
}

function removeById(arr, id) { var o = [], i; for (i = 0; i < arr.length; i++) { if (arr[i].id !== id) { o.push(arr[i]); } } return o; }

/* ------------------------------------------------------------------ text pages (description / comments) */

function baseFontPx() {
    var px = 16;
    try { px = parseFloat(window.getComputedStyle(document.body, null).fontSize) || 16; } catch (e) {}
    return px;
}

function showTextScreen(title, html) {
    S.stack.push({ view: S.view, L: S.L, B: S.B });
    S.view = "text";
    S.T = { title: title, html: html };
    render();
}

function renderText() {
    showText(true);
    byId("text-title").innerHTML = esc(S.T.title);
    byId("read-body").innerHTML = S.T.html;
    byId("read-body").className = "read-body" + (isRTL(S.T.html.replace(/<[^>]*>/g, "")) ? " read-rtl" : "");
    S.rpage = 0;
    layoutText(false);
}

function layoutText(keep) {
    var lvl = setting("font_size") || 3, px = Math.round(baseFontPx() * FONT_SCALE[lvl - 1]), lh = Math.round(px * 1.55);
    var body = byId("read-body"), rv = byId("read-view");
    body.style.fontSize = px + "px"; body.style.lineHeight = "1.55";
    var avail = (window.innerHeight || 1600) - rv.offsetTop - 90;
    var h = Math.max(lh * 4, Math.floor(avail / lh) * lh);
    rv.style.height = h + "px";
    S.rh = h;
    var total = body.offsetHeight || body.scrollHeight || h, ratio = keep ? S.rpage / Math.max(1, S.rpages) : 0;
    S.rpages = Math.max(1, Math.ceil(total / h));
    S.rpage = keep ? Math.min(S.rpages - 1, Math.floor(ratio * S.rpages + 0.0001)) : 0;
    textPageShow();
}

function textPageShow() {
    byId("read-view").scrollTop = S.rpage * S.rh;
    byId("read-pos").innerHTML = (S.rpage + 1) + " / " + S.rpages;
    byId("btn-prev-page").disabled = S.rpage <= 0;
    byId("btn-next-page").disabled = S.rpage >= S.rpages - 1;
}

function textPage(d) {
    var np = S.rpage + d;
    if (np < 0 || np >= S.rpages) { return; }
    S.rpage = np; textPageShow();
}

function changeFont(d) {
    var v = (setting("font_size") || 3) + d;
    if (v < 1 || v > FONT_SCALE.length) { return; }
    S.settings.font_size = v;
    cmd("set", { key: "font_size", value: v });
    layoutText(true);
}

/* ------------------------------------------------------------------ downloads screen */

function openDownloads() {
    if (S.view !== "downloads") { S.stack.push({ view: S.view, L: S.L, B: S.B }); }
    S.view = "downloads";
    S.localFiles = null;
    render();
    request("quota", {}, function (v) { if (S.view === "downloads") { renderDownloads(); } });
    request("local_scan", {}, function (v) {
        if (v.ok) { S.localFiles = v.files || []; S.localDir = v.dir || ""; }
        if (S.view === "downloads") { renderDownloads(); }
    });
}

function dlStateText(d) {
    if (d.state === "queued") { return "Waiting in the queue"; }
    if (d.state === "link") { return "Getting the download link..."; }
    if (d.state === "downloading") { return "Downloading " + fmtBytes(d.bytes) + (d.total > 0 ? " of " + fmtBytes(d.total) : ""); }
    if (d.state === "done") { return "Saved to " + d.path; }
    if (d.state === "cancelled") { return "Cancelled"; }
    return "Failed: " + (d.error || "unknown error");
}

function renderDownloads() {
    var st = S.status || {}, d = (st.downloads || []).slice(0).reverse(), i, h = "", f, active = false, pct;
    if (st.logged_in && st.quota_limit >= 0) { h += '<div class="box">Downloads today: ' + st.quota_today + ' of ' + st.quota_limit + '</div>'; }
    h += '<div class="section-title">This session</div>';
    if (!d.length) { h += '<div class="empty">No downloads yet. Open a book and tap Download.</div>'; }
    for (i = 0; i < d.length; i++) {
        h += '<div class="dl"><div class="dl-t">' + esc(d[i].title) + '</div><div class="dl-s">' + esc(dlStateText(d[i])) + '</div>';
        if (d[i].state === "downloading" && d[i].total > 0) {
            pct = Math.min(100, Math.round(d[i].bytes * 100 / d[i].total));
            h += '<div class="bar"><i style="width:' + pct + '%"></i></div>';
        }
        if (d[i].state === "queued" || d[i].state === "link" || d[i].state === "downloading") {
            active = true;
            h += '<button type="button" data-act="dl-cancel" data-id="' + esc(d[i].id) + '">Cancel</button>';
        }
        h += '</div>';
    }
    if (d.length) { h += '<button type="button" data-act="dl-clear">Clear finished</button>'; }
    h += '<div class="section-title">Files in ' + esc(S.localDir || setting("download_dir") || "") + '</div>';
    if (S.localFiles === null) { h += '<div class="empty">Reading folder...</div>'; }
    else if (!S.localFiles.length) { h += '<div class="empty">No files yet.</div>'; }
    else {
        for (i = 0; i < S.localFiles.length && i < 30; i++) {
            f = S.localFiles[i];
            h += '<div class="dl"><div class="dl-t">' + esc(f.path) + '</div><div class="dl-s">' + esc(f.size) +
                ' <button type="button" data-act="file-del" data-i="' + i + '">Delete</button></div></div>';
        }
        if (S.localFiles.length > 30) { h += '<div class="mini">Showing the 30 newest of ' + S.localFiles.length + '.</div>'; }
    }
    h += '<div class="hint">New books appear on the Kindle Home screen after it indexes the folder (a minute, or after a restart).</div>';
    byId("screen").innerHTML = h;
}

function dlAct(act, n) {
    var i = parseInt(n.getAttribute("data-i"), 10);
    if (act === "dl-cancel") { cmd("dl_cancel", { id: n.getAttribute("data-id") }); setTimeout(pollStatus, 600); }
    else if (act === "dl-clear") { cmd("dl_clear"); setTimeout(pollStatus, 500); }
    else if (act === "file-del") {
        var f = S.localFiles && S.localFiles[i];
        if (f) {
            openOverlay({ kind: "confirm", title: "Delete file?", text: f.path, yes: "file-del-yes", idx: i });
        }
    }
}

/* ------------------------------------------------------------------ overlay */

function openOverlay(o) {
    if (S.ov) { S.ovStack.push(S.ov); }
    S.ov = o;
    byId("overlay").style.display = "";
    renderOverlay();
}

function closeOverlay() {
    S.ov = null; S.ovStack = [];
    byId("overlay").style.display = "none";
}

function overlayBack() {
    if (S.ovStack.length) { S.ov = S.ovStack.pop(); renderOverlay(); }
    else { closeOverlay(); }
}

function replaceOverlay(o) { S.ov = o; renderOverlay(); }

function oBtn(act, label, extra) {
    return '<button type="button" data-act="' + act + '"' + (extra || '') + '>' + label + '</button> ';
}
function oMenu(act, label, sub) {
    return '<div class="pick" data-act="' + act + '">' + label + (sub ? ' <span class="mini">' + sub + '</span>' : '') + '</div>';
}
function oToggle(act, label, on) {
    return '<div class="pick" data-act="' + act + '"><span class="chk ic">' + (on ? "&#xF046;" : "&#xF096;") + '</span>' + label + '</div>';
}
function oCheck(act, label, on, radio) {
    return '<div class="pick' + (on ? ' selected' : '') + '" data-act="' + act + '">' + (on ? "\u2713 " : "") + label + '</div>';
}
function oStep(label, key, val, suffix) {
    return '<div class="set"><div class="set-label">' + label + '</div><div class="set-ctl"><button type="button" data-act="step:' + key + ':-1">-</button>' +
        '<span class="set-val">' + val + (suffix || "") + '</span><button type="button" data-act="step:' + key + ':1">+</button></div></div>';
}
function oInput(id, label, val, type) {
    return '<div class="form-row">' + label + '<br><input type="' + (type || "text") + '" id="f-' + id + '" value="' + esc(val || "") + '" autocomplete="off" autocapitalize="off"></div>';
}

function langName(v) { var i; for (i = 0; i < LANGS.length; i++) { if (LANGS[i][1] === v) { return LANGS[i][0]; } } return v; }
function summary(arr, none) { return (arr && arr.length) ? arr.length + " selected" : none; }

function renderOverlay() {
    var o = S.ov, h = "", i, s = S.settings, st = S.status || {}, cats, c, a, start, total, pages;
    if (!o) { return; }
    byId("overlay-title").innerHTML = esc(o.title);
    byId("overlay-back").style.display = (S.ovStack.length ? "" : "none");
    switch (o.kind) {
    case "settings":
        h += oMenu("o-account", "Account", st.logged_in ? "signed in" : "not signed in");
        h += oMenu("o-link", "Z-Library link (server)", esc(st.base || ""));
        h += oMenu("o-dlset", "Downloads", "");
        h += oMenu("o-view", "View settings", "");
        h += oMenu("o-searchopt", "Search options", "");
        h += oMenu("o-timeouts", "Timeout settings", "");
        h += oMenu("o-advanced", "Advanced", "");
        h += oMenu("o-about", "About", "");
        break;
    case "account":
        h += '<div class="box">' + (st.logged_in ? "Signed in" + (st.email ? " as " + esc(st.email) : " with a saved session") + "." : "Not signed in.") +
            (st.quota_limit >= 0 && st.logged_in ? "<br>Downloads today: " + st.quota_today + " / " + st.quota_limit : "") +
            (st.from_file ? "<br>Some values come from var/zlibrary_credentials.json, which overrides these settings." : "") + '</div>';
        if (o.msg) { h += '<div class="box">' + esc(o.msg) + '</div>'; }
        h += oMenu("o-cred", "Set credentials (email and password)", "");
        h += oMenu("o-verify", "Verify account / show download quota", "");
        h += oMenu("o-session", "Use a session instead (userid + userkey)", "");
        h += oMenu("o-clearcred", "Clear credentials", "");
        h += oMenu("o-clearsess", "Clear user session", "");
        break;
    case "cred":
        h += oInput("email", "Email", s.email || st.email || "") + oInput("password", "Password", "", "password");
        h += '<div class="hint">Stored on the Kindle in /mnt/us/zlibrary/var/settings.json, in plain text, like the KOReader plugin does.</div>';
        if (o.err) { h += '<div class="box">' + esc(o.err) + '</div>'; }
        h += oBtn("cred-ok", "Sign in") + oBtn("o-cancel", "Cancel");
        break;
    case "session":
        h += '<div class="hint">Sign in to Z-Library in a browser and copy the remix_userid and remix_userkey cookies here. No email or password is needed; these sessions do not expire.</div>';
        h += oInput("uid", "remix_userid", "") + oInput("ukey", "remix_userkey", "");
        h += oBtn("session-ok", "Save session") + oBtn("o-cancel", "Cancel");
        break;
    case "link":
        h += '<div class="box">Current server:<br><b>' + esc(st.base || "") + '</b></div>';
        if (o.msg) { h += '<div class="box">' + esc(o.msg) + '</div>'; }
        h += oMenu("link-auto", "Auto-discover a working server", "tries the known servers and picks the fastest");
        h += oMenu("link-set", "Set the server address by hand", "");
        if (o.mirrors && o.mirrors.length) {
            h += '<div class="section-title">Servers that answered (tap to use)</div>';
            for (i = 0; i < o.mirrors.length; i++) { h += oMenu("mirror:" + i, esc(o.mirrors[i].url), o.mirrors[i].ms + " ms"); }
        }
        break;
    case "linkform":
        h += oInput("url", "Server address", (st.base || "")) + '<div class="hint">For example https://z-lib.fo - use Auto-discover if you do not know one that works.</div>';
        h += oBtn("linkform-ok", "Save") + oBtn("o-cancel", "Cancel");
        break;
    case "dlset":
        h += oMenu("o-folder", "Download folder", esc(s.download_dir || ""));
        h += oToggle("tg:ask_category", "Ask for a category when downloading", s.ask_category);
        h += oMenu("o-cats", "Download categories", (s.categories || []).length + " defined");
        h += oToggle("tg:author_folders", "Author folders (one folder per author)", s.author_folders);
        h += '<div class="hint">Categories are folders inside the download folder. They are offered when you tap Download if the first switch is on.</div>';
        break;
    case "folder":
        h += oInput("dir", "Download folder", s.download_dir || "") + '<div class="hint">Use a folder under /mnt/us/documents so the Kindle library can find the books.</div>';
        if (o.err) { h += '<div class="box">' + esc(o.err) + '</div>'; }
        h += oBtn("folder-ok", "Save") + oBtn("o-cancel", "Cancel");
        break;
    case "cats":
        cats = s.categories || [];
        if (!cats.length) { h += '<div class="empty">No categories yet.</div>'; }
        for (i = 0; i < cats.length; i++) { h += oMenu("cat:" + i, esc(cats[i].name), (cats[i].subs || []).length + " sub-categories"); }
        h += oBtn("cat-add", "Add category");
        break;
    case "cat":
        c = (s.categories || [])[o.idx];
        if (!c) { h += '<div class="empty">Gone.</div>'; break; }
        for (i = 0; i < (c.subs || []).length; i++) {
            h += '<div class="pick">' + esc(c.subs[i]) + ' <button type="button" data-act="sub-del:' + i + '">Remove</button></div>';
        }
        h += oBtn("sub-add", "Add sub-category") + oBtn("cat-del", "Delete category");
        break;
    case "nameform":
        h += oInput("name", o.label, "") + oBtn("nameform-ok", "Save") + oBtn("o-cancel", "Cancel");
        break;
    case "view":
        h += oToggle("tg:cover_search", "Search covers", s.cover_search);
        h += oStep("Search items per page", "search_per_page", s.search_per_page, "");
        h += oToggle("tg:cover_browse", "Browse covers", s.cover_browse);
        h += oStep("Browse items per page", "browse_per_page", s.browse_per_page, "");
        h += oStep("Text size (description, comments)", "font_size", s.font_size, "");
        break;
    case "searchopt":
        h += oMenu("o-langs", "Select search languages", summary(s.languages, "all languages"));
        h += oMenu("o-exts", "Select search formats", summary(s.extensions, "all formats"));
        h += oMenu("o-order", "Select search order", orderName(s.order));
        h += oMenu("o-ctype", "Search for: " + (s.content_type === "article" ? "Articles" : "Books"), "tap to switch");
        break;
    case "langs":
        total = LANGS.length; pages = Math.ceil(total / LANG_PAGE);
        start = (o.page || 0) * LANG_PAGE;
        for (i = start; i < Math.min(total, start + LANG_PAGE); i++) {
            h += oCheck("lang:" + i, esc(LANGS[i][0]), inList(s.languages, LANGS[i][1]) >= 0);
        }
        h += '<div class="ov-pager"><button type="button" data-act="lg-prev"' + ((o.page || 0) <= 0 ? ' disabled' : '') + '>&#xF053;</button> ' +
            ((o.page || 0) + 1) + ' / ' + pages + ' <button type="button" data-act="lg-next"' + ((o.page || 0) >= pages - 1 ? ' disabled' : '') + '>&#xF054;</button> ' +
            oBtn("lg-clear", "Clear all") + '</div>';
        break;
    case "exts":
        for (i = 0; i < EXTS.length; i++) { h += oCheck("ext:" + i, EXTS[i], inList(s.extensions, EXTS[i]) >= 0); }
        h += oBtn("ex-clear", "Clear all");
        break;
    case "order":
        for (i = 0; i < ORDERS.length; i++) { h += oCheck("ord:" + i, esc(ORDERS[i][1]), (s.order || "") === ORDERS[i][0]); }
        break;
    case "timeouts":
        a = [["login", "Login"], ["search", "Search"], ["details", "Book details"], ["recommended", "Recommended"], ["popular", "Popular / lists"], ["download", "Download"], ["cover", "Covers"], ["comments", "Comments"]];
        h += '<div class="hint">Seconds: wait for the server to start answering / limit for the whole request (-1 = none).</div>';
        for (i = 0; i < a.length; i++) {
            c = (s.timeouts || {})[a[i][0]] || [15, 15];
            h += '<div class="set"><div class="set-label">' + a[i][1] + '</div><div class="set-ctl">' +
                '<button type="button" data-act="to:' + a[i][0] + ':b:-5">-</button><span class="set-val">' + c[0] + '</span><button type="button" data-act="to:' + a[i][0] + ':b:5">+</button> / ' +
                '<button type="button" data-act="to:' + a[i][0] + ':t:-5">-</button><span class="set-val">' + c[1] + '</span><button type="button" data-act="to:' + a[i][0] + ':t:5">+</button></div></div>';
        }
        h += oBtn("to-reset", "Reset to defaults");
        break;
    case "advanced":
        if (o.msg) { h += '<div class="box">' + esc(o.msg) + '</div>'; }
        h += oMenu("o-clearcred", "Clear credentials", "");
        h += oMenu("o-clearsess", "Clear user session", "");
        h += oMenu("adv-cache", "Clear runtime cache", "forgets the server redirect and favorites cache");
        h += oMenu("adv-covers", "Clear cover cache", "");
        h += oToggle("tg:detailed_log", "Detailed logging", s.detailed_log);
        h += oMenu("o-ua", "User agent", esc(s.user_agent || "default"));
        h += oToggle("tg:insecure_tls", "Skip TLS certificate checks (not recommended)", s.insecure_tls);
        break;
    case "uaform":
        h += oInput("ua", "User agent (empty = default)", s.user_agent || "") + oBtn("ua-ok", "Save") + oBtn("o-cancel", "Cancel");
        break;
    case "about":
        h += '<div class="box"><b>Z-Library for Kindle (KUAL)</b><br>Version ' + esc(st.version || "") + '<br>A standalone port of the KOReader zlibrary plugin 1.0.65 (search, browse, favorites, downloads, booklists). ' +
            'Z-Library uses an unofficial API that can change at any time; when a feature stops working, that is usually the reason.<br>Please respect copyright law.</div>';
        break;
    case "catpick":
        h += oMenu("cp:-1:-1", "No category", "");
        cats = s.categories || [];
        for (i = 0; i < cats.length; i++) {
            h += oMenu("cp:" + i + ":-1", esc(cats[i].name), "");
            for (a = 0; a < (cats[i].subs || []).length; a++) { h += oMenu("cp:" + i + ":" + a, "&nbsp;&nbsp;&nbsp;" + esc(cats[i].name) + " / " + esc(cats[i].subs[a]), ""); }
        }
        break;
    case "confirm":
        h += '<div class="box">' + esc(o.text) + '</div>' + oBtn(o.yes, "Yes") + oBtn("o-cancel", "No");
        break;
    case "fail":
        h += '<div class="box">' + esc(o.text) + '</div>';
        if (o.retry) { h += oBtn("f-retry", "Retry"); }
        if (o.code === "dns" || o.code === "blocked" || o.code === "net" || o.code === "timeout") { h += oBtn("f-discover", "Auto-discover server"); }
        if (o.code === "auth") { h += oBtn("f-signin", "Sign in"); }
        h += oBtn("o-cancel", "Close");
        break;
    }
    byId("overlay-body").innerHTML = h;
}

function orderName(v) { var i; for (i = 0; i < ORDERS.length; i++) { if (ORDERS[i][0] === (v || "")) { return ORDERS[i][1]; } } return v; }
function val(id) { var e = byId("f-" + id); return e ? e.value : ""; }

function failDialog(v, retry) {
    var code = v.code || "", text = v.error || "Something went wrong.";
    if (S.ov && S.ov.kind === "fail") { closeOverlay(); }
    openOverlay({ kind: "fail", title: "Could not complete", text: text, code: code, retry: retry || null });
}

function afterSet() { setTimeout(loadSettingsFile, 700); }

function setKey(k, v) { S.settings[k] = v; cmd("set", { key: k, value: v }); afterSet(); }

function toggleList(key, arr, v) {
    var i = inList(arr, v);
    if (i >= 0) { arr.splice(i, 1); } else { arr.push(v); }
    S.settings[key] = arr;
    cmd("set_list", { key: key, value: arr.join(",") });
    afterSet();
}

function overlayAct(act, n) {
    var o = S.ov, s = S.settings, p = act.split(":"), i;
    if (!o) { return; }
    if (act === "o-cancel") { overlayBack(); return; }
    if (act === "o-account") { openOverlay({ kind: "account", title: "Account" }); }
    else if (act === "o-link") { openOverlay({ kind: "link", title: "Z-Library link" }); }
    else if (act === "o-dlset") { openOverlay({ kind: "dlset", title: "Downloads" }); }
    else if (act === "o-view") { openOverlay({ kind: "view", title: "View settings" }); }
    else if (act === "o-searchopt") { openOverlay({ kind: "searchopt", title: "Search options" }); }
    else if (act === "o-timeouts") { openOverlay({ kind: "timeouts", title: "Timeout settings" }); }
    else if (act === "o-advanced") { openOverlay({ kind: "advanced", title: "Advanced" }); }
    else if (act === "o-about") { openOverlay({ kind: "about", title: "About" }); }
    else if (act === "o-cred") { openOverlay({ kind: "cred", title: "Set credentials" }); }
    else if (act === "o-session") { openOverlay({ kind: "session", title: "Use a session" }); }
    else if (act === "o-folder") { openOverlay({ kind: "folder", title: "Download folder" }); }
    else if (act === "o-cats") { openOverlay({ kind: "cats", title: "Download categories" }); }
    else if (act === "o-langs") { openOverlay({ kind: "langs", title: "Search languages", page: 0 }); }
    else if (act === "o-exts") { openOverlay({ kind: "exts", title: "Search formats" }); }
    else if (act === "o-order") { openOverlay({ kind: "order", title: "Search order" }); }
    else if (act === "o-ua") { openOverlay({ kind: "uaform", title: "User agent" }); }
    else if (act === "o-ctype") { setKey("content_type", s.content_type === "article" ? "book" : "article"); renderOverlay(); }
    else if (act === "cred-ok") {
        var em = val("email"), pw = val("password");
        o.err = ""; byId("overlay-body").innerHTML = '<div class="box">Signing in...</div>';
        request("login", { email: em, password: pw }, function (v) {
            if (!S.ov || S.ov !== o) { return; }
            if (!v.ok) { o.err = v.error || "Login failed"; renderOverlay(); return; }
            loadSettingsFile(); pollStatus();
            overlayBack();
            if (S.ov && S.ov.kind === "account") { S.ov.msg = "Signed in. Welcome!"; renderOverlay(); }
        });
    }
    else if (act === "o-verify") {
        o.msg = "Checking...";  renderOverlay();
        request("verify", {}, function (v) {
            if (!S.ov || S.ov !== o) { return; }
            o.msg = v.ok ? "Account OK. Downloads today: " + v.quota_today + " of " + v.quota_limit + "." : (v.error || "Could not verify.");
            pollStatus(); renderOverlay();
        });
    }
    else if (act === "session-ok") {
        cmd("set_session", { userid: val("uid"), userkey: val("ukey") }); afterSet(); setTimeout(pollStatus, 800);
        overlayBack();
    }
    else if (act === "o-clearcred") { cmd("clear_credentials"); afterSet(); setTimeout(pollStatus, 800); o.msg = "Credentials cleared."; renderOverlay(); }
    else if (act === "o-clearsess") { cmd("clear_session"); afterSet(); setTimeout(pollStatus, 800); o.msg = "Session cleared. You will need to sign in again."; renderOverlay(); }
    else if (act === "link-auto") {
        o.msg = "Looking for a working server..."; renderOverlay();
        request("discover", { apply: 1 }, function (v) {
            if (!S.ov || S.ov !== o) { return; }
            o.mirrors = v.mirrors || [];
            o.msg = v.ok ? "Using " + v.applied + " (fastest of " + o.mirrors.length + " that answered)." : (v.error || "No server answered.");
            loadSettingsFile(); setTimeout(pollStatus, 600); renderOverlay();
        });
    }
    else if (act === "link-set") { openOverlay({ kind: "linkform", title: "Server address" }); }
    else if (act === "linkform-ok") { cmd("set_base", { url: val("url") }); afterSet(); setTimeout(pollStatus, 800); overlayBack(); }
    else if (act.indexOf("mirror:") === 0) {
        i = parseInt(p[1], 10);
        if (o.mirrors && o.mirrors[i]) { cmd("set_base", { url: o.mirrors[i].url }); o.msg = "Using " + o.mirrors[i].url; afterSet(); setTimeout(pollStatus, 800); renderOverlay(); }
    }
    else if (act === "folder-ok") {
        var d = val("dir");
        if (!d || d.charAt(0) !== "/") { o.err = "The folder must be a full path, starting with /"; renderOverlay(); return; }
        setKey("download_dir", d); overlayBack();
    }
    else if (p[0] === "tg") { setKey(p[1], s[p[1]] ? "0" : "1"); S.settings[p[1]] = !s[p[1]]; renderOverlay(); }
    else if (p[0] === "step") {
        var lim = { search_per_page: [3, 12], browse_per_page: [3, 12], font_size: [1, 7] }[p[1]], nv = (s[p[1]] || 0) + parseInt(p[2], 10);
        if (nv >= lim[0] && nv <= lim[1]) { setKey(p[1], nv); renderOverlay(); }
    }
    else if (p[0] === "lang") { toggleList("languages", s.languages || [], LANGS[parseInt(p[1], 10)][1]); renderOverlay(); }
    else if (act === "lg-prev") { o.page = Math.max(0, (o.page || 0) - 1); renderOverlay(); }
    else if (act === "lg-next") { o.page = (o.page || 0) + 1; renderOverlay(); }
    else if (act === "lg-clear") { S.settings.languages = []; cmd("set_list", { key: "languages", value: "" }); afterSet(); renderOverlay(); }
    else if (p[0] === "ext") { toggleList("extensions", s.extensions || [], EXTS[parseInt(p[1], 10)]); renderOverlay(); }
    else if (act === "ex-clear") { S.settings.extensions = []; cmd("set_list", { key: "extensions", value: "" }); afterSet(); renderOverlay(); }
    else if (p[0] === "ord") { setKey("order", ORDERS[parseInt(p[1], 10)][0]); renderOverlay(); }
    else if (p[0] === "to") {
        var cur = (s.timeouts || {})[p[1]] || [15, 15], b = cur[0], t = cur[1];
        if (p[2] === "b") { b = Math.max(3, Math.min(120, b + parseInt(p[3], 10))); }
        else { t = t + parseInt(p[3], 10); if (t < 5) { t = -1; } if (t > 600) { t = 600; } }
        s.timeouts[p[1]] = [b, t];
        cmd("set_timeout", { key: p[1], block: b, total: t }); afterSet(); renderOverlay();
    }
    else if (act === "to-reset") { cmd("reset_timeouts"); afterSet(); setTimeout(renderOverlay, 900); }
    else if (act === "adv-cache") { cmd("clear_cache"); o.msg = "Runtime cache cleared."; renderOverlay(); }
    else if (act === "adv-covers") {
        request("clear_covers", {}, function (v) {
            if (S.ov === o) { o.msg = v.count ? "Cleared " + fmtBytes(v.bytes) + " of cached covers." : "No cached covers to remove."; renderOverlay(); }
        });
    }
    else if (act === "ua-ok") { setKey("user_agent", val("ua")); overlayBack(); }
    else if (act === "cat-add") { openOverlay({ kind: "nameform", title: "New category", label: "Category name", then: "cat" }); }
    else if (act === "nameform-ok") {
        var nm = val("name");
        if (nm) {
            if (o.then === "cat") { cmd("cat_add", { name: nm }); s.categories = (s.categories || []).concat([{ name: nm, subs: [] }]); }
            else if (o.then === "sub") {
                cmd("sub_add", { name: o.catName, sub: nm });
                for (i = 0; i < s.categories.length; i++) { if (s.categories[i].name === o.catName) { s.categories[i].subs = (s.categories[i].subs || []).concat([nm]); } }
            }
            afterSet();
        }
        overlayBack();
    }
    else if (p[0] === "cat") { i = parseInt(p[1], 10); openOverlay({ kind: "cat", title: s.categories[i].name, idx: i }); }
    else if (act === "sub-add") { openOverlay({ kind: "nameform", title: "New sub-category", label: "Sub-category name", then: "sub", catName: s.categories[o.idx].name }); }
    else if (p[0] === "sub-del") {
        var cc = s.categories[o.idx], si = parseInt(p[1], 10);
        cmd("sub_del", { name: cc.name, sub: cc.subs[si] }); cc.subs.splice(si, 1); afterSet(); renderOverlay();
    }
    else if (act === "cat-del") { cmd("cat_del", { name: s.categories[o.idx].name }); s.categories.splice(o.idx, 1); afterSet(); overlayBack(); }
    else if (p[0] === "cp") {
        var ci = parseInt(p[1], 10), sj = parseInt(p[2], 10), cat = "", sub = "";
        if (ci >= 0) { cat = s.categories[ci].name; if (sj >= 0) { sub = s.categories[ci].subs[sj]; } }
        closeOverlay(); startDownload(cat, sub);
    }
    else if (act === "file-del-yes") {
        var f = S.localFiles && S.localFiles[o.idx];
        closeOverlay();
        if (f) { request("local_delete", { path: f.path }, function () { S.localFiles = null; renderDownloads(); request("local_scan", {}, function (v) { if (v.ok) { S.localFiles = v.files || []; } if (S.view === "downloads") { renderDownloads(); } }); }); }
    }
    else if (act === "f-retry") { var r = o.retry; closeOverlay(); if (r) { r(); } }
    else if (act === "f-discover") { closeOverlay(); openOverlay({ kind: "link", title: "Z-Library link" }); overlayAct("link-auto", null); }
    else if (act === "f-signin") { closeOverlay(); openOverlay({ kind: "cred", title: "Set credentials" }); }
}

/* ------------------------------------------------------------------ settings + status polling */

function loadSettingsFile() {
    getJSON("settings.json", function (err, v) {
        if (!err && v) {
            if (v.timeouts === undefined || v.timeouts === null) { v.timeouts = {}; }
            S.settings = v;
            if (S.ov) { renderOverlay(); }
        }
    });
}

function pollStatus() {
    getJSON("status.json", function (err, v) {
        if (err || !v) {
            showError("Daemon not answering. In KUAL: Z-Library > Restart daemon.");
            return;
        }
        S.status = v;
        var act = 0, i, sig = "";
        for (i = 0; i < (v.downloads || []).length; i++) {
            var d = v.downloads[i];
            sig += d.id + d.state + d.bytes + ";";
            if (d.state === "queued" || d.state === "link" || d.state === "downloading") { act++; }
        }
        byId("dl-badge").innerHTML = act ? "(" + act + ")" : "";
        if (S.wait) { setBusy(true); }
        if (S.view === "home") { var hs = byId("home-status"); if (hs) { hs.innerHTML = accountLine(); } }
        if (sig !== S.lastDlSig) {
            S.lastDlSig = sig;
            if (S.view === "downloads" && !S.ov) { renderDownloads(); }
            if (S.view === "book" && !S.ov) { renderBook(); }
        }
        if (S.ov && (S.ov.kind === "account" || S.ov.kind === "link")) { /* keep inputs; redraw only passive pages */ renderOverlay(); }
    });
}

function applyOpen(view) {
    closeOverlay(); showText(false);
    S.stack = []; S.view = "home"; S.L = null;
    if (view === "search") { openTab("search"); }
    else if (view === "popular") { openTab("popular"); }
    else if (view === "recommended") { openTab("recommended"); }
    else if (view === "mybooks") { openTab("favorites"); }
    else if (view === "downloads") { openDownloads(); }
    else if (view === "settings") { render(); openOverlay({ kind: "settings", title: "Settings" }); }
    else { render(); }
}

function pollOpen() {
    getJSON("open.json", function (err, v) {
        if (err || !v || typeof v.ts !== "number") { return; }
        if (v.ts === S.openTs) { return; }
        S.openTs = v.ts;
        applyOpen(v.view);
    });
}

/* ------------------------------------------------------------------ input hooks */

function pageContent(d) {
    if (S.ov) { return; }
    if (S.view === "text") { textPage(d); }
    else if (S.view === "popular" || S.view === "recommended" || S.view === "search" || S.view === "favorites" || S.view === "downloaded" || S.view === "booklist") { listPage(d); }
}

function controlTarget(node) {
    while (node) {
        var tag = node.tagName ? String(node.tagName).toLowerCase() : "";
        if (tag === "button" || tag === "input" || tag === "textarea") { return true; }
        node = node.parentNode;
    }
    return false;
}

function hookGestures() {
    try {
        var k = getKindle();
        if (!k || !k.gestures) { return; }
        k.gestures.onswipe = function (direction) {
            if (direction === "left" || direction === "up") { pageContent(1); }
            else if (direction === "right" || direction === "down") { pageContent(-1); }
        };
    } catch (e) {}
}

function hookTouch() {
    var sx = null, sy = null, fromControl = false;
    document.addEventListener("touchstart", function (ev) {
        var t = ev.touches && ev.touches[0];
        fromControl = controlTarget(ev.target || ev.srcElement);
        if (!t || fromControl) { sx = null; return; }
        sx = t.pageX; sy = t.pageY;
    });
    document.addEventListener("touchend", function (ev) {
        var t = ev.changedTouches && ev.changedTouches[0];
        if (!t || sx === null || fromControl) { sx = null; return; }
        var dx = t.pageX - sx, dy = t.pageY - sy;
        sx = null;
        if (isNaN(dx) || isNaN(dy) || (Math.abs(dx) < 60 && Math.abs(dy) < 60)) { return; }
        if (Math.abs(dx) >= Math.abs(dy)) { pageContent(dx < 0 ? 1 : -1); } else { pageContent(dy < 0 ? 1 : -1); }
    });
}

function hookKeys() {
    document.addEventListener("keydown", function (ev) {
        var target = ev.target || ev.srcElement;
        var tag = target && target.tagName ? String(target.tagName).toLowerCase() : "";
        var code = ev.keyCode || ev.which || 0, dir = 0;
        if (tag === "input" || tag === "textarea") {
            if (code === 13 && target.id === "q") { if (ev.preventDefault) { ev.preventDefault(); } doSearch(); }
            return;
        }
        if (code === 34 || code === 39 || code === 40) { dir = 1; }
        if (code === 33 || code === 37 || code === 38) { dir = -1; }
        if (!dir) { return; }
        if (ev.preventDefault) { ev.preventDefault(); }
        pageContent(dir);
    });
}

function pollNav() {
    var xhr = new XMLHttpRequest();
    try { xhr.open("GET", "nav.json?t=" + new Date().getTime(), true); } catch (e) { return; }
    xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4 || !xhr.responseText) { return; }
        var d;
        try { d = JSON.parse(xhr.responseText); } catch (e2) { return; }
        if (!d || typeof d.seq !== "number") { return; }
        if (S.navSeq < 0) { S.navSeq = d.seq; return; }
        if (d.seq === S.navSeq) { return; }
        S.navSeq = d.seq;
        if (d.dir) { pageContent(d.dir); }
    };
    try { xhr.send(null); } catch (e3) {}
}

/* ------------------------------------------------------------------ boot */

function boot() {
    hookChromeOnGo(APP_ID, "Z-Library");
    tapOn(byId("btn-back"), goBack);
    tapOn(byId("btn-home"), goHome);
    tapOn(byId("btn-dl"), openDownloads);
    tapOn(byId("btn-settings"), function () { if (!S.ov) { openOverlay({ kind: "settings", title: "Settings" }); } });
    tapOn(byId("overlay-close"), closeOverlay);
    tapOn(byId("overlay-back"), overlayBack);
    tapOn(byId("btn-prev-page"), function () { textPage(-1); });
    tapOn(byId("btn-next-page"), function () { textPage(1); });
    tapOn(byId("btn-fs-"), function () { changeFont(-1); });
    tapOn(byId("btn-fs+"), function () { changeFont(1); });
    tapOn(byId("busy"), function () { cmd("cancel"); S.wait = null; setBusy(false); });
    tapDelegate(byId("tabs"), function (act, n) { listAct(act, n); });
    tapDelegate(byId("pager"), function (act, n) { listAct(act, n); });
    tapDelegate(byId("screen"), function (act, n) {
        if (S.view === "home") { homeAct(act); }
        else if (S.view === "book") { bookAct(act); }
        else if (S.view === "downloads") { dlAct(act, n); }
        else { listAct(act, n); }
    });
    tapDelegate(byId("overlay-body"), overlayAct);
    hookGestures();
    hookTouch();
    hookKeys();

    render();
    loadSettingsFile();
    pollStatus();
    pollOpen();
    setInterval(pollStatus, 1500);
    setInterval(pollOpen, 2000);
    pollNav();
    setInterval(pollNav, 250);
    setTimeout(function () { cmd("touch"); }, 300);
}

document.addEventListener("DOMContentLoaded", boot);
