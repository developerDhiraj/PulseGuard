/* PulseGuard cURL parser — works in browser (window.parseCurl) and Node (module.exports). */
(function (root) {
  function tokenize(input) {
    // Join line continuations (bash "\" and Windows cmd "^")
    const src = input.replace(/\\\r?\n/g, ' ').replace(/\^\r?\n/g, ' ').trim();
    const tokens = []; let cur = ''; let i = 0; let quote = null; let has = false;
    while (i < src.length) {
      const c = src[i];
      if (quote === "'") { if (c === "'") quote = null; else cur += c; i++; continue; }
      if (quote === '"') {
        if (c === '\\' && i + 1 < src.length && '"\\$`'.includes(src[i + 1])) { cur += src[i + 1]; i += 2; continue; }
        if (c === '"') quote = null; else cur += c; i++; continue;
      }
      if (c === '$' && src[i + 1] === "'") { // ANSI-C quoting $'...'
        i += 2; has = true;
        while (i < src.length && src[i] !== "'") {
          if (src[i] === '\\' && i + 1 < src.length) {
            const n = src[i + 1]; cur += ({ n: '\n', t: '\t', r: '\r', "'": "'", '\\': '\\', '"': '"' })[n] ?? n; i += 2;
          } else cur += src[i++];
        }
        i++; continue;
      }
      if (c === "'" || c === '"') { quote = c; has = true; i++; continue; }
      if (c === '\\' && i + 1 < src.length) { cur += src[i + 1]; has = true; i += 2; continue; }
      if (/\s/.test(c)) { if (has || cur) { tokens.push(cur); cur = ''; has = false; } i++; continue; }
      cur += c; has = true; i++;
    }
    if (has || cur) tokens.push(cur);
    return tokens;
  }

  // Windows cmd.exe format (Chrome/Edge DevTools "Copy as cURL (cmd)"): every special character is
  // escaped with ^ (^" ^{ ^& ^% ^\^"), lines end with " ^", and arguments follow the Windows
  // (MSVCRT) rules: only double quotes group, \" is a literal quote, single quotes are literal.
  function isCmdFormat(input) { return /\^"/.test(input) || /\s\^\r?\n/.test(input); }
  function tokenizeCmd(input) {
    const src = input.replace(/\^\r?\n/g, ' ').replace(/\^([\s\S])/g, '$1').trim();
    const tokens = []; let cur = ''; let has = false; let inQ = false; let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === '\\') {
        let n = 0; while (src[i] === '\\') { n++; i++; }
        if (src[i] === '"') { cur += '\\'.repeat(n >> 1); if (n % 2) { cur += '"'; i++; } }
        else cur += '\\'.repeat(n);
        has = true; continue;
      }
      if (c === '"') { inQ = !inQ; has = true; i++; continue; }
      if (!inQ && /\s/.test(c)) { if (has || cur) { tokens.push(cur); cur = ''; has = false; } i++; continue; }
      cur += c; has = true; i++;
    }
    if (has || cur) tokens.push(cur);
    return tokens;
  }

  function parseCurl(input) {
    if (!input || !/^\s*curl(\.exe)?\b/i.test(input)) throw new Error('Command must start with "curl"');
    const t = isCmdFormat(input) ? tokenizeCmd(input) : tokenize(input); t.shift();
    const out = { method: null, url: '', query: [], headers: [], cookies: [], auth: { type: 'none' }, body: { type: 'none', content: '' }, options: { followRedirects: false, insecure: false } };
    const data = []; let forceGet = false; let head = false; const form = [];
    const takesValue = new Set(['-X', '--request', '-H', '--header', '-d', '--data', '--data-raw', '--data-binary', '--data-ascii', '--data-urlencode', '--json', '-u', '--user', '-b', '--cookie', '-A', '--user-agent', '-e', '--referer', '--url', '-F', '--form', '--form-string', '-o', '--output', '-m', '--max-time', '--connect-timeout', '-x', '--proxy', '-w', '--write-out', '--oauth2-bearer', '-c', '--cookie-jar', '--retry', '-T', '--upload-file', '-r', '--range', '--cacert', '--cert', '--key', '-E']);
    for (let i = 0; i < t.length; i++) {
      let a = t[i]; let v;
      if (a.startsWith('--') && a.includes('=')) { const k = a.indexOf('='); v = a.slice(k + 1); a = a.slice(0, k); }
      else if (/^-[A-Za-z]./.test(a) && takesValue.has(a.slice(0, 2))) { v = a.slice(2); a = a.slice(0, 2); }
      const val = () => (v !== undefined ? v : t[++i] ?? '');
      switch (a) {
        case '-X': case '--request': out.method = val().toUpperCase(); break;
        case '-H': case '--header': {
          const h = val(); const k = h.indexOf(':'); if (k < 1) break;
          const name = h.slice(0, k).trim(); const value = h.slice(k + 1).trim();
          if (name.toLowerCase() === 'cookie') value.split(';').forEach(p => addCookie(out, p));
          else out.headers.push({ key: name, value });
          break;
        }
        case '-d': case '--data': case '--data-raw': case '--data-binary': case '--data-ascii': data.push(val()); break;
        case '--data-urlencode': { const s = val(); const k = s.indexOf('='); data.push(k >= 0 ? s.slice(0, k + 1) + encodeURIComponent(s.slice(k + 1)) : encodeURIComponent(s)); break; }
        case '--json': data.push(val()); out.headers.push({ key: 'Content-Type', value: 'application/json' }, { key: 'Accept', value: 'application/json' }); break;
        case '-u': case '--user': { const s = val(); const k = s.indexOf(':'); out.auth = { type: 'basic', username: k >= 0 ? s.slice(0, k) : s, password: k >= 0 ? s.slice(k + 1) : '' }; break; }
        case '--oauth2-bearer': out.auth = { type: 'bearer', token: val() }; break;
        case '-b': case '--cookie': { const s = val(); if (s.includes('=')) s.split(';').forEach(p => addCookie(out, p)); break; }
        case '-A': case '--user-agent': out.headers.push({ key: 'User-Agent', value: val() }); break;
        case '-e': case '--referer': out.headers.push({ key: 'Referer', value: val() }); break;
        case '--url': out.url = val(); break;
        case '-F': case '--form': case '--form-string': form.push(val()); break;
        case '-G': case '--get': forceGet = true; break;
        case '-I': case '--head': head = true; break;
        case '-L': case '--location': out.options.followRedirects = true; break;
        case '-k': case '--insecure': out.options.insecure = true; break;
        default:
          if (takesValue.has(a)) { val(); break; }
          if (!a.startsWith('-') && !out.url) out.url = a;
      }
    }
    if (!out.url) throw new Error('No URL found in cURL command');
    if (!/^https?:\/\//i.test(out.url)) out.url = 'http://' + out.url;
    // Split query string
    const qi = out.url.indexOf('?');
    if (qi >= 0) {
      const qs = out.url.slice(qi + 1).split('#')[0]; out.url = out.url.slice(0, qi);
      qs.split('&').filter(Boolean).forEach(p => { const k = p.indexOf('='); out.query.push({ key: dec(k >= 0 ? p.slice(0, k) : p), value: dec(k >= 0 ? p.slice(k + 1) : '') }); });
    }
    if (forceGet && data.length) {
      data.join('&').split('&').filter(Boolean).forEach(p => { const k = p.indexOf('='); out.query.push({ key: dec(k >= 0 ? p.slice(0, k) : p), value: dec(k >= 0 ? p.slice(k + 1) : '') }); });
    } else if (data.length) {
      const content = data.join('&');
      const ct = (out.headers.find(h => h.key.toLowerCase() === 'content-type') || {}).value || '';
      let type = 'text';
      if (/json/i.test(ct)) type = 'json';
      else if (/x-www-form-urlencoded/i.test(ct)) type = 'form';
      else { try { JSON.parse(content); type = 'json'; } catch { if (/^[^=&\s]+=[^&]*(&[^=&\s]+=[^&]*)*$/.test(content)) type = 'form'; } }
      out.body = { type, content: type === 'json' ? pretty(content) : content };
    } else if (form.length) {
      out.body = { type: 'form', content: form.join('&') };
    }
    // Promote Authorization header to auth config
    const ai = out.headers.findIndex(h => h.key.toLowerCase() === 'authorization');
    if (ai >= 0) {
      const v = out.headers[ai].value;
      if (/^bearer\s+/i.test(v)) { out.auth = { type: 'bearer', token: v.replace(/^bearer\s+/i, '') }; out.headers.splice(ai, 1); }
      else if (/^basic\s+/i.test(v)) {
        try {
          const raw = typeof atob === 'function' ? atob(v.replace(/^basic\s+/i, '')) : Buffer.from(v.replace(/^basic\s+/i, ''), 'base64').toString();
          const k = raw.indexOf(':'); out.auth = { type: 'basic', username: raw.slice(0, k), password: raw.slice(k + 1) }; out.headers.splice(ai, 1);
        } catch { /* keep header */ }
      }
    } else {
      const ki = out.headers.findIndex(h => /^(x-api-key|api-key|apikey|x-auth-token)$/i.test(h.key));
      if (ki >= 0 && out.auth.type === 'none') { out.auth = { type: 'apikey', key: out.headers[ki].key, value: out.headers[ki].value, in: 'header' }; out.headers.splice(ki, 1); }
    }
    out.method = out.method || (head ? 'HEAD' : (out.body.type !== 'none' ? 'POST' : 'GET'));
    return out;
  }
  function addCookie(out, p) { const k = p.indexOf('='); if (k < 1) return; out.cookies.push({ key: p.slice(0, k).trim(), value: p.slice(k + 1).trim() }); }
  function dec(s) { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } }
  function pretty(s) { try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; } }

  if (typeof module !== 'undefined' && module.exports) module.exports = { parseCurl, tokenize };
  else root.parseCurl = parseCurl;
})(typeof window !== 'undefined' ? window : globalThis);
