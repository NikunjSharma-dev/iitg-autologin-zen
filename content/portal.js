// content/portal.js - runs on agnigarh.iitg.ac.in:1442 pages.
// When the captive-portal login form appears in a tab (e.g. after the firewall
// redirects you), the extension logs in for you and sends you on to the page
// you were trying to open.
(() => {
  const api = typeof browser !== 'undefined' ? browser : chrome;
  const form = document.querySelector('form input[name="magic"]');
  if (!form) return;
  if (/Authentication Failed/i.test(document.body.innerText)) return; // user typed a wrong password manually

  const redirInput = document.querySelector('input[name="4Tredir"]');
  const redir = redirInput ? redirInput.value : null;

  const bar = document.createElement('div');
  bar.style.cssText = [
    'position:fixed', 'top:12px', 'left:50%', 'transform:translateX(-50%)', 'z-index:2147483647',
    'padding:10px 16px', 'border-radius:10px', 'font:600 14px -apple-system,Segoe UI,Roboto,sans-serif',
    'background:#1e2025', 'color:#f3f4f6', 'box-shadow:0 6px 24px rgba(0,0,0,.25)',
  ].join(';');
  const say = (text, color) => {
    bar.textContent = text;
    if (color) bar.style.background = color;
    if (!bar.isConnected) document.documentElement.appendChild(bar);
  };

  api.runtime.sendMessage({ type: 'portal-page', redir }).then((res) => {
    if (!res) return;
    if (res.action === 'redirect') {
      say('IITG AutoLogin N+: logged in ✓', '#0f766e');
      setTimeout(() => {
        if (res.url) location.href = res.url;
      }, 700);
    } else if (res.action === 'failed') {
      say(`IITG AutoLogin N+: ${res.error || 'login failed'}`, '#b91c1c');
    } else if (res.reason === 'online') {
      say('IITG AutoLogin N+: you are already online', '#374151');
      setTimeout(() => bar.remove(), 2500);
    } else {
      bar.remove(); // auto-login disabled/paused: leave the page alone
    }
  }).catch(() => {});

  say('IITG AutoLogin N+: logging you in…');
})();
