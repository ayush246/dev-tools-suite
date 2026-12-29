// Sets the colour theme before the first paint, so the page never flashes the wrong one.
// Kept as a file because the content security policy does not allow inline scripts.
(function () {
  var theme = null;
  try { theme = localStorage.getItem('app.theme'); } catch (e) { /* storage blocked */ }
  if (theme !== 'light' && theme !== 'dark') theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
})();
