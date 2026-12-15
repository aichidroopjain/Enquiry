// Connects the page to the site's own server.
// The page reads and writes through window.site.db; this file keeps a copy of the data in the browser,
// sends every change to the server and fetches other people's changes every few seconds.
(function () {
  "use strict";
  var TOKEN_KEY = "excelistLeadDesk";
  var token = "", myId = "";
  // a team sign-in is used only at the address /admin; the enquiry form never loads leads, even on a staff computer
  var ON_ADMIN = /\/admin\/?$/.test(window.location.pathname);
  if (ON_ADMIN) try {
    var saved = JSON.parse(window.localStorage.getItem(TOKEN_KEY) || "null");
    if (saved && saved.token) { token = saved.token; myId = saved.id || ""; }
  } catch (e) { /* sign-in lasts for this visit only */ }

  var cols = { enquiries: {}, tasks: {}, staff: {} };
  var settings = null, version = null, started = false;
  var state = { setupDone: false, booked: {}, online: true, mail: null };   // mail: confirmation-email settings, sent to admins only
  var listeners = { enquiries: [], tasks: [], staff: [], settings: [], session: [], state: [] };

  function fail(code, message) { var e = new Error(message || code); e.code = code; return e; }
  function api(method, path, body) {
    var headers = { "accept": "application/json", "x-ef-path": path.split("?")[0] };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (token) headers.authorization = "Bearer " + token;
    return fetch(path, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" }).then(function (res) {
      return res.json().then(function (data) {
        setOnline(true);
        if (res.ok && data && data.ok) return data;
        if (res.status === 401 && data && data.code === "SIGN_IN") dropSession();
        throw fail(data && data.code || "SERVER", data && data.message || "The server could not complete this.");
      }, function () { throw fail("SERVER", "The server gave an unexpected reply."); });
    }, function () { setOnline(false); throw fail("OFFLINE", "No connection to the server. Check your internet and try again."); });
  }
  function setOnline(v) { if (state.online !== v) { state.online = v; fire("state"); } }
  function clone(v) { return JSON.parse(JSON.stringify(v === undefined ? null : v)); }
  function snapOf(name) {
    if (name === "settings") return { exists: !!settings, data: function () { return clone(settings); }, metadata: { fromCache: false } };
    return { docs: Object.keys(cols[name]).map(function (id) { var d = cols[name][id]; return { id: id, data: function () { return clone(d); } }; }), metadata: { fromCache: false } };
  }
  function fire(name) {
    if (!started && name !== "state") return;
    listeners[name].slice().forEach(function (fn) { try { fn(name === "session" || name === "state" ? undefined : snapOf(name)); } catch (e) { setTimeout(function () { throw e; }); } });
  }
  function fireAll() { ["settings", "staff", "enquiries", "tasks"].forEach(fire); }

  // what everyone may see: slot settings, consent terms, how full each slot is
  function loadPublic() {
    return api("GET", "/api/public/config").then(function (d) {
      state.setupDone = !!d.setupDone; state.booked = d.booked || {};
      if (!token) { settings = d.settings; fire("settings"); }
      fire("state");
    });
  }
  // what the signed-in team sees
  var syncing = null, again = false;
  function sync(force) {
    if (!token) return Promise.resolve();
    if (syncing) { again = again || !!force; return syncing; }
    syncing = api("GET", "/api/sync" + (version !== null && !force ? "?v=" + encodeURIComponent(version) : "")).then(function (d) {
      syncing = null;
      if (!d.same) {
        version = d.v; myId = d.me;
        ["enquiries", "tasks", "staff"].forEach(function (name) {
          cols[name] = {};
          d[name].forEach(function (row) { cols[name][row.id] = row.data; });
        });
        if (d.settings) settings = d.settings;
        state.mail = d.mail || null;
        fireAll();
      }
      if (again) { again = false; return sync(true); }
    }, function (e) { syncing = null; again = false; throw e; });
    return syncing;
  }
  var later = null;
  function syncSoon() { clearTimeout(later); later = setTimeout(function () { sync(true).catch(function () {}); }, 400); }

  function keep() { try { window.localStorage.setItem(TOKEN_KEY, JSON.stringify({ token: token, id: myId })); } catch (e) { /* this visit only */ } }
  function dropSession() {
    if (!token) return;
    token = ""; myId = ""; version = null;
    try { window.localStorage.removeItem(TOKEN_KEY); } catch (e) { /* nothing stored */ }
    cols = { enquiries: {}, tasks: {}, staff: {} }; state.mail = null;
    fireAll(); fire("session");
    loadPublic().catch(function () {});
  }
  function opened(d) { token = d.token; myId = d.id; version = null; keep(); return sync(true).then(function () { fire("session"); return d.id; }); }

  // A change shows on the screen at once, then goes to the server. If the server refuses it, the screen is put right again.
  function write(method, name, id, data, apply) {
    var send = data;
    if (name === "staff" && data && data.pin !== undefined) { data = clone(data); delete data.pin; }   // a PIN is sent, never kept in the browser
    if (data && data._email !== undefined) { data = clone(data); delete data._email; }                   // a wish for the server, not part of the record
    apply(data); fire(name);
    return api(method, "/api/docs/" + name + "/" + encodeURIComponent(id), method === "DELETE" ? undefined : send).then(function (d) {
      syncSoon();
      return d;       // the server's answer, for example whether an email went to the MFD
    }, function (e) { sync(true).catch(function () {}); throw e; });
  }
  function docRef(name, id) {
    return {
      set: function (data) { return write("PUT", name, id, clone(data), function (d) { cols[name][id] = d; }); },
      update: function (patch) { return write("PATCH", name, id, clone(patch), function (d) { if (cols[name][id]) cols[name][id] = Object.assign({}, cols[name][id], d); }); },
      delete: function () { return write("DELETE", name, id, null, function () { delete cols[name][id]; }); }
    };
  }
  function listen(name, fn) { listeners[name].push(fn); if (started) fn(snapOf(name)); }

  var db = {
    collection: function (name) {
      return { doc: function (id) { return docRef(name, id); }, onSnapshot: function (fn) { listen(name, fn); } };
    },
    doc: function () {   // the only single record the page uses is settings/contact
      return {
        onSnapshot: function (fn) { listen("settings", fn); },
        set: function (data) {
          return api("PUT", "/api/docs/settings/contact", data).then(function () { settings = clone(data); fire("settings"); syncSoon(); loadPublic().catch(function () {}); });
        }
      };
    }
  };

  window.site = {
    db: db,
    state: state,
    myId: function () { return token ? myId : ""; },
    signedIn: function () { return !!token; },
    onSession: function (fn) { listeners.session.push(fn); },
    onState: function (fn) { listeners.state.push(fn); },
    refreshPublic: loadPublic,
    // the MFD's own link from the email: read the call time of that enquiry, and change it
    booking: function (ref, key) { return api("GET", "/api/public/booking?ref=" + encodeURIComponent(ref) + "&t=" + encodeURIComponent(key)); },
    reschedule: function (ref, key, date, hour) { return api("POST", "/api/public/reschedule", { ref: ref, t: key, contactDate: date, contactHour: hour }).then(function (d) { return loadPublic().then(function () { return d; }, function () { return d; }); }); },
    // answers { name, city, phoneMasked, emailMasked, token } or null when AMFI has no such ARN
    lookupArn: function (arn) { return api("POST", "/api/public/arn", { arn: arn }).then(function (d) { return d.found ? d : null; }); },
    submit: function (doc) { return api("POST", "/api/public/enquiry", doc).then(function (d) { loadPublic().catch(function () {}); if (token) syncSoon(); return d; }); },
    setup: function (name, pin, key) { return api("POST", "/api/auth/setup", { name: name, pin: pin, key: key }).then(opened); },
    login: function (name, pin) { return api("POST", "/api/auth/login", { name: name, pin: pin }).then(opened); },
    logout: dropSession,
    // a team member adds a lead by hand, with the same details as the enquiry form
    addLead: function (doc) { return api("POST", "/api/leads/add", doc).then(function (d) { return sync(true).then(function () { return d; }, function () { return d; }); }); },
    // a team member changes the call time of a lead; the server checks the slot and emails the MFD
    staffReschedule: function (ref, date, hour, email, note) {
      return api("POST", "/api/leads/reschedule", { ref: ref, contactDate: date, contactHour: hour, email: !!email, note: note || "" }).then(function (d) { return sync(true).then(function () { return d; }, function () { return d; }); });
    },
    // a team member changes their own PIN; this browser stays signed in with the new sign-in the server hands back
    changePin: function (current, pin) { return api("POST", "/api/me/pin", { current: current, pin: pin }).then(function (d) { token = d.token; myId = d.id; keep(); return d; }); },
    // a team member's own email signature: save it, or see it on a sample email
    saveSignature: function (sign) { return api("PUT", "/api/me/signature", { sign: sign }).then(function (d) { return sync(true).then(function () { return d; }, function () { return d; }); }); },
    signaturePreview: function (sign) { return api("POST", "/api/me/signature/preview", { sign: sign }); },
    // confirmation email (admin): save the signature, see the email with a sample enquiry, send that sample to an address
    saveMail: function (data) { return api("PUT", "/api/docs/settings/mail", data).then(function () { if (state.mail) state.mail.settings = clone(data); syncSoon(); }); },
    mailPreview: function (data, kind) { return api("POST", "/api/mail/preview", { mail: data, noSlot: kind === "none", changed: kind === "changed", followUp: kind === "followup" }); },
    mailTest: function (to, data, kind) { return api("POST", "/api/mail/test", { to: to, mail: data, noSlot: kind === "none", changed: kind === "changed", followUp: kind === "followup" }); },
    saveFile: function (filename, data) {
      var url = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
      var a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click();
      setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1000);
      return Promise.resolve();
    }
  };

  // first load, then keep fresh: the team's data every 12 seconds, slot fullness every minute, only while the page is in view
  Promise.all([loadPublic().catch(function () {}), sync(true).catch(function () {})]).then(function () { started = true; fireAll(); fire("state"); });
  setInterval(function () { if (!document.hidden && token) sync().catch(function () {}); }, 12000);
  setInterval(function () { if (!document.hidden && !token) loadPublic().catch(function () {}); }, 60000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) { if (token) sync().catch(function () {}); else loadPublic().catch(function () {}); } });
})();
