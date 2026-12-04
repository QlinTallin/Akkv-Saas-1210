return {
  href: location.href,
  body: document.body.innerText.slice(0, 260),
  hasSettingsLink: !!document.querySelector('a[href="/settings"]'),
};
