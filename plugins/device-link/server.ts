import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { PageHeadScripts } from "@earendil-works/pi-roam/v1/server";
import { deviceLink } from "./plugin.ts";

// The signed-out page has no web facets. Wait for its React root, then add a
// sibling to its instructions. No clipboard access, storage or network calls.
const source = String.raw`(() => {
  if (window !== window.top || location.protocol !== 'https:') return;
  const observer = new MutationObserver(() => {
    const heading = document.querySelector('.pi-roam-signed-out h1');
    if (!heading) return;
    observer.disconnect();
    const form = document.createElement('form');
    form.style.cssText = 'display:grid;gap:12px;width:min(320px,80vw);margin:12px auto;text-align:left';
    const label = document.createElement('label');
    label.textContent = 'Paste your one-time device link';
    const input = document.createElement('input');
    input.id = label.htmlFor = 'pi-device-link';
    input.type = 'password';
    input.autocomplete = 'off';
    input.required = true;
    input.placeholder = 'https://' + location.host + '/…';
    const button = document.createElement('button');
    button.type = 'submit';
    button.textContent = 'Sign in on this device';
    for (const control of [input, button]) {
      control.style.cssText = 'box-sizing:border-box;width:100%;min-width:0;padding:12px;border-radius:10px;border:1px solid currentColor;font:inherit;font-size:16px;color:inherit;background:transparent';
    }
    button.style.background = '#a6c8ff';
    button.style.color = '#10203a';
    const hint = document.createElement('small');
    hint.setAttribute('role', 'status');
    hint.textContent = 'On a signed-in device, open Your settings → Sign in another device. Use only a link you created yourself.';
    form.append(label, input, button, hint);
    form.onsubmit = event => {
      event.preventDefault();
      const value = input.value.trim();
      input.value = '';
      const prefix = location.origin + '/_pi-roam/sign-in/link/#';
      if (!value.startsWith(prefix) || !/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]{22}$/.test(value.slice(prefix.length))) {
        hint.textContent = 'Use a fresh Sign in another device link for ' + location.host + '.';
        input.focus();
        return;
      }
      location.replace(value);
    };
    heading.parentElement.append(form);
  });
  observer.observe(document.documentElement, {childList:true, subtree:true});
})();`;

export default defineFacet((host) => {
	contribute(host, deviceLink.id("signed-out"), (self) => {
		self.contribute(PageHeadScripts, { when: "signedOut", source });
	});
});
